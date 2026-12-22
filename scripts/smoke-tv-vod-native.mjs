// Real compiled TV player, using only a generated synthetic red video.
import {spawn,spawnSync} from "node:child_process";
import {existsSync,readFileSync,mkdtempSync,mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
import {inflateSync} from "node:zlib";
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cmd=["google-chrome","google-chrome-stable","chromium","chromium-browser"].find(x=>spawnSync("which",[x]).status===0);
if(!cmd)throw Error("Chrome not installed");
const BASE="http://127.0.0.1:4246";
const worker=spawn("bunx",["wrangler@4","--cwd",".output","dev","--local","--ip","127.0.0.1","--port","4246"],{stdio:["ignore","pipe","pipe"]});
let workerLog="",chrome,ws,seq=0;
for(const s of [worker.stdout,worker.stderr])s.on("data",d=>workerLog=(workerLog+String(d)).slice(-4000));
const pending=new Map();
function call(method,params={}){
 const id=++seq;return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{pending.delete(id);reject(Error(method+" timed out"));},25000);
  pending.set(id,{resolve,reject,timeout});ws.send(JSON.stringify({id,method,params}));
 });
}
async function evaluate(expression){
 const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
 if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails).slice(0,900));
 return r.result?.value;
}
async function until(expr,description,ms=20000){
 const start=Date.now();
 while(Date.now()-start<ms){try{const result=await evaluate(expr);if(result)return result;}catch{}await wait(150)}
 throw Error("Timed out: "+description+" | "+await evaluate("location.href+' | '+document.body.innerText.slice(0,800)"));
}
// Chromium screenshots are ordinary non-interlaced 8-bit RGB/RGBA PNGs.
// Decode one pixel using Node's built-in zlib; no system packages are needed.
function pngPixel(png,x,y){
 let width,height,channels,parts=[];
 for(let at=8;at<png.length;){
  const size=png.readUInt32BE(at),type=png.toString("ascii",at+4,at+8),data=png.subarray(at+8,at+8+size);
  if(type==="IHDR"){width=data.readUInt32BE(0);height=data.readUInt32BE(4);assert.equal(data[8],8);channels=data[9]===2?3:data[9]===6?4:0;assert.ok(channels);assert.equal(data[12],0)}
  if(type==="IDAT")parts.push(data);
  if(type==="IEND")break;
  at+=12+size;
 }
 assert.ok(x>=0&&x<width&&y>=0&&y<height);
 const raw=inflateSync(Buffer.concat(parts)),length=width*channels;
 let prev=Buffer.alloc(length),offset=0;
 for(let row=0;row<=y;row++){
  const filter=raw[offset++],out=Buffer.alloc(length);
  for(let col=0;col<length;col++){
   const a=col>=channels?out[col-channels]:0,b=prev[col],c=col>=channels?prev[col-channels]:0,p=a+b-c;
   const predictor=filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):filter===4?(Math.abs(p-a)<=Math.abs(p-b)&&Math.abs(p-a)<=Math.abs(p-c)?a:Math.abs(p-b)<=Math.abs(p-c)?b:c):NaN;
   assert.ok(Number.isFinite(predictor));
   out[col]=(raw[offset++]+predictor)&255;
  }
  prev=out;
 }
 return [...prev.subarray(x*channels,x*channels+3)];
}
function installFixture(){
 const native=window.fetch.bind(window);
 const sources=[
  {url:"/zf-test/broken-4k.mp4",name:"Dublado 4K indisponível",quality:"4K",audio:"dub",audioDeclared:true,format:"mp4"},
  {url:"/zf-test/red-1080p.mp4",name:"Dublado 1080p",quality:"1080p",audio:"dub",audioDeclared:true,format:"mp4"},
  {url:"/zf-test/sub-4k.mp4",name:"Legendado 4K",quality:"4K",audio:"leg",audioDeclared:true,format:"mp4"}
 ];
 window.fetch=async function(input,options){
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
  const send=body=>new Response(JSON.stringify(body),{headers:{"content-type":"application/json"}});
  if(url.origin===location.origin&&url.pathname==="/api/item")return send({id:"tv-vod-fixture",type:"f",title:"Teste de reprodução nativa",tmdb:null,genres:[],streams:sources});
  if(url.origin===location.origin&&url.pathname==="/api/resolve-vod")return send({sources});
  return native(input,options);
 };
 try{localStorage.setItem("zangflix:ai-upscale","true")}catch{}
}
try{
 let online=false;
 for(let n=0;n<100;n++){
  if(worker.exitCode!==null)throw Error(workerLog);
  try{if((await fetch(BASE+"/api/tv/build",{signal:AbortSignal.timeout(1000)})).ok){online=true;break}}catch{}await wait(300);
 }
 assert.ok(online,workerLog);
 const profile=mkdtempSync(join(tmpdir(),"zf-native-chrome-"));
 chrome=spawn(cmd,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-allow-origins=*","--remote-debugging-port=0","--autoplay-policy=no-user-gesture-required","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const portFile=join(profile,"DevToolsActivePort");
 for(let n=0;n<100&&!existsSync(portFile);n++)await wait(150);
 assert.ok(existsSync(portFile),"Chrome devtools port unavailable");
 const port=Number(readFileSync(portFile,"utf8").split("\n")[0]);const targets=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);
 ws.addEventListener("message",e=>{const r=JSON.parse(e.data),p=pending.get(r.id);if(!p)return;clearTimeout(p.timeout);pending.delete(r.id);r.error?p.reject(Error(JSON.stringify(r.error))):p.resolve(r.result)});
 await new Promise(resolve=>ws.addEventListener("open",resolve,{once:true}));
 await call("Page.enable");await call("Runtime.enable");
 await call("Emulation.setFocusEmulationEnabled",{enabled:true});
 await call("Emulation.setDeviceMetricsOverride",{width:1280,height:720,mobile:false,deviceScaleFactor:1});
 await call("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 (Linux; Android 12; Smart TV) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 ZangFlixTV/2.9.2"});
 await call("Page.addScriptToEvaluateOnNewDocument",{source:"("+installFixture.toString()+")()"});
 const start=Date.now();
 await call("Page.navigate",{url:BASE+"/assistir/filme/tv-vod-fixture"});
 await until("(()=>{const v=document.querySelector('video.ydo-player-video');return v&&v.currentSrc.includes('red-1080p.mp4')&&v.currentTime>0.8&&v.videoWidth===640&&v.videoHeight===360&&!v.paused})()","decoded dubbed fallback");
 assert.ok(Date.now()-start<20000,"TV should recover promptly from broken source");
 const native=await evaluate("(()=>{const p=document.querySelector('.ydo-player-container'),v=p.querySelector('video'),s=getComputedStyle(v);return {marker:p.dataset.tvNativeVideo,opacity:s.opacity,filter:s.filter,canvases:p.querySelectorAll('canvas.ydo-hq-canvas').length,visible:s.visibility,source:v.currentSrc,quality:v.getVideoPlaybackQuality().totalVideoFrames}})()");
 assert.equal(native.marker,"true");assert.equal(native.opacity,"1");assert.equal(native.filter,"none");assert.equal(native.canvases,0);assert.equal(native.visible,"visible");assert.ok(native.quality>0);assert.ok(native.source.includes("red-1080p"));
 // Capture the composed screen, not a canvas copy of the source. Its center
 // must contain the actual red decoded video rather than a gray GPU surface.
 await wait(4500);
 const shot=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
 mkdirSync("artifacts",{recursive:true});
 const bytes=Buffer.from(shot.data,"base64");writeFileSync("artifacts/tv-vod-native.png",bytes);
 const [r,g,b]=pngPixel(bytes,640,360);
 assert.ok(r>170&&r>g+60&&r>b+60,"The visible video must be red rather than gray: "+[r,g,b]);
 const observations=await evaluate("JSON.parse(sessionStorage.getItem('zf-tv-vod-observations-v1')||'[]')");
 assert.ok(observations.some(([url,item])=>url.includes("red-1080p.mp4")&&item.height===360));
 console.log("PASS TV native decoded screen, no canvas/filter, dubbed fallback and measured resolution",native,"pixel",[r,g,b]);
}catch(error){
 console.error(workerLog);
 try{const s=await call("Page.captureScreenshot",{format:"png"});mkdirSync("artifacts",{recursive:true});writeFileSync("artifacts/tv-vod-failure.png",Buffer.from(s.data,"base64"))}catch{}
 throw error;
}finally{try{ws?.close()}catch{}try{chrome?.kill("SIGTERM")}catch{}worker.kill("SIGTERM")}
