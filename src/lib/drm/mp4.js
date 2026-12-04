import { bytesToHex, fourccToString } from "../bytes.js";
import { parsePsshBox } from "./pssh.js";

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "sinf", "schi", "mvex", "edts", "dinf"]);

function* boxes(bytes, start, end) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = fourccToString(view.getUint32(offset + 4));
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(view.getBigUint64(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) return;
    yield { type, start: offset, end: offset + size, body: offset + header };
    offset += size;
  }
}

/**
 * Reads DRM-relevant data from an fMP4/CMAF init segment: PSSH boxes, protected sample
 * entries (encv/enca), the protection scheme (schm) and the default key ID (tenc).
 */
export function parseInitSegment(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result = { boxes: [], psshs: [], tracks: [], errors: [] };

  const walk = (start, end, depth, track) => {
    for (const box of boxes(bytes, start, end)) {
      if (depth === 0) result.boxes.push(box.type);
      if (box.type === "pssh") {
        try {
          result.psshs.push(parsePsshBox(bytes.subarray(box.start, box.end)));
        } catch (err) {
          result.errors.push(`Unreadable pssh box: ${err.message}`);
        }
      } else if (box.type === "trak") {
        const t = { handler: undefined, sampleEntries: [] };
        result.tracks.push(t);
        walk(box.body, box.end, depth + 1, t);
      } else if (box.type === "hdlr" && track) {
        track.handler = fourccToString(view.getUint32(box.body + 8));
      } else if (box.type === "tkhd" && track) {
        const version = bytes[box.body];
        track.trackId = view.getUint32(box.body + (version === 1 ? 20 : 12));
      } else if (box.type === "stsd" && track) {
        // FullBox header (4) + entry_count (4), then sample entries.
        walkSampleEntries(box.body + 8, box.end, track);
      } else if (CONTAINERS.has(box.type)) {
        walk(box.body, box.end, depth + 1, track);
      }
    }
  };

  const walkSampleEntries = (start, end, track) => {
    for (const entry of boxes(bytes, start, end)) {
      const sample = { format: entry.type };
      track.sampleEntries.push(sample);
      const isVisual = ["encv", "avc1", "avc3", "hvc1", "hev1", "av01", "vp09", "dvh1", "dvhe"].includes(entry.type);
      const isAudio = ["enca", "mp4a", "ac-3", "ec-3", "Opus", "fLaC"].includes(entry.type);
      if (!isVisual && !isAudio) continue;
      // VisualSampleEntry fields take 78 bytes, AudioSampleEntry 28, before child boxes.
      const childStart = entry.body + (isVisual ? 78 : 28);
      for (const child of boxes(bytes, childStart, entry.end)) {
        if (child.type === "sinf") readSinf(child, sample);
      }
      sample.encrypted = entry.type === "encv" || entry.type === "enca";
    }
  };

  const readSinf = (sinf, sample) => {
    for (const box of boxes(bytes, sinf.body, sinf.end)) {
      if (box.type === "frma") sample.originalFormat = fourccToString(view.getUint32(box.body));
      if (box.type === "schm") {
        sample.scheme = fourccToString(view.getUint32(box.body + 4));
        sample.schemeVersion = view.getUint32(box.body + 8);
      }
      if (box.type === "schi") {
        for (const inner of boxes(bytes, box.body, box.end)) {
          if (inner.type === "tenc") sample.tenc = readTenc(inner);
        }
      }
    }
  };

  const readTenc = (box) => {
    const version = bytes[box.body];
    const p = box.body + 4;
    const tenc = {
      version,
      isProtected: bytes[p + 2] === 1,
      perSampleIvSize: bytes[p + 3],
      defaultKeyId: bytesToHex(bytes.subarray(p + 4, p + 20)),
    };
    if (version > 0) {
      tenc.cryptByteBlock = bytes[p + 1] >> 4;
      tenc.skipByteBlock = bytes[p + 1] & 0x0f;
    }
    if (tenc.isProtected && tenc.perSampleIvSize === 0) {
      const ivSize = bytes[p + 20];
      tenc.constantIv = bytesToHex(bytes.subarray(p + 21, p + 21 + ivSize));
    }
    return tenc;
  };

  try {
    walk(0, bytes.length, 0, null);
  } catch (err) {
    result.errors.push(`Could not read init segment: ${err.message}`);
  }
  if (!result.boxes.includes("moov")) result.errors.push("No 'moov' box found; this does not look like an fMP4 init segment.");

  for (const track of result.tracks) {
    track.type = track.handler === "vide" ? "video" : track.handler === "soun" ? "audio" : track.handler === "text" || track.handler === "subt" ? "text" : track.handler;
  }
  return result;
}
