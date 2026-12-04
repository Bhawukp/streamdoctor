// Cloudflare Worker entry for the StreamDoctor proxy (free tier: 100k requests/day).
// Deploy: `npx wrangler deploy` from this folder, then set NEXT_PUBLIC_PROXY_URL in the web app.
import { createRateLimiter, handleProxyRequest } from "../src/lib/proxy/core.js";

const allowRequest = createRateLimiter({ limit: 60, windowMs: 60_000 });

const worker = {
  async fetch(request, env) {
    const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    // Workers can't reach private networks, so no DNS pre-check is needed here.
    return handleProxyRequest(request, { allowRequest, allowedOrigins });
  },
};

export default worker;
