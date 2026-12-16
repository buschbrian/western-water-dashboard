# The daily data refresh

The scheduled job that rewrites the published payloads. Its commit **is** the
deploy: the Pages workflow chains off a successful refresh, and the pages fetch
the files at runtime (ADR-002).

## What runs, in order

`scripts/refresh-daily.sh` is the whole sequence, and
[`refresh-data.yml`](../../.github/workflows/refresh-data.yml) calls it. Run it
locally with the same steps:

```bash
scripts/refresh-daily.sh          # everything, exactly as the workflow does
```

1. **Reservoirs** — `refresh_reservoirs.py`, retried three times with 1/3/9
   minute backoff. A failure leaves `reservoirs.json` untouched rather than
   publishing a partial roster.
2. **Drought polygons** — `tools/fetch_drought_monitor.py`. A failure keeps the
   last verified GeoJSON; it must not block current reservoir readings.
3. **Drought coverage, once per offered level** —
   `tools/compute_drought_coverage.py` for HUC-2, HUC-4 and HUC-6 (with one
   archive per level), and HUC-8 with `--no-history`. The download says which
   week is current; the shares are measured from the monitor's full-resolution
   archive map of that week, fetched once into a cache outside the repository
   (ADR-122). The archive posts each week on Thursday at about 10:15 UTC,
   before this job. When it has not posted the week yet, the engine exits 2
   and writes nothing; the run warns "Drought archive not posted" and puts the
   whole drought set back, downloads and archives included, so the page stays
   on last week. Never measure the download instead: that mixes two kinds of
   geometry in one series. Any other failure reverts the same set.
4. **Pair check** — `tools/check_drought_pair.py`. If any coverage file
   disagrees with the polygons, every drought file is restored from the last
   commit. Publishing yesterday's week is a small honest loss; publishing two
   different weeks is a broken page.
5. **Snow** — `refresh_snowpack.py`. A failure keeps the last complete payload.
   The first run of a new water year copies the finished season to
   `data/snow/snowpack-wy<YEAR>.json` before writing (ADR-121); the commit
   stages the whole `data/snow` directory, so the new file goes with it.
   **Precipitation** — `refresh_station_readings.py` (ADR-125), after snow and
   independent of it. A failure keeps the last complete `precipitation.json`.
   **Soil moisture** — `refresh_soil_moisture.py` (ADR-142), after the
   terminal lakes and independent of both snow files. A failure keeps the
   last complete `soil_moisture.json`. It refuses the day when more than a
   tenth of the stations with the standard sensors send nothing.

   **River flow** — `refresh_rivers.py` (ADR-136), after the terminal lakes
   and independent of every other stage. A failed gauge is carried forward
   late inside the script; a payload that fails validation keeps the last
   complete `rivers.json`, and so does a `river_normals.json` that fails its
   checks. Probe one gauge with
   `.venv/bin/python refresh_rivers.py --only 09379500`, which never writes.
   The natural gauges' percentiles are not fetched here: rebuild them with
   `.venv/bin/python tools/build_river_normals.py` (about once a year, when
   `tools/check_reference_freshness.py` says so, and with `--only SITE` when a
   natural gauge joins the roster). It refuses a reply it cannot trust and
   leaves that gauge's entry as it was (ADR-144).

   **Histories** (ADR-146) — `refresh_rivers.py` and `refresh_soil_moisture.py`
   each merge their payload into `river_history.json` and
   `soil_moisture_history.json` right after writing it. A history that fails its
   validator keeps the last complete file and makes the script exit non-zero.
   The river file can be rebuilt for 30 days by running the refresh; the soil
   file cannot be rebuilt for a missed day.
6. **Commit** — the published set, staged together, so the drought files can
   never be committed apart. The list lives in `data/generated-files.json` and
   `scripts/refresh-daily.sh` reads it; do not retype it into a workflow.

## The self-healing issues

Three conditions open a GitHub issue, keep it updated, and close it themselves:
a late Drought Monitor release, late reservoir feeds, and withdrawn reservoir
feeds. Late and withdrawn are different facts with different remedies —
"watch this" against "this reservoir left the map and someone has to decide
whether the feed is coming back".

