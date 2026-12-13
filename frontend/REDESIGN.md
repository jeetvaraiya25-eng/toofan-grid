# Landing redesign · "The Eye of Intelligence"

Takeover from Codex, 2026-12-12. Scope: `frontend/` only. The backend at `bf720b4` is frozen and untouched.

## 1. Baseline (Phase A)

Imported `Toofan-Grid-Frontend-Handover.zip` after listing it, checking for absolute or traversal paths and scanning for credentials (none found).

| Check | Baseline result |
| --- | --- |
| `tsc` | pass |
| `npm run lint` | pass |
| `npm test` (4 evidence tests) | 4/4 pass |
| `npm run build` | pass, with the two existing Lucide `"use client"` warnings |
| Playwright capture of `/` | renders, no console errors, no horizontal overflow |

Codex's unfinished cinema layer, evaluated:

- `Storm.tsx`: a real WebGL2 procedural cyclone (baked turbulence field, log-spiral advection). **Kept and evolved** into `landing/world.ts`.
- `Flight.tsx`: a dotted trajectory and packet following the scroll. It carried no meaning about the system. **Replaced** by a camera that travels through one environment.
- `cinema.css` and `story.css`: repeated two-column copy-and-figure scenes, a photo coast and a CSS-blur rectangle footer. **Replaced** by `landing.css`.

Pre-existing environment limits (not regressions): the private SMS database is excluded, so `npm start` (isolated copy) cannot run here. The original `tests/smoke.mjs` targets Chrome and WebKit on port 3173; neither browser channel is installed in this environment.

## 2. Research (Phase B)

### What could and could not be opened

The cloud environment's network policy blocks most design hosts for both the container and the fetch tool: awwwards.com, godly.website, tympanus.net (Codrops), codepen.io, threejs.org, shadertoy.com, lusion.co, activetheory.net, immersive-g.com, igloo.inc, eyes.nasa.gov, apple.com, earth.nullschool.net, zoom.earth, windy.com and dashersw.github.io all failed. Dribbble is reachable but answers automated requests with a bot challenge (HTTP 202). **These sites were not inspected live.** Research instead used web search results, open-source source code reachable on GitHub (raw files), and technique write-ups surfaced by search. This is a real limitation of the review and should be repeated on the owner's Mac.

### References used, technique, licence, application

