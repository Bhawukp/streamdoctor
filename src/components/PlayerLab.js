"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ScopeChart } from "./Charts.js";
import { NETWORK_PROFILES } from "@/lib/abr/simulate.js";
import { createShaper } from "@/lib/player/shaper.js";
import { createPlayerLab, parseClearKeys } from "@/lib/player/lab.js";
import { parseHeaderLines, KEY_STATUS_HELP } from "@/lib/drm/eme.js";
import { DRM_SYSTEMS } from "@/lib/drm/systems.js";
import { errorByCode } from "@/lib/errors/shakaErrors.js";
import { formatBitrate, formatDuration } from "@/lib/ladder.js";
import { formatUuid } from "@/lib/bytes.js";

const MAX_SAMPLES = 360;
const MAX_EVENTS = 200;

// Public test assets from the Shaka Player demo (test content only).
const DEMO_DRM = [
  {
    match: "angel-one-widevine",
    label: "Shaka demo Widevine license",
    drm: { mode: "license", keySystem: "com.widevine.alpha", licenseUrl: "https://proxy.uat.widevine.com/proxy", headers: "" },
  },
  {
    match: "angel-one-clearkey",
    label: "Shaka demo Clear Key",
    drm: { mode: "clearkey", clearKeys: "feedf00deedeadbeeff0baadf00dd00d:00112233445566778899aabbccddeeff" },
  },
];

const KEY_SYSTEMS = ["widevine", "playready", "clearkey", "fairplay"].map((id) => ({ id, keySystem: DRM_SYSTEMS[id].keySystems[0], name: DRM_SYSTEMS[id].name }));

function defaultDrm(analysis, preset) {
  if (preset) return preset;
  const demo = DEMO_DRM.find((d) => analysis.input.url?.includes(d.match));
  if (demo) return { ...demo.drm };
  const sys = analysis.drm.systems.find((s) => s.id !== "fairplay") ?? analysis.drm.systems[0];
  return {
    mode: analysis.drm.systems.length ? "license" : "none",
    keySystem: sys ? DRM_SYSTEMS[sys.id]?.keySystems[0] : "com.widevine.alpha",
    licenseUrl: sys?.licenseUrls?.[0] ?? "",
    headers: "",
    certificateUrl: "",
    clearKeys: analysis.drm.manifestKeyIds.map((k) => `${k}:`).join("\n"),
  };
}

