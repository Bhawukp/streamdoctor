import { parseHls } from "./hls/parseHls.js";
import { parseDash } from "./dash/parseDash.js";
import { parseInitSegment } from "./drm/mp4.js";
import { summarizeDrm } from "./drm/summary.js";
import { analyzeLadder } from "./ladder.js";
import { ALL_RULES, runRules } from "./rules/index.js";
import { compatibilityMatrix, codecFamiliesFromModel } from "./tv/compat.js";

export const MAX_MEDIA_PLAYLISTS = 4;

export class AnalysisError extends Error {}

export function detectFormat(text, url = "") {
  const head = text.trimStart().slice(0, 2000);
  if (head.startsWith("#EXTM3U") || head.includes("#EXT-X-") || head.includes("#EXTINF")) return "hls";
  if (/<MPD[\s>]/.test(head) || /<(\w+:)?MPD[\s>]/.test(text.slice(0, 5000))) return "dash";
  if (/^\s*<(!doctype html|html)/i.test(head)) {
    throw new AnalysisError("The URL returned an HTML page instead of a manifest — often a login, geo-block or error page.");
  }
  const path = url.split("?")[0].toLowerCase();
  if (path.endsWith(".m3u8")) return "hls";
  if (path.endsWith(".mpd")) return "dash";
  throw new AnalysisError("This doesn't look like an HLS (.m3u8) or DASH (.mpd) manifest.");
}

/**
 * @param {{ url?: string, text?: string, fetcher?: { text: Function, bytes: Function }, onProgress?: Function }} input
 */
export async function analyzeStream({ url, text, fetcher, onProgress = () => {} }) {
  const notes = [];
  let baseUrl = url || undefined;
  let fetchedVia = text ? "pasted" : undefined;

  if (!text) {
    if (!url) throw new AnalysisError("Enter a stream URL or paste a manifest.");
    onProgress("Fetching manifest");
    const res = await fetcher.text(url, { kind: "manifest" });
    text = res.text;
    baseUrl = res.finalUrl ?? url;
    fetchedVia = res.via;
  }

  const format = detectFormat(text, url);
  onProgress(`Parsing ${format.toUpperCase()}`);
  const model = format === "hls" ? parseHls(text, baseUrl) : parseDash(text, baseUrl);

  const mediaPlaylists = [];
  if (model.format === "hls" && model.kind === "multivariant" && fetcher && baseUrl) {
    onProgress("Fetching media playlists");
    const targets = pickMediaPlaylists(model);
    const results = await Promise.allSettled(targets.map((t) => fetcher.text(t.uri, { kind: "manifest" })));
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        const media = parseHls(r.value.text, r.value.finalUrl ?? targets[i].uri);
        media.label = targets[i].label;
        media.uri = targets[i].uri;
        media.role = targets[i].role;
        mediaPlaylists.push(media);
      } else {
        notes.push(`Couldn't load ${targets[i].label}: ${r.reason?.message ?? r.reason}`);
      }
    });
    if (mediaPlaylists.some((m) => m.isLive)) model.isLive = true;
    const longest = mediaPlaylists.find((m) => m.role === "video" && !m.isLive);
    if (longest) model.duration = longest.duration;
    if (model.isLive) model.dvrWindow = Math.max(0, ...mediaPlaylists.map((m) => m.dvrWindow ?? 0)) || null;
  } else if (model.format === "hls" && model.kind === "multivariant" && !baseUrl) {
    notes.push("Pasted multivariant playlist: media playlists weren't fetched, so segment-level checks were skipped. Add a base URL to include them.");
  }

  let init = null;
  let initError;
  const initTarget = findInitSegment(model, mediaPlaylists);
  if (initTarget && fetcher && looksProtected(model, mediaPlaylists)) {
    onProgress("Reading init segment");
    try {
      const res = await fetcher.bytes(initTarget.url, { kind: "init", range: initTarget.range });
      init = parseInitSegment(res.bytes);
    } catch (err) {
      initError = err.message;
    }
  } else if (looksProtected(model, mediaPlaylists) && !initTarget) {
    initError = model.format === "hls" && !mediaPlaylists.length && model.kind !== "media" ? "media playlists were not loaded" : "the stream doesn't reference an fMP4 init segment";
  }

  onProgress("Running checks");
  const drm = summarizeDrm(model, { mediaPlaylists, init, initError });
  const ladder = analyzeLadder(model);
  const rules = runRules(ALL_RULES, { model, mediaPlaylists, drm, ladder });
  const { videoCodecs, audioCodecs } = codecFamiliesFromModel(model);
  const compat = compatibilityMatrix({ videoCodecs, audioCodecs, drmSystems: drm.systems.map((s) => s.id), schemes: drm.schemes, aes128: drm.aes128 });

  return {
    version: 1,
    analyzedAt: new Date().toISOString(),
    input: { url: url || null, pasted: fetchedVia === "pasted" },
    fetchedVia,
    format,
    model,
    mediaPlaylists,
    ladder,
    drm,
    rules,
    compat,
    codecs: { videoCodecs, audioCodecs },
    sim: simulationInput(model, mediaPlaylists, ladder),
    notes,
  };
}

