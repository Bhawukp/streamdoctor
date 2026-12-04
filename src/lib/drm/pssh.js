import { base64ToBytes, bytesToBase64, bytesToHex, fourccToString, utf16le, utf8, normalizeUuid } from "../bytes.js";
import { parseXml, childNamed, childrenNamed, localName } from "../xml.js";
import { DRM_SYSTEMS, systemBySystemId } from "./systems.js";

/**
 * Decodes a PSSH box (ISO/IEC 23001-7 §8.1). Accepts base64 or bytes.
 * @returns {{ systemId: string, system: string, version: number, keyIds: string[], data: Uint8Array, widevine?: object, playready?: object, base64: string }}
 */
export function parsePsshBox(input) {
  const bytes = typeof input === "string" ? base64ToBytes(input) : input;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 32) throw new Error("PSSH box is too short");
  const size = view.getUint32(0);
  const type = fourccToString(view.getUint32(4));
  if (type !== "pssh") throw new Error(`Expected a 'pssh' box but found '${type}'`);
  if (size > bytes.length) throw new Error("PSSH box size is larger than the data");

  const version = bytes[8];
  const systemId = bytesToHex(bytes.subarray(12, 28));
  let offset = 28;
  const keyIds = [];
  if (version > 0) {
    const count = view.getUint32(offset);
    offset += 4;
    if (offset + count * 16 > size) throw new Error("PSSH key ID count exceeds the box size");
    for (let i = 0; i < count; i++) {
      keyIds.push(bytesToHex(bytes.subarray(offset, offset + 16)));
      offset += 16;
    }
  }
  const dataSize = view.getUint32(offset);
  offset += 4;
  if (offset + dataSize > size) throw new Error("PSSH data size exceeds the box size");
  const data = bytes.subarray(offset, offset + dataSize);

  const system = systemBySystemId(systemId);
  const result = {
    systemId,
    system: system?.id ?? "unknown",
    systemName: system?.name ?? "Unknown system",
    version,
    keyIds,
    data,
    base64: bytesToBase64(bytes.subarray(0, size)),
  };

  try {
    if (systemId === DRM_SYSTEMS.widevine.systemId) {
      result.widevine = parseWidevinePsshData(data);
    } else if (systemId === DRM_SYSTEMS.playready.systemId) {
      result.playready = parsePlayReadyObject(data);
    }
  } catch (err) {
    result.dataError = err.message;
  }

  const embedded = result.widevine?.keyIds ?? result.playready?.keyIds ?? [];
  result.allKeyIds = [...new Set([...keyIds, ...embedded])];
  return result;
}

/** Splits concatenated PSSH boxes (as found in a moov box or a cenc:pssh with several boxes). */
export function splitPsshBoxes(bytes) {
  const boxes = [];
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const size = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0);
    if (size < 8 || offset + size > bytes.length) break;
    boxes.push(bytes.subarray(offset, offset + size));
    offset += size;
  }
  return boxes;
}

// WidevinePsshData protobuf: 1 algorithm, 2 key_id (repeated), 3 provider, 4 content_id, 6 policy, 9 protection_scheme.
export function parseWidevinePsshData(data) {
  const out = { keyIds: [] };
  for (const field of readProtobuf(data)) {
    switch (field.number) {
      case 1:
        out.algorithm = field.value === 1 ? "AESCTR" : field.value === 0 ? "UNENCRYPTED" : String(field.value);
        break;
      case 2:
        if (field.bytes.length === 16) out.keyIds.push(bytesToHex(field.bytes));
        break;
      case 3:
        out.provider = utf8(field.bytes);
        break;
      case 4:
        out.contentId = printableOrHex(field.bytes);
        break;
      case 6:
        out.policy = utf8(field.bytes);
        break;
      case 9:
        out.protectionScheme = fourccToString(field.value);
        break;
    }
  }
  return out;
}

function printableOrHex(bytes) {
  const text = utf8(bytes);
  return /^[\x20-\x7e]+$/.test(text) ? text : bytesToHex(bytes);
}

