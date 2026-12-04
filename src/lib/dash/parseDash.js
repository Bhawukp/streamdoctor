import { normalizeUuid } from "../bytes.js";
import { DASH_MP4_PROTECTION, systemBySystemId } from "../drm/systems.js";
import { describeCodecs, classifyCodec } from "../codecs.js";
import { parseXml, childNamed, childrenNamed, attrLocal, localName } from "../xml.js";
import { resolveUrl } from "../hls/parseHls.js";

/** ISO 8601 duration (PnYnMnDTnHnMnS) → seconds. Years/months use 365/30 days, as DASH players do. */
export function parseIsoDuration(value) {
  if (!value) return undefined;
  const m = /^P(?:([\d.]+)Y)?(?:([\d.]+)M)?(?:([\d.]+)D)?(?:T(?:([\d.]+)H)?(?:([\d.]+)M)?(?:([\d.]+)S)?)?$/.exec(value.trim());
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map((v) => (v === undefined ? 0 : Number(v)));
  return y * 31536000 + mo * 2592000 + d * 86400 + h * 3600 + mi * 60 + s;
}

function parseFrameRate(value) {
  if (!value) return undefined;
  const [num, den] = value.split("/").map(Number);
  return den ? num / den : num;
}

const inherit = (attr, ...els) => {
  for (const el of els) {
    const v = el?.attrs?.[attr];
    if (v !== undefined) return v;
  }
  return undefined;
};

function baseUrlOf(el, parent) {
  const b = childNamed(el, "BaseURL")?.text?.trim();
  return b ? resolveUrl(b, parent) : parent;
}

function trackType(as, rep) {
  const contentType = inherit("contentType", as);
  if (contentType) return contentType === "text" ? "text" : contentType;
  const mime = inherit("mimeType", rep, as) ?? "";
  const codecs = inherit("codecs", rep, as) ?? "";
  if (mime.startsWith("video")) return "video";
  if (mime.startsWith("audio")) return "audio";
  if (mime.startsWith("text") || mime.includes("ttml") || /^(stpp|wvtt)/i.test(codecs)) return "text";
  if (mime === "application/mp4" && /^(stpp|wvtt)/i.test(codecs)) return "text";
  if (mime.startsWith("image")) return "image";
  const info = classifyCodec(codecs.split(",")[0] ?? "");
  return info.type === "unknown" ? "unknown" : info.type;
}

function parseContentProtection(cp, scope) {
  const scheme = (cp.attrs.schemeIdUri ?? "").toLowerCase();
  const entry = { source: "ContentProtection", scope, schemeIdUri: cp.attrs.schemeIdUri };
  const defaultKid = normalizeUuid(attrLocal(cp, "default_KID"));
  if (defaultKid) entry.keyId = defaultKid;

  if (scheme === DASH_MP4_PROTECTION) {
    entry.system = "mp4protection";
    entry.scheme = cp.attrs.value?.toLowerCase();
  } else if (scheme.startsWith("urn:uuid:")) {
    const systemId = normalizeUuid(scheme.slice(9));
    const sys = systemBySystemId(systemId);
    entry.systemId = systemId;
    entry.system = sys?.id ?? "unknown";
    entry.value = cp.attrs.value;
  } else {
    entry.system = "unknown";
  }

  for (const child of cp.children) {
    const name = localName(child.name);
    const text = child.text.trim();
    if (name === "pssh" && text) entry.pssh = text;
    else if (name === "pro" && text) entry.playreadyPro = text;
    else if (/^(laurl|la_url)$/i.test(name)) entry.licenseUrl = (child.attrs.licenseUrl ?? text) || undefined;
  }
  if (!entry.licenseUrl && cp.attrs.licenseUrl) entry.licenseUrl = cp.attrs.licenseUrl;
  return entry;
}

function substituteTemplate(template, rep) {
  return template
    .replace(/\$RepresentationID\$/g, rep.id ?? "")
    .replace(/\$Bandwidth(%0(\d+)d)?\$/g, (_, __, width) => String(rep.bandwidth ?? "").padStart(Number(width ?? 0), "0"))
    .replace(/\$\$/g, "$");
}

