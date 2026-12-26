import type { StreamSource } from "./types";

// Only reuse freshly resolved URLs: some providers return short-lived signed
// redirects. Never cache an empty result or an HTTP error as unavailable.
const TTL = 25_000;
const LIMIT = 16;
const cache = new Map<string, { sources: StreamSource[]; expires: number }>();
const pending = new Map<string, Promise<StreamSource[]>>();

export function peekMovieSources(id: string): StreamSource[] | undefined {
  const entry = cache.get(id);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) {
    cache.delete(id);
    return undefined;
  }
  return entry.sources;
}

/** Share the in-flight resolver between the details and playback routes. */
export function getMovieSources(id: string): Promise<StreamSource[]> {
  const saved = peekMovieSources(id);
  if (saved) return Promise.resolve(saved);
  const existing = pending.get(id);
  if (existing) return existing;

  const request = fetch(`/api/resolve-vod?id=${encodeURIComponent(id)}&tipo=movie`, {
    cache: "no-store",
    signal: AbortSignal.timeout(14_000),
  }).then(async response => {
    if (!response.ok) throw new Error(`Resolve HTTP ${response.status}`);
    const result = await response.json() as { sources?: StreamSource[] };
    const sources = Array.isArray(result?.sources)
      ? result.sources.filter(source => source && typeof source.url === "string" && source.url.trim())
      : [];
    if (sources.length) {
      cache.delete(id);
      cache.set(id, { sources, expires: Date.now() + TTL });
      while (cache.size > LIMIT) cache.delete(cache.keys().next().value!);
    }
    return sources;
  }).finally(() => pending.delete(id));

  pending.set(id, request);
  return request;
}

export function forgetMovieSources(id: string): void {
  cache.delete(id);
}
