// Typical support, not a guarantee: firmware, hardware and app runtimes vary. The UI says so and
// pairs this table with a live check of the current browser (see drm/eme.js).
import { classifyCodec } from "../codecs.js";

export const TARGETS = [
  { id: "chrome", name: "Chrome (desktop/Android)" },
  { id: "firefox", name: "Firefox" },
  { id: "safari", name: "Safari (macOS/iOS)" },
  { id: "edge", name: "Edge (Windows)" },
  { id: "tizen", name: "Samsung Tizen (2019+)" },
  { id: "webos", name: "LG webOS (4.0+)" },
  { id: "legacyTv", name: "Older Smart TVs (pre-2018)" },
];

const Y = "yes";
const P = "partial";
const N = "no";

const VIDEO = {
  avc: { chrome: Y, firefox: Y, safari: Y, edge: Y, tizen: Y, webos: Y, legacyTv: Y },
  hevc: { chrome: P, firefox: P, safari: Y, edge: P, tizen: Y, webos: Y, legacyTv: P },
  dolbyvision: { chrome: N, firefox: N, safari: P, edge: P, tizen: N, webos: P, legacyTv: N },
  av1: { chrome: Y, firefox: Y, safari: P, edge: P, tizen: P, webos: P, legacyTv: N },
  vp9: { chrome: Y, firefox: Y, safari: P, edge: Y, tizen: Y, webos: Y, legacyTv: P },
};

const AUDIO = {
  aac: { chrome: Y, firefox: Y, safari: Y, edge: Y, tizen: Y, webos: Y, legacyTv: Y },
  mp3: { chrome: Y, firefox: Y, safari: Y, edge: Y, tizen: Y, webos: Y, legacyTv: Y },
  ac3: { chrome: N, firefox: N, safari: Y, edge: P, tizen: Y, webos: Y, legacyTv: Y },
  ec3: { chrome: N, firefox: N, safari: Y, edge: P, tizen: Y, webos: Y, legacyTv: P },
  ac4: { chrome: N, firefox: N, safari: P, edge: N, tizen: P, webos: P, legacyTv: N },
  opus: { chrome: Y, firefox: Y, safari: P, edge: Y, tizen: P, webos: P, legacyTv: N },
  flac: { chrome: Y, firefox: Y, safari: Y, edge: Y, tizen: P, webos: P, legacyTv: N },
};

const DRM = {
  widevine: { chrome: Y, firefox: Y, safari: N, edge: Y, tizen: Y, webos: Y, legacyTv: P },
  playready: { chrome: N, firefox: N, safari: N, edge: Y, tizen: Y, webos: Y, legacyTv: Y },
  fairplay: { chrome: N, firefox: N, safari: Y, edge: N, tizen: N, webos: N, legacyTv: N },
  clearkey: { chrome: Y, firefox: Y, safari: N, edge: Y, tizen: P, webos: P, legacyTv: N },
};

const SCHEME = {
  cenc: { chrome: Y, firefox: Y, safari: N, edge: Y, tizen: Y, webos: Y, legacyTv: Y },
  cbcs: { chrome: Y, firefox: Y, safari: Y, edge: P, tizen: P, webos: P, legacyTv: N },
};

const RANK = { yes: 2, partial: 1, no: 0, unknown: 1 };
const best = (values) => values.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "no");
const worst = (values) => values.reduce((a, b) => (RANK[b] < RANK[a] ? b : a), "yes");

/**
 * A target can play the stream if it supports at least one of the video codecs AND at least
 * one audio codec AND (when protected) at least one signalled DRM system with the scheme used.
 */
export function compatibilityMatrix({ videoCodecs = [], audioCodecs = [], drmSystems = [], schemes = [], aes128 = false }) {
  const rows = TARGETS.map((target) => {
    const reasons = [];
    const parts = [];

    if (videoCodecs.length) {
      const known = videoCodecs.filter((c) => VIDEO[c]);
      const status = known.length ? best(known.map((c) => VIDEO[c][target.id])) : "unknown";
      parts.push(status);
      if (status !== "yes") reasons.push(status === "no" ? `can't decode ${videoCodecs.join("/").toUpperCase()}` : `${known.map((c) => c.toUpperCase()).join("/")} support depends on hardware/version`);
    }
    if (audioCodecs.length) {
      const known = audioCodecs.filter((c) => AUDIO[c]);
      const status = known.length ? best(known.map((c) => AUDIO[c][target.id])) : "unknown";
      parts.push(status);
      if (status !== "yes") reasons.push(status === "no" ? `no ${audioCodecs.join("/").toUpperCase()} audio` : "audio codec support varies");
    }
    const realDrm = drmSystems.filter((s) => DRM[s]);
    if (realDrm.length) {
      const usable = realDrm.map((s) => {
        const sys = DRM[s][target.id];
        // FairPlay implies cbcs; others need a scheme the target supports.
        const sch = s === "fairplay" || !schemes.length ? "yes" : best(schemes.filter((x) => SCHEME[x]).map((x) => SCHEME[x][target.id]));
        return worst([sys, sch]);
      });
      const status = best(usable);
      parts.push(status);
      if (status === "no") reasons.push(`none of ${realDrm.join(", ")} (${schemes.join("/") || "scheme unknown"}) is available`);
      else if (status === "partial") reasons.push("DRM/scheme support depends on model/version");
    } else if (aes128) {
      parts.push("yes");
    }

    const status = parts.length ? worst(parts) : "unknown";
    return { target: target.id, name: target.name, status, reasons };
  });
  return rows;
}

export function codecFamiliesFromModel(model) {
  const video = new Set();
  const audio = new Set();
  for (const v of model.variants) {
    v.codecInfo?.video.forEach((c) => video.add(c.family));
    v.codecInfo?.audio.forEach((c) => audio.add(c.family));
  }
  for (const a of model.audioTracks) {
    if (a.codecInfo) a.codecInfo.audio.forEach((c) => audio.add(c.family));
    else if (a.codecs) audio.add(classifyCodec(a.codecs).family);
  }
  return { videoCodecs: [...video].filter((c) => c !== "unknown"), audioCodecs: [...audio].filter((c) => c !== "unknown") };
}
