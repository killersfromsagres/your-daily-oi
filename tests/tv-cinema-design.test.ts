import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {tvGridColumns} from "../src/lib/tv-grid";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
describe("Dedicated TV cinema design",()=>{
 test("style and focus are isolated to TV application routes",()=>{
  for(const name of ["tv-home","tv-live","tv-title"]){
   const route=read("../src/routes/"+name+".tsx");
   expect(route).toContain('data-tv-design="cinema"');
   expect(route).toContain('href:tvCinemaDesignCss');
  }
  const root=read("../src/routes/__root.tsx");
  expect(root).not.toContain('href: tvCinemaDesignCss');
  expect(root).toContain('const removeRemote=installTvRemoteNavigation()');
  expect(read("../src/styles/tv-cinema-focus.css")).toContain('html[data-zf-tv-app-watch="true"]');
  expect(read("../src/lib/tv-remote.ts")).toContain("data-tv-watch-focused");
 });
 test("every focused surface has a high contrast outline and no heavy transform",()=>{
  const css=read("../src/styles/tv-cinema-design.css");
  expect(css).toContain('outline:var(--tv-ring) solid #fff!important');
  for(const className of ["zf-poster-tile","zf-tv-library-card","zf-detail-episode","zf-live-card","zf-search-tile","zf-arena-match"])
   expect(css).toContain(className);
  expect(css).toContain("backdrop-filter:none");expect(css).toContain("prefers-reduced-motion:reduce");
  expect(css).not.toMatch(/backdrop-filter:\s*blur\(/);
 });
 test("responsive search rows and home selection restoration",()=>{
  expect([1920,900,600].map(n=>tvGridColumns(n,"search"))).toEqual([4,3,2]);
  const home=read("../src/routes/tv-home.tsx");
  expect(home).toContain("zf-tv-home-section");expect(home).toContain("Math.floor(index/searchColumns)");
  const focus=read("../src/lib/tv-focus.ts");
  expect(focus).toContain("pendingRestore");expect(focus).toContain('container.addEventListener("focusout", loseFocus)');
  expect(focus).toContain("const center=rect.left+rect.width/2");
 });
 test("compatible hosted UI stays usable with installed Android TV runtime",()=>{
  const build=read("../src/lib/tv-build.ts");
  expect(build).toContain('"2.9.1"');expect(build).toContain('"panorama-3"');
 });
});
