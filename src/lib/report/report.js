import { bytesToBase64Url, base64ToBytes, formatUuid } from "../bytes.js";
import { ALL_RULES } from "../rules/index.js";
import { formatBitrate, formatDuration } from "../ladder.js";

export const REPORT_VERSION = 1;
const MAX_DECODED_BYTES = 512 * 1024;

/**
 * Removes things that commonly carry secrets from a stream URL: credentials, the query string,
 * the fragment, and token-like path segments (e.g. Akamai `hdnts=...`, long hex/base64 signatures).
 */
export function sanitizeUrl(raw, { keepQuery = false } = {}) {
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "(invalid URL)";
  }
  url.username = "";
  url.password = "";
  url.hash = "";
  const hadQuery = url.search.length > 1;
  if (!keepQuery) url.search = "";
  const segments = url.pathname.split("/").map((seg) => (looksLikeToken(seg) ? "[redacted]" : seg));
  url.pathname = segments.join("/");
  let out = url.href.replace(/%5Bredacted%5D/g, "[redacted]");
  if (hadQuery && !keepQuery) out += "?[redacted]";
  return out;
}

function looksLikeToken(segment) {
  const s = decodeURIComponent(segment);
  if (s.includes("=") && /(token|hdn|exp|sig|hmac|auth|key|acl|policy)/i.test(s)) return true;
  if (/^[A-Za-z0-9_-]{40,}$/.test(s) && /\d/.test(s) && /[a-zA-Z]/.test(s)) return true;
  return false;
}

export function buildReport(analysis, { simResults, licenseProbe, keepQuery = false } = {}) {
  const { model, drm, rules, ladder } = analysis;
  return {
    v: REPORT_VERSION,
    at: analysis.analyzedAt,
    url: sanitizeUrl(analysis.input.url, { keepQuery }),
    format: analysis.format,
    kind: model.kind,
    live: Boolean(model.isLive),
    duration: model.duration ?? null,
    dvr: model.dvrWindow ?? null,
    via: analysis.fetchedVia,
    score: rules.score,
    counts: rules.counts,
    findings: rules.findings.map((f) => ({ r: f.ruleId, s: f.severity, m: f.message, ...(f.where ? { w: f.where } : {}) })),
    ladder: ladder.rungs.map((r) => ({ b: r.bitrate, w: r.width, h: r.height, c: r.codec, f: r.frameRate })),
    audio: model.audioTracks.slice(0, 20).map((a) => ({ l: a.language, n: a.name, c: a.codecs, ch: a.channels })),
    text: model.textTracks.slice(0, 20).map((t) => ({ l: t.language, n: t.name, k: t.kind })),
    drm: {
      p: drm.protected,
      sys: drm.systems.map((s) => ({ id: s.id, n: s.name, lic: s.licenseUrls.length > 0 })),
      sch: drm.schemes,
      mk: drm.manifestKeyIds,
      ik: drm.initKeyIds,
      aes: drm.aes128,
      cl: drm.clearLead,
    },
    compat: analysis.compat.map((c) => ({ t: c.target, n: c.name, s: c.status, why: c.reasons })),
    codecs: analysis.codecs,
    seg: analysis.sim.segmentDuration,
    sim: simResults?.map((s) => ({
      id: s.profile.id,
      n: s.profile.name,
      st: round(s.startupTime),
      rc: s.rebufferCount,
      rt: round(s.rebufferTime),
      ab: Math.round(s.averageBitrate),
      sw: s.switches,
      v: s.verdict,
    })),
    probe: licenseProbe ? { ks: licenseProbe.keySystem, ok: licenseProbe.ok, st: licenseProbe.httpStatus ?? null, ms: licenseProbe.latencyMs ?? null, k: licenseProbe.kind } : undefined,
  };
}

const round = (n) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);

