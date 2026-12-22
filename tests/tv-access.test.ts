import { describe, expect, test } from "bun:test";
import { handleTvAccess, checkTvProtection, isTvProtectedApi } from "../src/server/tv-access";
const origin = "https://example.test";
const url = origin + "/api/tv/access";
// Fixture values only. Production values never belong in Git.
const env = { ZANGS_TV_PIN:"804217", ZANGS_TV_SIGNING_KEY:"unit-test-random-key-not-for-production-0123456789" };
const enabled = { active:true,generation:1 };
const disabled = { active:false,generation:0 };
function req(cookie="", pin?:string) {
  return new Request(url, { method:pin===undefined?"GET":"POST", headers:{cookie,origin,"content-type":"application/json"},...(pin===undefined?{}:{body:JSON.stringify({pin})}) });
}
const cookies = (r:Response) => r.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
describe("Zangs TV access", () => {
  test("disabled by default; absent secrets never lock inactive clients", async()=>{
    const r = await handleTvAccess(req(), {}, disabled);
    expect(await r.json()).toEqual({locked:false,configured:false,firstInstallationRequired:false});
    expect(await checkTvProtection(req(),{},disabled)).toBeNull();
  });
  test("individual authorization, signature verification and explicit emergency revocation", async()=>{
    const a=await handleTvAccess(req(),env,enabled), b=await handleTvAccess(req(),env,enabled);
    const ca=cookies(a), cb=cookies(b);
    expect((await a.json()).locked).toBe(true);
    expect(ca).not.toBe(cb);
    expect((await checkTvProtection(req(ca),env,enabled))?.status).toBe(423);
    expect((await handleTvAccess(req(ca,"000001"),env,enabled)).status).toBe(403);
    const unlock=await handleTvAccess(req(ca,env.ZANGS_TV_PIN),env,enabled);
    expect(unlock.status).toBe(200);
    const session=cookies(unlock);
    expect((await (await handleTvAccess(req(session),env,enabled)).json()).locked).toBe(false);
    expect(await checkTvProtection(req(session),env,enabled)).toBeNull();
    expect((await checkTvProtection(req(cb),env,enabled))?.status).toBe(423);
    expect((await checkTvProtection(req(session.replace(/.$/,"!")),env,enabled))?.status).toBe(423);
    expect((await checkTvProtection(req(session),env,{active:true,generation:2}))?.status).toBe(423);
    expect((await checkTvProtection(req(session),{},enabled))?.status).toBe(423);
    expect(unlock.headers.get("cache-control")).toContain("no-store");
    expect(unlock.headers.get("set-cookie")).toContain("HttpOnly");
  });
  test("mandatory enrollment, approved installations survive reblocking, reinstall requires PIN", async()=>{
    const enrollment = {active:false,generation:0,requireFirstInstallation:true};
    const again = {...enrollment,active:true};
    const unconfigured=await handleTvAccess(req(),{},enrollment);
    expect(await unconfigured.json()).toEqual({locked:false,configured:false,firstInstallationRequired:false});
    const first=await handleTvAccess(req(),env,enrollment);
    expect(await first.json()).toEqual({locked:true,configured:true,firstInstallationRequired:true});
    const original=cookies(first);
    const unlocked=await handleTvAccess(req(original,env.ZANGS_TV_PIN),env,enrollment);
    const approved=cookies(unlocked);
    expect((await (await handleTvAccess(req(approved),env,again)).json()).locked).toBe(false);
    expect(await checkTvProtection(req(approved),env,again)).toBeNull();
    // Uninstall clears the installation's private cookie jar. Even a copied
    // authorization cookie without its original installation cannot work.
    const reinstall=await handleTvAccess(req(),env,enrollment);
    const fresh=cookies(reinstall);
    expect(fresh).not.toBe(original);
    expect((await reinstall.json()).locked).toBe(true);
    expect((await checkTvProtection(req(fresh),env,again))?.status).toBe(423);
    const onlyAccess=approved.split("; ").find(c=>c.startsWith("__Host-zf-tv-access="))!;
    expect((await checkTvProtection(req(fresh+"; "+onlyAccess),env,again))?.status).toBe(423);
  });
  test("rolling authorization renews during continued use", async()=>{
    const policy={active:true,generation:0,requireFirstInstallation:true};
    const start=await handleTvAccess(req(),env,policy);
    const approved=cookies(await handleTvAccess(req(cookies(start),env.ZANGS_TV_PIN),env,policy));
    const realNow=Date.now;
    const now=realNow();
    try {
      Date.now=()=>now+300*86400000;
      const refresh=await handleTvAccess(req(approved),env,policy);
      expect((await refresh.json()).locked).toBe(false);
      const renewed=cookies(refresh);
      expect(renewed).not.toBe(approved);
      Date.now=()=>now+370*86400000;
      expect(await checkTvProtection(req(renewed),env,policy)).toBeNull();
      expect((await checkTvProtection(req(approved),env,policy))?.status).toBe(423);
    } finally { Date.now=realNow; }
  });
  test("rate limit and rejection of unconfigured active lock", async()=>{
    const setup=await handleTvAccess(req(),env,enabled);
    const c=cookies(setup);
    for(let i=0;i<5;i++) expect((await handleTvAccess(req(c,"000001"),env,enabled)).status).toBe(403);
    expect((await handleTvAccess(req(c,env.ZANGS_TV_PIN),env,enabled)).status).toBe(429);
    expect((await handleTvAccess(req(c,env.ZANGS_TV_PIN),{},enabled)).status).toBe(503);
  });
  test("ordinary web is not TV; Android TV and dedicated catalog are protected",()=>{
    const web=new Request(origin+"/api/canais");
    expect(isTvProtectedApi(web,new URL(web.url))).toBe(false);
    const tv=new Request(web.url,{headers:{"user-agent":"Mozilla ZangFlixTV/2.9.3"}});
    expect(isTvProtectedApi(tv,new URL(tv.url))).toBe(true);
    const catalog=new Request(origin+"/api/catalogo?tv=library");
    expect(isTvProtectedApi(catalog,new URL(catalog.url))).toBe(true);
  });
});
