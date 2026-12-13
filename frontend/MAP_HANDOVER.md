# Map handover — stopped mid-refinement

This export is the frontend as it stood when map work was stopped. It includes the recovered Obsidian dashboard, the landing-page scroll fixes, and the partial geographical-map changes. No further implementation, build, or browser test was run for this archive.

The frozen backend, solver, benchmarks, and allocation results were not modified. Stored latitudes, longitudes, and road distances are unchanged. Only the drawn positions of the synthetic network were adjusted.

## Completed in source

- Gopalpur Camp and Balipara are drawn at the nearest inland cell of the bundled Natural Earth coastline. The other nodes were already on land and were left on their recorded coordinates.
- Synthetic road edges and planned routes that would cross water are drawn as land-following polylines. A geometry check of the current 15 edges found no water samples. The browser check saw 14 markers, 2 shifted, and none offshore of the land polygon.
- The map toolbar is a compact frosted-glass bar with equal icons, tooltips, and hover, pressed, and active states. The schematic Network view uses the same bar.
- The layers control is a “Map layers” popover: one name and switch per row, short open and close motion, close on outside click or Escape. Chrome and WebKit both toggled Terrain shading, Real cities, Synthetic roads, Planned routes, and Labels, then restored them.
- Village dots and warehouse icons are smaller, and road and route strokes are slightly thinner. Legend and inspector copy say the lines are a synthetic network drawn on land, not surveyed roads. Map attribution is still in the page.
- On narrow screens the Terrain / Network switch shows icons only, so it no longer shares a row with the full toolbar. That overlap check passed on the last Chrome desktop, Chrome 390-wide, and WebKit run.

## Still pending

- Labels near Puri Store, Ratnapur, and Balipara still overlap at the overview camera. Hiding logic is in the source, but the last browser run showed no hidden labels.
- Zoom-dependent label visibility did not clear that cluster at the default view.
- Hovering a shifted camp did not reliably open its place tooltip. The pointer hit the synthetic road and showed the road tooltip instead.
- The layers popover can still cover markers such as Paradeep Store. A denser glass fill was added and was not visually re-checked after the last edit.
- A finished before-and-after pair at one locked camera, a clean WebKit pass, and a check in the installed Safari app were not completed. Playwright WebKit did load the map and exercise the layer switches.
- Schematic Network mode still plots recorded coordinates. It only received the new toolbar and layers chrome.
- MapLibre’s own symbol collision was not used. There is no offline glyph server, so labels are HTML placed in screen space, and that placement is not yet effective.

## Limits of the drawing change

Drawn positions are a visualization. If a later coastline cannot find a dry path, the code can still fall back to a straight segment. The current 15 edges did not use that fallback in the geometry check. The two moved places are not drawn at their recorded coordinates; the marker tooltip is meant to say so, and that tooltip was not confirmed on the marker itself.
