import { TV_ACCESS_POLICY } from "./tv-access-policy";

const INSTALL = "__Host-zf-tv-install";
const ACCESS = "__Host-zf-tv-access";
const YEAR = 365 * 24 * 60 * 60;
const WINDOW = 300_000;
const RENEW_BELOW_SECONDS = 90 * 24 * 60 * 60;
const ID = /^[a-f0-9]{32}$/;
const HEX = /^[a-f0-9]{64}$/;
const encoder = new TextEncoder();
type Env = Record<string, unknown>;
type Policy = { active: boolean; generation: number; requireFirstInstallation?: boolean };
// A normal blocking operation never changes the approval generation.
function accessRequired(policy: Policy, configured: boolean) {
  return policy.active || (policy.requireFirstInstallation === true && configured);
}
const attempts = new Map<string, { from: number; count: number }>();
let globalAttempts = { from: 0, count: 0 };

function secret(env: unknown, name: string): string {
  const fromBinding = env && typeof env === "object" ? (env as Env)[name] : undefined;
  if (typeof fromBinding === "string") return fromBinding;
  return typeof process !== "undefined" ? process.env[name] || "" : "";
}
function settings(env: unknown) {
  const pin = secret(env, "ZANGS_TV_PIN");
  const key = secret(env, "ZANGS_TV_SIGNING_KEY");
  return { pin, key, configured: /^\d{6}$/.test(pin) && key.length >= 32 };
}
function cookie(request: Request, name: string) {
  return (request.headers.get("cookie") || "").split(";").map(s => s.trim())
    .find(s => s.startsWith(name + "="))?.slice(name.length + 1) || "";
}
function setCookie(name: string, value: string) {
  return name + "=" + value + "; Path=/; Max-Age=" + YEAR + "; Secure; HttpOnly; SameSite=Strict";
}
function hex(bytes: Uint8Array) {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function randomId() { return hex(crypto.getRandomValues(new Uint8Array(16))); }
function pinMatches(input: string, expected: string) {
  let diff = 0;
  for (let i = 0; i < 6; i++) diff |= input.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
async function signingKey(key: string) {
  return crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function tokenFor(installation: string, key: string, policy: Policy) {
  const expires = Math.floor(Date.now() / 1000) + YEAR;
  const payload = [policy.generation, installation, expires, randomId()].join(".");
  const mac = await crypto.subtle.sign("HMAC", await signingKey(key), encoder.encode(payload));
  return payload + "." + hex(new Uint8Array(mac));
}
async function validToken(request: Request, key: string, policy: Policy): Promise<{expires:number} | null> {
  const installation = cookie(request, INSTALL);
  const parts = cookie(request, ACCESS).split(".");
  if (!ID.test(installation) || parts.length !== 5 || parts[0] !== String(policy.generation) ||
      parts[1] !== installation || !/^\d{10}$/.test(parts[2] || "") ||
      Number(parts[2]) <= Date.now() / 1000 || !ID.test(parts[3] || "") || !HEX.test(parts[4] || "")) return null;
  const signature = new Uint8Array(parts[4]!.match(/../g)!.map(x => parseInt(x, 16)));
  const valid = await crypto.subtle.verify("HMAC", await signingKey(key), signature, encoder.encode(parts.slice(0, 4).join(".")));
  return valid ? {expires:Number(parts[2])} : null;
}
function permittedAttempt(id: string, now: number) {
  if (now - globalAttempts.from >= WINDOW) {
    globalAttempts = { from: now, count: 0 };
    for (const [k, v] of attempts) if (now - v.from >= WINDOW) attempts.delete(k);
  }
  let local = attempts.get(id);
  if (!local || now - local.from >= WINDOW) local = { from: now, count: 0 };
  // Bounded memory; a per-instance global limit also protects against rotating cookies.
  if (globalAttempts.count >= 120 || local.count >= 5 || (!attempts.has(id) && attempts.size >= 1024)) return false;
  globalAttempts.count++;
  local.count++;
  attempts.set(id, local);
  return true;
}
function answer(body: object, status = 200, cookies: string[] = []) {
  const headers = new Headers({"content-type":"application/json; charset=utf-8", "cache-control":"private, no-store, max-age=0", "pragma":"no-cache", "vary":"Cookie, User-Agent"});
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
}
export function isTvProtectedApi(request: Request, url: URL) {
  if (!url.pathname.startsWith("/api/") || ["/api/tv/access", "/api/tv/build", "/api/version"].includes(url.pathname)) return false;
  if ((url.pathname === "/api/tv/featured" || url.pathname === "/api/tv/cards") || url.searchParams.get("tv") === "library") return true;
  if (/ZangFlixTV\//i.test(request.headers.get("user-agent") || "") || ID.test(cookie(request, INSTALL))) return true;
  try {
    const ref = new URL(request.headers.get("referer") || "");
    return ref.origin === url.origin && ["/tv-home", "/tv-live", "/tv-title"].includes(ref.pathname);
  } catch { return false; }
}
export async function checkTvProtection(request: Request, env: unknown, policy: Policy = TV_ACCESS_POLICY): Promise<Response | null> {
  const config = settings(env);
  if (!accessRequired(policy, config.configured)) return null;
  if (!config.configured || !(await validToken(request, config.key, policy))) {
    return answer({error:"Acesso TV bloqueado", code:"TV_ACCESS_REQUIRED"}, 423);
  }
  return null;
}
export async function handleTvAccess(request: Request, env: unknown, policy: Policy = TV_ACCESS_POLICY): Promise<Response> {
  const config = settings(env);
  const existing = cookie(request, INSTALL);
  const installation = ID.test(existing) ? existing : randomId();
  const cookies = ID.test(existing) ? [] : [setCookie(INSTALL, installation)];
  const required = accessRequired(policy, config.configured);
  if (request.method === "GET") {
    const approved = config.configured ? await validToken(request, config.key, policy) : null;
    // Approvals survive normal reblocking and are renewed during continued use.
    if (approved && approved.expires - Math.floor(Date.now()/1000) <= RENEW_BELOW_SECONDS) {
      cookies.push(setCookie(INSTALL, installation), setCookie(ACCESS, await tokenFor(installation, config.key, policy)));
    }
    return answer({locked:required && !approved, configured:config.configured, firstInstallationRequired:policy.requireFirstInstallation === true && config.configured}, 200, cookies);
  }
  if (request.method !== "POST") return answer({error:"Método inválido"},405);
  if (!required) return answer({locked:false},200,cookies);
  if (!config.configured) return answer({locked:true,error:"Bloqueio ainda não configurado. Contate o administrador."},503,cookies);
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") return answer({locked:true,error:"Solicitação inválida"},403);
  if (!ID.test(existing)) return answer({locked:true,error:"Aguarde a identificação do dispositivo e tente novamente."},409,cookies);
  if (!(request.headers.get("content-type") || "").startsWith("application/json") || Number(request.headers.get("content-length") || 0) > 256) return answer({locked:true,error:"Solicitação inválida"},400);
  let input: unknown;
  try {
    const body = await request.text();
    if (body.length > 256) throw Error("size");
    input = (JSON.parse(body) as {pin?:unknown})?.pin;
  } catch { return answer({locked:true,error:"Solicitação inválida"},400); }
  if (typeof input !== "string" || !/^\d{6}$/.test(input)) return answer({locked:true,error:"Digite os seis números."},400);
  if (!permittedAttempt(installation, Date.now())) return answer({locked:true,error:"Muitas tentativas. Aguarde cinco minutos."},429);
  if (!pinMatches(input, config.pin)) return answer({locked:true,error:"Código incorreto. Tente novamente."},403);
  attempts.delete(installation);
  cookies.push(setCookie(INSTALL, installation), setCookie(ACCESS, await tokenFor(installation, config.key, policy)));
  return answer({locked:false},200,cookies);
}