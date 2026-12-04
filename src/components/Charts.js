"use client";

import { useRef, useState } from "react";
import { formatBitrate, formatDuration } from "@/lib/ladder.js";
import { CODEC_LABELS } from "@/lib/codecs.js";

const CODEC_COLORS = {
  avc: "oklch(23% 0.02 265)",
  hevc: "oklch(52% 0.11 245)",
  av1: "oklch(56% 0.13 158)",
  vp9: "oklch(48% 0.15 300)",
  dolbyvision: "oklch(68% 0.15 70)",
  unknown: "oklch(70% 0.02 265)",
};

/** Bitrate ladder as a "growth chart". Hovering a bar highlights it (and the table row via onHover). */
export function LadderChart({ rungs, hot, onHover }) {
  if (!rungs.length) return <div className="empty"><b>No video renditions</b>This manifest has no video ladder to chart.</div>;
  const W = 760;
  const H = 280;
  const pad = { l: 8, r: 8, t: 34, b: 46 };
  const max = Math.max(...rungs.map((r) => r.bitrate));
  const slot = (W - pad.l - pad.r) / rungs.length;
  const barW = Math.max(6, Math.min(56, slot * 0.62));
  const codecs = [...new Set(rungs.map((r) => r.codec ?? "unknown"))];
  const showLabels = rungs.length <= 14;

  return (
    <figure style={{ margin: 0 }}>
      <svg
        className="chart"
        data-hovering={hot !== null && hot !== undefined}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Bitrate ladder with ${rungs.length} renditions from ${formatBitrate(rungs[0].bitrate)} to ${formatBitrate(max)}`}
        onMouseLeave={() => onHover?.(null)}
      >
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} className="gridline" x1={pad.l} x2={W - pad.r} y1={H - pad.b - (H - pad.t - pad.b) * f} y2={H - pad.b - (H - pad.t - pad.b) * f} />
        ))}
        <line className="axis" x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} />
        {rungs.map((r, i) => {
          const h = Math.max(2, ((H - pad.t - pad.b) * r.bitrate) / max);
          const x = pad.l + slot * i + (slot - barW) / 2;
          const y = H - pad.b - h;
          const isHot = hot === i;
          return (
            <g key={i} className="bar-group" data-hot={isHot} onMouseEnter={() => onHover?.(i)} style={{ cursor: "default" }}>
              <rect x={pad.l + slot * i} y={pad.t - 20} width={slot} height={H - pad.t - pad.b + 20} fill="transparent" />
              <rect className="bar reveal" style={{ animationDelay: `${i * 40}ms` }} x={x} y={y} width={barW} height={h} fill={CODEC_COLORS[r.codec] ?? CODEC_COLORS.unknown} opacity="0.9" />
              {(showLabels || isHot) && (
                <text x={x + barW / 2} y={y - 8} textAnchor="middle" style={isHot ? { fill: "var(--signal)", fontWeight: 700 } : undefined}>
                  {formatBitrate(r.bitrate)}
                </text>
              )}
              {(showLabels || isHot || i % 3 === 0) && (
                <text x={x + barW / 2} y={H - pad.b + 18} textAnchor="middle">
                  {r.height ? `${r.height}p` : "?"}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="legend">
        {codecs.map((c) => (
          <span key={c}>
            <i className="box" style={{ background: CODEC_COLORS[c] ?? CODEC_COLORS.unknown }} />
            {CODEC_LABELS[c] ?? "Codec not declared"}
          </span>
        ))}
        <span className="faint">Hover a bar to inspect it</span>
      </figcaption>
    </figure>
  );
}

/**
 * Oscilloscope-style multi-series line chart with a hover crosshair.
 * series: [{ key, label, color, unit: "s"|"bps", area?: boolean, step?: boolean, dashed?: boolean }]
 */
export function ScopeChart({ title, points, series, xKey = "t", markers = [], height = 220, emptyText = "Waiting for data…" }) {
  const ref = useRef(null);
  const [hover, setHover] = useState(null);
  const W = 760;
  const H = height;
  const pad = { l: 46, r: 70, t: 12, b: 26 };

  if (!points?.length) {
    return (
      <div className="scope">
        <div className="scope-title"><span>{title}</span></div>
        <div style={{ height: H * 0.6, display: "grid", placeItems: "center", fontFamily: "var(--mono)", fontSize: "0.8rem" }}>{emptyText}</div>
      </div>
    );
  }

  const tMin = points[0][xKey];
  const tMax = Math.max(points[points.length - 1][xKey], tMin + 1);
  const left = series.filter((s) => s.unit === "s");
  const right = series.filter((s) => s.unit !== "s");
  const maxOf = (ss) => Math.max(1, ...points.flatMap((p) => ss.map((s) => p[s.key] ?? 0)));
  const lMax = maxOf(left) * 1.1;
  const rMax = maxOf(right) * 1.1;
  const x = (t) => pad.l + ((W - pad.l - pad.r) * (t - tMin)) / (tMax - tMin);
  const y = (v, s) => H - pad.b - ((H - pad.t - pad.b) * (v ?? 0)) / (s.unit === "s" ? lMax : rMax);

  const path = (s) => {
    const pts = points.filter((p) => p[s.key] !== null && p[s.key] !== undefined);
    if (!pts.length) return "";
    let d = `M ${x(pts[0][xKey])} ${y(pts[0][s.key], s)}`;
    for (const p of pts.slice(1)) d += s.step ? ` H ${x(p[xKey])} V ${y(p[s.key], s)}` : ` L ${x(p[xKey])} ${y(p[s.key], s)}`;
    return d;
  };

  function onMove(e) {
    const rect = ref.current.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const t = tMin + ((px - pad.l) / (W - pad.l - pad.r)) * (tMax - tMin);
    let best = points[0];
    for (const p of points) if (Math.abs(p[xKey] - t) < Math.abs(best[xKey] - t)) best = p;
    setHover({ p: best, left: (x(best[xKey]) / W) * 100 });
  }

  const fmt = (v, s) => (s.unit === "s" ? `${(v ?? 0).toFixed(1)}s` : formatBitrate(v));

  return (
    <div className="scope">
      <div className="scope-title">
        <span>{title}</span>
        <span>{formatDuration(tMax - tMin)}</span>
      </div>
      <div style={{ position: "relative" }}>
        <svg ref={ref} className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line className="gridline" x1={pad.l} x2={W - pad.r} y1={H - pad.b - (H - pad.t - pad.b) * f} y2={H - pad.b - (H - pad.t - pad.b) * f} />
              {left.length > 0 && (
                <text x={pad.l - 6} y={H - pad.b - (H - pad.t - pad.b) * f + 4} textAnchor="end">{Math.round(lMax * f)}s</text>
              )}
              {right.length > 0 && (
                <text x={W - pad.r + 6} y={H - pad.b - (H - pad.t - pad.b) * f + 4}>{formatBitrate(rMax * f)}</text>
              )}
            </g>
          ))}
          {markers.map((m, i) => (
            <line key={i} x1={x(m)} x2={x(m)} y1={pad.t} y2={H - pad.b} stroke="var(--alarm)" strokeWidth="1.5" strokeDasharray="3 3" />
          ))}
          {series.map((s) => (
            <g key={s.key}>
              {s.area && <path d={`${path(s)} L ${x(points[points.length - 1][xKey])} ${H - pad.b} L ${x(points[0][xKey])} ${H - pad.b} Z`} fill={s.color} opacity="0.16" />}
              <path d={path(s)} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "5 4" : undefined} style={{ filter: `drop-shadow(0 0 3px ${s.color})` }} />
            </g>
          ))}
          {hover && <line x1={x(hover.p[xKey])} x2={x(hover.p[xKey])} y1={pad.t} y2={H - pad.b} stroke="var(--phosphor)" strokeWidth="1" opacity="0.6" />}
          <text x={pad.l} y={H - 6}>{formatDuration(0)}</text>
        </svg>
        {hover && (
          <div className="tooltip" style={{ left: `${hover.left}%`, top: 12 }}>
            t={hover.p[xKey].toFixed(1)}s · {series.map((s) => `${s.label} ${fmt(hover.p[s.key], s)}`).join(" · ")}
          </div>
        )}
      </div>
      <div className="legend">
        {series.map((s) => (
          <span key={s.key}>
            <i style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        {markers.length > 0 && (
          <span>
            <i style={{ background: "var(--alarm)" }} />
            Stall
          </span>
        )}
      </div>
    </div>
  );
}
