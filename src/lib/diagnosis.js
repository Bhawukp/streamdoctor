import { formatBitrate } from "./ladder.js";

/**
 * One-sentence, plain-English verdict shown at the top of a case.
 * @returns {{ tone: "healthy"|"watch"|"critical", headline: string, detail: string }}
 */
export function diagnose(analysis, simResults) {
  const { rules, ladder, model, drm } = analysis;
  const errors = rules.findings.filter((f) => f.severity === "error");
  const warnings = rules.findings.filter((f) => f.severity === "warning");
  const poorNets = (simResults ?? []).filter((s) => s.verdict === "poor").map((s) => s.profile?.name ?? s.name);

  if (errors.length) {
    const first = errors[0];
    return {
      tone: "critical",
      headline: errors.length === 1 ? `Needs treatment: ${lower(first.title)}.` : `Needs treatment: ${errors.length} errors, starting with ${lower(first.title)}.`,
      detail: first.message,
    };
  }

  const kind = model.isLive ? "live stream" : "stream";
  const drmNote = drm.systems.length ? ` Protected with ${drm.systems.map((s) => s.name).join(" + ")}.` : "";
  if (poorNets.length) {
    const floor = ladder.min ? ` — the lowest quality needs ${formatBitrate(ladder.min)}` : "";
    return {
      tone: "watch",
      headline: `Mostly healthy, but it stalls on ${list(poorNets)}${floor}.`,
      detail: `${warnings.length} warning${warnings.length === 1 ? "" : "s"} to review.${drmNote}`,
    };
  }
  if (warnings.length) {
    return {
      tone: "watch",
      headline: `A healthy ${kind} with ${warnings.length} thing${warnings.length === 1 ? "" : "s"} worth fixing.`,
      detail: `Most important: ${lower(warnings[0].title)}.${drmNote}`,
    };
  }
  return {
    tone: "healthy",
    headline: `A healthy ${kind}. Nothing to treat.`,
    detail: `${ladder.rungs.length} video renditions${ladder.rungs.length ? ` from ${formatBitrate(ladder.min)} to ${formatBitrate(ladder.max)}` : ""}.${drmNote}`,
  };
}

const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function list(items) {
  const unique = [...new Set(items)];
  if (unique.length <= 2) return unique.join(" and ");
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]}`;
}
