# Architecture decision records

Why the project is built the way it is. Code shows what was built; these
explain why, and what was rejected on the way.

Each record is written when the decision is made and **not edited afterwards**
except to change its status. When a decision changes, add a new record that
supersedes the old one — the history is the point. The procedure is
[`.claude/skills/adr/SKILL.md`](../../.claude/skills/adr/SKILL.md).

Index checked 2026-12-21. ADR-130 names two records, and no record has the
number 140 or 143. Current architecture is described in
[`docs/architecture/`](../architecture/README.md); these records say why it is
that way. Read the **start here** record for your domain first, then only the
records it points at — the full numeric table is at the bottom and is not
meant to be read end to end.

## Routing by domain

### Build, deploy and runtime data
How the site is built, what ships, and why the daily payload is fetched rather
than bundled. **Start with ADR-002.**

- Current: [ADR-001](ADR-001-adopt-a-build-step.md),
  [ADR-002](ADR-002-data-is-copied-never-bundled.md),
  [ADR-018](ADR-018-reference-data-ships-as-one-versioned-export.md),
  [ADR-051](ADR-051-revalidate-do-not-refetch.md),
  [ADR-052](ADR-052-write-the-snow-calendar-once.md),
  [ADR-121](ADR-121-keep-the-finished-snow-season-and-open-the-new-one-honestly.md),
  [ADR-031](ADR-031-retire-comparison-implementations-and-redirect-their-urls.md),
  [ADR-124](ADR-124-bound-recent-conditions-to-a-static-data-pilot.md),
  [ADR-130](ADR-130-merge-saved-gauge-reviews-with-explicit-replacement.md),
  [ADR-136](ADR-136-publish-daily-flow-at-four-rivers-toward-lake-powell.md),
  [ADR-137](ADR-137-treat-a-published-reservoir-or-ten-percent-storage-as-shaped-and-propose-gauge-names.md),
  [ADR-138](ADR-138-split-the-shaped-tier-add-reference-evidence-and-widen-the-bulk-queue.md),
  [ADR-144](ADR-144-compare-natural-river-gauges-with-the-surveys-day-of-year-percentiles.md),
  [ADR-145](ADR-145-compare-river-gauges-above-ten-years-shorten-two-names-and-round-the-page.md),
  [ADR-146](ADR-146-keep-river-flow-and-soil-moisture-change-day-by-day.md),
  [ADR-168](ADR-168-publish-every-bulk-queue-river-gauge.md),
  [ADR-175](ADR-175-show-river-gauges-with-dams-upstream-as-flow-only.md),
  [ADR-178](ADR-178-map-the-river-gauges-and-open-one-card-at-a-time.md),
  [ADR-154](ADR-154-keep-a-permanent-share-address-for-every-reservoir.md),
  [ADR-174](ADR-174-count-river-gauges-on-the-rivers-share-picture.md) (rivers share picture),
  [ADR-160](ADR-160-publish-storage-history-apart-from-the-summary.md),
  [ADR-161](ADR-161-publish-only-reviewed-reservoir-inflow-and-release.md),
  [ADR-163](ADR-163-save-weekly-figures-once-and-publish-feeds.md) (frozen weekly entries and feeds),
  [ADR-176](ADR-176-correct-the-weekly-snow-percent-and-announce-it.md) (announced corrections).
- Superseded, read only for history: ADR-012, ADR-019,
  [ADR-141](ADR-141-publish-a-share-page-and-a-daily-picture-for-a-reservoir-link.md),
  [ADR-117](ADR-117-close-the-scope-at-version-1-0-0.md) (pilot scope exception only)

- Terminal-lakes navigation: [ADR-166](ADR-166-offer-terminal-lakes-in-the-page-navigation.md)

### Reservoir admission, identity and source authority
Which reservoirs are published, how one is identified, and which figure is the
denominator. **Start with ADR-070, then ADR-072, then ADR-003.**

- Current: [ADR-003](ADR-003-capacity-from-the-national-inventory-of-dams.md),
  [ADR-015](ADR-015-confirm-a-dam-by-position-before-name.md),
  [ADR-020](ADR-020-every-published-reservoir-is-reachable.md),
  [ADR-057](ADR-057-a-dam-identifier-names-a-project-not-a-structure.md),
  [ADR-065](ADR-065-the-ceiling-is-the-largest-figure-the-record-holds.md),
  [ADR-066](ADR-066-a-reservoir-is-keyed-by-its-station-not-its-name.md),
  [ADR-069](ADR-069-deduplicate-reservoirs-by-dam-identity.md),
  [ADR-070](ADR-070-the-operators-own-full-level-is-the-denominator.md),
  [ADR-072](ADR-072-divide-by-a-figure-the-water-has-not-been-seen-above.md),
  [ADR-077](ADR-077-publish-what-drains-to-a-reservoir-as-an-upstream-set.md),
  [ADR-097](ADR-097-filter-snow-by-the-committed-upstream-set.md),
  [ADR-127](ADR-127-state-what-is-above-a-reservoir-as-stored-water.md),
  [ADR-102](ADR-102-admit-the-army-corps-of-engineers-as-a-provider.md),
  [ADR-104](ADR-104-admit-lake-pleasant-from-the-central-arizona-projects-endpoint.md),
  [ADR-106](ADR-106-confirm-a-point-by-dam-position-and-never-by-a-dams-name.md),
  [ADR-110](ADR-110-accept-reviewed-water-reports-without-a-dam-inventory-record.md),
  [ADR-111](ADR-111-use-the-current-operating-limit-as-full.md),
  [ADR-113](ADR-113-withhold-a-reservoir-whose-full-levels-cannot-be-reconciled.md),
  [ADR-114](ADR-114-publish-a-water-type-and-an-operating-character.md),
  [ADR-156](ADR-156-read-seasonal-storage-apart-from-steady-pools-and-flood-space.md),
  [ADR-171](ADR-171-rule-the-columbia-and-snake-operating-characters.md),
  [ADR-116](ADR-116-exclude-a-reviewed-reading-and-never-repair-one.md),
  [ADR-135](ADR-135-publish-a-reservoir-level-only-above-a-reviewed-datum.md),
  [ADR-139](ADR-139-review-each-reservoirs-vertical-datum-before-publishing-an-elevation.md),
  [ADR-150](ADR-150-read-the-daily-series-before-calling-a-station-quiet-or-a-high-a-spike.md),
  [ADR-152](ADR-152-close-a-provider-issue-whose-every-reading-is-a-mechanical-error.md),
  [ADR-155](ADR-155-audit-every-corps-office-that-publishes-storage.md),
  [ADR-157](ADR-157-divide-a-regulated-natural-lake-by-a-full-level-on-its-own-basis.md),
  [ADR-158](ADR-158-exclude-readings-that-meet-a-mechanical-error-test-in-one-reviewed-batch.md)
  [ADR-161](ADR-161-publish-only-reviewed-reservoir-inflow-and-release.md)
- Freshness and withdrawal:
  [ADR-056](ADR-056-withdraw-a-reading-that-belongs-to-another-season.md),
  [ADR-115](ADR-115-state-a-reviewed-hold-where-the-reservoir-used-to-be.md),
  [ADR-126](ADR-126-key-a-withdrawal-notice-by-its-station.md),
  [ADR-173](ADR-173-keep-a-month-end-record-on-time-when-its-fetch-fails.md)
- Superseded, read only for history: ADR-099
- Procedure: [`docs/operations/source-admission.md`](../operations/source-admission.md)

### Scope, geography, levels and URL state
The four different scopes, the hydrologic level, and what a link carries.
**Start with ADR-063, then ADR-068, ADR-064 and ADR-073.**

