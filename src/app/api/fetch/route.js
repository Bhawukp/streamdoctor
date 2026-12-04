import { lookup } from "node:dns/promises";
import { createRateLimiter, handleProxyRequest } from "@/lib/proxy/core.js";

const allowRequest = createRateLimiter({ limit: 60, windowMs: 60_000 });

async function resolveHost(hostname) {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

export async function GET(request) {
  // Only the StreamDoctor UI may use this endpoint from a browser; other sites get no CORS access anyway.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    return Response.json({ error: "Cross-origin use of the proxy is not allowed." }, { status: 403 });
  }
  return handleProxyRequest(request, { resolveHost, allowRequest });
}
