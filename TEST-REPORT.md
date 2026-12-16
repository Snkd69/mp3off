# Offline MP3 PWA — Test Report

Test date: 2026-12-16

## Automated browser smoke tests — PASS

Executed using Chromium headless, real HTMLAudioElement, and a small in-memory IndexedDB shim because the sandbox blocks local HTTP navigation and opaque `about:blank` origins cannot use native IndexedDB.

- [x] App HTML/CSS/JS initializes.
- [x] Imports two generated MP3 files.
- [x] Reads ID3 title tags.
- [x] HTMLAudioElement decodes MP3 and playback time advances.
- [x] Pause works.
- [x] Media Session metadata is populated in Chromium.
- [x] Shuffle state toggles.
- [x] Repeat cycles through playlist / one / off.
- [x] Creates a playlist and adds tracks.
- [x] Removes a track from a playlist without deleting the library record.
- [x] Re-adds a track.
- [x] Adding one track preserves existing playlist entries.
- [x] Preloaded playlist queue auto-advances to the next MP3 in Chromium.
- [x] Search filters the library.
- [x] 390 px mobile viewport has no horizontal overflow.

## Static checks — PASS

- [x] `node --check app.js`
- [x] `node --check sw.js`
- [x] `manifest.webmanifest` parses as JSON.
- [x] All manifest and HTML icon/style/script references exist.
- [x] PNG icons have the expected dimensions.

## Not verified in this environment

- Native IndexedDB persistence across a real browser reload (the smoke test used an in-memory shim).
- Actual Service Worker installation and offline reload (the sandbox blocks Chromium navigation to the local HTTP server).
- Safari on iPhone, Add to Home Screen, Lock Screen playback, Control Center/Lock Screen buttons, Bluetooth controls, and automatic next-track while locked.

These limitations are explicit: passing the desktop smoke test does not certify iOS background playback. Deploy over HTTPS, install from Safari, import a short MP3, lock the iPhone for several minutes, and test next/previous controls before relying on it for long playback sessions.
