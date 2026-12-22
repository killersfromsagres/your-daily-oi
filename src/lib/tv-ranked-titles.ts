/** Minimal legitimate TMDB discover metadata for TV catalog recommendations. */
export interface TvRankedTitle { id:number; rating:number; votes:number; popularity:number; backdropUrl:string; overview:string; year:number|null }
const normalize=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
const movieGenres:Record<string,number>={"acao":28,"aventura":12,"animacao":16,"comedia":35,"crime":80,"documentario":99,"drama":18,"familia":10751,"fantasia":14,"historia":36,"terror":27,"musica":10402,"misterio":9648,"romance":10749,"ficcao cientifica":878,"thriller":53,"suspense":53,"guerra":10752,"faroeste":37};
const seriesGenres:Record<string,number>={"acao":10759,"aventura":10759,"animacao":16,"comedia":35,"crime":80,"documentario":99,"drama":18,"familia":10751,"fantasia":10765,"ficcao cientifica":10765,"misterio":9648,"guerra":10768,"faroeste":37,"reality":10764,"novela":10766};
export function tvDiscoverGenre(type:"f"|"s"|"a",genre:string):string {
  const g=(type==="f"?movieGenres:seriesGenres)[normalize(genre)];
  return [...new Set([...(type==="a"?[16]:[]),...(g?[g]:[])])].join(",");
}
export function parseTvRankedTitles(raw:unknown):TvRankedTitle[]{
  if(!raw||typeof raw!=="object"||!("results" in raw)||!Array.isArray(raw.results))return [];
  return raw.results.flatMap((entry:unknown)=>{
    if(!entry||typeof entry!=="object")return [];
    const d=entry as Record<string,unknown>;
    const id=d.id,rating=d.vote_average,votes=d.vote_count,popularity=d.popularity;
    if(typeof id!=="number"||!Number.isSafeInteger(id)||id<=0||typeof rating!=="number"||!Number.isFinite(rating)||rating<=0||rating>10||typeof votes!=="number"||!Number.isFinite(votes)||votes<=0||typeof popularity!=="number"||!Number.isFinite(popularity)||popularity<0)return [];
    const path=typeof d.backdrop_path==="string"&&/^\/[a-z0-9_-]+\.(jpg|png|webp)$/i.test(d.backdrop_path)?d.backdrop_path:"";
    const date=String(d.release_date||d.first_air_date||"");
    return [{id,rating,votes,popularity,backdropUrl:path?"https://image.tmdb.org/t/p/w1280"+path:"",overview:typeof d.overview==="string"?d.overview:"",year:/^\d{4}-/.test(date)?Number(date.slice(0,4)):null}];
  });
}
