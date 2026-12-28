# What this site costs over the wire

**Status:** maintained measurement record, with a build-budget comparison
added 2026-10-23. The last full transfer audit below is dated 2026-08-21.
Re-run
`tools/audit-transfer.mjs` after changing a payload, hosted layer, SDK
surface, or content-policy host.

Two rules before any figure below is read:

- **Gzip is what a reader actually pays.** GitHub Pages compresses the JSON,
  so a raw byte count overstates the cost several times over. The local test
  server used for the per-page measurements does *not* compress, so figures
  taken from it are raw and marked as such.
- **Re-measure rather than reason.** Every number here came from a real
  request and each one moves with things that are easy to change by accident.

## Wave-three histories (2026-11-11)

Measured from the generated files, compressing each JSON separately with gzip.
This is payload size, not a complete network or rendering-speed audit.
Measured before the California admissions were rebased: the backfill then
covered 401 of 409 published reservoirs. The rebase note below gives the
current figures (412 of 420). The eight Geological Survey
series still require the key-backed Actions artifact.

| Payload | Raw bytes | Gzip bytes |
|---|---:|---:|
| Entire storage-history directory, 403 files | 50,531,991 | 9,733,013 |
| Storage station index | — | 19,945 |
| Shared current water year | — | 44,770 |
| Largest individual finished-year station archive | — | 116,805 |
| Reservoir inflow and release history | 3,382 | 1,642 |

A reservoir chart requests the index, the shared current year and one station
archive, when its card comes near the screen. The largest measured combination
is 181,520 bytes gzip. The build publishes the storage directory once under
`data/`, rather than copying it into root and API aliases too. Finished-year
archives change only at rollover or when reported observations change; the
current-year file carries the ordinary daily changes. The initial repository
addition is about 50.5 MB raw. This does not measure Git's eventual packed
object size. The history contract and bounds are ADR-160.

## Dependency upgrade budget (2026-10-23)

`npm run budget:sdk` compared commit `995a69b` with the dependency upgrade
to ArcGIS 5.1.27, Calcite 5.2.0 and Vite 8.3.5 on the same machine:

| Build measurement | Before | After |
|---|---:|---:|
| All emitted assets, raw | 23.67 MiB | 23.72 MiB |
| All emitted assets, gzip | 8.26 MiB | 8.27 MiB |
| Emitted files | 1,559 | 1,561 |
| Static initial JavaScript, gzip | 0.18 MiB | 0.18 MiB |

The initial JavaScript is unchanged at the tool's reported precision; all
existing budget limits pass without adjustment. These are build measurements,
not complete page-transfer totals or browser speed measurements. Lazy SDK
assets, data and remote map traffic still depend on the page and interaction.
No recent-conditions payload or raster is included in this comparison.

## The payloads

| file | raw | gzip |
|---|---:|---:|
| `snowpack.json` | 3,629 KB | **304 KB** |
| `reservoirs.json` | 2,055 KB | 220.8 KB |
| `snow_sites.json` | 143 KB | 22 KB |
| `lakes.json` | 7.1 KB | 1.4 KB |
| `elevation_history.json` | 434 KB | 117 KB |
| `rivers.json` | 42.7 KB | 3.7 KB |
| `precipitation.json` | 155 KB | 8.9 KB |
| `precipitation_history.json` | 1,639 KB | 488 KB |
| `snow_history.json` | 1,736 KB | 419 KB |
| `soil_moisture.json` | 161 KB | 26.8 KB |
| `river_history.json` (first copy) | 8.2 KB | 1.4 KB |
| `soil_moisture_history.json` (first copy) | 5.5 KB | 1.0 KB |
| `data/snow-summary.json` | 3.0 KB | 0.6 KB |
| `reference.json` | 193 KB | 38.4 KB |
| `data/drought/usdm-huc6.json` | 24.5 KB | 3.4 KB |
| `data/drought/usdm-huc4.json` | 10.6 KB | 2.1 KB |
| `data/drought/usdm-huc8.json` | 121 KB | 12.3 KB |
| `data/assistant/places.json` | 101 KB | 17.5 KB |

`data/assistant/places.json` was measured 2026-10-24 on its first generated
copy (gzip -6): 406 reservoirs, 695 drainage areas at four levels and 636
snow sites, names and states only. It is fetched only when a reader focuses
the header's Find a place search. The files that already held those names
would have cost about 325 KB on the wire for the same search:
`reservoirs.json` alone is 263 KB.

