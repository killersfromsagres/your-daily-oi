// src/lib/vod-source-quality.ts — ranked VOD source selection, shared by player and providers.
import type { StreamSource } from "./types";
import { isDubbedVodSource } from "./dubbed-audio";
import { tvVodScoreAdjustment, type TvVodObservation } from "./tv-vod-playback";

const BAD_CAPTURE = /(?:^|[^a-z0-9])(?:hdcam|camrip|cam|telesync|hdts|telecine|tc-rip|ts-rip|dublagem\s*(?:de|do)\s*cinema|som\s*(?:de|do)\s*cinema|cinema\s*(?:audio|rip|dub|dublagem|captur)|gravado\s*(?:no|em)\s*cinema|audio\s*(?:de|do)\s*cinema|mic\s*audio|line\s*audio|screener|dvdscr)(?:$|[^a-z0-9])/i;
const AD_MARKERS = /(?:^|[^a-z0-9])(?:1xbet|xbet|22bet|bet365|stake\s*casino|betwinner|sportingbet|betano|pixbet|betfair|blaze\s*bet|casino\s*ads?|ad[-\s]?watermark|watermarked|marca\s*d.?agua\s*(?:xbet|bet|casino)|ads?\s*(?:inserted|embed|overlay)|propaganda\s*(?:de\s*)?apostas?)(?:$|[^a-z0-9])/i;

/** Only block strong evidence in source metadata; do not infer CAM from file format MPEG-TS. */
export function rejectedVodSourceReason(source: Pick<StreamSource,"url"|"name"|"quality">): "cinema" | "ads" | null {
  const details = [source.name || "", source.quality || ""].join(" ").toLowerCase();
  let pathname = "";
  try {
    const url = new URL(source.url, "https://zangflix.example");
    pathname = decodeURIComponent(url.pathname).toLowerCase();
    // Include only non-secret, meaningful URL path/host parts; signed query
    // tokens are not metadata and often contain false matches.
    const host = url.hostname.toLowerCase();
    pathname += " " + host;
    for (const [key, value] of url.searchParams) {
      if (/^(?:wm|watermark|brand|ad|ads|promo|advert|label)$/i.test(key)) {
        pathname += " " + value;
      }
    }
  } catch {
    pathname = (source.url.split("?")[0]||"").toLowerCase();
  }
  const evidence = details + " " + pathname.replace(/[._-]/g, " ");
  if (BAD_CAPTURE.test(evidence)) return "cinema";
  if (AD_MARKERS.test(evidence)) return "ads";
  return null;
}

export function advertisedVodResolution(source: {url:string; quality?:string | undefined; name?:string | undefined}): number | null {
  // A URL or source label can claim quality; real height is only available
  // from loaded video metadata and is kept separate from advertised quality.
  const value = [source.quality, source.name, source.url.split("?")[0]].filter(Boolean).join(" ").toLowerCase();
  if (/\b(?:8k|4320p?)\b/.test(value)) return 4320;
  if (/\b(?:4k|2160p?|uhd)\b/.test(value)) return 2160;
  if (/\b(?:2k|1440p?|qhd)\b/.test(value)) return 1440;
  if (/\b(?:1080p?|fhd|full[\s-]?hd)\b/.test(value)) return 1080;
  if (/\b(?:720p?|hd[\s-]?ready)\b/.test(value)) return 720;
  if (/\b(?:480p?|sd)\b/.test(value)) return 480;
  if (/\b360p?\b/.test(value)) return 360;
  if (/\b240p?\b/.test(value)) return 240;
  // Formats such as 800p, 816p and 900p occur in cinematic encodes.
  // This is provider-declared height, not verified video dimensions.
  const heights=[...value.matchAll(/\b(\d{3,4})p\b/gi)]
    .map(match=>Number(match[1]))
    .filter(height=>height>=240&&height<=4320);
  if(heights.length)return Math.max(...heights);
  const raster=value.match(/\b(\d{3,4})\s*x\s*(\d{3,4})\b/);
  if(raster){
    const short=Math.min(Number(raster[1]),Number(raster[2]));
    if(short>=240&&short<=4320)return short;
  }
  return null;
}