export function PlayerLab({ analysis, drmPreset, onToast }) {
  const videoRef = useRef(null);
  const labRef = useRef(null);
  const [status, setStatus] = useState("idle");
  const [profileId, setProfileId] = useState("off");
  const [customKbps, setCustomKbps] = useState(1500);
  const [drm, setDrm] = useState(() => defaultDrm(analysis, drmPreset));
  const [samples, setSamples] = useState([]);
  const [events, setEvents] = useState([]);
  const url = analysis.input.url;

  const shaper = useMemo(() => createShaper({ profileId, customKbps }), [profileId, customKbps]);

  useEffect(() => {
    labRef.current?.setShaper?.(shaper);
  }, [shaper]);

  useEffect(
    () => () => {
      labRef.current?.destroy().catch(() => {});
      labRef.current = null;
    },
    [],
  );

  async function play() {
    setStatus("loading");
    setSamples([]);
    setEvents([]);
    try {
      if (!labRef.current) {
        const mod = await import("shaka-player");
        const shaka = mod.Player ? mod : mod.default;
        labRef.current = await createPlayerLab({
          shaka,
          video: videoRef.current,
          onEvent: (e) => setEvents((prev) => [e, ...prev].slice(0, MAX_EVENTS)),
          onSample: (s) => setSamples((prev) => [...prev, s].slice(-MAX_SAMPLES)),
        });
      }
      const drmConfig =
        drm.mode === "license"
          ? { mode: "license", keySystem: drm.keySystem, licenseUrl: drm.licenseUrl.trim(), headers: parseHeaderLines(drm.headers), certificateUrl: drm.certificateUrl?.trim() || undefined }
          : drm.mode === "clearkey"
            ? { mode: "clearkey", clearKeys: parseClearKeys(drm.clearKeys) }
            : { mode: "none" };
      if (drm.mode === "clearkey" && !Object.keys(drmConfig.clearKeys).length) throw new Error("Enter at least one Clear Key as keyId:key (32 hex characters each).");
      await labRef.current.load(url, { shaper, drm: drmConfig });
      setStatus("playing");
    } catch (err) {
      setStatus("error");
      if (err?.message && !err.code) setEvents((prev) => [{ kind: "error", message: err.message, at: performance.now(), t: 0 }, ...prev]);
    }
  }

  async function stop() {
    await labRef.current?.destroy().catch(() => {});
    labRef.current = null;
    setStatus("idle");
  }

  if (!url) {
    return (
      <div className="empty">
        <b>The lab needs a URL</b>
        Pasted manifests can&apos;t be played. Examine the stream by URL to open it in the lab.
      </div>
    );
  }

  const last = samples[samples.length - 1];
  const stats = last?.stats;
  const lastError = events.find((e) => e.kind === "error");
  const guide = lastError?.error?.code ? errorByCode(lastError.error.code) : null;
  const stallMarks = events.filter((e) => e.kind === "stall" && e.st !== undefined).map((e) => e.st);
  const keyStatuses = Object.entries(last?.keyStatuses ?? {});
  const demo = DEMO_DRM.find((d) => url.includes(d.match));

  return (
    <div className="lab">
      <div style={{ display: "grid", gap: "1rem", minWidth: 0 }}>
        <div className="screen">
          <video ref={videoRef} controls playsInline muted aria-label="Player lab video" />
          {status === "idle" && (
            <div className="screen-empty">
              Press <b style={{ color: "var(--phosphor)" }}>&nbsp;Play in lab&nbsp;</b> to load this stream in Shaka Player {`v5`} with the network and DRM settings on the right.
            </div>
          )}
        </div>
        <ScopeChart
          title="Live telemetry"
          points={samples}
          markers={stallMarks}
          emptyText={status === "loading" ? "Loading…" : "Telemetry appears once playback starts"}
          series={[
            { key: "bufferAhead", label: "Buffer ahead", color: "var(--phosphor)", unit: "s", area: true },
            { key: "estimate", label: "ABR estimate", color: "var(--amber)", unit: "bps" },
            { key: "stream", label: "Playing", color: "oklch(75% 0.1 230)", unit: "bps", step: true },
            ...(profileId !== "off" ? [{ key: "cap", label: "Network cap", color: "var(--alarm)", unit: "bps", dashed: true, step: true }] : []),
          ]}
        />
        <div className="stats">
          <div className="stat"><span>First frame</span><strong>{stats?.timeToFirstFrame ? `${stats.timeToFirstFrame.toFixed(2)}s` : "–"}</strong></div>
          <div className="stat"><span>Resolution</span><strong>{stats?.height > 0 ? `${stats.width}×${stats.height}` : "–"}</strong></div>
          <div className="stat"><span>Playing at</span><strong>{stats?.streamBandwidth ? formatBitrate(stats.streamBandwidth) : "–"}</strong></div>
          <div className="stat"><span>Est. bandwidth</span><strong>{stats?.estimatedBandwidth ? formatBitrate(stats.estimatedBandwidth) : "–"}</strong></div>
          <div className="stat"><span>Buffering</span><strong className={stats?.bufferingTime > 0.5 ? "st-no" : undefined}>{Number.isFinite(stats?.bufferingTime) ? formatDuration(stats.bufferingTime) : "–"}</strong></div>
          <div className="stat"><span>Switches</span><strong>{stats?.switchHistory ? stats.switchHistory.length : "–"}</strong></div>
          <div className="stat"><span>Dropped frames</span><strong>{Number.isFinite(stats?.droppedFrames) ? stats.droppedFrames : "–"}</strong></div>
          <div className="stat"><span>License time</span><strong>{stats?.licenseTime > 0 ? `${stats.licenseTime.toFixed(2)}s` : "–"}</strong></div>
        </div>
      </div>

      <div className="controls">
        <div className="control-group">
          <span className="field-label">Network</span>
          <div className="chips" role="group" aria-label="Network profile">
            <button className="chip" aria-pressed={profileId === "off"} onClick={() => setProfileId("off")}>
              Unthrottled
            </button>
            {NETWORK_PROFILES.map((p) => (
              <button key={p.id} className="chip" aria-pressed={profileId === p.id} onClick={() => setProfileId(p.id)} title={p.description}>
                {p.name}
              </button>
            ))}
            <button className="chip" aria-pressed={profileId === "custom"} onClick={() => setProfileId("custom")}>
              Custom
            </button>
          </div>
          {profileId === "custom" && (
            <label className="inline small">
              <input type="range" min="100" max="20000" step="100" value={customKbps} onChange={(e) => setCustomKbps(Number(e.target.value))} aria-label="Custom cap" />
              <span className="readout">{formatBitrate(customKbps * 1000)}</span>
            </label>
          )}
          <span className="faint small">Switch profiles while it plays — Shaka&apos;s ABR feels the change, just like a real viewer.</span>
        </div>

        <div className="control-group">
          <span className="field-label">DRM · layer 4</span>
          <div className="seg" role="group" aria-label="DRM mode">
            {[
              ["none", "None"],
              ["license", "License server"],
              ["clearkey", "Clear Key"],
            ].map(([id, label]) => (
              <button key={id} aria-pressed={drm.mode === id} onClick={() => setDrm((d) => ({ ...d, mode: id }))}>
                {label}
              </button>
            ))}
          </div>
          {demo && (
            <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => setDrm((d) => ({ ...d, ...demo.drm }))}>
              ↺ Use {demo.label}
            </button>
          )}
          {drm.mode === "license" && (
            <div className="form-grid" style={{ marginTop: 0 }}>
              <label>
                Key system
                <select value={drm.keySystem} onChange={(e) => setDrm((d) => ({ ...d, keySystem: e.target.value }))}>
                  {KEY_SYSTEMS.map((k) => (
                    <option key={k.id} value={k.keySystem}>
                      {k.name} ({k.keySystem})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                License server URL
                <input type="url" value={drm.licenseUrl} onChange={(e) => setDrm((d) => ({ ...d, licenseUrl: e.target.value }))} placeholder="https://license.example.com/…" autoComplete="off" />
              </label>
              <label>
                License request headers
                <textarea value={drm.headers} onChange={(e) => setDrm((d) => ({ ...d, headers: e.target.value }))} placeholder="Authorization: Bearer …" spellCheck="false" />
              </label>
              {drm.keySystem?.startsWith("com.apple") && (
                <label>
                  FairPlay certificate URL
                  <input type="url" value={drm.certificateUrl ?? ""} onChange={(e) => setDrm((d) => ({ ...d, certificateUrl: e.target.value }))} autoComplete="off" />
                </label>
              )}
            </div>
          )}
          {drm.mode === "clearkey" && (
            <label className="form-grid small muted" style={{ marginTop: 0 }}>
              Keys, one per line as <code>keyId:key</code> (hex)
              <textarea value={drm.clearKeys ?? ""} onChange={(e) => setDrm((d) => ({ ...d, clearKeys: e.target.value }))} spellCheck="false" />
            </label>
          )}
          <p className="privacy" style={{ marginTop: 0 }}>
            License details live only in this tab&apos;s memory. Requests go straight from your browser to the license server — never via StreamDoctor.
          </p>
        </div>

        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button className="btn btn-primary" onClick={play} disabled={status === "loading"}>
            {status === "loading" ? "Loading…" : status === "playing" ? "↻ Reload" : "▶ Play in lab"}
          </button>
          {status !== "idle" && (
            <button className="btn" onClick={stop}>
              Stop
            </button>
          )}
        </div>

        {guide && (
          <div className="explain" role="alert">
            <b>
              Shaka {guide.code} · {guide.name}
            </b>
            <p>{guide.summary}</p>
            <p className="small">Likely: {guide.causes[0]}</p>
            <Link href={`/errors/${guide.code}`} className="small">
              Full guide →
            </Link>
          </div>
        )}
        {lastError && !guide && (
          <div className="explain" role="alert">
            <b>Playback failed</b>
            <p>{lastError.message}</p>
            {lastError.error?.code && <p className="small mono">Shaka error {lastError.error.code}</p>}
          </div>
        )}

        {keyStatuses.length > 0 && (
          <div className="control-group">
            <span className="field-label">Key statuses</span>
            <ul className="small" style={{ margin: 0, paddingLeft: "1rem" }}>
              {keyStatuses.map(([kid, st]) => (
                <li key={kid}>
                  <span className="mono">{formatUuid(kid)}</span> — <span className={st === "usable" ? "st-yes" : "st-no"}>{st}</span>
                  <div className="faint">{KEY_STATUS_HELP[st]}</div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="control-group">
          <span className="field-label">
            Event log{" "}
            {events.length > 0 && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  navigator.clipboard
                    ?.writeText(events.map((e) => `${(e.st ?? 0).toFixed(1)}s\t${e.kind}\t${e.message}`).reverse().join("\n"))
                    .then(() => onToast?.("Event log copied"))
                }
              >
                Copy
              </button>
            )}
          </span>
          <ul className="log" aria-live="polite">
            {events.length === 0 && <li className="faint" style={{ display: "block" }}>Nothing yet.</li>}
            {events.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                <span className="faint">{(e.st ?? 0).toFixed(1)}s</span>
                <span className={`k k-${e.kind}`}>{e.kind}</span>
                <span>
                  {e.message}
                  {e.error?.code ? ` (${e.error.code})` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