The workflow calls `gh`. Every title and body is built by
`tools/feed_issue_report.py`, which is pure, deterministic and covered by
`tests/test_feed_issue_report.py`:

```bash
.venv/bin/python tools/feed_issue_report.py stale --count 3 --names "A, B" --table "..."
```

Change the wording there, not in YAML. The reason is reproducibility: a body
built in a shell heredoc indented to match a YAML block carries those spaces
into the issue, and four leading spaces is a Markdown code block.

## Failure behaviour to preserve

- A provider outage costs the run that provider's file, never the others'.
- Nothing is deleted on a bad day; the previous verified file stays.
- A withdrawal notice carries no measurement. The validator rejects one that
  does.
- The four drought levels always describe one week. `check_drought_pair.py`
  globs every coverage file, because a reader who changes the level fetches a
  different one.

## Rebuilding the long-lived derived files

For an approved published-point correction, edit its owning roster first.
Verify the new point's county; rebuild `counties.json` if the assignment
changes. Then apply only the approved station IDs and rebuild the assistant
indexes:

```bash
.venv/bin/python tools/build_county_assignments.py --only 10774
.venv/bin/python refresh_reservoirs.py --rebuild-points 10774 FRL CRW FRD 09UTKOLB:UT:BOR PVR
.venv/bin/python tools/build_assistant_indexes.py
```

The county builder merges selected assignments and stamps their retrieval dates;
it preserves unselected records and the full-run retrieval date.

The point rebuild uses committed geography and does not fetch observations or
advance their refresh timestamp. It supports `--dry-run`, refuses unknown or
unpublished IDs, and cannot be combined with `--source` or `--only`. Verify
the generated diff and run `verify:pipeline` and `verify:browser`.

For a reviewed dam-point removal, record the rejection in
`pipeline.roster.REJECTED_DAM_POINTS`, then run the owning generators:

```bash
.venv/bin/python tools/build_capacity_table.py --apply-point-reviews
.venv/bin/python refresh_reservoirs.py --rebuild-points 727
.venv/bin/python tools/build_upstream_index.py --update 727
.venv/bin/python tools/build_reference_export.py
.venv/bin/python tools/build_assistant_indexes.py
```

The capacity review mode supports `--dry-run` and fetches no data. The upstream
update merges selected station IDs, stamps their retrieval dates and preserves
other traces; an explicitly rejected outlet is screened without a network
trace until a replacement is reviewed.

These are **not** part of the daily run:

```bash
.venv/bin/python tools/build_normal_baselines.py --missing   # only what has no normal yet
.venv/bin/python tools/build_normal_baselines.py --only "Name"
.venv/bin/python tools/build_county_assignments.py
.venv/bin/python tools/build_precipitation_history.py      # each October, after the water year closes
.venv/bin/python tools/build_precipitation_history.py --missing
.venv/bin/python tools/build_snow_history.py               # each October, after precipitation's
.venv/bin/python tools/build_snow_history.py --missing
.venv/bin/python tools/fetch_watershed_scope.py
```

`build_normal_baselines.py` fetches thirty years of readings for every
reservoir in `reservoirs.json`. It is network-bound, not slow: one reservoir is
12.2 seconds of wall clock for 0.8 seconds of processor, so it fetches
`--workers` at a time (six by default, kept small because both providers are
public services this project does not pay for). Run it when the standard
climate period changes, when a reservoir joins the roster, or when a provider
correction or reviewed exclusion changes
the inputs to an existing normal. For a corrected input, use `--only "Name"`
for each affected reservoir; `--missing` leaves existing records alone. Then
run that provider's reservoir refresh and rebuild the assistant indexes so
the public records use the corrected reference. Keep the estimator and schema
versions unchanged when only the reviewed input readings change.

`snow_sites.json` says which network each site belongs to and whether it
measures precipitation (ADR-177). The precipitation refresh and both history
builders take their stations from that. `build_snotel_inventory.py
--measurements-only` refreshes those two fields and leaves the reviewed list
as it is; a plain run rebuilds the list and can add or remove sites.

