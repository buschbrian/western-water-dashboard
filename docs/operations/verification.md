# Verification

One command per intent. Every target below runs the same underlying commands
CI runs, so a green local target means a green job.

| Target | Runs | Use when |
|---|---|---|
| `npm run verify:fast` | typecheck + Vitest | any TypeScript edit, as the inner loop |
| `npm run verify:frontend` | typecheck + Vitest + SDK budget + `vite build` | before finishing frontend work |
| `npm run verify:pipeline` | the pytest suite, which includes the committed drought-pair check | any Python or generated-data work |
| `npm run verify:browser` | production build, both smoke suites, then the hosted-service-outage suite | anything a browser renders, or any layout change |
| `npm run verify:all` | frontend, pipeline and browser in order | a cross-cutting change, before merge |

`verify:frontend` *is* `npm run build` — the four steps the Pages workflow
runs — under a name an agent can pick without reconstructing them.
`verify:pipeline` and `verify:browser` are `scripts/verify-pipeline.sh` and
`scripts/verify-browser.sh`, which the CI jobs call too, so a green run here is
a green job there. `scripts/python.sh` is the single place that decides which
interpreter to use.

## Choosing a target

Run the smallest target that can fail on your change:

- Changed a `src/**/*.ts` module with unit tests → `verify:fast`.
- Changed anything the SDK bundle or `dist/` layout depends on →
  `verify:frontend`.
- Changed Python, a generated-data rule, or a committed reference file →
  `verify:pipeline`.
- Changed the DOM, CSS, visible text, a layer, or a URL contract →
  `verify:browser`. Nothing else can see those.
- Touched two of the three areas, or moved a shared contract →
  `verify:all`.

**All three browser suites serve `dist/`, not `src/`.** `verify:browser` rebuilds
first for that reason: a smoke run after an un-built edit tests the previous
build and reports failures the working tree has already fixed, or passes work
that never compiled.

## Browser prerequisites

