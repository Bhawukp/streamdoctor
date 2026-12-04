import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, handleProxyRequest, isBlockedHostname, validateTarget } from "../src/lib/proxy/core.js";

const req = (url, init) => new Request(`https://streamdoctor.test/api/fetch?${new URLSearchParams(url)}`, init);
const okFetch = (body = "#EXTM3U\n", headers = { "content-type": "application/vnd.apple.mpegurl" }) => {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(body, { status: 200, headers });
  };
  impl.calls = calls;
  return impl;
};

test("blocks private, local and metadata hosts (including encoded forms)", () => {
  for (const url of [
    "http://localhost/x.m3u8",
    "http://127.0.0.1/x",
    "http://2130706433/x",
    "http://0x7f.1/x",
    "http://10.1.2.3/x",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.1/x",
    "http://[::1]/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://[fd00::1]/x",
    "http://metadata.google.internal/x",
    "http://printer.local/x",
    "http://intranet/x",
  ]) {
    assert.throws(() => validateTarget(url), (err) => err.status === 403, url);
  }
  assert.equal(isBlockedHostname("cdn.example.com"), false);
});

test("rejects non-http schemes, credentials and odd ports", () => {
  assert.throws(() => validateTarget("file:///etc/passwd"), /http and https/);
  assert.throws(() => validateTarget("https://user:pw@cdn.test/x"), /credentials/);
  assert.throws(() => validateTarget("https://cdn.test:22/x"), /ports/);
  assert.equal(validateTarget("https://cdn.test:8443/x").port, "8443");
});

test("proxies a manifest, retypes it as text and forwards no client headers", async () => {
  const f = okFetch();
  const res = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }, { headers: { Cookie: "s=1", Authorization: "Bearer x" } }), { fetchImpl: f });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "#EXTM3U\n");
  assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
  const sent = f.calls[0].init.headers;
  assert.equal(sent.Cookie, undefined);
  assert.equal(sent.Authorization, undefined);
  assert.equal(f.calls[0].init.redirect, "manual");
});

test("re-validates redirect targets", async () => {
  const impl = async () => new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } });
  const res = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), { fetchImpl: impl });
  assert.equal(res.status, 403);
});

test("refuses hosts that resolve to private addresses (DNS check)", async () => {
  const res = await handleProxyRequest(req({ url: "https://evil.test/a.m3u8" }), { fetchImpl: okFetch(), resolveHost: async () => ["10.0.0.5"] });
  assert.equal(res.status, 403);
  const ok = await handleProxyRequest(req({ url: "https://good.test/a.m3u8" }), { fetchImpl: okFetch(), resolveHost: async () => ["93.184.216.34"] });
  assert.equal(ok.status, 200);
});

test("rejects HTML, wrong content types and oversized bodies", async () => {
  const html = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), { fetchImpl: okFetch("<html>", { "content-type": "text/html" }) });
  assert.equal(html.status, 415);
  const img = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), { fetchImpl: okFetch("x", { "content-type": "image/png" }) });
  assert.equal(img.status, 415);
  const big = new Uint8Array(3 * 1024 * 1024);
  const tooBig = await handleProxyRequest(req({ url: "https://cdn.test/init.mp4", kind: "init" }), { fetchImpl: okFetch(big, { "content-type": "video/mp4" }) });
  assert.equal(tooBig.status, 413);
});

test("only GET, valid ranges for init segments, and rate limiting", async () => {
  const post = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }, { method: "POST", body: "x" }), { fetchImpl: okFetch() });
  assert.equal(post.status, 405);
  const badRange = await handleProxyRequest(req({ url: "https://cdn.test/a.mp4", kind: "init", range: "bytes=0-1,5-9" }), { fetchImpl: okFetch() });
  assert.equal(badRange.status, 400);
  const f = okFetch(new Uint8Array(10), { "content-type": "video/mp4" });
  const ranged = await handleProxyRequest(req({ url: "https://cdn.test/a.mp4", kind: "init", range: "bytes=0-1023" }), { fetchImpl: f });
  assert.equal(ranged.status, 200);
  assert.equal(f.calls[0].init.headers.Range, "bytes=0-1023");

  let t = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => t });
  const run = () => handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), { fetchImpl: okFetch(), allowRequest: limiter });
  assert.equal((await run()).status, 200);
  assert.equal((await run()).status, 200);
  assert.equal((await run()).status, 429);
  t = 1500;
  assert.equal((await run()).status, 200);
});

test("CORS: only allow-listed origins when configured (Worker mode)", async () => {
  const opts = { fetchImpl: okFetch(), allowedOrigins: ["https://streamdoctor.app"] };
  const good = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }, { headers: { Origin: "https://streamdoctor.app" } }), opts);
  assert.equal(good.headers.get("access-control-allow-origin"), "https://streamdoctor.app");
  const bad = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }, { headers: { Origin: "https://evil.test" } }), opts);
  assert.equal(bad.status, 403);
});

test("upstream errors and timeouts map to clear messages", async () => {
  const notFound = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), { fetchImpl: async () => new Response("no", { status: 404 }) });
  assert.equal(notFound.status, 502);
  assert.match((await notFound.json()).error, /HTTP 404/);
  const timeout = await handleProxyRequest(req({ url: "https://cdn.test/a.m3u8" }), {
    fetchImpl: async () => {
      throw new DOMException("t", "TimeoutError");
    },
  });
  assert.equal(timeout.status, 504);
});
