import { test } from "node:test";
import assert from "node:assert/strict";
import { forgetMovieSources, getMovieSources, peekMovieSources } from "./movie-sources-client.ts";

test("detail and watch share a pending request and reuse a fresh result", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let finish!: (response: Response) => void;
  const source = { url: "https://example.test/movie.mp4", audio: "dub" };
  globalThis.fetch = (() => {
    calls++;
    return new Promise<Response>(resolve => { finish = resolve; });
  }) as typeof fetch;
  try {
    const detail = getMovieSources("shared-test");
    const watch = getMovieSources("shared-test");
    assert.equal(detail, watch);
    assert.equal(calls, 1);
    finish(Response.json({ sources: [source] }));
    assert.deepEqual(await watch, [source]);
    assert.deepEqual(peekMovieSources("shared-test"), [source]);
    assert.deepEqual(await getMovieSources("shared-test"), [source]);
    assert.equal(calls, 1);
    assert.equal(peekMovieSources("other-test"), undefined);
    forgetMovieSources("shared-test");
    assert.equal(peekMovieSources("shared-test"), undefined);
  } finally {
    globalThis.fetch = original;
  }
});

test("errors and empty responses can be retried without clearing browser data", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    if (calls === 2) return Response.json({ sources: [] });
    return Response.json({ sources: [{ url: "https://example.test/movie.mp4", audio: "dub" }] });
  }) as typeof fetch;
  try {
    await assert.rejects(getMovieSources("retry-test"), /503/);
    assert.deepEqual(await getMovieSources("retry-test"), []);
    assert.equal(peekMovieSources("retry-test"), undefined);
    assert.equal((await getMovieSources("retry-test")).length, 1);
    assert.equal(calls, 3);
  } finally {
    forgetMovieSources("retry-test");
    globalThis.fetch = original;
  }
});

test("resolved links expire instead of accumulating in the cache", async () => {
  const original = globalThis.fetch;
  const now = Date.now;
  let clock = now();
  Date.now = () => clock;
  globalThis.fetch = (async () => Response.json({ sources: [{ url: "https://example.test/movie.mp4", audio: "dub" }] })) as typeof fetch;
  try {
    await getMovieSources("expiry-test");
    assert.ok(peekMovieSources("expiry-test"));
    clock += 25_001;
    assert.equal(peekMovieSources("expiry-test"), undefined);
  } finally {
    Date.now = now;
    globalThis.fetch = original;
    forgetMovieSources("expiry-test");
  }
});
