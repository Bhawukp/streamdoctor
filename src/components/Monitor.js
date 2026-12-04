"use client";

import { useEffect, useMemo, useState } from "react";

const W = 600;
const H = 130;
const MID = 72;

/** One PQRST complex starting at x. `irregular` widens/narrows beats for the "arrhythmia" look. */
function beat(x, w, amp) {
  const u = w / 20;
  return [
    `L ${x + u * 2} ${MID}`,
    `Q ${x + u * 3} ${MID - 8 * amp} ${x + u * 4} ${MID}`,
    `L ${x + u * 6} ${MID}`,
    `L ${x + u * 6.6} ${MID + 7 * amp}`,
    `L ${x + u * 7.4} ${MID - 52 * amp}`,
    `L ${x + u * 8.3} ${MID + 16 * amp}`,
    `L ${x + u * 9} ${MID}`,
    `L ${x + u * 11} ${MID}`,
    `Q ${x + u * 13} ${MID - 14 * amp} ${x + u * 15} ${MID}`,
    `L ${x + w} ${MID}`,
  ].join(" ");
}

function tracePath(tone) {
  // Two identical halves so a -50% translate loops seamlessly.
  const half = [];
  const widths = tone === "critical" ? [110, 70, 150, 95, 175] : [120, 120, 120, 120, 120];
  const amps = tone === "critical" ? [1, 0.55, 1.15, 0.7, 0.9] : tone === "watch" ? [0.85, 0.85, 0.85, 0.85, 0.85] : [1, 1, 1, 1, 1];
  let x = 0;
  for (let i = 0; i < widths.length; i++) {
    half.push({ x, w: widths[i], a: amps[i] });
    x += widths[i];
  }
  const total = x;
  let d = `M 0 ${MID}`;
  for (const rep of [0, total]) for (const b of half) d += " " + beat(b.x + rep, b.w, b.a);
  return { d, total };
}

export function useCountUp(target, duration = 900) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (target === null || target === undefined) return undefined;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf;
    const start = performance.now();
    const tick = (now) => {
      const p = reduce ? 1 : Math.min(1, (now - start) / duration);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return target === null || target === undefined ? null : value;
}

export const STAGES = ["Intake", "Fetch", "Parse", "Examine", "Diagnose"];

/**
 * @param {{ state: "idle"|"working"|"done", tone?: string, stage?: number, vitals?: {label:string, value:any, unit?:string, tone?:string}[], label?: string }} props
 */
export function Monitor({ state = "idle", tone = "healthy", stage = -1, vitals = [], label = "Lead II · stream vitals" }) {
  const effectiveTone = state === "done" ? tone : "healthy";
  const { d, total } = useMemo(() => tracePath(effectiveTone), [effectiveTone]);
  const speed = state === "working" ? 0.9 : effectiveTone === "critical" ? 3.2 : 4.5;
  const scale = W / total;

  return (
    <div className="monitor" role="group" aria-label="Stream vitals monitor">
      <div className="monitor-head">
        <span>{label}</span>
        <span className={state === "working" ? "rec" : undefined}>{state === "working" ? "Examining" : state === "done" ? "Result" : "Standby"}</span>
      </div>
      <svg className="ekg" data-tone={effectiveTone} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="sweepFade" x1="0" x2="1">
            <stop offset="0" stopColor="var(--monitor)" stopOpacity="0" />
            <stop offset="1" stopColor="var(--monitor)" stopOpacity="0.95" />
          </linearGradient>
        </defs>
        <g className="grid">
          {Array.from({ length: 13 }, (_, i) => (
            <line key={`v${i}`} x1={i * 50} x2={i * 50} y1="0" y2={H} />
          ))}
          {Array.from({ length: 5 }, (_, i) => (
            <line key={`h${i}`} x1="0" x2={W} y1={i * 32 + 8} y2={i * 32 + 8} />
          ))}
        </g>
        <g transform={`scale(${scale * 2.2} 1)`}>
          <g className="ekg-run" style={{ animationDuration: `${speed}s` }}>
            <path className="trace" d={d} vectorEffect="non-scaling-stroke" />
          </g>
        </g>
        <rect className="sweep" x={W - 90} y="0" width="90" height={H} />
      </svg>
      {state === "working" ? (
        <ol className="stages" aria-label="Progress">
          {STAGES.map((s, i) => (
            <li key={s} data-state={i < stage ? "done" : i === stage ? "active" : "todo"}>
              {i < stage ? "✓ " : ""}
              {s}
            </li>
          ))}
        </ol>
      ) : (
        <div className="vitals">
          {vitals.map((v) => (
            <div key={v.label} className={`vital ${v.tone ?? ""}`}>
              <span>{v.label}</span>
              <strong>
                {v.value ?? "--"}
                {v.unit && v.value !== null && v.value !== undefined ? <small>{v.unit}</small> : null}
              </strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
