// RFC 6381 codec strings → families StreamDoctor reasons about.
const FAMILIES = [
  { re: /^(avc1|avc3)\b/i, family: "avc", type: "video", label: "H.264/AVC" },
  { re: /^(hvc1|hev1)\b/i, family: "hevc", type: "video", label: "H.265/HEVC" },
  { re: /^(dvh1|dvhe|dva1|dvav)\b/i, family: "dolbyvision", type: "video", label: "Dolby Vision" },
  { re: /^av01\b/i, family: "av1", type: "video", label: "AV1" },
  { re: /^(vp09|vp9)\b/i, family: "vp9", type: "video", label: "VP9" },
  { re: /^vp8\b/i, family: "vp8", type: "video", label: "VP8" },
  { re: /^mp4a\.40\b/i, family: "aac", type: "audio", label: "AAC" },
  { re: /^mp4a\.(69|6b)\b/i, family: "mp3", type: "audio", label: "MP3" },
  { re: /^mp4a\.a5\b|^ac-3\b/i, family: "ac3", type: "audio", label: "Dolby Digital (AC-3)" },
  { re: /^mp4a\.a6\b|^ec-3\b/i, family: "ec3", type: "audio", label: "Dolby Digital Plus (E-AC-3)" },
  { re: /^ac-4\b/i, family: "ac4", type: "audio", label: "Dolby AC-4" },
  { re: /^opus\b/i, family: "opus", type: "audio", label: "Opus" },
  { re: /^flac\b/i, family: "flac", type: "audio", label: "FLAC" },
  { re: /^alac\b/i, family: "alac", type: "audio", label: "ALAC" },
  { re: /^(dtsc|dtse|dtsx|dtsh|dtsl)\b/i, family: "dts", type: "audio", label: "DTS" },
  { re: /^mp4a\b/i, family: "aac", type: "audio", label: "AAC" },
  { re: /^wvtt\b/i, family: "webvtt", type: "text", label: "WebVTT (in MP4)" },
  { re: /^stpp\b/i, family: "ttml", type: "text", label: "TTML (in MP4)" },
];

export function classifyCodec(codec) {
  const c = codec.trim();
  const match = FAMILIES.find((f) => f.re.test(c));
  return match ? { codec: c, family: match.family, type: match.type, label: match.label } : { codec: c, family: "unknown", type: "unknown", label: c };
}

export function describeCodecs(codecs) {
  const out = { video: [], audio: [], text: [], unknown: [] };
  if (!codecs) return out;
  for (const part of codecs.split(",")) {
    if (!part.trim()) continue;
    const info = classifyCodec(part);
    (out[info.type] ?? out.unknown).push(info);
  }
  return out;
}

export const CODEC_LABELS = Object.fromEntries(FAMILIES.map((f) => [f.family, f.label]));