`build_precipitation_history.py` (ADR-125) fetches every water year from
1991 for the snow stations, ten at a time, two requests at once: about an
hour for the whole inventory. Run it each October once the water year has
closed, so the window gains that year, and with `--missing` when the
inventory grows or a run reports stations that did not answer. A change of
window refuses `--only` and `--missing`, because two windows are two
populations; the full run rebuilds every station.

`build_snow_history.py` (ADR-165) is the same builder fetching snow water
(`WTEQ`) into `snow_history.json`, at the same cost. Run it each October
after the precipitation history, with the same `--missing` rule; give it its
own run rather than running both at once, to keep the load on the provider
at two requests. Commit the file with a note of the stations that joined or
left the set. The snow page's card picks up the new year with no code change.

**Every run merges; none replaces.** A reservoir absent from today's payload
keeps its normal and the run says so — the roster it reads is what the
providers answered *this morning*, and a reservoir withdrawn for a quiet feed
would otherwise have a thirty-year fact deleted over a fortnight of silence. **A
reservoir with no record is not asked again**: "no readings in the period" is a
finding about a dam built in 2011, not a fetch to retry; only "the provider did
not answer" is retryable.

## Storage-history backfill (ADR-160)

The morning refresh keeps the series it already reads. Earlier history is an
on-demand build, not another full historical query each morning:

```bash
.venv/bin/python tools/build_storage_history.py --workers 2
.venv/bin/python tools/build_storage_history.py --only "Station ID"
.venv/bin/python tools/build_storage_history.py --missing
```

`--missing` means no finished-year archive exists; it does not replace an
explicit full backfill of a newly admitted station whose daily refresh has
already created a shorter archive. Use `--only` for that station. Every run
merges, including provider corrections, and keeps unrequested stations. SRP
and CAP can only supply their retained source cache. A failed station reports
its error and leaves previous data intact; the process exits nonzero.

The Geological Survey key is stored in GitHub Secrets. To backfill that
provider without copying a secret locally, dispatch the existing **Probe RISE catalog** workflow on the reviewed implementation branch, with
`backfill_usgs_storage=true`. This selects the separate read-only job and
skips the ordinary RISE probe. This diagnostic workflow has no deploy trigger. Download its
`usgs-storage-history` artifact and import its extracted directory:

```bash
.venv/bin/python tools/build_storage_history.py --import-from /path/to/extracted/artifact
npm run verify:pipeline
npm run verify:frontend
```

The import checks station and provider identity, dense dates, finite values,
source metadata and archive paths, then merges rather than replacing the
local directory. The job does not push or deploy, and its artifact expires
after seven days. A failed run can retain a partial artifact: its failure
and missing station IDs must be reported, never described as complete.


## Town search reference

Download the national places ZIP linked from the Census 2026 gazetteer page,
then run `.venv/bin/python tools/build_town_index.py --input <zip>`. This
network-independent builder rebuilds the reference from the complete source, reports its gzip cost,
and refuses a different vintage. Run `npm run verify:pipeline` and the
browser town-search checks before committing the reference. The daily
assistant-index writer supplies the current reservoir subbasins separately.

## Weekly figures

The **Publish weekly figures** workflow captures the current week each Monday,
using `node scripts/build-weekly-digest.mjs`. A manual dispatch or local run
can capture the first entry in the current week. A rerun in the same Mountain
Time week changes nothing. `--output /tmp/weekly-preview.json` writes a
separate preview without changing the committed ledger. No older week is
filled with today's data.

The workflow commits only `data/weekly-digest.json` and Pages then builds its
permanent pages, feeds and pictures. A failed capture keeps existing entries.
A source correction does not authorize editing an older entry; only a figure
that was wrong by the published method when saved is corrected, by a decision
record and `--correct-snow` (ADR-176). Inspect the
live data and the next capture instead; the original source dates remain in
every caption. The ledger is generated evidence, never hand-edited.