function segmentInfo(as, rep, base, mediaDuration) {
  const tpl = childNamed(rep, "SegmentTemplate") ?? childNamed(as, "SegmentTemplate");
  const repInfo = { id: rep.attrs.id, bandwidth: rep.attrs.bandwidth };
  if (tpl) {
    const timescale = Number(tpl.attrs.timescale ?? 1);
    const timeline = childNamed(tpl, "SegmentTimeline");
    let durations = [];
    if (timeline) {
      for (const s of childrenNamed(timeline, "S")) {
        const d = Number(s.attrs.d) / timescale;
        const r = Number(s.attrs.r ?? 0);
        const repeat = r < 0 ? 0 : Math.min(r, 10000);
        for (let k = 0; k <= repeat; k++) durations.push(d);
      }
    }
    const fixed = tpl.attrs.duration ? Number(tpl.attrs.duration) / timescale : undefined;
    const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : fixed;
    if (!durations.length && fixed && mediaDuration) {
      durations = Array.from({ length: Math.min(Math.ceil(mediaDuration / fixed), 20000) }, () => fixed);
    }
    return {
      addressing: timeline ? "SegmentTimeline" : "SegmentTemplate",
      segmentDuration: avg,
      maxSegmentDuration: durations.length ? Math.max(...durations) : fixed,
      segmentDurations: durations,
      initUrl: tpl.attrs.initialization ? resolveUrl(substituteTemplate(tpl.attrs.initialization, repInfo), base) : undefined,
    };
  }
  const segBase = childNamed(rep, "SegmentBase") ?? childNamed(as, "SegmentBase");
  if (segBase) {
    const init = childNamed(segBase, "Initialization");
    return { addressing: "SegmentBase", initUrl: base, initRange: init?.attrs.range, indexRange: segBase.attrs.indexRange };
  }
  const list = childNamed(rep, "SegmentList") ?? childNamed(as, "SegmentList");
  if (list) {
    const timescale = Number(list.attrs.timescale ?? 1);
    const d = list.attrs.duration ? Number(list.attrs.duration) / timescale : undefined;
    const init = childNamed(list, "Initialization");
    return {
      addressing: "SegmentList",
      segmentDuration: d,
      maxSegmentDuration: d,
      segmentDurations: childrenNamed(list, "SegmentURL").map(() => d).filter(Boolean),
      initUrl: init?.attrs.sourceURL ? resolveUrl(init.attrs.sourceURL, base) : undefined,
      initRange: init?.attrs.range,
    };
  }
  return { addressing: "none" };
}

