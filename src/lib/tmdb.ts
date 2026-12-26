import type { CastMember, TmdbData } from "./types";
import { selectBestBackdrop, type BackdropArtwork } from "./backdrop-selection";

const BASE = "https://api.themoviedb.org/3";
const DEFAULT_TOKEN =
  "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJkNzg1NjM4YWUyMjVlZjU2YmMyZTY0MWZiMWQ0ZmEzMCIsIm5iZiI6MTc4ODA1NjI4Mi4wOTQsInN1YiI6IjZhOTM5MmRhMjY3N2UzZDAzMDVhZTg1OSIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.7BB7PS-QrWu7zpaY9Eu47eXYLwlOkq1QVVGs7uxre_A";
const DEFAULT_KEY = "d785638ae225ef56bc2e641fb1d4fa30";

const TOKEN = process.env.TMDB_READ_TOKEN || DEFAULT_TOKEN;
const API_KEY = process.env.TMDB_API_KEY || DEFAULT_KEY;

async function tmdbFetch(path: string, bounded = false): Promise<unknown> {
  const separator = path.includes("?") ? "&" : "?";
  try {
    const res = await fetch(`${BASE}${path}${separator}language=pt-BR`, {
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      next: { revalidate: 86400 },
      ...(bounded ? { signal: AbortSignal.timeout(4000) } : {}),
    } as RequestInit);
    if (res.ok) return await res.json();
  } catch {
    // Tenta fallback com api_key na query string
  }

  // Fallback via api_key
  const resFallback = await fetch(`${BASE}${path}${separator}api_key=${API_KEY}&language=pt-BR`, {
    headers: { "Content-Type": "application/json" },
    ...(bounded ? { signal: AbortSignal.timeout(3000) } : {}),
  });
  if (!resFallback.ok) throw new Error(`TMDB ${resFallback.status}`);
  return await resFallback.json();
}

export interface TmdbEpisodeItem {
  numero: number;
  nome: string;
  sinopse: string;
  still: string | null;
  duracao: string | null;
}

export async function getTmdbSeasonEpisodes(
  tmdbId: number,
  seasonNumber: number
): Promise<TmdbEpisodeItem[]> {
  try {
    const data = (await tmdbFetch(`/tv/${tmdbId}/season/${seasonNumber}?`)) as {
      episodes?: Array<{
        episode_number: number;
        name?: string;
        overview?: string;
        still_path?: string | null;
        runtime?: number | null;
      }>;
    } | null;
    if (!data || !Array.isArray(data.episodes)) return [];
    return data.episodes.map((ep) => ({
      numero: ep.episode_number,
      nome: ep.name || `Episódio ${ep.episode_number}`,
      sinopse: ep.overview || "",
      still: ep.still_path ? `https://image.tmdb.org/t/p/w780${ep.still_path}` : null,
      duracao: ep.runtime ? `${ep.runtime} min` : null,
    }));
  } catch {
    return [];
  }
}

export async function getTmdbTvSeasons(
  tmdbId: number
): Promise<Array<{ season_number: number; episode_count: number }> | null> {
  try {
    const details = (await tmdbFetch(`/tv/${tmdbId}?`)) as Record<string, unknown> | null;
    if (!details || !Array.isArray(details["seasons"])) return null;
    return (details["seasons"] as Record<string, unknown>[]).map((s) => ({
      season_number: Number(s["season_number"] ?? 0),
      episode_count: Number(s["episode_count"] ?? 0),
    }));
  } catch {
    return null;
  }
}

