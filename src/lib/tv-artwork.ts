/** TV-only artwork delivery. Recognize the official TMDB image host only;
 * preserve every other provider URL and never upscale a low resolution image. */
export type TvArtKind="hero"|"landscape"|"poster";
export function tvArtworkUrl(url:string|undefined|null,kind:TvArtKind):string{
 if(!url)return "";
 const size=kind==="hero"?"w1280":kind==="landscape"?"w780":"w500";
 return url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\//i,"$1"+size+"/");
}
export function tvArtworkSet(url:string|undefined|null,kind:TvArtKind):string|undefined{
 if(!url||!/^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w\d+)\//i.test(url))return undefined;
 const sizes=kind==="hero"?[780,1280]:kind==="landscape"?[300,780,1280]:[342,500,780];
 return sizes.map(width=>url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\//i,"$1w"+width+"/")+" "+width+"w").join(", ");
}
