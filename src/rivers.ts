/*
 * The river-flow page (ADR-136, ADR-144, ADR-145, ADR-178): a static shell,
 * the runtime `rivers.json`, nothing generated (ADR-002).
 *
 * A map of the gauges, one card for the gauge the reader chose, and a table
 * for each kind of reading. A mark on the map, a row in a table and a
 * `#gauge-` link all choose a gauge. The page once drew every card at once
 * and was over 100 phone screens long. No figure on this page adds two gauges
 * together, and a withdrawn gauge is stated, not measured (ADR-056). The words
 * are the model's; this file is the sequence.
 */
import "@esri/calcite-components/main.css";
import { setAssetPath as setCalciteAssetPath } from "@esri/calcite-components";

import { stateName } from "./data/state-vocabulary";
import { downloadCsv } from "./data/download";
import { loadRivers } from "./data/load";
import {
  EMPTY_OPENING_ROSTERS, loadOpeningRosters, openingSelectionFromSearch,
  type OpeningRosters, type OpeningSelection
} from "./data/opening-scope";
import { offeredStates } from "./data/state-vocabulary";
import {
  FLOW_CLASS_WORDS, FLOW_UNIT, LATE_GROUP_HEADING, NATURAL_GROUP_HEADING, SHAPED_GROUP_HEADING,
  SHAPED_GROUP_SENTENCE, describeGauge, drainageHasGauge, freshnessSentence, gaugeAnchor,
  gaugeInPlace, gaugeMatches, openingGauge, orderGauges, placeCountSentence, riversCsv,
  riversCsvFilename, tableGroups, tableRow, withdrawnSentence
} from "./rivers-model";
import type { RiverPlace, RiverRow } from "./rivers-model";
import { levelFromSearch, writeLevel } from "./state/level";
import { createDrainageMenu, createWhereMenu } from "./ui/where-control";
import type { RiverFlowClass, RiverGauge, RiverPayload } from "./types";
import { setupPlaceChooser } from "./ui/opening-splash";
import { updatePageLinks } from "./ui/page-header";
import { setupPlaceSearch } from "./ui/place-search";
import { riversTemplate } from "./ui/rivers-template";
import type { RiversMapController } from "./ui/rivers-map";
import { wireTheme } from "./ui/theme";
import { renderFlowChart, renderFlowTable } from "./viz/flow-chart";
import { FLOW_ONLY_COLOR, LATE_FILL_ALPHA, RIVER_CLASS_COLORS, RIVER_INK, RIVER_LATE_COLOR, RIVER_SIZES } from "./viz/river-classes";
import "./styles/rivers.css";

setCalciteAssetPath(new URL(/* @vite-ignore */ "../", import.meta.url).href);
const root = document.querySelector<HTMLElement>("#rivers-app");
if (!root) throw new Error("Missing #rivers-app root");

root.innerHTML = riversTemplate(window.location.search);
wireTheme();
void setupPlaceChooser();
setupPlaceSearch("rivers");

const main = root.querySelector<HTMLElement>("#rivers-main");
const list = root.querySelector<HTMLElement>("#rivers-list");
if (!main || !list) throw new Error("Missing #rivers-main");

type RiversReady = NonNullable<Window["__riversReady"]>;

function finish(state: Partial<RiversReady>): void {
  main!.setAttribute("aria-busy", "false");
  window.__riversReady = {
    gauges: 0, rendered: 0, charts: 0, withdrawn: 0, compared: 0, failed: false, placeMenus: 0,
    late: 0, selected: null, map: "waiting", mapped: 0, ...window.__riversReady, ...state
  };
}

function note(text: string, className = "reservoir-note"): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function heading(level: "h2" | "h3" | "h4", text: string, className: string): HTMLHeadingElement {
  const element = document.createElement(level);
  element.className = className;
  element.textContent = text;
  return element;
}

function definitionList(rows: readonly RiverRow[]): HTMLDListElement {
  const dl = document.createElement("dl");
  dl.className = "detail-rows";
  for (const row of rows) {
    const term = document.createElement("dt");
    term.textContent = row.label;
    const definition = document.createElement("dd");
    definition.textContent = row.value;
    dl.append(term, definition);
  }
  return dl;
}

