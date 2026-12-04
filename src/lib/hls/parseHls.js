import { normalizeUuid } from "../bytes.js";
import { systemByHlsKeyFormat } from "../drm/systems.js";
import { describeCodecs } from "../codecs.js";

/** Parses an HLS attribute list (RFC 8216 §4.2), respecting quoted strings that contain commas. */
export function parseAttributeList(input) {
  const attrs = {};
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gy;
  let i = 0;
  while (i < input.length) {
    while (input[i] === "," || input[i] === " ") i++;
    if (i >= input.length) break;
    re.lastIndex = i;
    const m = re.exec(input);
    if (!m) break;
    const raw = m[2];
    attrs[m[1]] = raw.startsWith('"') ? raw.slice(1, -1) : raw.trim();
    i = re.lastIndex;
  }
  return attrs;
}

export function resolveUrl(uri, baseUrl) {
  if (!uri) return uri;
  try {
    return baseUrl ? new URL(uri, baseUrl).href : new URL(uri).href;
  } catch {
    return uri;
  }
}

const toNumber = (v) => (v === undefined || v === "" ? undefined : Number(v));

function parseResolution(value) {
  const m = /^(\d+)x(\d+)$/.exec(value ?? "");
  return m ? { width: Number(m[1]), height: Number(m[2]) } : {};
}

/**
 * Parses a multivariant ("master") or media playlist into StreamDoctor's normalised model.
 * Never throws for content problems; they are collected in `parseIssues` for the rules engine.
 */
export function parseHls(text, baseUrl) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const parseIssues = [];
  const firstLine = lines.find((l) => l.trim() !== "");
  if (firstLine?.trim() !== "#EXTM3U") {
    parseIssues.push({ code: "missing-extm3u", line: 1, message: "The playlist does not start with #EXTM3U." });
  }

  const isMultivariant = lines.some((l) => l.startsWith("#EXT-X-STREAM-INF") || l.startsWith("#EXT-X-I-FRAME-STREAM-INF"));
  return isMultivariant ? parseMultivariant(lines, baseUrl, parseIssues) : parseMedia(lines, baseUrl, parseIssues);
}

function baseModel(kind, parseIssues) {
  return {
    format: "hls",
    kind,
    version: undefined,
    isLive: false,
    duration: null,
    independentSegments: false,
    variants: [],
    iframeVariants: [],
    audioTracks: [],
    textTracks: [],
    segments: [],
    sessionKeys: [],
    drm: { entries: [] },
    parseIssues,
  };
}

