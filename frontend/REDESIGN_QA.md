# Landing redesign: QA record

Environment: Linux cloud container, Node 22, Chromium (pre-installed Playwright build, software GL / SwiftShader).
Backend: frozen commit `bf720b43aae8b8ad9baf8b898761ca4db75590a4`, run only in `--synthetic` mode (temporary SQLite from `alembic upgrade head` + `app.seed`; no private SMS records, `AI_PROVIDER=none`).

## Build and tests

| Check | Result |
|---|---|
| `npx tsc -p . --noEmit` | passes |
| `npm run lint` | passes |
| `npm test` (node:test) | 7 tests, 7 pass, 0 fail (includes 3 new `landing-evidence` tests that recompute the landing numbers from `benchmark/` files) |
| `npm run build` | succeeds. index JS 222.0 kB (69.8 kB gzip), Story JS 56.5 kB (17.9 kB gzip), Story CSS 31.2 kB, EvidenceScene 6.2 kB (lazy) |
| Build notices | 2 Lucide "use client" warnings (pre-existing); `INEFFECTIVE_DYNAMIC_IMPORT` for `director.ts` (harmless: module is small and also imported statically) |
| Smoke (all 10 routes, 1440 and 375 wide) | no issues (adapted copy on port 3175) |
| States (navigation, reveal privacy, contacts, village, unavailable evidence, retry, empty dashboard, landing menu, bridge toggle) | pass on Chromium |
| `tests/workflows.mjs` (write workflows) | not run: needs `npm run start:test` with the private-DB copy |
| States private-SMS inbox step | not run: needs a real android_sms message from the private DB (pre-existing data dependency) |

## Pre-existing vs. introduced

- Pre-existing: Lucide build warnings; the inbox state step depends on private data; `tests/*.mjs` launch Playwright's bundled browser, which is not installed here (adapted copies point at `/opt/pw-browsers/chromium`).
- Introduced and fixed: smoke selectors referenced removed landing sections (updated); `states.mjs` landing steps rewritten for the new chapters.

## Browser QA

| Viewport | Horizontal overflow | WebGL | Page errors |
|---|---|---|---|
| Desktop 1440×900 | 0 | yes | none |
| Tablet 820×1180 (compact layout) | 0 | yes | none |
| Mobile 390×844 | 0 | yes | none |
| Reduced motion (desktop) | 0 | yes, time frozen, camera snaps per beat | none |
| WebGL disabled | 0 | fallback still + CSS backdrop glass | none |

Console: only Chromium "GPU stall due to ReadPixels" warnings, caused by screenshots under software GL.

Motion checks:
- The storm moves while idle. Frames 0.6 s apart without scrolling: mean pixel change 12.25 in the storm region vs 3.21 in the static headline area.
- A forward and reverse full-page scroll was recorded at 1280×800 (`toofan-landing-scroll-desktop.mp4`). The camera, routes, beats and glass reverse cleanly with no stuck states.
- The bridge-closed toggle forces the replan state and releases when scrolled away.

## Not verified

- **Safari / WebKit.** The WebKit browser is not installed in this environment, and the rules for this run did not allow installing it. Safari has not been independently verified. Risk areas: WebGL2 availability (falls back to the `no-webgl` path), `backdrop-filter` (prefixed in CSS), and `mask`/`text-shadow` performance.
- **Real-GPU performance.** All frame timings here come from software rendering. Adaptive quality (0.42–0.55 render scale, 32/62 fps caps, DPR cap 1.5–1.75) is designed for real GPUs, but it has not been measured on one. Check on the MacBook in Safari and Chrome.

## Known limitations

- The coastline and road network are stylised, projected from the seed node coordinates. They are not GIS data.
- The allocation chapter replays recorded CP-SAT runs from the synthetic seed. It is labelled as a simulation and does not run live.
- The reveal device image (`/overview.webp`) is a historical capture of the dashboard. The status line beneath it is live.
- Carrier SMS: the landing page cites only the one published carrier receipt that appears in the frozen docs (`carrier: 90 → 94` validation). The brief mentions two receipts, but no second one appears in the repository's published evidence, so it is not claimed.
- Most of the requested design-showcase sites block automated access. `REDESIGN.md` §2 records exactly what was and was not inspected.
