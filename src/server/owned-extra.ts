import type { CatalogItem, SeasonItem, StreamSource } from "../lib/types";
import type { CanalTV, FonteTV } from "../lib/canais";
import { movieTitleKey, movieTitleYear } from "../lib/movie-source-identity";
import { finiteLiveBody } from "../lib/live-proxy-transport";
import { ownedVodBase, relayOwnedVod, ownedRedirectTarget } from "./owned-vod";
import { seriesMetadata, liveMetadata, episodeShard } from "./owned-extra-data";

type SeriesRow=[string,string,string,string[],number];
type EpisodeRow=[number,number,string,number];
type LiveRow=[string,string,string,string,[string,string,string][]];
type SeriesOverlay={items:Map<string,CatalogItem>;owned:Map<string,string[]>};
type LiveCatalog={atualizadoEm:string;categorias:string[];canais:CanalTV[]};
const seriesOverlays=new WeakMap<Map<string,CatalogItem>,SeriesOverlay>();
const liveOverlays=new WeakMap<CanalTV[],LiveCatalog>();
let seriesPromise:Promise<SeriesRow[]>|undefined;
let livePromise:Promise<{rows:LiveRow[];files:Set<string>}>|undefined;
const shardCache=new Map<number,Promise<Record<string,EpisodeRow[]>>>();
async function decode<T>(encoded:string):Promise<T>{
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()) as T;
}
function getSeries(){return seriesPromise ||= seriesMetadata().then(decode<SeriesRow[]>).catch(()=>{seriesPromise=undefined;throw Error("Índice de séries indisponível");});}
function getLive(){return livePromise ||= liveMetadata().then(decode<LiveRow[]>).then(rows=>({rows,files:new Set(rows.flatMap(r=>r[4].map(f=>f[0])))})).catch(()=>{livePromise=undefined;throw Error("Índice de canais indisponível");});}
function episodeBucket(id:string){return parseInt(id.slice("owned-series-".length,"owned-series-".length+2),16)%32;}
async function getEpisodes(key:string):Promise<EpisodeRow[]>{
  if(!/^owned-series-[a-f0-9]{20}$/.test(key))return [];
  const bucket=episodeBucket(key);
  let current=shardCache.get(bucket);
  if(!current){current=episodeShard(bucket).then(decode<Record<string,EpisodeRow[]>>).catch(()=>{shardCache.delete(bucket);return {};});}
  shardCache.delete(bucket);shardCache.set(bucket,current);
  // No full 289k-episode object on the TV or server's initial request.
  while(shardCache.size>4){const oldest=shardCache.keys().next().value;if(oldest===undefined)break;shardCache.delete(oldest);}
  return (await current)[key]||[];
}
function seriesKey(title:string){return movieTitleKey(title.replace(/\s*\(\d{4}\)\s*$/,""));}
function existingYear(item:CatalogItem):number|undefined {
  const year=movieTitleYear(item.catalogTitle||item.title)||item.tmdb?.releaseYear;
  if(year)return year;
  const title=movieTitleKey(item.title),id=movieTitleKey(item.id);
  const m=/ (\d{4})$/.exec(id);
  return m && id.slice(0,-5)===title ? Number(m[1]) : undefined;
}
export function mergeOwnedSeries(base:Map<string,CatalogItem>,rows:SeriesRow[]):SeriesOverlay{
  const items=new Map(base),owned=new Map<string,string[]>();
  const byTitle=new Map<string,CatalogItem[]>(),editions=new Map<string,number>();
  for(const item of base.values()){
    if(item.alias||(item.type!=="s"&&item.type!=="a"))continue;
    const key=seriesKey(item.title);const values=byTitle.get(key)||[];
    values.push(item);byTitle.set(key,values);
  }
  for(const row of rows){const key=seriesKey(row[1]);editions.set(key,(editions.get(key)||0)+1);}
  for(const [id,title,poster,labels,anime] of rows){
    const key=seriesKey(title),year=movieTitleYear(title);
    const candidates=(byTitle.get(key)||[]).filter(item=>{
      const legacyYear=existingYear(item);
      return year ? legacyYear===year : (editions.get(key)===1);
    });
    const identities=new Set(candidates.map(i=>i.type+":"+(i.tmdbId||i.id)));
    const match=identities.size===1?candidates[0]:undefined;
    const canonical=match?.id||id;
    const genres=[...new Set(labels.filter(g=>g!=="Legendadas"))];
    if(match){
      const old=items.get(canonical)||match;
      items.set(canonical,{...old,genres:[...new Set([...old.genres,...genres])]});
    }else {
      items.set(id,{id,title,catalogTitle:title,type:anime?"a":"s",genres:genres.length?genres:[anime?"Anime":"Séries"],streams:[],tmdbId:null,tmdb:null,
        posterPath:poster?"/"+poster:"",posterUrl:poster?"https://image.tmdb.org/t/p/w500/"+poster:""});
    }
    const ids=owned.get(canonical)||[];ids.push(id);owned.set(canonical,ids);
  }
  return {items,owned};
}
export async function applyOwnedSeriesCatalog(base:Map<string,CatalogItem>,env:unknown):Promise<Map<string,CatalogItem>>{
  if(!ownedVodBase(env))return base;
  try{
    const cached=seriesOverlays.get(base);if(cached)return cached.items;
    const overlay=mergeOwnedSeries(base,await getSeries());
    seriesOverlays.set(base,overlay);seriesOverlays.set(overlay.items,overlay);return overlay.items;
  }catch{return base;}
}
function episodeSource(key:string,row:EpisodeRow):StreamSource{
  return {url:"/api/owned-episode?key="+key+"&id="+encodeURIComponent(row[2]),name:"Servidor principal ZangFlix ("+(row[3]?"Legendado":"Dublado")+")",
    audio:row[3]?"leg":"dub",audioDeclared:true,priority:-1000,format:row[2].endsWith(".mp4")?"mp4":"auto"};
}
export async function ownedEpisodeSources(items:Map<string,CatalogItem>,item:CatalogItem|undefined,season:number,ep:number):Promise<StreamSource[]>{
  if(!item||item.type==="f")return [];
  const keys=seriesOverlays.get(items)?.owned.get(item.id)||[];
  const rows=await Promise.all(keys.map(async key=>(await getEpisodes(key)).filter(r=>r[0]===season&&r[1]===ep).map(r=>episodeSource(key,r))));
  return rows.flat();
}
export async function ownedSeasons(items:Map<string,CatalogItem>,item:CatalogItem):Promise<SeasonItem[]>{
  if(item.type==="f")return [];
  const keys=seriesOverlays.get(items)?.owned.get(item.id)||[];
  const bySeason=new Map<number,Map<number,StreamSource[]>>();
  for(const key of keys)for(const row of await getEpisodes(key)){
    const episodes=bySeason.get(row[0])||new Map<number,StreamSource[]>();
    const sources=episodes.get(row[1])||[];sources.push(episodeSource(key,row));episodes.set(row[1],sources);bySeason.set(row[0],episodes);
  }
  return [...bySeason].sort((a,b)=>a[0]-b[0]).map(([season,eps])=>({seasonNumber:season,episodes:[...eps].sort((a,b)=>a[0]-b[0]).map(([ep,streams])=>({seasonNumber:season,episodeNumber:ep,streams}))}));
}
export function mergeOwnedSeasons(primary:SeasonItem[],legacy:SeasonItem[]):SeasonItem[]{
  const map=new Map<number,Map<number,SeasonItem["episodes"][number]>>();
  // Legacy metadata (thumbs, names, credits) retained; primary media takes precedence.
  for(const season of [...legacy,...primary]){
    const eps=map.get(season.seasonNumber)||new Map<number,SeasonItem["episodes"][number]>();
    for(const part of season.episodes){
      const old=eps.get(part.episodeNumber);
      if(!old)eps.set(part.episodeNumber,{...part,streams:[...part.streams]});
      else {const streams=[...part.streams,...old.streams];eps.set(part.episodeNumber,{...part,...old,streams:[...new Map(streams.map(s=>[s.url,s])).values()]});}
    }
    map.set(season.seasonNumber,eps);
  }
  return [...map].sort((a,b)=>a[0]-b[0]).map(([season,eps])=>({seasonNumber:season,episodes:[...eps.values()].sort((a,b)=>a.episodeNumber-b.episodeNumber)}));
}
const fail=(status:number)=>new Response(null,{status,headers:{"cache-control":"no-store"}});
export async function handleOwnedEpisode(request:Request,env:unknown):Promise<Response>{
  const base=ownedVodBase(env);if(!base)return fail(503);
  if(request.method!=="GET"&&request.method!=="HEAD")return fail(405);
  const params=new URL(request.url).searchParams,key=params.get("key")||"",id=params.get("id")||"";
  if(!/^owned-series-[a-f0-9]{20}$/.test(key)||!/^\d{1,12}\.(mp4|mkv|avi)$/.test(id))return fail(404);
  try{
    if(!(await getEpisodes(key)).some(r=>r[2]===id))return fail(404);
    base.pathname=base.pathname.replace(/^\/movie\//,"/series/");
    return await relayOwnedVod(request,base,id);
  }catch{return fail(502);}
}
const channelKey=(v:string)=>v.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s*(?:\[(?:h26[45]|hevc|avc)\]|\b(?:4k|fhd|1080p|hd|720p|sd|h26[45]|hevc)\b)\s*$/gi,"").replace(/[^a-z0-9]+/g," ").trim();
export function mergeOwnedLive(base:LiveCatalog,rows:LiveRow[]):LiveCatalog{
  const channels=base.canais.map(c=>({...c,fontes:[...c.fontes]}));
  const index=new Map<string,CanalTV[]>();
  for(const ch of channels){const k=channelKey(ch.nome),list=index.get(k)||[];list.push(ch);index.set(k,list);}
  for(const [id,name,category,art,media] of rows){
    const list=index.get(channelKey(name))||[];
    const exact=list.filter(c=>channelKey(c.categoria)===channelKey(category));
    const match=exact.length===1?exact[0]:list.length===1?list[0]:undefined;
    const primary:FonteTV[]=media.map(([file,quality,codec])=>({url:"/api/owned-live?id="+encodeURIComponent(file),nome:"Servidor principal ZangFlix"+(codec?" · "+codec:""),qualidade:quality||"Auto",formato:"ts"}));
    if(match){const sources=[...primary,...match.fontes];match.fontes=[...new Map(sources.map(s=>[s.url,s])).values()];match.indisponivel=false;}
    else channels.push({id,nome:name,categoria:category,...(art?{logo:"https://image.tmdb.org/t/p/w185/"+art}:{}),fontes:primary,indisponivel:false});
  }
  return {...base,canais:channels,categorias:[...new Set([...base.categorias,...channels.map(c=>c.categoria)])]};
}
export async function applyOwnedLiveCatalog(base:LiveCatalog,env:unknown):Promise<LiveCatalog>{
  if(!ownedVodBase(env))return base;
  try{const cached=liveOverlays.get(base.canais);if(cached)return cached;const result=mergeOwnedLive(base,(await getLive()).rows);liveOverlays.set(base.canais,result);return result;}catch{return base;}
}
export async function handleOwnedLive(request:Request,env:unknown):Promise<Response>{
  const base=ownedVodBase(env);if(!base)return fail(503);
  if(request.method!=="GET"&&request.method!=="HEAD")return fail(405);
  const id=new URL(request.url).searchParams.get("id")||"";
  if(!/^\d{1,12}\.ts$/.test(id))return fail(404);
  try{
    if(!(await getLive()).files.has(id))return fail(404);
    base.pathname=base.pathname.replace(/^\/movie\//,"/");
    let target=new URL(id,base);
    let triedLivePath=false;
    for(let i=0;i<=3;i++){
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6500);
      let res:Response;
      try{res=await fetch(target,{method:request.method,redirect:"manual",headers:{"Accept-Encoding":"identity"},signal:controller.signal});}finally{clearTimeout(timer);}
      if(res.status>=300&&res.status<400){
        const location=res.headers.get("location");void res.body?.cancel().catch(()=>{});
        if(!location)return fail(502);const next=ownedRedirectTarget(location,target);
        if(!next)return fail(502);target=next;continue;
      }
      // XUI supports the explicit /live/ route as well as the short route
      // in older exported playlists. Retry only a missing short-route stream,
      // never an authorization failure. Keep the host and account fixed.
      if(res.status===404&&!triedLivePath&&target.origin===base.origin&&target.pathname===new URL(id,base).pathname){
        triedLivePath=true;
        void res.body?.cancel().catch(()=>{});
        const alternate=new URL(base);alternate.pathname="/live"+alternate.pathname;
        target=new URL(id,alternate);continue;
      }
      const mime=(res.headers.get("content-type")||"").toLowerCase().split(";")[0];
      if(!res.ok||!mime||!/^(?:video\/(?:mp2t|mpegts)|application\/(?:octet-stream|x-mpegts))$/.test(mime)||res.headers.has("content-encoding")){
        void res.body?.cancel().catch(()=>{});return fail(res.status===403?403:502);
      }
      const headers={"content-type":"video/mp2t","cache-control":"no-store","x-content-type-options":"nosniff"};
      if(request.method==="HEAD"){void res.body?.cancel().catch(()=>{});return new Response(null,{status:200,headers});}
      return res.body?new Response(finiteLiveBody(res.body),{status:200,headers}):fail(502);
    }
  }catch{}
  return fail(502);
}
