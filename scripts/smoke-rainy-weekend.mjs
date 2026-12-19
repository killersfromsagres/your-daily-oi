// Production-build browser regression, isolated from live catalog/streaming.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAINY_WEEKEND_PICKS } from "../src/lib/rainy-weekend.ts";

const base = "http://127.0.0.1:4207";
const bin = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
  .find(name => spawnSync("which", [name]).status === 0);
if (!bin) throw Error("Chrome/Chromium missing");
const profile = mkdtempSync(join(tmpdir(), "zf-rain-weekend-"));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const archive = JSON.parse(readFileSync("src/data/zang-backup/catalog.json", "utf8"));
const lines = archive.fichas.split("\n").map(line => line.split("\t"));
const fixture = RAINY_WEEKEND_PICKS.map(pick => {
  const record = lines.find(line => line[0] === "f" && Number(line[2]) === pick.tmdbId);
  if (!record) throw Error("Missing catalog archive film " + pick.title);
  return { id: "fixture-" + pick.tmdbId, title: pick.title, catalogTitle: record[1], type: "f",
    tmdbId: pick.tmdbId, posterPath: record[3], posterUrl: "https://image.tmdb.org/t/p/w342" + record[3],
    genres: ["Terror"], streams: [] };
});
// Browser starts with a real catalog response but no playable media.
const preload = `(()=>{
  const original=window.fetch.bind(window), items=${JSON.stringify(fixture)};
  const NativeDate=Date;let offset=Date.parse("2026-12-19T22:00:00-03:00")-NativeDate.now();
  class WeekendDate extends NativeDate{
    constructor(...args){super(...(args.length?args:[NativeDate.now()+offset]));}
    static now(){return NativeDate.now()+offset;}
  }
  window.Date=WeekendDate;
  window.__expireRain=()=>{offset=Date.parse("2026-12-21T00:00:00-03:00")-NativeDate.now();window.dispatchEvent(new Event("pageshow"));};
  window.fetch=(input,options)=>{
    const url=new URL(String(input?.url||input),location.origin);
    if(url.pathname==="/api/catalogo"){
      return Promise.resolve(new Response(JSON.stringify({items,highlights:[],genres:[],featuredHero:[]}),{headers:{"Content-Type":"application/json"}}));
    }
    return original(input,options);
  };
})()`;
const worker = spawn("bunx", ["wrangler@4", "--cwd", ".output", "dev", "--local", "--ip", "127.0.0.1", "--port", "4207"], {stdio:"ignore"});
let chrome, ws;
try {
  let ready = false;
  for (let i=0; i<100; i++) {
    try { const res=await fetch(base+"/api/version",{signal:AbortSignal.timeout(1200)}); if(res.ok){ready=true;break;} } catch {}
    if(worker.exitCode!==null)throw Error("Preview worker exited");
    await sleep(350);
  }
  if(!ready)throw Error("Preview worker did not start");
  chrome=spawn(bin,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--remote-allow-origins=*",
    "--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
  const portFile=join(profile,"DevToolsActivePort");
  for(let i=0;i<100&&!existsSync(portFile);i++)await sleep(150);
  if(!existsSync(portFile))throw Error("Browser debugging endpoint not available");
  const port=Number(readFileSync(portFile,"utf8").split("\n")[0]);
  const tabs=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  const tab=tabs.find(item=>item.type==="page");
  if(!tab?.webSocketDebuggerUrl)throw Error("No browser page target");
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{
    if(ws.readyState===1)return resolve();
    const timer=setTimeout(()=>reject(Error("Chrome websocket timeout")),8000);
    ws.addEventListener("open",()=>{clearTimeout(timer);resolve();},{once:true});
    ws.addEventListener("error",()=>{clearTimeout(timer);reject(Error("Chrome websocket error"));},{once:true});
  });
  let seq=0;const pending=new Map();
  ws.addEventListener("message",event=>{
    const data=JSON.parse(String(event.data)), p=pending.get(data.id);
    if(!p)return;clearTimeout(p.timer);pending.delete(data.id);
    data.error?p.reject(Error(JSON.stringify(data.error))):p.resolve(data.result||{});
  });
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+" timed out"));},16000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails).slice(0,700));
    return r.result?.value;
  };
  const wait=async(expression,label)=>{
    for(let i=0;i<100;i++){try{const value=await evaluate(expression);if(value)return value;}catch{}await sleep(150);}
    throw Error("Timed out: "+label);
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Page.addScriptToEvaluateOnNewDocument",{source:preload});
  mkdirSync("artifacts",{recursive:true});
  const cases=[
    {name:"phone-320",width:320,height:720,mobile:true},
    {name:"android-app",width:390,height:844,mobile:true,app:true},
    {name:"phone-430",width:430,height:932,mobile:true},
    {name:"landscape",width:844,height:390,mobile:true},
    {name:"desktop",width:1440,height:900,mobile:false},
  ];
  for(const device of cases){
    await send("Emulation.setDeviceMetricsOverride",{width:device.width,height:device.height,deviceScaleFactor:1,mobile:device.mobile});
    await send("Emulation.setTouchEmulationEnabled",{enabled:device.mobile});
    const ua=device.mobile
      ?"Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36"+(device.app?" ZangFlixAndroid/2.0":"")
      :"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36";
    await send("Network.setUserAgentOverride",{userAgent:ua});
    await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await send("Page.navigate",{url:base+"/"});
    await wait("!!document.querySelector('.zf-rain-weekend .zf-rain-watch')","shelf "+device.name);
    const state=await evaluate(`(()=>{
      const get=s=>document.querySelector(s), rect=s=>get(s).getBoundingClientRect();
      const section=rect(".zf-rain-weekend"),poster=rect('.zf-rain-poster[data-offset="0"]'),
        feature=rect(".zf-rain-feature"),gallery=rect(".zf-rain-gallery"),navigation=rect(".zf-rain-navigation");
      return {width:innerWidth,bodyWidth:document.documentElement.scrollWidth,
        posterInside:poster.left>=section.left&&poster.right<=section.right,
        navigationInside:navigation.left>=section.left&&navigation.right<=section.right,
        overlapping:Math.min(feature.right,gallery.right)>Math.max(feature.left,gallery.left)&&Math.min(feature.bottom,gallery.bottom)>Math.max(feature.top,gallery.top),
        posterHeight:poster.height,posterWidth:poster.width,arrowHeight:rect(".zf-rain-arrow").height,
        perspective:getComputedStyle(get(".zf-rain-stage")).perspective,
        activeTitle:get(".zf-rain-feature h3").textContent,href:get(".zf-rain-watch").getAttribute("href"),
        visiblePosters:[...document.querySelectorAll(".zf-rain-poster")].filter(el=>getComputedStyle(el).display!=="none").length,
        rain:getComputedStyle(get(".zf-rain-streaks")).animationName,
        duplicateHomeMenu:!!get(".zf-mobile-catalog--home")};
    })()`);
    if(state.bodyWidth>device.width+1||!state.posterInside||!state.navigationInside||state.overlapping||
      state.arrowHeight<44||state.perspective==="none"||state.posterHeight/state.posterWidth<1.4||
      state.activeTitle!=="Pânico na Floresta"||state.href!=="/filme/fixture-9902"||
      state.visiblePosters!==(device.width<=640?3:5)||state.rain!=="none"||state.duplicateHomeMenu)
      throw Error("Weekend layout regression: "+device.name+" "+JSON.stringify(state));
    await evaluate("document.querySelector('.zf-rain-weekend').scrollIntoView({block:'start',behavior:'instant'})");
    // Lazy artwork may fail on a remote CDN. The fallback must preserve geometry.
    await sleep(1000);
    const clip=await evaluate(`(()=>{const r=document.querySelector('.zf-rain-weekend').getBoundingClientRect();return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1}})()`);
    const shot=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip});
    writeFileSync("artifacts/rainy-weekend-"+device.name+".png",Buffer.from(shot.data,"base64"));
    await evaluate("document.querySelector('button[aria-label=\"Próximo filme\"]').click()");
    await wait("document.querySelector('.zf-rain-feature h3')?.textContent==='Olhos Famintos 2'","next film");
    await evaluate("document.querySelector('.zf-rain-poster[data-offset=\"1\"]').click()");
    await wait("document.querySelector('.zf-rain-feature h3')?.textContent==='A Morte Pede Carona'","side poster");
    if(await evaluate("document.querySelector('.zf-rain-watch').getAttribute('href')")!=="/filme/fixture-8398")
      throw Error("Wrong edition destination");
    await evaluate("document.querySelector('.zf-rain-save').click()");
    await wait("document.querySelector('.zf-rain-save')?.getAttribute('aria-pressed')==='true'","save film");
    await evaluate("document.querySelector('.zf-rain-save').click()");
    await wait("document.querySelector('.zf-rain-save')?.getAttribute('aria-pressed')==='false'","remove film");
    if(device.app){
      const point=await evaluate(`(()=>{const stage=document.querySelector(".zf-rain-stage");
        stage.scrollIntoView({block:"center",behavior:"instant"});
        const r=stage.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
      await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
      for(let i=1;i<=4;i++){
        await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:point.x-i*22,y:point.y}]});
        await sleep(45);
      }
      await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await wait("document.querySelector('.zf-rain-feature h3')?.textContent==='Constantine'","Android app swipe");
    }
    await evaluate("window.__expireRain()");
    await wait("!document.querySelector('.zf-rain-weekend')","expiry");
    console.log(JSON.stringify({event:"rainy-weekend-browser",device:device.name,...state,selection:true,save:true,expiry:true}));
  }
}finally{
  ws?.close();chrome?.kill("SIGTERM");worker.kill("SIGTERM");
  rmSync(profile,{recursive:true,force:true});
}
