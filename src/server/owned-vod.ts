import type { CatalogItem, StreamSource } from "../lib/types";
import { movieTitleKey, movieTitleYear } from "../lib/movie-source-identity";
import { boundedVodRange, isBoundedVodReply } from "../lib/vod-range";

type Media = [string, "dub" | "leg", string, string];
type Edition = [string, string, string, string[], Media[]];
type Index = { rows: Edition[]; files: Set<string> };
type Overlay = { items: Map<string, CatalogItem>; sources: Map<string, StreamSource[]> };
let indexPromise: Promise<Index> | undefined;
const overlays = new WeakMap<Map<string, CatalogItem>, Overlay>();

/** The original playlist link is a server-only secret. HTTP is intentionally
 * supported for this one provider: the client always uses a same-origin
 * HTTPS relay. The upstream HTTP hop itself is not encrypted.
 * Accept a single original movie, episode or channel URL as well as the
 * historical movie base, so operators never need to edit the account path. */
export function ownedVodBase(env: unknown): URL | null {
  const binding = env && typeof env === "object" ? (env as Record<string, unknown>).ZANG_OWNED_VOD_URL : undefined;
  const raw = typeof binding === "string" ? binding : typeof process !== "undefined" ? process.env.ZANG_OWNED_VOD_URL : undefined;
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "teleflixhd.club" ||
        url.username || url.password || url.search || url.hash || url.port) return null;
    const vod = /^\/(?:movie|series)\/([^/]+)\/([^/]+)(?:\/\d{1,12}\.(?:mp4|mkv|avi))?\/?$/.exec(url.pathname);
    const live = /^\/(?:live\/)?([^/]+)\/([^/]+)\/\d{1,12}\.ts$/.exec(url.pathname);
    const account = vod || live;
    if (!account || account.slice(1).some(part => {
      const decoded = decodeURIComponent(part);
      return !decoded || decoded.length > 200 || decoded === "." || decoded === ".." ||
        /[\u0000-\u0020\u007f/\\?#]/.test(decoded);
    })) return null;
    url.pathname = "/movie/" + account[1] + "/" + account[2] + "/";
    return url;
  } catch { return null; }
}

/** The upstream origin is fixed; redirects may stay on it or upgrade to HTTPS
 * on the same host. Never downgrade HTTPS, contact arbitrary servers, or
 * disclose a redirect URL to the client. */
export function ownedRedirectTarget(location: string, current: URL): URL | null {
  try {
    const next = new URL(location, current);
    if (next.hostname !== "teleflixhd.club" || next.port || next.username || next.password || next.hash ||
        !["http:", "https:"].includes(next.protocol) ||
        (current.protocol === "https:" && next.protocol !== "https:")) return null;
    return next;
  } catch { return null; }
}

/** Exposes only the activation state, not provider hostname, account or URL.
 * Configuration is not proof that playback works. */
export function ownedPlaylistStatus(env: unknown) {
  const base = ownedVodBase(env);
  return { configured: Boolean(base), transport: base ? (base.protocol === "http:" ? "http-relay" : "https-relay") : "disabled", revision: "http-relay-v3" };
}

async function readIndex(): Promise<Index> {
  const encoded = (await import("./owned-vod-data")).default;
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const rows: Edition[] = JSON.parse(await new Response(stream).text());
  const files = new Set<string>();
  for (const row of rows) for (const media of row[4]) {
    if (/^\d{1,12}\.(mp4|mkv|avi)$/.test(media[0]) && !media[3]) files.add(media[0]);
  }
  return { rows, files };
}
function getIndex(): Promise<Index> {
  if (!indexPromise) indexPromise = readIndex().catch(() => {
    indexPromise = undefined;
    throw new Error("Catálogo próprio indisponível");
  });
  return indexPromise;
}
function posterFile(item: CatalogItem): string {
  const path = item.posterPath || item.posterUrl || "";
  return /(?:^|\/)([A-Za-z0-9_-]{5,100}\.(?:jpg|jpeg|png|webp))$/i.exec(path)?.[1] || "";
}
function asSource(media: Media): StreamSource {
  return {
    url: "/api/owned-vod?id=" + encodeURIComponent(media[0]),
    name: "Servidor principal ZangFlix (" + (media[1] === "dub" ? "Dublado" : "Legendado") + ")",
    audio: media[1], audioDeclared: true,
    format: media[0].endsWith(".mp4") ? "mp4" : "auto",
    priority: -1000, ...(media[2] ? { quality: media[2] } : {}),
  };
}

/** Safe metadata overlay: only exact poster/title or confirmed year matches
 * share legacy IDs. Unidentified editions receive stable independent IDs. */
