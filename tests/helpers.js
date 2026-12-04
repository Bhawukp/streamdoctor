import { hexToBytes } from "../src/lib/bytes.js";
import { buildWidevinePssh } from "../src/lib/drm/pssh.js";

export const KID = "6e5a1d26275747d78046eaa5d1d34b5a";

// --- Minimal fMP4 init segment builder for tests ---
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const fourcc = (s) => [...s].map((c) => c.charCodeAt(0));
const box = (type, ...payload) => {
  const body = payload.flat();
  return [...u32(body.length + 8), ...fourcc(type), ...body];
};

export function buildInit({ kid = KID, scheme = "cbcs", withPssh = true } = {}) {
  const tenc = box("tenc", [1, 0, 0, 0], [0, 0x19, 1, 0], [...hexToBytes(kid)], [16], new Array(16).fill(7));
  const sinf = box("sinf", box("frma", fourcc("avc1")), box("schm", [0, 0, 0, 0], fourcc(scheme), u32(0x10000)), box("schi", tenc));
  const encv = box("encv", new Array(78).fill(0), sinf);
  const stsd = box("stsd", [0, 0, 0, 0], u32(1), encv);
  const hdlr = box("hdlr", [0, 0, 0, 0], u32(0), fourcc("vide"), new Array(12).fill(0), [0]);
  const trak = box("trak", box("mdia", hdlr, box("minf", box("stbl", stsd))));
  const pssh = withPssh ? [...buildWidevinePssh([kid])] : [];
  return Uint8Array.from([...box("ftyp", fourcc("iso6"), u32(0)), ...box("moov", trak, pssh)]);
}

