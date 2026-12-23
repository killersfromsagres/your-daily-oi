import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {tvArtworkSet} from "../src/lib/tv-artwork";
const read=(name:string)=>readFileSync(new URL("../"+name,import.meta.url),"utf8");
describe("TV-only lightweight rendering",()=>{
 test("poster candidates are bounded while cinema hero retains 1280px",()=>{
   const url="https://image.tmdb.org/t/p/original/sample.jpg";
   expect(tvArtworkSet(url,"poster")).toContain("185w");
   expect(tvArtworkSet(url,"poster")).not.toContain("780w");
   expect(tvArtworkSet(url,"hero")).toContain("1280w");
 });
 test("the performance layer is loaded only by dedicated TV screens",()=>{
   for(const route of ["tv-home","tv-title","tv-live"])expect(read("src/routes/"+route+".tsx")).toContain("href:tvPerformanceCss");
   expect(read("src/routes/__root.tsx")).not.toContain("tvPerformanceCss");
   expect(read("src/styles/tv-performance.css")).toContain("outline:3px solid #fff!important");
 });
 test("library replaces old page instead of accumulating decoded images",()=>{
   expect(read("src/components/tv/TvLibrary.tsx")).toContain("setItems(body.items)");
   expect(read("src/components/tv/TvLibrary.tsx")).toContain("library-previous");
 });
 test("access failure does not destroy a previously open, unconfigured TV session",()=>{
   const gate=read("src/components/tv/TvAccessGate.tsx");
   expect(gate).toContain("result.configured===false&&!result.locked");
   expect(gate).toContain("!confirmedDisabled.current");
   expect(gate).toContain('setState(result.locked?"locked":"open")');
 });
});
