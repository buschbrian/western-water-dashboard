import { drainageCodeAtLevel } from "./data/huc";
import "@esri/calcite-components/main.css";
import { setAssetPath as setCalciteAssetPath } from "@esri/calcite-components";

import { loadDrainageScope, loadOfferedLevels } from "./data/boundaries";
import { loadReservoirs } from "./data/load";
import { downloadCsv, downloadText } from "./data/download";
import { loadUpstreamIndex } from "./data/load";
import { hydrologicPath, type HydrologicRosters } from "./data/hydrologic-path";
import type { UpstreamIndex } from "./types";
import {
  overviewCsvFilename,
  reservoirGeoJsonFilename,
  reservoirCsvFilename,
  reservoirHistoryCsv,
  tableCsv,
  tableGeoJson
} from "./data/export";
import {
  monthKeys, monthLabel, monthPercent, monthlyRollup
} from "./data/months";
import {
  DEFAULT_OPENING_SELECTION,
  loadOpeningRosters,
  resolveOpeningScope,
  type OpeningRosters,
  type OpeningScope,
  type OpeningSelection,
  EMPTY_OPENING_ROSTERS,
  isOpeningScopeChosen
} from "./data/opening-scope";
import { readStoredPlace, resolveOpeningPlace, searchWithPlace } from "./state/opening-preference";
import {
  setupPlaceChooser, shouldAskWhere, wasDismissed
} from "./ui/opening-splash";
import {
  asScoped, isLakeMead, isLakePowell, isLate, isSeasonalStorage, rollupOfScoped,
  type ScopedReservoirs,
} from "./data/rollup";
import { offeredStates, stateName, type StateOption } from "./data/state-vocabulary";
import {
  countyOptions,
  overviewScope,
  reservoirInState,
  type ScopeChoice
} from "./overview-model";
import { describeReservoir } from "./state/detail";
import {
  ALL_RESERVOIRS,
  describeFilter,
  filterWhere,
  isFiltered,
  matchesFilter,
  reportingLabel,
  storageLabel,
  type FilterState
} from "./state/filters";
import { describeRanking, rankingRecords } from "./state/ranking";
import { rowsInMapBounds, type MapBounds } from "./state/map-selection";
import { createSelectionStore, findReservoir, reservoirLabel } from "./state/selection";
import { setupPlaceSearch } from "./ui/place-search";
import {
  DEFAULT_SORT,
  describeTable,
  nextSort,
  tableRows,
  type SortKey,
  type TableRow,
  type TableSort
} from "./state/table";
import {
  connectSelectionToUrl, DEFAULT_URL_STATE, stateFromSearch, writeUrlState,
  type DashboardUrlState
} from "./state/url";
import {
  baselineChoices, baselineCoverage, FALLBACK_CHOICES, percentOfNormalFor, periodLabel
} from "./state/baseline";
import {
  describeOtherStorage, describeStorageScope, describeStorageWeek, describeSubtotal,
  describeUsualStorage, filteredSubtotal, largeReservoirPhrase, mapSummaryText,
  PAST_MONTH_NORMAL, PAST_MONTH_SEASONAL, storageScopeLabel, type LargeReservoirChoice
} from "./state/storage-summary";
import { levelFromSearch, writeLevel } from "./state/level";
import { supportsDashboard } from "./state/shell";
import { placeInSlot } from "./ui/dom";
import { createLevelControl } from "./ui/level-control";
import {
  createStorageCountyControl,
  createStorageDrainageControl,
  createStorageStateControl,
  type StoragePlaceControl
} from "./ui/storage-place-control";
import {
  selectionForStorageArea,
  selectionForStorageState,
  storageCountyAxis,
  storageDrainageAxis,
  type StorageCountyChoice
} from "./ui/storage-place-control-model";
import { renderLegend } from "./ui/legend";
import { hydrologicPathRows } from "./ui/location-facts";
import type { MapController } from "./ui/map";
import { coordinateText } from "./viz/coordinates";
import {
  browserCapabilities,
  markFilteredInList,
  markSelectedInList,
  renderUnsupported,
  revealDetail,
  setDataState,
  setDetail,
  setBaselineControl,
  setFilterControls,
  setFilterState,
  setMonthControl,
  setMonthState,
  setRankingCaption,
  setReservoirList,
  setLargeReservoirAvailability,
  setMapSummary,
  setScopeControl,
  setScopeValue,
  setSubtotal,
  setSummaryNote,
  setSummary,
  setSnowSummary,
  setTableCaption,
  setTableRowOpen,
  wireCopyViewLinks,
  wirePanels,
  wireTableExport,
  wireTableGeoJson,
  wireTableRow
} from "./ui/shell";
import { updatePageLinks } from "./ui/page-header";
import { loadSnowSummary } from "./data/snow-summary";
import { describeSnowSummary, shownSnowPlace, type SnowSummary } from "./state/snow-summary";
import { renderShell } from "./ui/shell-template";
import { markSelectedInTable, renderTable } from "./ui/table";
import { THEME_CHANGE_EVENT, wireTheme } from "./ui/theme";
import type { BaselineChoice, BaselineId, Reservoir } from "./types";
import { STORAGE_CLASSES, storageColor } from "./viz/classes";
import { formatAcreFeet, formatDate, formatPercent } from "./viz/format";
import { headlinePercent } from "./viz/symbols";
import "./styles/app.css";

// Vite emits this entry inside /assets; using its parent makes Calcite's
// `assets/...` requests resolve to the small, versioned subset in public/assets.
setCalciteAssetPath(new URL(/* @vite-ignore */ "../", import.meta.url).href);

const rootCandidate = document.querySelector<HTMLElement>("#app");
if (!rootCandidate) throw new Error("Missing #app root");
const root: HTMLElement = rootCandidate;

const selection = createSelectionStore();

/* What the filter currently shows. The readiness signal is written after the
 * first draw and the filter keeps changing after that, so this is the one
 * place the answer lives and both readers take it from here. */
const filterStatus: {
  filtered: boolean;
  shown: number;
  county: string | null;
  drainageArea: string | null;
} = { filtered: false, shown: 0, county: null, drainageArea: null };

/* The reservoir a shared link asked for, once it has been matched against
 * the reservoirs actually in scope. Null both when there was no link and
 * when the link named something this page does not draw -- those are the
 * same outcome for the reader, and the readiness signal reports the
 * resolved name so a test can tell a working link from a silently ignored
 * one. */
let deepLink: Reservoir | null = null;

/**
 * The two cases the opening-scope rosters degrade to on this page: nothing
 * fetched yet (the placeholder `openingScope` below is built from it before
 * the real fetch has even started), and the fetch having failed (the
 * `.catch()` further down). Both mean the same thing to `resolveOpeningScope`
 * -- no rosters to narrow or name anything with -- and a shared constant is
 * what keeps them from drifting into two different empty shapes if
 * `OpeningRosters` ever grows a field. Local to this file rather than
 * exported from `data/opening-scope.ts`: that module is shared with the
 * other three surfaces, and this slice owns only `main.ts`.
 */

/** Everything published, before the scope control narrows it. */
let published: readonly Reservoir[] = [];
/** Everything the map is currently drawing. */
let inScope: ScopedReservoirs = asScoped([]);
let publishedAt = "";
/** HUC-2 and HUC-4 names that complete each reservoir's HUC-6 path. */
let hydrologicRosters: HydrologicRosters = {};
/* ADR-011's two dimensions, both the reader's to choose. Geography was
 * pinned to `utah`, which is why Fontenelle and Woodruff Narrows -- paid for
 * by the refresh every morning, connected to Utah by drainage but never
 * touching it -- were published and drawn nowhere. */
/* Seeded from the URL defaults rather than from `DEFAULT_SCOPE`, which is
 * the model's own narrow placeholder. Whatever this holds before the link is
 * restored is what a first paint would draw, and that has to be the view the
 * page opens on -- the whole west, both large reservoirs in. */
let scope: ScopeChoice = {
  lakePowell: DEFAULT_URL_STATE.lakePowell,
  lakeMead: DEFAULT_URL_STATE.lakeMead
};
/** Which exceptional controls make sense in the current geographic scope. */
let largeReservoirAvailability = { lakePowell: true, lakeMead: true };

/* `?state=` and `?area=`, resolved once at load (S3a,
 * docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md). Module-level, like `scope`
 * above, because both `applyScope` (a nested closure) and `wireFilters`'s
 * `apply` (a top-level function with no access to that closure) read it --
 * a parameter, not a second copy, would leave the two free to disagree.
 * The placeholder default resolves against no rosters and no selection, the
 * same empty state `resolveOpeningScope` degrades to when the rosters fetch
 * fails; the real value replaces it before the first draw. */
let openingScope: OpeningScope = resolveOpeningScope(
  DEFAULT_OPENING_SELECTION, EMPTY_OPENING_ROSTERS);
/** The published rosters, once the fetch lands. `drainageAreaName` and the
 * place menus read them from here rather than through parameters, for the
 * same reason `openingScope` is module-level. */
let openingRosters: OpeningRosters = EMPTY_OPENING_ROSTERS;
/* The reservoir a `?state=` narrowing was widened back for, because the
 * link also named it (see the widening logic below). Null when no widening
 * happened -- most loads. */
let widenedForReservoir: Reservoir | null = null;

/* Which month the map is showing. Every month the payload carries, oldest
 * first, with the newest published reading one position past the end -- that
 * last position is what the page opens on and what the details panel and the
 * late-data badges are about. */
