/** Picture watchdog; no frame data leaves the browser. */
export type PictureSample="black"|"visible"|"unknown";
export type PictureFault="black-picture"|"missing-frames";
export function classifyPicture(pixels:ArrayLike<number>):PictureSample {
 if(pixels.length<16||pixels.length%4!==0)return "unknown";
 let bright=0,sum=0,opaque=0,max=0;
 for(let i=0;i<pixels.length;i+=4){
  if((pixels[i+3]??0)<240)continue;
  const v=Math.max(pixels[i]??0,pixels[i+1]??0,pixels[i+2]??0);
  opaque++;sum+=v;max=Math.max(max,v);if(v>18)bright++;
 }
 if(opaque<pixels.length/4*.95)return "unknown";
 return max<=28&&bright/opaque<.005&&sum/opaque<=8?"black":"visible";
}
/** Monotonic evidence from independent decoder, presentation and pixel signals. */
export function createFrameEvidence(){
 let lastDecoded:number|null=null,lastPresented:number|null=null,lastPixels:number|null=null,count=0;
 return {observe(decoded:number|null,presented:number|null,pixels:number|null):number|null{
  const valid=(n:number|null):n is number=>n!==null&&Number.isFinite(n)&&n>=0;
  const d=valid(decoded)?decoded:null,p=valid(presented)?presented:null,x=valid(pixels)?pixels:null;
  if((d!==null&&lastDecoded!==null&&d>lastDecoded)||(p!==null&&lastPresented!==null&&p>lastPresented)||(x!==null&&lastPixels!==null&&x!==lastPixels))count++;
  lastDecoded=d;lastPresented=p;lastPixels=x;
  return d===null&&p===null&&x===null?null:count;
 }};
}
export function pictureFingerprint(pixels:ArrayLike<number>):number {
 let hash=2166136261;
 for(let i=0;i<pixels.length;i+=4)for(let c=0;c<3;c++)hash=Math.imul(hash^(pixels[i+c]??0),16777619);
 return hash>>>0;
}
export interface PictureObservation {now:number;mediaTime:number;active:boolean;dimensions:boolean;frameCounter:number|null;picture:PictureSample}
export function createPictureWatchdog(){
 let previous:PictureObservation|null=null,blackSince:number|null=null,missingSince:number|null=null;
 let blackSamples=0,missingSamples=0;
 const reset=()=>{previous=null;blackSince=null;missingSince=null;blackSamples=0;missingSamples=0;};
 return {reset,observe(input:PictureObservation):PictureFault|null{
  if(!input.active||!Number.isFinite(input.mediaTime)){reset();return null;}
  const old=previous;previous=input;
  if(!old||input.now-old.now>5000||input.now<=old.now||input.mediaTime-old.mediaTime<.15||input.mediaTime-old.mediaTime>8){blackSince=null;missingSince=null;blackSamples=0;missingSamples=0;return null;}
  const missing=!input.dimensions||(input.frameCounter!==null&&old.frameCounter!==null&&input.frameCounter<=old.frameCounter);
  if(missing){missingSince??=old.now;missingSamples++;}else{missingSince=null;missingSamples=0;}
  if(input.picture==="black"&&input.dimensions){blackSince??=old.now;blackSamples++;}else{blackSince=null;blackSamples=0;}
  if(missingSince!==null&&missingSamples>=4&&input.now-missingSince>=8000)return "missing-frames";
  if(blackSince!==null&&blackSamples>=6&&input.now-blackSince>=12000)return "black-picture";
  return null;
 }};
}
export function nextPictureSource<T extends {url:string}>(sources:readonly T[],current:number,tried:ReadonlySet<string>,denied:ReadonlySet<string>):number|null{
 for(let step=1;step<sources.length;step++){const i=(current+step)%sources.length;const source=sources[i];if(source&&!tried.has(source.url)&&!denied.has(source.url))return i;}
 return null;
}
const preferred=new Map<string,{fingerprint:string;expires:number}>();
export function rememberPictureSource(channel:string,fingerprint:string,now=Date.now()){
 preferred.delete(channel);preferred.set(channel,{fingerprint,expires:now+30*60_000});
 while(preferred.size>100)preferred.delete(preferred.keys().next().value!);
}
export function forgetPictureSource(channel:string,fingerprint:string){if(preferred.get(channel)?.fingerprint===fingerprint)preferred.delete(channel);}
export function prioritizePictureSource<T>(channel:string,sources:readonly T[],fingerprint:(source:T)=>string,now=Date.now()):T[]{
 const entry=preferred.get(channel);if(!entry||entry.expires<=now){preferred.delete(channel);return [...sources];}
 const i=sources.findIndex(s=>fingerprint(s)===entry.fingerprint);
 return i>0?[sources[i]!,...sources.slice(0,i),...sources.slice(i+1)]:[...sources];
}

/** Privacy settings and some hardware decoders expose zero-valued frame
 * counters even when the video is visible. Treat absent evidence as unknown,
 * not as proof of missing frames. A previously working counter still detects
 * an actual freeze, and missing video dimensions remain a hard signal. */
export function usableLiveFrameCounter(evidence:number|null,hasReliableSignal:boolean):number|null {
 return hasReliableSignal?evidence:null;
}
/** Native startup requires video dimensions, current decoded data and
 * advancing playback. Pixel inspection and optional HQ are not prerequisites. */
export function nativeLivePictureReady(input:{dimensions:boolean;readyState:number;progress:number;paused:boolean;seeking:boolean;frameCounter?:number|null;picture?:PictureSample}):boolean{
 // A reliable counter that has not moved is not a confirmed picture. When
 // browser privacy restricts both counters, allow native playback after 2s.
 const evidence=input.frameCounter===null?input.progress>=2:input.frameCounter===undefined||input.frameCounter>0;
 return input.dimensions&&input.readyState>=2&&Number.isFinite(input.progress)&&input.progress>=.5&&!input.paused&&!input.seeking&&evidence&&input.picture!=="black";
}