export async function getTmdbData(tmdbId: number, type: "f" | "s", options: {highResolutionBackdrop?:boolean} = {}): Promise<TmdbData | null> {
  try {
    const mediaType = type === "f" ? "movie" : "tv";
    const [details, credits, videos] = await Promise.all([
      tmdbFetch(`/${mediaType}/${tmdbId}?append_to_response=${options.highResolutionBackdrop ? "images&include_image_language=null,en,pt" : ""}&`, type === "f").catch(() => null),
      tmdbFetch(`/${mediaType}/${tmdbId}/credits?`, type === "f").catch(() => null),
      tmdbFetch(`/${mediaType}/${tmdbId}/videos?`, type === "f").catch(() => null),
    ]);

    const d = details as Record<string, unknown> | null;
    const c = credits as { cast?: Record<string, unknown>[] } | null;
    const v = videos as { results?: Record<string, unknown>[] } | null;

    if (!d) return null;

    const trailer = v?.results?.find(
      (r) => r["site"] === "YouTube" && r["type"] === "Trailer"
    ) ?? v?.results?.[0];

    const cast: CastMember[] = (c?.cast ?? []).slice(0, 10).map((m) => ({
      id: Number(m["id"]),
      name: String(m["name"] ?? ""),
      character: String(m["character"] ?? ""),
      profilePath: m["profile_path"] ? String(m["profile_path"]) : null,
    }));

    const images=d["images"] as {backdrops?:BackdropArtwork[]}|undefined;
    const artwork=options.highResolutionBackdrop && Array.isArray(images?.backdrops)
      ? selectBestBackdrop(images.backdrops) : null;
    const backdropPath = artwork?.file_path || (d["backdrop_path"] ? String(d["backdrop_path"]) : null);
    const releaseDate = String(d["release_date"] ?? d["first_air_date"] ?? "");
    const runtime = typeof d["runtime"] === "number" ? d["runtime"] : null;
    const seasonsCount = typeof d["number_of_seasons"] === "number" ? d["number_of_seasons"] : null;

    return {
      ...(typeof d["title"] === "string" && d["title"].trim()
        ? {title: d["title"].trim() as string}
        : typeof d["name"] === "string" && d["name"].trim()
          ? {title: d["name"].trim() as string} : {}),
      overview: String(d["overview"] ?? ""),
      voteAverage: Number(d["vote_average"] ?? 0),
      backdropPath,
      backdropUrl: backdropPath ? `https://image.tmdb.org/t/p/original${backdropPath}` : null,
      ...(artwork ? {backdropWidth:artwork.width,backdropHeight:artwork.height} : {}),
      trailerId: trailer ? String(trailer["key"]) : null,
      cast,
      releaseYear: releaseDate ? Number(releaseDate.slice(0, 4)) : null,
      runtime,
      seasonsCount,
    };
  } catch {
    return null;
  }
}


/** One lightweight official backdrop request for the TV-only hero selection.
 * Reuses the existing server's configured API credentials; no cast/video fetch. */
export async function getTmdbHeroLite(tmdbId:number):Promise<{
  backdropUrl:string;overview:string;year:number|null;rating:number;
}|null>{
  if(!Number.isSafeInteger(tmdbId)||tmdbId<=0)return null;
  const uri=BASE+"/movie/"+tmdbId+"?language=pt-BR";
  const parse=async(r:Response)=>{
    if(!r.ok)return null;
    const d=await r.json() as Record<string,unknown>;
    const path=typeof d["backdrop_path"]==="string"?d["backdrop_path"]:"";
    if(!/^\/[a-z0-9_\-/]+\.(jpg|png|webp)$/i.test(path))return null;
    const rawDate=typeof d["release_date"]==="string"?d["release_date"]:"";
    return {backdropUrl:"https://image.tmdb.org/t/p/w1280"+path,
      overview:typeof d["overview"]==="string"?d["overview"]:"",
      rating:typeof d["vote_average"]==="number"?d["vote_average"]:0,
      year:/^\d{4}-/.test(rawDate)?Number(rawDate.slice(0,4)):null};
  };
  try{
    const r=await fetch(uri,{headers:{Authorization:"Bearer "+TOKEN},
      signal:AbortSignal.timeout(4600)});
    const data=await parse(r);
    if(data)return data;
  }catch{/* fall back to TMDB key */}
  try{
    const r=await fetch(uri+"&api_key="+encodeURIComponent(API_KEY),{
      signal:AbortSignal.timeout(4600)});
    return await parse(r);
  }catch{return null}
}

/** Only the TV catalog calls these bounded discover queries. Results are cached,
 * with request deadlines, so genre navigation never hydrates thousands of titles. */
