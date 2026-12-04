export function base64ToBytes(b64) {
  const clean = b64.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export const bytesToBase64Url = (bytes) => bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function hexToBytes(hex) {
  const clean = hex.replace(/[^0-9a-f]/gi, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Normalises any key ID / system ID spelling to 32 lowercase hex chars, or null. */
export function normalizeUuid(value) {
  if (!value) return null;
  const hex = String(value).replace(/^urn:uuid:/i, "").replace(/[{}-]/g, "").trim().toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? hex : null;
}

export function formatUuid(hex) {
  const h = normalizeUuid(hex);
  if (!h) return String(hex);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const fourccToString = (n) => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

export const utf8 = (bytes) => new TextDecoder("utf-8").decode(bytes);

export const utf16le = (bytes) => new TextDecoder("utf-16le").decode(bytes);
