import { test,expect } from "bun:test";
import { mergeOwnedSeries,mergeOwnedSeasons,applyOwnedSeriesCatalog,ownedSeasons,ownedEpisodeSources,handleOwnedEpisode,applyOwnedLiveCatalog,handleOwnedLive,mergeOwnedLive } from "../src/server/owned-extra";
import { preferOwnedLiveSources, looksOffline, buildLiveProxyPath, nextLiveMode } from "../src/lib/live-source";
import { shortlistVodSources,nextVodSourceIndex } from "../src/lib/vod-source-quality";
import type { CatalogItem, StreamSource } from "../src/lib/types";
const config={ZANG_OWNED_VOD_URL:"http://teleflixhd.club:80/test-user/test-password/123.ts"};
test("series edition and exact episode retain legacy metadata and alternatives",()=>{
 const item:CatalogItem={id:"example 2000",title:"Example",type:"s",genres:[],streams:[],tmdbId:1};
 const overlay=mergeOwnedSeries(new Map([[item.id,item]]),[
  ["owned-series-00000000000000000001","Example (2000)","",[],0],
  ["owned-series-00000000000000000002","Example (2020)","",[],0],
 ]);
 expect(overlay.items.has("owned-series-00000000000000000001")).toBe(false);
 expect(overlay.items.has("owned-series-00000000000000000002")).toBe(true);
 const primary:StreamSource={url:"/api/owned-episode?key=owned-series-00000000000000000001&id=1.mp4",audio:"leg",priority:-1000};
 const legacy:StreamSource={url:"https://backup.example/episode.mp4",audio:"dub"};
 const merged=mergeOwnedSeasons([{seasonNumber:2,episodes:[{seasonNumber:2,episodeNumber:4,streams:[primary]}]}],[{seasonNumber:2,episodes:[{seasonNumber:2,episodeNumber:4,title:"Episódio correto",streams:[legacy]}]}]);
 const streams=shortlistVodSources(merged[0]!.episodes[0]!.streams,6,true);
 expect(streams[0]?.url).toBe(primary.url);
 expect(streams[nextVodSourceIndex(streams,0,new Set(),{allowOwnedSubtitles:true})]?.url).toBe(legacy.url);
 expect(merged[0]!.episodes[0]!.title).toBe("Episódio correto");
});
test("complete series metadata loads while only requested episode shard is resolved",async()=>{
 const empty=new Map<string,CatalogItem>();
 expect(await applyOwnedSeriesCatalog(empty,{ZANG_OWNED_VOD_URL:""})).toBe(empty);
 const catalog=await applyOwnedSeriesCatalog(empty,config);
 expect(catalog.size).toBe(9576);
 const item=[...catalog.values()][0]!;
 const seasons=await ownedSeasons(catalog,item);
 expect(seasons.length).toBeGreaterThan(0);
 const season=seasons[0]!,ep=season.episodes[0]!;
 const sources=await ownedEpisodeSources(catalog,item,season.seasonNumber,ep.episodeNumber);
 expect(sources.length).toBeGreaterThan(0);
 expect(JSON.stringify(sources)).not.toContain("test-password");
 const oldFetch=globalThis.fetch;
 try{
  globalThis.fetch=(async(url:URL,init:RequestInit)=>{
   expect(url.protocol).toBe("http:");
   expect(url.pathname.startsWith("/series/test-user/test-password/")).toBe(true);
   expect(init.redirect).toBe("manual");
   return new Response(new Uint8Array([1,2]),{status:206,headers:{"content-type":"video/mp4","content-range":"bytes 0-1/20"}});
  }) as typeof fetch;
  const res=await handleOwnedEpisode(new Request("https://site.example"+sources[0]!.url,{headers:{Range:"bytes=0-1"}}),config);
  expect(res.status).toBe(206);expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1,2]);
  expect((await handleOwnedEpisode(new Request("https://site.example/api/owned-episode?key=owned-series-aaaaaaaaaaaaaaaaaaaa&id=999999999999.mp4"),config)).status).toBe(404);
 }finally{globalThis.fetch=oldFetch;}
});
test("live channel identity and primary ordering preserve independent backups",()=>{
 const old={atualizadoEm:"now",categorias:["Esportes"],canais:[{id:"sports-1",nome:"Sports 1",categoria:"Esportes",fontes:[{url:"https://backup.example/ch.ts",formato:"ts" as const}]}]};
 const result=mergeOwnedLive(old,[["owned-live-a","Sports 1","Esportes","",[["123.ts","FHD",""],["124.ts","4K","H265"]]],["owned-live-b","Sports 2","Esportes","",[["125.ts","HD",""]]]]);
 expect(result.canais.length).toBe(2);
 const sources=preferOwnedLiveSources(result.canais[0]!.fontes);
 expect(sources.map(s=>s.url)).toEqual(["/api/owned-live?id=123.ts","https://backup.example/ch.ts","/api/owned-live?id=124.ts"]);
 expect(looksOffline(sources[0]!)).toBe(false);
 expect(buildLiveProxyPath("sports-1",0,sources[0]!,false)).toBe(sources[0]!.url);
 expect(nextLiveMode(sources[0]!,"proxy",new Set())).toBeNull();
});
test("all live variants imported and gateway rejects unknown IDs without exposing redirects",async()=>{
 const base={atualizadoEm:"now",categorias:[],canais:[]};
 const data=await applyOwnedLiveCatalog(base,config);
 expect(data.canais.length).toBe(1427);
 expect(data.canais.reduce((n,c)=>n+c.fontes.length,0)).toBe(2281);
 const source=data.canais[0]!.fontes[0]!;
 const original=globalThis.fetch;
 try{
   globalThis.fetch=(async(url:URL,init:RequestInit)=>{expect(url.protocol).toBe("http:");expect(url.pathname.startsWith("/test-user/test-password/")).toBe(true);expect(init.redirect).toBe("manual");return new Response(new Uint8Array([0x47,0x00]),{status:200,headers:{"content-type":"video/mp2t"}});}) as typeof fetch;
   const res=await handleOwnedLive(new Request("https://site.example"+source.url),config);
   expect(res.status).toBe(200);expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0x47,0]);
   expect((await handleOwnedLive(new Request("https://site.example/api/owned-live?id=999999999999.ts"),config)).status).toBe(404);
 }finally{globalThis.fetch=original;}
});

test("older live path 404 retries only the official XUI live route",async()=>{
  const original=globalThis.fetch;
  let calls=0;
  try{
    const catalog=await applyOwnedLiveCatalog({atualizadoEm:"now",categorias:[],canais:[]},config);
    const stream=catalog.canais[0]!.fontes[0]!;
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      if(calls===1){expect(url.pathname.startsWith("/test-user/test-password/")).toBe(true);return new Response(null,{status:404});}
      expect(url.pathname.startsWith("/live/test-user/test-password/")).toBe(true);
      return new Response(new Uint8Array([0x47,0]),{status:200,headers:{"content-type":"video/mp2t"}});
    }) as typeof fetch;
    const res=await handleOwnedLive(new Request("https://site.example"+stream.url),config);
    expect(res.status).toBe(200);expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0x47,0]);expect(calls).toBe(2);
    calls=0;globalThis.fetch=(async()=>{calls++;return new Response(null,{status:403});}) as typeof fetch;
    expect((await handleOwnedLive(new Request("https://site.example"+stream.url),config)).status).toBe(403);
    expect(calls).toBe(1);
  }finally{globalThis.fetch=original;}
});