function renderGauge(gauge: RiverGauge): { article: HTMLElement; chart: boolean } {
  const view = describeGauge(gauge);
  const article = document.createElement("article");
  article.className = "river";
  article.id = gaugeAnchor(gauge);
  article.dataset.station = gauge.source_station_id;
  article.dataset.tier = view.tier;
  if (view.comparison?.shortRecord) article.dataset.shortRecord = "true";
  article.append(heading("h3", view.name, "river-name"));
  if (view.where) article.append(note(view.where));
  article.append(note(view.tierNote, `reservoir-note river-${view.tier}`));
  if (view.late) article.append(note(view.late, "detail-late"));

  const reading = document.createElement("section");
  reading.className = "river-reading";
  reading.setAttribute("aria-label", `Flow at ${view.name}`);
  const headline = document.createElement("p");
  headline.className = "detail-headline";
  const value = document.createElement("strong");
  value.textContent = view.headline;
  const basis = document.createElement("span");
  basis.textContent = view.basis;
  headline.append(value, basis);
  reading.append(headline);
  if (view.comparison) {
    const verdict = document.createElement("p");
    verdict.className = "river-class";
    verdict.textContent = view.comparison.label;
    reading.append(verdict, note(view.comparison.detail, "reservoir-note river-band"));
    if (view.comparison.shortRecord) {
      reading.append(note(view.comparison.shortRecord, "reservoir-note river-short"));
    }
  } else if (view.withheld) {
    reading.append(note(view.withheld, "reservoir-note river-withheld"));
  }
  article.append(reading);

  article.append(heading("h4", "Flow in the last 30 days", "reservoir-subhead"));
  const chartHost = document.createElement("div");
  chartHost.className = "trend-chart-host";
  const chart = renderFlowChart(chartHost, view.days, view.name);
  if (chart) article.append(chartHost);
  article.append(renderFlowTable(view.days));

  /* The flow, its comparison and the chart stay in view; the review status,
   * the figures and the source open on request. */
  const more = document.createElement("details");
  more.className = "trend-details river-more";
  const moreSummary = document.createElement("summary");
  moreSummary.textContent = "Details and source";
  more.append(moreSummary, note(view.status, "reservoir-note river-status"), definitionList(view.rows),
    heading("h4", "Source", "reservoir-subhead"), definitionList(view.source));
  article.append(more);
  const links = document.createElement("p");
  links.className = "reservoir-links";
  const link = document.createElement("a");
  link.href = view.pageUrl;
  link.rel = "noopener";
  link.textContent = "Open this gauge's page at the U.S. Geological Survey";
  links.append(link);
  article.append(links);
  return { article, chart };
}

type TableKind = "normal" | "change";

/** A table of gauges. Each name links to the gauge's own address, so a row
 * can be copied, and a plain click shows its card without leaving the row. */