let months: readonly string[] = [];
let monthIndex = 0;

/** Null while the map shows the newest reading. */
function selectedMonth(): string | null {
  return monthIndex < months.length ? months[monthIndex] ?? null : null;
}

/** What each reservoir's fill shows right now: a month, or today. */
function percentShown(reservoir: Reservoir): ReturnType<typeof headlinePercent> {
  const month = selectedMonth();
  return month === null ? headlinePercent(reservoir) : monthPercent(reservoir, month);
}

async function loadData(): Promise<readonly Reservoir[] | null> {
  // The template no longer carries this copy, so the first state has to be
  // announced rather than assumed.
  setDataState({ kind: "loading" });
  try {
    const data = await loadReservoirs();
    if (data.reservoirs.length === 0) {
      setDataState({ kind: "empty" });
      return null;
    }
    publishedAt = data.generated_at.slice(0, 10);
    hydrologicRosters = data.watersheds ?? {};
    /* The periods this payload can actually offer, and which one it opens on.
     * Both come from the data rather than from a constant here, so a change of
     * default in the pipeline reaches the page without a code change and a
     * payload that carries only one period simply does not show the control. */
    baselineMinimumYears = data.climate_normals?.minimum_years ?? 0;
    baselineOptions = baselineChoices(data);
    const preferred = data.default_baseline ?? "recent";
    activeBaselineId = baselineOptions.some((choice) => choice.id === preferred)
      ? preferred
      : baselineOptions[0]?.id ?? "recent";
    setDataState({ kind: "ready", count: data.reservoir_count });
    return data.reservoirs;
  } catch (error) {
    console.error("Reservoir data failed validation or could not load:", error);
    setDataState({ kind: "error" });
    return null;
  }
}

/**
 * Which very large reservoirs are in the total, said for each one this place
 * can hold. Every dominant reservoir available here is named whatever its
 * switch state, because a total that silently holds 28 million acre-feet is
 * what ADR-011 and ADR-062 exist to prevent. A lake outside the selected
 * place is omitted; asking a California reader about Lake Mead is not
 * context. The scope sentence and the Storage tile both read this.
 */
function largeReservoirChoices(): LargeReservoirChoice[] {
  return [
    ...(largeReservoirAvailability.lakePowell
      ? [{ name: "Lake Powell", included: scope.lakePowell === "include" }] : []),
    ...(largeReservoirAvailability.lakeMead
      ? [{ name: "Lake Mead", included: scope.lakeMead === "include" }] : [])
  ];
}

/** The place the headline totals, in the words of the State control. */
function placeName(): string {
  const state = openingScope.selection.state;
  return state === "all" ? "all states" : stateName(state);
}

/* What the summary currently says, for the readiness signal. Written by
 * `updateSummary` and read again when the signal is first built, like
 * `filterStatus` above. */
const summaryStatus: {
  percent: number | null;
  normal: number | null;
  normalBaseline: BaselineId | null;
  subtotal: boolean;
  subtotalReservoirs: number;
  subtotalPercent: number | null;
  subtotalNormal: number | null;
} = {
  percent: null, normal: null, normalBaseline: null,
  subtotal: false, subtotalReservoirs: 0, subtotalPercent: null, subtotalNormal: null
};

/** The build's snow figures (ADR-182), or null until they are in. */
let snowSummary: SnowSummary | null = null;
const snowStatus: { state: "loading" | "ready" | "failed"; percent: number | null } =
  { state: "loading", percent: null };

/** The headline, recomputed for whatever the scope control now includes. */
function updateSummary(): void {
  const month = selectedMonth();
  /* The headline follows the slider. A summary still reporting today while
   * the map draws last November is the page saying two things at once, and
   * the map is the louder one. */
  /* `inScope` has already answered the Lake Powell and Lake Mead questions,
   * and its type says so, so `rollupOfScoped` cannot ask either one a second
   * time.
   *
   * The reader's baseline period and its minimum still travel, so the total
   * and the details panel below it cannot disagree about which years "normal"
   * means (ADR-041). */
  const current = month === null ? rollupOfScoped(inScope, {
    baseline: activeBaselineId,
    minimumBaselineYears: baselineMinimumYears
  }) : null;
  const monthly = month === null ? null : monthlyRollup(inScope, month);
  /* One shape from two, so the card below reads one set of fields whichever
   * the slider is on. `count` is the reservoirs the figure was made from,
   * which in month mode is the ones that reported that month. */
  const rollup = current
    ? { ...current, count: current.count }
    : {
      percentFull: monthly?.percentFull ?? null,
      storageAf: monthly?.storageAf ?? 0,
      count: monthly?.reporting ?? 0
    };
  const large = largeReservoirChoices();
  /* Compared with normal (ADR-153). The figure is the one the headline's own
   * rollup already made, measured against the reader's period; the note names
   * that period. On a past month there is no comparison, and the tile says so
   * rather than keeping the newest reading's figure under a month's total. */
  const normal = current?.percentOfNormal ?? null;
  const place = placeName();
  const seasonalOnly = inScope.some((reservoir) => !isSeasonalStorage(reservoir));
  setSummary({
    percent: formatPercent(rollup.percentFull),
    "storage-label": seasonalOnly ? "Seasonal storage" : "Storage",
    storage: `${formatAcreFeet(rollup.storageAf)} acre-feet stored`
      + (large.length ? `, ${largeReservoirPhrase(large)}` : ""),
    count: String(rollup.count),
    updated: month === null
      ? `Published ${formatDate(publishedAt)}`
      : `Average through ${monthLabel(month)}`,
    normal: formatPercent(normal),
    "normal-note": current
      ? describeUsualStorage(current, baselineOptions)
      : PAST_MONTH_NORMAL,
    "scope-label": storageScopeLabel(current?.coverage ?? monthly),
    scope: describeStorageScope(place, rollup.count, current?.coverage ?? monthly, large,
      seasonalOnly ? current?.seasonalCount ?? rollup.count : null)
  });
  /* The headline stays the wider total under a county, area or class
   * filter (ADR-029, ADR-095). The filtered rows get their own labelled
   * figure beside it, made from the same rows the table lists. */
  const subtotal = filteredSubtotal(inScope, filterState, {
    baseline: activeBaselineId,
    minimumBaselineYears: baselineMinimumYears,
    month
  });
  setSubtotal(subtotal === null ? null
    : describeSubtotal(subtotal, baselineOptions, month === null ? null : monthLabel(month)));
  const otherStorage = current ? describeOtherStorage(current) : [];
  setSummaryNote("area-split", otherStorage.length ? otherStorage.join(" ")
    : month !== null && seasonalOnly ? PAST_MONTH_SEASONAL : null);
  setSummaryNote("week", describeStorageWeek(inScope, month));
  /* The snow figures are the newest ones, so they leave with the newest
   * reading when the slider goes to a past month. */
  const snowPlace = month === null
    ? shownSnowPlace(snowSummary, openingScope.selection.state) : null;
  setSnowSummary(snowPlace && describeSnowSummary(snowPlace, place));
  snowStatus.percent = snowPlace?.percent ?? null;
  setMapSummary(mapSummaryText({
    place: openingScope.selection.state === "all" ? "All states" : place,
    count: rollup.count,
    percentFull: rollup.percentFull,
    percentOfNormal: normal,
    monthName: month === null ? null : monthLabel(month),
    subtotal: subtotal === null ? null
      : { count: subtotal.count, percentFull: subtotal.percentFull },
    seasonalOnly,
    snowPercent: snowStatus.percent
  }));

  summaryStatus.percent = rollup.percentFull;
  summaryStatus.normal = normal;
  summaryStatus.normalBaseline = current ? current.normalBaseline : null;
  summaryStatus.subtotal = subtotal !== null;
  summaryStatus.subtotalReservoirs = subtotal?.count ?? 0;
  summaryStatus.subtotalPercent = subtotal?.percentFull ?? null;
  summaryStatus.subtotalNormal = subtotal?.normal?.percentOfNormal ?? null;
  if (window.__dashboardReady) Object.assign(window.__dashboardReady, summaryReadiness());
}

/* The summary's facts in the readiness signal, one field each. */
function summaryReadiness(): Pick<DashboardReady,
  "summaryPercent" | "summaryNormal" | "summaryNormalBaseline" | "subtotalShown"
  | "subtotalReservoirs" | "subtotalPercent" | "subtotalNormal"
  | "snowSummaryState" | "snowSummaryPercent"> {
  return {
    summaryPercent: summaryStatus.percent,
    summaryNormal: summaryStatus.normal,
    summaryNormalBaseline: summaryStatus.normalBaseline,
    subtotalShown: summaryStatus.subtotal,
    subtotalReservoirs: summaryStatus.subtotalReservoirs,
    subtotalPercent: summaryStatus.subtotalPercent,
    subtotalNormal: summaryStatus.subtotalNormal,
    snowSummaryState: snowStatus.state,
    snowSummaryPercent: snowStatus.percent
  };
}

/* The boundaries are context and are loaded on their own path: a missing or
 * malformed file leaves the reservoirs exactly where they are. */
async function loadContext(map: MapController): Promise<void> {
  try {
    map.drawDrainageAreas(await loadDrainageScope(level));
  } catch (error) {
    console.warn("Drainage-area boundaries are unavailable:", error);
  }
}

/**
 * The control that picks how finely the ground is divided, built from what
 * the reference export offers (ADR-064).
 *
 * Appended after the panel exists rather than written into the template: the
 * levels are the export's answer to give, and a control listing one this site
 * has stopped publishing a roster for would empty the map.
 */
