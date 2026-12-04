export class FetchError extends Error {
  constructor(message, { status, via } = {}) {
    super(message);
    this.status = status;
    this.via = via;
  }
}

/**
 * Browser fetcher: direct request first (nothing leaves the user's browser), proxy only when the
 * browser blocks it (CORS, mixed content). HTTP errors from the stream server are not retried.
 */
export function createFetcher({ proxyBase = "/api/fetch", fetchImpl = (...a) => fetch(...a), useProxy = true } = {}) {
  async function direct(url, { range } = {}) {
    try {
      const res = await fetchImpl(url, { mode: "cors", credentials: "omit", headers: range ? { Range: range } : undefined });
      return { res };
    } catch {
      // TypeError here means the browser blocked the request (CORS, mixed content, network).
      return {};
    }
  }

  async function viaProxy(url, kind, range) {
    if (!useProxy) throw new FetchError("The browser blocked the request (CORS or mixed content) and the proxy is disabled.", { via: "direct" });
    const qs = new URLSearchParams({ url, kind });
    if (range) qs.set("range", range);
    const res = await fetchImpl(`${proxyBase}?${qs}`);
    if (!res.ok) {
      let message = `Proxy error (HTTP ${res.status})`;
      try {
        message = (await res.json()).error ?? message;
      } catch {
        // Non-JSON error body; keep the generic message.
      }
      throw new FetchError(message, { status: res.status, via: "proxy" });
    }
    return res;
  }

  return {
    async text(url, { kind = "manifest" } = {}) {
      const { res } = await direct(url);
      if (res) {
        if (!res.ok) throw new FetchError(`The stream server answered HTTP ${res.status} for ${shortUrl(url)}.`, { status: res.status, via: "direct" });
        return { text: await res.text(), via: "direct", finalUrl: res.url || url };
      }
      const proxied = await viaProxy(url, kind);
      return { text: await proxied.text(), via: "proxy", finalUrl: proxied.headers.get("X-Final-Url") ?? url };
    },
    async bytes(url, { kind = "init", range } = {}) {
      const { res } = await direct(url, { range });
      if (res) {
        if (!res.ok) throw new FetchError(`HTTP ${res.status} for ${shortUrl(url)}`, { status: res.status, via: "direct" });
        return { bytes: new Uint8Array(await res.arrayBuffer()), via: "direct" };
      }
      const proxied = await viaProxy(url, kind, range);
      return { bytes: new Uint8Array(await proxied.arrayBuffer()), via: "proxy" };
    },
  };
}

export function shortUrl(url) {
  try {
    const u = new URL(url);
    const file = u.pathname.split("/").filter(Boolean).pop() ?? "";
    return `${u.host}/…/${file}`;
  } catch {
    return url;
  }
}