function gaugeTable(gauges: readonly RiverGauge[], kind: TableKind, labelledBy: string,
  onSelect: (station: string) => void): HTMLElement {
  const scroller = document.createElement("div");
  scroller.className = "rivers-table-scroll";
  const table = document.createElement("table");
  table.className = "rivers-table";
  table.setAttribute("aria-labelledby", labelledBy);
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  const columns = kind === "normal"
    ? [["Gauge", null], ["Flow", FLOW_UNIT], ["Day", null], ["Compared with normal", null]] as const
    : [["Gauge", null], ["Flow", FLOW_UNIT], ["Change in 7 days", null], ["Day", null]] as const;
  for (const [text, unit] of columns) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = text;
    if (text === "Flow" || text === "Change in 7 days") cell.className = "rivers-number";
    if (unit) {
      const small = document.createElement("span");
      small.className = "rivers-table-unit";
      small.textContent = unit;
      cell.append(small);
    }
    headRow.append(cell);
  }
  head.append(headRow);
  table.append(head);

  /* The flow tables run to dozens of rows, so the state heads each run of
   * them. The compared table is short, and names the state in the row. */
  let body: HTMLTableSectionElement | null = null;
  let state: string | null = null;
  for (const gauge of gauges) {
    const row = tableRow(gauge);
    if (!body || (kind === "change" && row.state !== state)) {
      body = document.createElement("tbody");
      table.append(body);
      if (kind === "change") {
        const stateRow = document.createElement("tr");
        const cell = document.createElement("th");
        cell.scope = "rowgroup";
        cell.colSpan = columns.length;
        cell.className = "rivers-state";
        cell.textContent = stateName(row.state);
        stateRow.append(cell);
        body.append(stateRow);
      }
      state = row.state;
    }
    const tr = document.createElement("tr");
    tr.dataset.station = row.station;
    tr.dataset.tier = row.tier;
    tr.dataset.late = String(row.late);
    const name = document.createElement("th");
    name.scope = "row";
    const link = document.createElement("a");
    link.href = `#${row.anchor}`;
    link.textContent = row.name;
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      onSelect(row.station);
    });
    name.append(link);
    if (kind === "normal") {
      const where = document.createElement("span");
      where.className = "rivers-table-unit";
      where.textContent = stateName(row.state);
      name.append(where);
    }
    const cellFor = (text: string, className = ""): HTMLTableCellElement => {
      const cell = document.createElement("td");
      /* "Nov 20" stays on one line in a narrow column. */
      cell.textContent = text.replace(/\b([A-Z][a-z]{2}) (\d{1,2})\b/g, "$1\xa0$2");
      if (className) cell.className = className;
      return cell;
    };
    const day = cellFor(row.day, row.late ? "rivers-day rivers-day-late" : "rivers-day");
    tr.append(name, cellFor(row.flow, "rivers-number"), ...(kind === "normal"
      ? [day, cellFor(row.comparison)]
      : [cellFor(row.change, "rivers-number"), day]));
    body.append(tr);
  }
  scroller.append(table);
  return scroller;
}

/** The map's key: shape for the kind of gauge, colour for the comparison. */
function mapKey(): HTMLElement {
  const key = document.createElement("div");
  key.className = "rivers-key";
  const item = (text: string, shape: "diamond" | "circle", fill: string | null, ring: string,
    px = 11): HTMLLIElement => {
    const li = document.createElement("li");
    const mark = document.createElement("span");
    mark.className = `rivers-mark rivers-mark-${shape}`;
    mark.style.setProperty("--mark-fill", fill ?? `rgb(255 255 255 / ${LATE_FILL_ALPHA})`);
    mark.style.setProperty("--mark-ring", ring);
    mark.style.setProperty("--mark-size", `${px}px`);
    mark.setAttribute("aria-hidden", "true");
    li.append(mark, document.createTextNode(text));
    return li;
  };
  const group = (title: string, items: HTMLLIElement[]): void => {
    const label = document.createElement("p");
    label.className = "rivers-key-title";
    label.textContent = title;
    const ul = document.createElement("ul");
    ul.append(...items);
    key.append(label, ul);
  };
  group("Compared with normal for the day", (Object.keys(FLOW_CLASS_WORDS) as RiverFlowClass[])
    .map((id) => item(FLOW_CLASS_WORDS[id], "diamond", RIVER_CLASS_COLORS[id], RIVER_INK)));
  group("Other marks", [
    item("Flow only: not compared with normal", "circle", FLOW_ONLY_COLOR, "#ffffff"),
    item("Late reading", "circle", null, RIVER_LATE_COLOR)
  ]);
  group("Flow, in cubic feet per second", RIVER_SIZES.map((row) =>
    item(row.label, "circle", FLOW_ONLY_COLOR, "#ffffff", row.px + 2)));
  return key;
}

/** How long the map's code may take to arrive. The background and the view
 * have deadlines of their own. */
const MAP_CODE_TIMEOUT_MS = 60000;

interface RiversView {
  /** Show the gauges in a place: count, tables, map and card. */
  setPlace(place: RiverPlace): void;
  /** Show the card for the gauge the address names, when it names one. */
  followHash(): void;
}

function stationFromHash(gauges: readonly RiverGauge[]): string | null {
  let id = window.location.hash.slice(1);
  /* A malformed escape throws, and then the anchor is read as written. */
  try { id = decodeURIComponent(id); } catch { /* as written */ }
  return gauges.find((gauge) => gaugeAnchor(gauge) === id)?.source_station_id ?? null;
}

