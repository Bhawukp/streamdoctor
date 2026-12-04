import { SPECS } from "./engine.js";

const variantName = (v) => (v.height ? `${v.height}p @ ${Math.round((v.bandwidth ?? 0) / 1000)} kbps` : v.uri?.split("/").pop() ?? v.id);
const playlistName = (m) => m.label ?? m.uri?.split("?")[0].split("/").pop() ?? "media playlist";

/** All HLS media playlists in scope: the one pasted directly, or those fetched from a multivariant playlist. */
const mediaPlaylistsOf = ({ model, mediaPlaylists = [] }) => (model.kind === "media" ? [model] : mediaPlaylists);

export const hlsRules = [
  {
    id: "hls-extm3u-first",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "Playlist must start with #EXTM3U",
    spec: SPECS.rfc8216("4.3.1.1"),
    fix: "Make #EXTM3U the very first line of every playlist (no blank lines or BOM-only content before it).",
    check: ({ model, mediaPlaylists = [] }) =>
      [model, ...mediaPlaylists]
        .filter((m) => m.parseIssues.some((p) => p.code === "missing-extm3u"))
        .map((m) => ({ message: `${m === model ? "The playlist" : playlistName(m)} does not begin with #EXTM3U, so players may refuse to load it.` })),
  },
  {
    id: "hls-streaminf-bandwidth",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "Every variant needs BANDWIDTH",
    spec: SPECS.rfc8216("4.3.4.2"),
    fix: "Add BANDWIDTH (peak bits per second, including audio) to every EXT-X-STREAM-INF.",
    check: ({ model }) =>
      model.variants.filter((v) => !(v.bandwidth > 0)).map((v) => ({ message: `Variant on line ${v.line} has no valid BANDWIDTH; ABR cannot rank it.`, where: `line ${v.line}` })),
  },
  {
    id: "hls-streaminf-uri",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "Every variant needs a playlist URI",
    spec: SPECS.rfc8216("4.3.4.2"),
    fix: "Put the media playlist URI on the line directly after each EXT-X-STREAM-INF.",
    check: ({ model }) => model.parseIssues.filter((p) => p.code === "streaminf-no-uri").map((p) => ({ message: p.message, where: `line ${p.line}` })),
  },
  {
    id: "hls-codecs-missing",
    formats: ["hls"],
    category: "structure",
    severity: "warning",
    title: "Variants should declare CODECS",
    spec: SPECS.rfc8216("4.3.4.2"),
    fix: "Add a CODECS attribute listing every video and audio codec (e.g. CODECS=\"avc1.640028,mp4a.40.2\").",
    check: ({ model }) => {
      const missing = model.variants.filter((v) => !v.codecs);
      if (!missing.length) return [];
      return [{ message: `${missing.length} of ${model.variants.length} variants have no CODECS. Players must download segments to guess, and may pick a variant the device cannot decode.` }];
    },
  },
  {
    id: "hls-resolution-missing",
    formats: ["hls"],
    category: "structure",
    severity: "warning",
    title: "Video variants should declare RESOLUTION",
    spec: SPECS.rfc8216("4.3.4.2"),
    fix: "Add RESOLUTION=<width>x<height> to every video variant.",
    check: ({ model }) => {
      const missing = model.variants.filter((v) => !v.height && (v.codecInfo.video.length > 0 || !v.codecs));
      return missing.length ? [{ message: `${missing.length} video variant(s) have no RESOLUTION, so players can't cap quality to the screen size.` }] : [];
    },
  },
  {
    id: "hls-audio-group",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "AUDIO group must exist",
    spec: SPECS.rfc8216("4.3.4.2"),
    fix: "Make each variant's AUDIO value match the GROUP-ID of an EXT-X-MEDIA tag with TYPE=AUDIO.",
    check: ({ model }) => {
      const groups = new Set(model.audioTracks.map((t) => t.groupId));
      const bad = [...new Set(model.variants.filter((v) => v.audioGroup && !groups.has(v.audioGroup)).map((v) => v.audioGroup))];
      return bad.map((g) => ({ message: `Variants reference AUDIO="${g}" but no EXT-X-MEDIA TYPE=AUDIO uses that GROUP-ID. Playback will fail or be silent.` }));
    },
  },
  {
    id: "hls-default-audio",
    formats: ["hls"],
    category: "structure",
    severity: "warning",
    title: "Audio groups should have exactly one DEFAULT",
    spec: SPECS.rfc8216("4.3.4.1"),
    fix: "Mark exactly one rendition per audio group DEFAULT=YES (usually the original language).",
    check: ({ model }) => {
      const byGroup = new Map();
      for (const t of model.audioTracks) byGroup.set(t.groupId, [...(byGroup.get(t.groupId) ?? []), t]);
      const out = [];
      for (const [group, tracks] of byGroup) {
        const defaults = tracks.filter((t) => t.default).length;
        if (tracks.length > 1 && defaults === 0) out.push({ message: `Audio group "${group}" has ${tracks.length} renditions but none is DEFAULT=YES; players pick unpredictably.` });
        if (defaults > 1) out.push({ severity: "error", message: `Audio group "${group}" has ${defaults} renditions marked DEFAULT=YES; at most one is allowed.` });
      }
      return out;
    },
  },
  {
    id: "hls-average-bandwidth",
    formats: ["hls"],
    category: "ladder",
    severity: "info",
    title: "Add AVERAGE-BANDWIDTH",
    spec: SPECS.appleHls,
    fix: "Add AVERAGE-BANDWIDTH to each EXT-X-STREAM-INF. Most encoders/packagers can emit it.",
    check: ({ model }) => {
      const missing = model.variants.filter((v) => v.bandwidth && !v.averageBandwidth).length;
      return missing ? [{ message: `${missing} variant(s) only declare peak BANDWIDTH. Apple's authoring spec expects AVERAGE-BANDWIDTH too; ABR picks better with both.` }] : [];
    },
  },
  {
    id: "hls-frame-rate",
    formats: ["hls"],
    category: "structure",
    severity: "info",
    title: "Declare FRAME-RATE for video",
    spec: SPECS.appleHls,
    fix: "Add FRAME-RATE (e.g. 29.97) to each video variant.",
    check: ({ model }) => {
      const missing = model.variants.filter((v) => v.height && !v.frameRate).length;
      return missing ? [{ message: `${missing} video variant(s) have no FRAME-RATE. Players use it to avoid high-frame-rate variants on devices that can't keep up.` }] : [];
    },
  },
  {
    id: "hls-independent-segments",
    formats: ["hls"],
    category: "structure",
    severity: "info",
    title: "Signal EXT-X-INDEPENDENT-SEGMENTS",
    spec: SPECS.appleHls,
    fix: "If every segment starts with a keyframe, add #EXT-X-INDEPENDENT-SEGMENTS to the multivariant playlist.",
    check: ({ model }) => (model.kind === "multivariant" && !model.independentSegments ? [{ message: "Without EXT-X-INDEPENDENT-SEGMENTS, players can't assume they can switch quality at any segment boundary." }] : []),
  },
  {
    id: "hls-iframe-playlists",
    formats: ["hls"],
    category: "structure",
    severity: "info",
    title: "No I-frame playlists for trick play",
    spec: SPECS.appleHls,
    fix: "Generate I-frame playlists (EXT-X-I-FRAME-STREAM-INF) or image-sprite thumbnails so seeking shows previews.",
    check: ({ model }) =>
      model.kind === "multivariant" && model.variants.length && !model.iframeVariants.length
        ? [{ message: "There are no I-frame playlists, so fast-forward/rewind and seek-bar previews won't work on Apple devices." }]
        : [],
  },
  {
    id: "hls-segment-exceeds-target",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "Segment longer than TARGETDURATION",
    spec: SPECS.rfc8216("4.3.3.1"),
    fix: "Set EXT-X-TARGETDURATION to at least the longest segment (rounded), or fix the packager's keyframe interval.",
    check: (ctx) => {
      const out = [];
      for (const m of mediaPlaylistsOf(ctx)) {
        if (m.targetDuration === undefined) {
          out.push({ message: `${playlistName(m)} has no EXT-X-TARGETDURATION, which is required.` });
          continue;
        }
        const over = m.segments.filter((s) => Math.round(s.duration) > m.targetDuration);
        if (over.length) {
          const longest = Math.max(...over.map((s) => s.duration));
          out.push({ message: `${playlistName(m)}: ${over.length} segment(s) exceed the ${m.targetDuration}s target duration (longest ${longest.toFixed(3)}s). Live players can refresh too late and stall.`, where: `line ${over[0].line}` });
        }
      }
      return out;
    },
  },
  {
    id: "hls-target-duration-long",
    formats: ["hls"],
    category: "live",
    severity: "warning",
    title: "Long segments slow startup and live latency",
    spec: SPECS.appleHls,
    fix: "Package with ~6-second segments (keyframe interval that divides evenly into the segment length).",
    check: (ctx) =>
      mediaPlaylistsOf(ctx)
        .filter((m) => m.targetDuration > 10)
        .slice(0, 1)
        .map((m) => ({ message: `Target duration is ${m.targetDuration}s. Apple recommends 6s; long segments delay startup, quality switches and live edge.` })),
  },
  {
    id: "hls-version-compat",
    formats: ["hls"],
    category: "compat",
    severity: "error",
    title: "EXT-X-VERSION too low for features used",
    spec: SPECS.rfc8216("7"),
    fix: "Raise EXT-X-VERSION to the minimum required by the tags you use (3 for decimal EXTINF, 6 for EXT-X-MAP).",
    check: (ctx) => {
      const out = [];
      for (const m of mediaPlaylistsOf(ctx)) {
        const v = m.version ?? 1;
        if (m.usesFloatDurations && v < 3) out.push({ message: `${playlistName(m)} uses decimal EXTINF durations but declares version ${v} (needs 3+).` });
        if (m.maps?.length && !m.iframesOnly && v < 6) out.push({ message: `${playlistName(m)} uses EXT-X-MAP (fMP4/CMAF) but declares version ${v} (needs 6+). Strict players reject it.` });
      }
      return out;
    },
  },
  {
    id: "hls-live-window",
    formats: ["hls"],
    category: "live",
    severity: "error",
    title: "Live playlist window too short",
    spec: SPECS.rfc8216("6.2.2"),
    fix: "Keep at least 3 × target duration of segments in the live playlist (6+ segments is safer for DVR and slow refreshes).",
    check: (ctx) =>
      mediaPlaylistsOf(ctx)
        .filter((m) => m.isLive && m.targetDuration && m.totalSegmentDuration < 3 * m.targetDuration)
        .map((m) => ({ message: `${playlistName(m)} only holds ${m.totalSegmentDuration.toFixed(1)}s of media (< 3 × ${m.targetDuration}s). Players can fall off the live edge and hit 404s — a classic cause of live stalls.` })),
  },
  {
    id: "hls-segment-no-extinf",
    formats: ["hls"],
    category: "structure",
    severity: "error",
    title: "Segment without #EXTINF",
    spec: SPECS.rfc8216("4.3.2.1"),
    fix: "Precede every segment URI with #EXTINF:<duration>,",
    check: (ctx) => mediaPlaylistsOf(ctx).flatMap((m) => m.parseIssues.filter((p) => p.code === "segment-no-extinf").slice(0, 1).map((p) => ({ message: `${playlistName(m)}: ${p.message}`, where: `line ${p.line}` }))),
  },
];

export { variantName };
