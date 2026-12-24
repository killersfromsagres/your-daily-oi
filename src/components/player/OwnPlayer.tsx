"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, RefreshCw, ArrowLeft, Play, Volume2, ScanLine, SkipForward } from "lucide-react";
import { usePlayerEngine, isRelaySource } from "./usePlayerEngine";
import { useVideoEnhancer } from "./useVideoEnhancer";
import { useNeuralVideoUpscaler } from "./useNeuralVideoUpscaler";
import { selectHqBackend } from "@/lib/hq-playback-policy";
import { automaticHqEnabled } from "@/lib/automatic-hq";
import { chooseHqProcessing } from "@/lib/hq-render-policy";
import { usePlayerFullscreen } from "./usePlayerFullscreen";
import { PlayerControls } from "./PlayerControls";
import type { StreamSource } from "@/lib/types";
import {
  recordFailedSource,
  sortStreamsByHealth,
  clearFailedSources,
  clearAllPlayerCaches,
  autoCleanPlayerCache,
  getFailedUrls,
  setPreferredAudio,
} from "@/lib/player-storage";
import { APP_VERSION } from "@/lib/version";
import { proxyUrlForSaimoRelay } from "@/lib/saimo-vod-url";
import { bestVodSourceIndex, playableVodSources, nextVodSourceIndex, advertisedVodResolution, betterMeasuredVodSourceIndex, isOwnedVodSource } from "@/lib/vod-source-quality";
import { shouldChangeServerOnStartup } from "@/lib/playback-start";
import { dubbedVodSources } from "@/lib/dubbed-audio";
import {qualityFromDimensions,writeVerifiedMediaQuality,type MediaKind} from "@/lib/verified-media-quality";
import { tvVodRuntime, tvVodRanking, tvVodStartupDeadline, tvVideoReady, rememberTvVodObservation } from "@/lib/tv-vod-playback";

// Cache negativo de sessão para estágio 0 (HLS probe) do relay Saimo
const stage0FailedRelays = new Map<string, number>();
const RELAY_FAILURE_TTL_MS = 90_000;

interface OwnPlayerProps {
  streams: StreamSource[];
  poster?: string | undefined;
  title?: string | undefined;
  subtitle?: string | undefined;
  onBack?: () => void | undefined;
  initialTime?: number | undefined;
  onTimeUpdate?: (t: number, duration?: number) => void | undefined;
  onEnded?: () => void | undefined;
  preferredAudio?: "dub" | "leg" | undefined;
  expectedRuntimeMin?: number | undefined;
  contentType?: "movie" | "series" | "anime" | undefined;
  contentId?: string | undefined;
  season?: number | undefined;
  episode?: number | undefined;
  onNextEpisode?: () => void | undefined;
  nextEpisodeLabel?: string | undefined;
  openingEndSeconds?: number | undefined;
  openingStartSeconds?: number | undefined;
  creditsStartSeconds?: number | undefined;
}

// 4b: Ordem de tentativa por tipo de relay
const getPreferredAttemptIsProxy = (url: string): boolean => {
  if (!url) return false;
  if (url.startsWith("/api/saimo-vod")) return false;
  // Relay Saimo / local /api/stream: direto-first
  if (isRelaySource(url)) {
    return false;
  }
  // Fontes diretas https:// que são MP4 tocam direto no navegador primeiro
  if (url.startsWith("https://") && !url.includes(".m3u8") && !url.includes(".txt") && !url.includes("embedplayer2.xyz")) {
    return false;
  }
  // Fontes diretas com CORS/hotlink/mixed-content vão via proxy primeiro
  return true;
};

const isHlsStream = (url: string, format?: string): boolean => {
  if (format === "hls") return true;
  if (!url) return false;
  const clean = (url.split("?")[0]||"").toLowerCase();
  return (
    clean.endsWith(".m3u8") ||
    clean.endsWith(".txt") ||
    url.includes(".m3u8") ||
    url.includes("embedplayer2.xyz") ||
    url.includes("dadinhodetapioca.fun")
  );
};

const getStreamUrlForStage = (
  rawUrl: string,
  stage: 0 | 1,
  format?: string,
  resolvedDirectUrl?: string
): string => {
  if (!rawUrl) return "";
  if (rawUrl.startsWith("/api/saimo-vod")) return rawUrl;
  if (rawUrl.includes("/api/hls-proxy") || rawUrl.includes("/api/proxy-stream") || rawUrl.includes("/api/live-proxy")) return rawUrl;

  // Mesmo endpoint do Saimo: primeiro acesso direto (MP4 nativo);
  // na segunda tentativa, entrega pelo backend com Range e redirecionamentos.
  if (isRelaySource(rawUrl)) {
    if (stage === 0) return resolvedDirectUrl || rawUrl;
    return proxyUrlForSaimoRelay(rawUrl) || `/api/live-proxy?url=${encodeURIComponent(rawUrl)}`;
  }

  // HLS (.m3u8, .txt, embedplayer2):
  // Estágio 0: /api/live-proxy?url=... (proxy resolve hotlink/CORS/mixed-content)
  // Estágio 1: URL direta tocada no navegador pelo hls.js (muitos CDNs bloqueiam datacenter mas servem IP residencial)
  if (isHlsStream(rawUrl, format)) {
    let proxyUrl = `/api/live-proxy?url=${encodeURIComponent(rawUrl)}`;
    if (rawUrl.includes("embedplayer2.xyz")) {
      proxyUrl += `&referer=${encodeURIComponent("https://embedplayer2.xyz/")}`;
    }
    if (stage === 0) {
      return proxyUrl;
    }
    // Se a URL HLS for http:// (mixed-content garantido no direto), NÃO tente o estágio 1
    // Retorna a mesma URL do estágio 0 para ativar a regra anti-estágio-duplicado
    if (rawUrl.startsWith("http://")) {
      return proxyUrl;
    }
    return resolvedDirectUrl || rawUrl;
  }

  // Se a URL for http://, mixed-content impede direto no navegador em HTTPS, usa proxy
  if (rawUrl.startsWith("http://")) {
    return `/api/live-proxy?url=${encodeURIComponent(rawUrl)}`;
  }

  // Local media paths already share the app origin (and need no proxy).
  if (rawUrl.startsWith("/") && !rawUrl.startsWith("//")) return rawUrl;
  const preferredIsProxy = getPreferredAttemptIsProxy(rawUrl);
  const useProxy = stage === 0 ? preferredIsProxy : !preferredIsProxy;
  if (useProxy) {
    return `/api/live-proxy?url=${encodeURIComponent(rawUrl)}`;
  }
  return resolvedDirectUrl || rawUrl;
};

// Explicitly mark movie/episode proxy traffic. Live television must continue
// streaming without artificial byte limits; long MP4 VOD requests should not.
const markVodProxyUrl = (url: string, format?: string): string => {
  if (format === "ts" || /\.ts(?:\?|$)/i.test(url.split("&url=")[0] || "")) return url;
  if (!url.startsWith("/api/live-proxy?") && !url.startsWith("/api/proxy-stream?")) return url;
  return url + (url.includes("?") ? "&" : "?") + "vod=1";
};

/** Backward compatible selector for existing UI and tests. */
export function pickBestSourceIndex(streams: StreamSource[], preferredAudio: "dub" | "leg" = "dub", allowOwnedSubtitles = false): number {
  const failedUrls=getFailedUrls();
  // Give the chosen primary a fresh attempt on each new film session.
  if(allowOwnedSubtitles) for(const source of streams) if(isOwnedVodSource(source)) failedUrls.delete(source.url);
  const index = bestVodSourceIndex(streams, {preferredAudio, allowOwnedSubtitles, failedUrls, ...tvVodRanking(tvVodRuntime())});
  return Math.max(0, index);
}

