// Shared, runtime-agnostic manifest/init-segment proxy (Next.js route handler and Cloudflare Worker).
// Security model: only public http(s) hosts, GET only, no credentials forwarded, strict size/time
// limits, manifest/init content only, response re-typed so it can never render as HTML, no logging.

export const LIMITS = {
  manifest: { maxBytes: 5 * 1024 * 1024, types: ["mpegurl", "dash+xml", "mpd", "xml", "text/plain", "octet-stream", "binary/", "application/vnd.apple", "application/x-mpegurl"] },
  init: { maxBytes: 2 * 1024 * 1024, types: ["mp4", "octet-stream", "binary/", "iso.segment", "video/", "audio/"] },
};
export const TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

export class ProxyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ipv4ToInt(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

const PRIVATE_V4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

export function isPrivateIPv4(ip) {
  const n = ipv4ToInt(ip);
  if (n === null) return false;
  return PRIVATE_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (base & mask);
  });
}

export function isPrivateIPv6(ip) {
  const addr = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (addr === "::" || addr === "::1") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (mapped) return isPrivateIPv4(mapped[1]);
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(addr);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return isPrivateIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = parseInt(addr.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xff00) === 0xff00 || // multicast
    addr.startsWith("64:ff9b:") || // NAT64 can reach private v4
    addr.startsWith("2001:db8:") ||
    addr.startsWith("::")
  );
}

export function isBlockedHostname(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) return true;
  if (host === "metadata.google.internal" || host === "metadata") return true;
  if (host.startsWith("[") || host.includes(":")) return isPrivateIPv6(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateIPv4(host);
  if (!host.includes(".")) return true;
  return false;
}

/** Validates a target URL. The WHATWG parser already normalises tricks like http://2130706433/ to 127.0.0.1. */
export function validateTarget(raw) {
  let target;
  try {
    target = new URL(raw);
  } catch {
    throw new ProxyError(400, "That is not a valid URL.");
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") throw new ProxyError(400, "Only http and https URLs can be fetched.");
  if (target.username || target.password) throw new ProxyError(400, "URLs with embedded credentials are not proxied.");
  if (!ALLOWED_PORTS.has(target.port)) throw new ProxyError(400, "Only standard web ports (80, 443, 8080, 8443) are allowed.");
  if (isBlockedHostname(target.hostname)) throw new ProxyError(403, "Private, local and internal addresses can't be fetched through the proxy.");
  return target;
}

const RANGE_RE = /^bytes=\d{1,12}-\d{0,12}$/;

/** Very small fixed-window limiter. Per instance only; production should add platform rate limiting. */
export function createRateLimiter({ limit = 60, windowMs = 60_000, now = () => Date.now() } = {}) {
  const hits = new Map();
  return (key) => {
    const t = now();
    const entry = hits.get(key);
    if (!entry || t - entry.start >= windowMs) {
      hits.set(key, { start: t, count: 1 });
      if (hits.size > 10_000) hits.clear();
      return true;
    }
    entry.count++;
    return entry.count <= limit;
  };
}

/**
 * @param {Request} request
 * @param {{ fetchImpl?: typeof fetch, resolveHost?: (host: string) => Promise<string[]>, allowRequest?: (key: string) => boolean, allowedOrigins?: string[] }} options
 */
export async function handleProxyRequest(request, options = {}) {
  const { fetchImpl = fetch, resolveHost, allowRequest, allowedOrigins } = options;
  const origin = request.headers.get("origin");
  const corsHeaders = corsFor(origin, allowedOrigins);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...corsHeaders, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "600" } });
  try {
    if (request.method !== "GET") throw new ProxyError(405, "Only GET is supported.");
    if (allowedOrigins && origin && !corsHeaders["Access-Control-Allow-Origin"]) throw new ProxyError(403, "This origin may not use the proxy.");
    const clientKey = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anonymous";
    if (allowRequest && !allowRequest(clientKey)) throw new ProxyError(429, "Too many requests — please wait a minute.");

    const params = new URL(request.url).searchParams;
    const kind = params.get("kind") === "init" ? "init" : "manifest";
    const range = params.get("range");
    if (range && (kind !== "init" || !RANGE_RE.test(range))) throw new ProxyError(400, "Invalid byte range.");

    let target = validateTarget(params.get("url") ?? "");
    let upstream;
    for (let hop = 0; ; hop++) {
      if (resolveHost) await assertPublicDns(target.hostname, resolveHost);
      upstream = await fetchImpl(target.href, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": "StreamDoctor/0.1 (+https://github.com/Bhawukp/streamdoctor)", Accept: "*/*", ...(range ? { Range: range } : {}) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get("location")) {
        if (hop >= MAX_REDIRECTS) throw new ProxyError(502, "Too many redirects.");
        await upstream.body?.cancel();
        target = validateTarget(new URL(upstream.headers.get("location"), target).href);
        continue;
      }
      break;
    }

    if (!upstream.ok) {
      await upstream.body?.cancel();
      throw new ProxyError(502, `The stream server answered HTTP ${upstream.status}.`);
    }
    const limits = LIMITS[kind];
    const type = (upstream.headers.get("content-type") ?? "").toLowerCase();
    if (type.includes("text/html")) throw new ProxyError(415, "The server returned an HTML page, not a manifest (often a login or error page).");
    if (type && !limits.types.some((t) => type.includes(t))) throw new ProxyError(415, `Unexpected content type "${type.split(";")[0]}" for a ${kind === "init" ? "segment" : "manifest"}.`);
    const declared = Number(upstream.headers.get("content-length") ?? 0);
    if (declared > limits.maxBytes) throw new ProxyError(413, `The ${kind} is larger than ${limits.maxBytes / 1024 / 1024} MB.`);

    const body = await readLimited(upstream.body, limits.maxBytes);
    return new Response(body, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": kind === "init" ? "application/octet-stream" : "text/plain; charset=utf-8",
        "X-Final-Url": target.href,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (err) {
    const status = err instanceof ProxyError ? err.status : err?.name === "TimeoutError" ? 504 : 502;
    const message = err instanceof ProxyError ? err.message : err?.name === "TimeoutError" ? "The stream server took too long to answer." : "Couldn't reach the stream server.";
    return Response.json({ error: message }, { status, headers: { ...corsHeaders, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
}

async function assertPublicDns(hostname, resolveHost) {
  if (/^[\d.]+$/.test(hostname) || hostname.startsWith("[")) return;
  let addresses;
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new ProxyError(502, "The stream host could not be resolved.");
  }
  if (!addresses.length || addresses.some((a) => (a.includes(":") ? isPrivateIPv6(a) : isPrivateIPv4(a)))) {
    throw new ProxyError(403, "That host resolves to a private address and can't be fetched through the proxy.");
  }
}

async function readLimited(stream, maxBytes) {
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ProxyError(413, `The response is larger than ${maxBytes / 1024 / 1024} MB.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function corsFor(origin, allowedOrigins) {
  if (!allowedOrigins) return {};
  if (origin && (allowedOrigins.includes("*") || allowedOrigins.includes(origin))) {
    return { "Access-Control-Allow-Origin": origin, "Access-Control-Expose-Headers": "X-Final-Url", Vary: "Origin" };
  }
  return { Vary: "Origin" };
}
