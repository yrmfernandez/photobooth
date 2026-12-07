# Custom Photobooth

A tablet-first, offline-capable photobooth PWA, built from `Custom_Photobooth_Development_Plan.docx`.
It's a single-device app with no backend or accounts. Everything is stored locally in IndexedDB.

**Core loop:** upload design → configure photo slots → capture → compose → preview → print/share/save.

## Run

```bash
npm install
npm run dev       # http://localhost:5173 (camera works on localhost)
npm test          # unit tests (print sizes, crop/fit math, slot detection)
npm run build     # production build in dist/ (includes service worker)
npm run preview   # serve the build locally
```

The camera only works in a **secure context** (HTTPS or localhost). To use the app on the tablet, deploy `dist/`
to a free HTTPS static host (GitHub Pages, Cloudflare Pages, Netlify). The build uses a relative base path and hash
routing, so it works from any sub-path without server rewrites. Open the URL in the tablet's browser, choose
**Install / Add to Home Screen**, open it once while online, and it will then run with no internet.

## What's implemented (by plan section)

| Plan item | Where |
|---|---|
| FR-01 Events (create/edit/activate/archive/delete, per-event backup) | `src/pages/EventsPage.tsx` |
| FR-02 Design upload: PNG/JPG, MIME + magic-byte check, size/dimension limits | `src/services/imageImportService.ts` |
| FR-03/04/05 Template setup, touch slot editor, normalized coords, layer order | `src/pages/TemplateEditorPage.tsx`, `src/components/PhotoSlotEditor.tsx` |
| Auto-detect transparent openings in overlay PNGs | `findTransparentRegions` in `src/utils/geometry.ts` |
| FR-06/07/08 Camera, countdown, multi-shot, per-photo retake with limit | `src/pages/BoothPage.tsx`, `src/services/cameraService.ts` |
| FR-09 Composition: background → photos (cover/contain, focal crop, rotation) → overlay | `src/services/compositionService.ts` |
| FR-10 Print profiles: 4R L/P, 2×6, 5R, custom in/mm + DPI | `src/utils/printProfiles.ts` |
| FR-11/12/13 Print preview, system print at exact page size, share sheet, save, auto-print option | `src/services/printService.ts`, `src/components/PrintPanel.tsx` |
| 2×6 strips printed 2-up on 4×6 for cutting (optional) | `twoUpStrip` in `compositionService.ts` |
| Test print calibration sheet (edge/0.1"/0.25" borders, inch ruler, colour bars) | `src/services/testPrintService.ts` |
| FR-14 Session history, reprint, re-create from originals with the current design | `src/pages/SessionHistoryPage.tsx` |
| FR-15 Offline: precached app shell, no external runtime assets | `vite.config.ts` (vite-plugin-pwa) |
| FR-16 Storage usage, low-storage warning, persistent storage request, ZIP backup/import | `src/services/storageService.ts`, `backupService.ts` |
| FR-17 Plain-language errors (camera permission, quota, print failure) | throughout |
| §17 Operator PIN to exit the booth, privacy notice, no analytics | Settings page |

Originals are never deleted automatically. They're kept so the output can be re-created if a design is fixed later.

## Still to verify on hardware (Phase 0)

The app can't settle these by itself. They need the real devices:

- Printer model, its print service (Mopria or the manufacturer's plugin) and the paper sizes it supports. Run **Settings →
  Print test sheet** and check cropping, scaling (it should be *Actual size / 100%*) and orientation.
- Whether the MatePad's browser supports PWA install, camera access and the system print dialog (HarmonyOS/AppGallery
  browsers vary, and a Chromium-based browser is the safest choice).
- Silent printing isn't possible from a browser. "Automatic" printing still opens the system dialog or share sheet.