- Current: [ADR-010](ADR-010-colorado-and-great-basin-systems-only.md),
  [ADR-013](ADR-013-count-reservoirs-whose-waterbody-intersects-utah.md),
  [ADR-017](ADR-017-map-geography-comes-from-the-drainage-areas.md),
  [ADR-044](ADR-044-the-view-envelope-is-the-views-own.md),
  [ADR-050](ADR-050-the-drawn-level-is-the-scopes-not-the-views.md),
  [ADR-053](ADR-053-scope-the-west-by-drainage-not-longitude.md),
  [ADR-062](ADR-062-admit-lake-mead-and-generalize-the-dominant-reservoir-control.md),
  [ADR-063](ADR-063-draw-the-west-and-open-on-the-roster.md),
  [ADR-064](ADR-064-offer-two-levels-and-let-the-reader-choose.md),
  [ADR-067](ADR-067-retire-the-state-mask.md),
  [ADR-068](ADR-068-move-the-roster-scope-west-and-decouple-the-opening-box.md),
  [ADR-071](ADR-071-one-drainage-area-control-to-a-page.md) (superseded by ADR-084),
  [ADR-073](ADR-073-draw-the-regions-too-and-read-them-from-their-own-publisher.md),
  [ADR-074](ADR-074-compare-the-week-with-the-one-before-it.md),
  [ADR-076](ADR-076-nest-the-place-menus-and-let-the-heading-carry-the-state.md),
  [ADR-085](ADR-085-gate-snows-drainage-rows-to-the-drawn-tier.md),
  [ADR-086](ADR-086-open-the-place-chooser-from-every-page-header.md),
  [ADR-120](ADR-120-ask-where-to-start-before-loading-the-map.md),
  [ADR-087](ADR-087-retire-the-utah-reservoir-scope.md),
  [ADR-088](ADR-088-offer-huc-8-on-drought-first.md),
  [ADR-103](ADR-103-offer-huc-8-on-every-surface.md),
  [ADR-090](ADR-090-remove-retired-readiness-fields-with-the-controls.md),
  [ADR-091](ADR-091-order-drought-place-filters-from-state-to-area.md),
  [ADR-092](ADR-092-separate-drought-place-controls-from-presentation-controls.md),
  [ADR-093](ADR-093-align-drought-layer-actions-and-summary-cards.md),
  [ADR-094](ADR-094-order-snowpack-place-controls-and-separate-site-options.md),
  [ADR-179](ADR-179-put-the-figures-and-the-map-ahead-of-the-controls.md),
  [ADR-180](ADR-180-name-every-page-in-the-header-and-fold-the-panels-notes.md),
  [ADR-182](ADR-182-open-the-front-page-on-mountain-snow-in-winter.md),
  [ADR-095](ADR-095-order-storage-map-place-filters-from-state-to-area.md),
  [ADR-096](ADR-096-publish-point-location-without-publishing-new-geography.md),
  [ADR-097](ADR-097-filter-snow-by-the-committed-upstream-set.md),
  [ADR-105](ADR-105-open-on-the-areas-the-map-draws.md),
  [ADR-108](ADR-108-apply-reviewed-waterbody-points-without-refreshing-readings.md),
  [ADR-109](ADR-109-remove-scofields-rejected-dam-point.md),
  [ADR-149](ADR-149-let-the-weekly-storage-figures-follow-every-filter.md),
  [ADR-153](ADR-153-state-the-maps-storage-against-normal-and-subtotal-the-filtered-rows.md),
  [ADR-162](ADR-162-show-upstream-conditions-without-claiming-inflow.md)
- Town search: [ADR-164](ADR-164-find-towns-by-their-census-place-points.md)
- Boundary sourcing: [ADR-024](ADR-024-use-full-resolution-watersheds-for-snow-sites.md),
  [ADR-034](ADR-034-hosted-boundary-layers-with-a-deadline.md),
  [ADR-037](ADR-037-refetch-the-boundaries-at-the-resolution-the-source-stops-adding.md)
- Superseded, read only for history: ADR-107, ADR-005, ADR-009, ADR-011, ADR-014,
  ADR-078, ADR-084
- Current architecture: [`docs/architecture/scopes.md`](../architecture/scopes.md)

### Measurement method and statistical honesty
What a published number means and what may not be done to it. **Start with
ADR-041.**

- Current: [ADR-041](ADR-041-let-the-reader-choose-the-comparison-period.md),
  [ADR-046](ADR-046-never-subtract-shares-with-different-denominators.md),
  [ADR-055](ADR-055-measure-area-geodesically-and-keep-the-sampler-spherical.md),
  [ADR-058](ADR-058-assign-the-county-from-the-water-not-the-dam.md),
  [ADR-059](ADR-059-not-measured-is-not-no-drought.md),
  [ADR-060](ADR-060-three-questions-about-a-state.md),
  [ADR-081](ADR-081-divide-snows-summed-water-by-summed-normals-once.md),
  [ADR-082](ADR-082-publish-a-drought-severity-and-coverage-index.md),
  [ADR-083](ADR-083-anchor-the-monthly-normal-window-once-per-chart.md),
  [ADR-100](ADR-100-a-sub-daily-providers-day-is-its-last-reading.md),
  [ADR-116](ADR-116-exclude-a-reviewed-reading-and-never-repair-one.md),
  [ADR-122](ADR-122-measure-drought-from-the-monitors-full-resolution-archive.md),
  [ADR-125](ADR-125-measure-precipitation-at-the-snow-stations-against-a-fixed-history.md),
  [ADR-129](ADR-129-total-the-latest-storm-from-the-accumulated-precipitation.md),
  [ADR-134](ADR-134-state-storage-gained-since-each-reservoirs-recent-low.md),
  [ADR-135](ADR-135-publish-a-reservoir-level-only-above-a-reviewed-datum.md),
  [ADR-142](ADR-142-show-the-weeks-change-in-mountain-soil-moisture.md),
  [ADR-144](ADR-144-compare-natural-river-gauges-with-the-surveys-day-of-year-percentiles.md),
  [ADR-145](ADR-145-compare-river-gauges-above-ten-years-shorten-two-names-and-round-the-page.md),
  [ADR-165](ADR-165-compare-snow-water-with-earlier-seasons-at-a-fixed-set-of-sites.md),
  [ADR-170](ADR-170-compare-each-stations-precipitation-with-its-own-past-years-on-the-map.md),
  [ADR-176](ADR-176-correct-the-weekly-snow-percent-and-announce-it.md),
  [ADR-177](ADR-177-count-californias-own-snow-sensors-beside-the-federal-sites.md),
  [ADR-181](ADR-181-read-a-silent-snow-site-between-its-own-values.md)
- Current architecture: [`docs/architecture/hydrology-methods.md`](../architecture/hydrology-methods.md)

- Soil input validity: [ADR-167](ADR-167-enforce-the-soil-percent-bound-before-averaging.md)
- Soil against past years: [ADR-169](ADR-169-compare-soil-moisture-with-each-stations-past-years.md)

### Visible language, accessibility and naming
**Start with ADR-006.**

- Current: [ADR-006](ADR-006-simplified-technical-english.md),
  [ADR-026](ADR-026-quote-machine-identifiers-in-api-documentation.md),
  [ADR-036](ADR-036-accessibility-is-a-gate-and-a-measured-content-policy.md),
  [ADR-045](ADR-045-name-the-site-for-the-water-and-each-page-for-its-subject.md),
  [ADR-112](ADR-112-publish-terminal-lakes-as-a-separate-water-type.md),
  [ADR-118](ADR-118-publish-terminal-lakes-from-their-own-roster-and-payload.md),
  [ADR-159](ADR-159-publish-a-terminal-lake-by-arm-and-without-a-volume.md),
  [ADR-172](ADR-172-publish-pyramid-lake-from-its-monthly-field-readings.md),
  [ADR-119](ADR-119-show-terminal-lakes-on-their-own-page.md),
  [ADR-128](ADR-128-publish-compact-story-views-for-embedding.md),
  [ADR-114](ADR-114-publish-a-water-type-and-an-operating-character.md),
  [ADR-079](ADR-079-rename-through-a-former-name-table-and-publish-the-operator.md),
  [ADR-147](ADR-147-hold-every-published-reservoir-name-to-the-waters-own-name.md),
  [ADR-089](ADR-089-put-reservoir-state-facts-in-their-own-csv-columns.md)

