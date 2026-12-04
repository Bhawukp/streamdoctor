"use client";

import { useMemo, useState } from "react";
import { CATEGORIES } from "@/lib/rules/engine.js";
import { CATEGORY_WHY } from "@/lib/primers.js";
import { Explain, useBeginnerMode } from "./Learn.js";

const SEVERITY_LABEL = { error: "Error", warning: "Warning", info: "Note" };

export function SeverityBadge({ severity }) {
  return <span className={`sev sev-${severity}`}>{SEVERITY_LABEL[severity] ?? severity}</span>;
}

function findingMarkdown(f) {
  return `**[${f.severity.toUpperCase()}] ${f.title}**\n${f.message}${f.fix ? `\n\nFix: ${f.fix}` : ""}${f.spec ? `\nSpec: ${f.spec.name} — ${f.spec.url}` : ""}`;
}

/** Findings as a treatment plan: filter, expand for the prescription, tick off what you've fixed. */
export function FindingsList({ findings, onToast }) {
  const [severity, setSeverity] = useState("all");
  const [open, setOpen] = useState(() => new Set(findings.length && findings[0].severity === "error" ? [0] : []));
  const [treated, setTreated] = useState(() => new Set());
  const [beginner] = useBeginnerMode();

  const counts = useMemo(() => {
    const c = { all: findings.length, error: 0, warning: 0, info: 0 };
    for (const f of findings) c[f.severity]++;
    return c;
  }, [findings]);
  const shown = findings.map((f, i) => ({ f, i })).filter(({ f }) => severity === "all" || f.severity === severity);
  // Progress counts errors and warnings; notes only count when there's nothing else.
  const urgent = findings.map((_, i) => i).filter((i) => findings[i].severity !== "info");
  const pool = urgent.length ? urgent : findings.map((_, i) => i);
  const actionable = pool.length;
  const done = pool.filter((i) => treated.has(i)).length;

  if (!findings.length) {
    return (
      <div className="empty">
        <b>Clean bill of health</b>
        This stream passes every check StreamDoctor runs. Try the network simulator or the player lab next.
      </div>
    );
  }

  const toggle = (setter, i) =>
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <>
      <div className="plan-bar">
        <div className="seg" role="group" aria-label="Filter by severity">
          {["all", "error", "warning", "info"].map((s) => (
            <button key={s} aria-pressed={severity === s} onClick={() => setSeverity(s)} disabled={s !== "all" && !counts[s]}>
              {s === "all" ? "All" : <SeverityBadge severity={s} />} <span className="tnum">{counts[s]}</span>
            </button>
          ))}
        </div>
        <div className="progress" aria-live="polite">
          <span>
            {done} of {actionable} treated{done === actionable && actionable > 0 ? " — discharge ready ✓" : ""}
          </span>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.min(100, (done / actionable) * 100)}%` }} />
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(open.size ? new Set() : new Set(findings.map((_, i) => i)))}>
          {open.size ? "Collapse all" : "Expand all"}
        </button>
      </div>

      <ul className="findings">
        {shown.map(({ f, i }) => {
          const isOpen = open.has(i);
          return (
            <li key={`${f.ruleId}-${i}`} className="finding" data-open={isOpen} data-treated={treated.has(i)}>
              <div className="finding-row">
                <input type="checkbox" className="check" checked={treated.has(i)} onChange={() => toggle(setTreated, i)} aria-label={`Mark "${f.title}" as treated`} />
                <span className="sev-col">
                  <SeverityBadge severity={f.severity} />
                </span>
                <div>
                  <button className="expand" aria-expanded={isOpen} onClick={() => toggle(setOpen, i)}>
                    <h3>{f.title}</h3>
                  </button>
                  <p className="msg">
                    <Explain>{f.message}</Explain>
                  </p>
                </div>
                <button className="chev-btn" aria-label={isOpen ? "Hide details" : "Show details"} aria-expanded={isOpen} onClick={() => toggle(setOpen, i)}>
                  <span className="chev" aria-hidden="true">
                    ›
                  </span>
                </button>
              </div>
              {isOpen && (
                <div className="finding-more">
                  {beginner && CATEGORY_WHY[f.category] && (
                    <div className="why">
                      <b>Why it matters</b>
                      <Explain>{CATEGORY_WHY[f.category]}</Explain>
                    </div>
                  )}
                  {f.fix && (
                    <div className="rx">
                      <b>Rx</b>
                      <Explain>{f.fix}</Explain>
                    </div>
                  )}
                  <div className="finding-meta">
                    <span>{CATEGORIES[f.category] ?? f.category}</span>
                    {f.where && <span className="mono">{f.where}</span>}
                    {f.spec && (
                      <a href={f.spec.url} target="_blank" rel="noopener noreferrer">
                        {f.spec.name} ↗
                      </a>
                    )}
                    <code>{f.ruleId}</code>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => navigator.clipboard?.writeText(findingMarkdown(f)).then(() => onToast?.("Finding copied as Markdown"))}
                    >
                      Copy for ticket
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
