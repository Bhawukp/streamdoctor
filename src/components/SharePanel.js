"use client";

import { useState } from "react";
import { buildReport, encodeReport, reportToMarkdown } from "@/lib/report/report.js";

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SharePanel({ analysis, simResults, licenseProbe }) {
  const [keepQuery, setKeepQuery] = useState(false);
  const [link, setLink] = useState(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);

  const report = () => buildReport(analysis, { simResults, licenseProbe, keepQuery });

  async function createLink() {
    setError(null);
    setCopied(false);
    try {
      const encoded = await encodeReport(report());
      setLink(`${window.location.origin}/report#r=${encoded}`);
    } catch (err) {
      setError(err.message);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError("Couldn't copy automatically — select the link and copy it.");
    }
  }

  return (
    <>
      <p className="muted small">
        Paste one link into a Jira ticket or Slack thread. The whole report is compressed into the part of the link after <code>#</code>, which
        browsers never send to a server — StreamDoctor stores nothing.
      </p>
      <label className="inline">
        <input
          type="checkbox"
          checked={keepQuery}
          onChange={(e) => {
            setKeepQuery(e.target.checked);
            setLink(null);
          }}
        />
        Keep the URL&apos;s query string (off by default — query strings often contain CDN tokens)
      </label>
      <div className="chips">
        <button className="btn btn-primary" onClick={createLink}>
          Create share link
        </button>
        <button className="btn" onClick={() => download("streamdoctor-report.md", reportToMarkdown(report()), "text/markdown")}>
          Download Markdown
        </button>
        <button className="btn" onClick={() => download("streamdoctor-report.json", JSON.stringify(report(), null, 2), "application/json")}>
          Download JSON
        </button>
      </div>
      {link && (
        <div className="form-grid">
          <label>
            Share link ({link.length.toLocaleString()} characters)
            <input type="text" readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <div className="chips">
            <button className="btn btn-small" onClick={copy}>
              {copied ? "Copied ✓" : "Copy link"}
            </button>
            <a className="btn btn-small" href={link} target="_blank" rel="noopener noreferrer">
              Open report
            </a>
          </div>
        </div>
      )}
      {error && <div className="error-box">{error}</div>}
      <p className="privacy">
        Reports never include license server URLs, request headers, tokens or keys — only whether a license check succeeded.
      </p>
    </>
  );
}