import {parseTvRankedTitles,tvDiscoverGenre,type TvRankedTitle} from "./tv-ranked-titles";
const tvRankCache=new Map<string,{until:number;promise:Promise<TvRankedTitle[]>}>();
export function getTvRankedTitles(type:"f"|"s"|"a",genre="Todos"):Promise<TvRankedTitle[]>{
  const withGenres=tvDiscoverGenre(type,genre);
  const key=type+":"+withGenres,now=Date.now(),old=tvRankCache.get(key);
  if(old&&old.until>now)return old.promise;
  if(tvRankCache.size>=64)tvRankCache.delete(tvRankCache.keys().next().value!);
  const path=type==="f"?"movie":"tv";
  const fetchPage=async(sort:string,page:number)=>{
    const params=new URLSearchParams({language:"pt-BR",include_adult:"false",sort_by:sort,page:String(page),"vote_count.gte":type==="f"?"100":"35"});
    if(withGenres)params.set("with_genres",withGenres);
    const uri=BASE+"/discover/"+path+"?"+params;
    try{
      const response=await fetch(uri,{headers:{Authorization:"Bearer "+TOKEN},signal:AbortSignal.timeout(2000)});
      if(response.ok)return parseTvRankedTitles(await response.json());
    }catch{}
    try{
      const response=await fetch(uri+"&api_key="+encodeURIComponent(API_KEY),{signal:AbortSignal.timeout(1200)});
      if(response.ok)return parseTvRankedTitles(await response.json());
    }catch{}
    return [];
  };
  const record={until:now+4*60*60*1000,promise:Promise.resolve([] as TvRankedTitle[])};
  record.promise=Promise.all([fetchPage("popularity.desc",1),fetchPage("popularity.desc",2),fetchPage("vote_average.desc",1),fetchPage("vote_average.desc",2)]).then(pages=>{
    const results=[...new Map(pages.flat().map(title=>[title.id,title] as const)).values()];
    if(!results.length)record.until=Date.now()+120000;
    return results;
  });
  tvRankCache.set(key,record);
  return record.promise;
}

/** Lightweight TV-only detail. Cached independently of stream URLs and episode
 * trees. The optional licensed OMDb integration is never required for playback.
 * IMDb is displayed only when that exact external identity has a verified score. */
import {validTvRating,type TvCardMetadata} from "./tv-card-metadata";
type TvLiteCard=Omit<TvCardMetadata,"type"|"id"|"genres">;
const tvCardCache=new Map<string,{until:number;promise:Promise<TvLiteCard>}>();
export function getTvLiteCard(tmdbId:number,type:"f"|"s"|"a"):Promise<TvLiteCard>{
  if(!Number.isSafeInteger(tmdbId)||tmdbId<=0)return Promise.resolve({});
  const media=type==="f"?"movie":"tv",key=media+":"+tmdbId,now=Date.now();
  const old=tvCardCache.get(key);if(old&&old.until>now)return old.promise;
  if(tvCardCache.size>=1600)tvCardCache.delete(tvCardCache.keys().next().value!);
  const record={until:now+8*3600000,promise:Promise.resolve({} as TvLiteCard)};
  record.promise=(async()=>{
    const uri=BASE+"/"+media+"/"+tmdbId+"?language=pt-BR&append_to_response=external_ids";
    let d:Record<string,unknown>|null=null;
    try{const r=await fetch(uri,{headers:{Authorization:"Bearer "+TOKEN},signal:AbortSignal.timeout(2300)});if(r.ok)d=await r.json() as Record<string,unknown>}catch{}
    if(!d)try{const r=await fetch(uri+"&api_key="+encodeURIComponent(API_KEY),{signal:AbortSignal.timeout(1500)});if(r.ok)d=await r.json() as Record<string,unknown>}catch{}
    if(!d){record.until=Date.now()+120000;return {}}
    const rating=validTvRating(d.vote_average);
    const date=String(d.release_date||d.first_air_date||"");
    const path=typeof d.backdrop_path==="string"&&/^\/[a-z0-9_-]+\.(jpg|png|webp)$/i.test(d.backdrop_path)?d.backdrop_path:"";
    const data:TvLiteCard={...(rating!==undefined?{rating}:{}),...(path?{backdropUrl:"https://image.tmdb.org/t/p/w1280"+path}:{}),...(typeof d.overview==="string"?{overview:d.overview}:{}),...(/^\d{4}-/.test(date)?{year:Number(date.slice(0,4))}:{})};
    // The administrator may supply a key ONLY for a provider licensed for this use.
    const omdb=process.env.OMDB_API_KEY;
    const ext=d.external_ids as {imdb_id?:unknown}|null|undefined;
    const imdbId=d.imdb_id||ext?.imdb_id;
    if(omdb&&typeof imdbId==="string"&&/^tt\d{5,12}$/.test(imdbId)){
      try{
        const params=new URLSearchParams({apikey:omdb,i:imdbId,r:"json"});
        const response=await fetch("https://www.omdbapi.com/?"+params,{signal:AbortSignal.timeout(1800)});
        if(response.ok){
          const result=await response.json() as {Response?:string;imdbID?:string;imdbRating?:string};
          const score=validTvRating(Number(result.imdbRating));
          if(result.Response==="True"&&result.imdbID===imdbId&&score!==undefined)data.imdbRating=score;
        }
      }catch{}
    }
    return data;
  })();
  tvCardCache.set(key,record);return record.promise;
}

