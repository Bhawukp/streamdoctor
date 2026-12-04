import { SPECS } from "./engine.js";
import { formatUuid } from "../bytes.js";

export const drmRules = [
  {
    id: "drm-clear-renditions",
    category: "drm",
    severity: "error",
    title: "Some renditions are not encrypted",
    spec: SPECS.cenc,
    fix: "Encrypt every rendition, including the lowest bitrates. Clear audio is sometimes a deliberate choice; clear video almost never is.",
    check: ({ drm }) => {
      const video = drm.clearRenditions.filter((r) => r.type === "video");
      const audio = drm.clearRenditions.filter((r) => r.type === "audio");
      const out = [];
      if (video.length) out.push({ message: `The stream is protected, but ${video.length} video rendition(s) are in the clear: ${video.slice(0, 4).map((r) => r.id).join(", ")}. Anyone can download those without a license.` });
      if (audio.length) out.push({ severity: "warning", message: `Video is encrypted but ${audio.length} audio track(s) are in the clear (${audio.slice(0, 4).map((r) => r.id).join(", ")}). Fine if intentional; otherwise the soundtrack can be ripped without a license.` });
      return out;
    },
  },
  {
    id: "drm-key-id-mismatch",
    category: "drm",
    severity: "error",
    title: "Key IDs in the manifest don't match the init segment",
    spec: SPECS.cenc,
    fix: "Repackage so the manifest's default_KID/PSSH key IDs equal the tenc default_KID in the init segments.",
    check: ({ drm }) => {
      if (!drm.initKeyIds.length || !drm.manifestKeyIds.length) return [];
      const missing = drm.initKeyIds.filter((k) => !drm.manifestKeyIds.includes(k));
      return missing.length
        ? [{ message: `The init segment is encrypted with key ID ${missing.map(formatUuid).join(", ")}, which the manifest never mentions. The license server will issue the wrong key and playback fails with a decode/key error.` }]
        : [];
    },
  },
  {
    id: "drm-default-kid",
    formats: ["dash"],
    category: "drm",
    severity: "warning",
    title: "mp4protection descriptor without cenc:default_KID",
    spec: SPECS.dashIfCp,
    fix: "Add cenc:default_KID to the urn:mpeg:dash:mp4protection:2011 ContentProtection element.",
    check: ({ model }) => {
      const bad = model.drm.entries.filter((e) => e.system === "mp4protection" && !e.keyId);
      return bad.length ? [{ message: `${bad.length} mp4protection descriptor(s) don't state the key ID. Players can't tell which key a track needs before downloading it.` }] : [];
    },
  },
  {
    id: "drm-pssh-location",
    formats: ["dash"],
    category: "drm",
    severity: "warning",
    title: "No PSSH in the manifest",
    spec: SPECS.dashIfCp,
    fix: "Put cenc:pssh (and mspr:pro for PlayReady) in each DRM system's ContentProtection element.",
    check: ({ drm }) => {
      const missing = drm.systems.filter((s) => ["widevine", "playready"].includes(s.id) && !s.sources.some((src) => src.includes("init")) && !s.hasPssh);
      return missing.length
        ? [{ message: `${missing.map((s) => s.name).join(" and ")} ${missing.length > 1 ? "are" : "is"} signalled without any PSSH data${drm.init ? "" : " in the manifest (the init segment wasn't checked)"}. Some Smart TV players only read the manifest PSSH and fail to request a license.` }]
        : [];
    },
  },
  {
    id: "drm-fairplay-scheme",
    category: "drm",
    severity: "error",
    title: "FairPlay needs the cbcs scheme",
    spec: SPECS.appleHls,
    fix: "Package FairPlay streams with SAMPLE-AES (cbcs). Use a single cbcs package for Widevine + PlayReady 4 + FairPlay.",
    check: ({ drm }) =>
      drm.systems.some((s) => s.id === "fairplay") && drm.schemes.includes("cenc") && !drm.schemes.includes("cbcs")
        ? [{ message: "FairPlay is signalled but the content uses the cenc (AES-CTR) scheme. Apple devices only decrypt cbcs, so playback will fail on Safari, iOS and tvOS." }]
        : [],
  },
  {
    id: "drm-scheme-reach",
    category: "drm",
    severity: "info",
    title: "Encryption scheme limits device reach",
    spec: SPECS.cenc,
    fix: "If you must support older Smart TVs and Chromecast devices, keep a cenc package; for Apple + modern devices, cbcs is the common choice.",
    check: ({ drm }) => {
      if (drm.schemes.includes("cbcs") && !drm.schemes.includes("cenc") && drm.systems.some((s) => s.id !== "fairplay")) {
        return [{ message: "Only cbcs is used. That's right for Apple and modern browsers, but some older Smart TVs and PlayReady clients before v4 only support cenc." }];
      }
      return [];
    },
  },
  {
    id: "drm-aes128-not-drm",
    formats: ["hls"],
    category: "drm",
    severity: "info",
    title: "AES-128 is encryption, not DRM",
    spec: SPECS.rfc8216("4.3.2.4"),
    fix: "If the content needs studio-grade protection, use a DRM (Widevine/PlayReady/FairPlay) with a license server. Otherwise protect the key URL with short-lived tokens.",
    check: ({ drm }) =>
      drm.aes128 ? [{ message: "Segments use METHOD=AES-128. The key is fetched over plain HTTP(S), so anyone who can play the stream can copy the key — there's no device binding or output protection." }] : [],
  },
  {
    id: "drm-single-system",
    category: "drm",
    severity: "info",
    title: "Only one DRM system",
    spec: SPECS.dashIfCp,
    fix: "Add the other DRM systems your audience needs (multi-DRM: Widevine + PlayReady + FairPlay) using one CENC package.",
    check: ({ drm }) => {
      const ids = drm.systems.map((s) => s.id).filter((id) => ["widevine", "playready", "fairplay"].includes(id));
      if (ids.length !== 1) return [];
      const gaps = { widevine: "Safari/iOS (FairPlay) and Edge/Xbox hardware DRM (PlayReady)", playready: "Chrome, Firefox and Android (Widevine) and Safari (FairPlay)", fairplay: "Chrome, Firefox, Android (Widevine) and Edge (PlayReady)" };
      return [{ message: `Only ${drm.systems.find((s) => s.id === ids[0]).name} is signalled. Viewers on ${gaps[ids[0]]} won't be able to play.` }];
    },
  },
  {
    id: "drm-clear-lead",
    formats: ["hls"],
    category: "drm",
    severity: "info",
    title: "Clear lead detected",
    spec: SPECS.cenc,
    fix: "This is usually deliberate (faster startup while the license loads). Keep it short, e.g. under 10 seconds.",
    check: ({ drm }) => (drm.clearLead ? [{ message: `The first ${drm.clearLead.toFixed(1)}s play unencrypted before encryption starts.` }] : []),
  },
  {
    id: "drm-init-unreadable",
    category: "drm",
    severity: "info",
    title: "Init segment not checked",
    spec: SPECS.cenc,
    fix: "Enable CORS on the init segment (or use the StreamDoctor proxy) to compare manifest and init-segment key IDs.",
    check: ({ drm }) => (drm.protected && drm.initError ? [{ message: `Couldn't read the init segment (${drm.initError}). Key-ID and scheme checks used the manifest only.` }] : []),
  },
];
