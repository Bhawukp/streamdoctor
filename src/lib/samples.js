import { bytesToBase64, formatUuid } from "./bytes.js";
import { buildPlayReadyObject, buildPsshBox, buildWidevinePssh } from "./drm/pssh.js";
import { DRM_SYSTEMS } from "./drm/systems.js";

/** Public test streams. Some need the proxy because their CDNs don't send CORS headers. */
export const DEMO_STREAMS = [
  { id: "apple-fmp4", label: "Apple fMP4 reference", url: "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8", tags: ["hls", "vod"], desc: "24 renditions, 3 audio codecs, subtitles — Apple's own textbook case." },
  { id: "big-buck-bunny", label: "Big Buck Bunny", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", tags: ["hls", "vod"], desc: "Long segments and a gappy ladder. Watch it struggle on 3G." },
  { id: "akamai-bbb", label: "Akamai BBB", url: "https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd", tags: ["dash", "vod"], desc: "A clean 10-rung DASH ladder." },
  { id: "angel-one-widevine", label: "Angel One · Widevine", url: "https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd", tags: ["dash", "drm"], desc: "Widevine-protected. Decode its PSSH, then play it with a demo license." },
  { id: "angel-one-clearkey", label: "Angel One · Clear Key", url: "https://storage.googleapis.com/shaka-demo-assets/angel-one-clearkey/dash.mpd", tags: ["dash", "drm"], desc: "Encrypted test content you can decrypt in the lab with a known key." },
  { id: "unified-live", label: "Unified live (SCTE-35)", url: "https://demo.unified-streaming.com/k8s/live/stable/scte35.isml/.m3u8", tags: ["hls", "live"], desc: "A 24/7 live HLS channel with ad markers — open the live monitor." },
  { id: "dash-livesim", label: "DASH-IF livesim", url: "https://livesim2.dashif.org/livesim2/testpic_2s/Manifest.mpd", tags: ["dash", "live"], desc: "DASH-IF's live simulator with 2-second segments." },
];

const SAMPLE_KID = "6e5a1d26275747d78046eaa5d1d34b5a";
const SAMPLE_LA_URL = "https://license.example.com/playready";

const widevinePssh = bytesToBase64(buildWidevinePssh([SAMPLE_KID]));
const playreadyPro = bytesToBase64(buildPlayReadyObject([SAMPLE_KID], SAMPLE_LA_URL));
const playreadyPssh = bytesToBase64(buildPsshBox({ systemId: DRM_SYSTEMS.playready.systemId, data: buildPlayReadyObject([SAMPLE_KID], SAMPLE_LA_URL) }));

/** Offline samples that demo the checks without any network access. */
export const SAMPLE_MANIFESTS = [
  {
    id: "flawed-hls",
    label: "Lumpy ladder (offline)",
    tags: ["hls", "offline"],
    desc: "A hand-made HLS playlist with ladder gaps, a missing DEFAULT and no CODECS.",
    baseUrl: "https://cdn.example.com/vod/movie/",
    text: `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",URI="audio/hi.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud"
360p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1250000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud"
360p_b.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6500000,RESOLUTION=1920x1080,AUDIO="aud"
1080p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=960x540,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
540p.m3u8
`,
  },
  {
    id: "drm-dash",
    label: "Multi-DRM cbcs (offline)",
    tags: ["dash", "drm", "offline"],
    desc: "Widevine + PlayReady with real PSSH boxes. Safari will refuse it — see why.",
    baseUrl: "https://cdn.example.com/drm/show/",
    text: `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" xmlns:mspr="urn:microsoft:playready"
     type="static" mediaPresentationDuration="PT10M" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-live:2011">
  <Period id="1">
    <AdaptationSet id="1" contentType="video" mimeType="video/mp4">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cbcs" cenc:default_KID="${formatUuid(SAMPLE_KID)}"/>
      <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"><cenc:pssh>${widevinePssh}</cenc:pssh></ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"><cenc:pssh>${playreadyPssh}</cenc:pssh><mspr:pro>${playreadyPro}</mspr:pro></ContentProtection>
      <SegmentTemplate timescale="1000" duration="4000" initialization="$RepresentationID$/init.mp4" media="$RepresentationID$/$Number$.m4s" startNumber="1"/>
      <Representation id="v240" bandwidth="400000" width="426" height="240" codecs="avc1.4d4015" frameRate="25"/>
      <Representation id="v480" bandwidth="1200000" width="854" height="480" codecs="avc1.4d401e" frameRate="25"/>
      <Representation id="v720" bandwidth="2800000" width="1280" height="720" codecs="avc1.4d401f" frameRate="25"/>
      <Representation id="v1080" bandwidth="5000000" width="1920" height="1080" codecs="avc1.640028" frameRate="25"/>
    </AdaptationSet>
    <AdaptationSet id="2" contentType="audio" mimeType="audio/mp4" lang="en">
      <SegmentTemplate timescale="1000" duration="4000" initialization="$RepresentationID$/init.mp4" media="$RepresentationID$/$Number$.m4s" startNumber="1"/>
      <Representation id="a128" bandwidth="128000" codecs="mp4a.40.2" audioSamplingRate="48000"/>
    </AdaptationSet>
  </Period>
</MPD>
`,
  },
  {
    id: "live-hls",
    label: "Short live window (offline)",
    tags: ["hls", "live", "offline"],
    desc: "13 seconds of live window and an overlong segment: a recipe for 404s.",
    baseUrl: "https://live.example.com/channel1/",
    text: `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:18234
#EXTINF:6.006,
seg18234.ts
#EXTINF:7.2,
seg18235.ts
`,
  },
];

export const ALL_CASES = [...DEMO_STREAMS.map((d) => ({ ...d, kind: "url" })), ...SAMPLE_MANIFESTS.map((s) => ({ ...s, kind: "sample" }))];
export const caseById = (id) => ALL_CASES.find((c) => c.id === id) ?? null;
/** The three cases shown on the landing page for first-time visitors. */
export const STARTER_CASES = ["flawed-hls", "big-buck-bunny", "angel-one-widevine"];
