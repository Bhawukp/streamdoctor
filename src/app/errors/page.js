import { ErrorIndex } from "@/components/ErrorIndex.js";
import { SHAKA_DOCS_URL } from "@/lib/errors/shakaErrors.js";

export const metadata = {
  title: "Shaka Player error codes explained",
  description: "Plain-English causes and fixes for common Shaka Player errors: 1001, 3016, 4012, 6001, 6007, 7000 and more.",
};

export default function ErrorsPage() {
  return (
    <>
      <section className="errors-hero">
        <div>
          <span className="eyebrow">
            <b>●</b> Reference · shaka.util.Error.Code
          </span>
          <h1 className="display" style={{ marginTop: "1rem" }}>
            Shaka errors, <em>explained.</em>
          </h1>
        </div>
        <p className="lede" style={{ margin: 0 }}>
          What each code really means in production, the usual causes, and how to debug it. Codes match the{" "}
          <a href={SHAKA_DOCS_URL} target="_blank" rel="noopener noreferrer">
            official docs
          </a>
          ; explanations are StreamDoctor&apos;s.
        </p>
      </section>
      <ErrorIndex />
    </>
  );
}
