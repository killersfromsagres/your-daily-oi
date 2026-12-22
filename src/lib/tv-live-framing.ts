/** Letterbox / pillarbox the decoded frame in the actual visible screen.
 * Do not use a transform, a cover crop, or an assumed 16:9 video aspect. */
export function tvLiveContainRect(width:number,height:number,videoWidth:number,videoHeight:number){
 const w=Number.isFinite(width)&&width>0?width:0;
 const h=Number.isFinite(height)&&height>0?height:0;
 if(!w||!h||!Number.isFinite(videoWidth)||!Number.isFinite(videoHeight)||videoWidth<=0||videoHeight<=0)
  return {left:0,top:0,width:w,height:h};
 const scale=Math.min(w/videoWidth,h/videoHeight);
 const fittedWidth=Math.min(w,videoWidth*scale),fittedHeight=Math.min(h,videoHeight*scale);
 return {left:(w-fittedWidth)/2,top:(h-fittedHeight)/2,width:fittedWidth,height:fittedHeight};
}
/** Keep the same media element attached: older Android TV hardware overlays
 * may position a cropped fixed layer incorrectly after scrolling the page.
 * Measure the visible viewport, reset its scroll and position in CSS pixels. */
export function mountTvLiveFraming(frame:HTMLElement){
 const html=document.documentElement;
 const oldX=window.scrollX,oldY=window.scrollY;
 const viewport=window.visualViewport;
 let request=0,disposed=false;
 const vars=["--zf-live-view-x","--zf-live-view-y","--zf-live-view-width","--zf-live-view-height","--zf-live-video-x","--zf-live-video-y","--zf-live-video-width","--zf-live-video-height"];
 const px=(value:number)=>Math.max(0,value).toFixed(3)+"px";
 const set=(name:string,value:number)=>{const next=px(value);if(frame.style.getPropertyValue(name)!==next)frame.style.setProperty(name,next)};
 html.classList.add("zf-live-cinema-lock");
 window.scrollTo(0,0);
 const sync=()=>{
  request=0;if(disposed)return;
  const w=viewport&&viewport.width>0?viewport.width:window.innerWidth||html.clientWidth;
  const h=viewport&&viewport.height>0?viewport.height:window.innerHeight||html.clientHeight;
  set(vars[0]!,viewport?.offsetLeft||0);set(vars[1]!,viewport?.offsetTop||0);
  set(vars[2]!,w);set(vars[3]!,h);
  const video=frame.querySelector("video");
  const rect=tvLiveContainRect(w,h,video?.videoWidth||0,video?.videoHeight||0);
  set(vars[4]!,rect.left);set(vars[5]!,rect.top);set(vars[6]!,rect.width);set(vars[7]!,rect.height);
 };
 const schedule=()=>{if(!disposed&&!request)request=requestAnimationFrame(sync)};
 window.addEventListener("resize",schedule);
 window.addEventListener("orientationchange",schedule);
 viewport?.addEventListener("resize",schedule);
 viewport?.addEventListener("scroll",schedule);
 frame.addEventListener("loadedmetadata",schedule,true);
 frame.addEventListener("resize",schedule,true);
 frame.addEventListener("playing",schedule,true);
 const observer=new MutationObserver(schedule);observer.observe(frame,{childList:true,subtree:true});
 sync();schedule();
 return ()=>{
  disposed=true;cancelAnimationFrame(request);observer.disconnect();
  window.removeEventListener("resize",schedule);
  window.removeEventListener("orientationchange",schedule);
  viewport?.removeEventListener("resize",schedule);
  viewport?.removeEventListener("scroll",schedule);
  frame.removeEventListener("loadedmetadata",schedule,true);
  frame.removeEventListener("resize",schedule,true);
  frame.removeEventListener("playing",schedule,true);
  for(const name of vars)frame.style.removeProperty(name);
  html.classList.remove("zf-live-cinema-lock");
  if(frame.isConnected)window.scrollTo(oldX,oldY);
 };
}