### Symbology, cartography and map interaction
Colour tables, label placement, layer order and basemaps. **Start with
ADR-008, then ADR-032 and ADR-061.**

- Colour: [ADR-008](ADR-008-one-class-break-table.md),
  [ADR-032](ADR-032-one-colour-language-per-map-across-pages.md),
  [ADR-038](ADR-038-split-the-snow-classes-and-move-to-a-scientific-colour-map.md),
  [ADR-039](ADR-039-draw-percent-full-with-a-sequential-ramp.md),
  [ADR-074](ADR-074-compare-the-week-with-the-one-before-it.md),
  [ADR-075](ADR-075-draw-the-spread-chart-rather-than-configure-it.md)
- Layers and basemaps: [ADR-033](ADR-033-open-every-map-on-the-oceans-basemap.md),
  [ADR-101](ADR-101-bound-the-basemap-chain-and-draw-the-data-without-it.md),
  [ADR-042](ADR-042-sink-the-basemaps-reference-layers-below-the-data.md),
  [ADR-061](ADR-061-reference-geometry-over-continuous-data-only.md)
- Labels and symbols: [ADR-035](ADR-035-a-label-ladder-tied-to-containment.md),
  [ADR-047](ADR-047-let-the-label-engine-place-drainage-names.md),
  [ADR-048](ADR-048-publish-the-roster-not-the-polygons.md),
  [ADR-049](ADR-049-stop-publishing-the-drainage-polygons.md)
- Views and interaction: [ADR-021](ADR-021-snow-telemetry-goes-on-a-view-of-its-own.md),
  [ADR-023](ADR-023-fill-the-empty-drainage-areas.md),
  [ADR-029](ADR-029-the-table-narrows-where-the-map-dims.md),
  [ADR-040](ADR-040-open-the-snow-map-on-the-season-peak.md),
  [ADR-121](ADR-121-keep-the-finished-snow-season-and-open-the-new-one-honestly.md),
  [ADR-086](ADR-086-open-the-place-chooser-from-every-page-header.md),
  [ADR-148](ADR-148-put-river-flow-in-the-page-menu-and-the-bar.md),
  [ADR-120](ADR-120-ask-where-to-start-before-loading-the-map.md),
  [ADR-123](ADR-123-draw-ten-years-of-drought-on-the-drought-page.md),
  [ADR-130](ADR-130-give-precipitation-its-own-page.md),
  [ADR-131](ADR-131-map-recent-precipitation-by-drainage-area-in-the-snow-colours.md),
  [ADR-132](ADR-132-draw-storage-charts-when-they-near-the-screen.md),
  [ADR-133](ADR-133-serve-atkinson-hyperlegible-next-from-this-site.md),
  [ADR-142](ADR-142-show-the-weeks-change-in-mountain-soil-moisture.md),
  [ADR-151](ADR-151-keep-reader-context-with-the-current-figures.md),
  [ADR-153](ADR-153-state-the-maps-storage-against-normal-and-subtotal-the-filtered-rows.md)
- Superseded, read only for history: ADR-007, ADR-016, ADR-022, ADR-025,
  ADR-027, ADR-028, ADR-030, ADR-043, ADR-054
- Current architecture: [`docs/architecture/frontend.md`](../architecture/frontend.md)

### Credentials and third-party services
**Start with ADR-004.**

- Current: [ADR-004](ADR-004-no-api-key-and-refuse-credential-challenges.md),
  [ADR-098](ADR-098-use-a-pipeline-only-key-for-the-usgs-ogc-service.md)
- Superseded, read only for history: ADR-080

## Every record, in order

