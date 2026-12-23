// Exercise the real compiled React TV UI with deterministic catalog/EPG fixtures.
// No third-party streams are opened; this is a UI/D-pad regression test.
import {spawn,spawnSync} from "node:child_process";
import {existsSync,readFileSync,mkdtempSync,mkdirSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const cmd=["google-chrome","google-chrome-stable","chromium","chromium-browser"].find(x=>spawnSync("which",[x]).status===0);
if(!cmd)throw Error("Chrome not installed");
const BASE="http://127.0.0.1:4238";
const worker=spawn("bunx",["wrangler@4","--cwd",".output","dev","--local","--ip","127.0.0.1","--port","4238"],{stdio:["ignore","pipe","pipe"]});
let workerLog="",chrome,ws,seq=0;
const pending=new Map();
for(const s of [worker.stdout,worker.stderr])s.on("data",d=>workerLog=(workerLog+String(d)).slice(-4000));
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
async function until(expr,description){
 for(let n=0;n<100;n++){let v;try{v=await evaluate(expr)}catch{}if(v)return v;await wait(150)}
 throw Error("Timed out: "+description+" | "+await evaluate("location.href+' | '+document.body.innerText.slice(0,500)"));
}
const byId=id=>'document.querySelector('+JSON.stringify('[data-tv-focus="'+id+'"]')+')';
const focused=()=>evaluate('document.activeElement?.dataset?.tvFocus||""');
async function focus(id){await until('!!'+byId(id),id);await evaluate(byId(id)+'.focus()');assert.equal(await focused(),id)}
async function key(k){const codes={ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Enter:13,Escape:27};const params={key:k,code:k,windowsVirtualKeyCode:codes[k]};await call("Input.dispatchKeyEvent",{type:"keyDown",...params});await call("Input.dispatchKeyEvent",{type:"keyUp",...params});await wait(100)}
async function ring(id){
 const info=await evaluate('(()=>{const el='+byId(id)+';const s=getComputedStyle(el);const r=el.getBoundingClientRect();return {active:document.activeElement===el,marked:el.dataset.tvFocused,outline:s.outlineStyle,width:parseFloat(s.outlineWidth),color:s.outlineColor,pseudo:el.matches(":focus"),focusedDocument:document.hasFocus(),visible:r.width>0&&r.height>0,scroll:document.documentElement.scrollWidth,viewport:innerWidth}})()');
 assert.equal(info.active,true,id);assert.equal(info.marked,"true",id);assert.equal(info.outline,"solid",id);assert.ok(info.width>=2,id+" focus ring "+JSON.stringify(info));assert.ok(info.color === "rgb(255, 255, 255)" || info.color.startsWith("oklch(0.98"),id+" luminous focus "+info.color);assert.ok(info.visible&&info.scroll<=info.viewport+2,JSON.stringify(info));
}
async function shot(name){const s=await call("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});writeFileSync("artifacts/tv-cinema-"+name+".png",Buffer.from(s.data,"base64"))}
const archive=JSON.parse(readFileSync("src/data/zang-backup/catalog.json","utf8")).fichas.split("\n").map(line=>line.split("\t"));
const preferred=["Constantine","Batman","Interestelar","Duna: Parte Dois","Pânico na Floresta","O Nevoeiro","O Senhor dos Anéis","John Wick","Matrix"];
const films=archive.filter(x=>x[0]==="f"&&x[3]);
const sortedFilms=[...preferred.map(title=>films.find(x=>x[1]===title)).filter(Boolean),...films];
const items=Object.fromEntries(["f","s","a"].map(type=>[type,(type==="f"?[...new Map(sortedFilms.map(x=>[x[2],x])).values()]:archive.filter(x=>x[0]===type&&x[3])).slice(0,18).map(([t,title,id,poster,genres])=>({id,type:t,title,posterUrl:"https://image.tmdb.org/t/p/w342"+poster,overview:"Descubra este título e continue assistindo de onde parou.",genres:genres?.split(",")||[],year:2024,rating:7.8}))]));
for(const item of items.f){
 if(item.title==="Interestelar")item.backdropUrl="https://image.tmdb.org/t/p/w1280/xJHokMbljvjADYdit5fK5VQsXEG.jpg";
 if(item.title==="Batman")item.backdropUrl="https://image.tmdb.org/t/p/w1280/5P8SmMzSNYikXpxil6BYzJ16611.jpg";
}
const castFixture=[{id:11288,name:"Robert Pattinson",character:"Bruce Wayne",profilePath:"/3qZ09UE7lN6AtorfXFRYpEtSY93.jpg"},
 {id:37153,name:"Zoë Kravitz",character:"Selina Kyle",profilePath:null},
 {id:589,name:"Jeffrey Wright",character:"Jim Gordon",profilePath:null}];
const hero=items.f[0];
const rows=Object.entries(items).map(([type,items])=>({id:type,title:type==="f"?"Filmes em destaque":type==="s"?"Séries em destaque":"Animes em destaque",type,items}));
const fixture={items,rows,hero,heroes:[],cast:castFixture};
function installFixture(data){
 const native=window.fetch.bind(window);
 window.fetch=async function(input,options){
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url,location.href);
  const send=body=>new Response(JSON.stringify(body),{headers:{"content-type":"application/json"}});
  if(url.origin!==location.origin)return native(input,options);
  if(url.pathname==="/api/tv/access"&&window.__zfAccessOutage)throw new TypeError("Temporary access endpoint outage");
  if(url.pathname==="/api/catalogo"){
   if(url.searchParams.get("tv")==="library"){
    const type=url.searchParams.get("type")||"f";const list=data.items[type];const genre=url.searchParams.get("genre")||"Todos";
    const page=Number(url.searchParams.get("page")||1);
    const cards=type==="f"&&page===2?list.map(i=>({...i,id:i.id+"-p2",title:i.title+" (página 2)"})):list;
    return send({type,genre,page,pageSize:42,total:type==="f"?list.length*2:list.length,pageCount:type==="f"?2:1,items:cards,genres:[{name:"Ação",count:list.length}]});
   }
   if(url.searchParams.get("suggest")==="1")return send({items:data.items.f.slice(0,6)});
   if(url.searchParams.get("tv")==="1"){await new Promise(resolve=>setTimeout(resolve,250));return send({rows:data.rows,hero:data.hero,heroes:data.heroes});}
  }
  if(url.pathname==="/api/tv/cards"){
   const requested=JSON.parse(url.searchParams.get("items")||"[]");
   return send({items:requested.flatMap(key=>{const item=data.items[key.type]?.find(i=>i.id===key.id);return item?[{id:item.id,type:item.type,genres:item.genres,rating:item.rating,year:item.year,overview:item.overview,backdropUrl:item.backdropUrl,...(item.title==="Batman"?{imdbRating:8.1}:{})}]:[]})});
  }
  if(url.pathname==="/api/tv/featured"||url.pathname==="/api/destaques")return send({heroes:[]});
  if(url.pathname==="/api/tv/build" && window.__zfTestDeployment)return send({version:"2.9.1",protocol:3,deployment:window.__zfTestDeployment});
  if(url.pathname==="/tv-home" && url.searchParams.has("zf-tv-check") && window.__zfTestDeployment)
   return new Response('<html><head><meta name="zf-tv-deployment" content="'+window.__zfTestDeployment+'"></head></html>',{headers:{"content-type":"text/html"}});
  if(url.pathname==="/api/item"){
   const item=Object.values(data.items).flat().find(i=>i.id===url.searchParams.get("id"))||data.hero;
   return send({...item,streams:[],tmdb:{title:item.title,overview:item.overview,backdropUrl:item.backdropUrl||null,voteAverage:7.8,cast:item.title==="Batman"?data.cast:[],releaseYear:2024},seasons:item.type==="f"?[]:[{seasonNumber:1,episodes:[1,2,3,4].map(episodeNumber=>({episodeNumber,seasonNumber:1,title:"Episódio "+episodeNumber,thumbUrl:item.posterUrl,streams:[]}))}]});
  }
  if(url.pathname==="/api/episodios")return send([]);
  if(url.pathname==="/api/canais")return send({categorias:["Notícias","Esportes"],canais:["Canal de notícias","Canal de esportes","Canal cultural","Canal educativo","Canal público","Canal regional"].map((nome,index)=>({id:"test-"+index,nome,categoria:index===1?"Esportes":"Notícias",fontes:[]}))});
  if(url.pathname==="/api/epg/agora")return send([]);
  if(url.pathname.startsWith("/api/jogos"))return send([]);
  return native(input,options);
 };
}
try{
 let online=false;
 for(let n=0;n<100;n++){if(worker.exitCode!==null)throw Error(workerLog);try{if((await fetch(BASE+"/tv-home",{signal:AbortSignal.timeout(1000)})).ok){online=true;break}}catch{}await wait(300)}
 assert.ok(online,workerLog);
 // Validate that the actual built server and document agree on the automatically injected revision.
 const versionResponse=await fetch(BASE+"/api/tv/build?verify=1");
 const version=await versionResponse.json();
 assert.match(version.deployment,/^[a-f0-9-]{36}$/);
 assert.match(versionResponse.headers.get("cache-control"),/no-store/);
 const htmlResponse=await fetch(BASE+"/tv-home?verify=1");const html=await htmlResponse.text();
 assert.match(htmlResponse.headers.get("cache-control"),/no-store/);
 assert.ok(html.includes(version.deployment), "SSR document does not match the deployment endpoint");
 const profile=mkdtempSync(join(tmpdir(),"zf-cinema-chrome-"));
 chrome=spawn(cmd,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-allow-origins=*","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
 const portFile=join(profile,"DevToolsActivePort");for(let n=0;n<100&&!existsSync(portFile);n++)await wait(120);
 const port=Number(readFileSync(portFile,"utf8").split("\n")[0]);const targets=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);
 ws.addEventListener("message",e=>{const r=JSON.parse(e.data),p=pending.get(r.id);if(!p)return;clearTimeout(p.timeout);pending.delete(r.id);r.error?p.reject(Error(JSON.stringify(r.error))):p.resolve(r.result)});
 await new Promise(resolve=>ws.addEventListener("open",resolve,{once:true}));
 await call("Page.enable");await call("Runtime.enable");
 await call("Emulation.setFocusEmulationEnabled",{enabled:true});
 await call("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 (Linux; Android 12; Smart TV) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36 ZangFlixTV/2.9.1"});
 await call("Page.addScriptToEvaluateOnNewDocument",{source:"("+installFixture.toString()+")("+JSON.stringify(fixture)+")"});
 mkdirSync("artifacts",{recursive:true});
 for(const [width,height] of [[1280,720],[1920,1080]]){
  await call("Emulation.setDeviceMetricsOverride",{width,height,mobile:false,deviceScaleFactor:1});
  await call("Page.navigate",{url:BASE+"/tv-home"});
  await until("document.querySelectorAll('.zf-poster-tile').length>3 && !!document.querySelector('[data-tv-ui=studio-5]')","home ready");
  await focus("nav-all");await ring("nav-all");await key("ArrowDown");await ring("hero-play");
  if(width===1280){
    const doc=await evaluate("performance.timeOrigin");
    await evaluate("window.__zfAccessOutage=true;window.dispatchEvent(new Event('zf-tv-resume'))");
    await wait(400);
    assert.equal(await evaluate("performance.timeOrigin"),doc);
    assert.ok(await evaluate("!!document.querySelector('[data-tv-ui=studio-5]')"),"confirmed disabled lock must not unmount catalog on network error");
    await evaluate("window.__zfAccessOutage=false");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.zf-poster-tile')).animationName"),"none");
  }
  const first="poster-featured-"+items.f[0].id,second="poster-featured-"+items.f[1].id;
  await focus(first);await ring(first);await key("ArrowRight");await ring(second);
  assert.equal(await evaluate(byId(first)+'.hasAttribute("data-tv-focused")'),false);
  await until("document.querySelector('.zf-hero-copy h1')?.textContent==="+JSON.stringify(items.f[1].title),"focused poster updates cinematic title");
  await until("!!document.querySelector('.zf-hero-copy .zf-studio-score .is-imdb') && !!document.querySelector('.zf-hero-backdrop')","real-source score and panoramic artwork");
  await until("!!"+byId(second)+"?.querySelector('.zf-studio-rating .is-imdb')","discreet cover rating");
  assert.equal(await evaluate(byId(first)+".querySelector('.zf-studio-rating-source')?.textContent"),"TMDB");
  assert.equal(await evaluate(byId(second)+".querySelector('.zf-studio-rating-source')?.textContent"),"IMDb");
  await wait(300);await shot("home-"+width);
  await key("Enter");await until("location.pathname==='/tv-title' && !!document.querySelector('[data-tv-focus=detail-play]')","movie detail");
  await focus("detail-play");await ring("detail-play");await until("document.querySelectorAll('.zf-studio-cast-card').length===3 && !!document.querySelector('.zf-studio-cast-photo img')","cast portraits");
  await shot("detail-"+width);
  await focus("cast-11288-0");await ring("cast-11288-0");await key("ArrowRight");await ring("cast-37153-1");await shot("cast-"+width);
  await focus("detail-save");await ring("detail-save");await key("Enter");
  await key("Escape");await until("location.pathname==='/tv-home' && !!"+byId(second),"back");
  await until("document.activeElement?.dataset?.tvFocus==="+JSON.stringify(second),"restore last movie");
  await ring(second);
  await focus("nav-saved");await key("Enter");const saved="poster-saved-"+items.f[1].id;
  await focus(saved);await ring(saved);
  await focus("nav-settings");await key("Enter");await focus("settings-rotation");await ring("settings-rotation");
  await focus("nav-help");await key("Enter");await focus("help-back");await ring("help-back");
  await focus("nav-sports");await key("Enter");await focus("sports-filter-all");await ring("sports-filter-all");await shot("sports-"+width);
  await focus("nav-f");await key("Enter");await until("!!document.querySelector('.zf-tv-library-card')","library");
  const catalog="library-poster-f-"+items.f[0].id;
  await focus(catalog);await ring(catalog);await key("ArrowRight");await ring("library-poster-f-"+items.f[1].id);
  await until("!!"+byId(catalog)+".querySelector('.zf-studio-rating-source')","library cover rating");
  await shot("library-"+width);
  if(width===1280){
    const page2=catalog+"-p2";
    await focus("library-more");await key("Enter");
    await until("!!"+byId(page2)+" && !"+byId(catalog),"next page releases previous cards");
    assert.equal(await evaluate("document.querySelectorAll('.zf-tv-library-card').length"),items.f.length);
    await focus("library-previous");await key("Enter");
    await until("!!"+byId(catalog)+" && !"+byId(page2),"previous page restores cards");
    await focus("library-poster-f-"+items.f[1].id);
  }
  await key("Enter");await until("location.pathname==='/tv-title' && !!document.querySelector('[data-tv-focus=detail-play]')","library detail");
  await key("Escape");await until("location.pathname==='/tv-home' && document.activeElement?.dataset?.tvFocus==="+JSON.stringify("library-poster-f-"+items.f[1].id),"restore catalog and item");
  await focus("nav-s");await key("Enter");await until("!!"+byId("library-poster-s-"+items.s[0].id),"series");
  await focus("library-poster-s-"+items.s[0].id);await key("Enter");
  await until("!!"+byId("ep-1-1"),"episodes");await focus("ep-1-1");await ring("ep-1-1");await key("ArrowRight");await ring("ep-1-2");await shot("episodes-"+width);
  await key("Escape");await until("location.pathname==='/tv-home'","return from episodes");
  await focus("open-search");await key("Enter");await until("document.activeElement?.dataset?.tvFocus==='search-input'","search input");
  await call("Input.insertText",{text:"teste"});await until("!!document.querySelector('.zf-search-tile')","search suggestions");
  await key("ArrowDown");const searchFocus=await focused();assert.ok(searchFocus.startsWith("suggestion-"),searchFocus);await ring(searchFocus);await shot("search-"+width);
  await key("Escape");await until("!!"+byId("nav-live"),"close search");
  await focus("nav-live");await key("Enter");await until("!!"+byId("channel-test-0"),"live channels");
  await focus("channel-test-0");await ring("channel-test-0");await shot("live-"+width);
  await key("Escape");await until("location.pathname==='/tv-home'","home from live");
  await focus("nav-all");await key("Enter");
  await key("Escape");await until("!!"+byId("exit-cancel"),"exit modal");await focus("exit-cancel");await ring("exit-cancel");await key("ArrowRight");await ring("exit-confirm");await key("Escape");
  await evaluate("sessionStorage.removeItem('zf-tv-home-section');sessionStorage.removeItem('zf-tv-focus:home');localStorage.clear()");
  console.log("PASS",width,height,"home, movie, catalog restore, series, search, live, modal and focus rings");
 }
 // Simulate the actual polling protocol across a hosted deployment while the old APK is installed.
 await call("Page.navigate",{url:BASE+"/tv-home"});
 await until("!!document.querySelector('[data-tv-build=\\'2.9.1\\']') && !!document.querySelector('[data-tv-focus=open-search]')","TV compatibility marker");
 assert.equal(await evaluate("document.querySelector('meta[name=zf-tv-deployment]').content"),version.deployment);
 await evaluate("(()=>{const n=document.createElement('div');n.id='zf-host-version-warning';n.style.cssText='display:block;position:fixed;z-index:2147483647';n.textContent='Aviso antigo';document.body.appendChild(n)})()");
 assert.equal(await evaluate("getComputedStyle(document.getElementById('zf-host-version-warning')).display"),"none");
 await focus("open-search");await key("Enter");await until("!!document.querySelector('.zf-ref-search-open')","update deferral search");
 const oldDocument=await evaluate("performance.timeOrigin");
 const nextDeployment="99999999-9999-4999-8999-999999999999";
 await evaluate("window.__zfTestDeployment="+JSON.stringify(nextDeployment));
 await wait(5500);await evaluate("window.dispatchEvent(new Event('zf-tv-resume'))");
 await wait(17000);
 assert.equal(await evaluate("performance.timeOrigin"),oldDocument,"update must not reload during search");
 await key("Escape");await until("!document.querySelector('.zf-ref-search-open')","close search before update");
 for(let n=0;n<100;n++){try{if(await evaluate("performance.timeOrigin!=="+oldDocument+" && document.readyState==='complete'"))break}catch{}await wait(300)}
 assert.notEqual(await evaluate("performance.timeOrigin"),oldDocument,"idle TV should automatically reload");
 assert.ok((await evaluate("sessionStorage.getItem('zf-tv-update-attempt')")).startsWith(nextDeployment+"."));
 await until("!!document.querySelector('[data-tv-build=\\'2.9.1\\']')","updated TV compatibility marker");
 console.log("PASS automatic deployment check, legacy warning suppression, idle reload and search protection");
 // TV stylesheet must not affect ordinary web UI even after direct navigation.
 await call("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36"});
 await call("Page.navigate",{url:BASE+"/"});
 await until("document.readyState==='complete'","ordinary home");
 assert.equal(await evaluate("!!document.querySelector('[data-tv-design=cinema]')"),false);
}catch(error){
 try{await shot("failure");console.log(await evaluate("JSON.stringify({focus:document.activeElement?.outerHTML?.slice(0,280),design:document.querySelector('[data-tv-design]')?.outerHTML?.slice(0,200),scroll:document.documentElement.scrollWidth,width:innerWidth})"))}catch{}
 throw error;
}finally{
 try{ws?.close()}catch{}try{chrome?.kill("SIGTERM")}catch{}try{worker.kill("SIGTERM")}catch{}
}

