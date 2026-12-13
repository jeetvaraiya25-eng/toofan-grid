# Operational console redesign

This covers the logged-in app: Overview, SMS inbox, Verification, Villages, Resources, Allocation, Road disruptions, Evidence Lab and Audit trail. The public landing page (`Story.tsx`, `landing/*`, `landing.css`, `world.ts`) was not changed in this phase.

## 1. Research and how far it went

I couldn't browse most product sites directly from this environment:
- The page-fetch tool got DNS failures for linear.app, arcgis.com, grafana.com, kepler.gl, tremor.so, ui.shadcn.com, earthdata.nasa.gov, palantir.com, carbondesignsystem.com and vercel.com.
- Dribbble shows a bot check, so I didn't try to get around it.

Everything below therefore comes from web search, which returns summaries of each vendor's own documentation, changelogs and blogs. I didn't scroll through these products live, and the techniques listed are what those sources describe.

| # | Reference (source type) | What it showed | Used here |
|---|---|---|---|
| 1 | Esri, *ArcGIS Dashboards: designing effective dashboards* (FedGIS deck) and the *Effective dashboards* docs | A dashboard is a map plus a few key indicators. Keep one purpose per dashboard; put the most important thing top left. | Overview keeps the map in the centre and puts the supply strip above it. |
| 2 | Esri, *Monitor real-time emergencies* (Learn ArcGIS) and *Emergency Management Operations* solution docs | Incident list linked to the map; selecting a row highlights the feature. | Hovering a row on Villages highlights the map; clicking a map marker opens the record. |
| 3 | Palantir Foundry application reference and *Map* what's-new | Object-centric views: map, timeline and a side inspector tied to one selected object. | Glass selection card on the map; village page with map, plan and reports for one object. |
| 4 | kepler.gl map-settings docs and changelog (#2874 legend, #2268 collapsible layer groups) | Floating legend that lists only visible layers; layer toggles in a corner. | Atlas legend changes with the layer toggles; Layers panel sits in the top-right control group. |
| 5 | Grafana dashboard best-practices docs and blog | One goal per dashboard. Saturated colour attracts the eye, so keep it for exceptions. Order by data flow. Don't let aggregate numbers hide important ones. | Mostly neutral surfaces; signal, warn and crit colours appear only for state. Pages follow the data flow SMS → review → demand → plan. |
| 6 | Linear changelog (*two-column Inbox*, *Priority inbox*) and blog (*How we redesigned the Linear UI*) | List-and-detail inbox, keyboard-first work, quieter chrome, ⌘K command menu. | Inbox split view (`?msg=`), review queue rail, Ctrl/⌘K palette. |
| 7 | NASA Worldview release articles (layers sidebar, timeline) | Layers sidebar with clear on/off state; a scale and date context that is always visible. | Scale bar, graticule labels, north arrow, and a snapshot time on every plan. |
| 8 | Tremor component docs (Tracker, BarList, CategoryBar, KPI from Card + Metric + ProgressBar) | A number paired with a bar that has a target marker; status trackers. | Bullet bars with a demand marker in the supply strip; depot bars on Resources. |
| 9 | Esri EOC case studies (Raleigh, Chapel Hill, Missouri SEMA) | Situational awareness first, then a short "needs action" list. | The *Needs attention* list ranks critical, then warning, then info, and says what is clear. |
| 10 | Flexport Platform 2.0 map articles | Show lane direction and exceptions on the map rather than every item equally. | Planned trips animate along their path; closed roads are dashed red with ✕; unreachable villages are hatched. |
| 11 | Bloomberg UX blog (density, consistency) | Dense information is fine when its alignment is predictable; tabular numerals; mono type only for codes. | Geist Mono only for IDs and timestamps; tabular figures throughout. |
| 12 | Grafana community article *information density vs readability* | Group related numbers; avoid a grid of equal tiles. | Avoided rows of identical metric cards; the supply strip groups stock, fleet and movable kits. |
| 13 | Linear and Vercel ⌘K pattern (from Linear's sources; vercel.com couldn't be opened) | One search box for pages, actions and records. | `console/Palette.tsx`. |
| 14 | Sankey-style flow charts (general data-viz practice) | Width encodes quantity from source to destination; unmet amounts stay visible. | `console/Flow.tsx`, with a hatched unmet stub for each village. |
| 15 | Before/after map comparisons (Worldview comparison mode, from its release notes) | The same frame with two states overlaid. | Road disruptions compare view: baseline routes dotted, comparison routes solid, plus a before/after bar per village. |

## 2. Directions considered

1. **Map-first command centre** (chosen). The map is the shared reference, with ranked attention and the latest plan beside it. It answers "where" and "what needs a decision" in one screen, and the backend already supplies coordinates, roads and trips.
2. **Data-dense terminal.** Mono type with many small tables, Bloomberg style. Rejected as the main view: it is hard to read on a projector at a hackathon demo, and it hides geography.
3. **Modular workspace.** Draggable widget grid. Rejected: it needs layout persistence, and it encourages exactly the grid of equal cards the brief warned against.

## 3. Design system (`src/console/console.css`, all scoped to `.room`)

- **Surfaces:**
  - `--c0` canvas `#070c12`, `--c1` panel, `--c2` raised, `--c3` control.
  - Hairline borders `--hair` and `--hair2`.
- **Text:** `--ink`, `--ink2`, `--mute` and `--faint`.
- **Semantic colour:** each one means a single thing.

  | Token | Colour | Meaning |
  |---|---|---|
  | signal | #65d9c6 | OK or verified |
  | warn | #f0a35b | needs review |
  | crit | #e7796d | critical, closed or failed |
  | info | #8db4f5 | operational or informational |
  | sim | #b9a3f6 | simulation or hypothetical |

  One status-pill map keyed on `data-value` keeps every status consistent across pages.
- **Type:** Geist for text and Geist Mono for IDs and timestamps, both with tabular numerals.
  - Section headings are 15–16px.
  - Body text is 14px, with no text below 11px.
- **Shell:**
  - Collapsible rail (232px → 68px, remembered in `localStorage tg-rail`), with a burger menu under 1000px.
  - Sticky glass top bar with the event name, live dot, page title, ⌘K and an environment chip (synthetic, isolated or operator).
- **Components** (`console/ui.tsx`): `Num`, `Pill`, `Bar` (with demand marker), `Skeleton` and `Section`.
- **States:**
  - Loading uses skeletons.
  - Empty states have a dashed border and say why they are empty.
  - Errors keep the existing `State` component with its retry; the states test checks the 502 retry.
- **Glass:** used only on the map controls, layers panel, legend and tooltip, the map selection card, the top bar and the sticky plan jump bar. Tables and forms are solid.

## 4. Motion

All motion is turned off by the global `prefers-reduced-motion` rule. A check found 0 running animations on Overview, Allocation, Roads and Inbox under reduced motion.

- **Page change:** the view fades and lifts slightly, keyed on navigation only. Changing a selection (`setParams`) doesn't remount the page.
- **Numbers:** `Num` animates from the previous value only when the value changes, so 5-second polling doesn't restart it. It marks the direction of change for 1.6s.
- **Routes:** planned trips draw in with `stroke-dashoffset`, then a slow flow runs along them. Baseline routes in comparisons are dotted.
- **Other motion:**
  - Silent villages pulse with a dashed ring.
  - The coverage arc fills.
  - Bars animate their width.
  - The inbox detail and review panels slide in.
  - A check mark animates after a verification decision.
  - The rail collapse animates.
  - The palette scales in.

## 5. Being honest about the data

- **Route paths:** the backend stores trips (warehouse → village, kits, minutes), not paths. `console/paths.ts` reconstructs each path with the documented model rule: the shortest open path by integer minutes on the run's own `input_snapshot` graph. Where two paths tie, one is drawn, and the map note says so.
- **Map:** it is schematic, not GIS. Lines are straight segments between the coordinates the backend records, with no basemap and no invented geography.
- **Simulations:** they are purple and labelled. Approve stays disabled for them. Approval text always says it doesn't dispatch vehicles or record delivery.
- **Environment:** the chip shows which backend copy is in use. In the screenshots it is the synthetic seed copy, and all data there is labelled "Synthetic …".

## 6. QA results for this phase

- `npx tsc --noEmit`: passes.
- `npx eslint src`: passes.
- `npm run build`: passes.
- `npm test`: 7 of 7 pass.
- **Routes:** all 11 checked at 1440×900, 820×1180 and 390×844. None has horizontal overflow and none logs console errors.
  - One mobile overflow was found and fixed: the certificate hash on Allocation now wraps.
- **Workflow test** (adapted copy, synthetic server): passes.
  - Planning: counterfactuals, generate, approve, simulation and revision.
  - Review: verify, correct and duplicate confirm.
  - Records: inventory, Evidence buttons, map controls and the bridge 403 checks.
- **States test** (adapted to Chromium): passes. It covers navigation, the privacy reveal, contacts, the village page, evidence unavailable, the retry, and the empty dashboard.
- **Smoke test** (adapted): no issues.
- **Not verified:** Safari/WebKit, because it isn't installed here. Steps that need the private SMS database weren't run.

---

## 7. Refinement round: geographic map and visual identity

### 7.1 Research (time-boxed)
- **Read:** MapLibre GL JS documentation and examples. The relevant ones were hillshade, 3D terrain, fill-extrusion, line-gradient, animated line dashes, cooperative gestures and DOM markers.
- **Read:** deck.gl's guide on using it with MapLibre.
- **Read:** the OpenFreeMap style list and the CARTO Dark Matter design notes.
- **Studied for principles, not copied:**
  - Esri and Stamen dark-map cartography: muted land, dark water, labels under the data, and the coastline as the main geographic cue.
  - Windy's layer and legend chrome.
  - Linear's density and type scale.
- **Mostly blocked:** Dribbble, Behance, Mobbin, Refero, Awwwards and Codrops pages refuse automated access, as they did in earlier rounds. I relied on search-result descriptions and open-source code rather than live browsing.
- **deck.gl:** evaluated and not used. Native MapLibre layers cover a 20-edge network with no second WebGL stack, and that keeps the bundle smaller.

### 7.2 Map concepts
| Concept | Verdict |
|---|---|
| A. Geographic map: coastline, rivers, hillshade | **Chosen as the base** |
| B. Satellite-style imagery | Rejected. Free imagery needs a key or a tile host, and photographic detail would suggest the synthetic roads are real. |
| C. Network diagram over the geography | **Merged into A** as the overlay. The old SVG diagram stays as the "Network" view and as the fallback. |

### 7.3 Data, licences and attribution (all bundled, works offline, no API keys)
- **Natural Earth 1:10m** (public domain): land, coastline, rivers, lakes and populated places, clipped to Odisha. File: `public/geo/odisha.json`, about 13 KB.
- **Mapzen/Tilezen Terrarium elevation tiles**, zoom 6–9, 34 PNGs, 2.7 MB, in `public/geo/dem/`. Credit: SRTM and GMTED2010 courtesy of USGS; ETOPO1 courtesy of NOAA. The attribution is shown in the map footer.
- **maplibre-gl 5** (BSD-3-Clause). It is lazy-loaded, so only console pages that show the map download it.
- **CSP change** in `server.mjs`: added `worker-src 'self' blob:` and `child-src blob:` for MapLibre's workers, plus `img-src blob:`. Added MIME types for `.png` and `.json`.

### 7.4 Keeping the synthetic data honest
- **Network:** villages, warehouses, junctions and roads are drawn exactly from the backend network. Roads are straight synthetic segments and are labelled "Synthetic road" everywhere.
- **Legend:** two groups, "Synthetic network" and "Real geography".
- **Offshore sites:** two synthetic sites, Balipara and Gopalpur Camp, have coordinates that fall offshore of the real coastline. The coordinates are kept as they are. Their markers have a dashed outline, and the footer and tooltips say why.
- **Planned routes:** drawn from the run's snapshot as the shortest open path. The animated dashes show planned allocation flow, not vehicles or deliveries.
- **3D columns:** heights encode verified demand (villages) and snapshot stock (warehouses), on a linear scale. The 3D view is optional and off by default.

### 7.5 Map features
- **Camera and markers:**
  - fly-to on selection
  - camera kept in sync between the two comparison maps
  - hover and select states on markers
  - collision-aware labels
  - real-city labels in an italic serif
- **Controls:**
  - zoom, reset, layers and legend
  - 3D perspective with terrain exaggeration, pitch and bearing
  - full screen
  - Terrain/Network switch, remembered between visits
- **Routes:**
  - route draw-in runs only when the routes data changes, so polling restarts nothing
  - closed roads are dashed red; the comparison map highlights the roads that changed
- **Fallbacks:**
  - without WebGL, or if the WebGL context is lost, the map falls back to the SVG network view
  - if the geography files fail to load, the map still renders the network over plain water

### 7.6 Identity layer (end of `console.css`)
- **Surfaces:** deeper ink tokens (c0 #050b12 to c3 #162839). Panels get a lit top edge and a soft drop shadow instead of flat borders.
- **Accents:** sand (#e2d2b0) for evidence and paper, moss (#8fb59a) for terrain. The existing semantic colours are unchanged.
- **Type:** Instrument Serif for display numerals and page titles. Inter and mono stay for data.
- **Page compositions:**
  - Overview: the map fills the page; attention items and activity sit around it, with a glass demand/supply HUD on the map.
  - Verification: the original SMS sits on warm "paper" beside a cool extraction panel, with the decision panel lit.
  - Roads: synchronised before/after maps, or an overlay, with chips for each road that changed.
- **Glass:** used only on map chrome: controls, mode switch, HUD and legend.

### 7.7 Header "overlap" finding
The overlap is an artefact of full-page screenshots, made worse by the translucent header showing content behind it. In a real viewport the sticky header doesn't cover content, and there is no z-index or layout defect. The header is now almost opaque (0.965), so the artefact no longer reads as overlap.

### 7.8 QA for this round
- **Static checks:** `tsc` and `eslint` are clean; `npm run build` passes.
- **Tests:** `npm test` passes 7/7. The synthetic-mode `states`, `smoke` and `workflows` checks pass.
- **Layout:** all 11 routes were checked at 1440, 820 and 390 px wide, with 0 horizontal overflow and 0 console errors.
- **Edge cases:**
  - reduced motion: 0 running animations
  - WebGL disabled: SVG fallback
  - `/geo/**` blocked: map still renders
  - mode switch: works both ways
  - 3D followed by Reset view: returns to the flat camera

### 7.9 Limitations
- Safari/WebKit has not been verified, and all rendering here used a software GPU.
- The Natural Earth 1:10m coastline is coarse at high zoom.
- Elevation tiles cover only the bundled area, zoom 6–9.
- Route paths are rebuilt in the frontend from the snapshot, because the backend doesn't return path geometry.
- The map chunk adds about 1 MB (280 KB gzip), lazy-loaded.

---

## 8. Fundamental redesign: obsidian design language

### 8.1 Direction
The direction comes from the user's two reference images:
- **First image (primary):** black and graphite surfaces, machined edge light, large light-weight numerals, plain text navigation with an underline indicator, capsule columns and a pill timeline.
- **Second image (charts):** a segmented pill nav, segmented meters, a radial gauge, a heatmap of rounded tiles with hatched empty values, and a filled insight card.

What I took from them:
- The principles, not the layout or the gold.
- Toofan's aqua signal colour fills the gold's role.
- A steel-silver gradient marks primary actions.
- The terrain map plays the part of the first reference's photo card.

I also built three overview prototypes in the browser before the references arrived: a map-first glass layout, a light editorial layout and a three-pane command layout. The references then settled the direction.

### 8.2 What changed
- **Shell** (`Command.tsx`):
  - The left sidebar is replaced by a top dock: text links with a notched underline, group dividers and a review badge.
  - Command menu orb and environment pill on the right.
  - Below 1180 px the links become icons; below 760 px they move into a menu sheet.
  - Each page head has a large light title and a machined tile carrying the page icon.
  - Pointer-lit surfaces: `.metal` and `.panel` get a specular highlight that follows the pointer.
- **Materials** (`console/obsidian.css`, loaded last and scoped to `.room.ob`):
  - Graphite sheen, a rim of edge light drawn with a masked gradient border, and an inset top highlight with a deep drop shadow.
  - A spotlight glow on the lead card and a filled aqua "lit" card.
  - Optical glass only on map chrome.
  - Recessed input wells and pill tags with status dots.
  - Quiet tables with no grid lines.
- **New chart components** (`console/ui.tsx`), all drawn to scale:
  - `Seg`: a segmented meter with a reference tick.
  - `Ring`: a radial gauge with tick marks.
  - `Capsules`: capsule columns with a lit fill and a white tooltip.
- **Overview:**
  - A date tile with the event strip.
  - A verified-demand card with a spotlight and segmented meters for stock, fleet and movable kits against demand.
  - The terrain map at a gentle 32° perspective.
  - Attention items with large numerals.
  - A filled latest-solve card with segmented progress.
  - Capsule columns of each village's verified demand against kits allocated.
  - An ordinal pill timeline of recent activity.
  - A row of service status pills.
- **Allocation:** a headline with a coverage ring, a large allocated numeral, segmented coverage by urgency and recessed metric wells.
- **Resources:** each warehouse card shows stock and fleet as two silos on one shared scale, with a line marking what can leave and a large "≤ n kits can leave" figure.
- **Verification:** the report queue is a set of evidence cards. Each has an urgency stripe, the village, status, safety, urgency and confidence pills, and reported → verified kits.
- **SMS inbox:** status tiles with tone dots, plus a stacked status-mix bar for the loaded reports.
- **Audit:** a sticky side column with the filters and an "event mix" tile grid, hatched when a kind is empty, beside the timeline spine.
- **Evidence Lab:** segmented pill switches with a white active lens, light sans numerals and thicker bars.
- **Map:**
  - Hypsometric and bathymetric colour relief from the bundled elevation tiles, with real ETOPO1 sea-floor depth.
  - A wider coarse tile set (zoom 5–7, 33 tiles, about 2 MB) so pitched or wide views never show an edge.
  - Map markers are excluded from global button styling.

### 8.3 Honesty notes
- Every number comes from the existing APIs.
- The meters, ring and capsules use linear scales.
- The event-mix tiles count only the events on the current page, and say so.
- No heatmap over time was added: the synthetic events cluster within minutes, so a time heatmap would mean nothing.

### 8.4 Limitations
- Safari/WebKit has not been verified, and all rendering here used a software GPU.
- The pointer-following highlight uses `color-mix()` and masked borders, which need Safari 16.2 or later.
- Villages and Inbox keep their table structure under the new materials.
