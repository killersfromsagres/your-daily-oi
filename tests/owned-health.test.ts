import { test,expect } from "bun:test";
import { ownedPlaylistHealth } from "../src/server/owned-health";
test("health probe classifies errors and does not disclose credentials or redirects",async()=>{
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      if(url.pathname==="/player_api.php")return new Response(JSON.stringify({user_info:{auth:1,status:"Active",password:"health-password"}}),{status:200,headers:{"content-type":"application/json"}});
      if(url.pathname.startsWith("/movie/"))return new Response(null,{status:302,headers:{location:"http://unapproved.example/private"}});
      if(url.pathname.startsWith("/series/"))return new Response(null,{status:200,headers:{"content-type":"video/mp4"}});
      return new Response(null,{status:403});
    }) as typeof fetch;
    const env={ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/health-user/health-password/"};
    const health=await ownedPlaylistHealth(env);
    expect(health.configured).toBe(true);
    expect((health as {account?:{state:string}}).account?.state).toBe("account_active");
    expect((health.probes as Record<string,{state:string}>).movie?.state).toBe("redirect_not_authorized");
    expect((health.probes as Record<string,{state:string}>).episode?.state).toBe("range_not_supported");
    expect((health.probes as Record<string,{state:string}>).live?.state).toBe("upstream_http_error");
    expect(JSON.stringify(health)).not.toContain("health-password");
    expect(JSON.stringify(health)).not.toContain("unapproved.example");
    await ownedPlaylistHealth(env);
    expect(calls).toBe(4);
  }finally{globalThis.fetch=old;}
});

test("inactive account stops media probes and retains only a sanitized result",async()=>{
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      expect(url.pathname).toBe("/player_api.php");
      expect(url.searchParams.get("username")).toBe("expired-user");
      return new Response(JSON.stringify({user_info:{auth:0,status:"Expired",password:"expired-secret"}}),{status:200,headers:{"content-type":"application/json"}});
    }) as typeof fetch;
    const health=await ownedPlaylistHealth({ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/expired-user/expired-secret/"});
    expect((health as {account?:{state:string}}).account?.state).toBe("account_authentication_failed");
    expect(health.probes).toEqual({});
    expect(calls).toBe(1);
    expect(JSON.stringify(health)).not.toContain("expired-secret");
  }finally{globalThis.fetch=old;}
});

test("account active with stale paths probes fresh official playlist and explicit live route",async()=>{
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      if(url.pathname==="/player_api.php")return new Response(JSON.stringify({user_info:{auth:1,status:"Active",allowed_output_formats:["ts","m3u8"]},server_info:{url:"teleflixhd.club",port:"80",https_port:"443",server_protocol:"http"}}),{status:200});
      if(url.pathname==="/get.php")return new Response("#EXTM3U\n#EXTINF:-1,Fresh\nhttp://teleflixhd.club/live/fresh-user/fresh-password/456.ts\n",{status:200});
      if(url.pathname.endsWith(".m3u8"))return new Response("#EXTM3U\n#EXT-X-TARGETDURATION:6\n",{status:200});
      if(url.protocol==="https:")return new Response("404 Not Found",{status:404});
      if(url.pathname.startsWith("/live/"))return new Response(null,{status:200,headers:{"content-type":"video/mp2t"}});
      return new Response("404 Not Found",{status:404});
    }) as typeof fetch;
    const health=await ownedPlaylistHealth({ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/fresh-user/fresh-password/"});
    const out=health as {fresh?:{manifest:{state:string};media?:{state:string}};liveAlternative?:{state:string};account?:{server?:{host:string}};httpsTrial?:Record<string,{state:string}>;hlsTrial?:{state:string}};
    expect(out.fresh?.manifest.state).toBe("fresh_playlist_sample_found");
    expect(out.fresh?.media?.state).toBe("media_headers_ok");
    expect(out.liveAlternative?.state).toBe("media_headers_ok");
    expect(out.account?.server?.host).toBe("same");
    expect(JSON.stringify(health)).not.toContain("fresh-password");
    expect(out.httpsTrial?.movie?.state).toBe("upstream_http_error");
    expect(out.hlsTrial?.state).toBe("hls_manifest_ok");
    expect(calls).toBe(9);
  }finally{globalThis.fetch=old;}
});

test("an unrelated advertised server never receives account credentials",async()=>{
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      expect(url.hostname).toBe("teleflixhd.club");
      if(url.pathname==="/player_api.php")return new Response(JSON.stringify({user_info:{auth:1,status:"Active"},server_info:{url:"other-stream.example",server_protocol:"http",port:80}}),{status:200});
      return new Response("404 Not Found",{status:404});
    }) as typeof fetch;
    const health=await ownedPlaylistHealth({ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/other-user/other-password/"});
    const out=health as {account?:{server?:{advertisedHost:string;trustedDomain:boolean}};canonicalTrial?:Record<string,unknown>};
    expect(out.account?.server?.advertisedHost).toBe("other-stream.example");
    expect(out.account?.server?.trustedDomain).toBe(false);
    expect(out.canonicalTrial).toEqual({});
    expect(JSON.stringify(health)).not.toContain("other-password");
    expect(calls).toBe(6);
  }finally{globalThis.fetch=old;}
});
