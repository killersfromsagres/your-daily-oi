// Audit actual presented video through the deployed application routes, not URL/HTTP success.
import {spawn,spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from "node:fs";
import os from "node:os";
import path from "node:path";
const shard=Number(process.env.PICTURE_SHARD||0),shards=Number(process.env.PICTURE_SHARDS||1);
if(!Number.isInteger(shard)||!Number.isInteger(shards)||shards<1||shard<0||shard>=shards)throw Error("Invalid shard");
const port=4176,debug=9226,base="http://127.0.0.1:"+port;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const browser=["google-chrome","chromium","chromium-browser"].find(x=>spawnSync("which",[x]).status===0);
if(!browser)throw Error("Chromium unavailable");
const tmp=mkdtempSync(path.join(os.tmpdir(),"zang-picture-audit-"));
const worker=spawn("bunx",["wrangler@4","--cwd",".output","dev","--local","--ip","127.0.0.1","--port",String(port)],{stdio:"ignore"});
let chrome,ws;const results=[];let channels=[];
const json=async url=>{const r=await fetch(url,{signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("HTTP "+r.status);return r.json();};
try{
 let ready=false;
 for(let i=0;i<90;i++){try{if((await fetch(base+"/api/version",{signal:AbortSignal.timeout(1500)})).ok){ready=true;break;}}catch{}await sleep(500);}
 if(!ready)throw Error("Local app unavailable");
 const catalog=await json(base+"/api/canais");
 if(!Array.isArray(catalog.canais)||!catalog.canais.length)throw Error("Empty catalog");
 channels=catalog.canais.filter(c=>typeof c.id==="string").sort((a,b)=>a.id.localeCompare(b.id)).filter((_,i)=>i%shards===shard);
 chrome=spawn(browser,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--remote-allow-origins=*","--remote-debugging-port="+debug,"--user-data-dir="+tmp,"--autoplay-policy=no-user-gesture-required","--mute-audio","about:blank"],{stdio:"ignore"});
 let endpoint;
 for(let i=0;i<60;i++){try{endpoint=(await json("http://127.0.0.1:"+debug+"/json/list")).find(x=>x.type==="page")?.webSocketDebuggerUrl;if(endpoint)break;}catch{}await sleep(250);}
 if(!endpoint)throw Error("No browser CDP endpoint");
 ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
 const pending=new Map();let serial=0;
 ws.addEventListener("message",event=>{try{const m=JSON.parse(String(event.data));const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error("CDP error")):p.resolve(m.result);}}catch{}});
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{pending.delete(id);reject(Error("CDP timeout"));},8000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
 await send("Page.enable");await send("Runtime.enable");
 const snapshot=async()=>{const r=await send("Runtime.evaluate",{returnByValue:true,expression:`(()=>{const v=document.querySelector("video");if(!v)return null;v.muted=true;if(!v.paused||!v.error)void v.play().catch(()=>{});if(!v.__auditFrame){const state={frames:0};v.__auditFrame=state;if(typeof v.requestVideoFrameCallback==="function"){const next=()=>{state.frames++;if(v.isConnected)v.requestVideoFrameCallback(next);};v.requestVideoFrameCallback(next);}}const q=v.getVideoPlaybackQuality?.();return {time:v.currentTime,ready:v.readyState,w:v.videoWidth,h:v.videoHeight,presented:v.__auditFrame.frames,total:q?.totalVideoFrames??null,dropped:q?.droppedVideoFrames??null,paused:v.paused,error:v.error?.code??null};})()`});return r.result?.value??null;};
 for(const c of channels){
  const samples=[];let status="unconfirmed";
  try{
   await send("Page.navigate",{url:base+"/tv/canal/"+encodeURIComponent(c.id)});
   for(let i=0;i<7;i++){await sleep(4000);try{samples.push(await snapshot());}catch{samples.push(null);}}
   const valid=samples.filter(Boolean);
   const last=valid.at(-1),previous=valid.at(-2),earlier=valid.at(-3);
   const advances=(a,b)=>a&&b&&b.w>0&&b.h>0&&!b.paused&&b.time-a.time>=1&&((b.presented-a.presented>=3)||((b.total??0)-(a.total??0)-((b.dropped??0)-(a.dropped??0))>=3));
   if(advances(earlier,previous)&&advances(previous,last))status="picture-progress";
   else if(last&&last.time>1&&(!last.w||!last.h))status="audio-only";
   else if(last&&last.time>1&&last.w&&last.h)status="picture-not-sustained";
   else if(last?.error)status="media-error";
  }catch{status="diagnostic-error";}
  const row={id:c.id,name:c.nome,status,samples};results.push(row);
  console.log(JSON.stringify({id:c.id,status}));
  await send("Page.navigate",{url:"about:blank"}).catch(()=>{});
 }
}finally{
 mkdirSync("artifacts",{recursive:true});
 writeFileSync("artifacts/picture-audit-"+shard+".json",JSON.stringify({checkedAt:new Date().toISOString(),shard,shards,expected:channels.length,checked:results.length,results},null,2));
 ws?.close();chrome?.kill();worker.kill();await sleep(500);rmSync(tmp,{recursive:true,force:true});
}
if(results.length!==channels.length)throw Error("Incomplete channel audit");
console.log(JSON.stringify({shard,checked:results.length,counts:results.reduce((a,x)=>(a[x.status]=(a[x.status]||0)+1,a),{})}));
