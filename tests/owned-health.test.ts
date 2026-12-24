import { test,expect } from "bun:test";
import { ownedPlaylistHealth } from "../src/server/owned-health";
test("health probe classifies errors and does not disclose credentials or redirects",async()=>{
  const old=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=(async(url:URL)=>{
      calls++;
      if(url.pathname.startsWith("/movie/"))return new Response(null,{status:302,headers:{location:"http://unapproved.example/private"}});
      if(url.pathname.startsWith("/series/"))return new Response(null,{status:200,headers:{"content-type":"video/mp4"}});
      return new Response(null,{status:403});
    }) as typeof fetch;
    const env={ZANG_OWNED_VOD_URL:"http://teleflixhd.club/movie/health-user/health-password/"};
    const health=await ownedPlaylistHealth(env);
    expect(health.configured).toBe(true);
    expect((health.probes as Record<string,{state:string}>).movie?.state).toBe("redirect_not_authorized");
    expect((health.probes as Record<string,{state:string}>).episode?.state).toBe("range_not_supported");
    expect((health.probes as Record<string,{state:string}>).live?.state).toBe("upstream_http_error");
    expect(JSON.stringify(health)).not.toContain("health-password");
    expect(JSON.stringify(health)).not.toContain("unapproved.example");
    await ownedPlaylistHealth(env);
    expect(calls).toBe(3);
  }finally{globalThis.fetch=old;}
});
