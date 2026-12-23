"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {AlertCircle,Play,RefreshCw} from "lucide-react";
import type {CanalTV} from "@/lib/canais";
import {createPictureWatchdog,nativeLivePictureReady,classifyPicture,rememberPictureSource,forgetPictureSource,prioritizePictureSource,type PictureSample} from "@/lib/live-picture-health";
import {adjustTvQuality,tvBufferedSeconds,tvCatchupAction,tvSeekableEnd} from "@/lib/tv-playback-optimizer";
import {
  tvFailureMessage,tvPlaybackPlan,tvSkipSameSource,
  type TvConnectionReason,type TvPlaybackAttempt,
} from "@/lib/tv-playback-plan";

type Stage="connecting"|"playing"|"unavailable";
type Failure={reason:TvConnectionReason;status:number|null};
type Outcome={failure:Failure};
type Cleanup=()=>void;
interface Props{
  canal:CanalTV;
  onPlaybackStatus?:(id:string,status:Stage)=>void;
  onSourcesExhausted?:()=>void;
}
/** A single lightweight decoder for a TCL / Android TV WebView.
 * One finite playback session owns exactly one <video>, the timers and all
 * transport engines. Never hook up the heavyweight desktop HQ player here. */
export function TvStreamPlayer({canal,onPlaybackStatus,onSourcesExhausted}:Props){
  const videoRef=useRef<HTMLVideoElement>(null);
  const retryRef=useRef<()=>void>(()=>{});
  const [generation,setGeneration]=useState(0);
  const [stage,setStage]=useState<Stage>("connecting");
  const [attempt,setAttempt]=useState(0);
  const [reason,setReason]=useState("");
  const [requiresGesture,setRequiresGesture]=useState(false);
  const plan=useMemo(()=>prioritizePictureSource(canal.id,tvPlaybackPlan(canal,9),candidate=>candidate.id),[canal.id,canal.fontes]);

  useEffect(()=>{
    const video=videoRef.current;
    if(!video)return;
    let cancelled=false;
    let teardown:Cleanup=()=>{};
    let lastFailure:Failure={reason:"unavailable",status:null};
    const deniedSources=new Set<number>();
    let lastSource=-1;
    const report=(next:Stage)=>{
      if(cancelled)return;
      setStage(current=>current===next?current:next);
      onPlaybackStatus?.(canal.id,next);
    };
    const runAttempt=(candidate:TvPlaybackAttempt,index:number,forceNative=false):Promise<Outcome>=>{
      return new Promise(resolve=>{
        let done=false;
        let started=false;
        let confirmed=false;
        let waitingGesture=false;
        let lastPictureAt=0;
        let picture:PictureSample="unknown";
        let sampleCanvas:HTMLCanvasElement|null=null;
        let samplingBlocked=false;
        let hls:{
          destroy:()=>void;
          autoLevelCapping:number;
          currentLevel:number;
          levels:ReadonlyArray<{height:number}>;
          liveSyncPosition:number|null;
        }|null=null;
        let lastSampleAt=Date.now();
        let lastCatchupAt=0;
        let droppedAtSample=0;
        let framesAtSample=0;
        let stableWindows=0;
        let lastStruggling=false;
        let mpeg:{destroy:()=>void;unload?:()=>void}|null=null;
        let shaka:{destroy:()=>Promise<unknown>|void}|null=null;
        let beginTime=0;
        let startFrames=0;
        let lastTime=0;
        let lastFrames=0;
        let advancedAt=Date.now();
        let frameSerial=0,frameRequest:number|null=null;
        const pictureWatchdog=createPictureWatchdog();
        const decodedFrames=()=>{try{const q=video.getVideoPlaybackQuality?.();return q?Math.max(0,q.totalVideoFrames-q.droppedVideoFrames):0}catch{return 0}};
        const frames=()=>Math.max(frameSerial,decodedFrames());
        const requestFrame=()=>{if(done||cancelled||frameRequest!==null||typeof video.requestVideoFrameCallback!=="function")return;
          try{frameRequest=video.requestVideoFrameCallback((_now,metadata)=>{
            frameRequest=null;frameSerial=Math.max(frameSerial+1,metadata.presentedFrames||0);
            // Before confirmation continuous evidence is needed. Afterward the
            // watchdog requests just one sample each tick, not 30–60 JS callbacks/s.
            if(!confirmed)requestFrame();
          });}catch{}};
        let sawFrame=false;
        // Tiny diagnostic sample only; never replace the native video with
        // a canvas. Secure/foreign decoder restrictions are unknown, not black.
        const samplePicture=():PictureSample=>{
          if(candidate.source.chave||samplingBlocked||video.readyState<2||!video.videoWidth||!video.videoHeight)return "unknown";
          const now=Date.now();if(now-lastPictureAt<(confirmed?2600:1800))return picture;lastPictureAt=now;
          try{
            if(!sampleCanvas){sampleCanvas=document.createElement("canvas");sampleCanvas.width=32;sampleCanvas.height=18;}
            const ctx=sampleCanvas.getContext("2d",{willReadFrequently:true});if(!ctx)return "unknown";
            ctx.drawImage(video,0,0,32,18);picture=classifyPicture(ctx.getImageData(0,0,32,18).data);
            return picture;
          }catch{samplingBlocked=true;picture="unknown";return picture}
        };
        const cleanup=()=>{
          window.clearTimeout(startup);
          window.clearInterval(clock);
          if(frameRequest!==null&&typeof video.cancelVideoFrameCallback==="function")video.cancelVideoFrameCallback(frameRequest);
          pictureWatchdog.reset();sampleCanvas=null;
          video.removeEventListener("playing",onPlaying);
          video.removeEventListener("timeupdate",onTime);
          video.removeEventListener("error",onVideoError);
          video.removeEventListener("stalled",onStall);
          video.removeEventListener("ended",onEnded);
          try{hls?.destroy()}catch{}
          try{mpeg?.unload?.();mpeg?.destroy()}catch{}
          try{void shaka?.destroy()}catch{}
          hls=null;mpeg=null;shaka=null;
          video.playbackRate=1;
          video.pause();video.removeAttribute("src");video.load();
        };
        teardown=()=>{
          if(!done){done=true;cleanup();resolve({failure:{reason:"unavailable",status:null}})}
          else cleanup();
        };
        const finish=(reason:TvConnectionReason,status:number|null=null)=>{
          if(done||cancelled)return;
          done=true;
          forgetPictureSource(canal.id,candidate.id);
          cleanup();
          resolve({failure:{reason,status}});
        };
        const successful=()=>{
          if(confirmed||cancelled||done)return;
          confirmed=true;
          advancedAt=Date.now();
          lastTime=video.currentTime;
          lastFrames=frames();
          setRequiresGesture(false);
          setReason("");
          rememberPictureSource(canal.id,candidate.id);
          report("playing");
        };
        const onPlaying=()=>{
          requestFrame();
          if(started)return;
          started=true;
          beginTime=video.currentTime||0;
          startFrames=frames();
          advancedAt=Date.now();
        };
        const onTime=()=>{
          if(!started||confirmed)return;
          const count=frames();sawFrame ||= count>0;
          const dimensions=video.videoWidth>0&&video.videoHeight>0;
          const currentPicture=samplePicture();
          const evidence=sawFrame?Math.max(0,count-startFrames):currentPicture==="visible"?1:null;
          if(nativeLivePictureReady({dimensions,readyState:video.readyState,progress:video.currentTime-beginTime,paused:video.paused,seeking:video.seeking,frameCounter:evidence,picture:currentPicture}))successful();
        };
        const onEnded=()=>finish("no-progress");
        const onStall=()=>{
          // The progress clock handles normal HLS buffering without retries.
        };
        const maintainTvVideo=()=>{
          if(!confirmed||done||cancelled||video.paused||document.hidden)return;
          const now=Date.now();
          // One short observation every 6 seconds; no canvas or CPU-bound filter.
          if(now-lastSampleAt<6000)return;
          lastSampleAt=now;
          const playback=video.getVideoPlaybackQuality?.();
          const total=playback?.totalVideoFrames??0;
          const dropped=playback?.droppedVideoFrames??0;
          const decodedDelta=framesAtSample>0?Math.max(0,total-framesAtSample):0;
          const droppedDelta=framesAtSample>0?Math.max(0,dropped-droppedAtSample):0;
          framesAtSample=total;droppedAtSample=dropped;
          const ahead=tvBufferedSeconds(video);
          lastStruggling=decodedDelta>=24 &&
            droppedDelta/Math.max(1,decodedDelta)>0.11;
          if(hls&&hls.levels.length){
            const adjustment=adjustTvQuality({
              droppedDelta,decodedDelta,bufferAhead:ahead,
              currentLevel:hls.currentLevel,previousCap:hls.autoLevelCapping,
              stableWindows,maximumLevel:hls.levels.length-1,
            });
            stableWindows=adjustment.stableWindows;
            if(hls.autoLevelCapping!==adjustment.cap)
              hls.autoLevelCapping=adjustment.cap;
          }
          const edge=tvSeekableEnd(video);
          if(edge===null)return;
          const sync=hls?.liveSyncPosition;
          const decision=tvCatchupAction({
            seekableEnd:edge,currentTime:video.currentTime,bufferAhead:ahead,
            paused:video.paused,stalled:video.readyState<3,
            decoderStruggling:lastStruggling,hlsManaged:Boolean(hls||mpeg),
            ...(typeof sync==="number"&&Number.isFinite(sync)?{syncPosition:sync}:{}),
          });
          if(decision.action==="seek"&&now-lastCatchupAt>30000){
            // Bounded catch-up only when more than 22s behind a healthy edge.
            lastCatchupAt=now;
            video.currentTime=Math.min(decision.position,edge-0.65);
          }else if(decision.action==="speed"&&!hls&&!mpeg){
            video.playbackRate=decision.rate;
          }else if(!hls&&!mpeg&&video.playbackRate!==1){
            video.playbackRate=1;
          }
        };
        const onVideoError=()=>{
          if(cancelled||done)return;
          const code=video.error?.code||0;
          finish(code===3||code===4?"decoder":"network");
        };
        const startPlayback=()=>{
          if(cancelled||done)return;
          const play=video.play();
          void play.catch(error=>{
            if(cancelled||done)return;
            if(error && typeof error==="object" && "name" in error && error.name==="NotAllowedError"){
              window.clearTimeout(startup);waitingGesture=true;
              setRequiresGesture(true);
              setReason(tvFailureMessage("not-allowed"));
              return;
            }
            finish("decoder");
          });
        };
        retryRef.current=()=>{
          if(!waitingGesture && !video.paused)return;
          waitingGesture=false;setRequiresGesture(false);
          window.clearTimeout(startup);startup=window.setTimeout(()=>{if(!confirmed)finish("timeout")},14000);
          // Invoked synchronously from an actual user key/click, preserving
          // Android's user-activation requirement.
          void video.play().catch(()=>finish("decoder"));
        };
        let startup=window.setTimeout(()=>{
          if(!confirmed&&!waitingGesture)finish(picture==="black"?"black-picture":"timeout");
        },candidate.format==="dash"?14000:11500);
        const clock=window.setInterval(()=>{
          if(done||cancelled)return;
          if(document.hidden||!navigator.onLine||video.paused){advancedAt=Date.now();pictureWatchdog.reset();return;}
          if(!confirmed){
            if(started)onTime();
            return;
          }
          maintainTvVideo();
          const current=video.currentTime;
          const currentFrames=frames();sawFrame ||= currentFrames>0;requestFrame();
          const fault=pictureWatchdog.observe({now:Date.now(),mediaTime:current,active:!video.paused&&!video.seeking&&!video.ended,dimensions:video.videoWidth>0&&video.videoHeight>0,frameCounter:sawFrame?currentFrames:null,picture:samplePicture()});
          if(fault){report("connecting");finish(fault==="black-picture"?"black-picture":"no-progress");return;}
          if(Math.abs(current-lastTime)>.3||currentFrames-lastFrames>=2){
            lastTime=current;lastFrames=currentFrames;advancedAt=Date.now();
          }else if(Date.now()-advancedAt>14000&&!video.paused&&!video.seeking){
            report("connecting");finish("no-progress");
          }
        },850);
        video.addEventListener("playing",onPlaying);
        video.addEventListener("timeupdate",onTime);
        video.addEventListener("error",onVideoError);
        video.addEventListener("stalled",onStall);
        video.addEventListener("ended",onEnded);
        setAttempt(index+1);
        setRequiresGesture(false);
        setReason("");
        report("connecting");

        const setup=async()=>{
          try{
            const kind=candidate.format==="auto"?"hls":candidate.format;
            if(kind==="hls"&&!forceNative){
              // Android's canPlayType() is unreliable on several TCL firmware
              // versions. Prefer bundled hls.js/MSE when supported; only use
              // native HLS if MSE is unavailable and native capability exists.
              const {default:Hls}=await import("hls.js");
              if(cancelled||done)return;
              if(Hls.isSupported()){
                const instance=new Hls({
                  // Hardware decoding and ABR, not a heavy GPU/AI shader.
                  enableWorker:true,lowLatencyMode:false,
                  capLevelToPlayerSize:true,capLevelOnFPSDrop:true,
                  fpsDroppedMonitoringPeriod:6000,fpsDroppedMonitoringThreshold:0.12,
                  maxBufferLength:20,maxMaxBufferLength:32,backBufferLength:12,
                  liveSyncDurationCount:4,liveMaxLatencyDurationCount:12,
                  maxLiveSyncPlaybackRate:1,
                  abrEwmaFastLive:3,abrEwmaSlowLive:8,
                  manifestLoadingTimeOut:7500,levelLoadingTimeOut:7500,
                  fragLoadingTimeOut:9500,
                });
                hls=instance;
                let recovered=false;
                instance.on(Hls.Events.MANIFEST_PARSED,()=>startPlayback());
                instance.on(Hls.Events.ERROR,(_event,data)=>{
                  if(cancelled||done)return;
                  const response=data?.response as {code?:number;status?:number}|undefined;
                  const network=data?.networkDetails as {status?:number}|undefined;
                  const code=Number(response?.code??response?.status??network?.status??0);
                  const detail=String(data?.details||"");
                  const permanent=[401,403,404,409,410,429].includes(code);
                  if(permanent&&(code!==404||data.fatal||!detail.toLowerCase().includes("frag"))){
                    finish("network",code);return;
                  }
                  if(!data?.fatal)return;
                  if(data.type===Hls.ErrorTypes.MEDIA_ERROR&&!recovered){
                    recovered=true;instance.recoverMediaError();return;
                  }
                  finish(data.type===Hls.ErrorTypes.MEDIA_ERROR?"decoder":"network",code||null);
                });
                instance.attachMedia(video);
                instance.loadSource(candidate.url);
                return;
              }
              if(!video.canPlayType("application/vnd.apple.mpegurl") &&
                 !video.canPlayType("application/x-mpegURL")){
                finish("unsupported");return;
              }
            }else if(kind==="ts"){
              const imported=await import("mpegts.js");
              if(cancelled||done)return;
              const lib=imported.default??imported;
              if(!lib.isSupported()){finish("unsupported");return;}
              const instance=lib.createPlayer({type:"mpegts",url:candidate.url,isLive:true,cors:true},{
                // Small protected buffer, hardware decode and gentle live-edge chase.
                enableWorker:false,enableStashBuffer:true,stashInitialSize:192*1024,
                liveBufferLatencyChasing:false,liveBufferLatencyMaxLatency:5,
                liveBufferLatencyMinRemain:1.8,
                lazyLoad:false,autoCleanupSourceBuffer:true,
                autoCleanupMaxBackwardDuration:38,autoCleanupMinBackwardDuration:12,
              });
              mpeg=instance;
              instance.on(lib.Events.ERROR,()=>finish("network"));
              instance.attachMediaElement(video);
              instance.load();
              startPlayback();
              return;
            }else if(kind==="dash"){
              // Same licensed ClearKey descriptors already used by the web
              // player. Never attempt to defeat DRM or invent a missing key.
              const shakaGlobal=await loadShakaForTv();
              if(cancelled||done)return;
              if(!shakaGlobal?.Player?.isBrowserSupported?.()){
                finish("unsupported");return;
              }
              const instance=new shakaGlobal.Player();
              shaka=instance;
              await instance.attach(video);
              if(cancelled||done)return;
              if(candidate.source.chave){
                const [keyId,key]=candidate.source.chave.split(":").map(s=>s.trim().toLowerCase());
                if(keyId&&key)instance.configure({drm:{clearKeys:{[keyId]:key}}});
              }
              instance.addEventListener("error",()=>finish("network"));
              await instance.load(candidate.url);
              if(cancelled||done)return;
              startPlayback();
              return;
            }
            // Plain MP4 or native HLS path.
            if(cancelled||done)return;
            video.src=candidate.url;
            video.load();
            startPlayback();
          }catch{
            if(!cancelled&&!done)finish("network");
          }
        };
        void setup();
      });
    };

    const run=async()=>{
      if(!plan.length){
        setReason("Este canal não possui uma fonte válida cadastrada.");
        report("unavailable");return;
      }
      report("connecting");
      const nativeRetried=new Set<number>();
      for(let index=0;index<plan.length&&!cancelled;index++){
        const candidate=plan[index]!;
        if(deniedSources.has(candidate.sourceIndex)||(lastSource===candidate.sourceIndex && tvSkipSameSource(lastFailure.status)))continue;
        let result=await runAttempt(candidate,index);
        if(cancelled)return;
        // One alternate transport per source, without retrying access denials.
        const nativeHls=Boolean(video.canPlayType("application/vnd.apple.mpegurl")||video.canPlayType("application/x-mpegURL"));
        if(nativeHls&&["hls","auto"].includes(candidate.format)
          && !nativeRetried.has(candidate.sourceIndex)&&!tvSkipSameSource(result.failure.status)
          && ["decoder","timeout","no-progress","black-picture","unsupported"].includes(result.failure.reason)){
          nativeRetried.add(candidate.sourceIndex);
          result=await runAttempt(candidate,index,true);
          if(cancelled)return;
        }
        lastFailure=result.failure;
        lastSource=candidate.sourceIndex;
        if(tvSkipSameSource(lastFailure.status)||lastFailure.reason==="black-picture")deniedSources.add(candidate.sourceIndex);
        if(lastFailure.reason==="not-allowed")break;
      }
      if(cancelled)return;
      setRequiresGesture(false);
      setReason(tvFailureMessage(lastFailure.reason,lastFailure.status||undefined));
      report("unavailable");
      onSourcesExhausted?.();
    };
    void run();
    return()=>{
      cancelled=true;
      teardown();
      retryRef.current=()=>{};
    };
  },[canal.id,plan,generation,onPlaybackStatus,onSourcesExhausted]);

  const retry=()=>{setGeneration(current=>current+1);setReason("");setRequiresGesture(false)};
  const startFromUser=()=>retryRef.current();
  return <div className="zf-tv-stream" data-tv-native-stream="true" data-stream-stage={stage}>
    <video ref={videoRef} autoPlay playsInline preload="metadata" tabIndex={-1} className="zf-tv-stream-video"
      aria-label={"Transmissão "+canal.nome}/>
    {stage==="connecting"&&!requiresGesture&&
      <div className="zf-tv-stream-status" role="status" aria-live="polite">
        <span className="zf-tv-stream-light" aria-hidden="true"/>
        <strong>Conectando ao canal</strong>
        <p>{attempt>0?"Verificando fonte "+attempt+" de até "+plan.length+"…":"Preparando reprodução…"}</p>
      </div>}
    {requiresGesture&&<div className="zf-tv-stream-status" role="status">
      <strong>Confirme a reprodução</strong><p>Pressione OK para iniciar o vídeo nesta televisão.</p>
      <button type="button" data-tv-focus="stream-gesture" onClick={startFromUser}>
        <Play size={18}/> Iniciar canal
      </button>
    </div>}
    {stage==="unavailable"&&<div className="zf-tv-stream-status zf-tv-stream-error" role="alert">
      <AlertCircle size={26}/>
      <strong>Não foi possível abrir este canal</strong>
      <p>{reason}</p>
      <button type="button" data-tv-focus="stream-retry" onClick={retry}><RefreshCw size={18}/> Tentar novamente</button>
    </div>}
  </div>;
}
type ShakaGlobal={polyfill?:{installAll?:()=>void};Player?:{new():any;isBrowserSupported?:()=>boolean}};
let shakaPromise:Promise<ShakaGlobal|null>|null=null;
async function loadShakaForTv():Promise<ShakaGlobal|null>{
  if(typeof window==="undefined")return null;
  const host=window as Window&{shaka?:ShakaGlobal};
  if(host.shaka?.Player)return host.shaka;
  if(!shakaPromise){
    shakaPromise=new Promise(resolve=>{
      const script=document.createElement("script");
      script.src="https://cdn.jsdelivr.net/npm/shaka-player@4.11.2/dist/shaka-player.compiled.js";
      script.async=true;
      const timeout=window.setTimeout(()=>{script.remove();resolve(null)},7500);
      script.onload=()=>{window.clearTimeout(timeout);host.shaka?.polyfill?.installAll?.();resolve(host.shaka||null)};
      script.onerror=()=>{window.clearTimeout(timeout);resolve(null)};
      document.head.appendChild(script);
    });
  }
  return shakaPromise;
}