export const isOwnedVodSource = (source: Pick<StreamSource,"url">): boolean =>
  /^\/api\/owned-vod\?id=\d{1,12}\.(?:mp4|mkv|avi)$/.test(source.url) ||
  /^\/api\/owned-episode\?key=owned-series-[a-f0-9]{20}&id=\d{1,12}\.(?:mp4|mkv|avi)$/.test(source.url);

export interface VodSourceSelection {
  allowOwnedSubtitles?: boolean;
  preferredAudio?: "dub" | "leg";
  failedUrls?: ReadonlySet<string>;
  observedHeights?: ReadonlyMap<string, number>;
  excludedUrls?: ReadonlySet<string>;
  tvPlayback?: boolean;
  tvObservations?: ReadonlyMap<string, TvVodObservation>;
}

export function vodSourceScore(source: StreamSource, options: VodSourceSelection = {}): number {
  if (!source?.url || rejectedVodSourceReason(source)) return -Infinity;
  if (options.excludedUrls?.has(source.url)) return -Infinity;

  const preferred = options.preferredAudio || "dub";
  const owned = isOwnedVodSource(source);
  const ownedSubtitle = preferred === "dub" && options.allowOwnedSubtitles && owned && source.audio === "leg";
  if(!ownedSubtitle && (preferred === "dub" ? !isDubbedVodSource(source) : source.audio!==preferred)) return -Infinity;
  // Prioritize Brazilian Portuguese dubbing over a high resolution subtitle-only version.
  let score = source.audio === preferred ? (source.audioDeclared === false ? 1600 : 7000) : 0;
  const tvObservation = options.tvPlayback ? options.tvObservations?.get(source.url) : undefined;
  const observedHeight = options.observedHeights?.get(source.url) ?? tvObservation?.height;
  const advertised = advertisedVodResolution(source);
  const resolution = observedHeight && observedHeight > 0 ? observedHeight : advertised;

  if (resolution) {
    // Do not reward made-up high numbers aggressively; all unverified labels
    // carry less weight than a measured resolution.
    const height = Math.min(resolution, 2160);
    const points = height >= 2160 ? 1100 : height >= 1440 ? 950
      : height >= 1080 ? 790 : height >= 720 ? 530
      : height >= 480 ? 180 : -450;
    score += observedHeight ? points * 1.2 : points * 0.7;
  }
  // Source identity alone is not proof of better image quality.
  if (source.url.startsWith("https://") || source.url.startsWith("/api/")) score += 60;
  if (source.format === "hls") score += 50; // adaptive bitrate when present
  // The direct catalogue entry is an actual media URL, unlike speculative relays.
  // Prefer it to untested providers of the same audio/quality tier.
  if (/^Cat[aá]logo\b/i.test(source.name || "")) score += 80;
  if (source.priority !== undefined) {
    const prio = Math.max(-25, Math.min(25, source.priority));
    score -= prio * 6;
    if (source.priority <= -200) score += 2400; // exact episode must beat speculative provider results
  }
  if (options.tvPlayback) score += tvVodScoreAdjustment(source, tvObservation);
  // The owner explicitly chose this provider as the primary source for ALL
  // its films, including subtitle-only editions. Within the provider, prefer
  // Portuguese audio and actual quality. A previous failure still lowers rank.
  if (owned) score += 25000;
  if (ownedSubtitle) score += 1000;
  if (options.failedUrls?.has(source.url)) score -= owned ? 37000 : 4500;
  return score;
}

export function playableVodSources<T extends StreamSource>(streams: readonly T[]): T[] {
  return streams.filter(s => !!s?.url && !rejectedVodSourceReason(s));
}

export function bestVodSourceIndex(streams: readonly StreamSource[], options: VodSourceSelection = {}): number {
  let best = -1, score = -Infinity;
  for (let i = 0; i < streams.length; i++) {
    const source = streams[i];
    if (!source) continue;
    const current = vodSourceScore(source, options);
    if (current > score) { score = current; best = i; }
  }
  return best;
}

