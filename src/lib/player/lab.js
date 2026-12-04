import { throttleDelayMs } from "./shaper.js";
import { normalizeUuid } from "../bytes.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shaka keeps scheme plugins globally, so the active shaper is module state shared with the plugin.
let activeShaper = null;
let sessionStart = 0;
let schemesInstalled = false;

/**
 * When shaping, segment fetches report no progress events. Shaka then feeds the ABR the full
 * response time *including* response-filter delay, so its bandwidth estimate sees the throttled network.
 */
function installThrottlingSchemes(shaka) {
  if (schemesInstalled) return;
  const { NetworkingEngine, HttpFetchPlugin } = shaka.net;
  const plugin = (uri, request, type, progressUpdated, headersReceived, config) => {
    const shaping = activeShaper?.id !== "off" && type === NetworkingEngine.RequestType.SEGMENT;
    return HttpFetchPlugin.parse(uri, request, type, shaping ? () => {} : progressUpdated, headersReceived, config);
  };
  for (const scheme of ["http", "https"]) NetworkingEngine.registerScheme(scheme, plugin, NetworkingEngine.PluginPriority.APPLICATION, true);
  schemesInstalled = true;
}

export function parseClearKeys(text) {
  const keys = {};
  for (const line of (text ?? "").split(/[\n,]+/)) {
    const [kid, key] = line.split(/[:=\s]+/).map((s) => s?.trim()).filter(Boolean);
    const k = normalizeUuid(kid);
    const v = normalizeUuid(key);
    if (k && v) keys[k] = v;
  }
  return keys;
}

/**
 * @param {{ shaka: any, video: HTMLVideoElement, onEvent: Function, onSample: Function }} opts
 */
