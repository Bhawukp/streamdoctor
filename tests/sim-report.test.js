import { test } from "node:test";
import assert from "node:assert/strict";
import { NETWORK_PROFILES, downloadTime, simulatePlayback, simulateAllProfiles } from "../src/lib/abr/simulate.js";
import { compatibilityMatrix } from "../src/lib/tv/compat.js";
import { buildReport, decodeReport, encodeReport, hydrateFindings, reportToMarkdown, sanitizeUrl } from "../src/lib/report/report.js";
import { analyzeStream } from "../src/lib/analyze.js";
import { SAMPLE_MANIFESTS } from "../src/lib/samples.js";
import { diagnose } from "../src/lib/diagnosis.js";

const profile = (id) => NETWORK_PROFILES.find((p) => p.id === id);
const LADDER = [300_000, 800_000, 1_800_000, 3_500_000, 6_000_000];

test("downloadTime integrates throughput across trace windows", () => {
  const trace = [{ until: 1, kbps: 1000 }, { until: 10, kbps: 2000 }];
  // 1 Mbit in the first second, then 2 Mbit/s → 3 Mbit takes 2 s.
  assert.equal(downloadTime(trace, 0, 3_000_000, 0), 2);
  // Past the end of the trace the last rate continues.
  assert.equal(downloadTime(trace, 20, 2_000_000, 0), 1);
});

test("simulation is deterministic for the same seed", () => {
  const a = simulatePlayback({ bitrates: LADDER, segmentDuration: 4, profile: profile("4g") });
  const b = simulatePlayback({ bitrates: LADDER, segmentDuration: 4, profile: profile("4g") });
  assert.deepEqual(a, b);
});

test("fast network reaches the top rendition without stalls", () => {
  const r = simulatePlayback({ bitrates: LADDER, segmentDuration: 4, profile: profile("fiber") });
  assert.equal(r.rebufferCount, 0);
  assert.ok(r.timeShareTop > 0.8);
  assert.equal(r.verdict, "good");
});

test("a heavy-only ladder stalls on 3G while a good ladder adapts", () => {
  const heavy = simulatePlayback({ bitrates: [4_000_000], segmentDuration: 6, profile: profile("3g") });
  const good = simulatePlayback({ bitrates: LADDER, segmentDuration: 6, profile: profile("3g") });
  assert.ok(heavy.rebufferTime > 60);
  assert.equal(heavy.verdict, "poor");
  assert.ok(good.rebufferTime < heavy.rebufferTime / 10);
  assert.equal(good.lowestUsed, 300_000);
});

test("simulateAllProfiles covers every profile and rejects bad input", () => {
  assert.equal(simulateAllProfiles({ bitrates: LADDER, segmentDuration: 4 }).length, NETWORK_PROFILES.length);
  assert.throws(() => simulatePlayback({ bitrates: [], segmentDuration: 4, profile: profile("4g") }), /No renditions/);
});

test("compat: one supported codec/DRM is enough, scheme limits reach", () => {
  const rows = compatibilityMatrix({ videoCodecs: ["hevc", "avc"], audioCodecs: ["aac"], drmSystems: ["widevine", "fairplay"], schemes: ["cbcs"] });
  const by = Object.fromEntries(rows.map((r) => [r.target, r]));
  assert.equal(by.chrome.status, "yes");
  assert.equal(by.safari.status, "yes");
  assert.equal(by.legacyTv.status, "no");
  const hevcOnly = compatibilityMatrix({ videoCodecs: ["hevc"], audioCodecs: ["aac"] });
  assert.equal(hevcOnly.find((r) => r.target === "chrome").status, "partial");
});

test("sanitizeUrl strips credentials, query strings and token-like path segments", () => {
  assert.equal(sanitizeUrl("https://u:p@cdn.test/a/master.m3u8?token=abc#x"), "https://cdn.test/a/master.m3u8?[redacted]");
  assert.equal(sanitizeUrl("https://cdn.test/hdnts=exp=1~acl=*~hmac=ff/master.m3u8"), "https://cdn.test/[redacted]/master.m3u8");
  assert.equal(sanitizeUrl("https://cdn.test/a/master.m3u8?x=1", { keepQuery: true }), "https://cdn.test/a/master.m3u8?x=1");
});

test("reports round-trip through the compressed URL encoding and never include license URLs", async () => {
  const s = SAMPLE_MANIFESTS.find((m) => m.id === "drm-dash");
  const analysis = await analyzeStream({ text: s.text, url: `${s.baseUrl}manifest.mpd?sig=secret` });
  const sim = simulateAllProfiles(analysis.sim);
  const report = buildReport(analysis, { simResults: sim, licenseProbe: { keySystem: "com.widevine.alpha", ok: true, httpStatus: 200, latencyMs: 120, kind: "license" } });
  const encoded = await encodeReport(report);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.ok(encoded.length < 6000, `encoded report is ${encoded.length} chars`);
  const decoded = await decodeReport(encoded);
  assert.deepEqual(decoded, JSON.parse(JSON.stringify(report)));
  const json = JSON.stringify(decoded);
  assert.ok(!json.includes("secret"));
  assert.ok(!json.includes("license.example.com"));
  assert.equal(hydrateFindings(decoded.findings)[0].title.length > 0, true);
  assert.match(reportToMarkdown(decoded), /# StreamDoctor report/);
});

test("decodeReport rejects garbage and unknown versions", async () => {
  await assert.rejects(() => decodeReport("not-valid-data"));
  const encoded = await encodeReport({ v: 99 });
  await assert.rejects(() => decodeReport(encoded), /version/);
});

test("diagnosis: critical when errors exist, watch when a network stalls, healthy otherwise", async () => {
  const live = SAMPLE_MANIFESTS.find((m) => m.id === "live-hls");
  const critical = diagnose(await analyzeStream({ text: live.text, url: live.baseUrl + "x.m3u8" }));
  assert.equal(critical.tone, "critical");
  assert.match(critical.headline, /^Needs treatment: 2 errors/);

  const flawed = SAMPLE_MANIFESTS.find((m) => m.id === "flawed-hls");
  const a = await analyzeStream({ text: flawed.text, url: flawed.baseUrl + "x.m3u8" });
  const d = diagnose(a, simulateAllProfiles(a.sim));
  assert.equal(d.tone, "watch");
  assert.match(d.headline, /stalls on 3G — the lowest quality needs 1\.20 Mbps/);

  const healthy = diagnose({ rules: { findings: [] }, ladder: { rungs: [{}], min: 1e6, max: 1e6 }, model: { isLive: false }, drm: { systems: [] } }, []);
  assert.equal(healthy.tone, "healthy");
});