`data/drought/usdm-current.geojson`, the drought page's largest fetch, went
from 506 KB to 322 KB gzipped on 2026-10-24 by writing three decimal places
(about 110 m) instead of five, matching the service's 0.001-degree
simplification. Clipping it to the West was measured at 54 KB and rejected:
the maps limit where the view's centre may go, not what a zoomed-out view
shows, so at the widest zoom a clip edge would be on screen.

The two precipitation files were measured 2026-10-24 on their first generated
copies (ADR-125). The history is fetched only when the snow page's
precipitation card nears the screen.

`snow_history.json` was measured 2026-11-11 on its first generated copy
(ADR-165), at gzip -9 to compare with the precipitation history above
(433 KB at gzip -6): 366 stations with every water year 1991–2026. It is
fetched only when the snow page's earlier-seasons card comes within 800
pixels of the screen.

`data/snow-summary.json` was measured 2026-12-27 on its first build
(ADR-182): the West and eleven states. The storage map fetches it on every
load, in place of the two snow files its figures come from.

`soil_moisture.json` was measured 2026-10-27 on its first generated copy
(gzip -6; ADR-142): 369 stations, three depths over fifteen days. It is
fetched only when a reader turns the precipitation map to soil moisture.

`river_history.json` and `soil_moisture_history.json` grow by about 230 B and
440 B raw a day (ADR-146); projections are in that record. No page fetches them.

`lakes.json` was measured 2026-09-06 on its first generated file, one lake
(ADR-118); it is fetched only by the terminal-lakes page (ADR-119).