function buildView(payload: RiverPayload, placeMenus: number,
  controls: HTMLElement | null): RiversView {
  const ordered = orderGauges(payload.gauges);
  let shown: RiverGauge[] = [];
  let selected: string | null = null;
  /* Only a gauge the reader chose, or a link named, goes in the address. */
  let chosen = false;
  let map: RiversMapController | null = null;

  const count = note("", "reservoir-note rivers-count");
  count.setAttribute("role", "status");

  const mapSection = document.createElement("section");
  mapSection.className = "rivers-map";
  mapSection.setAttribute("aria-labelledby", "rivers-map-heading");
  const mapHeading = heading("h2", "Map of the gauges", "rivers-group-heading");
  mapHeading.id = "rivers-map-heading";
  const mapHost = document.createElement("div");
  mapHost.className = "view-map-host rivers-map-host";
  mapSection.append(mapHeading, mapHost, mapKey());

  const card = document.createElement("section");
  card.className = "rivers-selected";
  card.setAttribute("aria-labelledby", "rivers-selected-heading");
  const cardHeading = heading("h2", "Selected gauge", "rivers-selected-heading");
  cardHeading.id = "rivers-selected-heading";
  const cardBody = document.createElement("div");
  card.append(cardHeading, cardBody);

  const tables = document.createElement("div");
  tables.className = "rivers-tables";
  const search = document.createElement("label");
  search.className = "rivers-search";
  search.textContent = "Find a gauge";
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Name, station number or subbasin";
  input.autocomplete = "off";
  search.append(input);
  const matches = note("", "reservoir-note rivers-matches");
  matches.setAttribute("role", "status");
  const groups = document.createElement("div");
  tables.append(search, matches, groups);

  const stage = document.createElement("div");
  stage.className = "rivers-stage";
  stage.append(mapSection, card, tables);
  const empty = note("No published gauge is in this place. Choose another state or "
    + "drainage area.");

  function writeHash(): void {
    const hash = chosen && selected ? `#gauge-${selected}` : "";
    window.history.replaceState(null, "",
      `${window.location.pathname}${window.location.search}${hash}`);
  }

  function markRow(): void {
    for (const row of groups.querySelectorAll<HTMLElement>("tr[data-station]")) {
      const link = row.querySelector("a");
      if (row.dataset.station === selected) link?.setAttribute("aria-current", "true");
      else link?.removeAttribute("aria-current");
    }
  }

  function drawCard(gauge: RiverGauge | null): number {
    selected = gauge?.source_station_id ?? null;
    map?.select(selected);
    markRow();
    if (!gauge) {
      cardBody.replaceChildren();
      return 0;
    }
    const { article, chart } = renderGauge(gauge);
    cardBody.replaceChildren(article);
    return chart ? 1 : 0;
  }

  /** Choose a gauge from a row, a mark or a link, and bring its card to the
   * reader: beside the tables on a wide screen, scrolled to on a phone. */
  function select(station: string): void {
    const gauge = shown.find((entry) => entry.source_station_id === station);
    if (!gauge) return;
    chosen = true;
    finish({ charts: drawCard(gauge), selected: station });
    writeHash();
    const name = cardBody.querySelector<HTMLElement>(".river-name");
    if (!name) return;
    name.tabIndex = -1;
    name.focus({ preventScroll: true });
    if (getComputedStyle(card).position !== "sticky") card.scrollIntoView({ block: "start" });
  }

  function drawTables(): void {
    const query = input.value.trim();
    const found = query ? shown.filter((gauge) => gaugeMatches(gauge, query)) : shown;
    matches.textContent = !query ? "" : found.length === 0 ? "No gauge here matches this search."
      : found.length === 1 ? "One gauge matches this search."
        : `${found.length} gauges match this search.`;
    const { natural, newest, late } = tableGroups(found);
    const children: HTMLElement[] = [];
    const add = (id: string, title: string, gauges: RiverGauge[], kind: TableKind,
      sentence: string | null): void => {
      if (gauges.length === 0) return;
      const section = document.createElement("section");
      section.className = "rivers-group";
      const groupHeading = heading("h2", title, "rivers-group-heading");
      groupHeading.id = id;
      section.append(groupHeading);
      if (sentence) section.append(note(sentence));
      section.append(gaugeTable(gauges, kind, id, select));
      children.push(section);
    };
    add("rivers-natural", NATURAL_GROUP_HEADING, natural, "normal", null);
    add("rivers-newest", SHAPED_GROUP_HEADING, newest, "change", SHAPED_GROUP_SENTENCE);
    /* With no newest flow, the late table is the first one that needs the reason. */
    if (newest.length === 0 && late.length > 0) children.push(note(SHAPED_GROUP_SENTENCE));
    if (late.length > 0) {
      const details = document.createElement("details");
      details.className = "rivers-group rivers-late";
      details.open = query !== "";
      const summary = document.createElement("summary");
      summary.id = "rivers-late";
      summary.textContent = `${LATE_GROUP_HEADING} (${late.length === 1 ? "1 gauge"
        : `${late.length} gauges`})`;
      details.append(summary, gaugeTable(late, "change", "rivers-late", select));
      children.push(details);
    }
    groups.replaceChildren(...children);
    markRow();
  }
  input.addEventListener("input", drawTables);

  const startMap = async (): Promise<void> => {
    finish({ map: "loading" });
    mapHost.setAttribute("aria-busy", "true");
    try {
      const [{ installAnonymousAuthPolicy }, { createRiversMap }] = await Promise.race([
        Promise.all([import("./arcgis/basemaps"), import("./ui/rivers-map")]),
        new Promise<never>((_, reject) => setTimeout(
          () => reject(new Error("the map's code did not arrive in time")), MAP_CODE_TIMEOUT_MS))
      ]);
      /* Before any map or basemap exists: a 401 must fail, never ask a
       * visitor to sign in (src/arcgis/auth.ts). */
      installAnonymousAuthPolicy();
      const placed = shown;
      const started = await createRiversMap(mapHost, payload.gauges, placed, select);
      if (!started.viewReady) throw new Error("the map's view was not ready in time");
      map = started;
      if (placed !== shown) map.show(shown);
      map.select(selected);
      finish({ map: "ready", mapped: map.mapped });
    } catch (error) {
      console.warn("The river map could not start:", error);
      mapHost.replaceChildren(note("The map could not start. The tables below list the same "
        + "gauges.", "chart-empty"));
      finish({ map: "failed" });
    }
    mapHost.setAttribute("aria-busy", "false");
  };

  const children: HTMLElement[] = [];
  if (controls) children.push(controls);
  if (payload.gauges.length > 0) children.push(count, stage, empty);
  if (payload.withdrawn.length > 0) {
    const group = document.createElement("section");
    group.className = "rivers-group";
    group.append(heading("h2", "Not in the current published data", "rivers-group-heading"));
    for (const notice of payload.withdrawn) {
      const article = document.createElement("article");
      article.className = "river";
      article.append(heading("h3", notice.name, "river-name"),
        note(withdrawnSentence(notice), "reservoir-withdrawn"));
      article.append(note("If readings start again, the gauge comes back."));
      group.append(article);
    }
    children.push(group);
  }
  if (children.length === 0) children.push(note("No river gauge is published yet."));
  if (payload.gauges.length > 0) {
    const exportButton = document.createElement("calcite-button");
    exportButton.className = "detail-export";
    exportButton.setAttribute("appearance", "outline");
    exportButton.setAttribute("icon-start", "export");
    exportButton.textContent = "Download the daily flows (CSV file)";
    exportButton.addEventListener("click", () => downloadCsv(
      riversCsv(payload), riversCsvFilename(payload.run_date)));
    children.push(exportButton);
  }
  list!.replaceChildren(...children);

  if (payload.gauges.length > 0) {
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void startMap();
      }, { rootMargin: "600px 0px" });
      observer.observe(mapHost);
    } else void startMap();
  }

  return {
    setPlace(place) {
      shown = ordered.filter((gauge) => gaugeInPlace(gauge, place));
      const states = [...new Set(shown.map((gauge) => stateName(gauge.state)))].sort();
      count.textContent = `${placeCountSentence(shown.length, payload.gauges.length, states)} `
        + freshnessSentence(shown);
      stage.hidden = shown.length === 0;
      empty.hidden = shown.length > 0;
      drawTables();
      const linked = stationFromHash(shown);
      const kept = shown.find((gauge) => gauge.source_station_id === (linked ?? selected));
      chosen = linked !== null || (chosen && kept !== undefined);
      const charts = drawCard(kept ?? openingGauge(shown));
      writeHash();
      map?.show(shown);
      finish({
        gauges: payload.gauge_count, rendered: shown.length, charts,
        withdrawn: payload.withdrawn.length,
        compared: shown.filter((gauge) => gauge.compared_with_normal).length,
        failed: false, placeMenus, late: shown.filter((gauge) => gauge.is_stale).length,
        selected, ...(map ? { mapped: map.mapped } : {})
      });
    },
    followHash() {
      const station = stationFromHash(shown);
      if (station) select(station);
    }
  };
}