async function wireLevelControl(): Promise<number> {
  const offered = await loadOfferedLevels();
  for (const host of document.querySelectorAll<HTMLElement>(".filters")) {
    const control = createLevelControl(offered, level, (chosen) => {
      /* A full navigation rather than a re-render: the level changes which
       * areas the map draws and how every area figure is grouped, and it is
       * the path a shared link already takes. Replaced, not pushed, like
       * every other control on this page. */
      const params = new URLSearchParams(window.location.search);
      /* A place below Area size belongs to the old tier. Both spellings are
       * public link contracts, so clear both before writing the new tier. */
      params.delete("drainage");
      params.delete("area");
      writeLevel(params, chosen);
      const query = params.toString();
      window.location.replace(`${window.location.pathname}${query ? `?${query}` : ""}`);
    });
    /* Above the reservoir list, like every other control: the list scrolls
     * inside its own box and anything after it is behind a nested scroller. */
    if (control) placeInSlot(host, "level", control.element);
  }
  return offered.length || 1;
}

/**
 * Storage's place controls follow the same sequence as Drought and Snow
 * (ADR-095): State, County when a state is chosen, Area size, then the exact
 * hydrologic tier that Area size names. State is still the waterbody scope;
 * County and the hydrologic tier are analysis filters, so they dim the rest
 * of the roster and do not change its totals (ADR-029).
 *
 * Place choices are built from the full published roster with both dominant
 * reservoirs included. Their switches answer a total question, not where a
 * reader can go, and must not make a county or basin disappear from a menu.
 */
const countyControls: StoragePlaceControl[] = [];
const drainageControls: StoragePlaceControl[] = [];

function placeReservoirs(): readonly Reservoir[] {
  return overviewScope(published, { lakePowell: "include", lakeMead: "include" })
    .filter((reservoir) => reservoirInState(reservoir, openingScope.selection.state));
}

function storageStates(): readonly StateOption[] {
  if (published.length > 0) {
    return offeredStates({
      reservoirStates: published.map((reservoir) =>
        reservoir.waterbody_states?.length
          ? reservoir.waterbody_states
          : reservoir.state ? [reservoir.state] : [])
    });
  }
  return offeredStates({
    drainageAreaStates: openingRosters.areas.map((area) => area.states)
  });
}

function storageCounties(): StorageCountyChoice[] {
  const state = openingScope.selection.state;
  if (state === "all") return [];
  return countyOptions(placeReservoirs())
    /* County is the reservoir point's reviewed five-digit assignment. A
     * waterbody may touch more than one state, but its county sits in one. */
    .filter((choice) => choice.group === state)
    .map((choice) => ({ fips: choice.code, name: choice.label }));
}

function placeHoldsArea(code: string): boolean {
  return placeReservoirs().some((reservoir) =>
    (filterState.county === null || reservoir.county_fips === filterState.county)
      && (reservoir.huc8 ?? reservoir.huc6)?.startsWith(code));
}

function storageAreaCodes(): Set<string> {
  return new Set(placeReservoirs()
    .filter((reservoir) =>
      filterState.county === null || reservoir.county_fips === filterState.county)
    .flatMap((reservoir) => {
      const code = drainageCodeAtLevel(reservoir.huc6, reservoir.huc8, level);
      return code === null ? [] : [code];
    }));
}

function storageAreaSelection(): OpeningSelection {
  return {
    state: openingScope.selection.state,
    area: filterState.drainageArea ?? openingScope.selection.area
  };
}

function reflectStoragePlaceControls(): void {
  const countyAxis = storageCountyAxis(storageCounties(), filterState.county);
  for (const control of countyControls) control.set(countyAxis);
  const areaAxis = storageDrainageAxis(
    openingRosters, storageAreaSelection(), level, storageAreaCodes());
  for (const control of drainageControls) control.set(areaAxis);
}

function wirePlaceControls(rosters: OpeningRosters, current: OpeningSelection): void {
  for (const host of document.querySelectorAll<HTMLElement>(".filters")) {
    const state = createStorageStateControl(storageStates(), current, (picked) => {
      /* State owns every place below it. Clear both the map-filter and old
       * opening-area spellings before taking the normal full-navigation path. */
      const params = new URLSearchParams(window.location.search);
      params.delete("county");
      params.delete("drainage");
      params.delete("area");
      const query = searchWithPlace(params.toString(), selectionForStorageState(picked));
      window.location.replace(`${window.location.pathname}${query}`);
    });
    placeInSlot(host, "state", state.element);

    const county = createStorageCountyControl(
      storageCounties(), filterState.county, (picked) => {
        filterState = {
          ...filterState,
          county: picked === "all" ? null : picked
        };
        const area = filterState.drainageArea;
        if (area !== null && !placeHoldsArea(area)) {
          filterState = { ...filterState, drainageArea: null };
        }
        reflectStoragePlaceControls();
        applyFilter();
        writeUrl({ ...viewState(), reservoir: selection.get() });
      });
    if (county) {
      countyControls.push(county);
      placeInSlot(host, "county", county.element);
    }

    const drainage = createStorageDrainageControl(
      rosters, storageAreaSelection(), level, storageAreaCodes(), (picked) => {
        filterState = {
          ...filterState,
          drainageArea: selectionForStorageArea(storageAreaSelection(), picked).area
        };
        reflectStoragePlaceControls();
        applyFilter();
        writeUrl({ ...viewState(), reservoir: selection.get() });
      });
    if (drainage) {
      drainageControls.push(drainage);
      placeInSlot(host, "area", drainage.element);
    }
  }
}

/**
 * The analysis controls, and the one rule they drive.
 *
 * The map greys what is excluded and the list dims it, both from the same
 * `FilterState`: the panel's sentence, the dimmed rows and the greyed
 * circles are three renderings of one answer, not three answers.
 */
/** How finely the ground is divided on this page, from the address bar
 * (ADR-064). Read once: changing it is a navigation. */
const level = levelFromSearch(window.location.search);

let filterState: FilterState = ALL_RESERVOIRS;
let applyFilter: () => void = () => undefined;

/* The bottom row. Its order and its open state are the reader's, so both
 * reach the address bar; the rows themselves are derived and never stored
 * as a second opinion about what the filter matched. */
let tableSort: TableSort = { ...DEFAULT_SORT };
let tableOpen = false;
/** Exactly what the table is showing, and therefore exactly what the export
 * button writes -- one array, two readers. */
let shownRows: readonly TableRow[] = [];

/* Everything the address bar carries except the selection, which the store
 * owns. One function, so the writer cannot go stale as controls are added. */
function viewState(): Omit<DashboardUrlState, "reservoir"> {
  return {
    storageClass: filterState.storageClass,
    reporting: filterState.reporting,
    county: filterState.county,
    drainageArea: filterState.drainageArea,
    lakePowell: scope.lakePowell,
    lakeMead: scope.lakeMead ?? DEFAULT_URL_STATE.lakeMead,
    month: selectedMonth(),
    tableOpen,
    tableSort,
    /* Null until the reader picks one, so an untouched page produces no
     * parameter and a link carries a choice only when a choice was made. */
    baseline: chosenBaseline
  };
}

/* Which period the details panel measures against.
 *
 * Two variables rather than one, because they are two different facts: what
 * the reader picked (null until they pick), and what the page is currently
 * showing (always a real period). Folding them together would make "opened on
 * the payload's default" indistinguishable from "chose the payload's default",
 * and only the second belongs in a shared link. */
let chosenBaseline: BaselineId | null = null;
let activeBaselineId: BaselineId = "recent";
let baselineOptions: readonly BaselineChoice[] = FALLBACK_CHOICES;
/* How many years a period needs before a reservoir may be measured against
 * it. Published rather than decided here, so the pipeline and the page cannot
 * disagree about what counts as a normal. */
let baselineMinimumYears = 0;

/**
 * The table under the map, rebuilt from the state the map is already drawn
 * from.
 *
 * Called from the filter's `apply`, which the scope and the month both run
 * as well -- so there is one path to the table rather than three, and no
 * combination of controls that leaves it describing a different view from
 * the circles above it.
 */
let tableExtentFilter = false;
let tableSelectionFilter = false;
let activeMapBounds: MapBounds | null = null;
let mapSelectedLabels: string[] = [];

function syncTableMapControls(): void {
  const extentBtn = document.getElementById("table-map-filter");
  if (extentBtn) {
    extentBtn.setAttribute("aria-pressed", String(tableExtentFilter));
    extentBtn.setAttribute("appearance", tableExtentFilter ? "solid" : "outline");
    extentBtn.setAttribute("kind", tableExtentFilter ? "brand" : "neutral");
  }
  const selectionBtn = document.getElementById("table-selection-filter");
  if (selectionBtn) {
    const hasMulti = mapSelectedLabels.length > 1;
    selectionBtn.hidden = !hasMulti;
    if (!hasMulti) tableSelectionFilter = false;
    selectionBtn.setAttribute("aria-pressed", String(tableSelectionFilter));
    selectionBtn.setAttribute("appearance", tableSelectionFilter ? "solid" : "outline");
    selectionBtn.textContent = hasMulti
      ? `Only selected on the map (${mapSelectedLabels.length})`
      : "Only selected on the map";
  }
  if (window.__dashboardReady) {
    window.__dashboardReady.tableExtentFilter = tableExtentFilter;
  }
}

