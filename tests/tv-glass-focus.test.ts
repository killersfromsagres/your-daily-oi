import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
describe("TV glass and remote selection",()=>{
 test("uses a floating translucent rail with a solid fallback",()=>{
  const css=read("../src/styles/tv-reference.css");
  expect(css).toContain("inset:2vh auto 2vh 2vw");
  expect(css).toContain("--glass-bg:rgba(44,44,46,.50)");
  expect(css).toContain("backdrop-filter:blur(var(--glass-blur))");
  expect(css).toContain("background:rgba(30,30,32,.94)");
 });
 test("focus is drawn on home art and the full library without relying on hover",()=>{
  const css=read("../src/styles/tv-reference.css");
  expect(css).toContain(".zf-tv-library-card[data-tv-focus]:focus");
  expect(css).toContain("outline:var(--tv-focus-ring) solid #fff!important");
  expect(css).toContain(".zf-ref-card-art::after");
  expect(read("../src/routes/tv-home.tsx")).toContain("prefers-reduced-motion: reduce");
 });
});
