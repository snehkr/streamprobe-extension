<div align="center">
  <img src="src/assets/logo.png" alt="StreamProbe Logo" width="120" />

  <h1>StreamProbe v2.0</h1>
  <p><strong>Professional OTT Streaming, DRM/PSSH &amp; License Debugging Platform for Chrome DevTools</strong></p>

[![Build Status](https://github.com/SnehKr/streamprobe-extension/actions/workflows/build.yml/badge.svg)](https://github.com/SnehKr/streamprobe-extension/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

</div>

---

StreamProbe is a client-side Manifest V3 Chrome DevTools extension built for OTT engineers, DRM specialists, and video infrastructure developers. It intercepts streaming manifests, media/init segments, and DRM license exchanges per tab with zero external servers.

## What's New in v2.0

### Overview & Automated Diagnostics
- **Accurate SVG Health Gauge** computed from real segment errors, latency, manifest parse status, license HTTP failures, CORS headers, JWT expiry, and mixed encryption schemes.
- **Live Segment Throughput Chart** measured from actual intercepted byte sizes and download durations (no mock data).
- **Actionable Diagnostics Feed** — click any warning or error to jump straight to the offending manifest or license exchange.

### Streams & Manifests
- **Upgraded Manifest Parsers**:
  - **HLS / LL-HLS (`.m3u8`)**: Master & Media playlists, `#EXT-X-MEDIA` audio/subtitle groups, `#EXT-X-I-FRAME-STREAM-INF`, `#EXT-X-MAP`, `#EXT-X-KEY`/`#EXT-X-SESSION-KEY`, `#EXT-X-DATERANGE` (SCTE-35), discontinuities, byte ranges, and segment stats.
  - **DASH (`.mpd`)**: Pure TypeScript namespace-aware XML parser (works inside MV3 Service Workers), Periods, AdaptationSets, Roles, Labels, SegmentTemplate/Timeline, ContentProtection at Adaptation & Representation levels, `cenc:default_KID`, `mspr:pro`, and `dashif:Laurl`.
  - **Smooth Streaming (`.ism/Manifest`)**: Video/Audio/Text tracks, QualityLevels, FourCC, and ProtectionHeaders.
- **Real Telemetry Charts**: Throughput (Mbps), Segment Latency (ms), and ABR Video Ladder (kbps).
- **Raw Source & JSON Explorer** with line numbers, live line filtering, copy, and download.

### DRM & PSSH Lab
- **Full ISO BMFF Init Segment Parser**: Recursively walks `moov`, `moof`, `traf`, `sinf`, `frma`, `schm`, `tenc`, and `pssh` (v0 & v1, including 64-bit extended box sizes).
- **Deep PSSH Decoding**:
  - **Widevine**: Wire-level protobuf decoding (`algorithm`, `key_id[]`, `provider`, `content_id`, `protection_scheme`, `track_type`, `policy`, `crypto_period_index`).
  - **PlayReady**: PlayReady Object (`PRO`) binary records + formatted `<WRMHEADER>` XML, `LA_URL`, `LUI_URL`, `CHECKSUM`, `ALGID`, and mixed-endian GUID KID conversion.
  - **FairPlay / ClearKey / Multi-DRM**: Registry of 16+ standard DRM SystemID UUIDs.
- **Interactive PSSH Decoder & Builder**: Decode any pasted Base64/Hex PSSH or generate v0/v1 boxes with ready-to-copy DASH `<ContentProtection>`, HLS `#EXT-X-SESSION-KEY`, and Shaka Packager flags.

### Licenses & Auth Debugger
- **Zero-Replay Capture**: Captures actual license response bodies from Chrome DevTools' native stack (plus an interactive Replay Lab when you want to tweak headers/body and resend).
- **Challenge & Response Decoders**: Widevine protobuf wire viewer (including 2-byte service certificate request detection), PlayReady SOAP `<AcquireLicense>` / `<Fault>` XML, and ClearKey JSON/JWK key conversion.
- **Auth & JWT Inspector**: Automatically detects and decodes JWTs & Base64 JSON blobs in `Authorization` and DRM vendor headers (`x-dt-auth-token`, `nv-authorizations`, `x-axdrm-message`, `pallycon-customdata-v2`, query tokens) with live expiration badges.
- **CORS & HTTP Remediation Audit** with developer hints for 400/401/403/404/415/429/5xx failures.
- **Code Snippet Generators**: cURL, `fetch()`, Shaka Player, dash.js, HLS.js, and `ffprobe` (with optional secret redaction).
- **Manual DRM Tagging**: Tag any custom POST request as Widevine, PlayReady, FairPlay, ClearKey, or another DRM system.

### Network Inspector & Dev Toolkit
- **Pro Network Table**: Search, type/error filter chips, sorting, timing waterfall bars, docked inspector drawer, cURL/fetch copy.
- **Session Import / Export**: Full JSON, **Redacted JSON**, and **HAR 1.2** export + offline JSON/HAR import + built-in **Load Sample Session**.
- **Developer Toolkit**:
  - Live **EME / CDM & HDCP Capability Matrix** (`requestMediaKeySystemAccess` + `getStatusForPolicy`)
  - **Codec & `MediaCapabilities` Hardware Decode Tester**
  - **KID / UUID / Base64 / Base64URL / PlayReady Mixed-Endian GUID Converter**
  - **Offline JWT / Base64 / Hex Decoder**
  - **Manual Manifest Analyzer**
- **Keyboard Shortcuts**: `Ctrl/⌘ + K` Command Palette, `1–6` switch tabs, `Space` pause/resume.

### Architecture Upgrades (MV3)
- Per-tab isolated event history with `chrome.storage.session` persistence across service worker restarts.
- Priority retention so media segments never evict manifests or DRM license exchanges.
- `onErrorOccurred` tracking, multi-chunk `requestBody` concatenation, TTFB/latency timing, and MIME-type sniffing.
- Refined popup scoped to the active browser tab with quick toggles, PSSH copy, and error counts.

---

## Installation (Developer Mode)

```bash
npm ci
npm run build
```

1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `dist/`
4. Press `F12` on any streaming tab and open the **StreamProbe** panel.

## Scripts

- `npm run dev` — Start Vite dev server
- `npm run build` — Type-check (`tsc -b`) and build production bundle to `dist/`
- `npm run lint` — Run ESLint across the repository

## License

MIT License — see `LICENSE`.