function renderReservoirTable(): void {
  const month = selectedMonth();
  let rows = tableRows({
    reservoirs: inScope,
    filter: filterState,
    sort: tableSort,
    month,
    percentOf: percentShown,
    /* The reader's period, never the other one (ADR-041, ADR-153). */
    normal: {
      baseline: activeBaselineId,
      periodLabel: periodLabel(baselineOptions, activeBaselineId),
      minimumYears: baselineMinimumYears
    }
  });
  if (tableExtentFilter && activeMapBounds) {
    rows = rowsInMapBounds(rows, activeMapBounds);
  }
  if (tableSelectionFilter && mapSelectedLabels.length > 1) {
    const selectedSet = new Set(mapSelectedLabels);
    rows = rows.filter((row) => selectedSet.has(row.name));
  }
  shownRows = rows;
  const host = document.querySelector<HTMLElement>('[data-table="rows"]');
  if (host) {
    renderTable(host, shownRows, tableSort, selection.get(), {
      onSort: (key: SortKey) => {
        tableSort = nextSort(tableSort, key);
        renderReservoirTable();
        writeUrl({ ...viewState(), reservoir: selection.get() });
        /* Focus is on the heading that was just pressed, and the rebuild
         * replaced it. Put it back on the same column, or a reader sorting
         * from the keyboard is returned to the top of the document. */
        document.querySelector<HTMLElement>(`.table-sort[data-sort="${key}"]`)?.focus();
      },
      onSelect: (name: string) => selection.set(name, { source: "table" })
    });
  }
  const baseCaption = describeTable(
    shownRows.length, inScope.length, month, month === null ? "" : monthLabel(month));
  const extraScope = [
    tableExtentFilter ? "Limited to the visible map area." : "",
    tableSelectionFilter && mapSelectedLabels.length > 1 ? "Limited to the map selection." : ""
  ].filter(Boolean).join(" ");
  setTableCaption(extraScope ? `${baseCaption} ${extraScope}` : baseCaption);
  if (window.__dashboardReady) {
    window.__dashboardReady.tableRows = shownRows.length;
    window.__dashboardReady.tableSort = `${tableSort.key}-${tableSort.direction}`;
    window.__dashboardReady.tableOpen = tableOpen;
  }
}

/* Phase 4's ranking chart, beside the table in the bottom row. Drawn from
 * `shownRows`, so it honors the filter, the month and the scope by
 * construction -- the same rows, ranked instead of sorted. */
let rankingRevision = 0;
let rankingTimer = 0;
/** The records of the newest draw asked for, finished or not, as a key.
 * Rebuilding an SDK chart takes whole seconds, so a change that produces the
 * same records -- a table sort, a filter set and unset -- must not pay for
 * one. Set when a draw starts, not when it ends: otherwise a filter changed
 * and changed back during a draw leaves the other filter's bars. */
let lastRankingKey: string | null = null;
/** Bars the ranking chart is holding. 0 until it has drawn: the row opens
 * closed, and the chart is not built until the reader opens it. */
let rankingBars = 0;

/**
 * Asks for a redraw, soon. Debounced because the month slider fires once per
 * animation frame while it is dragged, and the chart is the one surface here
 * that cannot be rebuilt at that rate. Skipped entirely while the row is
 * closed: a collapsed panel has no box for the chart to measure itself
 * against, and the row's open handler schedules a draw the moment that
 * changes.
 */
function scheduleRankingChart(): void {
  if (!tableOpen) return;
  window.clearTimeout(rankingTimer);
  rankingTimer = window.setTimeout(() => { void renderRankingChart(); }, 250);
}

async function renderRankingChart(): Promise<void> {
  const host = document.querySelector<HTMLElement>('[data-ranking="host"]');
  if (!host) return;
  const records = rankingRecords(shownRows);
  const key = JSON.stringify({
    records,
    extent: tableExtentFilter,
    selected: mapSelectedLabels
  });
  if (key === lastRankingKey && host.querySelector("arcgis-chart")) return;
  const revision = ++rankingRevision;
  lastRankingKey = key;
  const baseRankCaption = describeRanking(records.length, shownRows.length);
  setRankingCaption(tableExtentFilter
    ? `${baseRankCaption} Updates as you pan or zoom the map.`
    : baseRankCaption);
  /* Busy only while a draw is actually in flight, and every way out of the
   * draw -- drawn, superseded, failed -- has to clear it. `mountChart`'s own
   * deadline bounds the wait, so this cannot be announced forever. */
  host.setAttribute("aria-busy", "true");
  /* One readable bar per reservoir. The row is far shorter than the full
   * set, so the host takes the height the bars need and the region scrolls,
   * exactly the way the table beside it does.
   *
   * 26 pixels a bar, not 18. A reservoir name wraps to two 11px lines in
   * this axis lane, and the SDK drops a category label it cannot fit rather
   * than overlapping it -- so at 18 the chart published a name for every
   * *second* bar and left the ones between it anonymous, which is worse than
   * a taller chart: a ranked bar whose name is missing cannot be read at all.
   * Measured at 26 the whole set keeps its names.
   *
   * The overview's category charts allow three lines (`overview.css`) because
   * their categories are drainage areas carrying a state list. Reservoir
   * names are shorter, and 382 of them at a three-line row would make a
   * canvas tall enough to approach the browser's own limit, so this surface
   * buys back only the line it actually needs. */
  host.style.blockSize = `${Math.max(272, records.length * 26 + 88)}px`;
  try {
    /* Loaded when the reader first opens the row, not with the page: the
     * charts package is the heaviest optional part of the application, and
     * the map must not wait on it. */
    const { renderArcgisBarChart } = await import("./overview-charts");
    if (revision !== rankingRevision) return;
    await renderArcgisBarChart(
      host,
      records,
      "Percent full for each reservoir the filters match, lowest first",
      () => revision === rankingRevision,
      {
        measure: "percent",
        categoryTitle: "Reservoir",
        selectedLabels: mapSelectedLabels,
        /* A bar is the reservoir it ranks: clicking one selects it, the same
         * selection the map, the list and the table set. Clearing the bar
         * clears the selection rather than leaving the details panel open on
         * something the chart no longer points at. */
        onSelect: (labels) => selection.set(labels[0] ?? null, { source: "chart" })
      }
    );
  } catch (error) {
    console.error("The ranking chart could not be drawn:", error);
    if (revision === rankingRevision) {
      lastRankingKey = null;
      host.setAttribute("aria-busy", "false");
      const failed = document.createElement("p");
      failed.className = "chart-empty";
      failed.setAttribute("role", "alert");
      failed.textContent =
        "This chart could not be drawn. The table beside it has the same values.";
      host.replaceChildren(failed);
    }
    return;
  }
  if (revision !== rankingRevision) return;
  host.setAttribute("aria-busy", "false");
  rankingBars = records.length;
  if (window.__dashboardReady) window.__dashboardReady.rankingBars = rankingBars;
}


/**
 * The name of the region, subregion or basin a code names, read from the
 * unnarrowed roster -- the same lookup the Drainage menu labels its rows
 * from (`where-control-model.ts`), so the panel sentence and the menu can
 * never disagree about one code. A subregion carries its level in the
 * words ("Bear subregion"), because nineteen of the drawn basins carry
 * their subregion's name exactly and a bare repeat would be two names for
 * two different places. Null when the code names nothing the site
 * publishes.
 */
function rosterAreaName(code: string, rosters: OpeningRosters): string | null {
  const roster = code.length === 2 ? rosters.regions
    : code.length === 4 ? rosters.subregions
    : rosters.areas;
  const name = roster.find((candidate) => candidate.huc6 === code)?.name ?? null;
  return name !== null && code.length === 4 ? `${name} subregion` : name;
}

/**
 * A region or a subregion, named so it cannot be read as a basin.
 *
 * Nineteen of the drawn basins carry their subregion's name exactly -- basin
 * 140100 and subregion 1401 are both "Colorado Headwaters" -- so the level
 * has to be in the words, or the control offers two identical rows meaning
 * different things. That is the county rule (ADR-058) in another geography:
 * key on the code, disambiguate the label.
 *
 * Region names are published nowhere, so a region is named by its code.
 */

/** The name of the chosen area, for the sentence under the controls. Read
 * from the published roster -- the same place the Drainage menu's rows come
 * from, so the sentence and the menu cannot name one code differently.
 * Null when nothing is chosen, and also when the choice has left the
 * roster. */
function drainageAreaName(): string | null {
  const chosen = filterState.drainageArea;
  if (chosen === null) return null;
  return rosterAreaName(chosen, openingRosters);
}

/** The chosen county's published name. FIPS is the identity; the name is
 * display only, so two Summit Counties remain two choices. */
function countyName(): string | null {
  const chosen = filterState.county;
  if (chosen === null) return null;
  return storageCounties().find((county) => county.fips === chosen)?.name ?? null;
}

/**
 * The place a reader's `?state=` opened this map on, in Simplified Technical
 * English (ADR-006) -- the summary sentence S3a owes
 * (docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md), prefixed onto the
 * existing filter-panel sentence below rather than given a second live
 * region: `[data-filter="summary"]` already reports what changed the view,
 * and a state choice is one more reason it did.
 *
 * `?area=` names no place here on purpose. The area already has its own
 * sentence, from this page's pre-existing drainage-area filter
 * (`describeFilter`, right below) -- naming it a second time in front of
 * that would be the same claim twice, in two different words.
 */
