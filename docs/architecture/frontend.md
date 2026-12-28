# Frontend architecture

The reader-facing application: strict TypeScript, Vite, ArcGIS Maps SDK 5.2,
ArcGIS Charts 5.2, Calcite Components 5.2 (see [the Esri register](../operations/esri-register.md)). Scoped agent rules for this area
are in [`.claude/rules/frontend.md`](../../.claude/rules/frontend.md) and
[`src/AGENTS.md`](../../src/AGENTS.md).

## Where to start, per page

The four entry points are large because they are wiring: they read the URL,
load payloads, build the shell, and hand work to modules that are testable on
their own. **The logic is almost never in the entry point.** Start at the
module that owns the behaviour and read the entry point only for the sequence.

| Page | Entry point | Where the behaviour actually lives |
|---|---|---|
| Storage map | `src/main.ts` | `src/ui/map.ts`, `src/ui/layers.ts`, `src/ui/shell.ts`, `src/state/filters.ts`, `src/state/url.ts`, `src/state/detail.ts`, `src/data/rollup.ts` |
| Storage charts | `src/overview.ts` | `src/overview-model.ts` (all filtering and grouping), `src/overview-charts.ts`, `src/state/overview-url.ts`, `src/weekly-model.ts` |
| Precipitation | `src/precipitation.ts` | `src/ui/precipitation-card.ts`, `src/precip-model.ts`, `src/precip-storm-model.ts`, `src/viz/precip-*.ts`; the place from `src/snow-place.ts`, as the snow page and story views narrow it (ADR-130); the map is `src/ui/precip-map-section.ts` (lazy, no static SDK import), `src/ui/precip-map.ts` and `src/precip-map-model.ts` (ADR-131); its "Precipitation \| Soil moisture" switch is `src/ui/precip-map-mode-model.ts`, `src/soil-map-model.ts`, `src/viz/soil-classes.ts` and `src/data/soil-load.ts`, the soil file fetched on first use (ADR-142); soil mode lists the four largest changes wetter and the four largest drier apart (`soilMostChange`, "Largest increase" and "Largest decrease"); once the soil file is in, its switch button names the end date ("Soil moisture to Oct 26") and the date line gives the ADR-129 set-day share as the reason it can end before the rain totals; the third mode, "Season against past years" (ADR-170), waits on the card's history: until it is in, every area and site draws with no value (`clearStandingValues`), so no other mode's colours stand under its key; if it fails, the map returns to rain and says so, as soil mode does, and choosing the mode again fetches it again (`retryHistory`) |
| Snowpack | `src/snow.ts` | `src/snow-model.ts`, `src/ui/snow-map.ts`, `src/viz/snow-curve.ts`, `src/state/snow-url.ts`; the earlier-seasons card is `src/ui/snow-history-card.ts`, `src/snow-history-model.ts` and `src/data/snow-history.ts`, drawn with `src/viz/precip-curve.ts` (ADR-165) |
| Drought | `src/drought.ts` | `src/drought-model.ts`, `src/ui/drought-map.ts`, `src/viz/drought-*.ts`, `src/state/drought-url.ts` |
| One reservoir | `src/reservoir.ts` | `src/reservoir-model.ts` (link resolution, both baselines, provenance), `src/reservoir-elevation-model.ts` (the surface level, ADR-135), `src/viz/elevation-years.ts`, `src/ui/reservoir-template.ts`; the reading itself is `describeReservoir`, shared with the map's details panel so the two cannot drift |
| Methods, data, terms | `src/methods.ts`, `src/data-docs.ts` | `src/data-docs-schema.ts` is the field-by-field contract |
| Terminal lakes | `src/lakes.ts` | `src/lakes-model.ts` (every sentence and row), `src/data/lakes-validate.ts`, `src/ui/lakes-template.ts`; in the page menu and wide navigation bar (ADR-166) |
| River flow | `src/rivers.ts` | `src/rivers-model.ts` (every sentence, row and the CSV), `src/data/rivers-validate.ts`, `src/ui/rivers-template.ts`, `src/viz/flow-chart.ts`; in the page menu and the bar since ADR-148, not in the first-visit chooser |
| Story views | `src/story.ts` | `src/state/story-url.ts` (the link), `src/snow-place.ts` (the snow page's place narrowing), `src/ui/precipitation-card.ts`, `src/ui/upstream-section.ts`, `src/ui/story-fit.ts`; for embedding, not in the bar (ADR-128) |

Shared by all of them: `src/data/` (fetch, validate, scope, rollup),
`src/state/` (URL, filters, preferences), `src/viz/` (colour, symbols,
formatting), `src/ui/` (shell, header, controls, map).

A model module (`*-model.ts`) is pure and unit-tested; an entry point is not.
Put new behaviour in the model.

### The one-reservoir page

One static shell at `reservoir.html?name=...`, fetched at runtime like every
other surface (ADR-002) — decided against generated shells because an
ADR-056 withdrawal would have deleted permanent URLs. The link names a
reservoir the way every other surface does (`findReservoir`: station id,
then qualified label, then unique bare name; an ambiguous bare name resolves
to neither). A name the roster withdrew lands on the withdrawal notice --
name, last reading date, publisher, and no measurement, because the notice
carries none to publish. A name a reviewer held (ADR-113) lands on the hold
notice instead (ADR-115): the name, that the reservoir is not in the current
published data, the reason in a reader's words, the review date and a link to
the source -- again with nothing a rollup could add up. Readiness is
`window.__reservoirReady.status`, one of found, withdrawn, held, unknown and
none, and the browser suite visits every one.

A reservoir on the reviewed elevation roster leads with two tiles under the
stored volume (owner's display ruling U7, 2026-10-31): the level above a short
datum name ("3,531.69 feet above NGVD 1929", a project datum by its own name)
with its date when late or different from the storage date, beside percent full with its basis ("23.7% full (maximum level)", from
`capacityBasisShortName`, keyed like the full names in `state/detail.ts`). A
reservoir with no reviewed level keeps the one percent-full sentence. Such a
reservoir also shows its surface level
(ADR-135): the lakes page's level card, shared through
`src/measurement-model.ts` and `src/ui/measurement-card.ts`, with the datum
spelled out and changes in feet, never a percentage; then a water-year chart
from `elevation_history.json`, fetched only for such a reservoir -- the current
year strong, the year before lighter, four earlier years muted, reference
levels dashed and named at the right end, and a level far from the readings
named under the chart instead of drawn. Levels that share a roster label
(Mead's 1,075, 1,050 and 1,025 ft, "Levels Reclamation's 24-Month Study
reports against") are one key entry and one line in the list under the chart,
and each line is marked by its height alone ("1,075 feet"); the loader holds a
shared label to one authority and source; then the note on why the Geological
Survey (Powell) or other sources (Mead, on Reclamation's own project datum)
can show a different level. A project datum is named, never called NGVD 1929,
and a calculated datum difference says it is calculated. The card says where
its record starts (after first filling); the chart draws every year it shows,
and its labels sit on plates of the page colour so no line crosses text.
`window.__reservoirReady.elevation` is `drawn`, `card` (the history could not
be read) or `none`; the chart's host is `#reservoir-elevation-chart`.

"Copy these figures" (`src/ui/copy-figures.ts`, sentences from
`src/state/figures-text.ts`) follows the answer tiles on a found reservoir page,
the "What moved this week" card on the storage charts page (the same filtered
rows as the card), the precipitation card's headline figures and the Snowpack map card. On the snow page it gives the percent of normal with
both amounts and the normal's years, or the depth alone while the normal is
too small to divide by, and names the place as the summary line does. It is absent
from the share view and from the withdrawn, held, unknown and landing states,
and hides itself when the page has no figure it can stand behind. Its buttons
are always in view and its sentences sit in a closed `<details>`. The text is
only numbers, dates, periods and providers the page already shows, in the
page's own formats; the last line is the credit line from `reporters.html`,
with the provider first and `SITE_ADDRESS` once. A combined figure from more
than two providers gets a neutral credit line.

"Download picture" sits beside those buttons where the deploy draws a daily
1200 by 630 share picture of exactly what the page shows. On a reservoir page
it links `share/<slug>.png` once the share ledger names the station
(`window.__reservoirReady.sharePicture`). On the storage charts page it links
`share/west.png`, `share/state-<code>.png` or `share/region-<huc2>.png` only
while the view is that scope with Powell and Mead included and no county,
search, update-schedule or storage-class filter (`src/state/share-picture.ts`;
`window.__overviewReady.sharePicture`). Any other view offers no picture,
because the picture would show different figures from the page.

#### Storage history and upstream conditions (ADR-160–157)

`data/storage-history.ts` loads the index, current water year and only the
requested station's archive, with runtime validation and bounded fetches.
`storage-history-model.ts` aligns up to six water years by calendar date,
retains gaps and monthly point observations, and serializes the full record
as CSV. `ui/storage-history.ts` mounts the chart 600px before it reaches the
screen, using the same SVG renderer as the level chart with storage ticks.
The normal comparison and full-level basis are unchanged. The readiness field
`storageHistory` is waiting, loading, drawn or unavailable. Failed loading
clears busy state and keeps the monthly view.

`ui/reservoir-conditions.ts` shows the optional `water_flow` block, with units,
separate dates, source definitions and late-data text. Powell inflow explicitly
says it is computed by Reclamation. Mead has release and a catalog-backed
unavailable-inflow explanation. Historical flow is never reconstructed from
river gauges.

The same module lazily loads the mountain gauge catch and snow water for
`upstream_index.json` membership. `upstream-conditions-model.ts` uses the
existing storm totals and snow-depth mean, with reporting dates and site
counts. The sentence separating these readings from inflow, storage change
and a claim about where water went stays beside the values. The precipitation
link carries `state=all&upstream=<station>` and intersects any explicit place
on that page. The full historical comparison remains there.

For Powell and Mead, `reservoir-context-model.ts` aligns the last 30 calendar
days of catch, the four reviewed rivers toward Powell, available reservoir
inflow and release, and reviewed level. `viz/reservoir-context.ts` draws separate
value scales on identical calendar axes, with units, sources and daily text
values. Missing observations stay missing. `upstreamConditions` and `context`
are separate readiness facts; a failed optional file does not turn the rest
of the reservoir page into an error.

#### The share frame and the share pages

`reservoir.html?name=...&view=share` (ADR-141) is the same page in a picture
mode: one 1200 by 630 frame of the name, the surface level with its datum, the
reading date and the water-year chart, drawn twice its size (300 px high) so
its type reads on a link card. Under the chart are the page's own chart key
(`yearKeyEntries`: this water year, the year before, the earlier years, the
dashed lines) and a source line, "Readings: Bureau of Reclamation ·
buschbrian.github.io/western-water-dashboard" (owner's display ruling U9,
2026-10-31): a picture travels without its page. The frame has no navigation,
place chooser or map, always uses the light theme, and stores nothing.
Its words come from the page's own level card
(`reservoir-share-model.ts`).

A reservoir with no reviewed level, or an unreadable level history, gets the
storage frame instead (ADR-154), built by the pure
`reservoir-storage-share-model.ts` from the page's own builders: percent full
with its basis, stored water, the reading date and late-data note, the normal
comparison with its period and years (and the sentence for a normal that
covers part of its period), the storage water-year chart with its key (ADR-160),
and the source line. A missing storage history keeps the twelve-month chart. It asks for no level history. The name may take two lines and
the chart takes the height the words leave, so any published name fits. It
signals `elevation` as `none` or `card`, never `drawn`; the readiness field
`share` says which frame is on the page: `level`, `storage` or `none`. The
deploy captures both frame types, using `share` rather than assuming
that a storage chart is an elevation chart.

`src/build/share-pages.ts` generates static preview pages and a capture list
from the append-only `data/share-ledger.json` at build time (ADR-154). The
ledger is keyed by station, keeps its first name and address forever, and
retains the existing `share/lake-powell.html` and `share/lake-mead.html`
addresses. Current pages redirect to the station identifier on the reservoir
page, so a rename changes the label but not the link. A station absent from
the current data retains a static notice page, with no redirect or water
figure. Static descriptions deliberately carry no measurement.

The generator also makes storage cards for the eleven western states, five
regions and the West. They use the storage charts page's waterbody-state
membership and existing combined-storage model, include Powell and Mead
where they belong, and state reading dates, late counts, the normal period
and comparison coverage, denominator differences and the source. These small
frame pages are build output, not a second runtime data payload.

Every page gets a copy of `public/share/fallback.png` before capture. That
picture carries no reservoir name or measurement. `scripts/share-fallback.html`
is its visual source. `npm run share:images` reads `dist/share/targets.json`,
captures up to four frames at once against installed Chrome and replaces a
fallback only with a valid 1200 by 630 PNG. A five-minute pool budget closes
the browser and stops new work. Failed captures keep the fallback; only a
missing or malformed final image fails the command. `capture-report.json`
records captures, notices, failures, time and missing files. No picture is
committed each morning.

The reservoir page prepares its preview address from `share/ledger.json`
while showing its figures, without delaying display. Its Copy link and native
Share controls use that address when ready and the current page otherwise.
The native Share call remains synchronous with the click to retain browser
activation. Other pages keep their view links.

The storage map (and `modern.html` alias), storage charts, snow, precipitation,
drought and river pages carry static Open Graph and Twitter picture tags.
The two storage pages use the daily West picture. `build/page-previews.ts`
builds four other snapshots from the pages' existing models: snow keeps the
reporting and normal-snow floors, precipitation keeps the fixed site set,
drought shows the worst-class counts and map date, and rivers show the newest
reading date with gauge counts by group and flow class (ADR-174). `build/share-frame.ts`
draws the common frame. Missing domain files produce a notice rather than
figures, and every picture uses the existing fallback and capture budget.
These static previews describe the whole published coverage. Query filters
change the page a reader opens, not the crawler's picture; the image names
its wider coverage. Story embeds carry the actual selected place instead.

### The terminal-lakes page

One reading page, `lakes.html`, for every published natural terminal lake
(ADR-119). It fetches `lakes.json` through `loadLakes`, whose validator
refuses a lake record carrying a reservoir-only field, a level carrying a
percentage change, a target spelled as a capacity and a notice carrying a
measurement -- the browser holds ADR-112's rules as the pipeline does, and
ADR-159's: a lake measured by arm has no level of its own, and no field may
divide by a target. Each lake, or each arm as a named sub-record, shows a
surface level card above a datum named in full and, where one is reviewed, a
volume card on a named table, or a plain statement that no such table exists,
with dated record readings, dated changes and a
history rank that reads as a position only ("3rd-lowest of 12"), then the
twelve months of volume through the shared trend chart in one neutral colour.
Readiness is `window.__lakesReady`: `lakes` is what the payload published,
`rendered` what the page drew, `withdrawn` the notices, `failed` a fetch that
did not answer. The page is linked from the methods glossary and the data page, and from
the page menu and wide navigation bar through a Lakes link (ADR-166).

### The river-flow page

One reading page, `rivers.html`, for every published gauge (ADR-136). It
fetches `rivers.json` through `loadRivers`, whose validator refuses a rank,
an inflow or a total on a gauge or the envelope, a band or class on a shaped
gauge, a natural gauge's class that does not follow from its flow and band, a
window that is not 30 consecutive days ending on the current value,
and a notice carrying a measurement.

The page shows one gauge at a time (ADR-178). Under the place menus come a
map, the chosen gauge's card, and tables that list every gauge in the place. On
a wide screen the card holds its place beside the map and the tables; on a phone
it follows the map. A mark, a row or a `#gauge-<station>` link chooses the
gauge, and `openingGauge` picks the first one. `src/ui/rivers-map.ts` loads when
its box is near the screen. `src/viz/river-classes.ts` is the one table for the
marks and the key: a diamond is compared with normal, a circle is flow alone,
and a late reading is hollow and has no class colour.

`tableGroups` makes the tables: "Compared with normal" (natural gauges, newest
readings first), "Flow only: dams upstream", and a closed "Flow only: late
readings". Every row has its own day, flow at three significant figures with the
unit in the column heading, and either the class in words or the 7-day change. A
late class names its day. The search box filters the tables, not the map. The
tables fit 360 px without scrolling; the scroller is a guard only.

The card is one article: the gauge's plain
name, where it is and that the river flows on toward the reviewed water
downstream, the shaped sentence ("Dams upstream store and release water, so
this flow is not compared with normal.") or, for a natural gauge, "Little or
no water is stored upstream, so this flow is compared with normal for the
date." (ADR-144), lateness, the newest mean flow in cubic feet per second with
its date and review status, a natural gauge's class in words for the date with
the normal range (p25 to p75) and its years, the median and the much-below and
much-above lines, or why there is no comparison; the 7-day change and the
window's extremes, the 30-day chart (`renderFlowChart`, hand-built SVG from
zero, one colour from `--flow-bar`, a missing day as a gap) with every value
in a collapsed table, the survey's station name and its monitoring-location
page. One CSV button downloads every gauge's days. Readiness is
`window.__riversReady`: `gauges` published, `rendered` rows in the chosen
place, `charts` drawn, `withdrawn` notices, `compared` natural gauges with a
class, `late` gauges, the `selected` station, the `map` state and its `mapped`
marks, and `failed`, a fetch that did not answer.

### The story views

One entry page, `story.html`, for a story to embed in an iframe (ADR-128).
`?view=precip` or `?view=strip` with the snow page's place parameters
(`state`, `area`, `level`) draws the precipitation card, or only its "Where
this year stands" strip; `?view=upstream&reservoir=` draws a reservoir's
stored water and the stored-water groups above it. It computes nothing:
the precipitation views take their stations from `snowPlace`, which the snow
page uses too, and the upstream view draws with `upstreamSection`, which the
reservoir page uses too. A link the views cannot draw shows one sentence.
A precipitation view's full page is `precipitation.html` (ADR-130).

The page is the frame. `html`, `body` and the app are the frame's height and
never scroll, and nothing inside scrolls either. `fitContent`
(`ui/story-fit.ts`) leaves blocks out, in each view's stated order, until
the rest fits the frame's own height, then gives the room left to the
precipitation chart. It runs again whenever the frame or the drawn blocks
change size. A block it leaves out is taken out of the flow and hidden but
keeps its width, so a chart brought back is measured at the width it was
drawn at. Every rule in `story.css` sits under `.story-page`, because the
build does not keep the shared sheets in import order.

The theme is `?theme=light|dark`, or the reader's system setting, and never
storage: `stampTheme` (`ui/theme-stamp.ts`) is the one function that sets
`data-theme` and the Calcite mode classes, here and on every other page.
Every link opens in a new tab. Readiness is `window.__storyReady`.

The precipitation page offers **Embed this view** below its card, with a
choice of the full precipitation view or its history strip. A reservoir's
upstream section offers its own upstream view once the trace is loaded.
`state/embed.ts` writes frame code for the existing story URL contract,
including an explicit state and the resolved area and level, or the station
identifier for a reservoir. `ui/embed-view.ts` shows read-only, labelled code
and a copy control, with a selectable fallback when copying is unavailable.
The frame follows the reader's system theme and reads no stored place.

### Point location and downloads

Reservoir and snow details use `data/hydrologic-path.ts` for one containment
path: HUC-2 Region, HUC-4 Subregion and HUC-6 Basin. The parent codes come
from the six-digit assignment and their names come from the payload rosters;
there is no second client geography table. `ui/location-facts.ts` renders the
full block on reading pages, while the Storage details panel uses its compact
rows.

Coordinates are the payload's WGS84 point, formatted by
`viz/coordinates.ts`. A reservoir labels `lat` and `lon` **Published point**;
it never substitutes the optional dam or outlet `huc_assignment_point`, which
answers a different question. A snow station labels its point **Station
point**. Both show decimal degrees and DMS and copy plain `latitude,
longitude` decimal values (ADR-096).

The Storage and Snowpack table GeoJSON downloads are built from the same row
arrays their renderers receive, just like CSV. Each file is a WGS84 point
`FeatureCollection`, longitude first, with raw numeric properties and the
provider identifier as feature identity. No hosted watershed polygon enters
the file.

## SDK boundaries

**No `@arcgis/core/widgets/*`.** Every widget is deprecated in 5.0 and removed
in 6.0. Import one web component per custom element, never a package root.
*Enforced:* `src/architecture.test.ts`, which also fails the build on a second
physical Calcite installation.

**The storage map's entry does not import the map SDK** (ADR-120).
`src/main.ts` reaches `./ui/map` and `./arcgis/basemaps` only through
`startMap()`'s dynamic import, so the first-visit question can open before
any `@arcgis/core` is fetched; the static entry path is Calcite and the
page's own modules. A static import of either module, or of anything that
imports `@arcgis/core`, from the entry's graph undoes that. The
`budget:sdk` static-path figure is where it would show.

**The basemap gallery is built on the first open of its control.** It
fetches the portal's basemap group and a thumbnail per background when it
connects, not when it is shown, so `ui/basemap-gallery.ts` adds it to the
empty `arcgis-expand` on the first expand rather than writing it into the
map's markup.

**A new Calcite icon is a 404, not a missing glyph.** Icons are committed under
`public/assets/icon/` and pinned by `architecture.test.ts`; turning a component
feature on can pull in an icon that is not there. The browser suite catches it
as a console error.

**Public pages never ask for credentials** (ADR-004). No API key. The Basemap
Styles service hillshades need one and are therefore unavailable;
`World_Hillshade` is public and inside the measured content policy.

**Label fonts are a family and a weight, never a family with a weight in its
name.** The SDK builds the glyph-atlas slug from both, so
`"Atkinson Hyperlegible Next Bold"` asks for
`atkinson-hyperlegible-next-bold-regular`, which does not exist: the atlas
404s, the labels fall back to the default sans, and the page looks fine. Ask
for the family and set `weight` instead. The smoke suite watches the
font host because nothing else can see it.

## Layers and what may sit over what

**A basemap has two layer stacks** (ADR-042). `basemap.referenceLayers` draw
*above* every operational layer, so a boundary in them lands on the data
whatever order the operational layers are in — that is what drew a grey state
line through Flaming Gorge. `sinkBasemapReferenceLayers` moves them below on
every basemap assignment, theme swap and gallery pick;
`basemapReferenceSunk` reports it. A caller inserting at a fixed index must
count from a layer it owns, not from zero.

**What may sit over the subject depends on whether the subject is continuous
or discrete** (ADR-061, superseding ADR-054 and narrowing ADR-042's claimed
scope). Drought classes tile the region with no gaps: a line over them
partitions the surface and cannot hide it, so state and county outlines draw
*above* the drought classes. A reservoir is a point, and a boundary across a
point occludes it, so the storage and snow maps keep their reference layers
sunk. The test is whether the mark can be hidden, not whether it is vector.

**The drought map draws no terrain.** The flattest available background is the
right one for a choropleth. If a hillshade is ever used again, the blend
operator is not a free choice: `soft-light` and `overlay` pivot around
mid-grey, so against the `canvas/light-gray` theme canvas their effect is a
swing of about 1% at 0.3 opacity — no effect at all. `normal` is the operator
and `HILLSHADE_BLEND_MODE` in `src/arcgis/hillshade.ts` carries the arithmetic.

**Never fetch geometry into the browser to colour something** (ADR-047,
ADR-048). A map that needs each area coloured by one of this project's own
numbers wants a unique-value renderer keyed on the code, which is what the
snow map does. Where the outlines come from, and what the roster costs on the
wire, is in [`scopes.md`](scopes.md#the-payload-carries-the-roster-the-service-carries-the-shapes).

## Colour and visible text

**Colour comes from one table** (ADR-008). `ReservoirViz.CLASSES` in the
frozen `shared/reservoir-viz.js` is the only place storage breaks, colours and
labels are written down; renderers, legends, charts and filters are generated
from it. *Enforced:* a unit test compares the ported copy value for value
through `src/data/legacy-harness.ts`.

**The frozen oracle stays source-only.** Do not copy `shared/reservoir-viz.js`
into `dist/` or load it in a browser page. It predates Lake Mead, so oracle
parity is only meaningful with both dominant-reservoir controls open.

**It does not own everything it exports** (ADR-044). `MAP_BOUNDS` and
`MAP_CENTER` stay pinned to it because where a reader may go is a contract
with the links the retired routes translate. The zoom envelope is the view's
own. Before pinning anything else to that module, ask whether it is a contract
with something still running, or parity with a page that no longer exists.

**Visible text is Simplified Technical English** (ADR-006). The banned
vocabulary and its replacements are in
[`.claude/rules/visible-language.md`](../../.claude/rules/visible-language.md).
*Enforced:* `src/content-language.test.ts` and the smoke suite, which reads
`aria-label`s and live-region messages too.

**A fact about a reservoir is phrased once.** The chart hover tooltips build
their rows from `src/state/detail.ts`'s exported helpers -- full level and its
basis, history rank, change intervals -- so a rank or a capacity reads the same
under a chart as it does in the details panel, and both modules sit in the
language scan's file list. A new hover row reaches for an existing helper
before writing its own sentence.

**A percentage divides by what full meant on its own date** (ADR-111).
`sizeBasis` in `src/data/rollup.ts` answers for a current reading, because the
payload's `capacity_af` is already the version in force on `as_of`. Anything
drawing an earlier month asks `sizeBasisOn` in `src/data/capacity.ts` instead,
with that month's end date — `monthPercent` and `monthlyRollup` both do, so a
month's storage and the full level it is divided by describe the same month.
Vail Lake is the first reservoir published with a `capacity_history`: one
dated version, the level a dam-safety order has held it to since 2015-06-02,
with the inventory's figure kept as what it can hold. For every other
reservoir the two answers are the same figure until one is restricted or
enlarged. The frozen
oracle in `shared/reservoir-viz.js` divides by today's, so it is a parity
check while that holds and deliberately not one afterwards. Where a limit is
in force, `operating_restriction` is the basis, and the words for it — "the
current operating limit, which is lower than the level the reservoir can
hold" — say the operating condition rather than leaving a reservoir at its
allowed limit looking short of full.

## Failure, readiness and accessibility

**Anything that can wait forever needs a deadline.** A promise that never
settles is a loading state that never ends, and a spinner that cannot resolve
is an error the reader is not being told about. Runtime fetches go through
`src/data/fetch.ts`; the basemap chain has its own deadline in
`src/arcgis/fallback.ts`; the chart render races an SDK event that has been
observed never to arrive against a timer, and then decides from the chart's
drawing surface, not from the event, whether it drew. A chart that did not is
replaced by the failure message and counted in `__overviewReady.chartsFailed`.
`aria-busy` reports one fact, so every way of no longer being busy has to
clear it, the unhappy ones included.

**A readiness signal field reports one fact.** Current surfaces publish
`window.__dashboardReady`. Two fields that read the same expression make two
assertions about one fact, which is how a whole map layer was deleted without
a test noticing. Add fields, and never remove one while the behaviour it
reports still exists. A readiness field is a verification seam, not public
API: when a control is retired the field that reported it is retired with it,
rather than left behind reporting a constant (ADR-090). ADR-087 first kept
`geography` permanently reporting `connected`; ADR-090 superseded that clause
and removed the field.

**Accessibility is a release gate** (ADR-036). The smoke suite runs axe-core
over every page at every tested width and watches the font host. Calcite and
the ArcGIS components put their real controls inside shadow roots, so a
DOM-only check never sees them. One violation is accepted, in a vendor
component, and `AXE_EXCEPTIONS` in `tests/smoke-modern.mjs` says why.

## Layout constraints that are already solved

Each was found by a failing test or a screenshot. Do not regress them.

- The pages are tested at **1280, 390 and 360** pixels wide. No page may
  scroll sideways at any of them.
- **A heavy chart or map loads when it nears the screen, not with the
  page.** The storage charts draw within one screen of view (ADR-132) and
  the precipitation map imports the SDK only after the totals are drawn
  (ADR-131). The suite cannot see an unresponsive page, only readiness, so
  the measure is a trace: main-thread busy seconds at 390 px.
- **One typeface and one spacing scale.** `--app-font` (ADR-133) is the
  only font family a stylesheet names; Calcite takes it through
  `--calcite-font-family`. Gaps between blocks take a step from
  `--space-1` to `--space-5` in `app.css` rather than a fresh rem value.
  Older rules still carry literal values; move them to the scale when they
  are next touched.
- **No text is drawn over other text**, at any of those widths. A shared
  class on a block of a different shape is the usual cause: `.overview-kpi`
  gives a card in a summary strip three subgrid rows, and a drought area
  row, which reuses the card's surface with four blocks, laid its fourth
  over its third until the rule was limited to `.overview-kpis >
  .overview-kpi`. The storage chart cards had the same fault at four rows
  and up to seven blocks; each now holds a heading, a chart and one
  `.card-foot`. *Enforced:* `checkTextOverlap` in the browser suite, on
  every page it scores for accessibility.
- **`innerText` returns what CSS transformed, not what the code wrote.** A
  `text-transform: uppercase` makes the page say `STORED NOW` to a screen
  reader and to the smoke suite alike. There is no `text-transform` anywhere
  in `src/styles/` or the pages, and adding one needs a reason better than
  emphasis. *Enforced:* `src/content-language.test.ts`.
- **A grid track sized `auto` grows to its longest content.** The details
  panel resolved a label track to 261 of 320 pixels the moment one label had
  to name a period. Labels stack above values now.
- **A header action that reports state must read it from the surface.** The
  storage summary's `active` was a literal in the template, so it was lit from
  first paint whether the panel was open or shut.
- The title card keeps a **56px right gutter below 640px** — the zoom
  control's lane. A measured offset is late by definition: the measurement
  happens after the data loads. A gutter cannot be late.
- The card's height is **measured against the legend**, not capped at a
  constant, and needs `border-box` plus a `ResizeObserver`.
- **Hand-built SVG charts use the host's measured width as their viewBox
  width.** A fixed 640-unit viewBox scaled to a wide card enlarges type,
  padding and row height with the marks. `src/viz/responsive.ts` redraws
  within a fixed deadline so one SVG unit stays one CSS pixel and clears the
  host's busy state on every exit.
- Grid and flex children carrying unbreakable controls need `min-width: 0`, or
  one `<select>` widens the whole page by a platform-dependent amount.
- **`calcite-navigation` clips, it does not scroll.** An overflowing header
  never widens the page, so a `scrollWidth` check cannot see it — it amputates
  the controls on the end of the bar. The smoke test measures each control's
  box against the viewport. The bar lists every page in words, the current one
  included and marked with `aria-current`. Below 72rem the page menu takes
  over, so no width shows icons without words (ADR-180).
- **The place chooser is site navigation.** Every shared header exposes
  **Choose another place** directly at wide widths and inside the existing
  page menu on phones. The storage analysis panel has no duplicate control.
- **Find a place is site navigation too.** Its action is on every shared
  header at every width, so each phone lane counts it (12rem on the map,
  8rem elsewhere). The panel it opens is fixed under the bar, outside the
  navigation's clipping, and fetches `data/assistant/places.json` on the
  field's first focus. Matching and links are `ui/place-search-model.ts`:
  a reservoir opens its page by the `reservoirLabel` link, a snow site opens
  `snow.html?state=all&site=`, and an area opens the current page's own topic
  (the storage map from pages without areas) with `state=all`, `area` and
  `level` unless it is a basin. `terms.html` has no shared header and no
  script, so it has no search. Towns use the separate Census place-point
  reference, fetched on first focus. Each result names its point's containing
  area. The finest published area with a current reservoir opens through the
  same area link. Missing town data leaves the original search available and
  names the failure. No town preference or query parameter is stored (ADR-164).
- **A `calcite-sheet` takes its height from `--calcite-sheet-height`.**
  `--calcite-sheet-max-height` only caps it.
- **`ResizeObserver` needs a render loop.** Its callbacks arrive with the
  rendering steps, so in a hidden pane or headless CI they never arrive while
  `getBoundingClientRect` reports the new size perfectly well. Persist a
  measured size when the gesture ends — `pointerup`, `keyup`.
- Controls belong **above** the reservoir list. The list scrolls inside its own
  box, so anything after it is behind a nested scroller.
- **A `calcite-label` never sees a `font-size` or a `color` set on its host.**
  It paints the slotted text inside its own shadow root, at
  `--calcite-font-size-relative-base` in `--calcite-color-text-1`. Those two
  tokens are the only way in; `font-weight` and `letter-spacing` are not set
  there and do inherit. Set the label token beside
  `--calcite-select-font-size`, or shrinking a label shrinks the control it
  names. Every filter surface sets both once, in `app.css`.
- **`--calcite-label-margin-bottom` defaults to .75rem** and is 12px of dead
  space under every Calcite label. In a row aligned to `end` it lifts that one
  control above its neighbours; in a stacked panel it doubles the pitch. Filter
  surfaces clear it and set their own spacing.

## The type ladder

One ladder, set as tokens in `:root` and used by every page. Each level is
strictly smaller than the one above it, so a reader can tell a section from a
group from a control label by size alone.

| Token | Size | Names |
|---|---|---|
| `--app-section-heading` | 1.05rem | A section: a card, a filter bar, a panel section |
| `--app-group-heading` | .85rem | A group inside a filter: Map options, Site options, Very large reservoirs |
| `--app-control-label` | .72rem | One control's label, native or Calcite |
| `--app-control-text` | .9rem | What a control says. Not a heading, and outside the ladder |

The eyebrow above a filter bar's heading is a kicker, not a level: it stays at
`.eyebrow`'s own small muted treatment.

Native and Calcite controls in one row have to agree on more than size. A
filter bar's native inputs are `2.75rem` tall, which is what
`calcite-select scale="l"` measures, and its native labels stand `.5rem` above
their control at line-height 1.375, which is what a `calcite-label` does. Get
either wrong and the mixed row on the snowpack page steps.

## Filters

**The Storage map orders its place controls sequentially** (ADR-095): State,
County after a state is chosen, Area size, then exactly one hydrologic tier.
The last label follows the chosen size: Region, Subregion or Basin. State uses
the waterbody-state scope and changes the roster and totals. County and the
hydrologic tier are analysis filters: they dim the other reservoirs, narrow
the list, table and ranking chart, and leave the total unchanged.

A State change clears County and area. An Area size change keeps State and
County, clears the area and navigates to the new tier. A County change clears
an area with no matching reservoir. Place choices come from the full
published roster with both dominant reservoirs available, so the Lake Powell
and Lake Mead switches never remove a county or area from its control. A
coarser saved area may continue to prefix-filter a finer page; the exact-tier
control shows every area until the reader chooses a row at that tier.

**The storage map's summary compares with normal and subtotals the filtered
rows** (ADR-153). Under the Storage and Reservoirs tiles, a "Compared with
normal" tile gives the headline rollup's percent of the usual storage for
this date; its note comes from `describeUsualStorage` in
`src/state/storage-summary.ts`, which the storage charts' tile also uses, and
names the period the figure used (`normalBaseline`). Compare against rewrites
the summary, the list, the table and the details panel. On a past month the
tile has no figure and says why. The headline stays the wider total; when the
filters leave fewer rows than the scope holds, a labelled subtotal
(`filteredSubtotal`, `describeSubtotal`) is made from exactly the rows the
table lists. Below 48rem one button over the map, `#map-summary`, carries the
place, count and both percentages and opens the summary sheet; it sits top
centre between the 56px control lanes and steps aside for a tap card docked
to the top or a map notice. Each list row and the table carry the chosen
period's percent of normal (`percentOfNormalFor`), empty where a reservoir has
none for that period.

The storage map summary names the place and count, gives the reading dates,
and reports the share of the combined full level with on-time readings. That
text is in a closed disclosure under the figures. Its label
(`storageScopeLabel`) keeps the on-time share in view,
and the comparison years' note is in another, "About these years" (ADR-180).
The scope sentence and Storage tile name Lake Powell and Lake Mead where
applicable (ADR-153). The Storage tile names seasonal storage when the
place also holds steady pools or flood-control basins. Their volumes appear
below the tiles (ADR-156). The seven-day volume change uses `weeklyStorage`
over the same waters as the headline: the same place and lake choices, and
seasonal reservoirs only (ADR-179). It leaves out late readings, whose seven
days ended in an earlier week. The line counts the reservoirs that report every
day and disappears when the map shows a past month.

**In winter the summary opens on mountain snow** (ADR-182). From December
through April, `.snow-now` stands above the storage tiles with the state's snow
as a percent of normal, its change over seven days, its history rank and a link
to the snow page. `#map-summary` gains a line with the percent. The figures come
from `data/snow-summary.json`, which `src/build/snow-summary.ts` writes into
`dist/` with the snow page's own functions; the development server answers the
same address. `src/state/snow-summary.ts` holds the months and the words. The
file is fetched beside the reservoir data and never waited for. A past month, a
state with no figure and a failed fetch all hide the section, and
`__dashboardReady.snowSummaryState` tells the last apart.

**The storage charts' weekly card follows every filter** (ADR-149). Its
storage figures are made from the rows the table shows: both dominant switches
and the drainage area, narrowed by the state, county, search, reporting and
storage-class filters. Its scope line counts those rows ("Storage covers 40 of
404 reservoirs") and names Lake Powell and Lake Mead either way: "excluded"
by a switch, "not in this view" when a filter left one out. The snow and
drought sections describe the whole region.

**Snowpack orders its place controls sequentially** (ADR-094): State, Area
size, then exactly one hydrologic tier. The last label follows the chosen
size: Region, Subregion or Basin. Only areas with a publishable snow figure at
that size are offered. County stays in Site name or county search because the
site payload carries county names but no verified five-digit codes.

`?upstream=<reservoir source_station_id>` adds the committed ADR-077 station
set as a Snowpack-local selection (ADR-097). It intersects an explicit State
or Area and every rollup is rebuilt from the current matching station series
with ADR-081's ratio-of-sums rule. A valid `?site=` link is more specific and
prevents a conflicting upstream set from being applied. A missing or screened
trace keeps the resolved place instead of manufacturing an empty answer.
The runtime validator accepts a nonempty screen with no station lists;
unscreened traces require both string arrays (ADR-109). Types and consumers
keep these cases distinct. The
active summary names the reservoir, current matching count and any indexed
stations absent from the current snow payload.

**Snowpack shows one season at a time** (ADR-121). `?season=2025-26` shows a
finished season from `data/snow/` in place of the current payload; absent is
the current season. The control sits in its own row above the summary cards,
outside the filter bar, and a change navigates with the day dropped. The
season chart draws the season before the shown one, moved onto the shown
season's dates (`shiftSeason`), as a thinner grey line across the whole water
year, with a key and a fourth month-table column. That file is fetched only
when the chart comes near the screen. Early in a season, when `seasonPeak` is
null, a line under the map links to the last finished season at its peak.
The map draws areas and sites below the denominator floor as their own
hatched state, apart from no value.

**Snow water against earlier seasons** (ADR-165) is a card under the season
chart. It takes the sites the page shows, after every narrowing (state,
level, area, upstream set), and the season shown; it has no URL parameter.
It reuses the precipitation chart, its five history regions and its range
buttons ("Season so far", "Whole season"), passing snow words through
`CurveWords`; the precipitation page keeps `PRECIPITATION_WORDS`. Four
figures (the season's inches, the median for the date, the history rank, and
"Of normal at these sites" behind ADR-121's floors), a key, a sentence
naming the set and its left-out sites, a collapsed list of the set's site
names, a first-of-month table and a reading note. `snow_history.json` is
fetched when the card comes within 800 pixels of the screen, with
`SNOW_TIMEOUT_MS`; until then `__snowReady.snowHistory.state` is
`"waiting"`. Its `filledDays` counts the days drawn with a silent site read
between its own values (ADR-181), and `gapDays` the days not drawn. A failed fetch writes its message in the chart's place, hides
the figures and clears `aria-busy`.

Snowpack puts State, Area size, the hydrologic area and Snow season in one
wide row above the figures and map. On a phone, Snow season stays visible
when the place controls fold. The **Site options** pane and its status line
sit directly above the measurement-site table. The pane has its own phone
disclosure. Show every site stays in the pane header above Site name or
county, Elevation and Reporting. These controls affect only that table.
The table and the site reading show a percent of normal only once normal
snow reaches one inch. An unfinished season labels its highest reading
"Most snow so far this season" (ADR-121). The five Snowpack summary
cards reserve matching rows for their headings, values and short notes.
The note row reserves four lines so the early-season explanation does not
make one wrapped flex row taller than the next.

**Drought orders its place controls sequentially** (ADR-091): State, County
after a state is chosen, Area size, then exactly one hydrologic tier. The last
label follows the chosen size: Region, Subregion, Basin or Subbasin. A county
selects whole drainage areas that intersect its Census boundary; it never
creates a county drought total. The county list fills independently so an
unchosen hosted filter cannot hold the weekly figures. A county deep link
resolves before first paint because its intersection changes every row.

The drought filter card separates place from presentation. State, County, Area
size and the hydrologic area share a compact row at wide widths. The
**Map options** pane stays in the filter card as a compact second row. It puts
its two outlined optional-layer actions in the upper-right of its heading,
then puts Show areas with, Order by and Map shows in one aligned grid. On a
phone the two layer actions share a row above the stacked selects. Condition
and order keep their URL state and continue to update the figures below. Map
mode and layer visibility remain local display state.

The four drought summary cards reserve matching rows for their headings and
values. A long worst-condition value wraps inside its own card. The extreme or
exceptional card uses the same short heading-and-note rhythm as the other
three; the count and coverage method do not change.

Precipitation puts the recent totals above the map controls and map. At 72rem
and wider, the **Most precipitation** list sits beside the map. At narrower
widths it follows the map. The Precipitation switch shows the gauges' rain
and snow totals. Its internal mode key is still `rain`.

**The two ten-year cards fetch their archive only when they come near the
screen** (ADR-123). `src/ui/drought-decade.ts` observes both cards with a
600px margin and fetches `usdm-huc{level}-history.json` once, with a 30-second
deadline; loaded, failed and "no archive at this level" (HUC-8) each clear
`aria-busy` and say so in words, and `decadeState` reports which. The
one-area chart is responsive SVG drawn at the host's width; the calendar is
HTML rows around SVG strips that stretch to their width, with the name above
the strip below 640px. The chart's area select and the calendar's buttons are
local display state, never written to the address bar.

**The Storage charts keep the mixed hierarchy in their menus** (ADR-076,
ADR-084). Place choices render as indented `calcite-option-group` rows: basins
under their subregion, subregions under their region, counties under their
state. Chosen over flyout submenus by measurement at 360px; the county row no
longer carries a `, ST` suffix because its group heading carries the state
instead (the key is still the FIPS code, per ADR-058 as amended). The builders
sort so same-group rows are contiguous — consecutive equal group labels form
one heading, so an unsorted list would draw a heading twice. ADR-095 changes
the Storage map, not this chart filter bar.

**A subregion code is published nowhere**: codes are fixed-width, so it is
`huc6.slice(0, 4)`. Only the *names* are published, in `reservoirs.json`'s
`watersheds.subregions` — the payload every surface fetches, not
`reference.json` which only the maps do.

## Retired routes

**Retired routes preserve bookmarks, not runtimes** (ADR-031). `legacy/`,
`maplibre/` and `explore.html` stay small accessible redirects. Do not restore
their SDKs, chart libraries or copies of application logic.

## Environment quirks

- The ArcGIS map canvas renders **blank in headless Chromium**, CI included.
  Uploaded screenshots prove much less than they look like they do.
- `requestAnimationFrame` never fires in a hidden browser pane, and
  `view.hitTest()` never settles there — it is resolved by the same render
  loop. Hover cannot be exercised in that environment.

### Reader context after a place change (ADR-151)

Snow's `snowScopeSummary` is rebuilt on every figure update from the current
area and the selected state. Clearing the area removes its old opening label;
a coarser opening place is retained while it still bounds the loaded payload.
Clearing a coarser opening area navigates to load the wider station set.
Storage charts also rebuild their place sentence from the current state and
drainage selection. Weekly snow and drought headings explicitly say whole region beside filtered
storage. The Data page documents daily precipitation and its encoded history
at their existing `data/` paths, with schema coverage tests. The static
`reporters.html` guide is linked from Methods, Data and reading-page footers.

## Saved weekly figures (ADR-163)

`weekly.html` and `share/weekly-<Monday>.html` are static pages generated by
`src/build/weekly-pages.ts` from `data/weekly-digest.json`. Each page displays
the captured scope, reporting dates and coverage, the same sections as the
storage charts' weekly model, and a selectable caption and picture download.
Old pages are never recomputed from today's payloads. Atom and JSON Feed 1.1
are available at `feed.xml` and `feed.json`, with 52 newest entries and
permanent page URLs as item identities. Older pages remain in the archive.
A corrected week shows its note on the page and in the caption, and its
`corrected` time is the feeds' updated time (ADR-176).
The seven main data-page addresses advertise the feeds with alternate links.

The weekly picture uses `build/share-frame.ts`, with frame kind `weekly`.
Its target is first in the existing capture pool, newest week first, and keeps
the figure-free fallback if capture fails. All captions and preview strings
are escaped; the page has no inline script or social-posting control.
