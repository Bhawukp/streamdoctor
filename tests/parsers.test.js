import { test } from "node:test";
import assert from "node:assert/strict";
import { parseXml, attrLocal, childNamed } from "../src/lib/xml.js";
import { parseHls, parseAttributeList } from "../src/lib/hls/parseHls.js";
import { parseDash, parseIsoDuration } from "../src/lib/dash/parseDash.js";

test("xml: parses attributes, namespaces, entities, CDATA and comments", () => {
  const root = parseXml(`<?xml version="1.0"?><!-- c --><a x="1&amp;2" cenc:default_KID='k'><b>t &lt; u<![CDATA[<raw>]]></b><c/></a>`);
  assert.equal(root.name, "a");
  assert.equal(root.attrs.x, "1&2");
  assert.equal(attrLocal(root, "default_KID"), "k");
  assert.equal(childNamed(root, "b").text, "t < u<raw>");
  assert.ok(childNamed(root, "c"));
});

test("xml: rejects mismatched tags", () => {
  assert.throws(() => parseXml("<a><b></a>"), /Mismatched/);
  assert.throws(() => parseXml("<a>"), /Unclosed/);
});

test("hls: attribute lists keep commas inside quotes", () => {
  assert.deepEqual(parseAttributeList(`BANDWIDTH=100,CODECS="avc1.4d401e,mp4a.40.2",RESOLUTION=640x360`), {
    BANDWIDTH: "100",
    CODECS: "avc1.4d401e,mp4a.40.2",
    RESOLUTION: "640x360",
  });
});

test("hls: multivariant playlist → variants, audio groups, resolved URIs", () => {
  const m = parseHls(
    `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en/a.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=700000,CODECS="avc1.4d401e,mp4a.40.2",RESOLUTION=640x360,FRAME-RATE=29.97,AUDIO="a"
360/index.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,URI="iframe.m3u8"
`,
    "https://cdn.test/x/master.m3u8?token=1",
  );
  assert.equal(m.kind, "multivariant");
  assert.equal(m.variants.length, 1);
  const v = m.variants[0];
  assert.equal(v.bandwidth, 800000);
  assert.equal(v.averageBandwidth, 700000);
  assert.equal(v.height, 360);
  assert.equal(v.frameRate, 29.97);
  assert.equal(v.uri, "https://cdn.test/x/360/index.m3u8");
  assert.equal(v.codecInfo.video[0].family, "avc");
  assert.equal(m.audioTracks[0].language, "en");
  assert.equal(m.audioTracks[0].codecs, "mp4a.40.2");
  assert.equal(m.iframeVariants.length, 1);
  assert.ok(m.independentSegments);
});

test("hls: media playlist → segments, keys, maps, live detection", () => {
  const m = parseHls(
    `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:6
#EXT-X-MAP:URI="init.mp4"
#EXTINF:6.0,
s1.m4s
#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="skd://abc"
#EXTINF:6.0,
s2.m4s
`,
    "https://cdn.test/v/",
  );
  assert.equal(m.kind, "media");
  assert.equal(m.isLive, true);
  assert.equal(m.segments.length, 2);
  assert.equal(m.segments[0].key, null);
  assert.equal(m.segments[1].key.system, "fairplay");
  assert.equal(m.maps[0].uri, "https://cdn.test/v/init.mp4");
  assert.equal(m.container, "fmp4");
  assert.equal(m.totalSegmentDuration, 12);
});

test("hls: missing #EXTM3U is reported, not thrown", () => {
  const m = parseHls("#EXTINF:4,\na.ts\n");
  assert.ok(m.parseIssues.some((p) => p.code === "missing-extm3u"));
});

test("dash: ISO 8601 durations", () => {
  assert.equal(parseIsoDuration("PT1H2M3.5S"), 3723.5);
  assert.equal(parseIsoDuration("P1DT1S"), 86401);
  assert.equal(parseIsoDuration("bogus"), undefined);
});

test("dash: MPD → video ladder, audio, text, segment info, DRM descriptors", () => {
  const m = parseDash(
    `<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" type="static" mediaPresentationDuration="PT60S" minBufferTime="PT2S" profiles="p">
  <BaseURL>media/</BaseURL>
  <Period>
    <AdaptationSet contentType="video" segmentAlignment="true" frameRate="30000/1001">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="11111111-2222-3333-4444-555555555555"/>
      <SegmentTemplate timescale="90000" initialization="$RepresentationID$/init.mp4" media="$RepresentationID$/$Number$.m4s">
        <SegmentTimeline><S t="0" d="360000" r="2"/><S d="180000"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v1" bandwidth="1000000" width="1280" height="720" codecs="avc1.4d401f"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" lang="hi" codecs="mp4a.40.2">
      <SegmentTemplate duration="4" media="a/$Number$.m4s"/>
      <Representation id="a1" bandwidth="96000"/>
    </AdaptationSet>
    <AdaptationSet mimeType="text/vtt" lang="en"><Representation id="t1" bandwidth="100"><BaseURL>en.vtt</BaseURL></Representation></AdaptationSet>
  </Period>
</MPD>`,
    "https://cdn.test/show/manifest.mpd",
  );
  assert.equal(m.duration, 60);
  assert.equal(m.variants.length, 1);
  const v = m.variants[0];
  assert.equal(v.height, 720);
  assert.ok(Math.abs(v.frameRate - 29.97) < 0.01);
  assert.equal(v.segmentDurations.length, 4);
  assert.equal(v.segmentDuration, 3.5);
  assert.equal(v.initUrl, "https://cdn.test/show/media/v1/init.mp4");
  assert.equal(v.protected, true);
  assert.equal(m.audioTracks[0].language, "hi");
  assert.equal(m.audioTracks[0].protected, false);
  assert.equal(m.textTracks[0].language, "en");
  assert.equal(m.drm.entries[0].scheme, "cenc");
  assert.equal(m.drm.entries[0].keyId, "11111111222233334444555555555555");
});

test("dash: invalid XML becomes a parse issue", () => {
  const m = parseDash("<MPD><Period></MPD>");
  assert.ok(m.parseIssues.some((p) => p.code === "invalid-xml"));
});
