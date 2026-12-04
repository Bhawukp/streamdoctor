import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeStream, detectFormat } from "../src/lib/analyze.js";
import { SAMPLE_MANIFESTS } from "../src/lib/samples.js";
import { buildInit, KID } from "./helpers.js";

const ids = (analysis) => new Set(analysis.rules.findings.map((f) => f.ruleId));

/** Fake fetcher serving a map of URL → text/bytes. */
function fakeFetcher(files) {
  return {
    async text(url) {
      if (!(url in files)) throw new Error(`404 ${url}`);
      return { text: files[url], via: "direct", finalUrl: url };
    },
    async bytes(url) {
      if (!(url in files)) throw new Error(`404 ${url}`);
      return { bytes: files[url], via: "direct" };
    },
  };
}

const sample = (id) => SAMPLE_MANIFESTS.find((s) => s.id === id);

test("detectFormat recognises HLS, DASH and HTML error pages", () => {
  assert.equal(detectFormat("#EXTM3U\n"), "hls");
  assert.equal(detectFormat('<?xml version="1.0"?>\n<MPD type="static">'), "dash");
  assert.throws(() => detectFormat("<!DOCTYPE html><html>"), /HTML page/);
  assert.throws(() => detectFormat("hello"), /doesn't look like/);
});

test("flawed HLS sample triggers ladder, codec, language and accessibility rules", async () => {
  const s = sample("flawed-hls");
  const a = await analyzeStream({ text: s.text, url: s.baseUrl + "master.m3u8" });
  const found = ids(a);
  for (const rule of ["hls-codecs-missing", "ladder-gaps", "ladder-high-floor", "ladder-duplicates", "hls-default-audio", "accessibility-audio-language", "accessibility-subtitles", "hls-iframe-playlists"]) {
    assert.ok(found.has(rule), `expected ${rule}`);
  }
  assert.ok(!found.has("hls-audio-group"));
  assert.ok(a.rules.score < 80);
  assert.deepEqual(a.ladder.rungs.map((r) => r.height), [360, 360, 540, 1080]);
});

test("live HLS sample: short window, segment over target duration, version too low", async () => {
  const s = sample("live-hls");
  const a = await analyzeStream({ text: s.text, url: s.baseUrl + "index.m3u8" });
  const found = ids(a);
  assert.ok(a.model.isLive);
  assert.ok(found.has("hls-live-window"));
  assert.ok(found.has("hls-segment-exceeds-target"));
  assert.ok(!found.has("hls-version-compat"), "version 3 allows decimal EXTINF");
});

test("DRM DASH sample: systems, scheme, key IDs, clear audio and Safari incompatibility", async () => {
  const s = sample("drm-dash");
  const a = await analyzeStream({ text: s.text, url: s.baseUrl + "manifest.mpd" });
  assert.deepEqual(a.drm.systems.map((x) => x.id).sort(), ["playready", "widevine"]);
  assert.deepEqual(a.drm.schemes, ["cbcs"]);
  assert.deepEqual(a.drm.manifestKeyIds, [KID]);
  assert.deepEqual(a.drm.systems.find((x) => x.id === "playready").licenseUrls, ["https://license.example.com/playready"]);
  const clear = a.rules.findings.find((f) => f.ruleId === "drm-clear-renditions");
  assert.equal(clear.severity, "warning");
  assert.ok(ids(a).has("dash-segment-alignment"));
  assert.ok(ids(a).has("drm-scheme-reach"));
  assert.equal(a.compat.find((c) => c.target === "safari").status, "no");
  assert.equal(a.compat.find((c) => c.target === "chrome").status, "yes");
  assert.equal(a.sim.segmentDuration, 4);
});

test("multivariant HLS: fetches media playlists and compares init-segment key IDs", async () => {
  const OTHER_KID = "00112233445566778899aabbccddeeff";
  const base = "https://cdn.test/s/";
  const media = (n) => `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:4
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAA",KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",KEYID=0x${KID}
${Array.from({ length: n }, (_, i) => `#EXTINF:4.0,\nseg${i}.m4s`).join("\n")}
#EXT-X-ENDLIST
`;
  const files = {
    [`${base}master.m3u8`]: `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-STREAM-INF:BANDWIDTH=500000,CODECS="avc1.4d401e,mp4a.40.2",RESOLUTION=640x360
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=960x540
high.m3u8
`,
    [`${base}low.m3u8`]: media(10),
    [`${base}high.m3u8`]: media(10),
    [`${base}init.mp4`]: buildInit({ kid: OTHER_KID }),
  };
  const a = await analyzeStream({ url: `${base}master.m3u8`, fetcher: fakeFetcher(files) });
  assert.equal(a.mediaPlaylists.length, 2);
  assert.equal(a.model.duration, 40);
  assert.equal(a.model.isLive, false);
  assert.deepEqual(a.drm.initKeyIds, [OTHER_KID]);
  assert.ok(ids(a).has("drm-key-id-mismatch"));
  assert.equal(a.sim.segmentDuration, 4);
  assert.equal(a.notes.length, 0);
});

test("unreachable media playlists become notes, not failures", async () => {
  const base = "https://cdn.test/n/";
  const a = await analyzeStream({
    url: `${base}master.m3u8`,
    fetcher: fakeFetcher({ [`${base}master.m3u8`]: `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,CODECS="avc1.4d401e"\nlow.m3u8\n` }),
  });
  assert.equal(a.notes.length, 1);
  assert.match(a.notes[0], /Couldn't load/);
  assert.ok(a.sim.segmentDurationAssumed);
});

test("HLS variants that share a video playlist across audio groups count as one rung", async () => {
  const a = await analyzeStream({
    text: `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="en",LANGUAGE="en",DEFAULT=YES,URI="a/aac.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="ec3",NAME="en",LANGUAGE="en",DEFAULT=YES,URI="a/ec3.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.64001f,mp4a.40.2",RESOLUTION=1280x720,AUDIO="aac"
v720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2300000,CODECS="avc1.64001f,ec-3",RESOLUTION=1280x720,AUDIO="ec3"
v720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="aac"
v1080.m3u8
`,
  });
  assert.equal(a.ladder.rungs.length, 2);
  assert.equal(a.ladder.rungs[0].bandwidth, 2_000_000);
  assert.ok(!a.rules.findings.some((f) => f.ruleId === "ladder-duplicates"));
});