Local agents run the existing suite only when `node_modules/playwright` and
system Chrome are already present. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`
to that Chrome binary. If either is missing, report the browser target as
blocked, run the applicable non-browser targets, and use Chrome DevTools MCP
for any available manual checks. A manual check cannot certify the suite.
Do not install Playwright or download browsers on the workstation.

CI provisions Playwright separately with `scripts/install-playwright.sh`.
It lives outside the application dependency graph to avoid npm's `edgesOut`
failure during CI setup. A local dependency refresh can prune the package.

The share pictures (ADR-154) are the third use of it: after a build,
`npm run share:images` captures `dist/share/*.png` the way the deploy does,
and leaves the figure-free fallback in place if it cannot. The build writes
`dist/share/targets.json` from the permanent ledger; the capture command
checks every final image and writes `dist/share/capture-report.json`, which
names each picture that kept its fallback. It uses four workers with a
five-minute pool budget. On `main`, the deploy turns that report into one
`share-capture` issue (`tools/feed_issue_report.py share`): opened or edited
while any picture falls back, naming up to 25, and closed by the first deploy
that captures them all.

All three browser tools take `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. A machine
with Google Chrome installed does not need a second Chromium:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run verify:browser
```

For a focused story-embed check, use `npm run verify:browser -- --embeds`
with the same browser setting. It rebuilds and runs the existing iframe cases
without the other page checks. The normal target still runs the full suite.
The iframe checks wait at most five seconds for busy flags to clear after
story readiness; responsive charts can still be finishing their bounded
resize redraw at that point. The final zero-busy assertion is unchanged.

Focused checks also accept `--wave-three`, `--chooser`, and `--data-docs`.
They rebuild before checking the named contract; the normal target keeps all
of these checks and the hosted-service-outage suite.

## What each suite is for

`tests/smoke-modern.mjs` is the one that catches what the others cannot: a page
that loads, paints a basemap and renders no reservoirs at all. It asserts every
reservoir rendered, that no retired vocabulary is visible, that nothing overlaps
the map controls, and that there are no console errors. It also runs axe-core
over every page at every width and watches the font host — both catch things
nothing else can, because Calcite and the ArcGIS components put their real
controls inside shadow roots, and a mistyped label font 404s silently.

It also checks that every storage chart drew. `__overviewReady.chartsDrawn`
counts a charts-SDK chart only once its drawing surface (SVG or canvas) exists,
so a chart that throws inside the component and draws nothing is counted in
`chartsFailed` and replaced by the failure message. Charts 5.2.13 resolve
Calcite `light-dark()` tokens, so these two cases inject `oklch(...)`
and expect five SDK charts to fail and the hand-built spread chart to draw
(E1 in [`esri-register.md`](esri-register.md) is resolved). It proves a
surface exists, not that every mark is right:
whether the bars look correct still needs a person.

`tests/smoke.mjs` is the smaller redirect suite: saved-link translation, and
proof that no retired runtime is requested.

`tests/hosted-outage.mjs` refuses the hosted data services on purpose and
checks that pages reach their declared readiness and preserve the promised
fallbacks. That failure path is tested on every `verify:browser` run, even
when the services are available.

## On demand, not part of any target

```bash
node tools/profile-symbols.mjs                   # needs a real, visible browser window
node tools/audit-transfer.mjs                    # needs a built dist/ and Playwright
.venv/bin/python tools/build_normal_baselines.py --missing   # network job
.venv/bin/python tools/check_reference_freshness.py          # what is due to be re-checked
.venv/bin/python tools/measure_drought_convergence.py        # what the sampling step is worth
.venv/bin/python tools/measure_precipitation_outliers.py     # wettest places and unusual years
```

`audit-transfer.mjs` reports what each page actually requests and from which
hosts. It is the measurement the content policy was written from: when a layer
or service is added, run it and widen the policy from what it reports rather
than from what the service's documentation claims.

`profile-symbols.mjs` measures what the composed symbol and the filter effect
cost on the machine you run it on, and refuses to run in CI rather than report a
perfect score from a renderer that never drew. Leave the window in front.

## Two things automated tests cannot do

**Map rendering.** Inspect the visible page through Chrome DevTools MCP. A headless ArcGIS
canvas may be blank even when the storage charts render. A readiness flag
alone cannot establish that the basemap, drainage boundaries and reservoir
marks drew. Check the expected layers, density, colour and labels directly.

**Hover and screenshots.** Allow about 30 seconds for the map to settle. Inspect the map component's
shadow root and the individual layer views. The portal refusal in ADR-004
can leave `view.updating` true after those views settle. Keep the page visible
during hover checks and captures because a hidden page can suspend animation
frames, stall hit testing or return a stale frame. Report any inconclusive
check and the evidence that was missing.

## Focused wave-three check

`npm run verify:browser -- --wave-three` rebuilds and checks storage-history
charts and downloads, upstream summaries, Powell flow definitions, aligned
30-day plots, upstream precipitation links, and the failed-history fallback
at all three widths. It uses the same system-Chromium setting as the full
suite. The normal browser target includes these cases as well. Screenshots
are kept under `screenshots/wave-three-*.png`; the charts are SVG and can be
inspected there. This does not establish ArcGIS map-canvas rendering.


`npm run verify:browser -- --towns` rebuilds and checks town search at all
three widths, the point and supply-area wording, keyboard semantics through
axe, the resulting all-state area link, and the absence of a covering chooser.
The normal browser target includes these checks.

`npm run verify:browser -- --great-salt-lake` checks Lakes navigation and the
current-page mark at desktop and phone widths, including the 1024-pixel bar.
The normal target includes this check. Lake measurement checks continue to
use the existing ADR-159 payload and validators.

## Weekly pages and feeds

`npm run verify:browser -- --weekly` rebuilds and checks Atom XML parsing,
JSON Feed content, permanent links, caption selection, the 1200 by 630 picture
frame and accessibility down to 320 pixels. It uses the standard system-Chrome
setting. The full browser target includes the same cases. Screenshots are
written to `screenshots/weekly-*.png`.
