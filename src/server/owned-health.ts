// A small, cached readiness check for the configured playlist. No account URL,
// upstream body, redirect, or raw exception is ever returned to the browser.
import { ownedVodBase, ownedRedirectTarget, ownedPlaylistStatus } from "./owned-vod";
import { isBoundedVodReply } from "../lib/vod-range";
type ProbeResult = {state:string; status?:number; elapsedMs:number; detail?:string};
const samples = [
  {kind:"movie", file:"382848.mp4", prefix:"/movie/"},
  {kind:"episode", file:"412331.mp4", prefix:"/series/"},
  {kind:"live", file:"103532.ts", prefix:"/"},
] as const;
const CACHE_MS=120_000;
type HealthChecks={account:ProbeResult;probes:Record<string,ProbeResult>};
let cached:{account:string;expires:number;result:Promise<HealthChecks>}|undefined;

// XUI playlists identify this account API in their protocol convention.
// Request only account state; never return username, expiry, passwords,
// connection counts, server addresses, JSON bodies or arbitrary redirects.
async function boundedText(response:Response,maxBytes:number):Promise<string>{
  if(!response.body)return "";
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let count=0,text="";
  try{
    while(count<maxBytes){
      const {done,value}=await reader.read();
      if(done)break;
      const take=value.subarray(0,maxBytes-count);
      text+=decoder.decode(take,{stream:true});count+=take.length;
    }
    return text+decoder.decode();
  }finally{void reader.cancel().catch(()=>{});}
}
function errorCategory(body:string):string {
  const value=body.toLowerCase();
  if(/account (?:expired|disabled|suspended)|subscription expired|expired subscription/.test(value))return "account_not_active";
  if(/invalid (?:username|password|credentials)|authentication failed|invalid login/.test(value))return "authentication_failed";
  if(/access denied|forbidden|unauthorized/.test(value))return "access_denied";
  if(/not found|404/.test(value))return "not_found";
  return /^\s*(?:<!doctype html|<html)/i.test(body)?"html_error":"unspecified";
}
async function probeAccount(base:URL):Promise<ProbeResult>{
  const started=Date.now();
  const result=(state:string,status?:number,detail?:string):ProbeResult=>({state,...(status!==undefined?{status}:{}),...(detail?{detail}:{}),elapsedMs:Date.now()-started});
  const parts=base.pathname.split("/");
  const target=new URL("/player_api.php",base);
  target.searchParams.set("username",decodeURIComponent(parts[2]!));
  target.searchParams.set("password",decodeURIComponent(parts[3]!));
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),5000);
  try{
    const response=await fetch(target,{method:"GET",headers:{Accept:"application/json","Accept-Encoding":"identity"},redirect:"manual",signal:abort.signal});
    if(!response.ok){
      const detail=await boundedText(response,1024).then(errorCategory).catch(()=>"unspecified");
      return result(response.status===401||response.status===403?"account_access_denied":"account_api_unavailable",response.status,detail);
    }
    const body=await boundedText(response,16384);
    let info:unknown;
    try{info=JSON.parse(body);}catch{return result("account_response_unrecognized",response.status);}
    const user=info&&typeof info==="object"?(info as {user_info?:unknown}).user_info:undefined;
    if(!user||typeof user!=="object")return result("account_response_unrecognized",response.status);
    const {auth,status}=user as {auth?:unknown;status?:unknown};
    const state=String(status||"").toLowerCase();
    if(auth===0||auth==="0"||auth===false)return result("account_authentication_failed",response.status);
    if(["expired","disabled","banned","suspended","inactive"].includes(state))return result("account_not_active",response.status);
    if((auth===1||auth==="1"||auth===true)&&state==="active")return result("account_active",response.status);
    return result("account_response_unrecognized",response.status);
  }catch{return result(abort.signal.aborted?"account_timeout":"account_network_error");}
  finally{clearTimeout(timer);}
}
async function probe(base:URL,sample:typeof samples[number]):Promise<ProbeResult>{
  const started=Date.now();
  const result=(state:string,status?:number,detail?:string):ProbeResult=>({state,...(status!==undefined?{status}:{}),...(detail?{detail}:{}),elapsedMs:Date.now()-started});
  const url=new URL(base);
  url.pathname=url.pathname.replace(/^\/movie\//,sample.prefix);
  let current=new URL(sample.file,url);
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),7000);
  try{
    for(let i=0;i<=2;i++){
      const range="bytes=0-1";
      const response=await fetch(current,{method:"GET",redirect:"manual",signal:abort.signal,
        headers:{"Accept-Encoding":"identity",...(sample.kind==="live"?{}:{Range:range})}});
      // Inspect HTTP metadata; read at most a small error prefix solely to
      // classify the failure. Successful media bodies are never read.
      const status=response.status;
      if(status>=300&&status<400){
        const location=response.headers.get("location");void response.body?.cancel().catch(()=>{});
        if(!location)return result("redirect_without_location",status);
        const next=ownedRedirectTarget(location,current);
        if(!next)return result("redirect_not_authorized",status);
        current=next;continue;
      }
      if(!response.ok){
        const detail=await boundedText(response,1024).then(errorCategory).catch(()=>"unspecified");
        return result("upstream_http_error",status,detail);
      }
      void response.body?.cancel().catch(()=>{});
      const mime=response.headers.get("content-type")||"";
      const media=sample.kind==="live"
        ? /^(?:video\/(?:mp2t|mpegts)|application\/(?:octet-stream|x-mpegts))(?:;|$)/i.test(mime)
        : /^(?:video\/[^;]+|application\/(?:octet-stream|mp4|x-matroska))(?:;|$)/i.test(mime);
      if(!media)return result("unexpected_content_type",status);
      if(response.headers.has("content-encoding"))return result("unexpected_encoding",status);
      if(sample.kind!=="live"&&!isBoundedVodReply(response,range))return result("range_not_supported",status);
      return result("media_headers_ok",status);
    }
    return result("redirect_limit");
  }catch{return result(abort.signal.aborted?"upstream_timeout":"network_error");}
  finally{clearTimeout(timer);}
}
export async function ownedPlaylistHealth(env:unknown){
  const status=ownedPlaylistStatus(env),base=ownedVodBase(env);
  if(!base)return {...status,probes:{}};
  // Key and result are internal; only a sanitized classification is emitted.
  if(!cached||cached.account!==base.href||cached.expires<Date.now()){
    const account=base.href;
    const result=(async()=>{
      const accountStatus=await probeAccount(base);
      const checks:Record<string,ProbeResult>={};
      // Do not repeatedly attempt playback when account access is explicitly denied.
      if(!["account_authentication_failed","account_not_active","account_access_denied"].includes(accountStatus.state))
        for(const sample of samples)checks[sample.kind]=await probe(base,sample);
      return {account:accountStatus,probes:checks};
    })();
    cached={account,expires:Date.now()+CACHE_MS,result};
  }
  return {...status,...await cached.result};
}
