"use client";
import { vodPlaybackFrozen } from "@/lib/vod-navigation-health";
import "@/lib/browser-media";
import { useEffect, useRef, useState, useCallback } from "react";
import type { StreamSource } from "@/lib/types";
import { recordFailedSource } from "@/lib/player-storage";
import { playbackFailureKind } from "@/lib/playback-start";
import { portugueseAudioTrack } from "@/lib/dubbed-audio";
import { looksLikeTruncatedFeature } from "@/lib/vod-playback-health";
import { createTvFrameWatchdog, decodedTvFrames } from "@/lib/tv-vod-playback";

export type PlayerState = "idle" | "loading" | "ready" | "playing" | "paused" | "error";

export const isRelaySource = (url?: string | null): boolean => {
  if (!url) return false;
  try {
    const parsed = new URL(url, "https://zangflix.local.invalid");
    return parsed.pathname === "/api/stream" &&
      (parsed.hostname === "saimo-tv.pages.dev" || parsed.hostname === "zangflix.local.invalid");
  } catch {
    return false;
  }
};

export interface UsePlayerEngineOptions {
  dubbedOnly?:boolean;
  /** Native TV surfaces require video-frame health in addition to audio/time progress. */
  tvPlayback?: boolean;
  expectedRuntimeMin?: number | undefined;
  contentType?: "movie" | "series" | "anime";
  /** Reject short advertisement-only files, not regular short-form content. */
  minContentSeconds?: number;
  attemptStage?: 0 | 1;
  onFatalError?: (reason: string) => void;
}

interface PlayerEngine {
  state: PlayerState;
  error: string | null;
  needsUserGesture: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  play: () => Promise<void>;
  pause: () => void;
  seek: (time: number) => void;
  setVolume: (vol: number) => void;
  setMuted: (m: boolean) => void;
  setPlaybackRate: (r: number) => void;
  requestPiP: () => void;
  castToTv: () => void;
}

// The production VOD player uses locally bundled engines, like LivePlayer.
// CDN script blockers and transient third-party outages must not prevent
// movies, series or anime episodes from starting.
let hlsPromise: Promise<NonNullable<Window["Hls"]>> | null = null;
let mpegtsPromise: Promise<NonNullable<Window["mpegts"]>> | null = null;

async function ensureHls() {
  if (window.Hls) return window.Hls;
  if (!hlsPromise) {
    hlsPromise = import("hls.js").then(module => {
      const engine = module.default as unknown as NonNullable<Window["Hls"]>;
      window.Hls = engine;
      return engine;
    }).catch(error => { hlsPromise = null; throw error; });
  }
  return hlsPromise;
}
async function ensureMpegts() {
  if (window.mpegts) return window.mpegts;
  if (!mpegtsPromise) {
    mpegtsPromise = import("mpegts.js").then(module => {
      const engine = (module.default ?? module) as unknown as NonNullable<Window["mpegts"]>;
      window.mpegts = engine;
      return engine;
    }).catch(error => { mpegtsPromise = null; throw error; });
  }
  return mpegtsPromise;
}