| | Decision | Status |
|---|---|---|
| [ADR-001](ADR-001-adopt-a-build-step.md) | Adopt a build step, retiring the zero-build constraint | Accepted |
| [ADR-002](ADR-002-data-is-copied-never-bundled.md) | Runtime data is copied into the published output, never bundled | Accepted; ADR-051 replaces its `no-store` fetch with revalidation and keeps its freshness guarantee |
| [ADR-003](ADR-003-capacity-from-the-national-inventory-of-dams.md) | Take reservoir capacity from the National Inventory of Dams | Accepted; ADR-070 prefers the operator's own figure where there is one, ADR-110 (which superseded ADR-099) admits a reservoir the inventory has no record of |
| [ADR-004](ADR-004-no-api-key-and-refuse-credential-challenges.md) | Run the ArcGIS map without an API key, and refuse credential challenges | Accepted; narrowed by ADR-098 for pipeline-only source credentials |
| [ADR-005](ADR-005-commit-generalized-watershed-boundaries.md) | Commit one generalized watershed boundary file | Superseded by ADR-037 |
| [ADR-006](ADR-006-simplified-technical-english.md) | Write all visible text in Simplified Technical English | Accepted |
| [ADR-007](ADR-007-two-rendering-engines.md) | Keep two rendering engines, and keep the old pages live | Superseded by ADR-016 |
| [ADR-008](ADR-008-one-class-break-table.md) | One class-break table is the single source of truth for colour | Accepted |
| [ADR-009](ADR-009-geography-is-drainage-areas-that-touch-utah.md) | The dashboard's geography is drainage areas that intersect Utah | Superseded by ADR-010 |
| [ADR-010](ADR-010-colorado-and-great-basin-systems-only.md) | Narrow the geography to the Colorado and Great Basin systems | Accepted |
| [ADR-011](ADR-011-separate-location-scope-from-lake-powell.md) | Separate reservoir location from Lake Powell inclusion | Superseded by ADR-013; its weekly-card scope line by ADR-149 |
| [ADR-012](ADR-012-build-phase-2-beside-production.md) | Build the Phase 2 shell beside the production pages | Superseded by ADR-019 |
| [ADR-013](ADR-013-count-reservoirs-whose-waterbody-intersects-utah.md) | Count reservoirs whose waterbody intersects Utah | Accepted; reader-facing consequence narrowed by ADR-087 |
| [ADR-014](ADR-014-use-the-ugrc-utah-state-boundary.md) | Use the maintained UGRC Utah state boundary | Superseded by ADR-067 |
| [ADR-015](ADR-015-confirm-a-dam-by-position-before-name.md) | Confirm a reservoir's dam by position before name | Accepted; ADR-110 (which superseded ADR-099) accepts the operator's own location where there is no record to confirm against |
| [ADR-016](ADR-016-arcgis-is-the-primary-application.md) | Make ArcGIS the primary application and keep legacy pages for comparison | Superseded by ADR-019 |
| [ADR-017](ADR-017-map-geography-comes-from-the-drainage-areas.md) | The map's geography is derived from the drainage areas | Accepted; narrowed by ADR-063 |
| [ADR-018](ADR-018-reference-data-ships-as-one-versioned-export.md) | Capacity and geography ship as one versioned reference export | Accepted; amended by ADR-048 |
| [ADR-019](ADR-019-cut-over-the-root-and-chain-refresh-deploys.md) | Put ArcGIS 5.1 at the root and deploy successful refreshes | Superseded by ADR-031 |
| [ADR-020](ADR-020-every-published-reservoir-is-reachable.md) | Every published reservoir is reachable from the map | Accepted |
| [ADR-021](ADR-021-snow-telemetry-goes-on-a-view-of-its-own.md) | Snow telemetry goes on a view of its own | Accepted |
| [ADR-022](ADR-022-scale-the-reservoir-symbols-with-the-view.md) | Scale the reservoir symbols with the view | Superseded by ADR-025 |
| [ADR-023](ADR-023-fill-the-empty-drainage-areas.md) | Add reviewed sites to the empty drainage areas | Accepted |
| [ADR-024](ADR-024-use-full-resolution-watersheds-for-snow-sites.md) | Use full-resolution watersheds for snow sites | Accepted |
| [ADR-025](ADR-025-keep-map-symbols-fixed-and-label-each-drainage-area-once.md) | Keep map symbols fixed and label each drainage area once | Superseded by ADR-027 |
| [ADR-026](ADR-026-quote-machine-identifiers-in-api-documentation.md) | Quote machine identifiers in API documentation | Accepted |
| [ADR-027](ADR-027-use-css-pixels-for-map-symbols-and-opening-labels.md) | Use CSS pixels for map symbols and opening labels | Superseded by ADR-030 |
| [ADR-028](ADR-028-use-equal-bands-and-a-colorblind-safe-ramp.md) | Use equal storage bands and a colorblind-safe ramp | Superseded by ADR-039 (the bands stand; the ramp does not) |
| [ADR-029](ADR-029-the-table-narrows-where-the-map-dims.md) | The table narrows where the map dims | Accepted |
| [ADR-030](ADR-030-draw-drainage-area-names-below-reservoirs.md) | Draw drainage-area names below reservoir symbols | Superseded by ADR-047 |
| [ADR-031](ADR-031-retire-comparison-implementations-and-redirect-their-urls.md) | Retire comparison implementations and redirect their URLs | Accepted |
| [ADR-032](ADR-032-one-colour-language-per-map-across-pages.md) | One colour language per map, enforced across pages | Accepted |
| [ADR-033](ADR-033-open-every-map-on-the-oceans-basemap.md) | Open every map on the Oceans basemap | Accepted |
| [ADR-034](ADR-034-hosted-boundary-layers-with-a-deadline.md) | Take state and county boundaries from hosted services, against a deadline | Accepted; narrowed by ADR-073 |
| [ADR-035](ADR-035-a-label-ladder-tied-to-containment.md) | A label ladder tied to containment, shared with the symbols | Accepted |
| [ADR-036](ADR-036-accessibility-is-a-gate-and-a-measured-content-policy.md) | Make accessibility a gate, and write the content policy from measurement | Accepted |
| [ADR-037](ADR-037-refetch-the-boundaries-at-the-resolution-the-source-stops-adding.md) | Refetch the drainage boundaries at the resolution the source stops adding detail | Accepted |
| [ADR-038](ADR-038-split-the-snow-classes-and-move-to-a-scientific-colour-map.md) | Split the bottom snow class, and take the ramp from a scientific colour map | Accepted |
| [ADR-039](ADR-039-draw-percent-full-with-a-sequential-ramp.md) | Draw percent full with a sequential ramp, and free the ring from it | Accepted |
| [ADR-040](ADR-040-open-the-snow-map-on-the-season-peak.md) | Open the snow map on the season's peak snow | Accepted; amended by ADR-121 |
| [ADR-041](ADR-041-let-the-reader-choose-the-comparison-period.md) | Let the reader choose the comparison period, and open on the standard one | Accepted; narrowed by ADR-083 |
| [ADR-042](ADR-042-sink-the-basemaps-reference-layers-below-the-data.md) | Sink the basemap's reference layers below this project's data | Accepted; scope refined by ADR-061 |
| [ADR-043](ADR-043-shade-thematic-fills-from-above-with-a-no-key-hillshade.md) | Shade thematic fills from above, with a hillshade that needs no key | Superseded by ADR-054 |
| [ADR-044](ADR-044-the-view-envelope-is-the-views-own.md) | The zoom envelope belongs to the view, not to the frozen module | Accepted |
| [ADR-045](ADR-045-name-the-site-for-the-water-and-each-page-for-its-subject.md) | Name the site for the water, and each page for its own subject | Accepted |
| [ADR-046](ADR-046-never-subtract-shares-with-different-denominators.md) | Never subtract two shares with different denominators | Accepted |
| [ADR-047](ADR-047-let-the-label-engine-place-drainage-names.md) | Let the label engine place the drainage-area names | Accepted |
| [ADR-048](ADR-048-publish-the-roster-not-the-polygons.md) | Publish the drainage roster, not the drainage polygons | Accepted |
| [ADR-049](ADR-049-stop-publishing-the-drainage-polygons.md) | Stop publishing the drainage polygons | Accepted |
| [ADR-050](ADR-050-the-drawn-level-is-the-scopes-not-the-views.md) | The drawn level is the scope's, not the view's | Accepted |
| [ADR-051](ADR-051-revalidate-do-not-refetch.md) | Revalidate, do not refetch | Accepted |
| [ADR-052](ADR-052-write-the-snow-calendar-once.md) | Write the snow calendar once | Accepted |
| [ADR-053](ADR-053-scope-the-west-by-drainage-not-longitude.md) | Scope the west by where the water goes, not by longitude | Accepted |
| [ADR-054](ADR-054-make-the-terrain-the-ground-under-the-drought-classes.md) | Make the terrain the ground under the drought classes | Superseded by ADR-061 |
| [ADR-055](ADR-055-measure-area-geodesically-and-keep-the-sampler-spherical.md) | Measure area geodesically, and keep the sampler spherical | Accepted |
| [ADR-056](ADR-056-withdraw-a-reading-that-belongs-to-another-season.md) | Withdraw a reading that belongs to another season | Accepted |
| [ADR-057](ADR-057-a-dam-identifier-names-a-project-not-a-structure.md) | A dam identifier names a project, not a structure | Accepted |
| [ADR-058](ADR-058-assign-the-county-from-the-water-not-the-dam.md) | Assign the county from the water, not the dam | Accepted; amended by ADR-076 |
| [ADR-059](ADR-059-not-measured-is-not-no-drought.md) | Not measured is not no drought | Accepted |
| [ADR-060](ADR-060-three-questions-about-a-state.md) | Three questions about a state | Accepted |
| [ADR-061](ADR-061-reference-geometry-over-continuous-data-only.md) | Reference geometry may sit over continuous data, never over discrete | Accepted |
| [ADR-062](ADR-062-admit-lake-mead-and-generalize-the-dominant-reservoir-control.md) | Admit Lake Mead, and generalize the dominant-reservoir control | Accepted |
| [ADR-063](ADR-063-draw-the-west-and-open-on-the-roster.md) | Draw the whole west, and open on the areas that hold reservoirs | Accepted; roster/opening coupling narrowed by ADR-068 |
| [ADR-064](ADR-064-offer-two-levels-and-let-the-reader-choose.md) | Offer two hydrologic levels, and let the reader choose | Accepted |
| [ADR-065](ADR-065-the-ceiling-is-the-largest-figure-the-record-holds.md) | The ceiling is the largest figure the record holds, plus a surcharge | Accepted |
| [ADR-066](ADR-066-a-reservoir-is-keyed-by-its-station-not-its-name.md) | A reservoir is keyed by its station, not by its name | Accepted |
| [ADR-067](ADR-067-retire-the-state-mask.md) | Retire the state mask, and stop publishing the state boundary | Accepted |
| [ADR-068](ADR-068-move-the-roster-scope-west-and-decouple-the-opening-box.md) | Move the roster scope west, and decouple the opening box from it | Accepted; the clause keeping `MAP_BOUNDS` as the opening box superseded by ADR-105 |
| [ADR-069](ADR-069-deduplicate-reservoirs-by-dam-identity.md) | Deduplicate reservoirs by dam identity | Accepted |
| [ADR-070](ADR-070-the-operators-own-full-level-is-the-denominator.md) | Where the operator publishes a full level, that is the denominator | Accepted; narrows ADR-003's implementation, not its reasoning |
| [ADR-071](ADR-071-one-drainage-area-control-to-a-page.md) | One drainage-area control to a page | Superseded by ADR-084 |
| [ADR-072](ADR-072-divide-by-a-figure-the-water-has-not-been-seen-above.md) | Divide by a figure the water has not been seen above | Accepted; narrows ADR-003's implementation, not its reasoning |
| [ADR-073](ADR-073-draw-the-regions-too-and-read-them-from-their-own-publisher.md) | Draw the regions too, and read them from their own publisher | Accepted; extends ADR-064 to a third level |
| [ADR-074](ADR-074-compare-the-week-with-the-one-before-it.md) | Compare the week with the one before it | Accepted; narrows ADR-063's one-archive decision |
| [ADR-075](ADR-075-draw-the-spread-chart-rather-than-configure-it.md) | Draw the spread chart rather than configure it | Accepted |
| [ADR-076](ADR-076-nest-the-place-menus-and-let-the-heading-carry-the-state.md) | Nest the place menus and let the heading carry the state | Accepted; amends ADR-058's reader-facing-label clause |
| [ADR-077](ADR-077-publish-what-drains-to-a-reservoir-as-an-upstream-set.md) | Publish what drains to a reservoir as an unordered upstream set | Accepted; precomputed against NLDI, keyed per ADR-066, geometry never published |
| [ADR-078](ADR-078-every-water-this-site-measures-is-a-reservoir.md) | Every water this site measures is a reservoir | Superseded by ADR-112 |
| [ADR-079](ADR-079-rename-through-a-former-name-table-and-publish-the-operator.md) | Rename through a former-name table, and publish the operator | Accepted; 26 provider names normalized, old spellings resolve forever, operator searchable |
| [ADR-080](ADR-080-build-the-usgs-provider-against-the-keyless-legacy-service-now.md) | Build the USGS provider against the keyless legacy service now | Superseded by ADR-098 |
| [ADR-081](ADR-081-divide-snows-summed-water-by-summed-normals-once.md) | Divide snow's summed water by summed normals, once, and floor the curve's denominator at the drawing | Accepted; supersedes the snow rollups' mean of ratios, adds a method version to `snowpack.json` |
| [ADR-082](ADR-082-publish-a-drought-severity-and-coverage-index.md) | Publish a Drought Severity and Coverage Index over measured land | Accepted; derived client-side from published shares, thinly measured areas marked never dropped |
| [ADR-083](ADR-083-anchor-the-monthly-normal-window-once-per-chart.md) | Anchor the monthly normal window once per chart, not once per month | Accepted; narrows ADR-041's per-month rule for the live twelve-month line, no version bump |
| [ADR-084](ADR-084-two-place-menus-to-a-page.md) | Two place menus to a page: Where (state, county) and Drainage area (across levels) | Superseded by ADR-095 |
| [ADR-085](ADR-085-gate-snows-drainage-rows-to-the-drawn-tier.md) | Gate snow's drainage rows to the drawn tier and coarser | Accepted; coarser-row presentation superseded by ADR-094, publishability gate retained |
| [ADR-086](ADR-086-open-the-place-chooser-from-every-page-header.md) | Open the place chooser from every page header | Accepted |
| [ADR-087](ADR-087-retire-the-utah-reservoir-scope.md) | Retire the Utah reservoir scope | Accepted; browser-readiness compatibility clause superseded by ADR-090 |
| [ADR-088](ADR-088-offer-huc-8-on-drought-first.md) | Offer HUC-8 on drought first | Accepted; its across-level drought menu presentation is superseded by ADR-091; extended to storage and snow by ADR-103 |
| [ADR-089](ADR-089-put-reservoir-state-facts-in-their-own-csv-columns.md) | Put reservoir state facts in their own CSV columns | Accepted |
| [ADR-090](ADR-090-remove-retired-readiness-fields-with-the-controls.md) | Remove retired readiness fields with their controls | Accepted; supersedes one clause of ADR-087 |
| [ADR-091](ADR-091-order-drought-place-filters-from-state-to-area.md) | Order drought place filters from state to area | Accepted; map-options grouping superseded by ADR-092 |
| [ADR-092](ADR-092-separate-drought-place-controls-from-presentation-controls.md) | Separate drought place controls from presentation controls | Accepted; layer-control placement superseded by ADR-093 |
| [ADR-093](ADR-093-align-drought-layer-actions-and-summary-cards.md) | Align drought layer actions and summary cards | Accepted; supersedes ADR-092 only for layer-control placement |
| [ADR-094](ADR-094-order-snowpack-place-controls-and-separate-site-options.md) | Order Snowpack place controls and separate site options | Accepted; supersedes ADR-084's snow presentation and ADR-085's coarser rows; where Site options sits superseded by ADR-179 |
| [ADR-095](ADR-095-order-storage-map-place-filters-from-state-to-area.md) | Order Storage map place filters from state to area | Accepted; supersedes ADR-084 for the Storage map; amended by ADR-153 (a subtotal for the filtered rows beside the unchanged total) |
| [ADR-096](ADR-096-publish-point-location-without-publishing-new-geography.md) | Publish point location without publishing new geography | Accepted; HUC path from payload rosters, visible table rows exported as WGS84 points |
| [ADR-097](ADR-097-filter-snow-by-the-committed-upstream-set.md) | Filter snow by the committed upstream set | Accepted; extends ADR-077 and keeps ADR-081's estimator |
| [ADR-098](ADR-098-use-a-pipeline-only-key-for-the-usgs-ogc-service.md) | Use a pipeline-only key for the USGS OGC service | Accepted; supersedes ADR-080 and narrows ADR-004 |
| [ADR-099](ADR-099-admit-an-operator-measured-reservoir-with-no-dam-inventory-record.md) | Admit an operator-measured reservoir with no dam inventory record | Superseded by ADR-110 |
| [ADR-100](ADR-100-a-sub-daily-providers-day-is-its-last-reading.md) | A sub-daily provider's day is its last reading | Accepted; no method version bump, the method is unchanged and the code now performs it |
| [ADR-101](ADR-101-bound-the-basemap-chain-and-draw-the-data-without-it.md) | Bound the basemap chain, and draw the data without it | Accepted; the chain gets one 15s budget, an exhausted budget draws the reservoirs on a plain background |
| [ADR-102](ADR-102-admit-the-army-corps-of-engineers-as-a-provider.md) | Admit the Army Corps of Engineers as a provider | Accepted; amended by ADR-155 (which offices are read); eighth provider, the Columbia Basin under the `NWDP` office, republished and forecast series refused |
| [ADR-103](ADR-103-offer-huc-8-on-every-surface.md) | Offer HUC-8 on every surface | Accepted; extends ADR-088 to storage and snow, every record carries its own `huc8` |
| [ADR-104](ADR-104-admit-lake-pleasant-from-the-central-arizona-projects-endpoint.md) | Admit Lake Pleasant from the Central Arizona Project's endpoint | Accepted; ninth provider, one current record a day grown in the dense-history cache, inventory denominator with the operator's percentage recorded as a finding |
| [ADR-105](ADR-105-open-on-the-areas-the-map-draws.md) | Open on the areas the map draws, not on the box saved links resolve to | Accepted |
| [ADR-106](ADR-106-confirm-a-point-by-dam-position-and-never-by-a-dams-name.md) | Confirm a published point by dam position, and never take a dam's name for the water's | Accepted; sixth source in point review, four rows settled, Scofield's wrong coordinate stated rather than hidden |
| [ADR-107](ADR-107-publish-scofield-at-its-reviewed-waterbody-point.md) | Publish Scofield at its reviewed waterbody point | Superseded by ADR-109 |
| [ADR-108](ADR-108-apply-reviewed-waterbody-points-without-refreshing-readings.md) | Apply six reviewed waterbody points without refreshing readings | Accepted; separate outlet points retained |
| [ADR-109](ADR-109-remove-scofields-rejected-dam-point.md) | Remove Scofield’s rejected dam point and withhold its unreviewed upstream trace | Accepted |
| [ADR-110](ADR-110-accept-reviewed-water-reports-without-a-dam-inventory-record.md) | Accept reviewed water reports without a dam inventory record | Accepted; supersedes ADR-099 and qualifies ADR-003 and ADR-015 |
| [ADR-111](ADR-111-use-the-current-operating-limit-as-full.md) | Use the current operating limit as full | Accepted; qualifies ADR-070 and requires dated capacity versions before denominator changes |
| [ADR-112](ADR-112-publish-terminal-lakes-as-a-separate-water-type.md) | Publish terminal lakes as a separate water type | Accepted; supersedes ADR-078 |
| [ADR-113](ADR-113-withhold-a-reservoir-whose-full-levels-cannot-be-reconciled.md) | Withhold a reservoir whose full levels cannot be reconciled | Accepted; qualifies ADR-070, ADR-072 and ADR-111; Leroy Anderson is the first case |
| [ADR-114](ADR-114-publish-a-water-type-and-an-operating-character.md) | Publish a water type and an operating character | Accepted; extends ADR-112 and qualifies ADR-072 and ADR-111; labels first, each numeric consequence its own decision |
| [ADR-115](ADR-115-state-a-reviewed-hold-where-the-reservoir-used-to-be.md) | State a reviewed hold where the reservoir used to be | Accepted; extends ADR-056 and qualifies ADR-020; a hold is a four-field notice, never a measurement |
| [ADR-116](ADR-116-exclude-a-reviewed-reading-and-never-repair-one.md) | Exclude a reviewed reading, and never repair one | Accepted; extends ADR-072's no-repair rule; five readings named across four withheld California stations, the issues stay open; issue closure amended by ADR-152 |
| [ADR-117](ADR-117-close-the-scope-at-version-1-0-0.md) | Close the scope at version 1.0.0 | Superseded by ADR-124 for the bounded pilot; versioning, release approval and other scope limits retained; ADR-123 brings the drought time series and ADR-125 precipitation back into scope |
| [ADR-118](ADR-118-publish-terminal-lakes-from-their-own-roster-and-payload.md) | Publish terminal lakes from their own roster and payload | Accepted; implements ADR-112 and extends ADR-056 and ADR-098; Walker Lake is the first lake, generated and not yet shown |
| [ADR-119](ADR-119-show-terminal-lakes-on-their-own-page.md) | Show terminal lakes on their own page | Accepted; extends ADR-118 and ADR-045; reached from the methods and data pages (ADR-166 superseded that clause and added the page menu and the bar) |
| [ADR-120](ADR-120-ask-where-to-start-before-loading-the-map.md) | Ask where to start before loading the map | Accepted; extends ADR-086; the storage map fetches the map SDK only after the first-visit question closes without a choice |
| [ADR-121](ADR-121-keep-the-finished-snow-season-and-open-the-new-one-honestly.md) | Keep the finished snow season, and open the new one honestly | Accepted; amends ADR-040; one denominator floor for the map and the peak, a write-once archive per water year, and a season choice |
| [ADR-122](ADR-122-measure-drought-from-the-monitors-full-resolution-archive.md) | Measure drought from the monitor's full-resolution archive, back ten years | Accepted; method `drought-coverage-3`; the weekly run never measures the simplified download; the archives hold a decade |
| [ADR-123](ADR-123-draw-ten-years-of-drought-on-the-drought-page.md) | Draw ten years of drought on the drought page | Accepted; extends ADR-117's scope at the maintainer's request; fetched only when its cards come near the screen |
| [ADR-124](ADR-124-bound-recent-conditions-to-a-static-data-pilot.md) | Bound recent conditions to a static-data pilot | Accepted; scheduled Utah pilot with static outputs, existing USGS access and isolated R2 storage; implementation pending |
| [ADR-125](ADR-125-measure-precipitation-at-the-snow-stations-against-a-fixed-history.md) | Measure precipitation at the snow stations against a fixed history | Accepted; the record ADR-117 asks for to bring a new measured element into scope; keeps ADR-081's denominator floor; its placement on the snow page superseded by ADR-130 |
| [ADR-126](ADR-126-key-a-withdrawal-notice-by-its-station.md) | Key a withdrawal notice by its station | Accepted; extends ADR-056 and ADR-066; the notice gains `source_station_id`, an optional field with no schema bump, and an older notice falls back to its name for one run |
| [ADR-127](ADR-127-state-what-is-above-a-reservoir-as-stored-water.md) | State what is above a reservoir as stored water | Accepted; applies `rollupOfScoped` to the ADR-077 upstream set; replaces the reservoir page's chips with basin groups and rows |
| [ADR-128](ADR-128-publish-compact-story-views-for-embedding.md) | Publish compact story views for embedding | Accepted; one entry page, three views, a theme that never persists, a view that fits its frame; computes nothing new (ADR-117's scope) |
| [ADR-129](ADR-129-total-the-latest-storm-from-the-accumulated-precipitation.md) | Total the latest storm from the accumulated precipitation | Accepted; 1-, 3- and 7-day totals on the precipitation card; uses ADR-125's set day but not its fixed set; a falling accumulation is left out, never clipped |
| [ADR-130](ADR-130-merge-saved-gauge-reviews-with-explicit-replacement.md) | Merge saved gauge reviews with explicit replacement | Accepted; an offline importer previews the diff and writes only with `--apply`. Two branches took this number; both records keep it because accepted records cite them (ADR-135) |
| [ADR-130](ADR-130-give-precipitation-its-own-page.md) | Give precipitation its own page | Accepted; supersedes ADR-125's placement on the snow page; `snow.html` is the snowpack page again at the same address |
| [ADR-131](ADR-131-map-recent-precipitation-by-drainage-area-in-the-snow-colours.md) | Map recent precipitation by drainage area, in the snow map's colours | Accepted; area mean of stations with a total, held to the snow floor; one set of breaks for 1, 3 and 7 days; the NWS scale was refused |
| [ADR-132](ADR-132-draw-storage-charts-when-they-near-the-screen.md) | Draw the storage charts when they near the screen | Accepted; five chart states in readiness; charts are rebuilt, not reused |
| [ADR-133](ADR-133-serve-atkinson-hyperlegible-next-from-this-site.md) | Serve Atkinson Hyperlegible Next from this site | Accepted; one 34 KB Latin variable file, `font-display: swap`, no preload, one `--app-font` token |
| [ADR-134](ADR-134-state-storage-gained-since-each-reservoirs-recent-low.md) | State storage gained since each reservoir's recent low | Accepted; each daily reservoir's own lowest reading in 120 days, ties to the latest date; null for monthly, late or gappy records; totals say "N of M daily reservoirs"; no version moves |
| [ADR-135](ADR-135-publish-a-reservoir-level-only-above-a-reviewed-datum.md) | Publish a reservoir level only above a reviewed datum | Accepted; the record ADR-117 asks for; Lake Powell above NGVD 1929, Lake Mead above Reclamation's Hoover Dam powerhouse datum; optional `elevation` block with no schema bump, history in `elevation_history.json`; reference-level presentation amended by ADR-151 |
| [ADR-136](ADR-136-publish-daily-flow-at-four-rivers-toward-lake-powell.md) | Publish daily flow at four rivers toward Lake Powell | Accepted, reader-surface clause superseded by ADR-148; four shaped Utah gauges as daily mean flow with no normal, rank or total; tiers directed 2026-10-27 pending formal ruling; own roster, payload and page |
| [ADR-137](ADR-137-treat-a-published-reservoir-or-ten-percent-storage-as-shaped-and-propose-gauge-names.md) | Treat a published reservoir or ten percent storage as shaped, and propose gauge names | Accepted; a published reservoir in the basin shapes the gauge, storage under 10% of a year's flow with none is natural; adds proposed display names to the worksheet; renames nothing published |
| [ADR-138](ADR-138-split-the-shaped-tier-add-reference-evidence-and-widen-the-bulk-queue.md) | Split the shaped tier, add reference evidence, and widen the bulk queue | Accepted; extends ADR-137 and ADR-130; Shaped by reservoirs and Reduced by diversions, GAGES-II, NRCS adjustment and canal site type columns, an accepted display name, small-storage natural and shaped-by-reservoirs both bulk when nothing else is in doubt |
| [ADR-139](ADR-139-review-each-reservoirs-vertical-datum-before-publishing-an-elevation.md) | Review each reservoir's vertical datum before publishing an elevation | Accepted; `tools/build_datum_review.py` writes `datum-review.csv`; a suggestion needs a Reclamation statement or two agreeing USGS locations, and the reviewer's ruling is the gate |
| [ADR-141](ADR-141-publish-a-share-page-and-a-daily-picture-for-a-reservoir-link.md) | Publish a share page and a daily picture for a reservoir link | Superseded by ADR-154 for share pages and capture; reviewed-level frame retained |
| [ADR-142](ADR-142-show-the-weeks-change-in-mountain-soil-moisture.md) | Show the week's change in mountain soil moisture | Accepted, list split four wetter and four drier by the 2026-10-31 update; seven-day change in points at the snow stations, mean of 2 (or 4), 8 and 20 in, frozen readings dropped, snow floor per area; a "Rain \| Soil moisture" switch on the precipitation map, carried in the link as `layer=soil`; percent of median is phase 2; list presentation amended by ADR-151 |
| [ADR-144](ADR-144-compare-natural-river-gauges-with-the-surveys-day-of-year-percentiles.md) | Compare natural river gauges with the survey's day-of-year percentiles | Accepted, amended by ADR-145; extends ADR-136 and ADR-137; three natural gauges compared with the U.S. Geological Survey Statistics API's approved day-of-year 10th-90th percentiles in WaterWatch's five classes, 30 years per day or no comparison; committed `river_normals.json` read by the daily refresh; `rivers.json` structure version 2; Middle Fork Beaver Creek held out at 22 years; shaped gauges unchanged |
| [ADR-145](ADR-145-compare-river-gauges-above-ten-years-shorten-two-names-and-round-the-page.md) | Compare river gauges above ten years, shorten two names, and round the page | Accepted; amends ADR-144; compare a date with more than 10 approved years, `short_record` true under 30 and said beside the comparison, `ten_years_or_fewer` replaces `fewer_than_30_years`; `rivers.json` structure version 3; Middle Fork Beaver Creek near Lonetree admitted at 22 years; "Mill Creek near Moab" and "South Creek near Monticello"; the reading and normal range at three significant figures on the rivers page |
| [ADR-146](ADR-146-keep-river-flow-and-soil-moisture-change-day-by-day.md) | Keep river flow and the soil-moisture change day by day | Accepted; extends ADR-136 and ADR-142; `river_history.json` (daily flow, status, qualifiers, class) and `soil_moisture_history.json` (published change per drainage area per date) in the `elevation_history.json` layout; merge by date, nothing deleted; no payload changes |
| [ADR-147](ADR-147-hold-every-published-reservoir-name-to-the-waters-own-name.md) | Hold every published reservoir name to the water's own name | Accepted; extends ADR-079; eighteen more roster names renamed with fifteen former names added; a test refuses provider text in any roster name, with an allow list and a held list |
| [ADR-148](ADR-148-put-river-flow-in-the-page-menu-and-the-bar.md) | Put river flow in the page menu and the bar | Accepted; supersedes ADR-136's reader-surface clause; a seventh `PAGES` entry between Drought and Methods, not in the first-visit chooser; page-link buttons show icons alone from 64rem to 72rem, the river flow button to 75rem |
| [ADR-149](ADR-149-let-the-weekly-storage-figures-follow-every-filter.md) | Let the weekly storage figures follow every filter | Accepted; supersedes the ADR-011 scope-versus-filter line for the storage charts' weekly card; its storage figures follow the state, county, search, reporting and storage-class filters as well as both switches and the drainage area; snow and drought stay whole-region; the scope line says "N of M" |
| [ADR-150](ADR-150-read-the-daily-series-before-calling-a-station-quiet-or-a-high-a-spike.md) | Read the daily series before calling a station quiet or a high a spike | Accepted; extends ADR-116; the California audit screens the daily series where the monthly one is silent, a monthly high the daily reading confirms is not a spike, and the refresh reports a record high above the full level or a record low far below its neighbours, removing nothing; ADR-148 and ADR-149 are other records |
| [ADR-151](ADR-151-keep-reader-context-with-the-current-figures.md) | Keep reader context with the current figures | Accepted; current snow place sentence, regional weekly headings, reviewed reservoir lead and share context, split soil lists, precipitation reference and reporter guide; amends ADR-135 and ADR-142 presentation only |
| [ADR-152](ADR-152-close-a-provider-issue-whose-every-reading-is-a-mechanical-error.md) | Close a provider issue whose every reading is a mechanical error | Accepted; amends ADR-116's "the issues stay open"; zero, power-of-ten shift, one digit dropped or added, or same-day exchange, re-checked unchanged at the provider; exclusions unchanged; #44, #105, #108, #109, #110 and #111 closed, eight issues stay open |
| [ADR-153](ADR-153-state-the-maps-storage-against-normal-and-subtotal-the-filtered-rows.md) | State the map's storage against normal, and subtotal the filtered rows | Accepted; amends ADR-095; a "Compared with normal" tile naming its period, shared with the storage charts' sentence; Compare against changes the summary; the headline stays the wider total and a labelled subtotal covers the filtered rows; a past month has no comparison; a phone control over the map; a per-reservoir list figure, table column (`sort=normal-*`) and two appended CSV columns with GeoJSON properties |
| [ADR-154](ADR-154-keep-a-permanent-share-address-for-every-reservoir.md) | Keep a permanent share address for every reservoir | Accepted; permanent station-keyed share pages, retained withdrawal notices, storage and level frames, state/region/West cards and bounded capture |
| [ADR-155](ADR-155-audit-every-corps-office-that-publishes-storage.md) | Audit every Corps office that publishes storage | Accepted; amends ADR-102's single `NWDP` office; the audit reads `SPK`, `SPL`, `SPA` and `NWDM` too, counts the Corps' own published reservoirs as already published, reports location-id collisions across offices; Bear, Big Dry Creek and Mojave admitted, 35 more withheld with findings |
| [ADR-156](ADR-156-read-seasonal-storage-apart-from-steady-pools-and-flood-space.md) | Read seasonal storage apart from steady pools and kept-empty flood space | Accepted; extends ADR-114: flood space narrowed to detention basins, characters ruled region by region, area totals split into seasonal storage, steady pools and flood space; each reservoir's own figures unchanged |
| [ADR-157](ADR-157-divide-a-regulated-natural-lake-by-a-full-level-on-its-own-basis.md) | Divide a regulated natural lake by a full level on its series' own basis | Accepted; applies ADR-078's reservoir rule as kept by ADR-112 and ADR-114: a regulated natural lake is divided by a full level on its series' own basis, never a dam's top-few-feet figure |
| [ADR-158](ADR-158-exclude-readings-that-meet-a-mechanical-error-test-in-one-reviewed-batch.md) | Exclude readings that meet a mechanical-error test in one reviewed batch | Accepted; extends ADR-152 and ADR-116: readings that meet an ADR-152 test exactly, not in a run, are excluded in one reviewed batch per provider; spikes, runs and series disagreements stay individual |
| [ADR-159](ADR-159-publish-a-terminal-lake-by-arm-and-without-a-volume.md) | Publish a terminal lake by arm, and without a volume where none is reviewed | Accepted; extends ADR-112 and ADR-118: a terminal lake may carry arms and may omit volume; a target is a named line, never a denominator |
| [ADR-160](ADR-160-publish-storage-history-apart-from-the-summary.md) | Publish storage history apart from the summary | Accepted (2026-11-14); revisable station archives, shared current water year, on-demand backfill, lazy water-year chart and full-record CSV |
| [ADR-161](ADR-161-publish-only-reviewed-reservoir-inflow-and-release.md) | Publish only reviewed reservoir inflow and release | Accepted (2026-11-14); Powell computed inflow and Powell/Mead total release, reviewed definitions and live catalog checks; Mead inflow remains unavailable |
| [ADR-162](ADR-162-show-upstream-conditions-without-claiming-inflow.md) | Show upstream conditions without claiming inflow | Accepted (2026-11-14); station means above a reservoir, page-local upstream precipitation link and aligned daily context without a causal claim |
| [ADR-163](ADR-163-save-weekly-figures-once-and-publish-feeds.md) | Save weekly figures once and publish feeds | Accepted (2026-11-14); append-only Mountain Time weekly ledger, Atom and JSON feeds, permanent pages, picture and caption |
| [ADR-164](ADR-164-find-towns-by-their-census-place-points.md) | Find towns by their Census place points | Accepted (2026-11-14) |
| [ADR-165](ADR-165-compare-snow-water-with-earlier-seasons-at-a-fixed-set-of-sites.md) | Compare snow water with earlier seasons at a fixed set of sites | Accepted (2026-11-14); ADR-125's builder and fixed-set rule over snow water (`snow_history.json`), a lazy snow-page card that follows the page's place; keeps ADR-081's summed ratio and ADR-121's floors; moves no published snow figure |
| [ADR-166](ADR-166-offer-terminal-lakes-in-the-page-navigation.md) | Offer terminal lakes in the page navigation | Accepted (2026-11-14); keep ADR-159’s merged lake contract and add compact navigation after the second lake |
| [ADR-167](ADR-167-enforce-the-soil-percent-bound-before-averaging.md) | Enforce the soil percentage bound before averaging | Accepted (2026-11-14); reject physically impossible SMS values at ingestion while keeping existing means and coverage rules |
| [ADR-168](ADR-168-publish-every-bulk-queue-river-gauge.md) | Publish every bulk-queue river gauge | Accepted (2026-11-14); extends ADR-136, ADR-137 and ADR-138; the four worksheets' bulk `reservoir` and `natural` rows join the roster pending formal ruling (133 measured 2026-11-14), written by `tools/admit_bulk_river_gauges.py`; exclusions, waterwork names, non-reference natural rows and open name checks held |
| [ADR-169](ADR-169-compare-soil-moisture-with-each-stations-past-years.md) | Compare soil moisture with each station's past years | Accepted (2026-11-23); per-station calendar-day percentiles (`soil_normals.json`), NOAA NCEI tenths and thirds, area median class, default view of soil mode; week's change unchanged |
| [ADR-170](ADR-170-compare-each-stations-precipitation-with-its-own-past-years-on-the-map.md) | Compare each station's precipitation with its own past years on the map | Accepted (2026-11-23); NCEI ranking classes, partial records placed against their own years, areas over full records |
| [ADR-171](ADR-171-rule-the-columbia-and-snake-operating-characters.md) | Rule the Columbia and Snake operating characters | Accepted; applies ADR-156: eight Columbia and Snake navigation and power pools are steady pools, Bennington Lake is a flood-control basin, Dworshak and Willow Creek stay ordinary; `METHOD_VERSION` unchanged |
| [ADR-172](ADR-172-publish-pyramid-lake-from-its-monthly-field-readings.md) | Publish Pyramid Lake from its monthly field readings | Accepted; extends ADR-112, ADR-118 and ADR-159: a monthly lake is one site's level from the survey's field readings, late after 45 days |
| [ADR-173](ADR-173-keep-a-month-end-record-on-time-when-its-fetch-fails.md) | Keep a month-end record on time when its fetch fails | Proposed; extends ADR-056: a carried monthly record is late only past its own `stale_after_days`; a carried daily record is late at once |
| [ADR-174](ADR-174-count-river-gauges-on-the-rivers-share-picture.md) | Count river gauges on the rivers share picture | Accepted (2026-11-23); extends ADR-154 and ADR-168; the rivers picture gives the newest reading date and counts by group and flow class, not one line per gauge |
| [ADR-175](ADR-175-show-river-gauges-with-dams-upstream-as-flow-only.md) | Show river gauges with dams upstream as flow only | Accepted (2026-11-23); extends ADR-168 and ADR-137: an unruled review row with water stored upstream (a published reservoir, or a dam with storage that is not only a dam near the gauge) is published `shaped`, with no 1991-2020 record required; reference-class natural, diversion and check rows stay in review |
| [ADR-176](ADR-176-correct-the-weekly-snow-percent-and-announce-it.md) | Correct the weekly snow percent and announce it | Accepted (2026-12-15); extends ADR-081 and ADR-163: the weekly figures use the snowpack page's summed ratio and floor; five saved weeks are recomputed from their own captured payloads, each with a note that quotes the first figures |
| [ADR-177](ADR-177-count-californias-own-snow-sensors-beside-the-federal-sites.md) | Count California's own snow sensors beside the federal sites | Accepted (2026-12-15); extends ADR-021, ADR-024 and ADR-117: 60 reviewed state sensors from the same federal service join the snow sites, each site says what it measures, the estimator stays and finished files are not rebuilt |
| [ADR-178](ADR-178-map-the-river-gauges-and-open-one-card-at-a-time.md) | Map the river gauges and open one card at a time | Accepted (2026-12-22); extends ADR-136, ADR-144, ADR-145 and ADR-168: a map, one card and three tables replace a card per gauge; late readings are kept apart and dated, and take no class colour |
| [ADR-179](ADR-179-put-the-figures-and-the-map-ahead-of-the-controls.md) | Put the figures and the map ahead of the controls | Accepted (2026-12-22); extends ADR-093, ADR-094, ADR-153 and ADR-156: one compact place row, then the figures and the map; Site options moves to the table it narrows; the storage summary gives a seven-day change of the same waters as its headline |
| [ADR-180](ADR-180-name-every-page-in-the-header-and-fold-the-panels-notes.md) | Name every page in the header, and fold the panel's notes | Proposed (2026-12-25); extends ADR-148, ADR-166 and ADR-179: the header lists every page in words and marks the current one, no longer names the SDK, and the storage summary's two notes become closed disclosures |
| [ADR-181](ADR-181-read-a-silent-snow-site-between-its-own-values.md) | Read a silent snow site between its own values | Proposed (2026-12-26); extends ADR-165: a site with no value on a day is read on a straight line between its own values, so the season line stays whole; at most one site in ten is filled on a day; no headline figure moves; qualifies ADR-116 for this line only |
| [ADR-182](ADR-182-open-the-front-page-on-mountain-snow-in-winter.md) | Open the front page on mountain snow in winter | Proposed (2026-12-27); extends ADR-153 and ADR-179: from December through April the storage summary opens on the snow page's percent of normal, seven-day change and history rank, from a small file the build writes |

## Relationship to the historical journal

[`docs/history/modernization-2026.md`](../history/modernization-2026.md) is a
journal: it changed as phases landed, and it records measurements, spikes and
things noticed while testing. These records are the opposite — each one is
fixed at the moment of decision. Where the two overlap, the journal is the
narrative and the record is the decision. Neither is current architecture;
that is [`docs/architecture/`](../architecture/README.md).
