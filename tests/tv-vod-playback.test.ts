import {describe,expect,test} from "bun:test";
import {readFileSync} from "node:fs";
import {createTvFrameWatchdog,tvVideoReady,tvVodStartupDeadline,tvVodScoreAdjustment} from "../src/lib/tv-vod-playback";
import {bestVodSourceIndex,nextVodSourceIndex} from "../src/lib/vod-source-quality";
import type {StreamSource} from "../src/lib/types";
const source=(url:string,quality:string,audio:"dub"|"leg"="dub",format:"mp4"|"hls"|"dash"="mp4"):StreamSource=>({url,quality,audio,format});
describe("Native TV video and expedited dubbed selection",()=>{
 test("a known good Full HD recording beats a false 4K label, foreign audio, and a recently failed server",()=>{
   const streams=[source("/fake-4k.mp4","4K"),source("/good.mp4","Auto"),source("/sub.mp4","4K","leg"),source("/broken-4k.mp4","4K")];
   const obs=new Map([["/fake-4k.mp4",{height:360,startupMs:5900,timestamp:0}],["/good.mp4",{height:1080,startupMs:750,timestamp:0}]]);
   expect(bestVodSourceIndex(streams,{tvPlayback:true,tvObservations:obs,failedUrls:new Set(["/broken-4k.mp4"])})).toBe(1);
   expect(nextVodSourceIndex(streams,0,new Set(["/broken-4k.mp4"]),{tvPlayback:true,tvObservations:obs})).toBe(1);
 });
 test("fast starts are a tie breaker, never fabricated picture quality or dubbed status",()=>{
   const a=source("/a.mp4","1080p"),b=source("/b.mp4","1080p");
   const obs=new Map([[a.url,{height:1080,startupMs:6100,timestamp:0}],[b.url,{height:1080,startupMs:700,timestamp:0}]]);
   expect(bestVodSourceIndex([a,b],{tvPlayback:true,tvObservations:obs})).toBe(1);
   expect(bestVodSourceIndex([source("/hd.mp4","1080p"),source("/sd.mp4","480p")],{tvPlayback:true})).toBe(0);
   expect(tvVodScoreAdjustment(source("/a.mpd","1080p","dub","dash"))).toBeLessThan(tvVodScoreAdjustment(a));
 });
 test("TV quickly tries alternatives but gives a lone source and loaded metadata additional time",()=>{
   expect(tvVodStartupDeadline(3,false)).toBe(6500);
   expect(tvVodStartupDeadline(3,true)).toBe(10000);
   expect(tvVodStartupDeadline(1,false)).toBe(14000);
   expect(tvVideoReady({videoWidth:0,videoHeight:0,readyState:4})).toBe(false);
   expect(tvVideoReady({videoWidth:1920,videoHeight:1080,readyState:2})).toBe(true);
 });
 test("audio-only clock and a previously working but stalled decoder are recovered",()=>{
   const check=createTvFrameWatchdog();
   expect(check({now:0,time:0,width:0,height:0,frames:0,active:true})).toBe(false);
   expect(check({now:6000,time:6,width:0,height:0,frames:0,active:true})).toBe(true);
   const frozen=createTvFrameWatchdog();
   expect(frozen({now:0,time:0,width:1920,height:1080,frames:20,active:true})).toBe(false);
   expect(frozen({now:6000,time:6,width:1920,height:1080,frames:20,active:true})).toBe(true);
 });
 test("healthy, paused, hidden, seeking or unsupported frame counters don't cause a false failover",()=>{
   const check=createTvFrameWatchdog();
   for(let i=0;i<20;i++)expect(check({now:i*2000,time:i*2,width:1920,height:1080,frames:i*50,active:true})).toBe(false);
   expect(check({now:40000,time:40,width:1920,height:1080,frames:950,active:false})).toBe(false);
   expect(check({now:60000,time:40,width:1920,height:1080,frames:950,active:true})).toBe(false);
   for (const frames of [0,null]) {
     const legacy=createTvFrameWatchdog();
     expect(legacy({now:0,time:0,width:1280,height:720,frames,active:true})).toBe(false);
     expect(legacy({now:20000,time:20,width:1280,height:720,frames,active:true})).toBe(false);
   }
 });
 test("APK 2.9.3 retains the native visible video guard for older hosted builds",()=>{
   const java=readFileSync(new URL("../android/app/src/main/java/com/zangflix/app/MainActivity.java",import.meta.url),"utf8");
   const gradle=readFileSync(new URL("../android/app/build.gradle.kts",import.meta.url),"utf8");
   expect(gradle).toContain('versionCode = 17');
   expect(gradle).toContain('versionName = "2.9.3"');
   expect(java).toContain("ensureNativeTvVideo(view)");
   expect(java).toContain("!tvEdition || web != view");
   expect(java).toContain("location.origin!=='https://zangflix.lovable.app'");
   expect(java).toContain("opacity:1!important;visibility:visible!important;filter:none!important");
   expect(java).toContain("canvas.ydo-hq-canvas{display:none!important}");
 });
 test("TV only uses the native surface; desktop/mobile retain optional HQ",()=>{
   const player=readFileSync(new URL("../src/components/player/OwnPlayer.tsx",import.meta.url),"utf8");
   const css=readFileSync(new URL("../src/styles/tv-cinema-focus.css",import.meta.url),"utf8");
   expect(player).toContain('const hqStrategy = tvPlayback ? "native"');
   expect(player).toContain("const nativeHqFallback = !tvPlayback");
   expect(player).toContain("{!tvPlayback && <canvas");
   expect(player).toContain('data-tv-native-video={tvPlayback ? "true"');
   expect(css).toContain('filter:none!important');
   expect(player).toContain("hqSupported={!tvPlayback}");
 });
});