export function usePlayerEngine(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  stream: StreamSource | null,
  onEnded?: () => void,
  options?: UsePlayerEngineOptions
): PlayerEngine {
  const [state, setState] = useState<PlayerState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [needsUserGesture, setNeedsUserGesture] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1);

  const destroyRef = useRef<(() => void) | null>(null);
  const endedRef=useRef(onEnded);endedRef.current=onEnded;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) { setState("idle"); return; }

    setState("loading");
    setError(null);
    setNeedsUserGesture(false);

    let cancelled = false;
    let garbageTimer: ReturnType<typeof setTimeout> | null = null;
    let frozenCheckInterval: ReturnType<typeof setInterval> | null = null;
    let stalledTimer: ReturnType<typeof setTimeout> | null = null;
    let stalledAt = 0;
     let lastFrameTime=video.currentTime,lastAdvancedAt=Date.now(),freezeReported=false;
    let hasStartedPlaying = false;
    const checkTvFrames = createTvFrameWatchdog();
    let rejectedAudio=false;
    const rejectForeignAudio=()=>{
      if(cancelled||rejectedAudio)return;
      rejectedAudio=true;
      video.pause();
      setState("error");
      setError("Esta fonte não tem áudio em português. Buscando outro servidor dublado…");
      recordFailedSource(stream.url);
    };
    const selectNativeAudio=()=>{
      if(!options?.dubbedOnly)return;
      const tracks=(video as HTMLVideoElement&{audioTracks?:ArrayLike<{language?:string;label?:string;enabled:boolean}>}).audioTracks;
      if(!tracks?.length)return;
      const list=Array.from(tracks),choice=portugueseAudioTrack(list);
      if(choice.index>=0)list.forEach((track,index)=>{track.enabled=index===choice.index;});
      else if(choice.foreign)rejectForeignAudio();
    };

    const isRelay = isRelaySource(stream.url);

    // A origem Saimo pode redirecionar para MP4 com URL sem extensão.
    // Não force HLS pelo nome do endpoint: utilize formato explícito/detectado.
    const isHls =
      stream.format === "hls" ||
      stream.url.includes(".m3u8") ||
      stream.url.includes("/api/hls-proxy") ||
      stream.url.includes("embedplayer2.xyz") ||
      stream.url.includes("dadinhodetapioca.fun") ||
      (stream.url.split("?")[0]||"").toLowerCase().endsWith(".txt");

    // Timeout de metadata: 6s para relay HLS probe, 8s para as demais fontes
    const timeoutDuration = isRelay && isHls ? 9000 : 14000;

    let metadataLoaded = false;
    const metadataTimeout = setTimeout(() => {
      if (!metadataLoaded && !cancelled) {
        console.warn(`[PlayerEngine] ${timeoutDuration / 1000}s timeout atingido sem loadedmetadata para: ${stream.url}`);
        setState("error");
        setError(`Tempo limite excedido ao preparar reprodução (${timeoutDuration / 1000}s)`);
      }
    }, timeoutDuration);

    const triggerGarbageDetected = (reason: string) => {
      if (cancelled) return;
      console.warn(`[PlayerEngine] Vídeo lixo/anúncio detectado (${reason}): ${stream.url}`);
      recordFailedSource(stream.url);
      destroyRef.current?.();
      destroyRef.current = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
      setState("error");
      setError(`Vídeo inválido ou anúncio detectado: ${reason}`);
      options?.onFatalError?.(reason);
    };

    const validateStreamHealth = () => {
      if (cancelled || !video) return false;

      // Resolução baixa não prova que o vídeo é um anúncio:
      // streams legítimos de anime podem ter apenas 240p/320x180.
      // Só a duração incompatível com duração real conhecida é sinal forte.

      // A runtime estimate is not proof of corrupt content. OVAs, shorts,
      // specials and split episodes can legitimately be far shorter than TMDB.
      // Only an extremely short clip on a feature-length title is suspicious.
      const expectedMin = options?.expectedRuntimeMin;
      const d = video.duration;
      if (options?.minContentSeconds && Number.isFinite(d) && d > 0 &&
          d < options.minContentSeconds) {
        triggerGarbageDetected(`Possível anúncio isolado (${Math.round(d)}s)`);
        return true;
      }
      if (expectedMin && expectedMin >= 40 && Number.isFinite(d) && d > 0 && d < 65) {
        triggerGarbageDetected(`Clip incompatível com filme completo (${Math.round(d)}s)`);
        return true;
      }
      if (looksLikeTruncatedFeature(options?.contentType ?? "series", d, expectedMin)) {
        triggerGarbageDetected(`Prévia curta em vez do filme completo (${Math.round(d)}s)`);
        return true;
      }

      return false;
    };

    const onLoadedMetadata = () => {
      selectNativeAudio();
      metadataLoaded = true;
      clearTimeout(metadataTimeout);
      validateStreamHealth();
    };
    const clearStallTimer = () => {
      if (stalledTimer) clearTimeout(stalledTimer);
      stalledTimer = null;
    };
    const onWaitingOrStalled = () => {
      if (cancelled || !hasStartedPlaying || document.visibilityState === "hidden" || stalledTimer) return;
      stalledAt = video.currentTime;
      // Some Android WebViews emit 'waiting' without a media error or pause.
      // A second stalled connection must trigger automatic source failover.
      stalledTimer = setTimeout(() => {
        stalledTimer = null;
        if (cancelled || document.visibilityState === "hidden" ||
            video.paused || video.ended || video.seeking) return;
        if (video.currentTime <= stalledAt + 0.25) {
          setState("error");
          setError("A reprodução parou de carregar. Recuperando conexão…");
        }
      }, 15_000);
    };
    const onTimeUpdate = () => {
      if (stalledTimer && video.currentTime > stalledAt + 0.25) clearStallTimer();
      setCurrentTime(video.currentTime);
      if (video.buffered.length > 0) {
        setBuffered(video.buffered.end(video.buffered.length - 1));
      }
    };
    const onDurationChange = () => {
      setDuration(video.duration || 0);
      validateStreamHealth();
    };
    const onPlaying = () => {
      clearStallTimer();
      selectNativeAudio();
      if(rejectedAudio){video.pause();return;}
      metadataLoaded = true;
      clearTimeout(metadataTimeout);
      hasStartedPlaying = true;
      lastFrameTime=video.currentTime;lastAdvancedAt=Date.now();freezeReported=false;
      if (!cancelled) setState("playing");
      setNeedsUserGesture(false);
      setError(null);

       if (garbageTimer) clearTimeout(garbageTimer);
      // Validação ~4s após reprodução iniciada
      garbageTimer = setTimeout(() => {
        if (cancelled || !video) return;
        // Se o vídeo já está avançando com sucesso no playback, não dispara alarme falso de duração
        if (video.currentTime > 0.5) {
          validateStreamHealth();
          return;
        }
        // (a) Duração inválida ou zero após playing apenas se não progrediu (Infinity é válido para transmissões EVENT)
        const isDurationInvalid = video.duration === 0 || Number.isNaN(video.duration);
        if (isDurationInvalid && video.currentTime < 0.1) {
          triggerGarbageDetected("Duração ausente ou zero após início de reprodução");
          return;
        }
        validateStreamHealth();
      }, 4000);
    };

    // Detect silent freezes anywhere, not just at 00:00. Do not classify
    // buffering as an ad, or count intentional pause/background/seek time.
    frozenCheckInterval = setInterval(() => {
      if (cancelled || !hasStartedPlaying || freezeReported) return;
      const now=Date.now(),visible=document.visibilityState!=="hidden",online=navigator.onLine;
      if (options?.tvPlayback && checkTvFrames({
        now, time:video.currentTime, width:video.videoWidth, height:video.videoHeight,
        frames:decodedTvFrames(video),
        active:!video.paused && !video.seeking && !video.ended && visible && online,
      })) {
        freezeReported=true;
        setState("error");
        setError("O servidor não está entregando imagem. Testando outra fonte dublada…");
        return;
      }
      if(video.paused||video.seeking||video.ended||!visible||!online||Math.abs(video.currentTime-lastFrameTime)>.2){
        lastFrameTime=video.currentTime;lastAdvancedAt=now;return;
      }
      if(vodPlaybackFrozen({elapsedMs:now-lastAdvancedAt,paused:video.paused,seeking:video.seeking,ended:video.ended,visible,online})){
        freezeReported=true;setState("error");setError("A reprodução ficou congelada. Verifique sua conexão.");
      }
    }, 2000);

    const onPause = () => {
      clearStallTimer();
      // Pause events during source replacement or a rejected autoplay are
      // not intentional user pauses and must not disable startup recovery.
      if (!cancelled && hasStartedPlaying && !video.ended) setState("paused");
    };
    const onEnded_ = () => { clearStallTimer(); if (!cancelled) { setState("paused"); endedRef.current?.(); } };
    const onCanPlay = () => {
      metadataLoaded = true;
      clearTimeout(metadataTimeout);
      // Ready is only emitted after an actual autoplay policy failure.
      // A source that has loaded metadata but cannot play must remain monitored
      // and automatically fail over instead of showing an inert Play button.
    };
    const onVolumeChange = () => { setVolumeState(video.volume); setMutedState(video.muted); };
    const onRateChange = () => setPlaybackRateState(video.playbackRate);
    const onError = () => {
      metadataLoaded = true;
      clearTimeout(metadataTimeout);
      if (cancelled) return;
      setState("error");
      setError("Não foi possível carregar o vídeo. Verifique sua conexão ou tente outra fonte.");
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("durationchange", onDurationChange);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded_);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("ratechange", onRateChange);
    video.addEventListener("error", onError);
    video.addEventListener("waiting", onWaitingOrStalled);
    video.addEventListener("stalled", onWaitingOrStalled);

    const setup = async () => {
      const { url } = stream;
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

      try {
        if (stream.format === "ts") {
          const mpegts = await ensureMpegts();
          if (cancelled) return;
          if (mpegts?.isSupported()) {
            const player = mpegts.createPlayer({ type: "mpegts", url, isLive: false, cors: true });
            player.attachMediaElement(video);
            player.load();
            destroyRef.current = () => { player.unload(); player.destroy(); };
          }
        } else if (isHls && !isIOS && video.canPlayType("application/vnd.apple.mpegurl") === "") {
          const Hls = await ensureHls();
          if (cancelled) return;
          if (Hls?.isSupported()) {
            const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
            const selectAudio=()=>{
              if(!options?.dubbedOnly)return;
              hls.subtitleTrack=-1;
              const choice=portugueseAudioTrack(hls.audioTracks||[]);
              if(choice.index>=0)hls.audioTrack=choice.index;
              else if(choice.foreign){rejectForeignAudio();hls.destroy();}
            };
            hls.on(Hls.Events.MANIFEST_PARSED,selectAudio);
            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED,selectAudio);
            hls.loadSource(url);
            hls.attachMedia(video);
            let networkRepairs = 0;
            let mediaRepairs = 0;
            hls.on(Hls.Events.ERROR, (_, data: any) => {
              if (cancelled || !data?.fatal) return;
              const type = String(data.type || "");
              const details = String(data.details || "");
              if (type === "networkError" && networkRepairs++ < 2) {
                hls.startLoad();
                return;
              }
              if (type === "mediaError" && mediaRepairs++ < 1) {
                hls.recoverMediaError();
                return;
              }
              // Nonfatal HLS segment retries are handled by hls.js; only
              // genuinely fatal errors should switch the whole VOD server.
              console.warn("[PlayerEngine] Falha HLS fatal:", details || type);
              setState("error");
              setError("Stream HLS falhou. Tentando fonte alternativa…");
            });
            destroyRef.current = () => hls.destroy();
          } else {
            video.src = url;
          }
        } else {
          // HLS nativo (iOS/Safari) ou MP4
          video.src = url;
          video.load();
        }

        if (!cancelled && !rejectedAudio) {
          try {
            await video.play();
          } catch (playError) {
            if (cancelled) return;
            const kind = playbackFailureKind(playError);
            if (kind === "gesture") {
              // Try the browser-permitted muted playback. If that too is
              // blocked, keep the Play button ready for a genuine user tap.
              try {
                video.muted = true;
                await video.play();
              } catch (mutedError) {
                if (cancelled) return;
                const mutedKind = playbackFailureKind(mutedError);
                if (mutedKind === "gesture") {
                  setNeedsUserGesture(true);
                  setState("ready");
                  setError(null);
                } else if (mutedKind === "source") {
                  setState("error");
                  setError("Servidor recusou a reprodução. Buscando outra fonte…");
                }
                // AbortError is often caused by a concurrent source change.
              }
            } else if (kind === "source") {
              setState("error");
              setError("Fonte não conseguiu iniciar. Buscando outro servidor…");
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setState("error");
          setError(err instanceof Error ? err.message : "Erro ao inicializar player");
        }
      }
    };

    void setup();

    return () => {
      cancelled = true;
      clearTimeout(metadataTimeout);
      if (garbageTimer) clearTimeout(garbageTimer);
      if (frozenCheckInterval) clearInterval(frozenCheckInterval);
      clearStallTimer();
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("durationchange", onDurationChange);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded_);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("ratechange", onRateChange);
      video.removeEventListener("error", onError);
      video.removeEventListener("waiting", onWaitingOrStalled);
      video.removeEventListener("stalled", onWaitingOrStalled);
      destroyRef.current?.();
      destroyRef.current = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [stream, options?.attemptStage, options?.expectedRuntimeMin, options?.minContentSeconds, options?.dubbedOnly, options?.contentType, options?.tvPlayback]);

  const play = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    setNeedsUserGesture(false);
    setError(null);
    try {
      await video.play();
      setState("playing");
    } catch (firstError) {
      const kind = playbackFailureKind(firstError);
      if (kind === "interrupted") return;
      if (kind === "gesture") {
        try {
          video.muted = true;
          await video.play();
          setState("playing");
          return;
        } catch (mutedError) {
          const nextKind = playbackFailureKind(mutedError);
          if (nextKind === "interrupted") return;
          if (nextKind === "gesture") {
            setNeedsUserGesture(true);
            setState("ready");
            setError("Toque em reproduzir para iniciar o vídeo");
            return;
          }
        }
      }
      // A real decoding, transport or unsupported-format failure is not an
      // autoplay permission error: move to the next ranked server.
      setNeedsUserGesture(false);
      setState("error");
      setError("Falha ao iniciar a mídia. Tentando outro servidor…");
    }
  }, []);

  const pause = useCallback(() => {
    videoRef.current?.pause();
  }, []);

  const seek = useCallback((time: number) => {
    const v = videoRef.current;
    if (v) v.currentTime = time;
  }, []);

  const setVolume = useCallback((vol: number) => {
    const v = videoRef.current;
    if (v) { v.volume = Math.max(0, Math.min(1, vol)); v.muted = false; }
  }, []);

  const setMuted = useCallback((m: boolean) => {
    const v = videoRef.current;
    if (v) v.muted = m;
  }, []);

  const setPlaybackRate = useCallback((r: number) => {
    const v = videoRef.current;
    if (v) v.playbackRate = r;
  }, []);

  const requestPiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (v.requestPictureInPicture) {
      await v.requestPictureInPicture();
    }
  }, []);

  const castToTv = useCallback(() => {
    const v = videoRef.current as (HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt: () => Promise<void> };
    }) | null;
    if (!v) return;

    // 1. Apple AirPlay (Safari no iPhone, iPad, Mac)
    if (typeof v.webkitShowPlaybackTargetPicker === "function") {
      try {
        v.webkitShowPlaybackTargetPicker();
        return;
      } catch (err) {
        console.warn("AirPlay:", err);
      }
    }

    // 2. Google Cast / Remote Playback API (Android Chrome, Smart TVs, Chromecast)
    if (v.remote && typeof v.remote.prompt === "function") {
      v.remote.prompt().catch((err: unknown) => {
        const error = err as { name?: string };
        if (error?.name !== "AbortError") {
          console.warn("Remote playback prompt:", err);
        }
      });
      return;
    }

    // 3. Presentation API para telas e receptores sem fio
    if ("presentation" in navigator) {
      const pres = (navigator as unknown as { presentation?: { defaultRequest?: { start: () => Promise<void> } } }).presentation;
      if (pres?.defaultRequest) {
        try {
          pres.defaultRequest.start().catch(() => {});
          return;
        } catch {}
      }
    }

    // Feedback amigável para dispositivos sem suporte direto à API
    alert(
      "Espelhar na TV:\n\n• No Android / Chrome: Use o botão 'Transmitir' do seu navegador para enviar para a Smart TV ou Chromecast.\n• No iPhone / iPad: Abra a Central de Controle e ative o 'Espelhamento de Tela' ou AirPlay para a sua TV."
    );
  }, []);

  return {
    state,
    error,
    needsUserGesture,
    currentTime,
    duration,
    buffered,
    volume,
    muted,
    playbackRate,
    play,
    pause,
    seek,
    setVolume,
    setMuted,
    setPlaybackRate,
    requestPiP,
    castToTv,
  };
}
