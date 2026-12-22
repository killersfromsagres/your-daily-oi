import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {validTvRating,tvDisplayRating,parseTvCardKeys,tvCastProfile} from "../src/lib/tv-card-metadata";
import {isTvProtectedApi} from "../src/server/tv-access";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
describe("Studio rating accuracy and TV-only assets",()=>{
 test("IMDb only displays its own genuine score; TMDB keeps its label",()=>{
   expect(tvDisplayRating({rating:8.2})).toEqual({source:"TMDB",value:8.2});
   expect(tvDisplayRating({rating:8.2,imdbRating:7.9})).toEqual({source:"IMDb",value:7.9});
   expect(tvDisplayRating({rating:8.2,imdbRating:NaN})).toEqual({source:"TMDB",value:8.2});
   expect(tvDisplayRating({rating:0,imdbRating:11})).toBeNull();
   expect(validTvRating("8.2")).toBeUndefined();
 });
 test("only official valid profile paths; missing profiles have no borrowed person",()=>{
   expect(tvCastProfile("/portrait.jpg")).toBe("https://image.tmdb.org/t/p/w185/portrait.jpg");
   expect(tvCastProfile(null)).toBe("");
   expect(tvCastProfile("https://example.org/face.jpg")).toBe("");
   expect(tvCastProfile("/../bad.jpg")).toBe("");
 });
 test("metadata batched, deduplicated and limited; TV access rules applied",()=>{
   expect(parseTvCardKeys(JSON.stringify([{id:"123",type:"f"},{id:"123",type:"f"},{id:"123",type:"s"},{id:"1",type:"x"}]))).toEqual([{id:"123",type:"f"},{id:"123",type:"s"}]);
   expect(parseTvCardKeys(JSON.stringify(Array.from({length:9},(_,n)=>({id:String(n),type:"f"}))))).toEqual([]);
   const url=new URL("https://example.org/api/tv/cards");
   expect(isTvProtectedApi(new Request(url),url)).toBe(true);
 });
 test("Studio stylesheet is limited to catalog and detail, with reduced motion and separate player",()=>{
   for(const name of ["tv-home","tv-title"])expect(read("../src/routes/"+name+".tsx")).toContain("href:tvStudioCinemaCss");
   expect(read("../src/routes/tv-live.tsx")).not.toContain("tvStudioCinemaCss");
   expect(read("../src/routes/__root.tsx")).not.toContain("tvStudioCinemaCss");
   expect(read("../src/components/tv/TvRating.tsx")).toContain("IntersectionObserver");
   expect(read("../src/styles/tv-studio-cinema.css")).toContain("prefers-reduced-motion:reduce");
   expect(read("../src/styles/tv-studio-cinema.css")).not.toContain("backdrop-filter:");
 });
});
