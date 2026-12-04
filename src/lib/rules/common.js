import { SPECS } from "./engine.js";
import { formatBitrate } from "../ladder.js";

const NEW_CODECS = new Set(["hevc", "av1", "vp9", "dolbyvision"]);

export const commonRules = [
  {
    id: "ladder-single-rendition",
    category: "ladder",
    severity: "warning",
    title: "Only one video quality",
    spec: SPECS.appleHls,
    fix: "Offer a ladder of several renditions (e.g. 234p → 1080p) so players can adapt to the network.",
    check: ({ model, ladder }) => (model.kind !== "media" && ladder.rungs.length === 1 ? [{ message: "There is a single video rendition. On a slow network the player can't step down — it can only stall." }] : []),
  },
  {
    id: "ladder-gaps",
    category: "ladder",
    severity: "warning",
    title: "Big jumps between adjacent bitrates",
    spec: SPECS.appleHls,
    fix: "Add intermediate renditions so each step is at most ~2× the previous (Apple recommends 1.5–2×).",
    check: ({ ladder }) =>
      ladder.steps
        .filter((s) => s.ratio > 2.2)
        .map((s) => {
          const from = ladder.rungs.find((r) => r.id === s.from);
          const to = ladder.rungs.find((r) => r.id === s.to);
          return { message: `Jump from ${formatBitrate(from.bitrate)} to ${formatBitrate(to.bitrate)} is ${s.ratio.toFixed(1)}×. Viewers in between oscillate or get stuck at the lower quality.` };
        }),
  },
  {
    id: "ladder-high-floor",
    category: "ladder",
    severity: "warning",
    title: "Lowest quality is too heavy for weak networks",
    spec: SPECS.appleHls,
    fix: "Add a low rendition around 150–400 kbps for 3G/congested mobile users.",
    check: ({ ladder }) =>
      ladder.rungs.length && ladder.min > 800_000
        ? [{ message: `The lowest video rendition needs ${formatBitrate(ladder.min)}. Users below that (3G, crowded Wi-Fi, trains) will rebuffer instead of dropping quality.` }]
        : [],
  },
  {
    id: "ladder-inverted",
    category: "ladder",
    severity: "warning",
    title: "Resolution goes down as bitrate goes up",
    spec: SPECS.appleHls,
    fix: "Check encoder settings: within one codec, higher bitrates should never have a lower resolution.",
    check: ({ ladder }) =>
      ladder.inverted.map((inv) => {
        const a = ladder.rungs.find((r) => r.id === inv.lowerBitrateId);
        const b = ladder.rungs.find((r) => r.id === inv.higherBitrateId);
        return { message: `${b.height}p at ${formatBitrate(b.bitrate)} has a higher bitrate than ${a.height}p at ${formatBitrate(a.bitrate)}. ABR will "upgrade" to a smaller picture.` };
      }),
  },
  {
    id: "ladder-duplicates",
    category: "ladder",
    severity: "info",
    title: "Near-duplicate renditions",
    spec: SPECS.appleHls,
    fix: "Remove renditions that differ by less than ~10% in bitrate at the same resolution and codec; they cost storage and CDN cache without helping ABR.",
    check: ({ ladder }) => {
      const pairs = [];
      for (let i = 1; i < ladder.rungs.length; i++) {
        const a = ladder.rungs[i - 1];
        const b = ladder.rungs[i];
        if (a.height === b.height && a.codec === b.codec && b.bitrate / a.bitrate < 1.1) pairs.push(`${a.height ?? "?"}p at ${formatBitrate(a.bitrate)} / ${formatBitrate(b.bitrate)}`);
      }
      if (!pairs.length) return [];
      return [{ message: `${pairs.length} pair(s) of renditions are almost identical: ${pairs.slice(0, 3).join("; ")}${pairs.length > 3 ? "; …" : ""}.` }];
    },
  },
  {
    id: "compat-no-avc-fallback",
    category: "compat",
    severity: "warning",
    title: "No H.264 fallback",
    spec: SPECS.appleHls,
    fix: "Keep an H.264 (avc1) ladder alongside HEVC/AV1/VP9 so older TVs and browsers can still play.",
    check: ({ ladder }) => {
      const codecs = ladder.codecs.filter((c) => c !== "unknown");
      if (!codecs.length || codecs.includes("avc")) return [];
      if (codecs.every((c) => NEW_CODECS.has(c))) {
        return [{ message: `Video is only available as ${codecs.join(", ").toUpperCase()}. Firefox, many Chrome setups and pre-2016 TVs can't decode it.` }];
      }
      return [];
    },
  },
  {
    id: "accessibility-subtitles",
    category: "accessibility",
    severity: "info",
    title: "No subtitles or captions",
    spec: SPECS.wcag,
    fix: "Add at least one subtitle/caption track (WebVTT for HLS, WebVTT or TTML for DASH).",
    check: ({ model, mediaPlaylists = [] }) => {
      if (model.kind === "media") return [];
      const hasCea608 = model.variants.some((v) => v.closedCaptions && v.closedCaptions !== "NONE");
      return !model.textTracks.length && !hasCea608 && !mediaPlaylists.some((m) => m.container === "webvtt")
        ? [{ message: "No text tracks are declared. Deaf and hard-of-hearing viewers — and anyone watching muted — can't follow along." }]
        : [];
    },
  },
  {
    id: "accessibility-audio-language",
    category: "accessibility",
    severity: "warning",
    title: "Audio tracks without a language",
    spec: SPECS.rfc8216("4.3.4.1"),
    fix: "Set LANGUAGE (HLS) or @lang (DASH) using BCP 47 tags such as \"en\" or \"hi\".",
    check: ({ model }) => {
      const tracks = model.audioTracks.filter((t) => !t.language);
      const languages = new Set(model.audioTracks.map((t) => t.language).filter(Boolean));
      return tracks.length && (languages.size > 0 || model.audioTracks.length > 1)
        ? [{ message: `${tracks.length} audio track(s) have no language, so the audio menu can't label them and auto-selection by user language won't work.` }]
        : [];
    },
  },
];
