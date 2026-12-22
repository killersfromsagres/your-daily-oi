import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {tvArtworkUrl,tvArtworkSet} from "../src/lib/tv-artwork";
import {tvFailureMessage} from "../src/lib/tv-playback-plan";
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),"utf8");
describe("ZangFlix premium artwork and native live composition",()=>{
 test("official art requests bounded resolution while external URLs stay unchanged",()=>{
  const small="https://image.tmdb.org/t/p/w342/example.jpg";
  expect(tvArtworkUrl(small,"hero")).toContain("/w1280/");
  expect(tvArtworkUrl(small,"poster")).toContain("/w500/");
  expect(tvArtworkSet(small,"landscape")).toContain("780w");
  expect(tvArtworkUrl("https://example.org/t/p/w342/example.jpg","hero")).toBe("https://example.org/t/p/w342/example.jpg");
  expect(tvArtworkSet("https://example.org/x.jpg","hero")).toBeUndefined();
 });
 test("all three TV routes load exclusive premium styles without changing web UI",()=>{
  for(const route of ["tv-home","tv-title","tv-live"])expect(read("../src/routes/"+route+".tsx")).toContain("href:tvPremiumCss");
  const css=read("../src/styles/tv-cinema-premium.css");
  expect(css).toContain("isolation:auto!important");
  expect(css).toContain("filter:none!important");
  expect(css).toContain("zf-tv-cinema-overlay.is-hidden{display:none!important}");
  expect(css).toContain("outline:var(--tv-ring) solid #fff!important");
  expect(read("../src/routes/__root.tsx")).not.toContain("tvPremiumCss");
 });
 test("black frame, absent data and autoplay permission have bounded recovery",()=>{
  const player=read("../src/components/player/TvStreamPlayer.tsx");
  expect(player).toContain("picture:samplePicture()");
  expect(player).toContain("picture:currentPicture");
  expect(player).toContain("sampleCanvas.width=32;sampleCanvas.height=18");
  expect(player).toContain('lastFailure.reason==="black-picture"');
  expect(player).toContain("nativeRetried");
  expect(player).toContain("waitingGesture=false");
  expect(tvFailureMessage("black-picture")).toContain("imagem");
 });
});
