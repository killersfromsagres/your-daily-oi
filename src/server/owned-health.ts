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
type AccountResult=ProbeResult&{server?:{host:"same"|"different"|"unknown";advertisedHost?:string;trustedDomain?:boolean;protocol:"http"|"https"|"unknown";port?:number;httpsPort?:number;ts:boolean;m3u8:boolean}};
type HealthChecks={account:AccountResult;probes:Record<string,ProbeResult>;fresh?:{manifest:ProbeResult;media?:ProbeResult};liveAlternative?:ProbeResult;httpsTrial?:Record<string,ProbeResult>;hlsTrial?:ProbeResult;canonicalTrial?:Record<string,ProbeResult>};
type SampleKind="movie"|"episode"|"live";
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
async function probeAccount(base:URL):Promise<AccountResult>{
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
    if((auth===1||auth==="1"||auth===true)&&state==="active"){
      const server=(info as {server_info?:unknown}).server_info;
      const meta=server&&typeof server==="object"?server as Record<string,unknown>:{};
      const allowed=(user as {allowed_output_formats?:unknown}).allowed_output_formats;
      const protocols=Array.isArray(allowed)?allowed:[];
      const host=typeof meta.url==="string"?meta.url.trim():"";
      let hostMatch:"same"|"different"|"unknown"="unknown";
      let advertisedHost:string|undefined;
      try{
        if(host){
          const parsed=new URL(host.includes("://")?host:"http://"+host);
          hostMatch=parsed.hostname===base.hostname?"same":"different";
          // Expose only the provider-advertised DNS name, not its URL,
          // path, account credentials, IP or query string.
          if(!parsed.username&&!parsed.password&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(parsed.hostname))
            advertisedHost=parsed.hostname;
        }
      }catch{}
      const port=(value:unknown)=>{const number=Number(value);return Number.isInteger(number)&&number>0&&number<=65535?number:undefined;};
      const protocol=meta.server_protocol==="http"||meta.server_protocol==="https"?meta.server_protocol:"unknown";
      return {...result("account_active",response.status),server:{host:hostMatch,...(advertisedHost?{advertisedHost,trustedDomain:advertisedHost==="teleflixhd.club"||advertisedHost.endsWith(".teleflixhd.club")} : {}),protocol,port:port(meta.port),httpsPort:port(meta.https_port),ts:protocols.includes("ts"),m3u8:protocols.includes("m3u8")}};
    }
    return result("account_response_unrecognized",response.status);
  }catch{return result(abort.signal.aborted?"account_timeout":"account_network_error");}
  finally{clearTimeout(timer);}
}
async function probe(base:URL,sample:{kind:SampleKind;file:string;prefix:string}):Promise<ProbeResult>{
  const url=new URL(base);
  url.pathname=url.pathname.replace(/^\/movie\//,sample.prefix);
  return probeMedia(new URL(sample.file,url),sample.kind);
}
async function probeMedia(target:URL,kind:SampleKind):Promise<ProbeResult>{
  const started=Date.now();
  const result=(state:string,status?:number,detail?:string):ProbeResult=>({state,...(status!==undefined?{status}:{}),...(detail?{detail}:{}),elapsedMs:Date.now()-started});
  let current=target;
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),7000);
  try{
    for(let i=0;i<=2;i++){
      const range="bytes=0-1";
      const response=await fetch(current,{method:"GET",redirect:"manual",signal:abort.signal,
        headers:{"Accept-Encoding":"identity",...(kind==="live"?{}:{Range:range})}});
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
      const media=kind==="live"
        ? /^(?:video\/(?:mp2t|mpegts)|application\/(?:octet-stream|x-mpegts))(?:;|$)/i.test(mime)
        : /^(?:video\/[^;]+|application\/(?:octet-stream|mp4|x-matroska))(?:;|$)/i.test(mime);
      if(!media)return result("unexpected_content_type",status);
      if(response.headers.has("content-encoding"))return result("unexpected_encoding",status);
      if(kind!=="live"&&!isBoundedVodReply(response,range))return result("range_not_supported",status);
      return result("media_headers_ok",status);
    }
    return result("redirect_limit");
  }catch{return result(abort.signal.aborted?"upstream_timeout":"network_error");}
  finally{clearTimeout(timer);}
}
/** Compare with the provider's freshly issued M3U, without downloading the
 * entire 82 MB catalogue and without exposing any account-bearing links. */
