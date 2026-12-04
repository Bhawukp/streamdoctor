import { DRM_SYSTEMS } from "./systems.js";
import { base64ToBytes, bytesToBase64Url, bytesToHex, hexToBytes, utf16le } from "../bytes.js";
import { buildPsshBox, buildWidevinePssh } from "./pssh.js";
import { parseXml, childNamed, childrenNamed } from "../xml.js";

const ROBUSTNESS = {
  widevine: ["HW_SECURE_ALL", "HW_SECURE_DECODE", "HW_SECURE_CRYPTO", "SW_SECURE_DECODE", "SW_SECURE_CRYPTO"],
  playready: ["3000", "2000", "150"],
};
const ROBUSTNESS_LABEL = {
  HW_SECURE_ALL: "L1 (hardware, all)",
  HW_SECURE_DECODE: "L1 (hardware decode)",
  HW_SECURE_CRYPTO: "L2 (hardware crypto)",
  SW_SECURE_DECODE: "L3 (software decode)",
  SW_SECURE_CRYPTO: "L3 (software)",
  3000: "SL3000 (hardware)",
  2000: "SL2000 (software)",
  150: "SL150 (test)",
};
export const robustnessLabel = (r) => ROBUSTNESS_LABEL[r] ?? (r || "default");

function config({ videoCodec, audioCodec, robustness = "", scheme, sessionTypes = ["temporary"] }) {
  const cap = (contentType) => ({ contentType, robustness, ...(scheme ? { encryptionScheme: scheme } : {}) });
  return [
    {
      initDataTypes: ["cenc", "keyids", "sinf", "skd"],
      videoCapabilities: [cap(`video/mp4; codecs="${videoCodec ?? "avc1.42E01E"}"`)],
      audioCapabilities: audioCodec ? [cap(`audio/mp4; codecs="${audioCodec}"`)] : undefined,
      distinctiveIdentifier: "optional",
      persistentState: sessionTypes.includes("persistent-license") ? "required" : "optional",
      sessionTypes,
    },
  ];
}

async function tryAccess(nav, keySystem, opts) {
  try {
    return await nav.requestMediaKeySystemAccess(keySystem, config(opts));
  } catch {
    return null;
  }
}

/**
 * Layer 2: asks this browser's CDMs whether they could play the stream's actual codecs, at which
 * security level, with which encryption scheme, and with which HDCP output protection.
 */
export async function checkBrowserReadiness({ systems, videoCodec, audioCodec, schemes = [], nav = globalThis.navigator }) {
  if (!nav?.requestMediaKeySystemAccess) {
    return { supported: false, reason: "This browser doesn't expose Encrypted Media Extensions (EME). Use HTTPS and a desktop browser.", results: [] };
  }
  const ids = systems.length ? systems : ["widevine", "playready", "fairplay", "clearkey"];
  const results = [];
  for (const id of ids) {
    const sys = DRM_SYSTEMS[id];
    if (!sys?.keySystems.length) continue;
    let keySystem = null;
    let access = null;
    for (const ks of sys.keySystems) {
      access = await tryAccess(nav, ks, { videoCodec, audioCodec });
      if (access) {
        keySystem = ks;
        break;
      }
    }
    if (!access) {
      results.push({ system: id, name: sys.name, keySystem: sys.keySystems[0], supported: false });
      continue;
    }

    const levels = [];
    for (const r of ROBUSTNESS[id] ?? []) {
      levels.push({ robustness: r, label: robustnessLabel(r), ok: Boolean(await tryAccess(nav, keySystem, { videoCodec, audioCodec, robustness: r })) });
    }
    const schemeSupport = {};
    for (const scheme of schemes.length ? schemes : ["cenc", "cbcs"]) {
      schemeSupport[scheme] = Boolean(await tryAccess(nav, keySystem, { videoCodec, audioCodec, scheme }));
    }
    const persistent = Boolean(await tryAccess(nav, keySystem, { videoCodec, audioCodec, sessionTypes: ["persistent-license"] }));
    const hdcp = await checkHdcp(access);

    results.push({
      system: id,
      name: sys.name,
      keySystem,
      supported: true,
      bestRobustness: levels.find((l) => l.ok)?.label ?? "default",
      levels,
      schemes: schemeSupport,
      persistent,
      hdcp,
    });
  }
  return { supported: true, results };
}