/** Write the place into the address bar the way the other pages do, so a
 * copied link opens the same gauges. `state=all` says "everywhere" out
 * loud rather than leaving the first-visit question unanswered. The other
 * pages read an area at their drawn level, so a finer one raises it. */
function writePlace(place: RiverPlace, openingLevel: number): void {
  const params = new URLSearchParams(window.location.search);
  writeLevel(params, Math.max(openingLevel, place.area?.length ?? 0));
  params.set("state", place.state);
  if (place.area === null) params.delete("area");
  else params.set("area", place.area);
  window.history.replaceState(null, "",
    `${window.location.pathname}?${params.toString()}${window.location.hash}`);
}

/** The Where and Drainage area menus, from the published rosters, each
 * offering only places that hold at least one gauge. */
function placeControls(payload: RiverPayload, rosters: OpeningRosters, start: OpeningSelection,
  onChange: (place: RiverPlace) => void): { element: HTMLElement | null; count: number } {
  let place: RiverPlace = { state: start.state, area: start.area };
  const states = offeredStates({ reservoirStates: payload.gauges.map((gauge) => gauge.state) });
  const bar = document.createElement("div");
  bar.className = "rivers-place";
  let drainage: ReturnType<typeof createDrainageMenu> = null;
  const where = createWhereMenu(rosters, start, (pick) => {
    place = { state: pick.value, area: null };
    drainage?.set(place);
    onChange(place);
  }, { states, scale: "m" });
  drainage = createDrainageMenu(rosters, start, (selection) => {
    place = { state: place.state, area: selection.area };
    onChange(place);
  }, {
    scale: "m",
    maxLevel: 8,
    include: (code) => drainageHasGauge(code, payload.gauges, place.state)
  });
  if (where) bar.append(where.element);
  if (drainage) bar.append(drainage.element);
  const count = (where ? 1 : 0) + (drainage ? 1 : 0);
  return { element: count ? bar : null, count };
}