async function probeFreshPlaylist(base:URL):Promise<{manifest:ProbeResult;media?:ProbeResult}>{
  const started=Date.now();
  const result=(state:string,status?:number,detail?:string):ProbeResult=>({state,...(status!==undefined?{status}:{}),...(detail?{detail}:{}),elapsedMs:Date.now()-started});
  const parts=base.pathname.split("/");
  const target=new URL("/get.php",base);
  target.searchParams.set("username",decodeURIComponent(parts[2]!));
  target.searchParams.set("password",decodeURIComponent(parts[3]!));
  target.searchParams.set("type","m3u_plus");
  target.searchParams.set("output","ts");
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),6000);
  let candidate:{url:URL;kind:SampleKind}|undefined;
  let manifest:ProbeResult;
  try{
    const response=await fetch(target,{method:"GET",redirect:"manual",headers:{"Accept-Encoding":"identity"},signal:abort.signal});
    if(!response.ok)return {manifest:result("fresh_playlist_unavailable",response.status,await boundedText(response,1024).then(errorCategory).catch(()=>"unspecified"))};
    const prefix=await boundedText(response,32768);
    if(!prefix.startsWith("#EXTM3U"))return {manifest:result("fresh_playlist_unrecognized",response.status)};
    for(const line of prefix.split(/\r?\n/).slice(0,-1)){
      if(!/^https?:\/\//.test(line))continue;
      try{
        const url=new URL(line.trim());
        // Reject another account, arbitrary host, nonstandard port or
        // downgrade of an HTTPS account. No third-party follow-through.
        const normal=ownedVodBase({ZANG_OWNED_VOD_URL:url.href});
        if(!normal||normal.pathname!==base.pathname||url.hostname!==base.hostname||
          (base.protocol==="https:"&&url.protocol!=="https:"))continue;
        const kind=url.pathname.startsWith("/movie/")?"movie":url.pathname.startsWith("/series/")?"episode":"live";
        candidate={url,kind};break;
      }catch{}
    }
    manifest=result(candidate?"fresh_playlist_sample_found":"fresh_playlist_no_trusted_sample",response.status);
  }catch{return {manifest:result(abort.signal.aborted?"fresh_playlist_timeout":"fresh_playlist_network_error")};}
  finally{clearTimeout(timer);}
  return {manifest,...(candidate?{media:await probeMedia(candidate.url,candidate.kind)}:{})};
}
/** Probe HLS only when the authenticated provider explicitly advertises it.
 * Inspect the manifest prefix, not media segments, and never send it to clients. */
async function probeHls(base:URL):Promise<ProbeResult>{
  const started=Date.now();
  const result=(state:string,status?:number,detail?:string):ProbeResult=>({state,...(status!==undefined?{status}:{}),...(detail?{detail}:{}),elapsedMs:Date.now()-started});
  const root=new URL(base);root.pathname=root.pathname.replace(/^\/movie\//,"/live/");
  let target=new URL(samples[2].file.replace(/\.ts$/,".m3u8"),root);
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),6000);
  try{
    for(let i=0;i<=2;i++){
      const response=await fetch(target,{method:"GET",redirect:"manual",signal:abort.signal,headers:{"Accept-Encoding":"identity"}});
      if(response.status>=300&&response.status<400){
        const loc=response.headers.get("location");void response.body?.cancel().catch(()=>{});
        const next=loc?ownedRedirectTarget(loc,target):null;
        if(!next)return result("redirect_not_authorized",response.status);target=next;continue;
      }
      if(!response.ok)return result("upstream_http_error",response.status,await boundedText(response,1024).then(errorCategory).catch(()=>"unspecified"));
      const prefix=await boundedText(response,4096);
      return result(/^\s*#EXTM3U(?:\r?\n|$)/.test(prefix)?"hls_manifest_ok":"hls_manifest_unrecognized",response.status);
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
      const widespread404=accountStatus.state==="account_active"&&Object.keys(checks).length===3&&Object.values(checks).every(r=>r.status===404);
      if(widespread404){
        const fresh=await probeFreshPlaylist(base);
        // Standard XUI live path, only after an authenticated account and 404
        // from the original route; never retry an explicit refusal.
        const liveAlternative=await probe(base,{...samples[2],prefix:"/live/"});
        // The same authenticated account advertises its own TLS/HLS
        // capabilities; do not guess other hosts, ports or credentials.
        const server=accountStatus.server;
        const httpsTrial:Record<string,ProbeResult>={};
        if(server?.host==="same"&&server.httpsPort===443&&base.protocol==="http:"){
          const tls=new URL(base);tls.protocol="https:";tls.port="";
          httpsTrial.movie=await probe(tls,samples[0]);
          // A positive result merits testing the remaining categories.
          if(httpsTrial.movie.state==="media_headers_ok"){
            httpsTrial.episode=await probe(tls,samples[1]);
            httpsTrial.live=await probe(tls,samples[2]);
          }
        }
        const hlsTrial=server?.m3u8?await probeHls(base):undefined;
        const canonicalTrial:Record<string,ProbeResult>={};
        // Provider-supplied media subdomain only, with a standard port.
        // A different registered domain/other port needs operator confirmation;
        // do not send account credentials to an unrelated host.
        if(server?.host==="different"&&server.trustedDomain&&server.advertisedHost&&
          ((server.protocol==="http"&&server.port===80)||(server.protocol==="https"&&server.httpsPort===443))){
          const canonical=new URL(base);
          canonical.hostname=server.advertisedHost;canonical.protocol=server.protocol+":";canonical.port="";
          canonicalTrial.movie=await probe(canonical,samples[0]);
          if(canonicalTrial.movie.state==="media_headers_ok"){
            canonicalTrial.episode=await probe(canonical,samples[1]);canonicalTrial.live=await probe(canonical,samples[2]);
          }
        }
        return {account:accountStatus,probes:checks,fresh,liveAlternative,httpsTrial,...(hlsTrial?{hlsTrial}:{}),canonicalTrial};
      }
      return {account:accountStatus,probes:checks};
    })();
    cached={account,expires:Date.now()+CACHE_MS,result};
  }
  return {...status,...await cached.result};
}