function parseMultivariant(lines, baseUrl, parseIssues) {
  const model = baseModel("multivariant", parseIssues);
  const mediaGroups = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#")) continue;
    const [tag, rest = ""] = splitTag(line);

    switch (tag) {
      case "#EXT-X-VERSION":
        model.version = Number(rest);
        break;
      case "#EXT-X-INDEPENDENT-SEGMENTS":
        model.independentSegments = true;
        break;
      case "#EXT-X-STREAM-INF": {
        const attrs = parseAttributeList(rest);
        const tagLine = i + 1;
        let j = i + 1;
        while (j < lines.length && (lines[j].trim() === "" || lines[j].trim().startsWith("#"))) {
          if (lines[j].trim().startsWith("#EXT-X-STREAM-INF")) break;
          j++;
        }
        const uri = lines[j]?.trim();
        if (!uri || uri.startsWith("#")) {
          parseIssues.push({ code: "streaminf-no-uri", line: tagLine, message: "EXT-X-STREAM-INF is not followed by a playlist URI." });
        } else {
          i = j;
        }
        model.variants.push(variantFromAttrs(attrs, uri && !uri.startsWith("#") ? resolveUrl(uri, baseUrl) : undefined, model.variants.length, tagLine));
        break;
      }
      case "#EXT-X-I-FRAME-STREAM-INF": {
        const attrs = parseAttributeList(rest);
        model.iframeVariants.push({ ...variantFromAttrs(attrs, resolveUrl(attrs.URI, baseUrl), model.iframeVariants.length, i + 1), iframe: true });
        break;
      }
      case "#EXT-X-MEDIA":
        mediaGroups.push({ ...parseAttributeList(rest), line: i + 1 });
        break;
      case "#EXT-X-SESSION-KEY": {
        const key = keyFromAttrs(parseAttributeList(rest), baseUrl);
        model.sessionKeys.push(key);
        if (key.method !== "NONE") model.drm.entries.push({ ...key, source: "EXT-X-SESSION-KEY" });
        break;
      }
    }
  }

  for (const m of mediaGroups) {
    const track = {
      id: `${m.TYPE}-${m["GROUP-ID"]}-${m.NAME ?? m.LANGUAGE ?? mediaGroups.indexOf(m)}`,
      groupId: m["GROUP-ID"],
      language: m.LANGUAGE,
      name: m.NAME,
      default: m.DEFAULT === "YES",
      autoselect: m.AUTOSELECT === "YES",
      forced: m.FORCED === "YES",
      channels: m.CHANNELS,
      characteristics: m.CHARACTERISTICS,
      uri: resolveUrl(m.URI, baseUrl),
      line: m.line,
    };
    if (m.TYPE === "AUDIO") {
      const variant = model.variants.find((v) => v.audioGroup === m["GROUP-ID"]);
      track.codecs = variant?.codecInfo.audio[0]?.codec;
      model.audioTracks.push(track);
    } else if (m.TYPE === "SUBTITLES") {
      model.textTracks.push({ ...track, kind: "subtitles" });
    } else if (m.TYPE === "CLOSED-CAPTIONS") {
      model.textTracks.push({ ...track, kind: "captions", instreamId: m["INSTREAM-ID"] });
    }
  }
  return model;
}

function variantFromAttrs(attrs, uri, index, line) {
  const codecInfo = describeCodecs(attrs.CODECS);
  return {
    id: `v${index}`,
    bandwidth: toNumber(attrs.BANDWIDTH),
    averageBandwidth: toNumber(attrs["AVERAGE-BANDWIDTH"]),
    codecs: attrs.CODECS,
    codecInfo,
    ...parseResolution(attrs.RESOLUTION),
    frameRate: toNumber(attrs["FRAME-RATE"]),
    audioGroup: attrs.AUDIO,
    subtitleGroup: attrs.SUBTITLES,
    closedCaptions: attrs["CLOSED-CAPTIONS"],
    hdcpLevel: attrs["HDCP-LEVEL"],
    videoRange: attrs["VIDEO-RANGE"],
    uri,
    line,
  };
}

function keyFromAttrs(attrs, baseUrl) {
  const keyFormat = attrs.KEYFORMAT ?? "identity";
  const system = systemByHlsKeyFormat(keyFormat);
  let pssh;
  if (attrs.URI?.startsWith("data:") && /;base64,/.test(attrs.URI) && system && system.id !== "fairplay") {
    pssh = attrs.URI.slice(attrs.URI.indexOf(";base64,") + 8);
  }
  return {
    method: attrs.METHOD ?? "NONE",
    keyFormat,
    keyFormatVersions: attrs.KEYFORMATVERSIONS,
    system: system?.id ?? (attrs.METHOD === "AES-128" ? "aes128" : keyFormat === "identity" ? "identity" : "unknown"),
    uri: attrs.URI?.startsWith("data:") ? attrs.URI : resolveUrl(attrs.URI, baseUrl),
    keyId: normalizeUuid(attrs.KEYID?.replace(/^0x/i, "")),
    iv: attrs.IV,
    pssh,
  };
}