async function run(): Promise<void> {
  try {
    const [payload, rosters] = await Promise.all([
      loadRivers(),
      loadOpeningRosters().catch((error: unknown) => {
        /* The menus are a convenience; the gauges still show without them. */
        console.warn("The place menus could not be built:", error);
        return EMPTY_OPENING_ROSTERS;
      })
    ]);
    const start = openingSelectionFromSearch(window.location.search, 8);
    const level = levelFromSearch(window.location.search);
    /* A saved link may name a subbasin and no level. */
    if (start.area !== null && start.area.length > level) {
      writePlace({ state: start.state, area: start.area }, level);
      updatePageLinks(window.location.search);
    }
    let view: RiversView | null = null;
    const controls = placeControls(payload, rosters, start, (place) => {
      writePlace(place, level);
      updatePageLinks(window.location.search);
      view?.setPlace(place);
    });
    view = buildView(payload, controls.count, controls.element);
    view.setPlace({ state: start.state, area: start.area });
    window.addEventListener("hashchange", () => view?.followHash());
    if (stationFromHash(payload.gauges)) view.followHash();
  } catch (error) {
    console.error("The published river data could not be read:", error);
    list!.replaceChildren(note("The published river data could not be read just now, so "
      + "this page has nothing to show. It is worth reloading later.", "reservoir-error"));
    finish({ failed: true });
  }
}

void run();
