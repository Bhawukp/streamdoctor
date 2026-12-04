"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { analyzeStream } from "@/lib/analyze.js";
import { createFetcher } from "@/lib/fetcher.js";
import { ALL_CASES, STARTER_CASES, caseById } from "@/lib/samples.js";
import { formatDuration } from "@/lib/ladder.js";
import { diagnose } from "@/lib/diagnosis.js";
import { PROXY_URL } from "@/lib/site.js";
import { addRecent, clearRecent, getRecent, getRecentServer, subscribeRecent } from "@/lib/recent.js";
import { Monitor, useCountUp } from "./Monitor.js";
import { FindingsList } from "./Findings.js";
import { LadderChart } from "./Charts.js";
import { LadderTable } from "./LadderTable.js";
import { NetworkPanel, useSimulation } from "./NetworkPanel.js";
import { DrmPanel } from "./DrmPanel.js";
import { DevicesPanel } from "./DevicesPanel.js";
import { SharePanel } from "./SharePanel.js";
import { PlayerLab } from "./PlayerLab.js";
import { LiveMonitor } from "./LiveMonitor.js";
import { BeginnerToggle, Explain, Term, useBeginnerMode } from "./Learn.js";
import { SECTION_PRIMERS } from "@/lib/primers.js";
import { termById } from "@/lib/glossary.js";
import Link from "next/link";

export const HOME_EVENT = "streamdoctor:home";

const TABS = [
  { id: "findings", label: "Findings" },
  { id: "ladder", label: "Bitrate ladder" },
  { id: "network", label: "Network ward" },
  { id: "lab", label: "Player lab" },
  { id: "drm", label: "DRM" },
  { id: "live", label: "Live monitor" },
  { id: "devices", label: "Devices" },
  { id: "report", label: "Report" },
];

const STAGE_OF = [
  [/fetching manifest/i, 1],
  [/parsing/i, 2],
  [/media playlists|init segment/i, 1],
  [/running checks/i, 3],
];


const SHEETS = {
  findings: ["Treatment plan", "Every rule that fired, worst first. Open one for the prescription; tick it off when it's fixed."],
  ladder: ["Ladder growth chart", "How quality steps up from the weakest connection to the best screen."],
  network: ["Network ward", "Six networks, one ladder. Pick a bed to see the session second by second."],
  lab: ["Player lab", "Real Shaka Player playback under the network and DRM conditions you choose."],
  drm: ["DRM, in four layers", "From what the manifest claims to a real license handshake and protected playback."],
  live: ["Live monitor", "Reloads the live manifest on its own schedule and notes anything unhealthy."],
  devices: ["Device prognosis", "Typical support by platform, plus a measured check of this browser."],
  report: ["Report", "Share one link, or export Markdown/JSON for tickets and CI."],
};

function caseNumber(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return String((h >>> 0) % 10000).padStart(4, "0");
}

