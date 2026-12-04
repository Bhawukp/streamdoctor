"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { decodeReport, hydrateFindings, reportToMarkdown } from "@/lib/report/report.js";
import { formatBitrate, formatDuration } from "@/lib/ladder.js";
import { formatUuid } from "@/lib/bytes.js";
import { Monitor } from "./Monitor.js";
import { FindingsList } from "./Findings.js";
import { LadderChart } from "./Charts.js";
import { CompatTable, verdictLabel } from "./Tables.js";
import { Tags } from "./StreamDoctorApp.js";

function readHash() {
  return new URLSearchParams(window.location.hash.slice(1)).get("r");
}

export function ReportView() {
  const [state, setState] = useState({ status: "loading" });
  const [toast, setToast] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const encoded = readHash();
      if (!encoded) {
        if (!cancelled) setState({ status: "error", error: "This link has no report in it. Create one from the Report section after examining a stream." });
        return;
      }
      decodeReport(encoded)
        .then((report) => !cancelled && setState({ status: "done", report }))
        .catch((err) => !cancelled && setState({ status: "error", error: `This report link is damaged or from a newer version (${err.message}).` }));
    };
    queueMicrotask(load);
    window.addEventListener("hashchange", load);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", load);
    };
  }, []);

  if (state.status === "loading") {
    return (
      <div className="status" role="status" style={{ paddingTop: "3rem" }}>
        <span className="spinner" aria-hidden="true" /> Opening the case file…
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div style={{ paddingTop: "3rem", maxWidth: 640 }}>
        <div className="alert" role="alert">
          <b>Can&apos;t open this report</b>
          {state.error}
        </div>
        <p>
          <Link href="/">← Examine a stream</Link>
        </p>
      </div>
    );
  }

  const r = state.report;
  const tone = r.counts.error ? "critical" : r.counts.warning ? "watch" : "healthy";
  const vitals = [
    { label: "Score", value: r.score, unit: "/100", tone: tone === "critical" ? "alarm" : tone === "watch" ? "amber" : "" },
    { label: "Errors", value: r.counts.error, tone: r.counts.error ? "alarm" : "" },
    { label: "Warnings", value: r.counts.warning, tone: r.counts.warning ? "amber" : "" },
    { label: r.live ? "Live" : "Rungs", value: r.live ? "●" : r.ladder.length },
  ];

  return (
    <article className="casefile reveal">
      <header className="case-head">
        <div>
          <div className="case-id">
            <span className="eyebrow">
              Shared case file · <b>read-only</b> · {new Date(r.at).toLocaleString()}
            </span>
            <Tags tags={[r.format, r.live ? "live" : "vod", ...(r.drm.sys.length ? ["drm"] : [])]} />
          </div>
          <p className="case-url">{r.url ?? "Pasted manifest"}</p>
          <p className="diagnosis" data-tone={tone}>
            <em>{tone === "critical" ? "Needs treatment." : tone === "watch" ? "Worth a look." : "Healthy."}</em> {r.counts.error} errors, {r.counts.warning} warnings,{" "}
            {r.counts.info} notes.
          </p>
          <div className="case-actions">
            <button
              className="btn"
              onClick={() =>
                navigator.clipboard?.writeText(reportToMarkdown(r)).then(() => {
                  setToast(Date.now());
                })
              }
            >
              Copy as Markdown
            </button>
            <Link className="btn btn-primary" href="/">
              Examine your own stream →
            </Link>
          </div>
        </div>
        <Monitor state="done" tone={tone} vitals={vitals} label={`${r.format.toUpperCase()} · shared vitals`} />
      </header>

      <section className="chart-layout" style={{ gridTemplateColumns: "1fr" }}>
        <div className="sheet">
          <h2>Treatment plan</h2>
          <FindingsList findings={hydrateFindings(r.findings)} />

          <h2 style={{ marginTop: "2.5rem" }}>Ladder growth chart</h2>
          <LadderChart rungs={r.ladder.map((x) => ({ bitrate: x.b, width: x.w, height: x.h, codec: x.c }))} />

          {r.sim?.length > 0 && (
            <>
              <h2 style={{ marginTop: "2.5rem" }}>Network ward</h2>
              <p className="muted small">Simulated, not measured. Segments ≈ {r.seg}s.</p>
              <div className="ward">
                {r.sim.map((s) => (
                  <div key={s.id} className="bed">
                    <span className="bed-name">{s.n}</span>
                    <span className={`bed-verdict v-${s.v}`}>{verdictLabel(s.v)}</span>
                    <span className="bed-stat">
                      start {formatDuration(s.st)} · {s.rc} stall{s.rc === 1 ? "" : "s"}
                    </span>
                    <span className="bed-stat">avg {formatBitrate(s.ab)}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          <h2 style={{ marginTop: "2.5rem" }}>DRM</h2>
          {!r.drm.p ? (
            <p className="muted">Not protected.</p>
          ) : (
            <dl className="kv">
              <dt>Systems</dt>
              <dd>{r.drm.sys.map((s) => s.n).join(", ") || "—"}</dd>
              <dt>Scheme</dt>
              <dd>{r.drm.sch.join(", ") || "unknown"}</dd>
              <dt>Key IDs (manifest)</dt>
              <dd className="mono small">{r.drm.mk.map(formatUuid).join(", ") || "—"}</dd>
              <dt>Key IDs (init)</dt>
              <dd className="mono small">{r.drm.ik.map(formatUuid).join(", ") || "not read"}</dd>
              {r.probe && (
                <>
                  <dt>License check</dt>
                  <dd className={r.probe.ok ? "st-yes" : "st-no"}>
                    {r.probe.k === "challenge-only"
                      ? "License request generated (not sent)"
                      : `${r.probe.ok ? "Succeeded" : "Failed"}${r.probe.st ? ` — HTTP ${r.probe.st}` : ""}${r.probe.ms ? `, ${r.probe.ms} ms` : ""}`}{" "}
                    <span className="faint small">({r.probe.ks}; server details redacted)</span>
                  </dd>
                </>
              )}
            </dl>
          )}

          <h2 style={{ marginTop: "2.5rem" }}>Device prognosis</h2>
          <CompatTable rows={r.compat.map((c) => ({ target: c.t, name: c.n, status: c.s, reasons: c.why }))} />
        </div>
      </section>
      {toast && (
        <div key={toast} className="toast" role="status">
          Report copied as Markdown
        </div>
      )}
    </article>
  );
}