function* readProtobuf(bytes) {
  let i = 0;
  const varint = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (i >= bytes.length) throw new Error("Truncated protobuf varint");
      const b = bytes[i++];
      result += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return result;
      shift += 7;
      if (shift > 49) throw new Error("Protobuf varint too long");
    }
  };
  while (i < bytes.length) {
    const key = varint();
    const number = Math.floor(key / 8);
    const wireType = key & 7;
    if (wireType === 0) {
      yield { number, value: varint() };
    } else if (wireType === 2) {
      const len = varint();
      if (i + len > bytes.length) throw new Error("Truncated protobuf field");
      yield { number, bytes: bytes.subarray(i, i + len) };
      i += len;
    } else if (wireType === 5) {
      i += 4;
    } else if (wireType === 1) {
      i += 8;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wireType}`);
    }
  }
}

/** PlayReady Object (little-endian): length, record count, then records; type 1 is the UTF-16 WRM header. */
export function parsePlayReadyObject(input) {
  const bytes = typeof input === "string" ? base64ToBytes(input) : input;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6) throw new Error("PlayReady object is too short");
  const count = view.getUint16(4, true);
  let offset = 6;
  for (let r = 0; r < count && offset + 4 <= bytes.length; r++) {
    const type = view.getUint16(offset, true);
    const len = view.getUint16(offset + 2, true);
    offset += 4;
    if (type === 1) return parsePlayReadyHeader(utf16le(bytes.subarray(offset, offset + len)));
    offset += len;
  }
  throw new Error("PlayReady object has no rights-management header");
}

export function parsePlayReadyHeader(xml) {
  const root = parseXml(xml);
  const data = childNamed(root, "DATA");
  const keyIds = [];
  const pushKid = (b64) => {
    if (!b64) return;
    try {
      keyIds.push(playReadyKidToUuid(base64ToBytes(b64.trim())));
    } catch {
      // Ignore malformed KIDs; the rule engine reports missing ones.
    }
  };

  pushKid(childNamed(data, "KID")?.text);
  const protectInfo = childNamed(data, "PROTECTINFO");
  for (const kid of collect(protectInfo, "KID")) pushKid(kid.attrs.VALUE ?? kid.text);
  for (const kid of collect(childNamed(data, "KIDS"), "KID")) pushKid(kid.attrs.VALUE ?? kid.text);

  const algId = childNamed(protectInfo, "ALGID")?.text?.trim() ?? collect(protectInfo, "KID")[0]?.attrs.ALGID;
  return {
    version: root.attrs.version,
    keyIds: [...new Set(keyIds)],
    licenseUrl: childNamed(data, "LA_URL")?.text?.trim() || undefined,
    algorithm: algId,
    customAttributes: childNamed(data, "CUSTOMATTRIBUTES") ? true : undefined,
  };
}

function collect(el, name) {
  if (!el) return [];
  const out = [];
  for (const c of el.children) {
    if (localName(c.name) === name) out.push(c);
    out.push(...collect(c, name));
  }
  return out;
}

/** PlayReady stores GUIDs with the first three fields little-endian. */
export function playReadyKidToUuid(bytes) {
  if (bytes.length !== 16) throw new Error("PlayReady KID must be 16 bytes");
  const b = Array.from(bytes);
  const swapped = [b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.slice(8)];
  return bytesToHex(Uint8Array.from(swapped));
}

/** Builds a PSSH box. Used to create EME init data from key IDs when a stream signals none. */
export function buildPsshBox({ systemId, keyIds = [], data = new Uint8Array(0), version = keyIds.length ? 1 : 0 }) {
  const sys = normalizeUuid(systemId);
  const kidBytes = version > 0 ? keyIds.length * 16 + 4 : 0;
  const size = 32 + kidBytes + data.length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, size);
  out.set([0x70, 0x73, 0x73, 0x68], 4);
  out[8] = version;
  out.set(hexPairs(sys), 12);
  let offset = 28;
  if (version > 0) {
    view.setUint32(offset, keyIds.length);
    offset += 4;
    for (const kid of keyIds) {
      out.set(hexPairs(normalizeUuid(kid)), offset);
      offset += 16;
    }
  }
  view.setUint32(offset, data.length);
  out.set(data, offset + 4);
  return out;
}

/** Widevine PSSH whose protobuf payload lists the key IDs (field 2). */
export function buildWidevinePssh(keyIds) {
  const parts = [];
  for (const kid of keyIds) parts.push(0x12, 0x10, ...hexPairs(normalizeUuid(kid)));
  return buildPsshBox({ systemId: DRM_SYSTEMS.widevine.systemId, data: Uint8Array.from(parts), version: 0 });
}

/** PlayReady Object with a v4.3 WRM header (UTF-16LE). Used for samples and tests. */
export function buildPlayReadyObject(keyIds, licenseUrl) {
  const kidXml = keyIds
    .map((kid) => {
      const b = hexPairs(normalizeUuid(kid));
      const guid = Uint8Array.from([b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.slice(8)]);
      return `<KID ALGID="AESCTR" VALUE="${bytesToBase64(guid)}"></KID>`;
    })
    .join("");
  const xml = `<WRMHEADER xmlns="http://schemas.microsoft.com/DRM/2007/03/PlayReadyHeader" version="4.3.0.0"><DATA><PROTECTINFO><KIDS>${kidXml}</KIDS></PROTECTINFO>${licenseUrl ? `<LA_URL>${licenseUrl}</LA_URL>` : ""}</DATA></WRMHEADER>`;
  const header = new Uint8Array(xml.length * 2);
  for (let i = 0; i < xml.length; i++) {
    header[i * 2] = xml.charCodeAt(i) & 255;
    header[i * 2 + 1] = xml.charCodeAt(i) >> 8;
  }
  const out = new Uint8Array(10 + header.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, true);
  view.setUint16(4, 1, true);
  view.setUint16(6, 1, true);
  view.setUint16(8, header.length, true);
  out.set(header, 10);
  return out;
}

function hexPairs(hex) {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
