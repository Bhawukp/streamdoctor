"use client";

import { useEffect, useMemo, useState } from "react";
import { ScopeChart } from "./Charts.js";
import { verdictLabel } from "./Tables.js";
import { formatBitrate, formatDuration } from "@/lib/ladder.js";
import { simulatePlayback } from "@/lib/abr/simulate.js";
import { Term } from "./Learn.js";

/** Runs all network profiles in a Web Worker (falls back to the main thread). State only changes in callbacks. */
export function useSimulation(simInput) {
  const [state, setState] = useState({ input: null, results: null, error: null });

  useEffect(() => {
    if (!simInput?.bitrates?.length) return undefined;
    let cancelled = false;
    let worker;
    const finish = (msg) => {
      if (!cancelled) setState({ input: simInput, results: msg.ok ? msg.results : null, error: msg.ok ? null : msg.error });
    };
    const runInline = () =>
      import("@/lib/abr/simulate.js").then((m) => {
        try {
          finish({ ok: true, results: m.simulateAllProfiles(simInput) });
        } catch (err) {
          finish({ ok: false, error: err.message });
        }
      });
    try {
      worker = new Worker(new URL("../lib/abr/sim.worker.js", import.meta.url), { type: "module" });
      worker.onmessage = (e) => finish(e.data);
      worker.onerror = () => {
        worker.terminate();
        runInline();
      };
      worker.postMessage(simInput);
    } catch {
      runInline();
    }
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [simInput]);

  if (!simInput?.bitrates?.length) return { status: "unavailable" };
  if (state.input !== simInput) return { status: "running" };
  return state.error ? { status: "error", error: state.error } : { status: "done", results: state.results };
}

// Log scale so the slider spends as much travel on 200 kbps–2 Mbps as on 2–20 Mbps.
const toKbps = (pos) => Math.round(Math.exp(Math.log(150) + (pos / 100) * (Math.log(30000) - Math.log(150))));
const toPos = (kbps) => ((Math.log(kbps) - Math.log(150)) / (Math.log(30000) - Math.log(150))) * 100;

export function NetworkPanel({ sim, simulation }) {
  const [selected, setSelected] = useState("flaky-wifi");
  const [pos, setPos] = useState(() => toPos(1500));
  const kbps = toKbps(pos);

  const whatIf = useMemo(() => {
    if (!sim?.bitrates?.length) return null;
    const profile = { id: "custom", name: `Constant ${formatBitrate(kbps * 1000)}`, latencyMs: 60, trace: () => [{ until: 7200, kbps }] };
    return { profile: { id: "custom", name: profile.name, description: "Your what-if network" }, ...simulatePlayback({ ...sim, profile }) };
  }, [sim, kbps]);

  if (simulation.status === "unavailable") {
    return (
      <div className="empty">
        <b>No ladder to simulate</b>
        The simulator needs a bitrate ladder. Examine a multivariant HLS playlist or a DASH MPD (not a single media playlist).
      </div>
    );
  }
  if (simulation.status === "running") {
    return (
      <div className="status" role="status">
        <span className="spinner" aria-hidden="true" /> Admitting six networks to the ward…
      </div>
    );
  }
  if (simulation.status === "error") return <div className="error-box">Simulation failed: {simulation.error}</div>;

  const beds = [...simulation.results, whatIf].filter(Boolean);
  const current = beds.find((r) => r.profile.id === selected) ?? beds[0];
  const stalls = current.timeline.filter((p) => p.stalled).map((p) => p.t);

  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>
        Simulated, not measured: each network replays a realistic throughput trace against this ladder ({sim.bitrates.length} renditions, ~{sim.segmentDuration}s
        segments{sim.segmentDurationAssumed ? ", assumed" : ""}) with a Shaka-style <Term id="abr">ABR</Term>. No video is downloaded, so it works for DRM and geo-blocked streams. For the real thing,
        open the Player lab.
      </p>

      <div className="ward" role="group" aria-label="Network profiles">
        {simulation.results.map((r) => (
          <button key={r.profile.id} className="bed" aria-pressed={selected === r.profile.id} onClick={() => setSelected(r.profile.id)}>
            <span className="bed-name">{r.profile.name}</span>
            <span className={`bed-verdict v-${r.verdict}`}>{verdictLabel(r.verdict)}</span>
            <span className="bed-stat">
              start {formatDuration(r.startupTime)} · {r.rebufferCount} stall{r.rebufferCount === 1 ? "" : "s"}
            </span>
            <span className="bed-stat">avg {formatBitrate(r.averageBitrate)}</span>
          </button>
        ))}
      </div>

      <div className="whatif">
        <b>What if?</b>
        <input
          type="range"
          min="0"
          max="100"
          step="0.5"
          value={pos}
          aria-label="Constant network bandwidth"
          onChange={(e) => {
            setPos(Number(e.target.value));
            setSelected("custom");
          }}
        />
        <span className="readout">
          {formatBitrate(kbps * 1000)} → <span className={`v-${whatIf.verdict}`}>{verdictLabel(whatIf.verdict)}</span>
        </span>
      </div>

      <div className="sheet-head" style={{ marginBottom: "0.5rem" }}>
        <div>
          <h3 style={{ margin: 0 }}>{current.profile.name}</h3>
          <p className="muted small">{current.profile.description}</p>
        </div>
        <div className="stats stats-5">
          <div className="stat"><span>Startup</span><strong>{formatDuration(current.startupTime)}</strong></div>
          <div className="stat"><span><Term id="stall">Stalls</Term></span><strong className={current.rebufferCount ? "st-no" : undefined}>{current.rebufferCount}</strong></div>
          <div className="stat"><span>Stall time</span><strong>{formatDuration(current.rebufferTime)}</strong></div>
          <div className="stat"><span><Term id="bitrate">Avg quality</Term></span><strong>{formatBitrate(current.averageBitrate)}</strong></div>
          <div className="stat"><span>Switches</span><strong>{current.switches}</strong></div>
        </div>
      </div>
      <ScopeChart
        title={`Simulated session · ${current.profile.name}`}
        points={current.timeline}
        markers={stalls}
        series={[
          { key: "buffer", label: "Buffer", color: "var(--phosphor)", unit: "s", area: true },
          { key: "bitrate", label: "Chosen bitrate", color: "var(--amber)", unit: "bps", step: true },
          { key: "throughput", label: "Measured throughput", color: "oklch(75% 0.1 230)", unit: "bps", dashed: true },
        ]}
      />
    </>
  );
}
