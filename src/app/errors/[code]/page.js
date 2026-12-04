import Link from "next/link";
import { notFound } from "next/navigation";
import { SHAKA_ERRORS, SHAKA_DOCS_URL, errorByCode } from "@/lib/errors/shakaErrors.js";
import { ALL_RULES } from "@/lib/rules/index.js";

export function generateStaticParams() {
  return SHAKA_ERRORS.map((e) => ({ code: String(e.code) }));
}

export async function generateMetadata({ params }) {
  const { code } = await params;
  const e = errorByCode(code);
  if (!e) return {};
  return {
    title: `Shaka error ${e.code} (${e.name})`,
    description: `${e.summary} Common causes and how to debug Shaka Player error ${e.code}.`,
  };
}

export default async function ErrorPage({ params }) {
  const { code } = await params;
  const e = errorByCode(code);
  if (!e) notFound();
  const rules = e.checks.map((id) => ALL_RULES.find((r) => r.id === id)).filter(Boolean);

  return (
    <article className="article">
      <p className="small eyebrow">
        <Link href="/errors">← All error codes</Link>
      </p>
      <h1>
        Shaka error <em style={{ color: "var(--signal)" }}>{e.code}</em>
        <code>{e.name}</code>
      </h1>
      <span className="tag">{e.category}</span>
      <p className="lede">{e.summary}</p>

      <h2>Common causes</h2>
      <ul>
        {e.causes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>

      <h2>How to debug</h2>
      <ul>
        {e.debug.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ul>

      {rules.length > 0 && (
        <>
          <h2>StreamDoctor checks that catch this</h2>
          <ul>
            {rules.map((r) => (
              <li key={r.id}>
                <strong>{r.title}</strong>
                <div className="rx" style={{ marginTop: "0.3rem" }}>
                  <b>Rx</b>
                  {r.fix}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="specimen" style={{ marginTop: "2rem", padding: "1rem 1.25rem" }}>
        <p style={{ margin: 0 }}>
          Seeing {e.code} on a specific stream? <Link href="/">Run it through StreamDoctor</Link> to check the manifest, DRM signalling and device
          support.
        </p>
      </div>
      <p className="small muted" style={{ marginTop: "1.5rem" }}>
        Code and name from the{" "}
        <a href={SHAKA_DOCS_URL} target="_blank" rel="noopener noreferrer">
          official Shaka Player docs
        </a>
        ; explanations by StreamDoctor.
      </p>
    </article>
  );
}