export function mergeOwnedRows(base: Map<string, CatalogItem>, rows: Edition[]): Overlay {
  const items = new Map(base);
  const sources = new Map<string, StreamSource[]>();
  const byTitle = new Map<string, CatalogItem[]>();
  for (const item of base.values()) {
    if (item.type !== "f" || item.alias) continue;
    const key = movieTitleKey((item.catalogTitle || item.title).replace(/\s*\(\d{4}\)\s*$/, ""));
    (byTitle.get(key) || (byTitle.set(key, []), byTitle.get(key)!)).push(item);
  }
  for (const [id,title,poster,genres,media] of rows) {
    const available = media.filter(m => !m[3]).map(asSource);
    // Keep all editions as metadata; unsuitable cinema captures are not played.
    const key = movieTitleKey(title.replace(/\s*\(\d{4}\)\s*$/, ""));
    const year = movieTitleYear(title);
    const matches = (byTitle.get(key) || []).filter(item => {
      const legacyYear = movieTitleYear(item.catalogTitle || item.title) || item.tmdb?.releaseYear;
      if (year && legacyYear && year !== legacyYear) return false;
      return Boolean((poster && posterFile(item) === poster) || (year && year === legacyYear));
    });
    const identities = new Set(matches.map(item => item.tmdbId || item.id));
    const existing = identities.size === 1 ? matches[0] : undefined;
    const canonical = existing?.id || id;
    if (!existing) items.set(id, {
      id, title, catalogTitle: title, type: "f", genres, streams: [],
      posterPath: poster ? "/" + poster : "",
      posterUrl: poster ? "https://image.tmdb.org/t/p/w500/" + poster : "",
      tmdbId: null, tmdb: null,
    });
    else {
      const current = items.get(canonical) || existing;
      items.set(canonical, {...current, genres:[...new Set([...current.genres,...genres])]});
    }
    const already = sources.get(canonical) || [];
    const urls = new Set(already.map(s => s.url));
    sources.set(canonical, [...already, ...available.filter(s => !urls.has(s.url))]);
  }
  return { items, sources };
}
export async function applyOwnedCatalog(base: Map<string, CatalogItem>, env: unknown): Promise<Map<string, CatalogItem>> {
  if (!ownedVodBase(env)) return base;
  try {
    const cached = overlays.get(base);
    if (cached) return cached.items;
    const overlay = mergeOwnedRows(base,(await getIndex()).rows);
    overlays.set(base, overlay);
    overlays.set(overlay.items, overlay);
    return overlay.items;
  } catch { return base; } // Existing providers remain available.
}
export function inheritOwnedMovieSources(from: Map<string,CatalogItem>, to: Map<string,CatalogItem>) {
  const overlay=overlays.get(from);if(overlay && from!==to)overlays.set(to,overlay);
}
export function ownedSources(items: Map<string, CatalogItem>, item?: CatalogItem): StreamSource[] {
  return item?.type === "f" ? overlays.get(items)?.sources.get(item.id) || [] : [];
}

/** Public same-origin gateway. Only known IDs, fixed upstream host (HTTP or HTTPS),
 * no arbitrary URL parameter, credentials, redirect or upstream error exposed. */
export async function handleOwnedVod(request: Request, env: unknown): Promise<Response> {
  const fail = (status: number) => new Response(null,{status,headers:{"cache-control":"no-store"}});
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
  const base = ownedVodBase(env);
  if (!base) return fail(503);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^\d{1,12}\.(mp4|mkv|avi)$/.test(id)) return fail(404);
  try {
    if (!(await getIndex()).files.has(id)) return fail(404);
    return await relayOwnedVod(request,base,id);
  }catch{return fail(502);}
}
export async function relayOwnedVod(request:Request,base:URL,id:string):Promise<Response>{
  const fail=(status:number)=>new Response(null,{status,headers:{"cache-control":"no-store"}});
  if(request.method!=="GET" && request.method!=="HEAD")return fail(405);
  if(!/^\d{1,12}\.(mp4|mkv|avi)$/.test(id))return fail(404);
  const range=boundedVodRange(request.headers.get("range"));
  if(!range)return fail(416);
  try {
    let target = new URL(id,base);
    for(let redirects=0;redirects<=2;redirects++){
      const controller = new AbortController();
      const timeout = setTimeout(()=>controller.abort(),6500);
      let upstream: Response;
      try {
        upstream=await fetch(target,{method:request.method,headers: {Range: range, "Accept-Encoding":"identity"},redirect:"manual",signal:controller.signal});
      } finally { clearTimeout(timeout); }
      if (upstream.status>=300 && upstream.status<400) {
        const location = upstream.headers.get("location");
        void upstream.body?.cancel().catch(()=>{});
        if (!location) return fail(502);
        const next = ownedRedirectTarget(location,target);
        if (!next) return fail(502);
        target=next; continue;
      }
      const mime=upstream.headers.get("content-type")||"";
      const acceptable=/^(?:video\/[^;]+|application\/(?:octet-stream|mp4|x-matroska))(?:;|$)/i.test(mime);
      const bounded = isBoundedVodReply(upstream, range);
      if (!acceptable || !bounded || upstream.headers.has("content-encoding")) {
        void upstream.body?.cancel().catch(()=>{});
        return fail(upstream.status===416?416:502);
      }
      const headers=new Headers({"Cache-Control":"private, no-store","Accept-Ranges":"bytes","X-Content-Type-Options":"nosniff"});
      headers.set("content-type", mime);
      headers.set("content-range",upstream.headers.get("content-range")!);
      const contentRange=/^bytes (\d+)-(\d+)\/(?:\d+|\*)$/i.exec(upstream.headers.get("content-range")!);
      const size=Number(contentRange?.[2])-Number(contentRange?.[1])+1;
      headers.set("content-length",String(size));
      if(request.method==="HEAD"){void upstream.body?.cancel().catch(()=>{});return new Response(null,{status:206,headers});}
      if(!upstream.body)return fail(502);
      let count=0;
      const boundedBody=upstream.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk,controller){count+=chunk.byteLength;if(count>size){controller.error(new Error("Invalid range"));return;}controller.enqueue(chunk);},
        flush(controller){if(count!==size)controller.error(new Error("Incomplete range"));}
      }));
      return new Response(boundedBody,{status:206,headers});
    }
  } catch { /* Do not print upstream errors: they can contain account URLs. */ }
  return fail(502);
}
