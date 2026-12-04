import { test } from "node:test";
import assert from "node:assert/strict";
import { GLOSSARY, linkTerms } from "../src/lib/glossary.js";
import { caseById } from "../src/lib/samples.js";

test("linkTerms links each term once, prefers the longest phrase and respects case-sensitive acronyms", () => {
  const parts = linkTerms("The bitrate ladder has gaps; the bitrate jumps. DASH-IF says DASH needs a PSSH, and the drm-dash sample uses cbcs.");
  const linked = parts.filter((p) => typeof p !== "string");
  assert.deepEqual(
    linked.map((p) => [p.id, p.text]),
    [
      ["ladder", "bitrate ladder"],
      ["bitrate", "bitrate"],
      ["dash", "DASH"],
      ["pssh", "PSSH"],
      ["cbcs", "cbcs"],
    ],
  );
  assert.equal(parts.map((p) => (typeof p === "string" ? p : p.text)).join(""), "The bitrate ladder has gaps; the bitrate jumps. DASH-IF says DASH needs a PSSH, and the drm-dash sample uses cbcs.");
});

test("every glossary entry has an example case and unique id", () => {
  assert.equal(new Set(GLOSSARY.map((t) => t.id)).size, GLOSSARY.length);
  for (const t of GLOSSARY) assert.ok(caseById(t.caseId), `${t.id} → ${t.caseId}`);
});