const isTyping = (el) =>
  el && ((el.tagName === "INPUT" && !["checkbox", "radio", "range", "button"].includes(el.type)) || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

export function Diagnosis({ dx }) {
  const m = /^([^:,.—]+[:,.—]?)(.*)$/.exec(dx.headline) ?? [null, dx.headline, ""];
  return (
    <>
      <p className="diagnosis" data-tone={dx.tone}>
        <em>{m[1]}</em>
        {m[2]}
      </p>
      <p className="diagnosis-detail">
        <Explain>{dx.detail}</Explain>
      </p>
    </>
  );
}

export function Tags({ tags = [] }) {
  return (
    <span className="tags">
      {tags.map((t) => (
        <span key={t} className={`tag ${t}`}>
          {t}
        </span>
      ))}
    </span>
  );
}

export function StreamDoctorApp() {
  const [mode, setMode] = useState("url");
  const [url, setUrl] = useState("");
  const [pasted, setPasted] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [phase, setPhase] = useState({ status: "idle", stage: -1 });
  const [analysis, setAnalysis] = useState(null);
  const [tab, setTab] = useState("findings");
  const [licenseProbe, setLicenseProbe] = useState(null);
  const [drag, setDrag] = useState(false);
  const [toast, setToast] = useState(null);
  const [help, setHelp] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [beginner] = useBeginnerMode();
  const urlRef = useRef(null);
  const caseRef = useRef(null);
  const fetcher = useMemo(() => createFetcher({ proxyBase: PROXY_URL }), []);
  const simulation = useSimulation(analysis?.sim);
  const recent = useSyncExternalStore(subscribeRecent, getRecent, getRecentServer);

  const notify = useCallback((msg) => setToast({ msg, key: Date.now() }), []);

  const run = useCallback(
    async ({ url: u, text, base } = {}) => {
      setPhase({ status: "loading", stage: 0 });
      setAnalysis(null);
      setLicenseProbe(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
      try {
        const input = text !== undefined ? { text, url: base || undefined } : { url: (u ?? "").trim() };
        if (!input.text && !input.url) throw new Error("Enter a stream URL, paste a manifest or drop a file.");
        if (input.url && !/^https?:\/\//i.test(input.url)) throw new Error("The URL must start with http:// or https://");
        const started = performance.now();
        const result = await analyzeStream({
          ...input,
          fetcher,
          onProgress: (p) => {
            const hit = STAGE_OF.find(([re]) => re.test(p));
            setPhase({ status: "loading", stage: hit ? hit[1] : 0, progress: p });
          },
        });
        setPhase({ status: "loading", stage: 4 });
        // A short, deliberate pause on "Diagnose" lets the monitor finish its beat.
        await new Promise((r) => setTimeout(r, Math.max(0, 650 - (performance.now() - started))));
        setAnalysis(result);
        setTab("findings");
        setPhase({ status: "done", stage: 5 });
        if (result.input.url) addRecent({ url: result.input.url, format: result.format, live: result.model.isLive, score: result.rules.score, at: Date.now() });
        // A history entry per case, so the browser's Back button returns to the start.
        if (window.history.state?.sdCase) window.history.replaceState({ ...window.history.state, sdCase: true }, "", "#case");
        else window.history.pushState({ ...window.history.state, sdCase: true }, "", "#case");
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      } catch (err) {
        setPhase({ status: "error", stage: -1, error: err.message });
      }
    },
    [fetcher],
  );

  const resetToStart = useCallback(() => {
    setAnalysis(null);
    setLicenseProbe(null);
    setPhase({ status: "idle", stage: -1 });
    setMode("url");
    setHelp(false);
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => urlRef.current?.focus());
  }, []);

  /** "New examination": step back through history when we added an entry, so Back/Forward stay consistent. */
  const goHome = useCallback(() => {
    if (window.history.state?.sdCase) window.history.back();
    else resetToStart();
  }, [resetToStart]);

  useEffect(() => {
    const onPop = () => {
      if (!window.history.state?.sdCase) resetToStart();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener(HOME_EVENT, goHome);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener(HOME_EVENT, goHome);
    };
  }, [goHome, resetToStart]);

  const openCase = useCallback(
    (c) => {
      if (c.text !== undefined) {
        setMode("paste");
        setPasted(c.text);
        setBaseUrl("");
        run({ text: c.text });
      } else {
        setMode("url");
        setUrl(c.url);
        run({ url: c.url });
      }
    },
    [run],
  );

  // Deep links from the Learn page: /?example=<case id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("example");
    const c = id && caseById(id);
    if (!c) return;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    queueMicrotask(() => openCase(c));
  }, [openCase]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") setHelp(false);
      if (isTyping(document.activeElement) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/" || (e.key === "n" && analysis)) {
        e.preventDefault();
        if (analysis) goHome();
        else requestAnimationFrame(() => urlRef.current?.focus());
      } else if (e.key === "?") {
        setHelp((h) => !h);
      } else if (analysis && /^[1-8]$/.test(e.key)) {
        setTab(TABS[Number(e.key) - 1].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [analysis, goHome]);

  function submit(e) {
    e.preventDefault();
    if (mode === "url") run({ url });
    else run({ text: pasted, base: baseUrl });
  }

  async function onDrop(e) {
    e.preventDefault();
    setDrag(false);
    const file = e.dataTransfer.files?.[0];
    const droppedUrl = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").trim();
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        setPhase({ status: "error", error: "That file is over 5 MB — manifests are usually a few KB." });
        return;
      }
      const text = await file.text();
      setMode("paste");
      setPasted(text);
      run({ text, base: baseUrl });
    } else if (/^https?:\/\//.test(droppedUrl)) {
      setMode("url");
      setUrl(droppedUrl);
      run({ url: droppedUrl });
    }
  }


  const loading = phase.status === "loading";
  const dx = analysis ? diagnose(analysis, simulation.status === "done" ? simulation.results : null) : null;

  const vitals = analysis
    ? [
        { label: "Score", value: analysis.rules.score, unit: "/100", tone: dx.tone === "critical" ? "alarm" : dx.tone === "watch" ? "amber" : "" },
        { label: "Errors", value: analysis.rules.counts.error, tone: analysis.rules.counts.error ? "alarm" : "" },
        { label: "Warnings", value: analysis.rules.counts.warning, tone: analysis.rules.counts.warning ? "amber" : "" },
        { label: analysis.model.isLive ? "Live" : "Rungs", value: analysis.model.isLive ? "●" : analysis.ladder.rungs.length },
      ]
    : ["Score", "Errors", "Warnings", "Rungs"].map((label) => ({ label, value: null }));

  const form = (
    <form
      className="specimen"
      data-drag={drag}
      onSubmit={submit}
      aria-label="Submit a stream for examination"
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={onDrop}
    >
      <div className="specimen-tabs" role="tablist" aria-label="Specimen type">
        <button type="button" role="tab" aria-selected={mode === "url"} onClick={() => setMode("url")}>
          Stream URL
        </button>
        <button type="button" role="tab" aria-selected={mode === "paste"} onClick={() => setMode("paste")}>
          Paste / drop file
        </button>
        <span className="hint">
          <kbd>/</kbd> focus · <kbd>?</kbd> shortcuts
        </span>
      </div>
      <div className="specimen-body">
        {mode === "url" ? (
          <>
            <label className="field-label" htmlFor="stream-url">
              Specimen · HLS (.m3u8) or DASH (.mpd) URL
            </label>
            <div className="url-row">
              <input
                id="stream-url"
                ref={urlRef}
                type="url"
                inputMode="url"
                placeholder="https://cdn.example.com/master.m3u8"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoComplete="off"
                spellCheck="false"
              />
              <button className="btn btn-primary analyze-btn" type="submit" disabled={loading}>
                {loading ? "Examining…" : "Examine →"}
              </button>
            </div>
          </>
        ) : (
          <div className="form-grid" style={{ marginTop: 0 }}>
            <label>
              <span className="field-label">Manifest contents</span>
              <textarea
                aria-label="Manifest contents"
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
                }}
                spellCheck="false"
                placeholder={"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=…\n\n…or drop a .m3u8 / .mpd file here"}
              />
            </label>
            <label>
              <span className="field-label">Base URL (optional — lets StreamDoctor fetch media playlists and init segments)</span>
              <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://cdn.example.com/path/master.m3u8" autoComplete="off" />
            </label>
            <div>
              <button className="btn btn-primary" type="submit" disabled={loading}>
                {loading ? "Examining…" : "Examine →"}
              </button>{" "}
              <span className="faint small">
                <kbd>⌘</kbd> <kbd>Enter</kbd>
              </span>
            </div>
          </div>
        )}
        <p className="drop-note">
          Drop a manifest file or a link anywhere on this card. Fetches go straight from your browser; only if the CDN blocks that does a locked-down proxy fetch the
          manifest.
        </p>
        {phase.status === "error" && (
          <div className="alert" role="alert">
            <b>The examination couldn&apos;t start</b>
            {phase.error}
          </div>
        )}
      </div>
    </form>
  );

  return (
    <>
      {!analysis && (
        <section className="intake intake-simple">
          <div className="intake-copy">
            <span className="eyebrow">
              <b>●</b> Video stream diagnostics · HLS &amp; DASH
            </span>
            <h1 className="display">
              Is your stream <em>healthy?</em>
            </h1>
            <p className="lede">Paste a video stream link. Get a plain-English check-up — what&apos;s wrong, why it matters, and how to fix it.</p>
          </div>
          <Monitor state={loading ? "working" : "idle"} stage={phase.stage} vitals={vitals} />
        </section>
      )}

      {!analysis && form}

      {!analysis && (
        <section className="starter" aria-labelledby="starter-h">
          <div className="starter-row">
            <span id="starter-h" className="starter-label">
              No stream handy? Try one:
            </span>
            {STARTER_CASES.map((id) => {
              const c = caseById(id);
              return (
                <button key={id} className="starter-case" disabled={loading} onClick={() => openCase(c)}>
                  <span className="case-title">{c.label.replace(" (offline)", "")}</span>
                  <span className="case-desc">{STARTER_BLURB[id]}</span>
                </button>
              );
            })}
          </div>
          <div className="starter-links">
            <button className="btn btn-ghost btn-sm" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Hide examples" : `More examples (${ALL_CASES.length})`}
            </button>
            {recent.length > 0 && !showAll && (
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAll(true)}>
                Your recent cases ({recent.length})
              </button>
            )}
            <Link className="btn btn-ghost btn-sm" href="/learn">
              New to video streaming? Learn the basics →
            </Link>
          </div>

          {showAll && (
            <div className="cases reveal">
              <div>
                <span className="eyebrow">Case library</span>
                <p className="small muted">Real public test streams, plus offline samples with planted problems — each one teaches something.</p>
                {recent.length > 0 && (
                  <div className="recent">
                    <span className="eyebrow">Your recent cases</span>
                    <ul>
                      {recent.map((r) => (
                        <li key={r.url}>
                          <button onClick={() => openCase(r)} disabled={loading} title={r.url}>
                            <span className="mono tnum">{r.score}</span>
                            <span className="url">{r.url.replace(/^https?:\/\//, "")}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <button className="btn btn-ghost btn-sm" style={{ paddingLeft: 0 }} onClick={clearRecent}>
                      Clear history
                    </button>
                  </div>
                )}
              </div>
              <div className="cases-list">
                {ALL_CASES.map((c, i) => (
                  <button key={c.id} className="case" disabled={loading} onClick={() => openCase(c)}>
                    <span className="case-no">No. {String(i + 1).padStart(2, "0")}</span>
                    <span className="case-title">{c.label}</span>
                    <span className="case-desc">{c.desc}</span>
                    <Tags tags={c.tags} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {analysis && (
        <article className="casefile reveal" ref={caseRef} aria-label="Examination results">
          <div className="casebar">
            <button className="btn btn-primary btn-sm" onClick={goHome} title="Start a new examination (N)">
              ← New examination
            </button>
            <span className="casebar-url" title={analysis.input.url ?? "Pasted manifest"}>
              {analysis.input.url ? analysis.input.url.replace(/^https?:\/\//, "") : "Pasted manifest"}
            </span>
            <span className={`casebar-score tone-${dx.tone}`}>{analysis.rules.score}/100</span>
            <BeginnerToggle />
          </div>
          <header className="case-head">
            <div>
              <div className="case-id">
                <span className="eyebrow">
                  Case <b>No. {caseNumber(analysis.input.url ?? analysis.model.variants.map((v) => v.bandwidth).join())}</b> · {new Date(analysis.analyzedAt).toLocaleString()}
                </span>
                <Tags tags={[analysis.format, analysis.model.isLive ? "live" : "vod", ...(analysis.drm.systems.length ? ["drm"] : [])]} />
              </div>
              <p className="case-url">{analysis.input.url ?? "Pasted manifest"}</p>
              <Diagnosis dx={dx} />
              <div className="case-actions">
                <button className="btn" onClick={() => setTab("report")}>
                  Share report
                </button>
                {analysis.input.url && (
                  <button className="btn" onClick={() => setTab("lab")}>
                    ▶ Play in lab
                  </button>
                )}
              </div>
              {analysis.notes.map((n) => (
                <div key={n} className="note">
                  {n}
                </div>
              ))}
            </div>
            <ScoredMonitor analysis={analysis} dx={dx} vitals={vitals} />
          </header>

          <div className="chart-layout">
            <aside className="sidebar">
              <ul className="tabs-v" role="tablist" aria-label="Examination sections" aria-orientation="vertical">
                {TABS.map((t, i) => (
                  <li key={t.id} role="presentation">
                    <button role="tab" id={`tab-${t.id}`} aria-controls="sheet" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                      <span className="tab-no">{i + 1}</span>
                      <span>{t.label}</span>
                      <TabCount id={t.id} analysis={analysis} />
                    </button>
                  </li>
                ))}
              </ul>
              <dl className="facts">
                {facts(analysis).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </aside>

            <section className="sheet" id="sheet" role="tabpanel" aria-labelledby={`tab-${tab}`}>
              <div key={tab} className="reveal">
                <div className="sheet-head">
                  <div>
                    <h2>{SHEETS[tab][0]}</h2>
                    <p className="muted small">{SHEETS[tab][1]}</p>
                  </div>
                </div>
                {beginner && <Primer tab={tab} />}
                {tab === "findings" && <FindingsList findings={analysis.rules.findings} onToast={notify} />}
                {tab === "ladder" && <LadderSection analysis={analysis} />}
                {tab === "network" && <NetworkPanel sim={analysis.sim} simulation={simulation} />}
                {tab === "lab" && <PlayerLab analysis={analysis} onToast={notify} />}
                {tab === "drm" && <DrmPanel analysis={analysis} onProbeResult={setLicenseProbe} onOpenLab={() => setTab("lab")} />}
                {tab === "live" && <LiveMonitor analysis={analysis} fetcher={fetcher} />}
                {tab === "devices" && <DevicesPanel analysis={analysis} />}
                {tab === "report" && <SharePanel analysis={analysis} simResults={simulation.results} licenseProbe={licenseProbe} />}
              </div>
            </section>
          </div>
        </article>
      )}

      {help && (
        <div className="sheet-overlay" onClick={() => setHelp(false)}>
          <div className="shortcut-card" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <h2>Keyboard shortcuts</h2>
            <dl>
              <dt>
                <kbd>/</kbd>
              </dt>
              <dd>Focus the stream URL (or start a new examination)</dd>
              <dt>
                <kbd>N</kbd>
              </dt>
              <dd>New examination (from a result)</dd>
              <dt>
                <kbd>1</kbd>–<kbd>8</kbd>
              </dt>
              <dd>Jump between sections of a case</dd>
              <dt>
                <kbd>⌘</kbd> <kbd>Enter</kbd>
              </dt>
              <dd>Examine a pasted manifest</dd>
              <dt>
                <kbd>?</kbd>
              </dt>
              <dd>Show or hide this sheet</dd>
              <dt>
                <kbd>Esc</kbd>
              </dt>
              <dd>Close</dd>
            </dl>
          </div>
        </div>
      )}
      {toast && (
        <div key={toast.key} className="toast" role="status">
          {toast.msg}
        </div>
      )}
    </>
  );
}

function ScoredMonitor({ analysis, dx, vitals }) {
  const score = useCountUp(analysis.rules.score);
  return (
    <Monitor
      state="done"
      tone={dx.tone}
      vitals={[{ ...vitals[0], value: score }, ...vitals.slice(1)]}
      label={`${analysis.format.toUpperCase()} · ${analysis.model.isLive ? "live" : "vod"} vitals`}
    />
  );
}

function TabCount({ id, analysis }) {
  if (id === "findings") return <span className={`tab-count${analysis.rules.counts.error ? " hot" : ""}`}>{analysis.rules.findings.length}</span>;
  if (id === "ladder") return <span className="tab-count">{analysis.ladder.rungs.length}</span>;
  if (id === "drm") return <span className="tab-count">{analysis.drm.systems.length || (analysis.drm.aes128 ? 1 : "–")}</span>;
  if (id === "live") return <span className={`tab-count${analysis.model.isLive ? " hot" : ""}`}>{analysis.model.isLive ? "●" : "–"}</span>;
  return <span className="tab-count" />;
}

function LadderSection({ analysis }) {
  const [hot, setHot] = useState(null);
  return (
    <>
      <LadderChart rungs={analysis.ladder.rungs} hot={hot} onHover={setHot} />
      <LadderTable ladder={analysis.ladder} model={analysis.model} hot={hot} onHover={setHot} />
    </>
  );
}

function facts(a) {
  const m = a.model;
  const via = { direct: "Direct", proxy: "Via proxy", pasted: "Pasted" }[a.fetchedVia] ?? a.fetchedVia;
  return [
    ["Format", `${a.format.toUpperCase()}${m.kind === "media" ? " media" : ""}`],
    ["Type", m.isLive ? "Live" : "VOD"],
    [m.isLive ? "DVR window" : "Duration", formatDuration(m.isLive ? m.dvrWindow : m.duration)],
    ["Video", `${a.ladder.rungs.length}`],
    ["Audio", `${m.audioTracks.length || (a.codecs.audioCodecs.length ? "muxed" : 0)}`],
    ["Subtitles", `${m.textTracks.length}`],
    ["DRM", a.drm.systems.length ? a.drm.systems.map((s) => s.name).join(", ") : a.drm.aes128 ? "AES-128" : "None"],
    ["Fetched", via],
  ];
}

const STARTER_BLURB = {
  "flawed-hls": "A playlist with planted mistakes — see how a diagnosis reads.",
  "big-buck-bunny": "A real public stream. Watch it struggle on 3G.",
  "angel-one-widevine": "A DRM-protected stream, explained layer by layer.",
};

function Primer({ tab }) {
  const p = SECTION_PRIMERS[tab];
  if (!p) return null;
  return (
    <aside className="primer" aria-label="Beginner explanation">
      <span className="primer-badge" aria-hidden="true">
        ?
      </span>
      <div>
        <h3>{p.title}</h3>
        <p>{p.text}</p>
        {p.terms.length > 0 && (
          <div className="terms">
            <span className="faint">Key words:</span>
            {p.terms.map((id) => (
              <Term key={id} id={id}>
                {termById(id)?.term}
              </Term>
            ))}
          </div>
        )}
      </div>
      <Link className="small" href="/learn">
        Streaming 101 →
      </Link>
    </aside>
  );
}
