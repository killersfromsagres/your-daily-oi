import { test, expect } from "bun:test";
import { applyOwnedCatalog, mergeOwnedRows, ownedSources, ownedVodBase, handleOwnedVod } from "../src/server/owned-vod";
import { shortlistVodSources, nextVodSourceIndex } from "../src/lib/vod-source-quality";
import type { CatalogItem, StreamSource } from "../src/lib/types";
const config={ZANG_OWNED_VOD_URL:"https://teleflixhd.club/movie/test-user/test-password/"};
const film:CatalogItem={id:"classic",title:"Example",catalogTitle:"Example (2000)",type:"f",posterPath:"/classicPoster.jpg",genres:[],streams:[],tmdbId:1};
test("only authorized HTTPS origin; no frontend account information",async()=>{
  expect(ownedVodBase({ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/u/p"})).toBeNull();
  expect(ownedVodBase({ZANG_OWNED_VOD_URL:"https://untrusted.example/movie/u/p"})).toBeNull();
  expect(ownedVodBase(config)?.protocol).toBe("https:");
  const base=new Map<string,CatalogItem>();
  expect(await applyOwnedCatalog(base,{ZANG_OWNED_VOD_URL:""})).toBe(base);
  const expanded=await applyOwnedCatalog(base,config);
  expect(expanded.size).toBeGreaterThan(22000);
  const item=[...expanded.values()].find(i=>ownedSources(expanded,i).length)!;
  const sources=ownedSources(expanded,item);
  expect(sources.every(s=>s.url.startsWith("/api/owned-vod?id="))).toBe(true);
  expect(JSON.stringify(sources)).not.toContain("test-password");
  const originalFetch=globalThis.fetch;
  try {
    globalThis.fetch=(async(_url:URL,init:RequestInit)=>{
      expect(init.redirect).toBe("manual");
      expect(new Headers(init.headers).get("range")).toBe("bytes=0-1");
      return new Response(new Uint8Array([1,2]),{status:206,headers:{"content-type":"video/mp4","content-range":"bytes 0-1/20",location:"https://private.invalid/test-password"}});
    }) as typeof fetch;
    const response=await handleOwnedVod(new Request("https://site.example"+sources[0]!.url,{headers:{Range:"bytes=0-1"}}),config);
    expect(response.status).toBe(206);
    expect(response.headers.get("location")).toBeNull();
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1,2]);
    const unknown=await handleOwnedVod(new Request("https://site.example/api/owned-vod?id=999999999999.mp4"),config);
    expect(unknown.status).toBe(404);
  } finally {globalThis.fetch=originalFetch;}
});
test("exact edition preserves original ID; remake does not inherit wrong stream",()=>{
  const base=new Map([[film.id,film]]);
  const overlay=mergeOwnedRows(base,[
    ["owned-a","Example (2000)","classicPoster.jpg",[],[["1.mp4","dub","",""]]],
    ["owned-b","Example (2020)","remakePoster.jpg",[],[["2.mp4","dub","",""]]],
  ]);
  expect(overlay.items.has("owned-a")).toBe(false);
  expect(overlay.items.has("owned-b")).toBe(true);
  expect(overlay.sources.get("classic")?.[0]?.url).toBe("/api/owned-vod?id=1.mp4");
  expect(overlay.sources.get("owned-b")?.[0]?.url).toBe("/api/owned-vod?id=2.mp4");
});
test("owner source is always primary; independent legacy takes over on failure",()=>{
  const old:StreamSource={url:"https://legacy.example/film.mp4",audio:"dub",quality:"1080p"};
  const main:StreamSource={url:"/api/owned-vod?id=1.mp4",audio:"dub",priority:-1000};
  const sub:StreamSource={url:"/api/owned-vod?id=2.mp4",audio:"leg",priority:-1000};
  const sources=shortlistVodSources([old,sub,main],6,true);
  expect(sources.map(s=>s.url)).toEqual([main.url,sub.url,old.url]);
  expect(nextVodSourceIndex(sources,0,new Set([main.url]),{allowOwnedSubtitles:true})).toBe(2);
  expect(nextVodSourceIndex(sources,2,new Set([main.url,old.url]),{allowOwnedSubtitles:true})).toBe(1);
  expect(shortlistVodSources([old,sub],6,true).map(s=>s.url)).toEqual([sub.url,old.url]);
  expect(shortlistVodSources([sub],6)).toEqual([]);
});

test("many primary encodes cannot crowd out independent backups",()=>{
  const sources:StreamSource[]=Array.from({length:10},(_,i)=>({url:`/api/owned-vod?id=${i+1}.mp4`,audio:"dub",priority:-1000}));
  const oldA:StreamSource={url:"https://a.example/movie.mp4",audio:"dub"};
  const oldB:StreamSource={url:"https://b.example/movie.mp4",audio:"dub"};
  const chosen=shortlistVodSources([...sources,oldA,oldB],6,true);
  expect(chosen[0]?.url).toBe(sources[0]?.url);
  expect(chosen.filter(s=>s.url.startsWith("https://")).length).toBe(2);
  const next=nextVodSourceIndex(chosen,0,new Set(),{allowOwnedSubtitles:true});
  expect(chosen[next]?.url).toBe(oldA.url);
});
