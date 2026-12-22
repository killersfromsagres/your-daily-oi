import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createTvUpdateController, publishedTvDeployment, tvRefreshUrl, tvUpdateRetryAllowed,
  TV_UPDATE_IDLE_MS, TV_UPDATE_POLL_MS, TV_UPDATE_RETRY_MS } from "../src/lib/tv-auto-update";
const current = "11111111-1111-4111-8111-111111111111";
const next = "22222222-2222-4222-8222-222222222222";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
function harness(){
  let time=0, visible=true, safe=true, published:string|null=next, verified=true, canAttempt=true;
  let checks=0, verifications=0, applied:string[]=[];
  const controller=createTvUpdateController({
    deployment:current,now:()=>time,visible:()=>visible,safe:()=>safe,
    published:async()=>{checks++;return published;},
    verify:async()=>{verifications++;return verified;},
    canAttempt:()=>canAttempt,apply:revision=>applied.push(revision)
  });
  return {controller,applied,advance:(ms:number)=>{time+=ms;},
    visible:(v:boolean)=>{visible=v;},safe:(v:boolean)=>{safe=v;},published:(v:string|null)=>{published=v;},
    verified:(v:boolean)=>{verified=v;},canAttempt:(v:boolean)=>{canAttempt=v;},
    counts:()=>[checks,verifications]};
}
describe("Silent hosted TV updates",()=>{
  test("a new real publication refreshes once after idle; no reinstallation",async()=>{
    const h=harness();
    await h.controller.tick();expect(h.applied).toEqual([]);
    h.advance(TV_UPDATE_IDLE_MS);await h.controller.tick();
    expect(h.applied).toEqual([next]);expect(h.counts()).toEqual([1,1]);
    h.advance(TV_UPDATE_POLL_MS);await h.controller.tick();expect(h.applied).toEqual([next]);
  });
  test("current build and unavailable or legacy API never reload",async()=>{
    const h=harness();h.published(current);await h.controller.tick();
    h.advance(TV_UPDATE_POLL_MS);h.published(null);await h.controller.tick();
    expect(h.applied).toEqual([]);expect(h.counts()).toEqual([2,0]);
    expect(publishedTvDeployment({version:"2.9.1"})).toBeNull();
    expect(publishedTvDeployment({deployment:next,protocol:4})).toBeNull();
    expect(publishedTvDeployment({deployment:next,protocol:3})).toBe(next);
  });
  test("remote navigation, search, modal and hidden screen defer update",async()=>{
    const h=harness();await h.controller.tick();
    h.advance(TV_UPDATE_IDLE_MS);h.safe(false);await h.controller.tick();
    h.safe(true);h.controller.activity();await h.controller.tick();expect(h.applied).toEqual([]);
    h.advance(TV_UPDATE_IDLE_MS);h.visible(false);await h.controller.tick();expect(h.applied).toEqual([]);
    h.visible(true);await h.controller.resume();expect(h.applied).toEqual([]);
    h.advance(TV_UPDATE_IDLE_MS);await h.controller.tick();expect(h.applied).toEqual([next]);
  });
  test("never reload until the HTML actually contains the new deployment",async()=>{
    const h=harness();h.verified(false);await h.controller.tick();
    h.advance(TV_UPDATE_IDLE_MS);await h.controller.tick();expect(h.applied).toEqual([]);
    h.verified(true);h.advance(TV_UPDATE_POLL_MS);await h.controller.tick();expect(h.applied).toEqual([next]);
  });
  test("block repeated attempt, preserve query, retry after cooldown",async()=>{
    const h=harness();h.canAttempt(false);await h.controller.tick();
    h.advance(TV_UPDATE_IDLE_MS);await h.controller.tick();expect(h.applied).toEqual([]);
    expect(tvUpdateRetryAllowed(next+".1000",next,1000+TV_UPDATE_RETRY_MS-1)).toBe(false);
    expect(tvUpdateRetryAllowed(next+".1000",next,1000+TV_UPDATE_RETRY_MS)).toBe(true);
    expect(tvUpdateRetryAllowed(current+".1000",next,1001)).toBe(true);
    const url=new URL(tvRefreshUrl("https://zangflix.lovable.app/tv-home?section=sports",next,42));
    expect(url.searchParams.get("section")).toBe("sports");expect(url.searchParams.get("zf-refresh")).toBe(next+".42");
    h.canAttempt(true);await h.controller.tick();expect(h.applied).toEqual([next]);
  });
  test("leaving catalog during pending verification cannot reload playback",async()=>{
    let now=0, applied=false;
    let resolve!:(value:boolean)=>void;
    const c=createTvUpdateController({deployment:current,now:()=>now,visible:()=>true,safe:()=>true,
      published:async()=>next,verify:()=>new Promise(r=>{resolve=r}),canAttempt:()=>true,
      apply:()=>{applied=true;}});
    await c.tick();now=TV_UPDATE_IDLE_MS;const running=c.tick();
    c.stop();resolve(true);await running;expect(applied).toBe(false);
  });
  test("compiled deployment is shared; update code is TV-only and old warning is removed",()=>{
    const home=read("../src/routes/tv-home.tsx"), root=read("../src/routes/__root.tsx");
    expect(home).toContain("installTvAutoUpdate()");expect(home).not.toContain("serverOutdated");
    expect(root).not.toContain("installTvAutoUpdate");
    expect(root).toContain('name: "zf-tv-deployment", content: TV_DEPLOYMENT_ID');
    expect(read("../src/server.ts")).toContain("deployment:TV_DEPLOYMENT_ID");
    expect(read("../vite.config.ts")).toContain("randomUUID()");
    const java=read("../android/app/src/main/java/com/zangflix/app/MainActivity.java");
    expect(java).not.toContain("checkPublishedTvVersion");expect(java).not.toContain("zf-host-version-warning");
    expect(read("../src/styles/tv-cinema-focus.css")).toContain("#zf-host-version-warning { display: none !important; }");
    expect(read("../src/lib/tv-auto-update.ts")).toContain('location.pathname === "/tv-home"');
  });
});
