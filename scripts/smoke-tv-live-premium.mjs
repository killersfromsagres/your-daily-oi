// Real compiled TV player, using synthetic black and red videos.
import {spawn,spawnSync} from "node:child_process";
import {existsSync,readFileSync,mkdtempSync,mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
import {inflateSync} from "node:zlib";
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cmd=["google-chrome","google-chrome-stable","chromium","chromium-browser"].find(x=>spawnSync("which",[x]).status===0);
if(!cmd)throw Error("Chrome not installed");
const BASE="http://127.0.0.1:4247";
const worker=spawn("bunx",["wrangler@4","--cwd",".output","dev","--local","--ip","127.0.0.1","--port","4247"],{stdio:["ignore","pipe","pipe"]});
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
 const send=body=>new Response(JSON.stringify(body),{headers:{"content-type":"application/json"}});
 window.fetch=async function(input,options){
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
  if(url.origin===location.origin&&url.pathname==="/api/canais")return send({categorias:["Notícias"],canais:[
   {id:"test-live",nome:"Canal de teste",categoria:"Notícias",fontes:[{url:"http://fixture.invalid/black.mp4"},{url:"http://fixture.invalid/red.mp4"}]},
   {id:"test-hls",nome:"Canal HLS",categoria:"Notícias",fontes:[{url:"http://fixture.invalid/red.m3u8"}]},
   {id:"test-frame",nome:"Canal de enquadramento",categoria:"Notícias",fontes:[{url:"http://fixture.invalid/framing.mp4"}]}
  ]});
  if(url.origin===location.origin&&url.pathname==="/api/epg/agora")return send([]);
  return native(input,options);
 };
}
try{
 let online=false;
 for(let n=0;n<100;n++){if(worker.exitCode!==null)throw Error(workerLog);try{if((await fetch(BASE+"/api/tv/build",{signal:AbortSignal.timeout(1000)})).ok){online=true;break}}catch{}await wait(300)}
 assert.ok(online,workerLog);
 const profile=mkdtempSync(join(tmpdir(),"zf-live-chrome-"));
 chrome=spawn(cmd,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-allow-origins=*","--remote-debugging-port=0","--autoplay-policy=no-user-gesture-required","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const portFile=join(profile,"DevToolsActivePort");
 for(let n=0;n<100&&!existsSync(portFile);n++)await wait(150);
 assert.ok(existsSync(portFile),"Chrome devtools port unavailable");
 const port=Number(readFileSync(portFile,"utf8").split("\n")[0]);const targets=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);
 const black=readFileSync("artifacts/live-fixture-black.mp4"),red=readFileSync("artifacts/live-fixture-red.mp4");
 const framing=readFileSync("artifacts/live-fixture-framing.mp4");
 const init=readFileSync("artifacts/live-fixture-init.mp4"),segment=readFileSync("artifacts/live-fixture-red.m4s");
 const manifest=Buffer.from('#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:30\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MAP:URI="/api/live-proxy?url=http%3A%2F%2Ffixture.invalid%2Finit.mp4"\n#EXTINF:30.0,\n/api/live-proxy?url=http%3A%2F%2Ffixture.invalid%2Fred.m4s\n#EXT-X-ENDLIST\n');
 let blackRequests=0,redRequests=0,hlsRequests=0;
 ws.addEventListener("message",e=>{
  const r=JSON.parse(e.data);
  if(r.method==="Fetch.requestPaused"){
   const {requestId,request}=r.params;
   const url=new URL(request.url);
   const target=String(url.searchParams.get("url"));
   const source=url.searchParams.get("fonte")==="1"||target.includes("/red.mp4");
   let body=source?red:black,contentType="video/mp4";
   if(url.searchParams.get("canal")==="test-hls"||target.endsWith("/red.m3u8")){body=manifest;contentType="application/vnd.apple.mpegurl";hlsRequests++}
   else if(target.endsWith("/init.mp4")){body=init;hlsRequests++}
   else if(target.endsWith("/red.m4s")){body=segment;contentType="video/iso.segment";hlsRequests++}
   else if(url.searchParams.get("canal")==="test-frame"||target.endsWith("/framing.mp4")){body=framing;}
   else if(source)redRequests++;else blackRequests++;
   void call("Fetch.fulfillRequest",{requestId,responseCode:200,responseHeaders:[{name:"Content-Type",value:contentType},{name:"Content-Length",value:String(body.length)},{name:"Cache-Control",value:"no-store"}],body:body.toString("base64")});
   return;
  }
  const p=pending.get(r.id);if(!p)return;clearTimeout(p.timeout);pending.delete(r.id);r.error?p.reject(Error(JSON.stringify(r.error))):p.resolve(r.result);
 });
 await new Promise(resolve=>ws.addEventListener("open",resolve,{once:true}));
 await call("Page.enable");await call("Runtime.enable");
 await call("Fetch.enable",{patterns:[{urlPattern:"*/api/tv/stream?*"},{urlPattern:"*/api/live-proxy?*"}]});
 await call("Emulation.setFocusEmulationEnabled",{enabled:true});
 await call("Emulation.setDeviceMetricsOverride",{width:1280,height:720,mobile:false,deviceScaleFactor:1});
 await call("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 (Linux; Android 12; Smart TV) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 ZangFlixTV/2.9.3"});
 await call("Page.addScriptToEvaluateOnNewDocument",{source:"("+installFixture.toString()+")()"});
 await call("Page.navigate",{url:BASE+"/tv-live?channel=test-live"});
 await until("!!document.querySelector('.zf-tv-stream-video')","live player");
 await until("(()=>{const v=document.querySelector('.zf-tv-stream-video');return v&&v.currentSrc.includes('fonte=1')&&v.currentTime>0.8&&v.videoWidth===640&&document.querySelector('.zf-tv-stream').dataset.streamStage==='playing'})()","visible fallback",45000);
 assert.ok(blackRequests>0&&redRequests>0,"Both black and healthy sources must be tried");
 const result=await evaluate("(()=>{const v=document.querySelector('.zf-tv-stream-video'),s=getComputedStyle(v),r=v.getBoundingClientRect();return {opacity:s.opacity,filter:s.filter,transform:s.transform,visibility:s.visibility,canvas:document.querySelectorAll('.zf-tv-stream canvas').length,width:r.width,height:r.height,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
 assert.equal(result.opacity,"1");assert.equal(result.filter,"none");assert.equal(result.transform,"none");assert.equal(result.visibility,"visible");assert.equal(result.canvas,0);assert.ok(result.width>500&&result.height>200);
 mkdirSync("artifacts",{recursive:true});
 const shot=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
 const bytes=Buffer.from(shot.data,"base64");writeFileSync("artifacts/tv-cinema-live-playing.png",bytes);
 const rgb=pngPixel(bytes,result.x,result.y);assert.ok(rgb[0]>160&&rgb[0]>rgb[1]+60&&rgb[0]>rgb[2]+60,"Visible video is not red: "+rgb);
 await evaluate("document.querySelector('[data-tv-focus=player-fullscreen]').click()");
 await wait(2500);
 const full=await evaluate("(()=>{const v=document.querySelector('.zf-tv-stream-video'),r=v.getBoundingClientRect();return {w:r.width,h:r.height,overlay:getComputedStyle(document.querySelector('.zf-tv-cinema-overlay')).display,current:v.currentTime}})()");
 assert.ok(full.w>=1278&&full.h>=718);assert.equal(full.overlay,"none");
 const fullshot=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
 const fullbytes=Buffer.from(fullshot.data,"base64");writeFileSync("artifacts/tv-cinema-live-fullscreen.png",fullbytes);
 const center=pngPixel(fullbytes,640,360);assert.ok(center[0]>160&&center[0]>center[1]+60&&center[0]>center[2]+60,"Fullscreen video must be red: "+center);
 console.log("PASS real live player rejects black frames, switches source, displays video in normal and full screen",rgb,center);
 await call("Page.navigate",{url:BASE+"/tv-live?channel=test-hls"});
 await until("(()=>{const v=document.querySelector('.zf-tv-stream-video');return v&&v.currentTime>0.8&&v.videoWidth===640&&document.querySelector('.zf-tv-stream').dataset.streamStage==='playing'})()","HLS picture",30000);
 assert.ok(hlsRequests>=3,"HLS must request manifest, init and media");
 const hlsRect=await evaluate("(()=>{const r=document.querySelector('.zf-tv-stream-video').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
 const hlsShot=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
 const hlsBytes=Buffer.from(hlsShot.data,"base64");writeFileSync("artifacts/tv-cinema-live-hls.png",hlsBytes);
 const hlsRgb=pngPixel(hlsBytes,hlsRect.x,hlsRect.y);assert.ok(hlsRgb[0]>160&&hlsRgb[0]>hlsRgb[1]+60&&hlsRgb[0]>hlsRgb[2]+60,"HLS video is not red: "+hlsRgb);
 console.log("PASS HLS decoder and visible native video",hlsRgb);
 // Different aspect ratio and a scrolled page: verify the decoded frame's
 // top and bottom color bands, not merely a red center that could be cropped.
 await call("Emulation.setDeviceMetricsOverride",{width:1280,height:800,mobile:false,deviceScaleFactor:1});
 await call("Page.navigate",{url:BASE+"/tv-live?channel=test-frame"});
 await until("(()=>{const v=document.querySelector('.zf-tv-stream-video');return v&&v.videoWidth===640&&v.currentTime>0.8&&document.querySelector('.zf-tv-stream').dataset.streamStage==='playing'})()","framing fixture",30000);
 await evaluate("window.scrollTo(0,document.documentElement.scrollHeight);document.querySelector('[data-tv-focus=player-fullscreen]').click()");
 await wait(2600);
 const rect=await evaluate("(()=>{const v=document.querySelector('.zf-tv-stream-video'),r=v.getBoundingClientRect(),f=document.querySelector('.zf-tv-player-frame').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,fw:f.width,fh:f.height,scroll:scrollY,fit:getComputedStyle(v).objectFit,position:getComputedStyle(v).objectPosition}})()");
 assert.ok(Math.abs(rect.x)<2&&Math.abs(rect.y-40)<2&&Math.abs(rect.w-1280)<2&&Math.abs(rect.h-720)<2,JSON.stringify(rect));
 assert.equal(rect.scroll,0);assert.equal(rect.fit,"contain");assert.equal(rect.position,"50% 50%");
 const framed=Buffer.from((await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false})).data,"base64");
 writeFileSync("artifacts/tv-cinema-live-framing.png",framed);
 const top=pngPixel(framed,640,60),bottom=pngPixel(framed,640,740),middle=pngPixel(framed,640,400),upper=pngPixel(framed,640,15),lower=pngPixel(framed,640,785);
 assert.ok(top[1]>150&&top[1]>top[0]+60&&top[1]>top[2]+60,"Top edge must be green: "+top);
 assert.ok(bottom[2]>150&&bottom[2]>bottom[0]+60&&bottom[2]>bottom[1]+60,"Bottom edge must be blue: "+bottom);
 assert.ok(middle[0]>150&&middle[0]>middle[1]+60&&middle[0]>middle[2]+60,"Center must be red: "+middle);
 assert.ok(Math.max(...upper)<18&&Math.max(...lower)<18,"Equal top/bottom letterbox bars: "+upper+" / "+lower);
 await call("Emulation.setDeviceMetricsOverride",{width:1024,height:768,mobile:false,deviceScaleFactor:1});
 await until("(()=>{const r=document.querySelector('.zf-tv-stream-video').getBoundingClientRect();return Math.abs(r.y-96)<2&&Math.abs(r.width-1024)<2&&Math.abs(r.height-576)<2})()","responsive centering");
 await evaluate("document.querySelector('[data-tv-focus=player-fullscreen-exit]').click()");
 await until("!document.documentElement.classList.contains('zf-live-cinema-lock')&&!document.querySelector('.is-tv-fullscreen')","exit restores document scrolling");
 console.log("PASS fullscreen centered without top/bottom crop, scrolled entry, viewport resize and exit",rect,top,bottom);
}catch(error){
 console.error(workerLog);
 try{const shot=await call("Page.captureScreenshot",{format:"png"});mkdirSync("artifacts",{recursive:true});writeFileSync("artifacts/tv-cinema-live-failure.png",Buffer.from(shot.data,"base64"))}catch{}
 throw error;
}finally{try{ws?.close()}catch{}try{chrome?.kill("SIGTERM")}catch{}worker.kill("SIGTERM")}