| # | Reference | How accessed | Technique | Licence | Applied |
| --- | --- | --- | --- | --- | --- |
| 1 | dashersw/liquid-glass-js (`container.js`, `button.js`, `LICENSE`) | Source read in full | Rounded-rect SDF, exponential edge / rim / base refraction, corner boost, ripple, 113-tap Gaussian, tint; samples one html2canvas snapshot | MIT, © 2025 Armagan Amcalar | Optical model adapted into the live composite pass (see §4) |
| 2 | Codex `Storm.tsx` (project) | Source | Baked periodic turbulence, log-spiral domain warping | Project | Evolved: depth-dependent spin, micro detail, cloud cover control, cloud shadows, pointer parallax |
| 3 | Domain-warped noise (GameDev.net ShaderLab #23) | Search write-up | fBm warped by fBm | Article | Basis of band folding in `pressure()` |
| 4 | Droste / complex-log spiral (CodePen, search snippet) | Snippet only | Log-polar mapping for logarithmic arms | Unclear | Confirms `twist = k·log(1+r)` arms |
| 5 | Codrops "Procedural vortex inside a glass sphere" (TSL) | Search title only | Vortex + glass refraction pairing | n/a | Confirms the storm-behind-glass direction; no code used |
| 6 | Mapbox "How I built a wind map with WebGL" | Search write-up | GPU particle advection, trails | Article | Kit particles flow along routes; wind-streak swell in sea shading |
| 7 | cambecc/earth (nullschool) | Search, README | Particles advected by an interpolated field | MIT | Same idea at small scale; not copied |
| 8 | Cesium "GPU powered wind" | Search write-up | Render-to-texture compute passes | Article | Supports render-to-texture plus mipmaps for the glass frost |
| 9 | WebKit "Scroll-driven animations with just CSS" | Search write-up | `scroll()` / `view()` timelines; Safari 26 support | Article | Rejected for core motion: one JS reader keeps the WebGL and DOM in sync and works on older Safari |
| 10 | Oliverrr2424/webgl-apple-liquid-glass | Search description | Snell refraction, meniscus rim, dispersion, Fresnel rim | Not checked | Inspired the Fresnel rim and chromatic dispersion terms; no code used |
| 11 | RaymonDev/liquidweb | Search description | Thickness, chromatic aberration, specular edge | Not checked | Same as above |
| 12 | rdev/liquid-glass-react README | Search snippet | SVG displacement; notes Safari and Firefox do not show displacement | MIT (stated) | Reason to avoid SVG `backdrop-filter: url()` for the core effect |
| 13 | naughtyduk/liquidGL | Search | Own page rasteriser instead of html2canvas | Not checked | Confirms snapshot libraries cannot show a moving background |
| 14 | aave.com "Building glass for the web" | Search title | Glass engineering write-up | n/a | Not read; listed for owner follow-up |
| 15 | Smashing Magazine, SVG displacement deep dive | Search | `feDisplacementMap` fundamentals | Article | Fallback reasoning only |
| 16 | LogRocket liquid glass CSS + SVG | Search | Displacement + blur as backdrop | Article | Fallback reasoning only |
| 17 | Apple HIG Materials (cited by Codex) | Prior notes | Material layering, vibrancy | n/a | Navigation and footer as the only glass |
| 18 | NASA Eyes (cited by Codex; not reachable now) | Prior notes | Spatial camera storytelling | n/a | Orbit-to-ground single camera |
| 19 | Awwwards 2026 SOTD listing (search): Noomo "The Power of Storytelling", 60fps "The Watch", MONOGRID "Gucci: Mystery Unfolds" | Listing only | Continuous narrative sites | n/a | Not inspected; named for owner review |
| 20 | Linear (cited by Codex) | Prior notes | Restrained navigation, microinteraction timing | n/a | Nav compacts on scroll, underline-draw links |

Honest count: around ten references were studied through actual source code or substantive write-ups. The rest are titles or snippets. The target of 20 deeply inspected live references was not met because of the network policy.

## 3. Creative directions (Phase B)

- **A. Scientific expedition.** One camera from orbit to the ground, telemetry typography, real geography. Strong continuity.
- **B. Physical intelligence laboratory.** Glass instruments, layered transparent evidence, tactile review. Strong materials, weak sense of place.
- **C. Editorial dossier.** Big serif numerals, newspaper rhythm. Strong for evidence, static elsewhere.

**Chosen: A as the spine, B for the review chamber, C for the evidence chapter.** One fixed WebGL world is never swapped out. The scroll moves a camera through it, so scenes overlap instead of cutting.

Visual system: Midnight `#060c13`, Storm `#14212c`, Signal `#65d9c6`, Warning `#f0a35b`, Critical `#e7796d`, Cloud `#e8eef2`. Type: Geist (interface), Instrument Serif italic (editorial voice, numerals), Geist Mono (instrument readouts). Glass appears only on the navigation, the signal cards, the review slab, the allocation readout and the footer.

## 4. Glass: liquid-glass-js evaluation

liquid-glass-js captures `document.body` once with html2canvas and refracts that frozen image. Behind our glass the storm moves every frame, so a snapshot would freeze the very thing the glass should reveal. It also needs html2canvas from a CDN (blocked by the server CSP) and a separate WebGL context per element.

Adaptation (in `src/landing/world.ts`, credited in `THIRD_PARTY_NOTICES.txt`):

| liquid-glass-js | Toofan Grid composite |
| --- | --- |
| One-time page snapshot | Live storm render target, every frame |
| Radial normal from the centre | True SDF gradient normal |
| `exp` edge / rim / base falloffs, corner boost, ripple | Kept (retuned in CSS pixels); ripple drifts slowly |
| 113-tap Gaussian blur | Mipmap-level frosting plus four satin taps |
| Vertical tint and sampled average | Kept (ambient taken from a high mip level) |
| No specular | Specular rim lit from the pointer, Fresnel edge line, cool under-glow, travelling sheen |
| No dispersion | Per-channel chromatic dispersion near the rim |
| One context per element | All panes in one pass (up to 6) |

DOM elements opt in with `data-glass="radius,strength"`. Text stays real DOM above the canvas. Fallback (no WebGL2, or context lost): CSS `backdrop-filter` with saturation and inset edge light over the still storm image.

## 5. Motion storyboard (Phases C and D)

| Chapter | Entry | Scroll behaviour (sticky stage) | Interaction | Exit / transition | Reduced motion |
| --- | --- | --- | --- | --- | --- |
| 0 Hero | Words rise through masks (staggered), reticle sweep | Copy drifts up and fades; reticle expands | Pointer tilts the cloud deck over the ground; Pause motion button | Camera dives toward the eye | Static frame, no rise |
| 1 Descent (360vh) | "Roads flood." | Log-space zoom into the eye; clouds clear; coast, contours and village lights come up; three silent villages turn amber and rotate | none | Map becomes the instrument layer | Camera snaps between keyframes |
| 2 Signal (320vh) | Copy and legend | SMS types character by character; radio sine carrier to an illustrative tower; dashed HTTPS arc to the gateway and core cards | none | Camera slides the map left | Same states, no travel |
| 3 Review chamber (340vh) | Glass slab tilts up | Tokens light, threads draw, fields slide in, cursor clicks Verify, stamp turns teal | Slab tilts with the pointer | Camera slides the map right | No tilt or slide |
| 4 Allocation (440vh) | Readout glass | Recorded trips draw along shortest paths; kits flow; bridge closes; unreachable village turns red; numbers roll 90→75, 0→15 | Plan / Bridge closed toggle overrides scroll | Camera rises above the storm | Same states |
| 5 Evidence | Editorial head | Bars scale in, dots light, runtime ticks rise; numbers count once | Links | Storm dims behind text | Values shown immediately |
| 6 Command centre (240vh) | Copy | Captured screen rotates up from the floor into view | Hover glow | Camera returns to orbit | No rotation |
| 7 Finale | Glass footer tilts up | Wordmark letters rise in sequence | Link underline draw | End | Static |

No scroll hijacking: native scrolling, anchors work, every state is reachable by keyboard scrolling.

## 6. Data provenance on the landing page

- `src/fixtures/evidence.json`: output of `evidence.mjs` through the frozen benchmark API. `tests/landing-evidence.test.mjs` recomputes it from `benchmark/results` (SHA-pinned) and checks 1,602 / 1,427 / 1,420 / 897 / 1,183, +12.26 %, −26.32 % critical unmet, 50/50 optimal, 0 violations and the 9.5 ms median.
- `src/fixtures/synthetic-allocation.json`: road network, villages, warehouses and two real CP-SAT runs recorded on a fresh database built from the frozen seed (`synthetic.py`): the original plan (90/90 kits, optimal, 14 ms) and a **simulated** closure of edge `…514` with its revision (Belpadia unreachable, 75 allocated, 15 unmet). Both are proposals; nothing was approved or dispatched.
- Only the published carrier SMS record is cited (verified kits 90→94 after review). The frozen docs say no second delivery was observed, so no second receipt is claimed.
- The SMS in the signal and chamber scenes is labelled an example. It uses the parser's documented structured form.
- The coastline is stylised and labelled. Village names come from the synthetic seed.

## 7. New development mode

`TOOFAN_PYTHON=/path/to/venv/bin/python node server.mjs --synthetic` builds a temporary database from the frozen Alembic revisions and seed, then serves on http://localhost:3175 (API on 8175). It never reads `toofan_sms_demo.db`. Existing modes are unchanged.

## 8. Status

See the final report in the conversation and `REDESIGN_QA.md` for test results and known limitations.
