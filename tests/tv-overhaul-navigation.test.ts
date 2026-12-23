import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
describe("TV navigation and glass overhaul",()=>{
 test("root back opens confirmation and modal has cancel and confirm controls",()=>{
  const home=read("../src/routes/tv-home.tsx");
  expect(home).toContain("setExitOpen(true)");
  expect(home).toContain('data-tv-modal="true"');
  expect(home).toContain('data-tv-focus="exit-cancel"');
  expect(home).toContain('zangflix://exit');
  expect(read("../android/app/src/main/java/com/zangflix/app/MainActivity.java")).toContain('new AlertDialog.Builder(this)');
 });
 test("catalog loads more on D-pad focus, not only click",()=>{
  const catalog=read("../src/components/tv/TvLibrary.tsx");
  expect(catalog).toContain("setItems(body.items)");
  expect(catalog).toContain("library-previous");
  expect(catalog).not.toContain("if(index>=items.length-columns*2)loadMore()");
  expect(catalog).toContain("requestedPage.current=page+1");
  expect(read("../src/routes/tv-live.tsx")).toContain("i>=visible.length-columns*2");
 });
 test("focus manager limits controls to active modal and avoids delayed scroll",()=>{
  const focus=read("../src/lib/tv-focus.ts");
  expect(focus).toContain("new MutationObserver(invalidate)");
  expect(focus).toContain('data-tv-modal="true"');
  expect(focus).toContain('setAttribute("data-tv-focused","true")');
  expect(focus).toContain('scrollIntoView({behavior:"auto"');
 });
 test("white ring applies to library, home, live and episodes",()=>{
  const css=read("../src/styles/tv-reference.css");
  for(const selector of ["zf-tv-library-card","zf-poster-tile","zf-live-card","zf-detail-episode"])
   expect(css).toContain("."+selector+'[data-tv-focus]:focus');
  expect(css).toContain("outline:var(--tv-ring,4px) solid #fff!important");
 });
});
