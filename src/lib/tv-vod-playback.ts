import type { StreamSource } from "./types";

const TV_UA = /ZangFlixTV\/|smart[\s-]?tv|android[\s-]?tv|google[\s-]?tv|web[o0]s|tizen|hbbtv|aft[a-z0-9]+/i;
export function tvVodRuntime(): boolean {
  if (typeof navigator === "undefined") return false;
  if (TV_UA.test(navigator.userAgent)) return true;
  try { return sessionStorage.getItem("zf-dedicated-tv") === "1" ||
    ["webos","tizen"].includes(sessionStorage.getItem("zf-installed-tv-app") || ""); } catch { return false; }
}

export interface TvVodObservation { height: number; startupMs: number; timestamp: number }
const OBS_KEY = "zf-tv-vod-observations-v1";
const TTL = 30 * 60_000;
export function readTvVodObservations(now = Date.now()): Map<string, TvVodObservation> {
  try {
    const value = JSON.parse(sessionStorage.getItem(OBS_KEY) || "[]") as [string,TvVodObservation][];
    return new Map(value.filter(item => Array.isArray(item) && typeof item[0] === "string" &&
      item[1]?.height > 0 && Number.isFinite(item[1].startupMs) &&
      now - item[1].timestamp >= 0 && now - item[1].timestamp < TTL));
  } catch { return new Map(); }
}
export function rememberTvVodObservation(url: string, height: number, startupMs: number) {
  if (!url || !Number.isFinite(height) || height < 90 || !Number.isFinite(startupMs)) return;
  try {
    const entries = readTvVodObservations();
    entries.delete(url);
    entries.set(url, { height, startupMs: Math.max(0, Math.min(60_000, startupMs)), timestamp: Date.now() });
    sessionStorage.setItem(OBS_KEY, JSON.stringify([...entries].slice(-40)));
  } catch {}
}
export function tvVodRanking(tv: boolean) {
  return tv ? { tvPlayback: true, tvObservations: readTvVodObservations() } : {};
}

/** First try genuinely working, sharp streams; never give subtitles a bonus.
 *  Small format preferences are only tie-breakers, not fake quality claims. */
export function tvVodScoreAdjustment(source: StreamSource, observation?: TvVodObservation): number {
  const format = source.format;
  let points = format === "mp4" ? 65 : format === "hls" ? 50 :
    format === "dash" ? -300 : format === "ts" ? -60 : 0;
  if (observation) {
    // An actual playable frame is stronger than an advertised provider label.
    // Latency matters most between sources in similar resolution tiers.
    points += 240 + Math.max(0, 160 - observation.startupMs / 50);
  }
  return points;
}
/** Give slow decoders more time if there is no other dubbed candidate. */
export function tvVodStartupDeadline(candidateCount: number, metadataReady: boolean): number {
  if (candidateCount <= 1) return 14_000;
  return metadataReady ? 10_000 : 6_500;
}
export function tvVideoReady(video: Pick<HTMLVideoElement,"videoWidth"|"videoHeight"|"readyState"> | null | undefined): boolean {
  return !!video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2;
}
export function decodedTvFrames(video: HTMLVideoElement): number | null {
  try {
    const count = video.getVideoPlaybackQuality?.().totalVideoFrames ??
      (video as HTMLVideoElement & {webkitDecodedFrameCount?:number}).webkitDecodedFrameCount;
    return typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : null;
  } catch { return null; }
}
export interface TvFrameSample {
  now: number; time: number; width: number; height: number;
  frames: number | null; active: boolean;
}
/** Detect audio-only playback and a previously working video decoder that
 *  stops producing frames while the media clock advances. Do not inspect
 *  colors/pixels or require frame telemetry on devices that don't expose it. */
export function createTvFrameWatchdog() {
  let base: TvFrameSample | null = null;
  return (sample: TvFrameSample): boolean => {
    if (!sample.active || !Number.isFinite(sample.time)) { base = null; return false; }
    if (!base || sample.time < base.time || sample.frames !== base.frames ||
      (sample.width > 0 && sample.height > 0) !== (base.width > 0 && base.height > 0)) {
      base = sample; return false;
    }
    const advanced = sample.time - base.time;
    if (sample.width <= 0 || sample.height <= 0)
      return sample.now - base.now >= 5_000 && advanced >= 0.5;
    // A counter that always reports zero is not reliable on some TV WebViews.
    // Only diagnose a stalled decoder after it has counted real frames.
    return sample.frames !== null && sample.frames > 0 &&
      sample.now - base.now >= 6_000 && advanced >= 2;
  };
}