async function checkHdcp(access) {
  try {
    const keys = await access.createMediaKeys();
    if (typeof keys.getStatusForPolicy !== "function") return null;
    const out = {};
    for (const v of ["1.0", "1.4", "2.2"]) {
      try {
        out[v] = await keys.getStatusForPolicy({ minHdcpVersion: v });
      } catch {
        out[v] = "unknown";
      }
    }
    return out;
  } catch {
    return null;
  }
}

export function mseCodecSupport(codecs, MS = globalThis.MediaSource) {
  if (!MS?.isTypeSupported) return [];
  return codecs.map((c) => {
    const type = /^(mp4a|ac-3|ec-3|ac-4|opus|flac|alac)/i.test(c) ? "audio" : "video";
    return { codec: c, supported: MS.isTypeSupported(`${type}/mp4; codecs="${c}"`) };
  });
}

/** Picks EME init data for a DRM system: a signalled PSSH if available, otherwise one built from key IDs. */
export function initDataFor(systemId, drm) {
  const sysId = DRM_SYSTEMS[systemId]?.systemId;
  const pssh = drm.psshs.find((p) => p.systemId === sysId);
  if (pssh) return { initDataType: "cenc", initData: base64ToBytes(pssh.base64), origin: `PSSH from ${pssh.source}` };
  const kids = drm.manifestKeyIds.length ? drm.manifestKeyIds : drm.initKeyIds;
  if (!kids.length) return null;
  if (systemId === "widevine") return { initDataType: "cenc", initData: buildWidevinePssh(kids), origin: "built from key IDs" };
  if (systemId === "clearkey") {
    const kidsB64 = kids.map((k) => bytesToBase64Url(hexToBytes(k)));
    return { initDataType: "keyids", initData: new TextEncoder().encode(JSON.stringify({ kids: kidsB64 })), origin: "built from key IDs" };
  }
  return { initDataType: "cenc", initData: buildPsshBox({ systemId: DRM_SYSTEMS.commonPssh.systemId, keyIds: kids }), origin: "common PSSH built from key IDs" };
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
}

/**
 * Layer 3 (part 1): creates a real CDM session and captures the license challenge, proving
 * everything up to the license server call works. The session is returned for the optional send step.
 */
export async function generateLicenseChallenge({ keySystem, initDataType, initData, videoCodec, nav = globalThis.navigator }) {
  const access = await nav.requestMediaKeySystemAccess(keySystem, config({ videoCodec }));
  const mediaKeys = await access.createMediaKeys();
  const session = mediaKeys.createSession("temporary");
  try {
    const message = new Promise((resolve) => session.addEventListener("message", (e) => resolve({ messageType: e.messageType, message: new Uint8Array(e.message) }), { once: true }));
    await withTimeout(session.generateRequest(initDataType, initData), 8000, "The CDM did not accept the init data in time.");
    const first = await withTimeout(message, 8000, "The CDM produced no license request.");
    return { ...first, session, mediaKeys, size: first.message.byteLength };
  } catch (err) {
    session.close().catch(() => {});
    throw err;
  }
}

/** PlayReady CDMs wrap the SOAP challenge and required HTTP headers in a UTF-16 XML envelope. */
export function unwrapPlayReadyMessage(message) {
  const text = utf16le(message);
  if (!text.includes("<PlayReadyKeyMessage")) return { body: message, headers: { "Content-Type": "text/xml; charset=utf-8" } };
  const root = parseXml(text);
  const la = childNamed(root, "LicenseAcquisition");
  const challenge = childNamed(la, "Challenge");
  const body = challenge?.attrs.encoding === "base64encoded" ? base64ToBytes(challenge.text) : new TextEncoder().encode(challenge?.text ?? "");
  const headers = {};
  for (const h of childrenNamed(childNamed(la, "HttpHeaders"), "HttpHeader")) {
    const name = childNamed(h, "name")?.text?.trim();
    const value = childNamed(h, "value")?.text?.trim();
    if (name) headers[name] = value ?? "";
  }
  return { body, headers };
}