/** Return -1 if there are no safe, untried alternatives. */
export function nextVodSourceIndex(
  streams: readonly StreamSource[],
  current: number,
  excludedUrls: ReadonlySet<string>,
  options: VodSourceSelection = {},
): number {
  const currentUrl = streams[current]?.url;
  const excluded = new Set([...excludedUrls,...(currentUrl ? [currentUrl] : [])]);
  // When the chosen primary stream fails, try an independent legacy provider
  // before other encodings from the same failed provider. Do not loop back to
  // the owner source while an unused independent alternative remains.
  const primaryFailed = streams.some(source=>isOwnedVodSource(source) && excluded.has(source.url));
  if (primaryFailed) {
    const independent = new Set([...excluded,...streams.filter(isOwnedVodSource).map(source=>source.url)]);
    const backup = bestVodSourceIndex(streams,{...options,excludedUrls:independent});
    if (backup >= 0) return backup;
  }
  return bestVodSourceIndex(streams,{...options,excludedUrls:excluded});
}

/** Restore a genuinely sharper working dub if a claimed upgrade delivers less. */
export function betterMeasuredVodSourceIndex(streams:readonly StreamSource[],current:number,
  observedHeights:ReadonlyMap<string,number>,failedUrls:ReadonlySet<string>=new Set()):number {
  const height=observedHeights.get(streams[current]?.url||"");
  if(!height)return -1;
  const excluded=new Set(failedUrls);
  for(const source of streams){
    if((observedHeights.get(source.url)||0)<=height+80)excluded.add(source.url);
  }
  return bestVodSourceIndex(streams,{observedHeights,excludedUrls:excluded,preferredAudio:"dub"});
}

/** Group equivalent relay URLs, but keep true alternative hosts for failover. */
export function vodSourceIdentity(source: Pick<StreamSource,"url">): string {
  try {
    const url = new URL(source.url, "https://zangflix.local");
    if (url.pathname === "/api/saimo-vod" ||
        (url.hostname === "saimo-tv.pages.dev" && url.pathname === "/api/stream")) {
      return ["relay",url.searchParams.get("tipo"),url.searchParams.get("id"),
        url.searchParams.get("temp") || "1",url.searchParams.get("ep") || "1",
        url.searchParams.get("versao") || "dub"].join(":");
    }
    // These query arguments don't change the video, only analytics/cache keys.
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_[a-z_]+|fbclid|gclid|cachebuster|_cb)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return source.url;
  }
}

export function shortlistVodSources(sources: readonly StreamSource[], maxCount = 6, allowOwnedSubtitles = false): StreamSource[] {
  const limit = Math.min(8,Math.max(0,Math.floor(maxCount)));
  if (!limit) return [];
  // Preserve only one entry per actual video source and per relay variant.
  // A different CDN/encoding is kept because it can be the only working fallback.
  const options = {allowOwnedSubtitles};
  const sorted = playableVodSources(sources).filter(s=>Number.isFinite(vodSourceScore(s,options)))
    .sort((a,b) => vodSourceScore(b,options) - vodSourceScore(a,options));
  const unique: StreamSource[] = [];
  const seen = new Set<string>();
  for (const source of sorted) {
    const identity = vodSourceIdentity(source);
    if (seen.has(identity)) continue;
    seen.add(identity);
    unique.push(source);
  }
  const chosen: StreamSource[] = [];
  const usedHosts = new Map<string, number>();
  const host = (s: StreamSource) => {
    try { return new URL(s.url,"https://zangflix.local").hostname; }
    catch { return "unknown"; }
  };
  const add = (s: StreamSource) => {
    if (chosen.includes(s) || chosen.length >= limit) return;
    chosen.push(s);
    const h = host(s);
    usedHosts.set(h,(usedHosts.get(h) || 0) + 1);
  };
  // Always reserve independent backup slots rather than allowing multiple
  // encodes from the same primary provider to crowd out fallback providers.
  const primary = unique.find(isOwnedVodSource);
  if(primary) {
    add(primary);
    const backups = unique.filter(source=>!isOwnedVodSource(source));
    for (const source of backups.slice(0,Math.min(2,limit-1))) add(source);
  } else {
    const firstDub=unique.find(s=>s.audio==="dub");
    if(firstDub)add(firstDub);
  }
  for (const source of unique) {
    if (chosen.length >= limit) break;
    if ((usedHosts.get(host(source)) || 0) >= 3) continue;
    add(source);
  }
  for (const source of unique) {
    if (chosen.length >= limit) break;
    add(source);
  }
  return chosen.sort((a,b)=>vodSourceScore(b,options)-vodSourceScore(a,options));
}