function openingPlaceSummary(): string {
  if (widenedForReservoir !== null) {
    /* Qualified against `inScope`, not `published`, the same set the list,
     * the selection store and the table already qualify a name against
     * (ADR-066). `published` is the wider, unnarrowed roster: a reservoir
     * whose name is shared by another only somewhere outside `inScope`
     * would read here as "Lost Creek, OR" while the list beside it plainly
     * says "Lost Creek" -- one reservoir, two names, on one page. Safe to
     * read here because widening has already run by the time this is
     * called: `inScope` is rebuilt by `applyScope` before `wireFilters`'s
     * `apply` (this function's only caller) is ever invoked with the
     * widened scope in effect. */
    return `Showing every state so the linked reservoir, ` +
      `${reservoirLabel(widenedForReservoir, inScope)}, is included. `;
  }
  const state = openingScope.selection.state;
  /* "Showing X for PLACE", which is the shape the snow and drought pages
   * already use. Two of the four surfaces had it and two described the
   * operation instead -- "Narrowed to..." here and "Storage narrowed to..."
   * on the charts -- and a reader carrying a choice across the navigation
   * met a different sentence on each page for the same fact. The majority
   * shape wins rather than the newer one. */
  return state === "all" ? "" : `Showing reservoir storage for ${stateName(state)}. `;
}

function wireFilters(map: MapController): void {
  const apply = (): void => {
    // Reads the current scope rather than the one that existed when the
    // controls were built: changing the scope has to re-answer the filter.
    const shown = inScope.filter((reservoir) => matchesFilter(reservoir, filterState));
    /* The subtotal beside the headline is made from these same rows, so a
     * filter change rewrites the summary as well (ADR-153). */
    updateSummary();
    map.setFilter(filterWhere(filterState));
    markFilteredInList((label) =>
      !shown.some((reservoir) => reservoirLabel(reservoir, inScope) === label));
    setFilterState(
      { storage: String(filterState.storageClass ?? "all"),
        reporting: filterState.reporting },
      openingPlaceSummary() +
        describeFilter(
          filterState, shown.length, inScope.length, drainageAreaName(), countyName()),
      isFiltered(filterState)
    );
    /* The place controls are views of `filterState`, not holders of it.
     * Reset, scope switches and either panel copy all converge here. */
    reflectStoragePlaceControls();
    filterStatus.filtered = isFiltered(filterState);
    filterStatus.shown = shown.length;
    filterStatus.county = filterState.county;
    filterStatus.drainageArea = filterState.drainageArea;
    // The table lists what the filter matched, so it is rebuilt from the
    // same `apply` the map effect and the panel sentence are written by.
    renderReservoirTable();
    // And the ranking chart is redrawn from the rows the table just took,
    // so the row's two surfaces cannot answer the filter differently.
    scheduleRankingChart();
    if (window.__dashboardReady) {
      window.__dashboardReady.filtered = filterStatus.filtered;
      window.__dashboardReady.shown = filterStatus.shown;
      window.__dashboardReady.countyFilter = filterStatus.county;
      window.__dashboardReady.areaFilter = filterStatus.drainageArea;
    }
  };

  setFilterControls(
    [{ value: "all", label: storageLabel(null) },
      ...STORAGE_CLASSES.map((_, index) => ({
        value: String(index), label: storageLabel(index)
      }))],
    (["all", "late", "current"] as const).map((reporting) => ({
      value: reporting, label: reportingLabel(reporting)
    })),
    (kind, value) => {
      if (kind === "storage") {
        filterState = { ...filterState, storageClass: value === "all" ? null : Number(value) };
      } else {
        filterState = { ...filterState, reporting: value as FilterState["reporting"] };
      }
      apply();
      writeUrl({ ...viewState(), reservoir: selection.get() });
    },
    () => {
      filterState = ALL_RESERVOIRS;
      apply();
      writeUrl({ ...viewState(), reservoir: selection.get() });
    }
  );
  applyFilter = apply;
  apply();
}

/**
 * The sentence under the baseline control.
 *
 * It says two things the number cannot: why a reader would pick this period,
 * and how many reservoirs can actually answer for it. The second matters most
 * when switching to the standard period, because a handful of reservoirs are
 * younger than 1991 and fall back to the other one -- better to know that
 * before reading the map than to find one row disagreeing with the rest.
 */
function baselineNote(): string {
  const choice = baselineOptions.find((entry) => entry.id === activeBaselineId);
  if (!choice) return "";
  const { covered, total } = baselineCoverage(
    published, activeBaselineId, baselineMinimumYears);
  const reach = covered >= total
    ? `All ${total} reservoirs have readings from ${choice.period_label}.`
    : `${covered} of the ${total} reservoirs on this site have enough years in ` +
      `${choice.period_label}. The others are newer than that, and each one says so.`;
  return `${choice.note} ${reach}`;
}

function baselineControlOptions(): { value: string; label: string }[] {
  return baselineOptions.map((choice) => ({
    value: choice.id, label: `${choice.label}, ${choice.period_label}`
  }));
}

/**
 * Puts the control, its sentence, the open details panel, the summary, the
 * list and the table at one period.
 *
 * The summary used to stay on the period the page opened on while the panel
 * below it moved (ADR-153). `applyFilter` rewrites the summary and the table;
 * the list is rebuilt first because its rows carry the comparison too, and
 * `applyFilter` is what dims them again. Nothing to rebuild before the data
 * has loaded, and a failed load must not show an empty summary.
 */
function applyBaseline(): void {
  setBaselineControl(baselineControlOptions(), activeBaselineId, baselineNote());
  renderDetail();
  if (published.length > 0) {
    renderReservoirList();
    applyFilter();
  }
  if (window.__dashboardReady) window.__dashboardReady.baseline = activeBaselineId;
}

/**
 * Registered once, like every other control here.
 *
 * `applyBaseline` deliberately does not pass a handler: it runs again every
 * time the period changes, and a listener added on each of those runs would
 * fire once more than the last time.
 */
function wireBaseline(): void {
  setBaselineControl(
    baselineControlOptions(), activeBaselineId, baselineNote(),
    (value) => {
      if (!baselineOptions.some((choice) => choice.id === value)) return;
      activeBaselineId = value as BaselineId;
      // Now an explicit choice, so it belongs in a shared link -- which is
      // the difference between this and the period the page opened on.
      chosenBaseline = activeBaselineId;
      applyBaseline();
      writeUrl({ ...viewState(), reservoir: selection.get() });
    }
  );
}

/**
 * A row's comparison with normal: the reader's period only, and nothing on a
 * past month or where the reservoir has no normal for that period. The period
 * is named under the "Compare against" control and in the summary tile.
 */
function listNormal(reservoir: Reservoir): string {
  if (selectedMonth() !== null) return "";
  const share = percentOfNormalFor(reservoir, activeBaselineId, baselineMinimumYears);
  return share === null ? "" : `${formatPercent(share)} of normal`;
}

/** The list is rebuilt whenever the scope changes; its buttons are new. */
function renderReservoirList(): void {
  setReservoirList(
    inScope.map((reservoir) => ({
      /* The label, not the bare name: it is what the reader reads *and* what
       * the selection carries, so two reservoirs sharing a name are two rows
       * a reader can tell apart and select separately (ADR-066). Qualified
       * only where it has to be. */
      name: reservoirLabel(reservoir, inScope),
      percent: formatPercent(percentShown(reservoir)),
      normal: listNormal(reservoir),
      color: storageColor(percentShown(reservoir)),
      late: isLate(reservoir)
    })),
    (name) => selection.set(name, { source: "list" })
  );
  markSelectedInList(selection.get());
}

/**
 * The details panel for whatever is selected now.
 *
 * Its own function because two different things change it: the selection, and
 * the period the reader is comparing against. The selection store refuses to
 * re-announce a name that has not changed -- which is what stops the map and
 * the list calling each other -- so a period change cannot go through it and
 * has to redraw the panel directly.
 *
 * The upstream rows arrive second, on their own fetch: the index is fetched
 * once and cached, and the panel is drawn again only if the reader has not
 * already moved to another reservoir while it loaded.
 */
function locationRowsFor(reservoir: Reservoir): { label: string; value: string }[] {
  const path = hydrologicPath(
    reservoir.huc6, reservoir.huc6_name, hydrologicRosters,
    reservoir.huc8, reservoir.huc8_name);
  const rows = hydrologicPathRows(path);
  const point = coordinateText(reservoir.lat, reservoir.lon);
  return point
    ? [...rows, { label: "Published point", value: point.decimal }]
    : rows;
}

function renderDetail(): void {
  const reservoir = findReservoir(inScope, selection.get());
  const station = reservoir?.source_station_id ?? null;
  const locationRows = reservoir ? locationRowsFor(reservoir) : [];
  setDetail(
    reservoir ? describeReservoir(
      reservoir, storageColor(headlinePercent(reservoir)),
      activeBaselineId, baselineOptions, baselineMinimumYears,
      undefined, locationRows) : null,
    reservoir ? () => downloadCsv(
      reservoirHistoryCsv(reservoir),
      reservoirCsvFilename(reservoirLabel(reservoir, inScope), publishedAt)
    ) : undefined,
    /* The label is what resolves on the page: qualified where the roster
     * holds two of the name, exactly as this panel's own heading shows it. */
    reservoir
      ? `reservoir.html?name=${encodeURIComponent(reservoirLabel(reservoir, inScope))}`
      : undefined
  );
  if (!station) return;
  void upstreamIndexOnce().then((index) => {
    const trace = index?.traces[station];
    /* The reader may have chosen something else while the file loaded; the
       panel answers the selection that is on screen now, not the one that
       asked. */
    if (!trace || !reservoir || findReservoir(inScope, selection.get()) !== reservoir) {
      return;
    }
    setDetail(
      describeReservoir(
        reservoir, storageColor(headlinePercent(reservoir)),
        activeBaselineId, baselineOptions, baselineMinimumYears,
        { trace, roster: published }, locationRows),
      () => downloadCsv(
        reservoirHistoryCsv(reservoir),
        reservoirCsvFilename(reservoirLabel(reservoir, inScope), publishedAt)
      ),
      `reservoir.html?name=${encodeURIComponent(reservoirLabel(reservoir, inScope))}`
    );
  });
}