export function parseDash(text, baseUrl) {
  const parseIssues = [];
  let mpd;
  try {
    mpd = parseXml(text);
  } catch (err) {
    parseIssues.push({ code: "invalid-xml", message: `The MPD is not valid XML: ${err.message}` });
    return { format: "dash", kind: "mpd", variants: [], audioTracks: [], textTracks: [], adaptationSets: [], periods: [], drm: { entries: [] }, parseIssues };
  }
  if (localName(mpd.name) !== "MPD") {
    parseIssues.push({ code: "not-mpd", message: `The root element is <${mpd.name}>, not <MPD>.` });
  }

  const isLive = mpd.attrs.type === "dynamic";
  const duration = parseIsoDuration(mpd.attrs.mediaPresentationDuration);
  const model = {
    format: "dash",
    kind: "mpd",
    isLive,
    type: mpd.attrs.type ?? "static",
    profiles: mpd.attrs.profiles,
    minBufferTime: parseIsoDuration(mpd.attrs.minBufferTime),
    hasMinBufferTime: mpd.attrs.minBufferTime !== undefined,
    timeShiftBufferDepth: parseIsoDuration(mpd.attrs.timeShiftBufferDepth),
    maxSegmentDurationAttr: parseIsoDuration(mpd.attrs.maxSegmentDuration),
    minimumUpdatePeriod: parseIsoDuration(mpd.attrs.minimumUpdatePeriod),
    suggestedPresentationDelay: parseIsoDuration(mpd.attrs.suggestedPresentationDelay),
    availabilityStartTime: mpd.attrs.availabilityStartTime,
    publishTime: mpd.attrs.publishTime,
    hasUtcTiming: childrenNamed(mpd, "UTCTiming").length > 0,
    duration: isLive ? null : (duration ?? null),
    dvrWindow: isLive ? (parseIsoDuration(mpd.attrs.timeShiftBufferDepth) ?? null) : null,
    variants: [],
    iframeVariants: [],
    audioTracks: [],
    textTracks: [],
    adaptationSets: [],
    periods: [],
    segments: [],
    drm: { entries: [] },
    parseIssues,
  };

  const mpdBase = baseUrlOf(mpd, baseUrl);
  const periods = childrenNamed(mpd, "Period");
  if (!periods.length) parseIssues.push({ code: "no-period", message: "The MPD has no <Period>." });
  // Analyse the first period in depth; multi-period streams (ad insertion) are reported in the overview.
  periods.forEach((p, idx) => model.periods.push({ id: p.attrs.id, start: parseIsoDuration(p.attrs.start), duration: parseIsoDuration(p.attrs.duration), index: idx }));
  const period = periods[0];
  if (!period) return model;
  const periodBase = baseUrlOf(period, mpdBase);
  const periodDuration = parseIsoDuration(period.attrs.duration) ?? duration;

  childrenNamed(period, "AdaptationSet").forEach((as, asIndex) => {
    const asBase = baseUrlOf(as, periodBase);
    const asProtection = childrenNamed(as, "ContentProtection").map((cp) => parseContentProtection(cp, `AdaptationSet ${as.attrs.id ?? asIndex}`));
    const reps = childrenNamed(as, "Representation");
    const firstType = reps[0] ? trackType(as, reps[0]) : trackType(as, { attrs: {} });
    const roles = childrenNamed(as, "Role").map((r) => r.attrs.value);
    const asModel = {
      id: as.attrs.id ?? String(asIndex),
      contentType: firstType,
      mimeType: as.attrs.mimeType,
      lang: as.attrs.lang,
      segmentAlignment: as.attrs.segmentAlignment === "true" || as.attrs.segmentAlignment === "1",
      subsegmentAlignment: as.attrs.subsegmentAlignment === "true" || as.attrs.subsegmentAlignment === "1",
      representationCount: reps.length,
      roles,
      isTrickMode: childrenNamed(as, "EssentialProperty").some((p) => p.attrs.schemeIdUri === "http://dashif.org/guidelines/trickmode"),
      protected: asProtection.length > 0,
    };
    model.adaptationSets.push(asModel);
    model.drm.entries.push(...asProtection);
    if (!reps.length) parseIssues.push({ code: "empty-adaptation-set", message: `AdaptationSet ${asModel.id} has no Representations.` });

    reps.forEach((rep, repIndex) => {
      const repBase = baseUrlOf(rep, asBase);
      const repProtection = childrenNamed(rep, "ContentProtection").map((cp) => parseContentProtection(cp, `Representation ${rep.attrs.id ?? repIndex}`));
      model.drm.entries.push(...repProtection);
      const type = trackType(as, rep);
      const codecs = inherit("codecs", rep, as);
      const seg = segmentInfo(as, rep, repBase, periodDuration);
      const common = {
        id: rep.attrs.id ?? `${asModel.id}-${repIndex}`,
        adaptationSetId: asModel.id,
        bandwidth: rep.attrs.bandwidth !== undefined ? Number(rep.attrs.bandwidth) : undefined,
        codecs,
        codecInfo: describeCodecs(codecs),
        mimeType: inherit("mimeType", rep, as),
        protected: asProtection.length > 0 || repProtection.length > 0,
        ...seg,
      };
      if (asModel.isTrickMode) {
        model.iframeVariants.push({ ...common, iframe: true });
      } else if (type === "video") {
        model.variants.push({
          ...common,
          width: numberOrUndef(inherit("width", rep, as)),
          height: numberOrUndef(inherit("height", rep, as)),
          frameRate: parseFrameRate(inherit("frameRate", rep, as)),
        });
      } else if (type === "audio") {
        const channels = childNamed(rep, "AudioChannelConfiguration") ?? childNamed(as, "AudioChannelConfiguration");
        model.audioTracks.push({
          ...common,
          language: as.attrs.lang ?? rep.attrs.lang,
          name: childNamed(as, "Label")?.text?.trim() || undefined,
          channels: channels?.attrs.value,
          sampleRate: numberOrUndef(inherit("audioSamplingRate", rep, as)),
          roles,
          default: roles.includes("main"),
        });
      } else if (type === "text") {
        model.textTracks.push({ ...common, language: as.attrs.lang, kind: roles.includes("caption") ? "captions" : "subtitles", roles });
      }
    });
  });

  return model;
}

const numberOrUndef = (v) => (v === undefined ? undefined : Number(v));