export async function createPlayerLab({ shaka, video, onEvent, onSample }) {
  shaka.polyfill.installAll();
  if (!shaka.Player.isBrowserSupported()) throw new Error("This browser can't run Shaka Player (Media Source Extensions are missing).");
  installThrottlingSchemes(shaka);

  const player = new shaka.Player();
  await player.attach(video);
  const net = player.getNetworkingEngine();
  const RT = shaka.net.NetworkingEngine.RequestType;
  let licenseHeaders = {};
  let sampler = null;
  let active = false;
  let lastBuffering = null;
  const log = (kind, message, extra = {}) => active && onEvent({ kind, message, at: performance.now(), st: (performance.now() - sessionStart) / 1000, t: video.currentTime, ...extra });

  net.registerRequestFilter((type, request) => {
    if (type === RT.LICENSE) {
      Object.assign(request.headers, licenseHeaders);
      log("license", `License request → ${new URL(request.uris[0]).host}`);
    }
  });
  net.registerResponseFilter(async (type, response) => {
    if (type === RT.LICENSE) log("license", `License response: ${response.data.byteLength.toLocaleString()} bytes in ${Math.round(response.timeMs ?? 0)} ms`);
    if (type !== RT.SEGMENT || !activeShaper || activeShaper.id === "off") return;
    const cap = activeShaper.capAt((performance.now() - sessionStart) / 1000);
    const delay = throttleDelayMs({ bytes: response.data.byteLength, actualMs: response.timeMs ?? 0, capKbps: cap, latencyMs: activeShaper.latencyMs });
    if (delay > 0) await sleep(delay);
  });

  player.addEventListener("error", (e) => log("error", e.detail?.message ?? "Player error", { error: describeError(e.detail) }));
  player.addEventListener("buffering", (e) => {
    if (e.buffering === lastBuffering) return;
    lastBuffering = e.buffering;
    log(e.buffering ? "stall" : "resume", e.buffering ? "Buffering…" : "Playback resumed");
  });
  player.addEventListener("adaptation", () => {
    const v = player.getVariantTracks().find((t) => t.active);
    if (v) log("switch", `Quality → ${v.height ? `${v.height}p` : "audio"} @ ${Math.round(v.bandwidth / 1000)} kbps`, { height: v.height, bandwidth: v.bandwidth });
  });
  player.addEventListener("keystatuschanged", () => {
    const statuses = player.getKeyStatuses();
    const summary = Object.entries(statuses).map(([k, s]) => `${k.slice(0, 8)}…: ${s}`).join(", ");
    if (summary) log("drm", `Key status: ${summary}`, { keyStatuses: statuses });
  });
  player.addEventListener("loaded", () => log("info", `Loaded ${player.isLive() ? "live" : "VOD"} ${player.getManifestType?.() ?? ""} stream`.trim()));
  player.addEventListener("stalldetected", () => log("stall", "Stall detected — Shaka is nudging the playhead"));
  player.addEventListener("gapjumped", () => log("info", "Jumped a gap in the buffered media"));

  function sample() {
    const stats = player.getStats();
    const buffered = player.getBufferedInfo().total;
    const end = buffered.length ? buffered[buffered.length - 1].end : video.currentTime;
    onSample({
      t: (performance.now() - sessionStart) / 1000,
      bufferAhead: Math.max(0, end - video.currentTime),
      estimate: stats.estimatedBandwidth || 0,
      stream: stats.streamBandwidth || 0,
      cap: activeShaper?.id !== "off" ? (activeShaper?.capAt((performance.now() - sessionStart) / 1000) ?? 0) * 1000 : null,
      stats,
      keyStatuses: player.getKeyStatuses(),
    });
  }

  return {
    player,
    async load(url, { shaper, drm = {} } = {}) {
      active = false;
      await player.unload();
      active = true;
      lastBuffering = null;
      activeShaper = shaper ?? null;
      sessionStart = performance.now();
      licenseHeaders = drm.headers ?? {};
      const shaping = shaper && shaper.id !== "off";
      const config = { drm: { servers: {}, clearKeys: {} }, streaming: { bufferingGoal: 30 } };
      // The browser's NetworkInformation reports the real connection, not the simulated one, so when
      // shaping, start ABR from a conservative estimate instead (as a device on that network would).
      if (shaping) config.abr = { useNetworkInformation: false, defaultBandwidthEstimate: Math.min(1_000_000, (shaper.capAt(0) ?? 1000) * 1000 * 0.7) };
      if (drm.mode === "license" && drm.keySystem && drm.licenseUrl) config.drm.servers[drm.keySystem] = drm.licenseUrl;
      if (drm.mode === "clearkey") config.drm.clearKeys = drm.clearKeys ?? {};
      if (drm.mode === "license" && drm.certificateUrl && drm.keySystem) {
        config.drm.advanced = { [drm.keySystem]: { serverCertificateUri: drm.certificateUrl } };
      }
      player.resetConfiguration();
      player.configure(config);
      log("info", `Loading${shaper && shaper.id !== "off" ? ` with network profile "${shaper.id}"` : ""}…`);
      clearInterval(sampler);
      sampler = setInterval(sample, 500);
      const started = performance.now();
      try {
        await player.load(url);
        log("info", `Manifest loaded in ${Math.round(performance.now() - started)} ms`);
        video.play().catch(() => log("info", "Autoplay was blocked — press play"));
      } catch (err) {
        log("error", err?.message ?? `Load failed (code ${err?.code})`, { error: describeError(err) });
        throw err;
      }
    },
    setShaper(shaper) {
      activeShaper = shaper;
      log("info", shaper.id === "off" ? "Network throttling off" : `Network profile → ${shaper.id}`);
    },
    async destroy() {
      active = false;
      clearInterval(sampler);
      activeShaper = null;
      await player.destroy();
    },
  };
}

export function describeError(err) {
  if (!err) return null;
  return { code: err.code, category: err.category, severity: err.severity === 2 ? "critical" : "recoverable", data: safeData(err.data) };
}

function safeData(data) {
  try {
    return (data ?? []).slice(0, 3).map((d) => (typeof d === "object" ? (d?.message ?? d?.code ?? "[object]") : d));
  } catch {
    return [];
  }
}
