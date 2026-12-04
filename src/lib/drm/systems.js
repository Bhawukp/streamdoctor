// DRM system IDs from the DASH-IF registry (https://dashif.org/identifiers/content_protection/).
export const DRM_SYSTEMS = {
  widevine: {
    id: "widevine",
    name: "Widevine",
    systemId: "edef8ba979d64acea3c827dcd51d21ed",
    keySystems: ["com.widevine.alpha"],
  },
  playready: {
    id: "playready",
    name: "PlayReady",
    systemId: "9a04f07998404286ab92e65be0885f95",
    keySystems: ["com.microsoft.playready.recommendation", "com.microsoft.playready"],
  },
  fairplay: {
    id: "fairplay",
    name: "FairPlay",
    systemId: "94ce86fb07ff4f43adb893d2fa968ca2",
    keySystems: ["com.apple.fps", "com.apple.fps.1_0"],
  },
  clearkey: {
    id: "clearkey",
    name: "Clear Key",
    systemId: "e2719d58a985b3c9781ab030af78d30e",
    keySystems: ["org.w3.clearkey"],
  },
  commonPssh: {
    id: "commonPssh",
    name: "W3C Common PSSH (Clear Key)",
    systemId: "1077efecc0b24d02ace33c1e52e2fb4b",
    keySystems: ["org.w3.clearkey"],
  },
  primetime: { id: "primetime", name: "Adobe Primetime", systemId: "f239e769efa348509c16a903c6932efb", keySystems: [] },
  marlin: { id: "marlin", name: "Marlin", systemId: "5e629af538da4063897797ffbd9902d4", keySystems: [] },
};

export function systemBySystemId(systemId) {
  return Object.values(DRM_SYSTEMS).find((s) => s.systemId === systemId) ?? null;
}

/** HLS KEYFORMAT values → DRM system. */
export function systemByHlsKeyFormat(keyFormat) {
  const kf = (keyFormat ?? "identity").toLowerCase();
  if (kf === "com.apple.streamingkeydelivery") return DRM_SYSTEMS.fairplay;
  if (kf === "com.microsoft.playready") return DRM_SYSTEMS.playready;
  if (kf.startsWith("urn:uuid:")) return systemBySystemId(kf.slice(9).replace(/-/g, ""));
  return null;
}

export const DASH_MP4_PROTECTION = "urn:mpeg:dash:mp4protection:2011";