async function pipeThrough(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DECODED_BYTES) {
      await reader.cancel();
      throw new Error("Report is too large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function encodeReport(report) {
  const json = new TextEncoder().encode(JSON.stringify(report));
  const compressed = await pipeThrough(json, new CompressionStream("deflate-raw"));
  return bytesToBase64Url(compressed);
}

export async function decodeReport(encoded) {
  if (!encoded || encoded.length > 200_000) throw new Error("Missing or oversized report data");
  const bytes = base64ToBytes(encoded);
  const json = await pipeThrough(bytes, new DecompressionStream("deflate-raw"));
  const report = JSON.parse(new TextDecoder().decode(json));
  if (report?.v !== REPORT_VERSION) throw new Error("Unsupported report version");
  return report;
}

const RULES_BY_ID = new Map(ALL_RULES.map((r) => [r.id, r]));

/** Re-attaches rule titles, fixes and spec links (kept out of the URL to keep links short). */
export function hydrateFindings(findings) {
  return findings.map((f) => {
    const rule = RULES_BY_ID.get(f.r);
    return { ruleId: f.r, severity: f.s, message: f.m, where: f.w, title: rule?.title ?? f.r, fix: rule?.fix, spec: rule?.spec, category: rule?.category ?? "structure" };
  });
}

export function reportToMarkdown(report) {
  const lines = [];
  lines.push(`# StreamDoctor report`, "");
  lines.push(`- **Stream:** ${report.url ?? "pasted manifest"}`);
  lines.push(`- **Format:** ${report.format.toUpperCase()} (${report.live ? "live" : "VOD"})${report.duration ? `, ${formatDuration(report.duration)}` : ""}`);
  lines.push(`- **Score:** ${report.score}/100 — ${report.counts.error} errors, ${report.counts.warning} warnings, ${report.counts.info} notes`);
  lines.push(`- **Analysed:** ${report.at}`, "");

  lines.push("## Findings", "");
  if (!report.findings.length) lines.push("No issues found.");
  for (const f of hydrateFindings(report.findings)) {
    lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}** — ${f.message}${f.fix ? `\n  - Fix: ${f.fix}` : ""}${f.spec ? `\n  - Spec: [${f.spec.name}](${f.spec.url})` : ""}`);
  }

  lines.push("", "## Bitrate ladder", "", "| Resolution | Bitrate | Codec |", "|---|---|---|");
  for (const r of report.ladder) lines.push(`| ${r.h ? `${r.w}×${r.h}` : "–"} | ${formatBitrate(r.b)} | ${r.c ?? "–"} |`);

  lines.push("", "## DRM", "");
  if (!report.drm.p) lines.push("Not protected.");
  else {
    lines.push(`- Systems: ${report.drm.sys.map((s) => s.n).join(", ") || "none signalled"}`);
    lines.push(`- Scheme: ${report.drm.sch.join(", ") || "unknown"}`);
    if (report.drm.mk.length) lines.push(`- Key IDs (manifest): ${report.drm.mk.map(formatUuid).join(", ")}`);
    if (report.drm.ik.length) lines.push(`- Key IDs (init segment): ${report.drm.ik.map(formatUuid).join(", ")}`);
  }

  if (report.sim?.length) {
    lines.push("", `## Network simulation (segments ≈ ${report.seg}s)`, "", "| Network | Startup | Stalls | Stall time | Avg bitrate | Verdict |", "|---|---|---|---|---|---|");
    for (const s of report.sim) lines.push(`| ${s.n} | ${formatDuration(s.st)} | ${s.rc} | ${formatDuration(s.rt)} | ${formatBitrate(s.ab)} | ${s.v} |`);
  }

  lines.push("", "## Device compatibility (typical support)", "", "| Target | Status | Notes |", "|---|---|---|");
  for (const c of report.compat) lines.push(`| ${c.n} | ${c.s} | ${c.why.join("; ") || ""} |`);
  lines.push("", "_Generated by StreamDoctor. Device support is typical, not guaranteed — verify on real hardware._");
  return lines.join("\n");
}
