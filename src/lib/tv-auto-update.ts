import { TV_APP_PROTOCOL, TV_DEPLOYMENT_ID } from "./tv-build";

export const TV_UPDATE_POLL_MS = 60_000;
export const TV_UPDATE_IDLE_MS = 15_000;
export const TV_UPDATE_RETRY_MS = 300_000;
const TICK_MS = 5_000;
const ATTEMPT_KEY = "zf-tv-update-attempt";
const REVISION = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function publishedTvDeployment(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as { deployment?: unknown; protocol?: unknown };
  return data.protocol === TV_APP_PROTOCOL && typeof data.deployment === "string" &&
    REVISION.test(data.deployment) ? data.deployment : null;
}

export function tvRefreshUrl(href: string, deployment: string, now: number): string {
  const url = new URL(href);
  url.searchParams.set("zf-refresh", deployment + "." + now);
  return url.href;
}

export function tvUpdateRetryAllowed(attempt: string | null, deployment: string, now: number): boolean {
  if (!attempt) return true;
  const [revision, timestamp] = attempt.split(".");
  const previous = Number(timestamp);
  return revision !== deployment || !Number.isFinite(previous) || now - previous >= TV_UPDATE_RETRY_MS;
}

type UpdateEnvironment = {
  deployment: string;
  now: () => number;
  visible: () => boolean;
  safe: () => boolean;
  published: () => Promise<string | null>;
  verify: (revision: string) => Promise<boolean>;
  canAttempt: (revision: string) => boolean;
  apply: (revision: string) => void;
};

// Independent of browser timers so the update, idle and failure behavior can be tested.
export function createTvUpdateController(env: UpdateEnvironment) {
  let lastActivity = env.now();
  let lastCheck = -Infinity;
  let pending: string | null = null;
  let busy = false;
  let stopped = false;

  const activity = () => { lastActivity = env.now(); };
  const ready = () => !stopped && env.visible() && env.safe() &&
    env.now() - lastActivity >= TV_UPDATE_IDLE_MS;

  async function tick() {
    if (stopped || busy || !env.visible() || !REVISION.test(env.deployment)) return;
    busy = true;
    try {
      const now = env.now();
      if (now - lastCheck >= TV_UPDATE_POLL_MS) {
        lastCheck = now;
        const revision = await env.published();
        pending = revision && REVISION.test(revision) && revision !== env.deployment ? revision : null;
      }
      if (!pending || !ready() || !env.canAttempt(pending)) return;
      const target = pending;
      // Verify the new HTML, not merely a newer API running during a rolling deploy.
      if (!(await env.verify(target))) { pending = null; return; }
      // Navigation, remote input or a dialog might have opened during that request.
      if (!ready()) return;
      pending = null;
      env.apply(target);
      stopped = true;
    } catch {
      // Offline, aborted requests, and unfinished publications must never interrupt the app.
      pending = null;
    } finally {
      busy = false;
    }
  }

  return {
    tick,
    activity,
    resume() {
      activity();
      // Refresh promptly on foreground/online, while avoiding repeated event bursts.
      if (env.now() - lastCheck >= TICK_MS) lastCheck = -Infinity;
      return tick();
    },
    stop() { stopped = true; pending = null; },
  };
}

/** Installed only while the dedicated TV catalog is mounted. */
export function installTvAutoUpdate(): () => void {
  if (!REVISION.test(TV_DEPLOYMENT_ID)) return () => {};
  const lifetime = new AbortController();

  async function fetchFresh(path: string): Promise<Response> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    lifetime.signal.addEventListener("abort", abort, { once: true });
    if (lifetime.signal.aborted) abort();
    const timeout = window.setTimeout(abort, 12_000);
    try {
      // Request body is read here, so the deadline covers both headers and the body.
      const url = new URL(path, window.location.origin);
      url.searchParams.set("zf-tv-check", String(Date.now()));
      const response = await fetch(url.href, {
        signal: controller.signal, cache: "no-store", credentials: "same-origin",
      });
      if (!response.ok) throw new Error("TV update HTTP " + response.status);
      return new Response(await response.text(), {
        status: response.status,
        headers: { "content-type": response.headers.get("content-type") || "" },
      });
    } finally {
      clearTimeout(timeout);
      lifetime.signal.removeEventListener("abort", abort);
    }
  }

  const controller = createTvUpdateController({
    deployment: TV_DEPLOYMENT_ID,
    now: Date.now,
    visible: () => document.visibilityState === "visible",
    safe: () => location.pathname === "/tv-home" &&
      !document.fullscreenElement &&
      !document.querySelector('.zf-ref-search-open, [data-tv-modal="true"], [aria-modal="true"], video') &&
      !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]'),
    published: async () => publishedTvDeployment(await (await fetchFresh("/api/tv/build")).json()),
    verify: async (revision) => {
      const response = await fetchFresh("/tv-home");
      if (!response.headers.get("content-type")?.includes("text/html")) return false;
      const html = new DOMParser().parseFromString(await response.text(), "text/html");
      return html.querySelector('meta[name="zf-tv-deployment"]')?.getAttribute("content") === revision;
    },
    canAttempt: (revision) => {
      let previous: string | null = null;
      try { previous = sessionStorage.getItem(ATTEMPT_KEY); } catch {}
      const urlAttempt = new URL(location.href).searchParams.get("zf-refresh");
      return tvUpdateRetryAllowed(previous, revision, Date.now()) &&
        tvUpdateRetryAllowed(urlAttempt, revision, Date.now());
    },
    apply: (revision) => {
      const now = Date.now();
      try { sessionStorage.setItem(ATTEMPT_KEY, revision + "." + now); } catch {}
      // Preserve storage, history/favorites, and current query; bypass stale HTML caches.
      location.replace(tvRefreshUrl(location.href, revision, now));
    },
  });
  const tick = () => { void controller.tick(); };
  const resume = () => { if (document.visibilityState === "visible") void controller.resume(); };
  const activity = () => controller.activity();
  const events = ["keydown", "pointerdown", "touchstart", "wheel", "click"] as const;
  for (const event of events) document.addEventListener(event, activity, true);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  window.addEventListener("zf-tv-resume", resume);
  const timer = window.setInterval(tick, TICK_MS);
  tick();
  return () => {
    controller.stop();
    lifetime.abort();
    window.clearInterval(timer);
    for (const event of events) document.removeEventListener(event, activity, true);
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("zf-tv-resume", resume);
  };
}
