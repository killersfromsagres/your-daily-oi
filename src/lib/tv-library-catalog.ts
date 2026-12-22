/** Full catalog index for the dedicated 10-foot TV UI only.
 * The original TV homepage intentionally has small featured rails, while
 * browsing films, series, anime must page through every canonical title.
 * This indexes metadata only: no stream URLs, episodes or TMDB hydration.
 */
import type {CatalogItem} from "./types";
import {cleanDisplayTitle} from "./catalog";
import type {TvRankedTitle} from "./tv-ranked-titles";

export type TvLibraryType="f"|"s"|"a";
export interface TvLibraryTile{
  id:string;type:TvLibraryType;title:string;posterUrl:string;genres:string[];tmdbId?:number;rating?:number;voteCount?:number;popularity?:number;
}
export interface TvLibraryResult{
  type:TvLibraryType;genre:string;page:number;pageSize:number;
  total:number;pageCount:number;items:TvLibraryTile[];rankedCount?:number;
  genres:Array<{name:string;count:number}>;
}
const INDEX=new WeakMap<Map<string,CatalogItem>,Record<TvLibraryType,TvLibraryTile[]>>();
const n=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();
const metric=(value:unknown,max=Infinity):number|undefined=>typeof value==="number"&&Number.isFinite(value)&&value>0&&value<=max?value:undefined;
export function tvLibraryScore(item:TvLibraryTile):number{
  const rating=metric(item.rating,10);
  if(rating===undefined)return -1;
  const votes=metric(item.voteCount);
  // Bayesian shrinkage only when a legitimate vote count is present.
  const confidence=votes===undefined?rating:(votes*rating+200*6)/(votes+200);
  return confidence+(Math.log1p(metric(item.popularity)??0)*.05);
}
export function compareTvLibrary(a:TvLibraryTile,b:TvLibraryTile):number{
  return tvLibraryScore(b)-tvLibraryScore(a)||(metric(b.popularity)??0)-(metric(a.popularity)??0)||(metric(b.voteCount)??0)-(metric(a.voteCount)??0)||a.title.localeCompare(b.title,"pt-BR",{sensitivity:"base"})||a.id.localeCompare(b.id);
}
export function indexTvLibrary(catalog:Map<string,CatalogItem>):Record<TvLibraryType,TvLibraryTile[]>{
  const old=INDEX.get(catalog);if(old)return old;
  const data:Record<TvLibraryType,TvLibraryTile[]>={f:[],s:[],a:[]};
  const seen=new Set<string>();
  for(const item of catalog.values()){
    if(item.alias||!["f","s","a"].includes(item.type))continue;
    const key=item.type+":"+item.id;
    if(seen.has(key))continue;
    seen.add(key);
    const meta=item.tmdb;
    const rating=metric(meta?.voteAverage,10);
    const votes=metric(meta&&"voteCount" in meta?meta.voteCount:undefined);
    const popularity=metric(meta&&"popularity" in meta?meta.popularity:undefined);
    data[item.type].push({
      id:item.id,type:item.type,title:cleanDisplayTitle(item.title),
      ...(item.tmdbId?{tmdbId:item.tmdbId}:{}),
      posterUrl:(item.posterUrl||"").replace(
        /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//i,
        "https://image.tmdb.org/t/p/w500/"),
      genres:(item.genres||[]).filter(Boolean),
      ...(rating!==undefined?{rating}:{}),...(votes!==undefined?{voteCount:votes}:{}),...(popularity!==undefined?{popularity}:{}),
    });
  }
  data.f.sort(compareTvLibrary);data.s.sort(compareTvLibrary);data.a.sort(compareTvLibrary);
  INDEX.set(catalog,data);
  return data;
}
export function tvLibraryPage(catalog:Map<string,CatalogItem>,type:TvLibraryType,
  genre:string,page:number,pageSize=42,ranked:readonly TvRankedTitle[]=[]):TvLibraryResult{
  const all=indexTvLibrary(catalog)[type];
  const counts=new Map<string,{name:string;count:number}>();
  for(const item of all)for(const label of new Set(item.genres.map(n))){
    if(!label)continue;
    const current=counts.get(label);
    if(current)current.count++;
    else counts.set(label,{name:item.genres.find(g=>n(g)===label)!,count:1});
  }
  const genres=[...counts.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,"pt-BR"));
  const safeGenre=genre&&genre!=="Todos"&&counts.has(n(genre))
    ?counts.get(n(genre))!.name:"Todos";
  const filtered=safeGenre==="Todos"?all:all.filter(item=>item.genres.some(g=>n(g)===n(safeGenre)));
  const remote=new Map(ranked.map(item=>[item.id,item] as const));
  const match=ranked.length?filtered.map(item=>{
    const m=item.tmdbId?remote.get(item.tmdbId):undefined;
    return m?{...item,rating:m.rating,voteCount:m.votes,popularity:m.popularity}:item;
  }).sort(compareTvLibrary):filtered;
  const safeSize=Math.min(60,Math.max(12,Math.floor(pageSize)||42));
  const pages=Math.max(1,Math.ceil(match.length/safeSize));
  const safePage=Math.max(1,Math.min(pages,Math.floor(page)||1));
  return {type,genre:safeGenre,page:safePage,pageSize:safeSize,
    total:match.length,pageCount:pages,rankedCount:match.filter(item=>metric(item.rating,10)!==undefined).length,
    items:match.slice((safePage-1)*safeSize,safePage*safeSize),genres};
}