/** The upstream index, fetched once for the life of the page or not at all:
 * a failure leaves the panels without their upstream row rather than
 * retrying under every selection. */
function upstreamIndexOnce(): Promise<UpstreamIndex | null> {
  upstreamPromise ??= loadUpstreamIndex().catch((error) => {
    console.error("The upstream index could not be read:", error);
    return null;
  });
  return upstreamPromise;
}
let upstreamPromise: Promise<UpstreamIndex | null> | null = null;

/**
 * Every in-place address-bar write goes through here, so the navigation
 * bar's links are brought up to date in the same breath. `writeUrlState`
 * uses `replaceState` deliberately -- no navigation, no re-render -- which
 * is exactly the path `updatePageLinks` exists for: without it the bar
 * carries whatever the URL held at first paint, and a reader who narrows
 * the map and then clicks "Snowpack" loses the area they just chose.
 */
function writeUrl(state: Partial<DashboardUrlState>): void {
  writeUrlState(state);
  updatePageLinks(window.location.search);
}

/** Registered once. It reads the live scope, so it survives a redraw. */
function wireSelection(): void {
  selection.subscribe((name) => {
    const reservoir = findReservoir(inScope, name);
    /* The list and table rows are keyed by the qualified label (ADR-066), so
     * the highlight must be asked for by the same spelling -- the bare name
     * matches nothing the moment two reservoirs share it. */
    const label = reservoir ? reservoirLabel(reservoir, inScope) : null;
    markSelectedInList(label);
    markSelectedInTable(label);
    renderDetail();
    if (reservoir) revealDetail();
    // The readiness signal is written once, after the first draw; the
    // selection keeps changing after that, so the field is kept current
    // rather than left reporting the state the page loaded in.
    if (window.__dashboardReady) window.__dashboardReady.selected = label;
  });
}

/**
 * Fetches the map SDK and builds the map.
 *
 * The SDK is imported here rather than at the top of the file so that a
 * reader who is shown the first-visit question does not pay for it first.
 * The question needs two small payloads; the SDK is most of what this page
 * downloads and most of the time the main thread is busy, and every answer
 * to the question except "not now" goes to a different page. Imported
 * statically, the SDK was fetched and executed behind the dialog and delayed
 * the dialog itself by several seconds on a phone.
 *
 * The anonymous-credential policy is installed before `loadMap` asks the SDK
 * for anything, as it was when it ran at the top of the boot: it turns a
 * secured-resource challenge into a failure the basemap fallback can take
 * instead of a sign-in prompt (ADR-004). Nothing before this point touches
 * the SDK, so installing it here is still before every layer and basemap.
 */
async function startMap(): Promise<MapController> {
  const [{ installAnonymousAuthPolicy }, { loadMap }] = await Promise.all([
    import("./arcgis/basemaps"),
    import("./ui/map")
  ]);
  installAnonymousAuthPolicy((error) => {
    console.warn("Secured map resource refused:", error.url);
  });
  return loadMap(selection);
}

