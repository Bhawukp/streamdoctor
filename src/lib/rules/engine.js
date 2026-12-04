export const SPECS = {
  rfc8216: (section) => ({ name: `RFC 8216 §${section}`, url: `https://datatracker.ietf.org/doc/html/rfc8216#section-${section}` }),
  appleHls: { name: "Apple HLS Authoring Specification", url: "https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices" },
  dash: (section) => ({ name: `ISO/IEC 23009-1 (MPEG-DASH)${section ? ` §${section}` : ""}`, url: "https://www.iso.org/standard/83314.html" }),
  dashIop: { name: "DASH-IF Interoperability Points", url: "https://dashif.org/guidelines/" },
  dashIfCp: { name: "DASH-IF Content Protection identifiers", url: "https://dashif.org/identifiers/content_protection/" },
  cenc: { name: "ISO/IEC 23001-7 (Common Encryption)", url: "https://www.iso.org/standard/84637.html" },
  w3cEme: { name: "W3C Encrypted Media Extensions", url: "https://www.w3.org/TR/encrypted-media-2/" },
  wcag: { name: "WCAG 2.2 — 1.2.2 Captions (Prerecorded)", url: "https://www.w3.org/WAI/WCAG22/Understanding/captions-prerecorded" },
};

export const CATEGORIES = {
  structure: "Manifest structure",
  ladder: "Bitrate ladder",
  live: "Live & DVR",
  drm: "DRM & encryption",
  compat: "Device compatibility",
  accessibility: "Accessibility",
};

export const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const DEDUCTION = { error: 15, warning: 5, info: 0 };

/**
 * @param {object[]} rules
 * @param {object} ctx { model, mediaPlaylists, drm, ladder }
 */
export function runRules(rules, ctx) {
  const findings = [];
  for (const rule of rules) {
    if (rule.formats && !rule.formats.includes(ctx.model.format)) continue;
    let results;
    try {
      results = rule.check(ctx) ?? [];
    } catch (err) {
      results = [];
      findings.push({ ruleId: rule.id, severity: "info", category: rule.category, title: `Rule "${rule.id}" could not run`, message: err.message, spec: rule.spec });
    }
    for (const r of results) {
      findings.push({
        ruleId: rule.id,
        severity: r.severity ?? rule.severity,
        category: rule.category,
        title: rule.title,
        message: r.message,
        fix: r.fix ?? rule.fix,
        spec: rule.spec,
        where: r.where,
      });
    }
  }
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return { findings, score: scoreFindings(findings), counts: countBySeverity(findings) };
}

/** Each failing rule deducts once, so one bad rule repeated over many segments can't zero the score. */
export function scoreFindings(findings) {
  const worstPerRule = new Map();
  for (const f of findings) {
    const prev = worstPerRule.get(f.ruleId);
    if (!prev || SEVERITY_ORDER[f.severity] < SEVERITY_ORDER[prev]) worstPerRule.set(f.ruleId, f.severity);
  }
  let score = 100;
  for (const sev of worstPerRule.values()) score -= DEDUCTION[sev];
  return Math.max(0, score);
}

export function countBySeverity(findings) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
