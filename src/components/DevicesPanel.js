"use client";

import { useMemo } from "react";
import { CompatTable } from "./Tables.js";
import { mseCodecSupport } from "@/lib/drm/eme.js";
import { Term } from "./Learn.js";

function codecStrings(model) {
  const out = new Set();
  for (const v of model.variants) (v.codecs ?? "").split(",").forEach((c) => c.trim() && out.add(c.trim()));
  for (const a of model.audioTracks) (a.codecs ?? "").split(",").forEach((c) => c.trim() && out.add(c.trim()));
  return [...out];
}

export function DevicesPanel({ analysis }) {
  const codecs = useMemo(() => codecStrings(analysis.model), [analysis]);
  const browser = useMemo(() => (typeof window === "undefined" ? [] : mseCodecSupport(codecs)), [codecs]);

  return (
    <>
      <p className="muted small">
        Typical support based on codecs ({[...analysis.codecs.videoCodecs, ...analysis.codecs.audioCodecs].join(", ") || "not declared"}), DRM systems and encryption
        scheme. Firmware and models vary, so always confirm on real devices.
      </p>
      <CompatTable rows={analysis.compat} />
      <h3>
        This browser (measured via <Term id="mse">MSE</Term>)
      </h3>
      {browser.length ? (
        <ul className="small">
          {browser.map((b) => (
            <li key={b.codec}>
              <code>{b.codec}</code> — <span className={b.supported ? "st-yes" : "st-no"}>{b.supported ? "decodable via MSE" : "not supported"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No codec strings are declared in the manifest, so there&apos;s nothing to test.</p>
      )}
    </>
  );
}