export function OwnPlayer({
  streams,
  poster,
  title,
  subtitle,
  onBack,
  initialTime = 0,
  onTimeUpdate,
  onEnded,
  preferredAudio = "dub",
  expectedRuntimeMin,
  contentType = "movie",
  contentId,
  season,
  episode,
  onNextEpisode,
  nextEpisodeLabel,
  openingEndSeconds,
  openingStartSeconds = 0,
  creditsStartSeconds,
}: OwnPlayerProps) {
  const [tvPlayback] = useState(tvVodRuntime);
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the active source at the same index while asynchronous provider
  // results arrive. Reordering an in-use index previously swapped the playing
  // URL under the video element and caused unexpected playback restarts.
  const stableSourcesRef = useRef<StreamSource[]>([]);
  const orderedStreams = useMemo(() => {
    const playable = playableVodSources(streams);
    const candidates = sortStreamsByHealth([...dubbedVodSources(playable),
      ...playable.filter(s=>contentType==="movie" && s.audio==="leg" && isOwnedVodSource(s))])
      .sort((a,b)=>Number(isOwnedVodSource(b))-Number(isOwnedVodSource(a)) ||
        (isOwnedVodSource(a)&&isOwnedVodSource(b) ? Number(b.audio==="dub")-Number(a.audio==="dub") : 0));
    // The watch routes are keyed per title/episode. Keep existing indices even
    // when late provider results displace an entry from the six-source shortlist.
    const retained = stableSourcesRef.current;
    const existing = new Set(retained.map(item => item.url));
    const additions = candidates.filter(item => !existing.has(item.url));
    const result = [...retained, ...additions].slice(0, 12);
    stableSourcesRef.current = result;
    return result;
  }, [streams, contentType]);

  // A new title starts with Portuguese dubbing even if subtitles were chosen
  // manually on a previous film. Explicit manual changes still work here.
  const [sourceIndex, setSourceIndex] = useState(() => pickBestSourceIndex(orderedStreams, preferredAudio, contentType==="movie"));
  const [attemptStage, setAttemptStage] = useState<0 | 1>(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const {isFullscreen,theaterFullscreen,rotateLandscapeFallback,toggle:toggleFullscreen}=usePlayerFullscreen(containerRef,videoRef);
  const [hasSeekedToInitial, setHasSeekedToInitial] = useState(false);
  const [autoSwitchMsg, setAutoSwitchMsg] = useState<string | null>(null);
  const [exhaustedSources, setExhaustedSources] = useState(false);
  const [detectedQuality, setDetectedQuality] = useState<string | null>(null);
  const autoSwitchCountRef = useRef(0);
  const rejectedDuringPlaybackRef = useRef(new Set<string>());
  const measuredHeightsRef = useRef(new Map<string,number>());
  const metadataFirstSeenRef = useRef(new Map<string,number>());
  const manualSelectionRef = useRef(false);
  const qualitySwitchesRef = useRef(0);
  const hasEverPlayedRef = useRef(false);
  const attemptHadVideoRef = useRef(false);
  const successfulTvSourcesRef = useRef(new Set<string>());
  const tvObservedAttemptRef = useRef("");
  const pendingPlayRef = useRef<{ clickedAt: number } | null>(null);
  const pausedByUserRef = useRef(false);
  const startupRef = useRef<{ url: string; stage: number; startedAt: number }>({url:"",stage:0,startedAt:0});
  const lastProgressRef = useRef<{ time: number; at: number } | null>(null);
  const resolvedRelaysRef = useRef<Map<string, { finalUrl: string; isHls: boolean; resolvedAt: number }>>(new Map());
  const retriedCurrentSourceRef = useRef(new Set<string>());
  const [recoveryNonce, setRecoveryNonce] = useState(0);

  const [resolvedDirectUrl, setResolvedDirectUrl] = useState<string | null>(null);
  const [resolvedIsHls, setResolvedIsHls] = useState<boolean | null>(null);

  const chooseNextApprovedSource = useCallback((): boolean => {
    const current = orderedStreams[sourceIndex];
    if (current) rejectedDuringPlaybackRef.current.add(current.url);
    let next = nextVodSourceIndex(orderedStreams, sourceIndex, rejectedDuringPlaybackRef.current, {
      preferredAudio, allowOwnedSubtitles:contentType==="movie",
      ...tvVodRanking(tvPlayback),
      failedUrls: getFailedUrls(),
      observedHeights: measuredHeightsRef.current,
    });
    // A speculative quality upgrade must never discard the last working dub.
    // Prefer its measured frame size over another sequence of failed servers.
    const failed=getFailedUrls();
    const excludeUnverified=new Set(orderedStreams.filter(source=>
      !measuredHeightsRef.current.has(source.url)||failed.has(source.url)||source.url===current?.url||
      (tvPlayback && !successfulTvSourcesRef.current.has(source.url))
    ).map(source=>source.url));
    const working=bestVodSourceIndex(orderedStreams,{preferredAudio,allowOwnedSubtitles:contentType==="movie",...tvVodRanking(tvPlayback),
      observedHeights:measuredHeightsRef.current,excludedUrls:excludeUnverified});
    if(working>=0){
      next=working;
      rejectedDuringPlaybackRef.current.delete(orderedStreams[working]!.url);
      qualitySwitchesRef.current+=1;
    }
    if (next < 0) {
      setExhaustedSources(true);
      return false;
    }
    setExhaustedSources(false);
    pausedByUserRef.current = false;
    setSourceIndex(next);
    setAttemptStage(0);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setDetectedQuality(null);
    setAutoSwitchMsg(null);
    return true;
  }, [orderedStreams, sourceIndex, preferredAudio, tvPlayback]);

  // A newly discovered high-quality dub can win while the first source is
  // still loading, but a film that already plays is never restarted merely
  // because an unrelated provider finished its request.
  useEffect(() => {
    if (orderedStreams.length === 0) return;
    // A primary can fail before asynchronous legacy discovery completes.
    // Resume from the current progress automatically as soon as an unused
    // backup appears, even if the error screen was already displayed.
    if(exhaustedSources && !manualSelectionRef.current) {
      const next=nextVodSourceIndex(orderedStreams,sourceIndex,rejectedDuringPlaybackRef.current,{
        preferredAudio,allowOwnedSubtitles:contentType==="movie",failedUrls:getFailedUrls(),...tvVodRanking(tvPlayback),
      });
      if(next>=0){
        setExhaustedSources(false);setSourceIndex(next);setAttemptStage(0);
        setResolvedDirectUrl(null);setResolvedIsHls(null);setDetectedQuality(null);
        setAutoSwitchMsg("Conectando ao servidor alternativo…");
      }
      return;
    }
    if (hasEverPlayedRef.current || manualSelectionRef.current) return;
    // A TV decoder that already has actual image data is about to start. Do not
    // replace it just because a late provider advertises a larger number.
    if (tvPlayback && tvVideoReady(videoRef.current)) return;
    const active=orderedStreams[sourceIndex];
    if(active && isOwnedVodSource(active) && !rejectedDuringPlaybackRef.current.has(active.url)) return;
    const failedUrls=getFailedUrls();
    // Newly discovered primary should get its own attempt, even if a cached
    // previous session failed. In-session failures remain excluded below.
    if(contentType==="movie") for(const source of orderedStreams) if(isOwnedVodSource(source)) failedUrls.delete(source.url);
    const best = bestVodSourceIndex(orderedStreams, {
      preferredAudio, allowOwnedSubtitles:contentType==="movie", ...tvVodRanking(tvPlayback), failedUrls,
      observedHeights: measuredHeightsRef.current,
      excludedUrls: rejectedDuringPlaybackRef.current,
    });
    if (best < 0) return;
    setSourceIndex(previous => {
      if (previous === best) return previous;
      setAttemptStage(0);
      setResolvedDirectUrl(null);
      setResolvedIsHls(null);
      return best;
    });
  }, [orderedStreams, preferredAudio, tvPlayback, contentType, exhaustedSources]);


  // Subtitle fallback can start before the verified Portuguese-dubbed source
  // appears. Switch automatically when the dubbed result arrives, preserving
  // the saved playback time, unless the viewer manually chose subtitles.
  useEffect(() => {
    if (preferredAudio !== "dub" || manualSelectionRef.current) return;
    const active = orderedStreams[sourceIndex];
    if (!active || active.audio === "dub" || isOwnedVodSource(active)) return;
    const best = bestVodSourceIndex(orderedStreams, {
      preferredAudio:"dub",
      ...tvVodRanking(tvPlayback),
      failedUrls:getFailedUrls(),
      observedHeights:measuredHeightsRef.current,
      excludedUrls:rejectedDuringPlaybackRef.current,
    });
    const candidate = best >= 0 ? orderedStreams[best] : null;
    if (!candidate || candidate.audio !== "dub" || candidate.audioDeclared === false) return;
    setSourceIndex(best);
    setAttemptStage(0);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setDetectedQuality(null);
    setAutoSwitchMsg("Selecionando áudio dublado…");
  }, [orderedStreams, preferredAudio]);

  // Genuine WebGPU neural 2× super-resolution (trained Anime4K CNN);
  // keep legacy WebGL HQ only as an explicit, correctly named fallback.
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const neuralCanvasRef = useRef<HTMLCanvasElement>(null);
  // Automatic on initial load for VOD too; explicit opt-out is persisted.
  // Both server and browser hydrate with the same initial state.
  const [hqEnabled, setHqEnabled] = useState(true);
  useEffect(() => {
    let saved:string|null=null;
    try { saved=localStorage.getItem("zangflix:ai-upscale"); } catch {}
    setHqEnabled(automaticHqEnabled(saved));
  }, []);
  const [hqNotice, setHqNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!hqNotice) return;
    const timeout = window.setTimeout(() => setHqNotice(null), 3200);
    return () => window.clearTimeout(timeout);
  }, [hqNotice]);
  const [webglFailed, setWebglFailed] = useState(false);
  const [hqSourceSize, setHqSourceSize] = useState({ width: 0, height: 0 });
  const hqDevice = useMemo(() => {
    if (typeof navigator === "undefined") return {
      mobile: true, logicalCores: 2, memoryGb: 4, webgpu: false,
    };
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      window.matchMedia("(pointer: coarse)").matches;
    return {
      mobile,
      logicalCores: navigator.hardwareConcurrency || 2,
      memoryGb: (navigator as Navigator & {deviceMemory?: number}).deviceMemory || 4,
      webgpu: "gpu" in navigator,
    };
  }, []);
  // Android TV WebView hardware video surfaces can become gray/blank when
  // copied into a WebGL/WebGPU canvas or composited through a CSS filter.
  // Keep original decoded frames on the hardware surface for every TV VOD.
  const hqStrategy = tvPlayback ? "native" : chooseHqProcessing({ ...hqDevice, ...hqSourceSize });

  // Failure of an optional renderer must NEVER change the user's HQ setting,
  // permanently disable HQ or stop audio/video. Restore native compositing.
  const handleHqDowngrade = useCallback(() => {
    setWebglFailed(true);
    setHqNotice("HQ: esta fonte bloqueia o processamento por GPU ou excedeu o limite de desempenho. Ajuste visual leve aplicado.");
  }, []);

  // Opt-in compact inference on capable devices; live throughput is checked
  // before the enhanced layer can replace native playback.
  const neuralWanted = !tvPlayback && hqEnabled && hqStrategy === "neural";
  const neural = useNeuralVideoUpscaler(videoRef, neuralCanvasRef, neuralWanted, contentType);
  const enhancer = useVideoEnhancer(
    videoRef, canvasRef,
    !tvPlayback && hqEnabled && !webglFailed &&
      (hqStrategy === "webgl" || (hqStrategy === "neural" && neural.status === "unavailable")),
    handleHqDowngrade
  );
  const hqBackend = tvPlayback ? (hqEnabled ? "native" : "off") : selectHqBackend({
    requested: hqEnabled,
    neuralActive: neural.active,
    neuralUnavailable: hqStrategy !== "neural" || neural.status === "unavailable",
    webglActive: enhancer.active,
    webglSupported: hqStrategy !== "native" && enhancer.supported,
    webglFailed: webglFailed || hqStrategy === "native",
  });
  const enhancedActive = !tvPlayback && (hqBackend === "neural" || hqBackend === "webgl");
  // Native compositor fallback improves tones modestly. It cannot create
  // missing pixels when CORS or the browser blocks both GPU rendering paths.
  const nativeHqFallback = !tvPlayback && hqEnabled && !enhancedActive;
  useEffect(() => {
    if (!hqEnabled || !neuralWanted || neural.status !== "unavailable") return;
    setHqNotice((neural.reason || "A IA não está disponível nesta fonte") +
      " · usando HQ compatível");
    const noticeTimer = setTimeout(() => setHqNotice(null), 5000);
    return () => clearTimeout(noticeTimer);
  }, [hqEnabled, neuralWanted, neural.status, neural.reason]);

  const toggleHq = useCallback(() => {
    const next = !hqEnabled;
    setHqEnabled(next);
    if (next) {
      const video=videoRef.current;
      if(video?.videoWidth&&video.videoHeight)setHqSourceSize({width:video.videoWidth,height:video.videoHeight});
      setWebglFailed(false); // Retry on demand, never restart the video.
      setHqNotice(tvPlayback ? "HQ · resolução original, reprodução nativa da TV" : "HQ ligado · preparando melhoria de imagem…");
    } else {
      setHqNotice(null);
    }
    try { localStorage.setItem("zangflix:ai-upscale", String(next)); } catch {}
  }, [hqEnabled, hqStrategy, tvPlayback]);

  const lastRecordedQualityRef=useRef("");
  const updateVideoResolution = useCallback(() => {
    const video=videoRef.current;
    if(!video)return;
    const quality=qualityFromDimensions(video.videoWidth,video.videoHeight);
    // Measure the decoded source, not a title, source filename or the device's display.
    if(!quality||video.readyState<2)return;
    setHqSourceSize(previous=>previous.width===quality.width&&previous.height===quality.height
      ?previous:{width:quality.width,height:quality.height});
    setDetectedQuality(previous=>previous===quality.label?previous:quality.label);
    const active=orderedStreams[sourceIndex];
    // Store only after actual playback; user may switch servers or episodes.
    if(!active?.url||video.currentTime<0.3||video.paused)return;
    attemptHadVideoRef.current = true;
    if (tvPlayback && startupRef.current.url === active.url) {
      successfulTvSourcesRef.current.add(active.url);
      hasEverPlayedRef.current = true;
      const attempt = active.url + "|" + startupRef.current.startedAt;
      if (tvObservedAttemptRef.current !== attempt) {
        tvObservedAttemptRef.current = attempt;
        rememberTvVodObservation(active.url, quality.height, Date.now() - startupRef.current.startedAt);
      }
    }
    if(!contentId)return;
    const key=[contentType,contentId,season,episode,active.url,quality.width,quality.height].join("|");
    if(lastRecordedQualityRef.current===key)return;
    const kind:MediaKind=contentType==="movie"?"f":contentType==="anime"?"a":"s";
    if(writeVerifiedMediaQuality({type:kind,id:contentId,season,episode},
      active.url,quality.width,quality.height))lastRecordedQualityRef.current=key;
  },[orderedStreams,sourceIndex,contentId,contentType,season,episode,tvPlayback]);

  const lastTimeRef = useRef(initialTime);

  useEffect(() => {
    autoCleanPlayerCache();
    console.info(`[Zang Flix Player] build ${APP_VERSION.version} (${APP_VERSION.commit})`);
  }, []);

  const rawStream = orderedStreams[sourceIndex] ?? null;
  const isRelay = isRelaySource(rawStream?.url);

  // A short same-origin MP4 request can be reissued after an interrupted Range
  // fetch. Resume from lastTimeRef, once per provider/transport, before marking
  // a legitimate stream as broken and trying unrelated servers.
  const retryCurrentSource = useCallback((): boolean => {
    if (!rawStream) return false;
    const routed = getStreamUrlForStage(rawStream.url, attemptStage, rawStream.format);
    if (!routed.startsWith("/api/saimo-vod") && !isOwnedVodSource(rawStream)) return false;
    if(isOwnedVodSource(rawStream) && !attemptHadVideoRef.current && orderedStreams.some(s=>
      !isOwnedVodSource(s) && !rejectedDuringPlaybackRef.current.has(s.url) &&
      !getFailedUrls().has(s.url))) return false;
    // On TV a completely unstarted source should not repeat the identical
    // transport before a genuinely different dubbed alternative gets a chance.
    if (tvPlayback && !attemptHadVideoRef.current && orderedStreams.some(s=>
      s.url!==rawStream.url && !rejectedDuringPlaybackRef.current.has(s.url) && !getFailedUrls().has(s.url))) return false;
    const key = rawStream.url + "|" + attemptStage;
    if (retriedCurrentSourceRef.current.has(key)) return false;
    retriedCurrentSourceRef.current.add(key);
    resolvedRelaysRef.current.delete(rawStream.url);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setAutoSwitchMsg("Reconectando ao vídeo no ponto em que parou…");
    setRecoveryNonce(value => value + 1);
    return true;
  }, [rawStream, attemptStage, tvPlayback, orderedStreams]);

  useEffect(()=>{
    setWebglFailed(false);
    setHqSourceSize({width:0,height:0});
  },[rawStream?.url]);

  // Track every attempt from the moment the browser receives the source,
  // including autoplay before anyone presses Play.
  useEffect(() => {
    if (!rawStream) return;
    startupRef.current = {url:rawStream.url,stage:attemptStage,startedAt:Date.now()};
    attemptHadVideoRef.current = false;
    pendingPlayRef.current = null;
    lastProgressRef.current = null;
    setExhaustedSources(false);
  }, [rawStream?.url, attemptStage, recoveryNonce]);

  const recoverUnstartedSource = useCallback((): boolean => {
    if (!rawStream) return false;
    const first = getStreamUrlForStage(rawStream.url,0,rawStream.format);
    const alternate = getStreamUrlForStage(rawStream.url,1,rawStream.format);
    if (attemptStage === 0 && alternate !== first) {
      setAutoSwitchMsg("Tentando uma conexão alternativa…");
      setResolvedDirectUrl(null);
      setResolvedIsHls(null);
      setAttemptStage(1);
      return true;
    }
    if (retryCurrentSource()) return true;
    recordFailedSource(rawStream.url);
    setAutoSwitchMsg("Conectando ao próximo servidor dublado…");
    return chooseNextApprovedSource();
  }, [rawStream, attemptStage, chooseNextApprovedSource, retryCurrentSource]);

  // Pula estágio 0 (HLS probe) se este relay já falhou HLS na sessão
  useEffect(() => {
    if (rawStream?.url && isRelaySource(rawStream.url)) {
      const failedAt = stage0FailedRelays.get(rawStream.url);
      if (failedAt && Date.now() - failedAt < RELAY_FAILURE_TTL_MS) {
        setAttemptStage(1);
      } else {
        stage0FailedRelays.delete(rawStream.url);
      }
    }
  }, [rawStream?.url]);

  // Cada fonte tenta o caminho preferido (stage 0) e depois o outro (stage 1), mantendo currentTime
  const currentStream: StreamSource | null = useMemo(() => {
    if (!rawStream) return null;
    if (isRelay) {
      return {
        ...rawStream,
        format: resolvedIsHls === true ? "hls" : "auto",
        url: (() => {
          const url = getStreamUrlForStage(rawStream.url, attemptStage, rawStream.format, resolvedDirectUrl || undefined);
          return url.startsWith("/api/saimo-vod") && recoveryNonce
            ? url + (url.includes("?") ? "&" : "?") + "zf_recovery=" + recoveryNonce
            : markVodProxyUrl(url, rawStream.format);
        })(),
      };
    }
    let finalUrl = getStreamUrlForStage(rawStream.url, attemptStage, rawStream.format, resolvedDirectUrl || undefined);
    if (finalUrl.startsWith("/api/saimo-vod") && recoveryNonce) {
      finalUrl += (finalUrl.includes("?") ? "&" : "?") + "zf_recovery=" + recoveryNonce;
    }
    const fmt = resolvedIsHls ? "hls" : rawStream.format;
    return {
      ...rawStream,
      format: fmt || "auto",
      url: markVodProxyUrl(finalUrl, fmt || "auto"),
    };
  }, [rawStream, attemptStage, isRelay, resolvedDirectUrl, resolvedIsHls, recoveryNonce]);

  const handleEnded = useCallback(() => {
    onEnded?.();
    onNextEpisode?.();
  }, [onEnded, onNextEpisode]);

  // TDZ SAFE: Declarado antes de qualquer useEffect/handler que o cite
  const engine = usePlayerEngine(videoRef, currentStream, handleEnded, {
    dubbedOnly:!(contentType==="movie" && rawStream?.audio==="leg" && isOwnedVodSource(rawStream)),
    tvPlayback,
    expectedRuntimeMin,
    contentType,
    attemptStage,
    minContentSeconds: contentType === "anime" ? 25 : 45,
  });

  // Mantém currentTime atualizado para transferir caso haja chaveamento de rota ou fonte
  useEffect(() => {
    if (engine.currentTime > 0) {
      lastTimeRef.current = engine.currentTime;
    }
  }, [engine.currentTime]);

  // Restaura currentTime quando o vídeo ficar pronto ou começar a tocar
  useEffect(() => {
    if ((engine.state === "ready" || engine.state === "playing") && lastTimeRef.current > 0) {
      if (Math.abs(engine.currentTime - lastTimeRef.current) > 2) {
        engine.seek(lastTimeRef.current);
      }
    }
  }, [engine.state, currentStream]);

  // A6: Se a fonte for relay e estiver em estágio direto, resolve no backend para obter a URL final
  useEffect(() => {
    if (!rawStream?.url) return;
    if (!rawStream.url.includes("saimo-tv.pages.dev/api/stream")) return;

    const preferredIsProxy = getPreferredAttemptIsProxy(rawStream.url);
    const isDirect = (attemptStage === 0 && !preferredIsProxy) || (attemptStage === 1 && preferredIsProxy);
    if (!isDirect) return;

    const cached = resolvedRelaysRef.current.get(rawStream.url);
    if (cached && Date.now() - cached.resolvedAt < 40_000) {
      if (resolvedDirectUrl !== cached.finalUrl || resolvedIsHls !== cached.isHls) {
        setResolvedDirectUrl(cached.finalUrl);
        setResolvedIsHls(cached.isHls);
      }
      return;
    }
    if (cached) resolvedRelaysRef.current.delete(rawStream.url);

    let active = true;
    // A new signed redirect is essential after the previous CDN URL expires.
    fetch(`/api/relay-resolve?url=${encodeURIComponent(rawStream.url)}${cached ? "&refresh=1" : ""}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { ok: boolean; finalUrl?: string; isHls?: boolean }) => {
        if (!active) return;
        if (data.ok && data.finalUrl) {
          // Keep an already decoding TV stream instead of restarting it for a late redirect.
          if (tvPlayback && tvVideoReady(videoRef.current)) return;
          resolvedRelaysRef.current.set(rawStream.url, {
            finalUrl: data.finalUrl,
            isHls: !!data.isHls,
            resolvedAt: Date.now(),
          });
          setResolvedDirectUrl(data.finalUrl);
          setResolvedIsHls(!!data.isHls);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [rawStream?.url, attemptStage, resolvedDirectUrl, resolvedIsHls, tvPlayback]);

  // Detecta HLS de origem same-origin sem baixar vídeo; MP4 toca nativamente.
  useEffect(() => {
    if (!rawStream?.url.startsWith("/api/saimo-vod") || rawStream.format !== "auto") return;
    let active = true;
    const url = rawStream.url + (rawStream.url.includes("?") ? "&" : "?") + "probe=1";
    fetch(url, { cache: "no-store" })
      .then((res) => res.ok ? res.json() : null)
      .then((data: { format?: string } | null) => {
        if (active && data?.format === "hls" && !(tvPlayback && tvVideoReady(videoRef.current))) setResolvedIsHls(true);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [rawStream?.url, rawStream?.format, tvPlayback]);

  // Chaveamento inteligente:
  // 1. Relay: nativo MP4/Auto -> mesmo stream pelo proxy -> próxima fonte
  // 2. Catálogo: Estágio 0 (proxy/direto) -> Estágio 1 (inverso) -> próxima fonte
  useEffect(() => {
    if (engine.state === "error" && rawStream) {
      if (isRelaySource(rawStream.url)) {
        if (attemptStage === 0) {
          console.warn(`[OwnPlayer] Relay direto falhou para ${rawStream.url}. Tentando o proxy de mídia com Range...`);
          stage0FailedRelays.set(rawStream.url, Date.now());
          setAttemptStage(1);
          return;
        }

        // Refresh a failed same-origin partial stream once, before discarding
        // a server that played successfully for several minutes.
        if (retryCurrentSource()) return;
        console.warn("[OwnPlayer] Relay direto e proxy falharam. Tentando outra fonte.");
        recordFailedSource(rawStream.url);
        autoSwitchCountRef.current++;
        if (autoSwitchCountRef.current > orderedStreams.length * 3) {
          console.warn(`[OwnPlayer] Limite máximo de tentativas automáticas atingido (${autoSwitchCountRef.current}).`);
          setAutoSwitchMsg(null);
          return;
        }
        if (hasEverPlayedRef.current) {
          setAutoSwitchMsg("Trocando de servidor…");
        }
        const timer = setTimeout(() => {
          chooseNextApprovedSource();

        }, tvPlayback ? 120 : 800);
        return () => clearTimeout(timer);
      }

      // Fontes de catálogo (não relay)
      if (attemptStage === 0) {
        const currUrl = getStreamUrlForStage(rawStream.url, 0, rawStream.format);
        const nextUrl = getStreamUrlForStage(rawStream.url, 1, rawStream.format);
        if (currUrl === nextUrl) {
          if (retryCurrentSource()) return;
          console.warn("[OwnPlayer] Conexão alternativa indisponível. Tentando outra fonte.");
          recordFailedSource(rawStream.url);
          autoSwitchCountRef.current++;
          if (autoSwitchCountRef.current > orderedStreams.length * 3) {
            console.warn(`[OwnPlayer] Limite máximo de tentativas automáticas atingido (${autoSwitchCountRef.current}).`);
            setAutoSwitchMsg(null);
            return;
          }
          if (hasEverPlayedRef.current) {
            setAutoSwitchMsg("Trocando de servidor…");
          }
          const timer = setTimeout(() => {
            chooseNextApprovedSource();

          }, tvPlayback ? 120 : 800);
          return () => clearTimeout(timer);
        }

        console.warn(`[OwnPlayer] Falha no estágio inicial para ${rawStream.url}. Preparando estágio alternativo...`);
        setResolvedDirectUrl(null);
        setResolvedIsHls(null);
        setAttemptStage(1);
        return;
      }

      // If the alternate is a same-origin VOD stream, re-open its Range
      // connection once, then proceed to a different verified source.
      if (retryCurrentSource()) return;
      recordFailedSource(rawStream.url);

      // Teto de tentativas por sessão para evitar ciclo sem fim
      autoSwitchCountRef.current++;
      if (autoSwitchCountRef.current > orderedStreams.length * 3) {
        console.warn(`[OwnPlayer] Limite máximo de tentativas automáticas atingido (${autoSwitchCountRef.current}).`);
        setAutoSwitchMsg(null);
        return;
      }

      if (hasEverPlayedRef.current) {
        setAutoSwitchMsg("Trocando de servidor…");
      }
      const timer = setTimeout(() => {
        chooseNextApprovedSource();

      }, tvPlayback ? 120 : 800);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [engine.state, rawStream, attemptStage, orderedStreams.length, chooseNextApprovedSource, retryCurrentSource, tvPlayback]);

  // O selo de troca automática some assim que qualquer fonte entra em reprodução
  useEffect(() => {
    if (engine.state === "playing" && (!tvPlayback || tvVideoReady(videoRef.current))) {
      hasEverPlayedRef.current = true;
    }
    if ((engine.state === "ready" || engine.state === "playing") && autoSwitchMsg !== null) {
      setAutoSwitchMsg(null);
    }
  }, [engine.state, autoSwitchMsg, tvPlayback]);

  const handlePlay = useCallback(() => {
    pausedByUserRef.current = false;
    pendingPlayRef.current = { clickedAt: Date.now() };
    void engine.play();
  }, [engine]);

  const handlePause = useCallback(() => {
    pausedByUserRef.current = true;
    pendingPlayRef.current = null;
    engine.pause();
  }, [engine]);

  // When the first source never starts, automatically attempt its alternate
  // transport and then the best remaining dubbed server. This is independent
  // of user input; browser autoplay policy blocks are handled separately.
  // Watchdog de "play travado" e "congelamento mid-play" (A5)
  useEffect(() => {
    const id = setInterval(() => {
      if (rawStream && !exhaustedSources && engine.state !== "error") {
        const attempt = startupRef.current;
        const elapsed = Date.now() - attempt.startedAt;
        const playing = engine.state === "playing" && !videoRef.current?.paused &&
          (!tvPlayback || tvVideoReady(videoRef.current));
        const deadline = tvPlayback ? tvVodStartupDeadline(orderedStreams.length, (videoRef.current?.readyState ?? 0) >= 1) : 11_000;
        if (attempt.url === rawStream.url && attempt.stage === attemptStage &&
            shouldChangeServerOnStartup(elapsed, playing, engine.needsUserGesture, pausedByUserRef.current, deadline)) {
          // Avoid duplicate recovery from a running interval before React
          // applies the next source/stage.
          startupRef.current.startedAt = Date.now();
          autoSwitchCountRef.current++;
          if (autoSwitchCountRef.current <= Math.max(2, orderedStreams.length * 3)) {
            recoverUnstartedSource();
          } else {
            setExhaustedSources(true);
          }
          return;
        }
      }
      // Detect stalls using the media element, not React's last rendered time.
      // Browsers can transition from "playing" to "waiting"/"stalled" while
      // retaining buffered data that is no longer decodable.
      const media = videoRef.current;
      if (hasEverPlayedRef.current && media && !media.paused && !media.ended &&
          !media.seeking && !pausedByUserRef.current &&
          document.visibilityState !== "hidden") {
        const now = Date.now();
        const position = media.currentTime;
        if (!lastProgressRef.current || Math.abs(position - lastProgressRef.current.time) > 0.25) {
          lastProgressRef.current = { time: position, at: now };
        } else if (now - lastProgressRef.current.at > 18000) {
          const remaining = Number.isFinite(media.duration) ? media.duration - position : Infinity;
          // Never fail over when playback has naturally reached the end.
          if (remaining > 3 && media.playbackRate > 0) {
            console.warn("[OwnPlayer] Playback stopped progressing; attempting next source.");
            lastTimeRef.current = Math.max(lastTimeRef.current, position);
            lastProgressRef.current = { time: position, at: now };
            if (rawStream) {
              autoSwitchCountRef.current++;
              if (autoSwitchCountRef.current <= Math.max(2, orderedStreams.length * 2)) {
                setAutoSwitchMsg("Recuperando reprodução…");
                // Retry the same provider through its alternate transport first.
                // Only blacklist the provider after both transports have failed.
                const first = getStreamUrlForStage(rawStream.url, 0, rawStream.format);
                const alternate = getStreamUrlForStage(rawStream.url, 1, rawStream.format);
                if (attemptStage === 0 && alternate !== first) {
                  setResolvedDirectUrl(null);
                  setResolvedIsHls(null);
                  setAttemptStage(1);
                } else {
                  if (retryCurrentSource()) return;
                  recordFailedSource(rawStream.url);
                  if (!chooseNextApprovedSource()) {
                    // No usable source remains; do not toggle stage forever.
                    setExhaustedSources(true);
                  }
                }
              } else {
                setExhaustedSources(true);
              }
            }
            return;
          }
        }
      } else {
        lastProgressRef.current = null;
      }

      // Watchdog de "play travado": se o usuário clicou em play mas o vídeo nunca iniciou (fonte travada sem dados)
      const pending = pendingPlayRef.current;
      if (!pending) return;
      if (engine.needsUserGesture || pausedByUserRef.current) { pendingPlayRef.current = null; return; }

      // Caso 1: o play funcionou — vídeo tocando ou avançando o tempo → limpa o registro
      if (engine.state === "playing" && (videoRef.current?.currentTime ?? 0) > 0.5) {
        pendingPlayRef.current = null;
        return;
      }

      // An explicit Play click can be pending while the previous state is
      // still "paused". The pending intent must not be discarded here.
      // Caso 2: timeout sem progresso -> próxima fonte.
      if (Date.now() - pending.clickedAt > 6000 && engine.state !== "playing") {
        pendingPlayRef.current = null;
        if (rawStream) {
          recordFailedSource(rawStream.url);
          autoSwitchCountRef.current++;
          if (autoSwitchCountRef.current <= orderedStreams.length * 2) {
            setAutoSwitchMsg("Trocando de servidor…");
            chooseNextApprovedSource();
setTimeout(() => setAutoSwitchMsg(null), 1200);
          }
        }
      }
    }, 1000);
    return () => clearInterval(id);
  }, [engine.state, engine.needsUserGesture, rawStream, orderedStreams.length, attemptStage, chooseNextApprovedSource, exhaustedSources, recoverUnstartedSource, retryCurrentSource, tvPlayback]);

  const handleVideoClick = () => {
    if (engine.muted) {
      engine.setMuted(false);
    }
    if (engine.state === "playing") {
      handlePause();
    } else {
      handlePlay();
    }
    showControls();
  };

  // Seek para posição inicial
  useEffect(() => {
    if (!hasSeekedToInitial && engine.duration > 0 && initialTime > 0) {
      engine.seek(initialTime);
      setHasSeekedToInitial(true);
    }
  }, [engine.duration, hasSeekedToInitial, initialTime]);

  // localStorage serialization is synchronous, particularly expensive with
  // a long episode history on TV. Keep the latest position in memory and
  // commit periodically, immediately on pause/seek/background, and on exit.
  const progressCallbackRef=useRef(onTimeUpdate);
  progressCallbackRef.current=onTimeUpdate;
  const progressSnapshotRef=useRef({time:0,duration:0,savedAt:0});
  useEffect(()=>{
    const {currentTime,duration}=engine;
    if(!Number.isFinite(currentTime)||currentTime<=2)return;
    const snapshot=progressSnapshotRef.current;
    snapshot.time=currentTime;snapshot.duration=Number.isFinite(duration)?duration:0;
    const now=Date.now();
    if(now-snapshot.savedAt>=5000){
      snapshot.savedAt=now;progressCallbackRef.current?.(snapshot.time,snapshot.duration);
    }
  },[engine.currentTime,engine.duration]);
  useEffect(()=>{
    const video=videoRef.current;
    const persist=()=>{
      const snapshot=progressSnapshotRef.current;
      if(video&&Number.isFinite(video.currentTime)&&video.currentTime>2){
        snapshot.time=video.currentTime;
        if(Number.isFinite(video.duration)&&video.duration>0)snapshot.duration=video.duration;
      }
      if(snapshot.time>2){snapshot.savedAt=Date.now();progressCallbackRef.current?.(snapshot.time,snapshot.duration);}
    };
    const onVisibility=()=>{if(document.visibilityState==="hidden")persist();};
    video?.addEventListener("pause",persist);
    video?.addEventListener("seeked",persist);
    window.addEventListener("pagehide",persist);
    document.addEventListener("visibilitychange",onVisibility);
    return()=>{
      persist();video?.removeEventListener("pause",persist);video?.removeEventListener("seeked",persist);
      window.removeEventListener("pagehide",persist);
      document.removeEventListener("visibilitychange",onVisibility);
    };
  },[]);

  // Android media notification: override the browser/provider fallback artwork.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: title || "ZANG FLIX",
      artist: subtitle || "Reproduzindo no ZANG FLIX",
      album: "ZANG FLIX",
      artwork: [
        { src: new URL("/brand/zang-icon.svg", window.location.origin).href, sizes: "any", type: "image/svg+xml" },
        
      ],
    });
    return () => {
      // Avoid clearing metadata belonging to the next route's player.
      if (session.metadata?.title === (title || "ZANG FLIX")) session.metadata = null;
    };
  }, [title, subtitle]);

  const menuInteractionRef=useRef(false);
  // Fullscreen controls fade promptly after entry/play, even without a pointer move.
  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (engine.state === "playing" && !menuInteractionRef.current) {
      hideTimer.current = setTimeout(() => setControlsVisible(false), isFullscreen ? 1200 : 2200);
    }
  }, [engine.state,isFullscreen]);
  const handleMenuInteraction = useCallback((open:boolean)=>{
    menuInteractionRef.current=open;
    showControls();
  },[showControls]);
  useEffect(() => {
    showControls();
    return()=>{if(hideTimer.current)clearTimeout(hideTimer.current);};
  }, [showControls]);
  const handleBack = () => {
    if(hideTimer.current)clearTimeout(hideTimer.current);
    const video=videoRef.current;
    if(video){
      if(video.currentTime>2)onTimeUpdate?.(video.currentTime,Number.isFinite(video.duration)?video.duration:0);
      video.pause();
    }
    // Route changes must not wait for fullscreen/orientation promises or providers.
    onBack?.();
  };

  useEffect(()=>{
    document.addEventListener("zf-reveal-player-controls",showControls);
    return()=>document.removeEventListener("zf-reveal-player-controls",showControls);
  },[showControls]);

  // Atalhos de teclado
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if(e.defaultPrevented)return;
      if(document.documentElement.dataset["zfPlatform"]==="tv"&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key)){showControls();return;}
      if (!containerRef.current?.contains(document.activeElement) && document.activeElement?.tagName !== "BODY") return;
      if (e.key === " " || e.key === "k") { e.preventDefault(); engine.state === "playing" ? handlePause() : handlePlay(); }
      if (e.key === "ArrowRight") { e.preventDefault(); engine.seek(engine.currentTime + 10); }
      if (e.key === "ArrowLeft") { e.preventDefault(); engine.seek(engine.currentTime - 10); }
      if (e.key === "m") engine.setMuted(!engine.muted);
      if (e.key === "f") toggleFullscreen();
      showControls();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [engine, handlePlay, handlePause, toggleFullscreen]);

  const measureAndImproveQuality = useCallback(() => {
    updateVideoResolution();
    const video = videoRef.current;
    const source = orderedStreams[sourceIndex];
    if (!video || !source || video.videoHeight <= 0) return;
    const height = video.videoHeight;
    measuredHeightsRef.current.set(source.url, height);
    // TV never restarts a valid picture to chase a speculative quality label.
    if (tvPlayback) return;
    if (!metadataFirstSeenRef.current.has(source.url)) {
      metadataFirstSeenRef.current.set(source.url, Date.now());
    }
    // HLS starts at a lower adaptive bitrate on purpose. Allow its ABR engine
    // to ramp up before deciding the actual delivered image is low quality.
    const adaptive = isHlsStream(source.url, source.format);
    const firstSeen = metadataFirstSeenRef.current.get(source.url) || Date.now();
    if (adaptive && Date.now() - firstSeen < 9000) return;

    // A working film/episode must never be interrupted by speculative
    // resolution upgrades. Source selection still happens before first play.
    if(manualSelectionRef.current || hasEverPlayedRef.current || isOwnedVodSource(source))return;
    const betterMeasured=betterMeasuredVodSourceIndex(orderedStreams,sourceIndex,measuredHeightsRef.current,getFailedUrls());
    if(betterMeasured>=0){
      qualitySwitchesRef.current+=1;
      rejectedDuringPlaybackRef.current.add(source.url);
      rejectedDuringPlaybackRef.current.delete(orderedStreams[betterMeasured]!.url);
      setSourceIndex(betterMeasured);setAttemptStage(0);
      setResolvedDirectUrl(null);setResolvedIsHls(null);setDetectedQuality(null);
      setAutoSwitchMsg("Restaurando a melhor imagem dublada verificada…");
      return;
    }
    if (height >= 2160 || qualitySwitchesRef.current >= 3) return;
    if (rejectedDuringPlaybackRef.current.has(source.url)) return;

    const next = nextVodSourceIndex(orderedStreams, sourceIndex,
      new Set([...rejectedDuringPlaybackRef.current,...getFailedUrls()]), {
      preferredAudio, allowOwnedSubtitles:contentType==="movie", ...tvVodRanking(tvPlayback), observedHeights: measuredHeightsRef.current,
      failedUrls: getFailedUrls(),
    });
    if (next < 0) return;
    const candidate = orderedStreams[next];
    if (!candidate) return;
    const claimedHeight = measuredHeightsRef.current.get(candidate.url) || advertisedVodResolution(candidate);
    if (height >= 700 && claimedHeight === null) return;
    if (source.audio === "dub" && candidate.audio !== "dub") return;
    // Try a declared HD alternative, or an unverified one if the actual
    // current video is clearly soft. Never switch to known lower resolution.
    if (claimedHeight !== null && claimedHeight <= height) return;
    qualitySwitchesRef.current += 1;
    rejectedDuringPlaybackRef.current.add(source.url);
    setAutoSwitchMsg("Buscando imagem de melhor qualidade…");
    setSourceIndex(next);
    setAttemptStage(0);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setDetectedQuality(null);
  }, [orderedStreams, sourceIndex, preferredAudio, updateVideoResolution, tvPlayback]);

  useEffect(() => {
    if (engine.state !== "playing") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") measureAndImproveQuality();
    }, 5500);
    return () => window.clearInterval(timer);
  }, [engine.state, measureAndImproveQuality]);

  // Also reconsider the choice if a verified HD alternative arrives after a
  // low-resolution stream was already accepted from the initial catalogue.
  useEffect(() => {
    const active = orderedStreams[sourceIndex];
    if (!active || isOwnedVodSource(active) || hasEverPlayedRef.current || manualSelectionRef.current || qualitySwitchesRef.current >= 3 ||
      tvPlayback) return;
    const actualHeight = measuredHeightsRef.current.get(active.url);
    if (!actualHeight || actualHeight >= 2160) return;
    const next = nextVodSourceIndex(orderedStreams, sourceIndex,
      new Set([...rejectedDuringPlaybackRef.current,...getFailedUrls()]), {
      preferredAudio, allowOwnedSubtitles:contentType==="movie", ...tvVodRanking(tvPlayback), observedHeights: measuredHeightsRef.current,
      failedUrls: getFailedUrls(),
    });
    const candidate = next < 0 ? null : orderedStreams[next];
    if (actualHeight >= 700 && candidate && advertisedVodResolution(candidate) === null) return;
    if (!candidate || (advertisedVodResolution(candidate) || 720) <= actualHeight) return;
    if (active.audio === "dub" && candidate.audio !== "dub") return;
    qualitySwitchesRef.current += 1;
    rejectedDuringPlaybackRef.current.add(active.url);
    setSourceIndex(next);
    setAttemptStage(0);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setDetectedQuality(null);
    setAutoSwitchMsg("Buscando imagem de melhor qualidade…");
  }, [orderedStreams, sourceIndex, preferredAudio, tvPlayback]);

  const sources = orderedStreams.map((s, i) => {
    let cleanName = (s.name || `Servidor ${i + 1}`).replace(/\s*\((?:dub|leg)[a-z]*\)$/i, "").trim();
    if (!cleanName) cleanName = `Servidor ${i + 1}`;
    const fmt = s.format || (s.url.includes(".mp4") ? "mp4" : s.url.includes(".m3u8") ? "hls" : undefined);
    return {
      name: cleanName,
      audio: s.audio,
      ...(s.quality ? {quality:s.quality} : {}),
      format: fmt || "auto",
    };
  });

  const handleSourceChange = (i: number) => {
    const prevTime = videoRef.current?.currentTime ?? 0;
    pendingPlayRef.current = null;
    lastProgressRef.current = null;
    autoSwitchCountRef.current = 0;
    manualSelectionRef.current = true;
    pausedByUserRef.current = false;
    rejectedDuringPlaybackRef.current.clear();
    qualitySwitchesRef.current = 0;
    setSourceIndex(i);
    setExhaustedSources(false);
    setAttemptStage(0);
    setResolvedDirectUrl(null);
    setResolvedIsHls(null);
    setDetectedQuality(null);
    if (sources[i]?.audio === "dub" || sources[i]?.audio === "leg") {
      setPreferredAudio(sources[i].audio as "dub" | "leg");
    }
    setAutoSwitchMsg(null);
    setTimeout(() => {
      if (videoRef.current && prevTime > 0) {
        videoRef.current.currentTime = prevTime;
      }
    }, 300);
  };

  const handleOverlayClick = () => {
    if (engine.state !== "playing") {
      handleVideoClick();
      return;
    }
    if (!controlsVisible) {
      showControls();
      return;
    }
    handleVideoClick();
  };

  return (
    <div
      ref={containerRef}
      className={"ydo-player-container"+(theaterFullscreen?" is-theater":"")+(rotateLandscapeFallback?" is-landscape-fallback":"")}
      data-controls-visible={controlsVisible}
      data-tv-native-video={tvPlayback ? "true" : undefined}
      onMouseMove={showControls}
      onTouchStart={showControls}
      style={{ cursor: controlsVisible ? "default" : "none" }}
    >
      <div className="zf-fullscreen-surface">
      <div className="zf-player-watermark" aria-hidden="true">
        <img src="/brand/zang-word.webp?v=3" alt="" width={256} height={82} />
      </div>
            {contentType === "anime" && openingEndSeconds && Number.isFinite(openingEndSeconds) &&
        engine.currentTime >= Math.max(0, openingStartSeconds - 2) && engine.currentTime < openingEndSeconds - 3 && (
        <button type="button" className="zf-player-episode-action zf-skip-opening"
          onClick={() => { engine.seek(openingEndSeconds); showControls(); }}>
          <SkipForward size={17} /> Pular abertura
        </button>
      )}
      {onNextEpisode && engine.duration > 0 &&
        engine.currentTime >= (creditsStartSeconds !== undefined && Number.isFinite(creditsStartSeconds)
          ? creditsStartSeconds + 1 : Math.max(0, engine.duration - 180)) &&
        engine.duration - engine.currentTime > 0 && (
        <button type="button" className="zf-player-episode-action zf-next-episode"
          style={{ zIndex: 999, pointerEvents: "auto" }}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.preventDefault(); event.stopPropagation(); onNextEpisode(); }}>
          <SkipForward size={17} /> {nextEpisodeLabel || "Próximo episódio"}
        </button>
      )}
      <video
        ref={videoRef}
        className="ydo-player-video"
        poster={poster}
        playsInline
        // Native compatibility attributes for mobile and AirPlay
        webkit-playsinline="true"
        x-webkit-airplay="allow"
        disableRemotePlayback={false}
        preload={tvPlayback ? "auto" : "metadata"}
        aria-label={title ?? "Vídeo"}
        onClick={handleOverlayClick}
        onLoadedMetadata={measureAndImproveQuality}
        onCanPlay={measureAndImproveQuality}
        onResize={measureAndImproveQuality}
        onPlaying={updateVideoResolution}
        onTimeUpdate={updateVideoResolution}
        style={{
          opacity: enhancedActive ? 0 : 1,
          // Hardware-accelerated color tuning: zero extra frame copies.
          // The light WebGL pass supplies edge sharpening on capable PCs.
          filter: nativeHqFallback ? "contrast(1.025) saturate(1.025)" : "none",
          transition: tvPlayback ? "none" : "opacity 0.25s ease-in-out, filter 0.2s ease-in-out",
        }}
      />

      {/* Neural canvas is shown only after the first successfully inferred WebGPU frame. */}
      {!tvPlayback && <canvas
        ref={neuralCanvasRef}
        className={`ydo-hq-canvas ydo-ai-canvas ${neural.active ? "active" : ""}`}
        aria-hidden="true"
      />}

      {/* WebGL2 HQ is a non-neural fallback on unsupported devices or sources. */}
      {!tvPlayback && <canvas
        ref={canvasRef}
        className={`ydo-hq-canvas ${enhancer.active ? "active" : ""}`}
        aria-hidden="true"
      />}

      {/* Clique na tela inteira do vídeo para Play/Pause ou revelar controles no mobile */}
      <div
        className="ydo-player-click-capture"
        onClick={handleOverlayClick}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 5,
        }}
      />

      {/* Botão Central de Play Grande quando Pausado ou Pronto */}
      {(engine.state === "paused" || engine.state === "ready") && (
        <button
          onClick={handleVideoClick}
          aria-label="Reproduzir"
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            zIndex: 15,
            width: "80px",
            height: "80px",
            borderRadius: "50%",
            backgroundColor: "rgba(229, 9, 20, 0.9)",
            color: "#ffffff",
            border: "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            boxShadow: "0 0 35px rgba(229, 9, 20, 0.6)",
            transition: "transform 0.2s, background-color 0.2s",
          }}
          onMouseEnter={(e) => (e.currentTarget.style.transform = "translate(-50%, -50%) scale(1.1)")}
          onMouseLeave={(e) => (e.currentTarget.style.transform = "translate(-50%, -50%) scale(1)")}
        >
          <Play size={36} fill="currentColor" style={{ marginLeft: "4px" }} />
        </button>
      )}

      {/* Aviso de Troca Automática de Fonte */}
      {autoSwitchMsg && (
        <div
          style={{
            position: "absolute",
            top: "80px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 30,
            backgroundColor: "rgba(12, 12, 12, 0.9)",
            border: "1px solid rgba(229, 9, 20, 0.5)",
            color: "#ffffff",
            padding: "8px 18px",
            borderRadius: "999px",
            fontSize: "0.85rem",
            fontWeight: "600",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.6)",
          }}
        >
          <RefreshCw size={14} className="animate-spin" style={{ color: "#ff525b" }} />
          <span>{autoSwitchMsg}</span>
        </div>
      )}

      {/* Aviso de HQ Desativado por Desempenho */}
      {hqNotice && (
        <div
          style={{
            position: "absolute",
            top: "80px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 30,
            backgroundColor: "rgba(12, 12, 12, 0.92)",
            border: "1px solid rgba(229, 9, 20, 0.5)",
            color: "#ffffff",
            padding: "8px 18px",
            borderRadius: "999px",
            fontSize: "0.85rem",
            fontWeight: "600",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.6)",
          }}
        >
          <ScanLine size={14} style={{ color: "#ff525b" }} />
          <span>{hqNotice}</span>
        </div>
      )}

      {/* Alerta de Áudio Mutado pelo Navegador */}
      {engine.muted && engine.state === "playing" && (
        <button
          onClick={() => engine.setMuted(false)}
          style={{
            position: "absolute",
            bottom: "90px",
            left: "24px",
            zIndex: 25,
            backgroundColor: "rgba(229, 9, 20, 0.95)",
            color: "#ffffff",
            border: "none",
            padding: "8px 16px",
            borderRadius: "999px",
            fontSize: "0.825rem",
            fontWeight: "800",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
          }}
        >
          <Volume2 size={16} />
          <span>Clique para ativar áudio</span>
        </button>
      )}

      {/* Barra superior do player ZANG FLIX */}
      <div className={`ydo-player-topbar${controlsVisible ? " visible" : ""}`}>
        {onBack && (
          <button
            onClick={handleBack}
            className="ydo-player-back-btn"
            aria-label="Voltar"
          >
            <ArrowLeft size={22} />
          </button>
        )}
        <div className="ydo-player-top-info">
          {title && <span className="ydo-player-top-title">{title}</span>}
          {subtitle && <span className="ydo-player-top-sub">{subtitle}</span>}
        </div>
      </div>

      {/* Never play a source positively identified as cinema capture or betting-ad media. */}
      {orderedStreams.length === 0 && (
        <div className="ydo-player-overlay ydo-player-error-overlay">
          <AlertCircle size={38} aria-hidden style={{color:"#ff525b"}} />
          <h3>Dublagem indisponível no momento</h3>
          <p>Não encontramos uma fonte dublada adequada para este título. Tente novamente mais tarde.</p>
          {onBack && <button className="ydo-btn-secondary" onClick={handleBack}>Voltar</button>}
        </div>
      )}
      {/* Loading */}
      {engine.state === "loading" && (
        <div className="ydo-player-overlay" aria-live="polite">
          <div className="ydo-player-spinner" />
          <span>Preparando reprodução…</span>
        </div>
      )}

      {/* Falhas durante o failover não mostram um Play inerte. */}
      {engine.state === "error" && !exhaustedSources && rawStream && (
        <div className="ydo-player-overlay" role="status" aria-live="polite">
          <div className="ydo-player-spinner" />
          <span>Buscando outro servidor para iniciar o vídeo…</span>
        </div>
      )}

      {/* Erro somente quando não restam servidores utilizáveis. */}
      {exhaustedSources && (
        <div className="ydo-player-overlay ydo-player-error-overlay">
          <AlertCircle size={44} aria-hidden style={{ color: "#ff525b" }} />
          <h3 style={{ fontSize: "1.2rem", fontWeight: "800", margin: "12px 0 6px", color: "#fff" }}>
            Nenhum servidor conseguiu reproduzir este título agora
          </h3>
          <p style={{ color: "rgba(255, 255, 255, 0.7)", maxWidth: "460px", margin: "0 auto 18px", fontSize: "0.95rem" }}>
            Tentamos todas as fontes disponíveis no momento. Tente novamente em instantes.
          </p>
          <div className="ydo-player-error-actions">
            <button
              className="ydo-btn-primary"
              onClick={() => {
                clearAllPlayerCaches();
                stage0FailedRelays.clear();
                pendingPlayRef.current = null;
                lastProgressRef.current = null;
                autoSwitchCountRef.current = 0;
                manualSelectionRef.current = false;
                pausedByUserRef.current = false;
                rejectedDuringPlaybackRef.current.clear();
                measuredHeightsRef.current.clear();
                successfulTvSourcesRef.current.clear();
                retriedCurrentSourceRef.current.clear();
                hasEverPlayedRef.current = false;
                setRecoveryNonce(value=>value+1);
                qualitySwitchesRef.current = 0;
                setExhaustedSources(false);
                setSourceIndex(pickBestSourceIndex(orderedStreams, "dub", contentType==="movie"));
                setAttemptStage(0);
                setResolvedDirectUrl(null);
                setResolvedIsHls(null);
                setAutoSwitchMsg(null);
              }}
            >
              <RefreshCw size={16} /> Limpar Cache e Tentar Novamente
            </button>
            {onBack && (
              <button
                className="ydo-btn-secondary"
                onClick={handleBack}
              >
                Voltar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Controles */}
      <div className={`ydo-controls-wrapper${controlsVisible ? " visible" : ""}`}>
        {title && <div className="ydo-player-title">{title}</div>}
        <PlayerControls
          onMenuInteraction={handleMenuInteraction}
          state={engine.state}
          currentTime={engine.currentTime}
          duration={engine.duration}
          buffered={engine.buffered}
          volume={engine.volume}
          muted={engine.muted}
          playbackRate={engine.playbackRate}
          isFullscreen={isFullscreen}
          rotatedLandscape={rotateLandscapeFallback}
          sources={sources}
          currentSourceIndex={sourceIndex}
          detectedQuality={detectedQuality ?? undefined}
          onPlay={handlePlay}
          onPause={handlePause}
          onSeek={engine.seek}
          onVolume={engine.setVolume}
          onMute={() => engine.setMuted(!engine.muted)}
          onFullscreen={toggleFullscreen}
          onPiP={() => void engine.requestPiP()}
          onRate={engine.setPlaybackRate}
          onSourceChange={handleSourceChange}
          onCast={engine.castToTv}
          hqSupported={!tvPlayback}
          hqActive={hqEnabled}
          hqMode={hqBackend === "waiting" ? "loading" : hqBackend === "neural" ? "ai" : hqBackend === "webgl" ? "shader" : "native"}
          onToggleHq={toggleHq}
        />
      </div>
      </div>
    </div>
  );
}