/** Parses "Name: value" lines typed by the user. Kept in memory only. */
export function parseHeaderLines(text) {
  const headers = {};
  for (const line of (text ?? "").split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    if (/^[A-Za-z0-9-]+$/.test(name)) headers[name] = line.slice(idx + 1).trim();
  }
  return headers;
}

export function classifyLicenseResponse({ error, status }) {
  if (error) return { kind: "blocked", summary: "The browser couldn't reach the license server, or it doesn't allow requests from this site (CORS)." };
  if (status >= 200 && status < 300) return { kind: "license", summary: "The license server returned a response." };
  if (status === 401 || status === 403) return { kind: "auth", summary: `HTTP ${status}: the server refused the request — usually a missing or expired token/header.` };
  if (status === 400) return { kind: "bad-request", summary: "HTTP 400: the server didn't understand the challenge — wrong DRM system for this URL, or a required header/body wrapper is missing." };
  if (status === 404) return { kind: "not-found", summary: "HTTP 404: wrong license URL or path." };
  if (status >= 500) return { kind: "server-error", summary: `HTTP ${status}: the license server failed. Check its logs; this is often an unknown key ID or a policy error.` };
  return { kind: "other", summary: `Unexpected HTTP ${status}.` };
}

/**
 * Layer 3 (part 2, optional): sends the challenge straight from the browser — never via the
 * StreamDoctor proxy — then hands the response to the CDM to see whether the keys become usable.
 */
export async function sendLicenseRequest({ licenseUrl, challenge, keySystem, userHeaders = {}, session, fetchImpl = (...a) => fetch(...a), now = () => performance.now() }) {
  let body = challenge;
  let headers = { "Content-Type": "application/octet-stream" };
  if (keySystem.startsWith("com.microsoft.playready")) ({ body, headers } = unwrapPlayReadyMessage(challenge));
  if (keySystem === "org.w3.clearkey") headers = { "Content-Type": "application/json" };
  headers = { ...headers, ...userHeaders };

  const started = now();
  let res;
  try {
    res = await fetchImpl(licenseUrl, { method: "POST", body, headers, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
  } catch (err) {
    return { ok: false, ...classifyLicenseResponse({ error: err }), latencyMs: Math.round(now() - started), keySystem };
  }
  const latencyMs = Math.round(now() - started);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const classified = classifyLicenseResponse({ status: res.status });
  const result = { ok: res.ok, ...classified, httpStatus: res.status, latencyMs, size: bytes.byteLength, keySystem };

  if (res.ok && session) {
    try {
      const statuses = new Promise((resolve) => session.addEventListener("keystatuseschange", () => resolve(), { once: true }));
      await session.update(bytes);
      await withTimeout(statuses, 3000, "no key status change").catch(() => {});
      result.keyStatuses = [];
      session.keyStatuses?.forEach((status, keyId) => result.keyStatuses.push({ keyId: bytesToHex(new Uint8Array(keyId.buffer ?? keyId)), status }));
      result.cdmAccepted = true;
    } catch (err) {
      result.cdmAccepted = false;
      result.cdmError = err.message;
    }
  }
  return result;
}

export const KEY_STATUS_HELP = {
  usable: "Key is usable — this device could decrypt the content.",
  "output-restricted": "Key is restricted by output protection — usually HDCP on an external display, or screen capture/virtual display software.",
  "output-downscaled": "Content will play at reduced resolution because output protection isn't met.",
  expired: "The license has already expired — check the license policy's start/expiry times and the device clock.",
  released: "The session released its keys.",
  "status-pending": "The CDM hasn't decided yet.",
  "internal-error": "The CDM rejected the key for an internal reason — often a robustness (security level) mismatch.",
  "usable-in-future": "The key is valid but not yet active (license start time in the future).",
};
