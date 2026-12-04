import { DRM_SYSTEMS } from "./systems.js";
import { parsePsshBox, parsePlayReadyObject } from "./pssh.js";

const HLS_METHOD_SCHEME = {
  "SAMPLE-AES": "cbcs",
  "SAMPLE-AES-CTR": "cenc",
  "SAMPLE-AES-CENC": "cenc",
  "AES-128": "aes-128",
};

/**
 * Layer 1 of the DRM checks: everything knowable without a license.
 * @param {object} model normalised manifest model
 * @param {{ mediaPlaylists?: object[], init?: object|null, initError?: string }} extra
 */
export function summarizeDrm(model, { mediaPlaylists = [], init = null, initError } = {}) {
  const lists = model.kind === "media" ? [model] : mediaPlaylists;
  const entries = model.kind === "media" ? [...model.drm.entries] : [...model.drm.entries, ...lists.flatMap((m) => m.drm.entries)];
  const systems = new Map();
  const schemes = new Set();
  const manifestKeyIds = new Set();
  const psshs = [];
  const notes = [];

  const addSystem = (id, source, extra = {}) => {
    if (!id || id === "mp4protection" || id === "identity" || id === "aes128" || id === "unknown") return;
    const sys = DRM_SYSTEMS[id];
    const cur = systems.get(id) ?? { id, name: sys?.name ?? id, sources: new Set(), licenseUrls: new Set(), hasPssh: false };
    cur.sources.add(source);
    if (extra.licenseUrl) cur.licenseUrls.add(extra.licenseUrl);
    if (extra.hasPssh) cur.hasPssh = true;
    systems.set(id, cur);
  };

  for (const e of entries) {
    if (e.keyId) manifestKeyIds.add(e.keyId);
    if (e.scheme) schemes.add(e.scheme);
    if (e.method && HLS_METHOD_SCHEME[e.method]) schemes.add(HLS_METHOD_SCHEME[e.method]);

    let decoded;
    if (e.pssh) {
      try {
        decoded = parsePsshBox(e.pssh);
        psshs.push({ ...decoded, source: `manifest (${e.source})` });
        decoded.allKeyIds.forEach((k) => manifestKeyIds.add(k));
      } catch (err) {
        notes.push(`A PSSH in the manifest could not be decoded: ${err.message}`);
      }
    }
    let licenseUrl = e.licenseUrl;
    if (e.playreadyPro) {
      try {
        const pro = parsePlayReadyObject(e.playreadyPro);
        pro.keyIds.forEach((k) => manifestKeyIds.add(k));
        licenseUrl = licenseUrl ?? pro.licenseUrl;
      } catch (err) {
        notes.push(`A PlayReady header (mspr:pro) could not be decoded: ${err.message}`);
      }
    }
    licenseUrl = licenseUrl ?? decoded?.playready?.licenseUrl;
    addSystem(e.system, e.source, { licenseUrl, hasPssh: Boolean(e.pssh || e.playreadyPro) });
  }

  const initKeyIds = new Set();
  const initSchemes = new Set();
  if (init) {
    for (const p of init.psshs) {
      psshs.push({ ...p, source: "init segment" });
      addSystem(p.system, "init segment pssh", { hasPssh: true, licenseUrl: p.playready?.licenseUrl });
    }
    for (const track of init.tracks) {
      for (const s of track.sampleEntries) {
        if (s.scheme) {
          initSchemes.add(s.scheme);
          schemes.add(s.scheme);
        }
        if (s.tenc?.isProtected) initKeyIds.add(s.tenc.defaultKeyId);
      }
    }
  }

  const aes128 = entries.some((e) => e.method === "AES-128");
  const clearRenditions = findClearRenditions(model, lists);
  const isProtected = systems.size > 0 || schemes.size > 0 || aes128 || initKeyIds.size > 0;

  return {
    protected: isProtected,
    systems: [...systems.values()].map((s) => ({ ...s, sources: [...s.sources], licenseUrls: [...s.licenseUrls] })),
    schemes: [...schemes].filter((s) => s !== "aes-128"),
    initSchemes: [...initSchemes],
    manifestKeyIds: [...manifestKeyIds],
    initKeyIds: [...initKeyIds],
    psshs: psshs.map(({ data, ...rest }) => rest),
    aes128,
    clearRenditions,
    clearLead: findClearLead(lists),
    hlsKeyFormats: [...new Set(entries.filter((e) => e.keyFormat).map((e) => e.keyFormat))],
    hlsMethods: [...new Set(entries.filter((e) => e.method).map((e) => e.method))],
    init: init ? { tracks: init.tracks, errors: init.errors } : null,
    initError,
    notes,
  };
}

function findClearRenditions(model, mediaPlaylists) {
  if (model.format === "dash") {
    const all = [...model.variants.map((v) => ({ ...v, type: "video" })), ...model.audioTracks.map((a) => ({ ...a, type: "audio" }))];
    if (!all.some((r) => r.protected)) return [];
    return all.filter((r) => !r.protected).map((r) => ({ id: r.id, type: r.type }));
  }
  if (!mediaPlaylists.length) return [];
  const protectedFlags = mediaPlaylists.map((m) => m.segments.some((s) => s.key));
  if (!protectedFlags.some(Boolean)) return [];
  return mediaPlaylists.filter((m, i) => !protectedFlags[i] && m.segments.length && m.role !== "text").map((m) => ({ id: m.label ?? m.uri, type: m.role ?? "video" }));
}

/** Seconds of unencrypted segments before the first encrypted one (HLS only). */
function findClearLead(mediaPlaylists) {
  for (const m of mediaPlaylists) {
    const firstKeyed = m.segments.findIndex((s) => s.key);
    if (firstKeyed > 0) return m.segments.slice(0, firstKeyed).reduce((sum, s) => sum + s.duration, 0);
  }
  return null;
}
