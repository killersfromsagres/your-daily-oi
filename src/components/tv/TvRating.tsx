import {useEffect,useRef,useState} from "react";
import {Star} from "lucide-react";
import {tvCardKey,tvDisplayRating,validTvRating,type TvCardKey,type TvCardMetadata} from "@/lib/tv-card-metadata";

/** Only visible cards enqueue. Coalesce them into bounded requests, reuse across
 * home, genre filters and details, and never block the navigation or playback. */
const CACHE=new Map<string,{expires:number;meta:TvCardMetadata|null}>();
const PENDING=new Map<string,{item:TvCardKey;listeners:Set<(meta:TvCardMetadata|null)=>void>}>();
let scheduled:ReturnType<typeof setTimeout>|undefined;
let busy=false;
let activeBatch:{controller:AbortController;keys:string[];offscreen:boolean}|null=null;
// Share exactly one browser observer. Offscreen badges do not keep requests queued.
const visibleCallbacks=new Map<Element,(visible:boolean)=>void>();
let sharedObserver:IntersectionObserver|undefined;
function observeTvMetadata(node:Element,callback:(visible:boolean)=>void){
  if(typeof IntersectionObserver==="undefined"){callback(true);return()=>{};}
  if(!sharedObserver)sharedObserver=new IntersectionObserver(entries=>{
    for(const entry of entries)visibleCallbacks.get(entry.target)?.(entry.isIntersecting);
  },{rootMargin:"0px",threshold:.01});
  visibleCallbacks.set(node,callback);sharedObserver.observe(node);
  return()=>{
    visibleCallbacks.delete(node);sharedObserver?.unobserve(node);
    if(!visibleCallbacks.size){sharedObserver?.disconnect();sharedObserver=undefined;}
  };
}
const schedule=()=>{if(scheduled===undefined&&!busy&&PENDING.size)scheduled=setTimeout(()=>{scheduled=undefined;void flush()},220)};
async function flush(){
  if(busy)return;
  const batch=[...PENDING].filter(([,entry])=>entry.listeners.size>0).slice(0,6);
  for(const [key,entry] of PENDING)if(!entry.listeners.size)PENDING.delete(key);
  if(!batch.length)return;
  busy=true;
  const controller=new AbortController();activeBatch={controller,keys:batch.map(([key])=>key),offscreen:false};const deadline=setTimeout(()=>controller.abort(),8500);
  try{
    const r=await fetch("/api/tv/cards?items="+encodeURIComponent(JSON.stringify(batch.map(([,entry])=>entry.item))),{signal:controller.signal});
    if(!r.ok)throw Error("TV metadata unavailable");
    const json=await r.json() as {items?:TvCardMetadata[]};
    const returned=new Map((Array.isArray(json.items)?json.items:[]).map(item=>[tvCardKey(item),item]));
    for(const [key] of batch){
      const meta=returned.get(key)||null;
      if(CACHE.size>=600)CACHE.delete(CACHE.keys().next().value!);
      CACHE.set(key,{meta,expires:Date.now()+(meta?3600000:120000)});
      for(const listener of PENDING.get(key)?.listeners||[])listener(meta);
      PENDING.delete(key);
    }
  }catch{
    for(const [key] of batch){
      if(activeBatch?.offscreen){if(!PENDING.get(key)?.listeners.size)PENDING.delete(key);continue;}
      if(CACHE.size>=600)CACHE.delete(CACHE.keys().next().value!);
      CACHE.set(key,{meta:null,expires:Date.now()+60000});
      for(const listener of PENDING.get(key)?.listeners||[])listener(null);
      PENDING.delete(key);
    }
  }finally{clearTimeout(deadline);activeBatch=null;busy=false;schedule()}
}
function subscribe(item:TvCardKey,listener:(meta:TvCardMetadata|null)=>void){
  const key=tvCardKey(item),cached=CACHE.get(key);
  if(cached&&cached.expires>Date.now()){listener(cached.meta);return()=>{}}
  const entry=PENDING.get(key)||{item,listeners:new Set<(meta:TvCardMetadata|null)=>void>()};
  entry.listeners.add(listener);PENDING.set(key,entry);schedule();
  return()=>{
    entry.listeners.delete(listener);
    if(!entry.listeners.size&&!activeBatch?.keys.includes(key))PENDING.delete(key);
    if(activeBatch&&activeBatch.keys.every(k=>!PENDING.get(k)?.listeners.size)){activeBatch.offscreen=true;activeBatch.controller.abort();}
    if(!PENDING.size&&scheduled!==undefined){clearTimeout(scheduled);scheduled=undefined;}
  };
}
export function useTvVisibleMetadata(item:TvCardKey|null,immediate=false){
  const ref=useRef<HTMLSpanElement>(null);
  const [result,setResult]=useState<TvCardMetadata|null>(null);
  const id=item?.id,type=item?.type;
  const key=id&&type?tvCardKey({id,type}):"";
  useEffect(()=>{
    if(!id||!type){setResult(null);return;}
    let unsubscribe:(()=>void)|undefined;
    const visibility=(visible:boolean)=>{
      if(visible){if(!unsubscribe)unsubscribe=subscribe({id,type},setResult);}
      else {unsubscribe?.();unsubscribe=undefined;}
    };
    // Observe the poster itself (an unrated badge can be only two pixels).
    const node=ref.current?.parentElement;
    const disconnect=immediate||!node?undefined:observeTvMetadata(node,visibility);
    if(immediate||!node)visibility(true);
    return()=>{disconnect?.();unsubscribe?.()};
  },[id,type,immediate]);
  return {ref,meta:result&&tvCardKey(result)===key?result:null};
}
type RatingProps={item:TvCardKey;rating?:number|null;imdbRating?:number|null;expanded?:boolean};
export function TvRating({item,rating,imdbRating,expanded=false}:RatingProps){
  const {ref,meta}=useTvVisibleMetadata(item,expanded);
  const resolved=tvDisplayRating({rating:validTvRating(meta?.rating)??validTvRating(rating),imdbRating:validTvRating(meta?.imdbRating)??validTvRating(imdbRating)});
  return <span ref={ref} className={(expanded?"zf-studio-score":"zf-studio-rating")+(resolved?"":" is-unrated")} role={resolved?"img":undefined}
    aria-label={resolved?"Avaliação "+resolved.source+" "+resolved.value.toFixed(1)+" de 10":undefined} title={resolved?resolved.source+" · "+resolved.value.toFixed(1)+"/10":undefined}>
    {resolved&&<><span className={"zf-studio-rating-source "+(resolved.source==="IMDb"?"is-imdb":"is-tmdb")}>{resolved.source}</span>
      {expanded?<span className="zf-studio-stars" aria-hidden="true">
        {Array.from({length:5},(_,index)=><span className="zf-studio-star" key={index}><Star size={20}/><span style={{width:Math.max(0,Math.min(1,resolved.value/2-index))*100+"%"}}><Star size={20} fill="currentColor"/></span></span>)}
      </span>:<Star size={13} fill="currentColor" aria-hidden="true"/>}<strong>{resolved.value.toFixed(1)}</strong>{expanded&&<small>/10</small>}</>}
  </span>
}

