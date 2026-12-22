// scripts/smoke-apple-glass-nav.mjs — Bun + local Worker + Chrome CDP screenshots / computed glass assertions.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT=4217, BASE="http://127.0.0.1:"+PORT;
const chrome=["google-chrome","google-chrome-stable","chromium","chromium-browser"]
  .find(name=>spawnSync("which",[name]).status===0);
if(!chrome)throw new Error("Chrome/Chromium required for Apple glass visual smoke");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const worker=spawn("bunx",["wrangler@4","--cwd",".output","dev","--local",
  "--ip","127.0.0.1","--port",String(PORT)],{stdio:["ignore","pipe","pipe"]});
let workerLog="";
for(const st of [worker.stdout,worker.stderr])st.on("data",data=>workerLog=(workerLog+String(data)).slice(-2000));
let browser,ws,seq=0;
const pending=new Map();
function send(method,params={}){
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>{pending.delete(id);reject(new Error(method+" timed out"));},20000);
    pending.set(id,{resolve,reject,deadline});
    ws.send(JSON.stringify({id,method,params}));
  });
}
function evalInPage(expression){
  return send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true})
    .then(res=>{
      if(res.exceptionDetails)throw new Error("Runtime evaluation failed: "+JSON.stringify(res.exceptionDetails).slice(0,450));
      return res.result?.value;
    });
}
try{
  let live=false;
  for(let i=0;i<75;i++){
    if(worker.exitCode!==null)throw new Error("Worker stopped: "+workerLog);
    try{const res=await fetch(BASE+"/api/version",{signal:AbortSignal.timeout(1200)});
      if(res.ok){live=true;break;}
    }catch{}
    await sleep(350);
  }
  if(!live)throw new Error("Local site did not start: "+workerLog);
  const profile=mkdtempSync(join(tmpdir(),"zang-glass-"));
  browser=spawn(chrome,["--headless=new","--no-sandbox","--disable-dev-shm-usage",
    "--disable-background-networking","--disable-extensions",
    "--no-first-run","--no-default-browser-check",
    "--remote-allow-origins=*","--remote-debugging-port=0",
    "--user-data-dir="+profile,"--window-size=1440,900",BASE+"/"],{
      stdio:["ignore","pipe","pipe"],
    });
  const portFile=join(profile,"DevToolsActivePort");
  for(let i=0;i<85&&!existsSync(portFile);i++)await sleep(150);
  if(!existsSync(portFile))throw new Error("Chrome debugging port not available");
  const devtoolsPort=Number(readFileSync(portFile,"utf8").split("\n")[0]);
  const tabs=await (await fetch("http://127.0.0.1:"+devtoolsPort+"/json")).json();
  const tab=tabs.find(x=>x.type==="page");
  if(!tab)throw new Error("Chrome has no page target");
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  ws.addEventListener("message",event=>{
    let msg;
    try{msg=JSON.parse(event.data);}catch{return;}
    if(msg.id===undefined)return;
    const p=pending.get(msg.id);
    if(!p)return;
    clearTimeout(p.deadline);pending.delete(msg.id);
    if(msg.error)p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result||{});
  });
  await new Promise((resolve,reject)=>{
    if(ws.readyState===1){resolve();return;}
    ws.addEventListener("open",resolve,{once:true});
    ws.addEventListener("error",reject,{once:true});
  });
  await send("Page.enable");
  await send("Runtime.enable");
  mkdirSync("artifacts",{recursive:true});

  const ANDROID="Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36";
  const WEB="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36";
  const IOS="Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1";
  const apk="https://github.com/killersfromsagres/your-daily-oi/releases/download/tv-latest/ZANG-FLIX-TV.apk";
  const cases=[
    {name:"android-small",width:320,height:720,mobile:true,ua:ANDROID},
    {name:"android",width:390,height:844,mobile:true,ua:ANDROID},
    {name:"iphone",width:390,height:844,mobile:true,ua:IOS},
    {name:"desktop-compact",width:1121,height:780,mobile:false,ua:WEB},
    {name:"desktop",width:1440,height:900,mobile:false,ua:WEB},
  ];
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{
   const orig=window.fetch.bind(window);window.fetch=(input,opts)=>{
    const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
    if(url.origin===location.origin&&url.pathname==="/api/catalogo")return Promise.resolve(new Response(JSON.stringify({items:[],highlights:[],genres:[],featuredHero:[]}),{headers:{"content-type":"application/json"}}));
    if(url.origin===location.origin&&url.pathname.startsWith("/api/jogos"))return Promise.resolve(new Response("[]",{headers:{"content-type":"application/json"}}));
    return orig(input,opts);
   };
  })()`});
  const state=()=>evalInPage(`(()=>{
    const info=el=>{if(!el)return null;const r=el.getBoundingClientRect();const s=getComputedStyle(el);
      return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,visible:r.width>0&&r.height>0&&s.visibility!=="hidden",label:el.innerText,href:el.href||null};};
    const tv=document.querySelector(".zf-tv-apk-download");
    const phone=tv?.previousElementSibling;
    const nav=[...document.querySelectorAll(".ydo-header .ydo-nav-link")].map(info).filter(x=>x.visible);
    const search=document.querySelector(".ydo-search-trigger-btn");
    return {tv:info(tv),phone:info(phone),nav,search:info(search),overflow:document.documentElement.scrollWidth-innerWidth,installed:document.querySelectorAll(".zf-install-header").length,platform:document.documentElement.dataset.zfPlatform};
  })()`);
  const overlap=(a,b)=>a&&b&&a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1;
  for(const d of cases){
    await send("Emulation.setDeviceMetricsOverride",{width:d.width,height:d.height,deviceScaleFactor:1,mobile:d.mobile});
    await send("Network.setUserAgentOverride",{userAgent:d.ua});
    await send("Page.navigate",{url:BASE+"/"});
    let s;
    for(let i=0;i<100;i++){try{s=await state();if(s.tv?.visible&&s.phone?.visible&&s.platform===(d.mobile?"mobile":"web"))break}catch{}await sleep(150);}
    if(!s?.tv?.visible||s.tv.href!==apk||!s.tv.label.includes("Baixar TV")||!s.phone?.visible||s.tv.left<0||s.tv.right>d.width+1||s.tv.top<0||s.tv.bottom>d.height||s.overflow>2||overlap(s.tv,s.phone)||overlap(s.tv,s.search)||s.nav.some(nav=>overlap(nav,s.tv)||overlap(nav,s.phone)||overlap(nav,s.search)))throw Error(d.name+" invalid layout "+JSON.stringify(s));
    if(d.name!=="iphone"&&!s.phone.href?.includes("android-latest/ZANG-FLIX-Android.apk"))throw Error("Mobile APK link changed");
    const shot=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
    writeFileSync("artifacts/install-tv-"+d.name+".png",Buffer.from(shot.data,"base64"));
    console.log("PASS",d.name,JSON.stringify(s.tv));
  }
  await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send("Network.setUserAgentOverride",{userAgent:ANDROID+" ZangFlixAndroid/2.0"});
  await send("Page.navigate",{url:BASE+"/"});
  await sleep(1500);
  const installed=await state();
  if(installed.tv||installed.installed)throw Error("Download buttons present inside native app");
  console.log("PASS installed APK hides download actions");
} finally {
  try{ws?.close()}catch{}
  try{browser?.kill("SIGTERM")}catch{}
  try{worker.kill("SIGTERM")}catch{}
}
