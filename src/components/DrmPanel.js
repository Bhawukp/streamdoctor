"use client";

import { useState } from "react";
import Link from "next/link";
import { formatUuid } from "@/lib/bytes.js";
import { formatDuration } from "@/lib/ladder.js";
import { DRM_SYSTEMS } from "@/lib/drm/systems.js";
import { Explain, Term } from "./Learn.js";
import {
  KEY_STATUS_HELP,
  checkBrowserReadiness,
  generateLicenseChallenge,
  initDataFor,
  parseHeaderLines,
  sendLicenseRequest,
} from "@/lib/drm/eme.js";

const PROBE_SYSTEMS = ["widevine", "playready", "clearkey"];

function KeyIds({ ids, compare }) {
  if (!ids.length) return <span className="muted">none</span>;
  return (
    <>
      {ids.map((k) => (
        <div key={k} className="mono">
          {formatUuid(k)} {compare && (compare.includes(k) ? <span className="st-yes">✓ matches</span> : <span className="st-no">✗ not in the other list</span>)}
        </div>
      ))}
    </>
  );
}

function StaticAnalysis({ drm }) {
  if (!drm.protected) {
    return (
      <p>
        <span className="st-yes">No encryption detected.</span> <span className="muted">The manifest signals no DRM and no segment keys.</span>
      </p>
    );
  }
  return (
    <>
      <dl className="kv">
        <dt>
          <Term id="drm">DRM systems</Term>
        </dt>
        <dd>{drm.systems.length ? drm.systems.map((s) => s.name).join(", ") : drm.aes128 ? "None (AES-128 key encryption)" : "Encryption scheme signalled, but no DRM system"}</dd>
        <dt>Scheme</dt>
        <dd>
          <Explain>{drm.schemes.length ? drm.schemes.join(", ") : drm.aes128 ? "AES-128 (whole segment)" : "unknown"}</Explain>
        </dd>
        {drm.hlsMethods.length > 0 && (
          <>
            <dt>HLS METHOD</dt>
            <dd>{drm.hlsMethods.join(", ")}</dd>
          </>
        )}
        <dt>
          <Term id="kid">Key IDs</Term> (manifest)
        </dt>
        <dd>
          <KeyIds ids={drm.manifestKeyIds} compare={drm.initKeyIds.length ? drm.initKeyIds : null} />
        </dd>
        <dt>
          Key IDs (<Term id="init-segment">init segment</Term>)
        </dt>
        <dd>{drm.init ? <KeyIds ids={drm.initKeyIds} compare={drm.manifestKeyIds.length ? drm.manifestKeyIds : null} /> : <span className="muted">not read{drm.initError ? ` — ${drm.initError}` : ""}</span>}</dd>
        {drm.clearLead !== null && (
          <>
            <dt>Clear lead</dt>
            <dd>{formatDuration(drm.clearLead)}</dd>
          </>
        )}
        {drm.clearRenditions.length > 0 && (
          <>
            <dt>Unencrypted</dt>
            <dd>{drm.clearRenditions.map((r) => `${r.id} (${r.type})`).join(", ")}</dd>
          </>
        )}
      </dl>

      {drm.systems.length > 0 && (
        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">System</th>
                <th scope="col">Signalled in</th>
                <th scope="col">
                  <Term id="pssh">PSSH</Term>
                </th>
                <th scope="col">License URL in stream</th>
              </tr>
            </thead>
            <tbody>
              {drm.systems.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td className="small">{s.sources.join(", ")}</td>
                  <td>{s.hasPssh ? <span className="st-yes">yes</span> : <span className="muted">no</span>}</td>
                  <td className="small mono">{s.licenseUrls.join(", ") || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {drm.psshs.length > 0 && (
        <details style={{ marginTop: "1rem" }}>
          <summary>Decoded PSSH boxes ({drm.psshs.length})</summary>
          {drm.psshs.map((p, i) => (
            <div key={i} className="card" style={{ marginTop: "0.75rem" }}>
              <dl className="kv">
                <dt>System</dt>
                <dd>
                  {p.systemName} <span className="muted mono small">{formatUuid(p.systemId)}</span>
                </dd>
                <dt>From</dt>
                <dd>{p.source}</dd>
                <dt>Box version</dt>
                <dd>{p.version}</dd>
                <dt>Key IDs</dt>
                <dd>
                  <KeyIds ids={p.allKeyIds} />
                </dd>
                {p.widevine?.provider && (
                  <>
                    <dt>Provider</dt>
                    <dd>{p.widevine.provider}</dd>
                  </>
                )}
                {p.widevine?.contentId && (
                  <>
                    <dt>Content ID</dt>
                    <dd className="mono">{p.widevine.contentId}</dd>
                  </>
                )}
                {p.widevine?.protectionScheme && (
                  <>
                    <dt>Protection scheme</dt>
                    <dd>{p.widevine.protectionScheme}</dd>
                  </>
                )}
                {p.playready?.licenseUrl && (
                  <>
                    <dt>LA_URL</dt>
                    <dd className="mono">{p.playready.licenseUrl}</dd>
                  </>
                )}
                {p.playready?.version && (
                  <>
                    <dt>Header version</dt>
                    <dd>{p.playready.version}</dd>
                  </>
                )}
                {p.dataError && (
                  <>
                    <dt>Payload</dt>
                    <dd className="st-no">{p.dataError}</dd>
                  </>
                )}
              </dl>
              <pre className="code-block">{p.base64}</pre>
            </div>
          ))}
        </details>
      )}

      {drm.init?.tracks?.length > 0 && (
        <details style={{ marginTop: "0.75rem" }}>
          <summary>Init segment protection boxes</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Track</th>
                  <th scope="col">Sample entry</th>
                  <th scope="col">Scheme</th>
                  <th scope="col">Default KID</th>
                  <th scope="col">IV</th>
                </tr>
              </thead>
              <tbody>
                {drm.init.tracks.flatMap((t, i) =>
                  t.sampleEntries.map((s, j) => (
                    <tr key={`${i}-${j}`}>
                      <td>{t.type ?? "?"}</td>
                      <td className="mono">
                        {s.format}
                        {s.originalFormat ? ` → ${s.originalFormat}` : ""}
                      </td>
                      <td>
                        {s.scheme ?? "—"}
                        {s.tenc?.cryptByteBlock !== undefined && s.tenc.cryptByteBlock > 0 ? ` (pattern ${s.tenc.cryptByteBlock}:${s.tenc.skipByteBlock})` : ""}
                      </td>
                      <td className="mono small">{s.tenc ? formatUuid(s.tenc.defaultKeyId) : "—"}</td>
                      <td className="small">{s.tenc ? (s.tenc.perSampleIvSize ? `${s.tenc.perSampleIvSize}-byte per sample` : "constant IV") : "—"}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {drm.notes.map((n) => (
        <div key={n} className="note-box">
          {n}
        </div>
      ))}
    </>
  );
}

function BrowserReadiness({ analysis }) {
  const [state, setState] = useState({ status: "idle" });
  const ids = analysis.drm.systems.map((s) => s.id).filter((id) => DRM_SYSTEMS[id]?.keySystems.length);
  const videoCodec = analysis.model.variants.find((v) => v.codecInfo?.video?.length)?.codecInfo.video[0].codec;
  const audioCodec = analysis.model.variants.find((v) => v.codecInfo?.audio?.length)?.codecInfo.audio[0].codec ?? analysis.model.audioTracks.find((a) => a.codecs)?.codecs;

  async function run() {
    setState({ status: "running" });
    try {
      const res = await checkBrowserReadiness({ systems: ids, videoCodec, audioCodec, schemes: analysis.drm.schemes });
      setState({ status: "done", res });
    } catch (err) {
      setState({ status: "error", error: err.message });
    }
  }

  return (
    <>
      <p className="muted small">
        Asks this browser&apos;s DRM modules (via EME) whether they can play <code>{videoCodec ?? "H.264"}</code>
        {audioCodec ? (
          <>
            {" "}
            + <code>{audioCodec}</code>
          </>
        ) : null}{" "}
        with the stream&apos;s scheme, which security level they reach, and whether HDCP output protection can be met. No license is needed.
      </p>
      <button className="btn" onClick={run} disabled={state.status === "running"}>
        {state.status === "running" ? "Checking…" : `Check this browser${ids.length ? "" : " (all DRM systems)"}`}
      </button>
      {state.status === "error" && <div className="error-box">{state.error}</div>}
      {state.status === "done" && !state.res.supported && <div className="error-box">{state.res.reason}</div>}
      {state.status === "done" && state.res.supported && (
        <div className="table-wrap" style={{ marginTop: "0.75rem" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">System</th>
                <th scope="col">Available</th>
                <th scope="col">
                  <Term id="robustness">Best security level</Term>
                </th>
                <th scope="col">Schemes</th>
                <th scope="col">Offline</th>
                <th scope="col">
                  <Term id="hdcp">HDCP</Term>
                </th>
              </tr>
            </thead>
            <tbody>
              {state.res.results.map((r) => (
                <tr key={r.system}>
                  <td>
                    {r.name} <div className="muted mono small">{r.keySystem}</div>
                  </td>
                  <td className={r.supported ? "st-yes" : "st-no"}>{r.supported ? "Yes" : "No"}</td>
                  <td>{r.supported ? r.bestRobustness : "—"}</td>
                  <td className="small">
                    {r.supported
                      ? Object.entries(r.schemes)
                          .map(([k, v]) => `${k} ${v ? "✓" : "✗"}`)
                          .join(" · ")
                      : "—"}
                  </td>
                  <td>{r.supported ? (r.persistent ? "✓" : "✗") : "—"}</td>
                  <td className="small">{r.hdcp ? Object.entries(r.hdcp).map(([v, s]) => `${v}: ${s}`).join(" · ") : r.supported ? "not reported" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            Widevine L3 is software-only; many services cap it at SD/720p. HDCP &quot;output-restricted&quot; means HD/4K keys would be blocked on the
            current display.
          </p>
        </div>
      )}
    </>
  );
}

function LicenseProbe({ analysis, onResult }) {
  const drm = analysis.drm;
  const candidates = PROBE_SYSTEMS.filter((id) => drm.systems.some((s) => s.id === id) || (id === "clearkey" && (drm.manifestKeyIds.length || drm.initKeyIds.length)));
  const [system, setSystem] = useState(candidates[0] ?? "widevine");
  const [licenseUrl, setLicenseUrl] = useState(() => drm.systems.find((s) => s.id === (candidates[0] ?? "widevine"))?.licenseUrls[0] ?? "");
  const [headers, setHeaders] = useState("");
  const [send, setSend] = useState(false);
  const [state, setState] = useState({ status: "idle" });

  const init = initDataFor(system, drm);
  const videoCodec = analysis.model.variants.find((v) => v.codecInfo?.video?.length)?.codecInfo.video[0].codec;

  async function run() {
    setState({ status: "running", step: "Creating a DRM session" });
    let session;
    try {
      const keySystem = DRM_SYSTEMS[system].keySystems[0];
      const challenge = await generateLicenseChallenge({ keySystem, initDataType: init.initDataType, initData: init.initData, videoCodec });
      session = challenge.session;
      const result = { keySystem, challenge: { messageType: challenge.messageType, size: challenge.size } };
      if (send && licenseUrl) {
        setState({ status: "running", step: "Sending the license request" });
        const response = await sendLicenseRequest({ licenseUrl, challenge: challenge.message, keySystem, userHeaders: parseHeaderLines(headers), session });
        result.response = response;
        onResult?.({ keySystem, ok: response.ok && response.cdmAccepted !== false, httpStatus: response.httpStatus, latencyMs: response.latencyMs, kind: response.kind });
      } else {
        onResult?.({ keySystem, ok: true, kind: "challenge-only" });
      }
      setState({ status: "done", result });
    } catch (err) {
      setState({ status: "error", error: err.message });
    } finally {
      session?.close().catch(() => {});
    }
  }

  if (!init && !candidates.length) {
    return <p className="muted small">No PSSH data or key IDs were found, so there&apos;s nothing to build a license request from.</p>;
  }

  const r = state.result;
  return (
    <>
      <p className="muted small">
        Creates a real DRM session from the stream&apos;s PSSH and captures the license request — proving everything up to the license call works.
        Optionally sends it to your license server and hands the answer to the CDM to see whether the keys become usable.
      </p>
      <div className="form-grid">
        <label>
          DRM system
          <select
            value={system}
            onChange={(e) => {
              setSystem(e.target.value);
              setLicenseUrl(drm.systems.find((s) => s.id === e.target.value)?.licenseUrls[0] ?? "");
            }}
          >
            {PROBE_SYSTEMS.map((id) => (
              <option key={id} value={id}>
                {DRM_SYSTEMS[id].name}
                {candidates.includes(id) ? "" : " (not signalled)"}
              </option>
            ))}
          </select>
        </label>
        <div className="small muted">Init data: {init ? `${init.initDataType}, ${init.origin}` : "none available for this system"}</div>
        <label className="inline">
          <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />
          Also send the request to a license server
        </label>
        {send && (
          <>
            <label>
              License server URL
              <input type="url" value={licenseUrl} onChange={(e) => setLicenseUrl(e.target.value)} placeholder="https://license.example.com/widevine" autoComplete="off" />
            </label>
            <label>
              Request headers (one per line, e.g. <code>Authorization: Bearer …</code>)
              <textarea value={headers} onChange={(e) => setHeaders(e.target.value)} spellCheck="false" autoComplete="off" />
            </label>
          </>
        )}
        <div>
          <button className="btn btn-primary" onClick={run} disabled={!init || state.status === "running" || (send && !licenseUrl)}>
            {state.status === "running" ? `${state.step}…` : send ? "Run license handshake" : "Generate license request"}
          </button>
        </div>
      </div>
      <p className="privacy">
        Your license URL and headers stay in this tab&apos;s memory only. The request goes directly from your browser to the license server — never
        through StreamDoctor — and is never saved or put in share links.
      </p>

      {state.status === "error" && <div className="error-box">{state.error}</div>}
      {state.status === "done" && (
        <div className="card" style={{ marginTop: "0.75rem" }}>
          <dl className="kv">
            <dt>License request</dt>
            <dd className="st-yes">
              Generated ({r.challenge.messageType}, {r.challenge.size.toLocaleString()} bytes)
              {r.challenge.size < 16 && system === "widevine" ? " — looks like a service-certificate request; your server must answer it first" : ""}
            </dd>
            {r.response && (
              <>
                <dt>Server</dt>
                <dd className={r.response.ok ? "st-yes" : "st-no"}>
                  {r.response.summary}
                  {r.response.httpStatus ? ` (HTTP ${r.response.httpStatus}, ${r.response.latencyMs} ms, ${r.response.size?.toLocaleString()} bytes)` : ` (${r.response.latencyMs} ms)`}
                </dd>
                {r.response.cdmAccepted !== undefined && (
                  <>
                    <dt>CDM</dt>
                    <dd className={r.response.cdmAccepted ? "st-yes" : "st-no"}>{r.response.cdmAccepted ? "Accepted the license" : `Rejected the license: ${r.response.cdmError}`}</dd>
                  </>
                )}
                {r.response.keyStatuses?.map((k) => (
                  <div key={k.keyId} style={{ display: "contents" }}>
                    <dt className="mono small">{formatUuid(k.keyId)}</dt>
                    <dd className={k.status === "usable" ? "st-yes" : "st-no"}>
                      {k.status} — {KEY_STATUS_HELP[k.status] ?? ""}
                    </dd>
                  </div>
                ))}
              </>
            )}
          </dl>
        </div>
      )}
    </>
  );
}

function Layer({ no, tag, title, children }) {
  return (
    <section className="layer">
      <div className="layer-no">
        {no}
        <small>{tag}</small>
      </div>
      <div style={{ minWidth: 0 }}>
        <h3>{title}</h3>
        {children}
      </div>
    </section>
  );
}

export function DrmPanel({ analysis, onProbeResult, onOpenLab }) {
  const isProtected = analysis.drm.protected && !(analysis.drm.aes128 && !analysis.drm.systems.length);
  return (
    <>
      <Layer no="I" tag="No license needed" title="What the stream says">
        <StaticAnalysis drm={analysis.drm} />
      </Layer>
      {isProtected && (
        <>
          <Layer no="II" tag="No license needed" title="Can this browser play it?">
            <BrowserReadiness analysis={analysis} />
          </Layer>
          <Layer no="III" tag="License URL optional" title="License handshake">
            <LicenseProbe analysis={analysis} onResult={onProbeResult} />
          </Layer>
          <Layer no="IV" tag="Your license setup" title="Full DRM playback">
            <p className="muted small" style={{ marginTop: 0 }}>
              Play the protected stream in the Player lab with your license server and headers, or with Clear Key test keys. You&apos;ll see license
              timing, key statuses (e.g. <code>output-restricted</code> when HDCP fails) and Shaka 6xxx errors explained — see the{" "}
              <Link href="/errors">DRM error guides</Link>.
            </p>
            <button className="btn btn-primary" onClick={() => onOpenLab?.()}>
              Open in Player lab →
            </button>
          </Layer>
        </>
      )}
    </>
  );
}
