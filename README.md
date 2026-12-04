# StreamDoctor

**Live:** https://streamdoctor-wheat.vercel.app · [Streaming 101](https://streamdoctor-wheat.vercel.app/learn) · [Shaka error guides](https://streamdoctor-wheat.vercel.app/errors)

**A check-up for your video streams.** Paste an HLS or DASH URL (or drop a manifest file) and StreamDoctor examines it like a patient:

| Procedure | What it does |
|---|---|
| **Diagnosis** | One plain-English sentence: healthy, worth a look, or needs treatment — and why. |
| **Treatment plan** | 41 HLS (RFC 8216, Apple authoring spec) and DASH (ISO/IEC 23009-1, DASH-IF) rules. Each finding has an explanation, an *Rx* (fix) and a spec link. Tick findings off as you fix them; copy any one as Markdown for a ticket. |
| **Ladder growth chart** | Renditions, bits-per-pixel, step ratios, gaps, duplicates, inverted rungs. Chart and table highlight together on hover. |
| **Network ward** | Deterministic playback simulation on fibre, 4G, congested 4G, 3G, flaky Wi-Fi and a commuter train with a Shaka-style ABR, plus a *what-if* bandwidth slider. Runs in a Web Worker; downloads no video, so it works for DRM and geo-blocked streams. |
| **Player lab** | Real Shaka Player 5 playback under a network profile you can switch mid-play. Throttling happens inside Shaka's networking engine, so its ABR genuinely feels it. Live telemetry (buffer, ABR estimate, playing bitrate, network cap), stats, an event log, and Shaka errors explained in place. |
| **DRM, four layers** | I: DRM systems, decoded PSSH (Widevine protobuf, PlayReady headers), manifest vs init-segment key IDs, `cenc`/`cbcs`, clear renditions. II: EME readiness — codecs, Widevine L1/L3 / PlayReady SL, schemes, HDCP. III: real license challenge, optionally sent from your browser to your license server; CDM key statuses. IV: protected playback in the lab with your license server + headers, or Clear Key test keys. |
| **Live monitor** | Reloads a live playlist/MPD on its own schedule and flags stale playlists, sequence going backwards, target-duration changes, discontinuities, missing `UTCTiming`. |
| **Device prognosis** | Typical support on Chrome, Firefox, Safari, Edge, Samsung Tizen, LG webOS and older TVs, plus measured codec support in this browser. |
| **Report** | Share link (compressed into the URL fragment, never sent to a server; tokens redacted), Markdown and JSON exports. |
| **Error guides** | `/errors` — searchable plain-English guides for 31 Shaka error codes. |

Keyboard: <kbd>/</kbd> focus URL · <kbd>1</kbd>–<kbd>8</kbd> switch sections · <kbd>?</kbd> shortcuts.

## Run it

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # unit tests (node:test)
npm run lint
npm run build
npx playwright install chromium && npx playwright test   # browser end-to-end tests (uses public test streams)
```

## Privacy & security

- Parsing, rules, simulation and reports run in the browser. Nothing is stored server-side.
- Manifests are fetched directly; the proxy is used only when the browser blocks the request (CORS / mixed content). The proxy (`src/lib/proxy/core.js`, shared with the Cloudflare Worker in `worker/`) is GET-only, public http(s) hosts on standard ports, blocks private/loopback/link-local/metadata addresses (including encoded and IPv4-mapped forms) and private DNS answers, re-validates redirects, forwards no cookies/auth, enforces size/time limits and content types, re-types responses with `nosniff` + sandbox CSP, rate-limits and logs no URLs.
- License URLs, headers and keys stay in tab memory and go straight from your browser to the license server — never via StreamDoctor and never into reports.
- Use on streams you own or are authorised to test. StreamDoctor does not bypass DRM or extract keys.

## Design

A "case file" system: warm paper and ink for reading, a dark phosphor vital-signs monitor for live data, one signal red. Fraunces (display), Instrument Sans (body), JetBrains Mono (data), OKLCH colours, respects `prefers-reduced-motion`. Styles: `src/app/theme.css`.

## Layout

```
src/lib/hls, dash     parsers → one normalised model
src/lib/drm           PSSH/PlayReady, MP4 boxes, DRM summary, EME checks
src/lib/rules         rule registry (id, severity, spec, explanation, fix)
src/lib/abr           network profiles + ABR simulator (+ Web Worker)
src/lib/player        Shaka player lab + network shaper
src/lib/live          live manifest tracker
src/lib/report        report builder, URL encoding, Markdown
src/lib/proxy/core.js shared proxy logic
src/components        UI
e2e/                  Playwright tests
```

## License

MIT © Bhawuk Pahuja
