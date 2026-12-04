import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlayReadyObject, buildPsshBox, buildWidevinePssh, parsePlayReadyObject, parsePsshBox, playReadyKidToUuid } from "../src/lib/drm/pssh.js";
import { parseInitSegment } from "../src/lib/drm/mp4.js";
import { DRM_SYSTEMS } from "../src/lib/drm/systems.js";
import { hexToBytes } from "../src/lib/bytes.js";
import { buildInit } from "./helpers.js";
import { initDataFor, unwrapPlayReadyMessage, classifyLicenseResponse, parseHeaderLines, checkBrowserReadiness } from "../src/lib/drm/eme.js";

const KID = "6e5a1d26275747d78046eaa5d1d34b5a";

test("pssh: Widevine box round-trips key IDs through the protobuf payload", () => {
  const p = parsePsshBox(buildWidevinePssh([KID]));
  assert.equal(p.system, "widevine");
  assert.equal(p.version, 0);
  assert.deepEqual(p.widevine.keyIds, [KID]);
  assert.deepEqual(p.allKeyIds, [KID]);
});

test("pssh: v1 box exposes key IDs from the box header", () => {
  const p = parsePsshBox(buildPsshBox({ systemId: DRM_SYSTEMS.commonPssh.systemId, keyIds: [KID] }));
  assert.equal(p.version, 1);
  assert.deepEqual(p.keyIds, [KID]);
  assert.equal(p.system, "commonPssh");
});

test("pssh: PlayReady header → key IDs (GUID byte order) and LA_URL", () => {
  const pro = parsePlayReadyObject(buildPlayReadyObject([KID], "https://lic.test/pr"));
  assert.deepEqual(pro.keyIds, [KID]);
  assert.equal(pro.licenseUrl, "https://lic.test/pr");
  const inPssh = parsePsshBox(buildPsshBox({ systemId: DRM_SYSTEMS.playready.systemId, data: buildPlayReadyObject([KID]) }));
  assert.deepEqual(inPssh.allKeyIds, [KID]);
});

test("pssh: PlayReady KID byte swap", () => {
  const swapped = hexToBytes("261d5a6e5727d74780 46eaa5d1d34b5a".replace(/ /g, ""));
  assert.equal(playReadyKidToUuid(swapped), KID);
});

test("pssh: rejects non-pssh data", () => {
  assert.throws(() => parsePsshBox(new Uint8Array(40)), /pssh/);
});

test("mp4: reads scheme, default KID, pattern and PSSH from an init segment", () => {
  const init = parseInitSegment(buildInit());
  assert.deepEqual(init.errors, []);
  assert.equal(init.tracks.length, 1);
  assert.equal(init.tracks[0].type, "video");
  const entry = init.tracks[0].sampleEntries[0];
  assert.equal(entry.format, "encv");
  assert.equal(entry.originalFormat, "avc1");
  assert.equal(entry.scheme, "cbcs");
  assert.equal(entry.tenc.defaultKeyId, KID);
  assert.equal(entry.tenc.cryptByteBlock, 1);
  assert.equal(entry.tenc.skipByteBlock, 9);
  assert.equal(entry.tenc.constantIv.length, 32);
  assert.equal(init.psshs[0].system, "widevine");
});

test("mp4: garbage input reports an error instead of throwing", () => {
  const init = parseInitSegment(new Uint8Array([0, 0, 0, 3, 1, 2, 3]));
  assert.ok(init.errors.length > 0);
});

test("eme: init data prefers a signalled PSSH, else builds one from key IDs", () => {
  const drm = { psshs: [], manifestKeyIds: [KID], initKeyIds: [] };
  const wv = initDataFor("widevine", drm);
  assert.equal(wv.origin, "built from key IDs");
  assert.deepEqual(parsePsshBox(wv.initData).widevine.keyIds, [KID]);
  const ck = initDataFor("clearkey", drm);
  assert.equal(ck.initDataType, "keyids");
  assert.equal(JSON.parse(new TextDecoder().decode(ck.initData)).kids.length, 1);
  assert.equal(initDataFor("widevine", { psshs: [], manifestKeyIds: [], initKeyIds: [] }), null);
});

test("eme: unwraps PlayReady key messages into body + headers", () => {
  const xml = `<PlayReadyKeyMessage type="LicenseAcquisition"><LicenseAcquisition Version="1"><Challenge encoding="base64encoded">${btoa("<soap/>")}</Challenge><HttpHeaders><HttpHeader><name>Content-Type</name><value>text/xml; charset=utf-8</value></HttpHeader><HttpHeader><name>SOAPAction</name><value>"http://schemas.microsoft.com/DRM/2007/03/protocols/AcquireLicense"</value></HttpHeader></HttpHeaders></LicenseAcquisition></PlayReadyKeyMessage>`;
  const bytes = new Uint8Array(xml.length * 2);
  for (let i = 0; i < xml.length; i++) bytes[i * 2] = xml.charCodeAt(i);
  const { body, headers } = unwrapPlayReadyMessage(bytes);
  assert.equal(new TextDecoder().decode(body), "<soap/>");
  assert.equal(headers.SOAPAction, '"http://schemas.microsoft.com/DRM/2007/03/protocols/AcquireLicense"');
});

test("eme: license response classification and header parsing", () => {
  assert.equal(classifyLicenseResponse({ error: new TypeError("x") }).kind, "blocked");
  assert.equal(classifyLicenseResponse({ status: 403 }).kind, "auth");
  assert.equal(classifyLicenseResponse({ status: 200 }).kind, "license");
  assert.equal(classifyLicenseResponse({ status: 503 }).kind, "server-error");
  assert.deepEqual(parseHeaderLines("Authorization: Bearer abc\nbad line\nX-Custom:  v "), { Authorization: "Bearer abc", "X-Custom": "v" });
});

test("eme: browser readiness reports supported systems and best robustness", async () => {
  const supported = new Set(["com.widevine.alpha|", "com.widevine.alpha|SW_SECURE_CRYPTO", "com.widevine.alpha|SW_SECURE_DECODE"]);
  const nav = {
    async requestMediaKeySystemAccess(ks, [cfg]) {
      const r = cfg.videoCapabilities[0].robustness;
      if (cfg.videoCapabilities[0].encryptionScheme === "cbcs") throw new Error("no");
      if (!supported.has(`${ks}|${r}`)) throw new Error("NotSupportedError");
      return { createMediaKeys: async () => ({ getStatusForPolicy: async ({ minHdcpVersion }) => (minHdcpVersion === "2.2" ? "output-restricted" : "usable") }) };
    },
  };
  const res = await checkBrowserReadiness({ systems: ["widevine", "playready"], videoCodec: "avc1.640028", nav });
  const wv = res.results.find((r) => r.system === "widevine");
  assert.equal(wv.supported, true);
  assert.equal(wv.bestRobustness, "L3 (software decode)");
  assert.deepEqual(wv.schemes, { cenc: true, cbcs: false });
  assert.equal(wv.hdcp["2.2"], "output-restricted");
  assert.equal(res.results.find((r) => r.system === "playready").supported, false);
});

