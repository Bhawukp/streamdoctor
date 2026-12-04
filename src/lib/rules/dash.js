import { SPECS } from "./engine.js";

export const dashRules = [
  {
    id: "dash-invalid-xml",
    formats: ["dash"],
    category: "structure",
    severity: "error",
    title: "MPD could not be parsed",
    spec: SPECS.dash("5.3"),
    fix: "Validate the MPD with an XML validator; check for unescaped & characters in URLs and unclosed tags.",
    check: ({ model }) => model.parseIssues.filter((p) => ["invalid-xml", "not-mpd", "no-period"].includes(p.code)).map((p) => ({ message: p.message })),
  },
  {
    id: "dash-required-attributes",
    formats: ["dash"],
    category: "structure",
    severity: "error",
    title: "Required MPD attributes missing",
    spec: SPECS.dash("5.3.1.2"),
    fix: "Add the missing attributes to the <MPD> element.",
    check: ({ model }) => {
      if (model.parseIssues.some((p) => p.code === "invalid-xml")) return [];
      const out = [];
      if (!model.profiles) out.push({ message: "MPD@profiles is missing. Players use it to know which features the stream relies on." });
      if (!model.hasMinBufferTime) out.push({ message: "MPD@minBufferTime is missing. It is mandatory and drives how much players buffer before starting." });
      if (model.isLive && !model.availabilityStartTime) out.push({ message: "A dynamic (live) MPD has no availabilityStartTime, so players can't compute the live edge." });
      return out;
    },
  },
  {
    id: "dash-representation-bandwidth",
    formats: ["dash"],
    category: "structure",
    severity: "error",
    title: "Representation without @bandwidth",
    spec: SPECS.dash("5.3.5.2"),
    fix: "Add @bandwidth to every Representation.",
    check: ({ model }) => {
      const bad = [...model.variants, ...model.audioTracks].filter((r) => !(r.bandwidth > 0));
      return bad.length ? [{ message: `${bad.length} Representation(s) have no valid @bandwidth (${bad.slice(0, 3).map((r) => r.id).join(", ")}). ABR cannot rank them.` }] : [];
    },
  },
  {
    id: "dash-codecs-missing",
    formats: ["dash"],
    category: "structure",
    severity: "warning",
    title: "Representation without @codecs",
    spec: SPECS.dashIop,
    fix: "Declare @codecs on each Representation or its AdaptationSet.",
    check: ({ model }) => {
      const bad = [...model.variants, ...model.audioTracks].filter((r) => !r.codecs);
      return bad.length ? [{ message: `${bad.length} Representation(s) don't declare codecs, so players can't check device support before downloading.` }] : [];
    },
  },
  {
    id: "dash-segment-alignment",
    formats: ["dash"],
    category: "ladder",
    severity: "warning",
    title: "Video renditions not marked segment-aligned",
    spec: SPECS.dashIop,
    fix: "Encode with aligned keyframes/segment boundaries and set segmentAlignment=\"true\" on the AdaptationSet.",
    check: ({ model }) =>
      model.adaptationSets
        .filter((as) => as.contentType === "video" && as.representationCount > 1 && !as.segmentAlignment && !as.subsegmentAlignment && !as.isTrickMode)
        .map((as) => ({ message: `Video AdaptationSet ${as.id} has ${as.representationCount} Representations without segmentAlignment="true"; some players won't switch quality seamlessly.` })),
  },
  {
    id: "dash-no-segment-info",
    formats: ["dash"],
    category: "structure",
    severity: "error",
    title: "Representation without segment addressing",
    spec: SPECS.dash("5.3.9"),
    fix: "Add SegmentTemplate, SegmentList or SegmentBase (directly or on the AdaptationSet).",
    check: ({ model }) => {
      const bad = [...model.variants, ...model.audioTracks].filter((r) => r.addressing === "none");
      return bad.length ? [{ message: `${bad.length} Representation(s) have no segment information; players can't fetch any media for them.` }] : [];
    },
  },
  {
    id: "dash-live-dvr-window",
    formats: ["dash"],
    category: "live",
    severity: "info",
    title: "Live stream has no DVR window",
    spec: SPECS.dash("5.3.1.2"),
    fix: "Set MPD@timeShiftBufferDepth to the rewind window you want viewers to have (e.g. PT2H).",
    check: ({ model }) => (model.isLive && model.timeShiftBufferDepth === undefined ? [{ message: "No timeShiftBufferDepth is set. Players will treat the DVR window as unlimited, which can lead to requests for segments the origin has already deleted." }] : []),
  },
  {
    id: "dash-multi-period",
    formats: ["dash"],
    category: "structure",
    severity: "info",
    title: "Multi-period stream",
    spec: SPECS.dash("5.3.2"),
    fix: "Make sure each period keeps the same track layout and codecs, and test period transitions on Smart TVs.",
    check: ({ model }) =>
      model.periods.length > 1 ? [{ message: `The MPD has ${model.periods.length} periods (often ad insertion). StreamDoctor analysed the first; period boundaries are a common source of stalls on Smart TVs.` }] : [],
  },
];
