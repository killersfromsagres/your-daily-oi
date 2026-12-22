/** Source-aware scores and artwork. No rating is fabricated or relabeled. */
export type TvCardKey={id:string;type:"f"|"s"|"a"};
export type TvCardMetadata=TvCardKey&{rating?:number;imdbRating?:number;backdropUrl?:string;overview?:string;year?:number;genres?:string[]};
export const tvCardKey=(item:TvCardKey)=>item.type+":"+item.id;
export function validTvRating(value:unknown):number|undefined {
  return typeof value==="number"&&Number.isFinite(value)&&value>0&&value<=10?value:undefined;
}
export function tvDisplayRating(value:{rating?:number;imdbRating?:number}):{source:"IMDb"|"TMDB";value:number}|null {
  const imdb=validTvRating(value.imdbRating),tmdb=validTvRating(value.rating);
  return imdb!==undefined?{source:"IMDb",value:imdb}:tmdb!==undefined?{source:"TMDB",value:tmdb}:null;
}
export function tvCastProfile(path:string|null|undefined):string {
  return typeof path==="string"&&/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(path)?"https://image.tmdb.org/t/p/w185"+path:"";
}
export function parseTvCardKeys(raw:string|null):TvCardKey[]{
  if(!raw||raw.length>2200)return [];
  try{
    const parsed:unknown=JSON.parse(raw);
    if(!Array.isArray(parsed)||parsed.length>8)return [];
    const seen=new Set<string>();
    return parsed.flatMap((item:unknown)=>{
      if(!item||typeof item!=="object")return [];
      const {id,type}=item as Record<string,unknown>;
      if(typeof id!=="string"||!id||id.length>150||(type!=="f"&&type!=="s"&&type!=="a"))return [];
      const k=tvCardKey({id,type});if(seen.has(k))return [];seen.add(k);return [{id,type}];
    });
  }catch{return []}
}