`elevation_history.json` was measured 2026-10-27 on its first generated copy
(gzip -6, 119,504 bytes; 444,872 raw): Lake Mead's daily level from
1935-02-02 (33,505 days) and Lake Powell's from 1963-12-28 (22,949 days),
each written once as a compact array (ADR-135). The full records were kept;
nothing was cut. It is fetched only by a reservoir page whose reservoir
carries a reviewed level, which is less than the 488 KB precipitation history
the snow page fetches. The two level summaries added about 2 KB gzipped to
`reservoirs.json` (276.9 KB before, 279.1 KB after, gzip -6, the same
morning's refresh included).

`rivers.json` was measured 2026-10-27 on its first generated file (gzip -6):
four gauges, 30 days each with approval status and qualifiers (ADR-136). It
is fetched only by the river-flow page, so it adds 2.2 KB to that page's
opening data against the pilot's 100 KB budget (ADR-124) and nothing to any
other page. With the three natural gauges and their bands (ADR-144) it was
42.7 KB raw and 3.7 KB gzipped on 2026-10-31, seven gauges. The percentiles
behind the bands, `river_normals.json` (17 KB gzipped), are never published.

### The drought archives at a decade

Measured 2026-10-19, after ADR-122 filled them to 518 weeks (gzip -6):

| file | raw | gzip | before (9-10 weeks) |
|---|---:|---:|---:|
| `data/drought/usdm-huc2-history.json` | 260 KB | **19.2 KB** | 1.2 KB |
| `data/drought/usdm-huc4-history.json` | 2,097 KB | **83.6 KB** | 2.8 KB |
| `data/drought/usdm-huc6-history.json` | 3,627 KB | **123.0 KB** | 4.1 KB |

The raw figures are large and the wire figures are not: a week repeats every
key and most values move slowly, so gzip takes about 97% of the basin file.
Writing the codes and dates once, as ADR-052 did for the snow calendar, was
not worth a second shape for a public file at 123 KB. The lever that matters
is when the file is fetched: the drought page asks for one level's archive
only when its ten-year cards come near the screen (ADR-123), so a reader who
does not scroll there pays nothing and the first load is unchanged. The
weekly coverage files grew by a few dozen bytes each, for the new
`method.geometry` field.

The two storage figures were re-measured 2026-08-21, after R3 admitted
Colorado; the section at the end of this file has the arithmetic. The
`reference.json` note immediately below is older than they are and is kept for
what it recorded at the time.

Re-measured 2026-08-23 after ADR-088 published 571 HUC-8 roster entries:
`reference.json` is 197,566 bytes raw and **39,314 bytes gzipped**. Each new
entry is code, name, states and a four-number box; polygon geometry remains in
the committed source and is requested from the hosted boundary service at
runtime. The enforced ceiling is 64,000 gzipped bytes.

Re-measured 2026-08-19, after ADR-067 dropped `geography.state`: `reference.json`
went from 36.9 KB raw / 8.8 KB gzipped to **30.1 KB / 6.5 KB**, confirming
what the retirement brief projected before the change was made. The removed
field was the whole committed `utah-boundary.geojson` -- 6.8 KB raw of the
file -- republished so the browser could paint a mask that no longer exists
now that the site draws 75 basins across 11 states rather than one. The
polygon itself is unaffected: it stays committed and reviewed for Python's
`in_utah` and `intersects_utah` classification, which is what still reads it.

Measured 2026-08-19, after S1 of
[`OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md`](OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md)
published a bounding box per drainage area and registered `west-huc2` for the
five region names: `reference.json` went from 7.4 KB gzipped to **8.8 KB**, a
1.6 KB gzip cost (6.6 KB raw) for 148 boxes -- 75 + 44 + 14 + 10 + 5, one per
unit across every published scope -- plus the five region names themselves.
Rounding each box outward to three decimal places (`huc.outer_bbox`) is what
kept that number this small: the source geometry is committed at five, and
two more decimals on 148 boxes was not worth the bytes for a box whose job is
"open a map here", not trace a ring. `west-huc2` costs five rows the same
shape as any other scope's, not a special case.

Re-measured 2026-08-18, after the coverage moved to the whole west (ADR-063).
The two files that carry a row per drainage area went from 14 rows to 75:
`reference.json` gained 1.2 KB on the wire and the weekly drought coverage
gained 2.0 KB. Both are roughly a fifth of what the area count did, because
what repeats between rows is keys and class names rather than values. The
scoping projected 4.8 KB for the coverage file and it came in at 2.9.

`reservoirs.json` did not move: the roster is still 69 reservoirs in 14 of the
75 areas, and the drainage codes it carries were already six digits.

Offering a second level (ADR-064) added the 44-subregion coverage file, the
HUC-4 roster and eleven subregion names in the snow payload: 2.0 KB, 0.9 KB
and 0.1 KB gzipped, and nothing else. That is the whole
cost in this project's own files, and it is the measurement the scoping made
before any of it was built -- the station payloads describe the same ground
whatever size the areas they group into are, so `snowpack.json` and
`reservoirs.json` are byte-identical at either level. A reader who never
changes the level pays none of it.

Measured 2026-08-18 before that, after Lake Mead joined the roster (ADR-062)
and the county and state fields joined every record (ADR-058, ADR-060):
`reservoirs.json` gained 1.2 KB on the wire for a reservoir and five new fields
per record. The new fields are short strings and short arrays, so they compress
well against the twelve months of numbers already in each record.

`snowpack.json` was 1,913 KB raw and 216.6 KB gzipped until ADR-052 wrote the
water-year calendar once instead of once per site: **54% off the wire**, with
all 68,540 rows verified identical after the rebuild.

## The snow network at western coverage

Measured 2026-08-19, after the inventory moved to `west-huc6`: 217 sites
became **637**, in 51 basins rather than 14, and `snowpack.json` went from
98.8 KB gzipped to **322 KB**. The scoping projected 287 KB and was 12% light.
The inventory itself, which every snow page also fetches, went from 51 KB raw
to 143 KB and costs 22 KB on the wire.

**There is no cheap encoding left to take.** Two obvious reductions were
measured against the real file rather than argued about:

| | gzipped |
|---|---:|
| as published | 304 KB |
| whole numbers written as integers rather than `0.0` | 295 KB |
| ...and a full calendar index omitted where a site has every day | 293 KB |

Together **3.6%**, for a payload encoding and a validator to match it. Fifty-
three percent of the readings are exactly zero and 579 of 637 sites carry the
whole calendar, so the raw file falls by nearly a megabyte -- and gzip had
already taken almost all of it. This is the rule at the top of this file
paying for itself: a raw byte count would have made both changes look worth
making. (Figures here are gzip -9 locally; the table above is the default
level, which is why 304 and 322 describe one file.)

The lever that remains is not an encoding. Every site carries the whole water
year because the page's subject is the shape of the season, and shortening
that is a design decision rather than a compression one.

## Finished snow seasons

Measured 2026-10-18 (ADR-121). Each finished water year is published once, at
`data/snow/snowpack-wy<YEAR>.json`, byte for byte as `snowpack.json` stood on
the season's last morning:

| file | raw | gzip |
|---|---:|---:|
| `data/snow/snowpack-wy2026.json` | 4,660 KB | **365 KB** (347 KB at -9) |
| `snowpack.json` on 2026-10-18, 17 days of water year 2027 | 505 KB | 44 KB |

A finished season is the largest file the snow page can ask for, eight times
this October's payload, so it is never fetched on first paint. The page asks
for it when the reader chooses that season, or when the season chart comes
within 600 pixels of the screen to draw last season beside this one. A reader
who opens the map and leaves pays nothing for it. The file never changes, so
after the first fetch `no-cache` turns every later visit into a 304.

## Paying twice for the same bytes

Every runtime fetch used `cache: "no-store"`, which refuses the cache and so
refuses the conditional request with it. The published site answers one
happily:

```
ETag: W/"6a83a376-1de2c0"   →   If-None-Match: …   →   HTTP/1.1 304 Not Modified
```

ADR-051 switched to `no-cache`, which never serves a stored copy without
asking and never pays for one it already has. A repeat visit inside a day
costs a round trip instead of 228 KB on the snow page.

# What the drainage boundaries cost over the wire

Measured, not estimated. Every figure here comes from a real page load against
a built `dist/`, counting response bodies by host and path — the same method
`tools/audit-transfer.mjs` uses, run per layer rather than per page.

Re-take these after any change to how the boundaries are fetched, and widen or
correct the numbers rather than reasoning from the old ones.

## The committed file this replaces

The drainage-area geometry used to reach the browser inside `reference.json`:

| | |
|---|---|
| `reference.json` whole | **1,001 KB** |
| of which boundary geometry | **982 KB** |
| Fetched on | every map page, every load (`cache: "no-store"`) |
| Parsed by | `parseDrainageAreas`, on the main thread, every coordinate pair |

## Hosted, quantized to the view

The SDK asks for the features in the current view, generalized to the
resolution that view can show, as binary PBF. Fourteen published basins:

| view | committed | hosted |
|---|---:|---:|
| ~1:18,000,000 | 982 KB | 12 KB |
| ~1:9,000,000 | 982 KB | 24 KB |
| ~1:4,600,000 | 982 KB | 47 KB |
| ~1:1,200,000 | 982 KB | 176 KB |

The same fourteen fetched in bulk without quantization are 935 KB as PBF and
4.7 MB as JSON, so **the saving is the quantization, not the hosting**. It also
follows the viewport rather than the size of the scope, which is the property
that makes a western scope possible at all.

## The drought map pays twice, on purpose

Its boundaries are cased — a wide bright pass under a narrow dark one — because
the map is drawn over the Drought Monitor's palette, where a single line is
invisible on either the palest or the darkest class depending on which colour it
is. A casing only works if every casing is down before any core is drawn;
within one layer that ordering is not ours to choose, so a neighbour's casing
paints over a shared edge. Two layers over one service is what buys the
ordering.

Measured at the drought map's opening view, one build against the other, same
viewport:

| | requests | bytes |
|---|---:|---:|
| Service metadata, one layer | 1 | 3.1 KB |
| Features, one layer | 13 | 27.1 KB |
| **One layer, total** | **14** | **30.2 KB** |
| Service metadata, two layers | 2 | 6.2 KB |
| Features, two layers | 26 | 54.2 KB |
| **Two layers, total** | **28** | **60.4 KB** |

**Exactly 2.00×.** Nothing is shared between the two layer instances — not the
service metadata, not a single feature query — so the doubling is the whole
doubling, with no cache relief to hope for.

It is worth it at this size. Doubled, the cased boundary is **60.4 KB against
the 982 KB** of committed geometry it replaces: still a sixteenfold reduction,
and still proportional to the viewport rather than to the scope. The number to
watch is not this ratio but the base, because the base grows with how much of
the west is on screen.

### The alternative, and why it was not taken

One layer carrying a CIM symbol with two stroke layers would halve this. It was
not taken because whether the SDK draws CIM symbol layers as separate passes
across all features — which is what makes the casing correct — cannot be
verified in the environment available here: **the ArcGIS canvas renders blank
in headless Chromium**, so the artifact this exists to prevent is exactly the
thing no automated check can see. Two layers are correct by construction. If
the base ever grows enough for 2× to matter, the CIM version is the first thing
to try, and it needs a person's eye on a real browser to accept.

## The payload, after the polygons left it

ADR-048. `reference.json` published the roster -- code, name and states per
area -- and the state outline, and no drainage geometry at all. (ADR-067
later dropped the state outline too; see "The payloads" above for the
current figure.)

| | bytes |
|---|---:|
| Before | 1,024,952 |
| After | **21,714** |

A 47-fold reduction on a file every map page fetches on **every** load, since
`src/data/fetch.ts` sets `cache: "no-store"`. The main-thread coordinate walk
that came with it is gone too, which appears in none of these numbers and is
the part a reader feels first.

## What each page now pays for its geography

Everything fetched to draw the areas, measured per page against a built
`dist/`:

| page | before | reference.json | hosted | after |
|---|---:|---:|---:|---:|
| Storage map | 1,001 KB | 30.0 KB | 210.6 KB (9 req) | **240.6 KB** |
| Drought map | 1,001 KB | 30.0 KB | 566-663 KB (23 req) | **596-693 KB** |
| Snow map | 1,001 KB | 30.0 KB | 52.2 KB (10 req) | **82.2 KB** |

Re-measured 2026-08-19 with the snow network at western coverage. Two of the
three are stable across runs; the drought map is not, and moved by 97 KB
between two consecutive runs of the same build. That is the caveat below
behaving exactly as written -- the outlines are quantized to whatever view the
page has settled at when it goes idle -- so it is published as the range it
measures at rather than as a figure that looks repeatable and is not.

The snow map fell from 120.7 KB while going from 14 drawn areas to 51, which
is recorded here as the measurement it is. No mechanism is offered for it: the
same tool, the same build and the same framing produced both numbers, and
guessing at the cause is what this file exists to stop.

Re-measured 2026-08-18 at western coverage (ADR-063), and this is where
publishing 75 areas instead of 14 is actually paid. The hosted outlines cost
the storage map 168 KB more and the drought map 181 KB more; the snow map is
within 4 KB of its old figure because `measuredScope` keeps it drawing the 14
areas the snow network reports in. Nothing about the arrangement changed --
the geometry is still quantized to the view and still never enters a committed
file -- there is simply five times as much of it in front of the reader.

This is the first-load figure and the lever on it is what each map draws, not
how it fetches: the drought map has a measurement for all 75 and pays for all
75, and the storage map draws the areas beyond the roster as context around 69
reservoirs. If that trade ever stops being worth 168 KB, narrowing the storage
map the way the snow map is narrowed is the change, and it is four lines.

The snow map used to be the expensive one, and the reason it was is the point
of the arrangement rather than a fault in it: its opening view is tighter, so
the quantized geometry it asks for is finer. The cost follows what is on
screen. It also means every figure in this table moves with a map's opening
extent -- re-measure rather than reason.

## What no longer ships at all

`huc6.geojson` was copied into `dist/` twice, at 652 KB each, on the belief
that it was a documented direct download. It was not documented anywhere a
reader can see -- `data.html` has never named it -- and no page has requested
it since the outlines became the hosted layer's. ADR-049 stopped publishing
it: `dist/` went from 38 MB to 37 MB, and because nothing fetched either copy,
no figure above moves. The file stays committed and stays the pipeline's
assignment source.

## The roster goes west (2026-08-19)

R1 admitted the AWDB western candidates, so `reservoirs.json` carries 198
published reservoirs and 5 withdrawn rather than 69. On the wire it went from
**41.0 KB to 104.5 KB gzipped** -- measured with `gzip -9`, not projected, and
close to the 95 KB the scoping estimated.

That is the largest single move any payload on this site has made, and it is
paid on every surface that fetches the roster. It buys **40 of the 75 drawn
drainage areas holding a reservoir**, against 14 before: the storage map stops
being a Utah map with western context around it.

`reference.json` is 12.8 KB gzipped, up from 6.5 KB, because `ROSTER_SCOPE`
moved to `west-huc6` and the export now publishes the drawn scope's roster as
the roster scope's as well.

## California joins the roster (2026-08-20)

R3's first source adds 142 reservoirs and, again, no browser request. The
public storage payload is **2,051,286 bytes raw and 220,357 bytes (215.2 KB)
gzipped** with `gzip -9`, against 132.9 KB after R2. It publishes 365 active
reservoirs and five withdrawal notices, so the transfer increase is about
83 KB compressed for the observations and comparison history of the 142
additions -- 0.6 KB each, against 1.1 KB each for R2's 25, because the
California series are shorter where a station is monthly.

`reference.json` is **129,607 bytes raw and 23,008 bytes (22.5 KB) gzipped**,
against 14.4 KB. All of the increase is the capacity catalogue: 142 reviewed
records with their inventory evidence, 33 of them carrying the operator's own
published full level and its citation (ADR-070). The drainage roster in the
same file did not move -- the areas were already drawn, and nine of them
simply stopped being empty.

**Both size guards moved to the compressed figure**, which is what this file
has said to quote since ADR-051 and what CLAUDE.md states as a rule. The
export budget was written as a raw byte count and would have failed here at
127 KB while the number a reader actually pays rose from 14.4 to 22.5 KB. It
is now 30 KB gzipped, in `tests/test_refresh.py` and
`src/data/boundaries.test.ts` alike. The geometry the guard exists to keep out
-- 982 KB raw -- does not fit under the compressed budget either, so nothing
was weakened by the change of unit.

`normals.json` is 1,343 KB and does not ship, nor do the county assignment and
admission files.

## Colorado joins the roster (2026-08-21)

R3's second state source adds ten daily reservoirs and, again, no browser
request. The public storage payload is **2,103,924 bytes raw and 226,128
bytes (220.8 KB) gzipped** with `gzip -9`, against 215.2 KB after California.
It publishes 375 active reservoirs and five withdrawal notices, so the
increase is about 5.6 KB compressed for the observations of the ten
additions -- small reservoirs with short published history cost little on the
wire.

`reference.json` is **135,822 bytes raw and 24,820 bytes (24.2 KB) gzipped**,
against 22.5 KB: ten more reviewed capacity records with their inventory
evidence. The fourth provider costs the envelope one `sources` row, four
counts and a coverage-table note.

`normals.json` is 1,368 KB and does not ship.

## The reservoir page joins the audit (2026-08-21)

Re-run after the nested menus and the reservoir page landed, both after the
Colorado section above was written. `tools/audit-transfer.mjs` now measures
seven pages: `reservoir.html` had shipped without a row in the tool's page
list, which is why it never appeared here.

**The reservoir page's first figure:** 54 requests, 2,373,253 bytes from this
site uncompressed, nothing from other hosts, no failed requests. It is shaped
like `methods.html` -- a static shell plus one payload fetch plus the SDK --
and it is the only page whose whole subject is a single record of a payload
every map already pays for.

The rest of the run was clean against the recorded figures:

- `reservoirs.json` is **byte-identical** to the Colorado measurement above:
  2,103,924 raw / 226,128 gzipped. The menu change touched no payload bytes.
- `reference.json` is unchanged at 135,822 raw; re-measured at **24,177
  gzipped** against the 24,820 recorded above. Same-length content edits
  within the R3 commit compressed slightly better; the wire cost did not rise.
- The two drought coverage files grew when the daily refresh began carrying
  the previous week inline (`previous`, 75 units per file):
  `usdm-huc6.json` went from 17.5 KB raw / 2.9 KB gzip to **24.5 / 3.4**, and
  `usdm-huc4.json` from 10.5 / 2.0 to **10.6 / 2.1**. The growth is the
  embedded prior week, not new units -- `unit_count` stayed 75.
- No lazy marker appeared on any page's first-load path, and no request
  failed on any of the seven.

## The reservoir page grows its subject (2026-08-22)

Each reservoir page now carries an aerial view -- Esri's World Imagery
centred on the published point, one marker over it, zoom and full-screen
controls around it. The module is a separate lazy chunk (1.5 KB) fetched
only after the page's facts are on screen, so a reader who never waits for
the picture pays nothing extra for the code.

**What the picture itself costs on the wire**, measured headed, standalone:

| host | what | bytes |
|---|---|---:|
| `services.arcgisonline.com` | World Imagery tiles, opening view at zoom 13 | **186 KB** |
| `server.arcgisonline.com` | the basemap's reference-label layer | 142 KB |
| `static.arcgis.com` | attribution and locale assets | 49 KB |

Roughly **377 KB from other hosts**, all of it tile traffic that scales with
how far the reader pans and zooms, not with the roster. The page's own bytes
are essentially unchanged: 56 requests · 2,333 KiB uncompressed from this
site. The tile hosts were already named in every page's content policy,
because the basemaps the other maps draw are painted from the same places.

Two things about measuring this honestly, both now built into
`tools/audit-transfer.mjs`:

- **Headless Chromium never renders the WebGL canvas, so it never asks the
  tile host for anything** -- an unmodified audit reported this page at zero
  remote bytes while a real browser paid 377 KB. The tool takes `--headed`
  for surfaces whose map is the content.
- **A live canvas can come up empty seventh in line.** Measuring the page
  inside the full seven-page run starved it of its tiles even headed. The
  tool takes `--page <name>` to measure one page alone; that is how the
  figures above were taken.

The same page also fetches the upstream index now (ADR-077): one local
request, 117 KB raw / **13.7 KB gzipped**, fetched after the facts are on
screen and before readiness is signalled. The storage payload itself did not
change -- the upstream sets live in their own file precisely so every map
reader does not pay for them.

## The Bureau-only west (2026-08-20)

R2 adds 25 daily reservoirs without adding a browser request. The public
storage payload is now **1,264,362 bytes raw and 136,074 bytes (132.9 KB)
gzipped** with `gzip -9`, against 104.5 KB after R1. It publishes 223 active
reservoirs and five withdrawal notices. The transfer increase is therefore
about 28 KB compressed for the observations and comparison history of the 25
additions.

`reference.json` is **80,292 bytes raw and 14,795 bytes (14.4 KB) gzipped**.
Its increase carries 25 reviewed capacity records, including the retained
national inventory evidence and the three named operator-record overrides;
the new source-only admission roster is not copied into `dist/`.

The rebuilt `normals.json` is 939,289 bytes raw and 188,200 bytes gzipped, but
it is a pipeline input and does not ship. The same is true of the county
assignment and admission files. The first-load cost of R2 is the two public
payload increases above, not the size of all four committed artefacts.

## Generalized against full-resolution boundaries (2026-08-19)

The state and county outlines were the publisher's generalized layers on the
grounds that generalization is what you use for decoration. Measured, that
was wrong, and the measurement is worth keeping because the intuition is
strong and the arithmetic is not obvious.

Fetched **whole**, generalization is overwhelming — all states, one request:

| tolerance | generalized | full resolution |
|---:|---:|---:|
| 1000 m | 105 KB | 2,044 KB |
| 300 m | 118 KB | 5,933 KB |
| 100 m | 129 KB | 11,640 KB |

But a `FeatureLayer` never fetches a layer whole. It requests the current
view, quantized to the current resolution, and quantization discards exactly
the vertices generalization would have. Measured in place with
`tools/audit-transfer.mjs` on the drought page, which draws both layers,
twice each and reproducible to the kilobyte:

| | requests | from the boundary host |
|---|---:|---:|
| full resolution | 22 | **511 KiB** |
| generalized | 17 | 534 KiB |

The full-resolution layers are *cheaper* here, and either way the difference
is under 4% of what that page fetches from other hosts. So the site draws the
real geometry.

Counties carry a second argument that is about correctness rather than cost.
ADR-058 requires the detailed layer for the county assignment, because the
generalized one puts Lost Lake outside Wasatch County. While the drawn
outline came from the generalized layer, the line on the map could disagree
with the county this site publishes for a reservoir. One source now answers
both.

**The rule this does not change:** generalized geometry is still never used
for analysis. The numbers above are about what a browser draws, and a
41-vertex Utah cannot resolve a border whatever it costs to send.

After the eleven California admissions were rebased on 2026-11-11, the generated
storage-history directory holds 414 files for 412 of 420 published reservoirs:
50,931,130 raw bytes and 9,820,233 gzip bytes. The eight missing records remain
the USGS source histories; use the read-only Actions backfill with its secret.

After main's four later admissions (three Corps reservoirs and Fairmont) were
backfilled on 2026-11-11, the directory holds 418 files for 416 of 424
published reservoirs: 51,339,819 raw bytes and 9,848,494 gzip bytes. The same
eight USGS histories are still missing.


Town search reference, 2026-11-11: 4,283 Census place points, 289,002 raw
bytes and 48,735 gzip bytes. Budget: 96 KiB gzip, enforced by the builder.
It is fetched on search focus beside the current names index, never on
ordinary page startup. No boundary geometry travels in this reference.