function pickMediaPlaylists(model) {
  const withUri = model.variants.filter((v) => v.uri && v.bandwidth);
  // Prefer video variants; audio-only variants (common in live HLS) say nothing about the video ladder.
  const video = withUri.filter((v) => v.height || v.codecInfo?.video?.length);
  const sorted = [...(video.length ? video : withUri)].sort((a, b) => a.bandwidth - b.bandwidth);
  const picks = [];
  const add = (uri, label, role) => {
    if (uri && !picks.some((p) => p.uri === uri) && picks.length < MAX_MEDIA_PLAYLISTS) picks.push({ uri, label, role });
  };
  const describe = (v) => (v.height ? `${v.height}p variant` : `${Math.round(v.bandwidth / 1000)} kbps variant`);
  if (sorted.length) add(sorted[0].uri, `lowest ${describe(sorted[0])}`, "video");
  if (sorted.length > 1) add(sorted[sorted.length - 1].uri, `highest ${describe(sorted[sorted.length - 1])}`, "video");
  const audio = model.audioTracks.find((t) => t.uri);
  if (audio) add(audio.uri, `audio "${audio.name ?? audio.language ?? audio.groupId}"`, "audio");
  const subs = model.textTracks.find((t) => t.uri);
  if (subs) add(subs.uri, `subtitles "${subs.name ?? subs.language}"`, "text");
  return picks;
}

function looksProtected(model, mediaPlaylists) {
  if (model.drm.entries.length) return true;
  return [model, ...mediaPlaylists].some((m) => m.segments?.some((s) => s.key));
}

function byterangeToHeader(byterange) {
  const m = /^(\d+)(?:@(\d+))?$/.exec(byterange ?? "");
  if (!m) return undefined;
  const len = Number(m[1]);
  const offset = Number(m[2] ?? 0);
  return `bytes=${offset}-${offset + len - 1}`;
}

function findInitSegment(model, mediaPlaylists) {
  if (model.format === "dash") {
    const rep = model.variants.find((v) => v.initUrl) ?? model.audioTracks.find((a) => a.initUrl);
    if (!rep) return null;
    return { url: rep.initUrl, range: rep.initRange ? `bytes=${rep.initRange}` : rep.addressing === "SegmentBase" ? "bytes=0-65535" : undefined };
  }
  const lists = model.kind === "media" ? [model] : mediaPlaylists;
  const list = lists.find((m) => m.role === "video" && m.maps?.length) ?? lists.find((m) => m.maps?.length);
  if (!list) return null;
  const map = list.maps[0];
  return { url: map.uri, range: byterangeToHeader(map.byterange) };
}

/** Typical segment duration and ladder for the network simulator. */
function simulationInput(model, mediaPlaylists, ladder) {
  let segmentDuration;
  let assumed = false;
  const lists = model.kind === "media" ? [model] : mediaPlaylists;
  const durations = lists.filter((m) => m.role !== "text").flatMap((m) => m.segments.map((s) => s.duration)).filter((d) => d > 0);
  if (durations.length) {
    const sorted = [...durations].sort((a, b) => a - b);
    segmentDuration = sorted[Math.floor(sorted.length / 2)];
  } else if (model.format === "dash") {
    segmentDuration = model.variants.find((v) => v.segmentDuration)?.segmentDuration ?? model.maxSegmentDurationAttr;
  } else {
    segmentDuration = lists[0]?.targetDuration;
  }
  if (!(segmentDuration > 0)) {
    segmentDuration = 6;
    assumed = true;
  }
  const audioBitrate = model.format === "dash" ? Math.max(0, ...model.audioTracks.map((a) => a.bandwidth ?? 0)) : 0;
  const bitrates = ladder.rungs.map((r) => r.bitrate + audioBitrate);
  return {
    bitrates,
    segmentDuration: Number(segmentDuration.toFixed(3)),
    segmentDurationAssumed: assumed,
    contentDuration: Math.min(model.duration ?? 180, 300) || 180,
  };
}