if (!supportsDashboard(browserCapabilities())) {
  renderUnsupported(root);
} else {
  /* A boot that dies has to say so.
   *
   * Everything below this line runs inside one top-level `await`, and until
   * now nothing caught it. A throw anywhere in it -- the map component
   * failing to construct, a custom element that is not defined yet, a
   * rejection from any of the wiring after the data arrives -- left the shell
   * standing with its spinner and the words "Loading reservoir data" on
   * screen forever. No message, no error, nothing in the panel a reader could
   * act on, and no way out but a reload. That is the state this reports.
   *
   * Reported only until the boot finishes: a rejection from some later
   * background work is not a reason to tell a reader the dashboard is
   * unavailable when it is already on screen and working.
   *
   * `aria-busy` is cleared with it, because a surface that has stopped
   * waiting has to stop saying it is waiting whichever way it stopped. */
  let booted = false;
  const reportBootFailure = (detail: unknown): void => {
    if (booted) return;
    booted = true;
    console.error("The dashboard did not finish loading:", detail);
    setDataState({ kind: "error" });
    document.querySelectorAll<HTMLElement>("[aria-busy='true']")
      .forEach((element) => { element.setAttribute("aria-busy", "false"); });
  };
  window.addEventListener("unhandledrejection", (event) => {
    reportBootFailure(event.reason);
  });
  window.addEventListener("error", (event) => {
    reportBootFailure(event.error ?? event.message);
  });

  renderShell(root);
  setupPlaceSearch("map");
  wirePanels();
  wireCopyViewLinks();
  wireTheme();
  /* Before the data, not after it: the key describes the symbol table, which
   * is fixed, so it has no reason to wait on a fetch that may fail. A reader
   * looking at the loading state can already read what the map will mean. */
  document.querySelectorAll<HTMLElement>("[data-legend]").forEach(renderLegend);

  /* A few kilobytes beside the reservoir payload, and never waited for: a
   * failed or late file costs the page its snow lines and nothing else
   * (ADR-182). Whichever arrives second draws the summary. */
  void loadSnowSummary().then((summary) => {
    snowSummary = summary;
    snowStatus.state = "ready";
  }, (error: unknown) => {
    console.warn("The snow summary could not load:", error);
    snowStatus.state = "failed";
  }).then(() => {
    if (window.__dashboardReady) window.__dashboardReady.snowSummaryState = snowStatus.state;
    if (inScope.length > 0) updateSummary();
  });

  /* The opening-scope rosters are fetched alongside the reservoir payload
   * and the map itself, not after either -- the owner's requirement is that
   * the filters are "super good on the initialization", which means the
   * narrowing below has to be ready before the first draw, never corrected
   * once a fetch resolves after it (CLAUDE.md's "a gutter cannot be late",
   * applied here to a filter and an opening extent). A rosters fetch that
   * fails costs the reader the state narrowing's box and name, not the page:
   * `resolveOpeningScope` against an empty roster still applies `state`
   * (`state` is never checked against the rosters, only `area`'s aliveness
   * is) and falls back to the wide default box. */
  const rostersLoading = loadOpeningRosters().catch((error: unknown): OpeningRosters => {
    console.warn("The opening-scope rosters could not load; the map opens " +
      "with no state narrowing.", error);
    return EMPTY_OPENING_ROSTERS;
  });
  /* The address bar wins where it answered, the reader's remembered place
   * otherwise, and everywhere when neither did (`resolveOpeningPlace`). The
   * stored choice is never written back into the address bar: what a reader
   * copies should be what they are looking at, not what they prefer.
   *
   * Read before anything is awaited, because it decides the order below.
   * It reads only the address bar and the stored place, so it gives the same
   * answer here that it gave when it was read after the fetches. */
  const openingPlace = resolveOpeningPlace(window.location.search, readStoredPlace());
  const askOnFirstVisit = {
    source: openingPlace.source,
    dismissed: wasDismissed(),
    search: window.location.search
  };

  /*
   * The first-visit question comes before the map, not after it.
   *
   * It needs the two payloads it names places from and nothing else, and
   * every answer to it except "not now" is a navigation to a new URL. So
   * when it is going to be asked, it is asked as soon as those two payloads
   * are in, and the map SDK is not fetched until the reader closes the
   * dialog without choosing. Before this, the question waited for the SDK,
   * the map, the drainage areas and the level control, and the page spent
   * most of its first load building a map that the reader's answer then
   * navigated away from.
   *
   * The wait on the dialog has no deadline on purpose: it is the reader's
   * answer, not a request, and the modal dialog is the only thing on the
   * page that can be used while it is open. `#map-host` stays busy through
   * it, which is true -- the map has not started -- and `loadMap` clears it
   * on every exit exactly as before.
   *
   * When the question is not asked (a link, a stored place, a reader who
   * dismissed it), nothing changes: data, map and rosters load together.
   * In both orders the data and the rosters are in before the map's first
   * draw, so the narrowing rule below still holds.
   */
  let chooserBuilt = false;
  let reservoirs: readonly Reservoir[] | null;
  let map: MapController;
  let loadedRosters: OpeningRosters;
  if (shouldAskWhere(askOnFirstVisit.source, askOnFirstVisit.dismissed,
    askOnFirstVisit.search)) {
    [reservoirs, loadedRosters] = await Promise.all([loadData(), rostersLoading]);
    const chooser = await setupPlaceChooser({
      rosters: loadedRosters,
      reservoirStates: (reservoirs ?? []).map((reservoir) =>
        reservoir.waterbody_states ?? reservoir.state),
      askOnFirstVisit
    });
    chooserBuilt = true;
    const dialog = chooser?.element;
    if (dialog?.open) {
      await new Promise<void>((resolve) => {
        dialog.addEventListener("close", () => resolve(), { once: true });
      });
    }
    map = await startMap();
  } else {
    [reservoirs, map, loadedRosters] = await Promise.all([
      loadData(), startMap(), rostersLoading
    ]);
  }
  /* Module-level (declared beside `scope`, above): `drainageAreaName` and
   * the place menus read it outside this function's scope. */
  openingRosters = loadedRosters;

  /*
   * S3a (docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md): `?state=` and
   * `?area=` together, resolved once before anything below reads either.
   *
   * `?area=` is deliberately left alone here. This page already has its own
   * drainage-area filter (`filterState.drainageArea`, read from the same
   * `drainage=`/`area=` alias in `state/url.ts`, and already prefix-matched
   * through `matchesFilter`/`filterWhere` below) -- the snow slice's own
   * finding is that applying the opening scope on top of a filter a page
   * already handles exactly collapses that filter's own "N of M" total and
   * removes the reader's way to clear it. So only `state` is new on this
   * page: `applyScope` above narrows `inScope` by it (ADR-060,
   * `reservoirInState`), and `openingScope.selection.area` is read only for
   * the box below -- never for a second reservoir filter.
   *
   * Decision D5 is the other half of why this page differs from the other
   * three: the drainage areas are context here, not the subject, so nothing
   * below narrows which of the 75 `loadContext` draws. `?area=` still
   * narrows the opening view (through `openingScope.box`) and the reader's
   * own drainage-area filter, same as always -- just never the drawn
   * boundaries.
   */
  const openingSelection = openingPlace.selection;
  const scopeChosen = isOpeningScopeChosen(openingSelection);
  // Module-level (declared beside `scope`, above): `applyScope` and
  // `wireFilters`'s `apply` both read it, and a local shadow here would
  // leave that second reader looking at the placeholder default forever.
  openingScope = resolveOpeningScope(openingSelection, openingRosters);

  /*
   * A linked reservoir outranks a state choice -- the same rule the snow
   * slice applies to a linked measurement site. `?reservoir=` names one
   * specific waterbody, a stronger and narrower signal than `?state=`, and a
   * state link paired with a reservoir outside it must not silently drop the
   * reservoir the link was actually for.
   *
   * Checked once, against a trial inclusion-scoped set, before `applyScope`
   * (and before the extent override just below) ever runs -- not discovered
   * after a narrow paint and corrected with a second one. `findReservoir` is
   * what does the matching, and it never resolves a bare name two
   * reservoirs share (ADR-066: the roster now holds two Lost Creeks and two
   * Clear Lakes) -- only a station id or a qualified label, or a bare name
   * that happens to be unique. Widening falls all the way back to "all"
   * rather than trying to keep half the reader's choice: a summary that said
   * "narrowed to Idaho" while the map plainly held an Oregon reservoir too
   * would be worse than naming the whole region and saying why.
   */
  const wanted = stateFromSearch(window.location.search);
  /* Set here, once, rather than rebuilt as a second literal for this check
   * and a third time below for the scope the map actually draws with: the
   * widening decision has to be made against the same inclusion scope the
   * reader ends up looking at, or a field `ScopeChoice` gains later could go
   * into one copy and not the other, and the two would disagree about
   * whether a linked reservoir survives. `wireFilters`, `applyScope` and
   * everything else below already read the module-level `scope`, so setting
   * it here rather than after this check is what lets this check use it
   * too, instead of a fourth hand-built copy. */
  scope = { lakePowell: wanted.lakePowell, lakeMead: wanted.lakeMead };
  if (reservoirs && openingScope.selection.state !== "all" && wanted.reservoir !== null) {
    const inclusionScoped = overviewScope(reservoirs, scope);
    const linked = findReservoir(inclusionScoped, wanted.reservoir);
    if (linked && !reservoirInState(linked, openingScope.selection.state)) {
      widenedForReservoir = linked;
      openingScope = resolveOpeningScope(
        { state: "all", area: openingSelection.area }, openingRosters);
    }
  }

  /*
   * The opening view follows the chosen scope (S3a, item 2), overriding the
   * fixed `regionExtent()` `loadMap` already set the map to a moment ago --
   * only when a reader actually asked for a place. `scopeChosen` is read
   * from the raw selection rather than the possibly-widened `openingScope`
   * above, the same gate the drought slice uses: an unchosen page keeps its
   * existing framing exactly, rather than every ordinary visit suddenly
   * opening on a box a widening decision just changed.
   *
   * `MapController.setOpeningExtent` (`ui/map.ts`) is what does the actual
   * assignment, so this file never reaches past the controller for the
   * element it wraps. No `await` separates `loadMap` resolving from this
   * call (`Promise.all` above is the only one), so both run in the same
   * synchronous turn: nothing -- no paint, no part of the component's own
   * async view construction -- can observe the element's default extent in
   * between.
   */
  if (scopeChosen) map.setOpeningExtent(openingScope.box);

  if (reservoirs) {
    published = reservoirs;

    /**
     * Redraws everything for the current Lake Powell choice.
     *
     * The scope is not a filter, so nothing here dims: the map gets a new
     * layer, the list gets new rows, and the headline is recomputed. A
     * selected reservoir that leaves the scope is cleared, because leaving
     * the details panel open on a reservoir the map no longer draws is the
     * panel describing something nobody can see.
     */
    const applyScope = (): void => {
      /* `openingScope.selection.state` narrows here, the water-touches rule
       * ADR-060 already names (`reservoirInState`). `?area=` deliberately
       * does not narrow `inScope` a second time -- see the comment where
       * `openingScope` is resolved, below: this page's own `drainageArea`
       * filter already reads the same parameter and already prefix-matches
       * it, through `matchesFilter`/`filterWhere` further down. Narrowing
       * `inScope` by area as well would double-filter the one axis this
       * page already had, and would collapse "N of M" to the narrowed
       * count with no way for a reader to see the wider total again. */
      const possibleInPlace = overviewScope(published, {
        ...scope, lakePowell: "include", lakeMead: "include"
      }).filter((reservoir) =>
        reservoirInState(reservoir, openingScope.selection.state));
      largeReservoirAvailability = {
        lakePowell: possibleInPlace.some(isLakePowell),
        lakeMead: possibleInPlace.some(isLakeMead)
      };
      setLargeReservoirAvailability(largeReservoirAvailability);
      /* Scoped, then narrowed by the reader's state -- which is a place, not
       * a scope dimension, so the rows are still exactly what the scope
       * questions answered. `asScoped` is where that is asserted. */
      inScope = asScoped(overviewScope(published, scope)
        .filter((reservoir) => reservoirInState(reservoir, openingScope.selection.state)));
      updateSummary();
      renderReservoirList();
      map.drawReservoirs(inScope, percentShown);
      if (selection.get() && !findReservoir(inScope, selection.get())) {
        selection.set(null, { source: "scope" });
      }
      /* County and hydrologic area are dependent places. A dead choice would
       * dim every reservoir while its control offers no way back, so it falls
       * to All before the controls reflect this scope. County is valid only
       * after State; area is held by prefix so old region and subregion links
       * continue to filter even though ADR-095 shows only the exact tier. */
      const chosenCounty = filterState.county;
      if (chosenCounty !== null
          && !storageCounties().some((county) => county.fips === chosenCounty)) {
        filterState = { ...filterState, county: null };
      }
      const chosenArea = filterState.drainageArea;
      if (chosenArea !== null && !placeHoldsArea(chosenArea)) {
        filterState = { ...filterState, drainageArea: null };
      }
      reflectStoragePlaceControls();
      applyFilter();
      if (window.__dashboardReady) {
        window.__dashboardReady.reservoirs = inScope.length;
        window.__dashboardReady.drawn = map.status.reservoirsDrawn;
        window.__dashboardReady.symbols = map.status.reservoirSymbols;
        window.__dashboardReady.late = inScope.filter(isLate).length;
        window.__dashboardReady.lakePowell = scope.lakePowell;
        window.__dashboardReady.lakeMead = scope.lakeMead ?? DEFAULT_URL_STATE.lakeMead;
        window.__dashboardReady.listItems =
          document.querySelectorAll("#start-panel .list-btn").length;
      }
    };

    months = monthKeys(published);
    monthIndex = months.length;

    /**
     * Redraws for the month the slider is on.
     *
     * The map, the list and the headline all take their percentage from
     * `percentShown`, so they cannot disagree about which month is on
     * screen. The details panel deliberately does not move: it reports a
     * reservoir's latest reading, its source and whether that reading is
     * late, none of which is a per-month fact.
     */
    const applyMonth = (): void => {
      const month = selectedMonth();
      updateSummary();
      renderReservoirList();
      // The layer already has these reservoirs; only what they show changes.
      map.setPercents(percentShown);
      applyFilter();
      setMonthState(monthIndex, months, month === null
        ? "Showing the newest reading from each reservoir."
        : `Showing the average through ${monthLabel(month)}.`);
      if (window.__dashboardReady) {
        window.__dashboardReady.month = month;
        window.__dashboardReady.drawn = map.status.reservoirsDrawn;
      }
      writeUrl({ ...viewState(), reservoir: selection.get() });
    };

    wireSelection();
    wireTableRow((open) => {
      tableOpen = open;
      if (window.__dashboardReady) window.__dashboardReady.tableOpen = open;
      writeUrl({ ...viewState(), reservoir: selection.get() });
      // The first open is what builds the chart; a later one redraws it only
      // if the rows changed while the row was closed.
      if (open) scheduleRankingChart();
    });
    /* The chart bakes the page's colors into its own config when it is
     * built, so a theme change has to rebuild it -- the cascade cannot
     * reach inside. The key is cleared or the rebuild would be skipped as
     * "the same records". */
    document.addEventListener(THEME_CHANGE_EVENT, () => {
      lastRankingKey = null;
      scheduleRankingChart();
    });
    /* Exactly the rows on screen, raw numbers -- the same array the renderer
     * was handed, so the file cannot hold a different set, order or month. */
    wireTableExport(() => downloadCsv(
      tableCsv(shownRows), overviewCsvFilename(publishedAt)));
    wireTableGeoJson(() => downloadText(
      tableGeoJson(shownRows), reservoirGeoJsonFilename(publishedAt),
      "application/geo+json"));
    document.getElementById("table-map-filter")?.addEventListener("click", () => {
      tableExtentFilter = !tableExtentFilter;
      activeMapBounds = map.currentBounds();
      syncTableMapControls();
      renderReservoirTable();
      lastRankingKey = null;
      scheduleRankingChart();
    });
    document.getElementById("table-selection-filter")?.addEventListener("click", () => {
      tableSelectionFilter = !tableSelectionFilter;
      syncTableMapControls();
      renderReservoirTable();
      lastRankingKey = null;
      scheduleRankingChart();
    });
    map.onExtentChange((bounds) => {
      activeMapBounds = bounds;
      if (!tableExtentFilter) return;
      renderReservoirTable();
      if (tableOpen) scheduleRankingChart();
    });
    map.onMapSelectionChange((selected) => {
      mapSelectedLabels = selected.map((reservoir) => reservoirLabel(reservoir, inScope));
      const wasSelectionFiltered = tableSelectionFilter;
      syncTableMapControls();
      if (tableSelectionFilter || wasSelectionFiltered) {
        renderReservoirTable();
      }
      if (tableOpen) {
        lastRankingKey = null;
        scheduleRankingChart();
      }
    });
    wireFilters(map);
    setMonthControl(months, (index) => {
      monthIndex = Math.max(0, Math.min(months.length, index));
      applyMonth();
    }, () => {
      monthIndex = months.length;
      applyMonth();
    });
    setScopeControl((chosen) => {
      scope = {
        lakePowell: chosen.lakePowell ? "include" : "exclude",
        lakeMead: chosen.lakeMead ? "include" : "exclude"
      };
      applyScope();
      applyMonth();
      writeUrl({ ...viewState(), reservoir: selection.get() });
    });

    /* Restore the whole view a link describes, not just its selection: a
     * filtered, Lake-Powell-included link that opened on an unfiltered
     * dashboard would show numbers that do not match the words around it.
     * `wanted` and `scope` were both already read and set above -- before
     * the opening scope and the deep-link widening it feeds -- rather than
     * a second time here. */
    filterState = {
      storageClass: wanted.storageClass,
      reporting: wanted.reporting,
      county: wanted.county,
      drainageArea: wanted.drainageArea
    };
    /* Read before the first `applyScope`, which is what fills the control. */
    // A link to a month the payload no longer carries opens on the newest
    // reading rather than on nothing.
    const askedFor = wanted.month === null ? -1 : months.indexOf(wanted.month);
    monthIndex = askedFor >= 0 ? askedFor : months.length;
    tableSort = wanted.tableSort;
    tableOpen = wanted.tableOpen;
    /* A link to a period this payload does not offer opens on the payload's
     * own default rather than on nothing -- the same rule the month and the
     * drainage area already follow. */
    if (wanted.baseline && baselineOptions.some((c) => c.id === wanted.baseline)) {
      activeBaselineId = wanted.baseline;
      chosenBaseline = wanted.baseline;
    }
    setTableRowOpen(tableOpen);
    setScopeValue({
      lakePowell: scope.lakePowell === "include",
      lakeMead: scope.lakeMead === "include"
    });
    applyScope();
    applyMonth();

    /* The address bar is connected before the link is read, so restoring a
     * selection writes the same URL back rather than a differently-spelled
     * one -- "?reservoir=deer creek" typed by hand becomes the canonical
     * "?reservoir=Deer%20Creek" the moment it resolves. */
    connectSelectionToUrl(selection, viewState);
    deepLink = findReservoir(inScope, wanted.reservoir);
    /* Stored as the qualified label, not the bare name: a link that resolved
     * "Lost Creek, OR" and was re-stored as "Lost Creek" would be ambiguous
     * again on the very next read (ADR-066). */
    if (deepLink) selection.set(reservoirLabel(deepLink, inScope), { source: "url" });
  }
  wireBaseline();
  applyBaseline();
  await loadContext(map);
  const levelsOffered = await wireLevelControl();
  wirePlaceControls(openingRosters, openingScope.selection);
  /* Reuses the rosters already fetched. The same builder also wires the
   * wide-header action and the mobile menu item every shared-header page
   * carries (ADR-086). Built once: when the first-visit question was asked,
   * the chooser already exists and its header actions are already wired. */
  if (!chooserBuilt) {
    await setupPlaceChooser({
      rosters: openingRosters,
      reservoirStates: published.map((reservoir) =>
        reservoir.waterbody_states ?? reservoir.state),
      askOnFirstVisit
    });
  }

  /* One fact per field, and fields are only ever added (never removed or
   * re-pointed at an expression another field already reads): two fields
   * reading one expression is how a whole map layer was deleted without a
   * test noticing. */
  window.__dashboardReady = {
    engine: "arcgis-5",
    reservoirs: inScope.length,
    drawn: map.status.reservoirsDrawn,
    symbols: map.status.reservoirSymbols,
    reservoirLabels: map.status.reservoirLabels,
    late: inScope.filter(isLate).length,
    lakePowell: scope.lakePowell,
    /* Its own field beside Powell's, because it is its own question: a
     * total with Mead and one without are both true and are not the same
     * measurement (ADR-062). */
    lakeMead: scope.lakeMead ?? DEFAULT_URL_STATE.lakeMead,
    months: months.length,
    month: selectedMonth(),
    basemap: map.status.basemap,
    basemapDegraded: map.status.basemapDegraded,
    basemapReferenceSunk: map.status.basemapReferenceSunk,
    /* Not read from `map.status`: ADR-067 retired the mask itself, so there
     * is no live layer left for the map controller to report on. The field
     * stays rather than being deleted (see its declaration in global.d.ts)
     * and is now permanently the retired value. */
    masked: false,
    boundaryPoints: 0,
    drainageAreas: map.status.drainageAreas,
    drainageLabels: map.status.drainageLabels,
    drainageLabelsUnderReservoirs: map.status.drainageLabelsUnderReservoirs,
    drainageLabelsDeconflicted: map.status.drainageLabelsDeconflicted,
    drainageLevel: map.status.drainageLevel,
    drainageStorageLevel: map.status.drainageStorageLevel,
    /* What the reader chose, and how many choices there were. Two facts, two
     * fields -- `drainageLevel` is what the map drew, which is the same
     * number by a different route and stays its own field (ADR-064). */
    level,
    levelsOffered,
    /* The chosen area, which is not `drainageAreas` -- that one counts the
     * boundaries the map drew. One fact per field. */
    countyFilter: filterStatus.county,
    areaFilter: filterStatus.drainageArea,
    /* Two facts, two fields: which period the panel is measuring against, and
     * how many periods the reader is being offered. The second is what tells
     * a test whether the control should be on screen at all. */
    baseline: activeBaselineId,
    baselineChoices: baselineOptions.length,
    listItems: document.querySelectorAll("#start-panel .list-btn").length,
    filtered: filterStatus.filtered,
    shown: filterStatus.shown,
    selectionOnTop: map.status.selectionOnTop,
    /* Three facts, three fields. `tableRows` counts the rows the table is
     * holding, which is `shown` today and would stop being `shown` the
     * moment either surface changed what it lists -- which is the whole
     * reason to report it separately rather than assume they agree. */
    tableRows: shownRows.length,
    tableSort: `${tableSort.key}-${tableSort.direction}`,
    tableOpen,
    /* Bars the ranking chart is holding, which is not `tableRows`: the chart
     * leaves out a reservoir with no readable percentage, and it is not
     * built at all until the reader opens the row. */
    rankingBars,
    navigationBounds: map.status.navigationBounds,
    minZoom: map.status.minZoom,
    deepLink: deepLink?.name ?? null,
    selected: selection.get(),
    /* S3a. Always the *requested* state, whether or not it could be
     * honoured -- distinct from `openingScope.selection.state` above, which
     * may have been widened back to "all" for a linked reservoir, and
     * distinct from `openingScopeResolved` below, which is "could this be
     * acted on at all" rather than "what was asked for". Not `?area=`: this
     * page's own `areaFilter`, right above, already answers that question,
     * and a second field reading a value close to but not quite the same as
     * the first is worse than no second field. */
    stateFilter: openingSelection.state,
    /* Whether the opening-scope roster actually loaded roster data, as
     * opposed to the empty fallback a failed fetch leaves `state` narrowing
     * to run against with no boxes or place names behind it. */
    openingScopeResolved: openingRosters.areas.length > 0,
    /* The summary's own facts (ADR-153): the headline and its comparison
     * with normal, and the filtered subtotal beside it. */
    ...summaryReadiness(),
    focusRegionShortcut: map.status.focusRegionShortcut,
    mapSelected: map.status.mapSelected,
    tableExtentFilter
  };

  /* The boot reached its end, so a later rejection is somebody else's. */
  booted = true;
}
