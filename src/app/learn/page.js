import Link from "next/link";
import { GLOSSARY, GROUPS } from "@/lib/glossary.js";
import { caseById } from "@/lib/samples.js";

export const metadata = {
  title: "Streaming 101 — video streaming explained in plain English",
  description: "HLS, DASH, bitrate ladders, ABR, buffering, DRM, PSSH, cenc vs cbcs and more — explained with analogies and real example streams.",
};

const JOURNEY = [
  ["Read the menu", "The player downloads the manifest and sees every available quality and language.", "manifest"],
  ["Pick a quality", "It guesses your speed and chooses a rung of the bitrate ladder (that's ABR).", "abr"],
  ["Unlock it", "If the video is protected, it asks a license server for the key (that's DRM).", "drm"],
  ["Fill the tank", "It downloads a few segments ahead into the buffer, then starts playing.", "buffer"],
  ["Keep adapting", "Every few seconds it re-measures and climbs or drops a rung — or stalls if it can't keep up.", "stall"],
];

const PROCEDURES = [
  ["Spec examination", "41 HLS & DASH rules, each with a plain-English explanation, a fix and a spec citation."],
  ["Ladder growth chart", "Gaps, duplicates and inverted rungs across every rendition."],
  ["Network ward", "Replays fibre, 4G, 3G, flaky Wi-Fi and train connections against the ladder."],
  ["Player lab", "Real Shaka Player playback on a deliberately slowed network."],
  ["DRM in four layers", "From what the manifest claims to a real license and protected playback."],
  ["Live monitor", "Watches a live playlist for stalls and jumps as they happen."],
  ["Device prognosis", "Typical support on browsers, phones and Smart TVs."],
  ["Shareable report", "One link with the same explanations for whoever owns the stream."],
];

export default function LearnPage() {
  return (
    <>
      <section className="errors-hero">
        <div>
          <span className="eyebrow">
            <b>●</b> Streaming 101
          </span>
          <h1 className="display" style={{ marginTop: "1rem" }}>
            Video streaming, <em>explained.</em>
          </h1>
        </div>
        <p className="lede" style={{ margin: 0 }}>
          Every word StreamDoctor uses, in plain English — with an everyday analogy, a real snippet, and a stream you can open to see it for yourself.
        </p>
      </section>

      <section className="learn-section" aria-labelledby="journey-h">
        <div>
          <span className="eyebrow">Start here</span>
          <h2 id="journey-h">What happens when you press play</h2>
        </div>
        <ol className="journey">
          {JOURNEY.map(([title, text, id], i) => (
            <li key={title}>
              <span className="journey-no">{i + 1}</span>
              <b>{title}</b>
              <p>{text}</p>
              <a href={`#${id}`} className="small">
                What&apos;s {GLOSSARY.find((g) => g.id === id).term.toLowerCase().replace(/ \(.*\)/, "")}?
              </a>
            </li>
          ))}
        </ol>
      </section>

      <nav className="learn-toc" aria-label="Topics">
        {GROUPS.map((g) => (
          <a key={g.id} href={`#group-${g.id}`}>
            {g.title}
          </a>
        ))}
      </nav>

      {GROUPS.map((g) => (
        <section key={g.id} id={`group-${g.id}`} className="learn-section" aria-labelledby={`h-${g.id}`}>
          <div>
            <span className="eyebrow">{g.title}</span>
            <h2 id={`h-${g.id}`}>{g.intro}</h2>
          </div>
          <div className="glossary">
            {GLOSSARY.filter((t) => t.group === g.id).map((t) => {
              const c = caseById(t.caseId);
              return (
                <article key={t.id} id={t.id} className="gloss">
                  <h3>{t.term}</h3>
                  <p className="gloss-short">{t.short}</p>
                  <p>{t.long}</p>
                  <p className="gloss-analogy">
                    <b>Think of it as</b> {t.analogy}
                  </p>
                  <pre className="code-block">{t.example}</pre>
                  {c && (
                    <Link className="gloss-case" href={`/?example=${c.id}`}>
                      See it in a real case: <b>{c.label}</b> →
                    </Link>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      ))}

      <section className="learn-section" aria-labelledby="proc-h">
        <div>
          <span className="eyebrow">What StreamDoctor checks</span>
          <h2 id="proc-h">Eight procedures</h2>
        </div>
        <ol className="procedures-list">
          {PROCEDURES.map(([title, text], i) => (
            <li key={title}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <span>
                <b>{title}</b>
                <p>{text}</p>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="specimen" style={{ marginTop: "3rem", padding: "1.25rem 1.5rem", display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ fontFamily: "var(--display)", fontSize: "1.3rem", flex: 1 }}>Ready to examine a real stream?</b>
        <Link className="btn btn-primary" href="/">
          Start an examination →
        </Link>
      </div>
    </>
  );
}