function parseMedia(lines, baseUrl, parseIssues) {
  const model = baseModel("media", parseIssues);
  let pending = {};
  let currentKey = null;
  let currentMap = null;
  let sawFloatDuration = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (!line.startsWith("#")) {
      model.segments.push({
        duration: pending.duration ?? 0,
        title: pending.title,
        uri: resolveUrl(line, baseUrl),
        discontinuity: Boolean(pending.discontinuity),
        programDateTime: pending.programDateTime,
        byterange: pending.byterange,
        gap: Boolean(pending.gap),
        key: currentKey,
        map: currentMap,
        line: i + 1,
      });
      if (pending.duration === undefined) {
        parseIssues.push({ code: "segment-no-extinf", line: i + 1, message: "A segment URI is not preceded by #EXTINF." });
      }
      pending = {};
      continue;
    }
    const [tag, rest = ""] = splitTag(line);
    switch (tag) {
      case "#EXT-X-VERSION":
        model.version = Number(rest);
        break;
      case "#EXT-X-TARGETDURATION":
        model.targetDuration = Number(rest);
        break;
      case "#EXT-X-MEDIA-SEQUENCE":
        model.mediaSequence = Number(rest);
        break;
      case "#EXT-X-DISCONTINUITY-SEQUENCE":
        model.discontinuitySequence = Number(rest);
        break;
      case "#EXT-X-PLAYLIST-TYPE":
        model.playlistType = rest.trim();
        break;
      case "#EXT-X-ENDLIST":
        model.endList = true;
        break;
      case "#EXT-X-INDEPENDENT-SEGMENTS":
        model.independentSegments = true;
        break;
      case "#EXT-X-I-FRAMES-ONLY":
        model.iframesOnly = true;
        break;
      case "#EXTINF": {
        const [dur, ...title] = rest.split(",");
        pending.duration = Number(dur);
        if (dur.includes(".")) sawFloatDuration = true;
        pending.title = title.join(",") || undefined;
        break;
      }
      case "#EXT-X-DISCONTINUITY":
        pending.discontinuity = true;
        break;
      case "#EXT-X-GAP":
        pending.gap = true;
        break;
      case "#EXT-X-PROGRAM-DATE-TIME":
        pending.programDateTime = rest.trim();
        break;
      case "#EXT-X-BYTERANGE":
        pending.byterange = rest.trim();
        break;
      case "#EXT-X-KEY": {
        const key = keyFromAttrs(parseAttributeList(rest), baseUrl);
        currentKey = key.method === "NONE" ? null : key;
        if (currentKey && !model.drm.entries.some((e) => e.method === key.method && e.keyFormat === key.keyFormat && e.uri === key.uri)) {
          model.drm.entries.push({ ...key, source: "EXT-X-KEY", line: i + 1 });
        }
        break;
      }
      case "#EXT-X-MAP": {
        const attrs = parseAttributeList(rest);
        currentMap = { uri: resolveUrl(attrs.URI, baseUrl), byterange: attrs.BYTERANGE };
        model.maps = model.maps ?? [];
        if (!model.maps.some((m) => m.uri === currentMap.uri)) model.maps.push(currentMap);
        break;
      }
    }
  }

  model.usesFloatDurations = sawFloatDuration;
  model.isLive = !model.endList && model.playlistType !== "VOD";
  const total = model.segments.reduce((sum, s) => sum + s.duration, 0);
  model.totalSegmentDuration = total;
  model.duration = model.isLive ? null : total;
  model.dvrWindow = model.isLive ? total : null;
  model.container = model.maps?.length ? "fmp4" : guessContainer(model.segments[0]?.uri);
  return model;
}

function guessContainer(uri) {
  if (!uri) return undefined;
  const path = uri.split("?")[0].toLowerCase();
  if (path.endsWith(".ts")) return "ts";
  if (/\.(m4s|mp4|m4v|m4a|cmfv|cmfa)$/.test(path)) return "fmp4";
  if (/\.(aac|mp3|ac3|ec3)$/.test(path)) return "packed-audio";
  if (path.endsWith(".vtt") || path.endsWith(".webvtt")) return "webvtt";
  return undefined;
}

function splitTag(line) {
  const idx = line.indexOf(":");
  return idx === -1 ? [line] : [line.slice(0, idx), line.slice(idx + 1)];
}
