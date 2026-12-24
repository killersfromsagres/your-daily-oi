// A small, cached readiness check for the configured playlist. No account URL,
// upstream body, redirect, or raw exception is ever returned to the browser.
import { ownedVodBase, ownedRedirectTarget, ownedPlaylistStatus } from "./owned-vod";
import { isBoundedVodReply } from "../lib/vod-range";
type ProbeResult = {state:string; status?:number; elapsedMs:number};
const samples = [
  {kind:"movie", file:"382848.mp4", prefix:"/movie/"},
  {kind:"episode", file:"412331.mp4", prefix:"/series/"},
  {kind:"live", file:"103532.ts", prefix:"/"},
] as const;
const CACHE_MS=120_000;
let cached:{account:string;expires:number;result:Promise<Record<string,ProbeResult>>}|undefined;
async function probe(base:URL,sample:typeof samples[number]):Promise<ProbeResult>{
  const started=Date.now();
  const result=(state:string,status?:number)=>({state,...(status!==undefined?{status}:{}),elapsedMs:Date.now()-started});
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
      // Inspect only HTTP metadata, then release the stream immediately.
      const status=response.status;
      void response.body?.cancel().catch(()=>{});
      if(status>=300&&status<400){
        const location=response.headers.get("location");
        if(!location)return result("redirect_without_location",status);
        const next=ownedRedirectTarget(location,current);
        if(!next)return result("redirect_not_authorized",status);
        current=next;continue;
      }
      if(!response.ok)return result("upstream_http_error",status);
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
    const result=(async()=>{const checks:Record<string,ProbeResult>={};for(const sample of samples)checks[sample.kind]=await probe(base,sample);return checks;})();
    cached={account,expires:Date.now()+CACHE_MS,result};
  }
  return {...status,probes:await cached.result};
}
