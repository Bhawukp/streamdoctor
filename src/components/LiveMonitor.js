"use client";

import { useEffect, useRef, useState } from "react";
import { parseHls } from "@/lib/hls/parseHls.js";
import { parseDash } from "@/lib/dash/parseDash.js";
import { createLiveTracker, pollInterval } from "@/lib/live/monitor.js";
import { formatDuration } from "@/lib/ladder.js";
import { SeverityBadge } from "./Findings.js";

function targetFor(analysis) {
  const { model, mediaPlaylists, input } = analysis;
  if (model.format === "dash" || model.kind === "media") return { url: input.url, label: model.format === "dash" ? "MPD" : "media playlist" };
  const video = mediaPlaylists.find((m) => m.role === "video") ?? mediaPlaylists[0];
  const uri = video?.uri ?? model.variants.find((v) => v.uri)?.uri;
  return uri ? { url: uri, label: video?.label ?? "media playlist" } : null;
}

export function LiveMonitor({ analysis, fetcher }) {
  const target = targetFor(analysis);
  const targetUrl = target?.url;
  const [running, setRunning] = useState(false);
  const [state, setState] = useState({ samples: [], events: [], snapshot: null, error: null, polls: 0 });
  const timer = useRef(null);
  const interval = pollInterval(analysis.model);

  useEffect(() => {
    if (!running || !targetUrl) return undefined;
    const tracker = createLiveTracker();
    let cancelled = false;
    let polls = 0;
    async function poll() {
      try {
        const res = await fetcher.text(targetUrl, { kind: "manifest" });
        const model = analysis.model.format === "dash" ? parseDash(res.text, res.finalUrl) : parseHls(res.text, res.finalUrl);
        const r = tracker.observe(model, Date.now());
        polls++;
        if (!cancelled) setState({ ...r, error: null, polls });
      } catch (err) {
        if (!cancelled) setState((s) => ({ ...s, error: err.message }));
      }
      if (!cancelled) timer.current = setTimeout(poll, interval * 1000);
    }
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer.current);
    };
  }, [running, targetUrl, analysis.model, fetcher, interval]);

  if (!analysis.model.isLive) {
    return (
      <div className="empty">
        <b>This is a VOD stream</b>
        The live monitor watches live playlists and MPDs for stalls, sequence jumps and discontinuities. Try the &quot;Unified live&quot; or &quot;DASH-IF livesim&quot; cases.
      </div>
    );
  }
  if (!target?.url) {
    return (
      <div className="empty">
        <b>Nothing to poll</b>
        The live monitor needs the stream&apos;s URL. Examine it by URL instead of pasting it.
      </div>
    );
  }

  const snap = state.snapshot;
  const pill = !running ? "idle" : snap?.endList ? "ended" : snap?.stale ? "stale" : "advancing";
  const bars = state.samples.slice(-60);
  const maxAdv = Math.max(1, ...bars.map((b) => Math.abs(b.advanced ?? 0)));

  return (
    <>
      <div className="sheet-head">
        <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
          <span className="pulse-pill" data-state={pill}>
            {pill === "idle" ? "Not watching" : pill}
          </span>
          <span className="small muted">
            Polling the {target.label} every {interval}s{analysis.model.format === "hls" ? " (target duration)" : ""}
          </span>
        </div>
        <button className={running ? "btn" : "btn btn-primary"} onClick={() => setRunning((r) => !r)}>
          {running ? "■ Stop watching" : "● Start watching"}
        </button>
      </div>

      <div className="stats" style={{ marginBottom: "1rem" }}>
        <div className="stat"><span>Polls</span><strong>{state.polls}</strong></div>
        {analysis.model.format === "hls" ? (
          <>
            <div className="stat"><span>Media sequence</span><strong>{snap?.mediaSequence ?? "–"}</strong></div>
            <div className="stat"><span>Segments</span><strong>{snap?.segmentCount ?? "–"}</strong></div>
            <div className="stat"><span>Target</span><strong>{snap?.targetDuration ? `${snap.targetDuration}s` : "–"}</strong></div>
          </>
        ) : (
          <>
            <div className="stat"><span>Periods</span><strong>{snap?.periods ?? "–"}</strong></div>
            <div className="stat"><span>Update period</span><strong>{snap?.minimumUpdatePeriod ? `${snap.minimumUpdatePeriod}s` : "–"}</strong></div>
          </>
        )}
        <div className="stat"><span>Window</span><strong>{snap ? formatDuration(snap.window) : "–"}</strong></div>
      </div>

      <div className="scope">
        <div className="scope-title">
          <span>{analysis.model.format === "hls" ? "Segments gained per poll" : "MPD updates per poll"}</span>
          <span>{bars.length} polls</span>
        </div>
        <svg className="chart" viewBox="0 0 600 90" role="img" aria-label="Manifest progress per poll" preserveAspectRatio="none">
          <line className="gridline" x1="0" x2="600" y1="80" y2="80" />
          {bars.map((b, i) => {
            const h = ((Math.abs(b.advanced ?? 0) || (b.stale ? 0 : 0.08)) / maxAdv) * 70;
            const color = b.stale || (b.advanced ?? 0) < 0 ? "var(--alarm)" : "var(--phosphor)";
            return <rect key={b.now} x={i * 10 + 1} y={80 - Math.max(2, h)} width="8" height={Math.max(2, h)} fill={color} className="reveal" />;
          })}
        </svg>
        {!bars.length && <div className="small" style={{ fontFamily: "var(--mono)" }}>Press start — each bar is one reload of the {target.label}.</div>}
      </div>

      {state.error && <div className="error-box">Last poll failed: {state.error}</div>}

      <h3>Chart notes</h3>
      <ul className="events" aria-live="polite">
        {state.events.length === 0 && <li style={{ display: "block" }} className="faint">No observations yet.</li>}
        {state.events.map((e, i) => (
          <li key={`${e.at}-${i}`}>
            <time>{new Date(e.at).toLocaleTimeString()}</time>
            <SeverityBadge severity={e.severity} />
            <span>{e.message}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
