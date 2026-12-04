import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveTracker, pollInterval } from "../src/lib/live/monitor.js";
import { createShaper, throttleDelayMs } from "../src/lib/player/shaper.js";
import { parseClearKeys } from "../src/lib/player/lab.js";
import { parseHls } from "../src/lib/hls/parseHls.js";

const live = (seq, n, { target = 6, endList = false } = {}) =>
  parseHls(
    `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${target}\n#EXT-X-MEDIA-SEQUENCE:${seq}\n${Array.from({ length: n }, (_, i) => `#EXTINF:6.0,\ns${seq + i}.ts`).join("\n")}\n${endList ? "#EXT-X-ENDLIST\n" : ""}`,
    "https://live.test/",
  );

test("live tracker: advancing playlist is healthy", () => {
  const t = createLiveTracker();
  t.observe(live(100, 5), 0);
  const r = t.observe(live(101, 5), 6000);
  assert.equal(r.snapshot.advanced, 1);
  assert.ok(!r.snapshot.stale);
  assert.ok(!r.events.some((e) => e.severity === "error"));
});

test("live tracker: stale playlist, backwards sequence and target change are errors", () => {
  const t = createLiveTracker();
  t.observe(live(100, 5), 0);
  t.observe(live(100, 5), 6000);
  const stale = t.observe(live(100, 5), 10000);
  assert.ok(stale.snapshot.stale);
  assert.match(stale.events[0].message, /No new segment/);
  const back = t.observe(live(98, 5, { target: 8 }), 16000);
  const msgs = back.events.map((e) => e.message).join("\n");
  assert.match(msgs, /went backwards/);
  assert.match(msgs, /TARGETDURATION changed/);
});

test("live tracker: end of event and DASH without UTCTiming", () => {
  const t = createLiveTracker();
  t.observe(live(1, 3), 0);
  assert.match(t.observe(live(2, 3, { endList: true }), 6000).events[0].message, /ENDLIST/);
  const d = createLiveTracker().observe({ format: "dash", type: "dynamic", periods: [{}], variants: [], hasUtcTiming: false }, 0);
  assert.ok(d.events.some((e) => /UTCTiming/.test(e.message)));
  assert.equal(pollInterval({ format: "hls", targetDuration: 30 }), 10);
  assert.equal(pollInterval({ format: "dash", minimumUpdatePeriod: 1, variants: [] }), 2);
});

test("shaper: throttles to the cap and adds latency; off means no delay", () => {
  assert.equal(throttleDelayMs({ bytes: 125_000, actualMs: 100, capKbps: 1000, latencyMs: 50 }), 950);
  assert.equal(throttleDelayMs({ bytes: 125_000, actualMs: 2000, capKbps: 1000, latencyMs: 0 }), 0);
  assert.equal(createShaper().capAt(10), null);
  assert.equal(createShaper({ profileId: "custom", customKbps: 750 }).capAt(99), 750);
  const train = createShaper({ profileId: "train" });
  const caps = Array.from({ length: 300 }, (_, s) => train.capAt(s));
  assert.ok(caps.includes(30), "train profile includes tunnel outages");
  assert.throws(() => createShaper({ profileId: "nope" }), /Unknown/);
});

test("parseClearKeys accepts kid:key pairs in several spellings", () => {
  assert.deepEqual(parseClearKeys("FEEDF00D-EEDE-ADBE-EFF0-BAADF00DD00D:00112233445566778899aabbccddeeff\nbad\n"), {
    feedf00deedeadbeeff0baadf00dd00d: "00112233445566778899aabbccddeeff",
  });
});
