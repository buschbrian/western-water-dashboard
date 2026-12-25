/*
 * The one-reservoir page: a static shell, the runtime payload, and nothing
 * generated.
 *
 * The shape was decided before it was built (docs/OPEN-BACKLOG-SCOPING.md,
 * decision 4): one entry at `reservoir.html?name=...` rather than a build-time
 * shell per reservoir. The page fetches like every other surface here
 * (ADR-002), and because it reads the *published payload* rather than a
 * generated file, a reservoir withdrawn for a quiet feed (ADR-056) still has
 * a page -- one that says the reading was withdrawn instead of one that
 * stopped existing.
 *
 * What is live on this page is everything about the named reservoir; what is
 * text is the rules. As on the methods page, a page that states a number
 * about the data fills that number from the data.
 *
 * ADR-006 applies to every word of the template and of the model's rows.
 */
import "@esri/calcite-components/components/calcite-button";
import "@esri/calcite-components/main.css";
import { setAssetPath as setCalciteAssetPath } from "@esri/calcite-components";

import { downloadCsv } from "./data/download";
import { hydrologicPath } from "./data/hydrologic-path";
import {
  reservoirCsvFilename, reservoirHistoryCsv
} from "./data/export";
import { loadElevationHistory, loadReservoirs, loadUpstreamIndex } from "./data/load";
import {
  answerRows as pickAnswerRows, baselineRows, provenanceRows, requestedName,
  resolveReservoirPage
} from "./reservoir-model";
import type { ReservoirPageState } from "./reservoir-model";
import {
  describeElevation, elevationChart, levelHeadline, notDrawnSentence, referenceLevelGroups,
  referenceLevelText, yearKeyEntries
} from "./reservoir-elevation-model";
import type { ElevationChart, ElevationView } from "./reservoir-elevation-model";
import type { ReservoirPayload } from "./types";
import { renderTrendChart, renderTrendTable } from "./viz/trend";
import { formatAcreFeet, formatDate } from "./viz/format";
import { storageColor } from "./viz/classes";
import { headlinePercent } from "./viz/symbols";
import {
  describeReservoir, percentFullBasis
} from "./state/detail";
import {
  baselineChoices
} from "./state/baseline";
import { reservoirFigures } from "./state/figures-text";
import { createCopyFigures } from "./ui/copy-figures";
import { reservoirSharePicture, reservoirShareUrl } from "./data/share-link";
import { createEmbedView } from "./ui/embed-view";
import { reservoirTemplate } from "./ui/reservoir-template";
import { upstreamSection } from "./ui/upstream-section";
import { setupPlaceChooser } from "./ui/opening-splash";
import { setupPlaceSearch } from "./ui/place-search";
import { createLocationFacts } from "./ui/location-facts";
import { measurementCard } from "./ui/measurement-card";
import { renderElevationYears } from "./viz/elevation-years";
import {
  isShareView, SHARE_CHART_HEIGHT, SHARE_CHART_SCALE, SHARE_TREND_SCALE, shareFrame
} from "./reservoir-share-model";
import { storageShareFrame, type StorageShareFrame } from "./reservoir-storage-share-model";
import { storageHistorySection, drawStorageYears, storageYearKey } from "./ui/storage-history";
import { loadStorageHistory } from "./data/storage-history";
import { storageYears } from "./storage-history-model";
import { reservoirFlowSection, mountUpstreamConditions, mountReservoirContext } from "./ui/reservoir-conditions";
import { wireTheme } from "./ui/theme";
import { stampTheme } from "./ui/theme-stamp";
import { coordinateText } from "./viz/coordinates";
import "./styles/reservoir.css";

setCalciteAssetPath(new URL(/* @vite-ignore */ "../", import.meta.url).href);
const root = document.querySelector<HTMLElement>("#reservoir-app");
if (!root) throw new Error("Missing #reservoir-app root");

/* The share frame (ADR-141) is the page's picture mode, not another page: no
 * navigation, no chooser, always the light theme, and nothing stored. */
const shareView = isShareView(window.location.search);
if (shareView) {
  stampTheme("light");
  document.documentElement.classList.add("share-view");
  root.innerHTML = `<main class="reservoir-share" id="reservoir-main" aria-busy="true"></main>`;
} else {
  root.innerHTML = reservoirTemplate(window.location.search);
  wireTheme();
  void setupPlaceChooser();
  setupPlaceSearch("reservoir");
}

const found = root.querySelector<HTMLElement>("#reservoir-main");
if (!found) throw new Error("Missing #reservoir-main");
/* A narrowed alias: the render helpers below run after this guard, and the
 * checker does not carry a narrowing into another function body. */
const main: HTMLElement = found;
type ReadyFacts = Omit<NonNullable<Window["__reservoirReady"]>, "status">;
const readyFacts: ReadyFacts = {};

function updateReady(facts: ReadyFacts): void {
  Object.assign(readyFacts, facts);
  if (window.__reservoirReady) Object.assign(window.__reservoirReady, facts);
}

function finish(state: ReservoirPageState["status"],
  elevation?: "drawn" | "card" | "none", share?: "level" | "storage" | "none"): void {
  main.setAttribute("aria-busy", "false");
  window.__reservoirReady = {
    ...window.__reservoirReady,
    ...readyFacts,
    status: state, ...(elevation ? { elevation } : {}), ...(share ? { share } : {})
  };
}

/** A paragraph with the class every other state message on this page wears. */
function note(text: string, className = "reservoir-note"): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

function definitionList(rows: readonly { label: string; value: string }[],
  className: string): HTMLDListElement {
  const list = document.createElement("dl");
  list.className = className;
  for (const row of rows) {
    const term = document.createElement("dt");
    term.textContent = row.label;
    const definition = document.createElement("dd");
    definition.textContent = row.value;
    list.append(term, definition);
  }
  return list;
}

/** The reading's dated facts as tiles: each label over its value. */
function answerTiles(
  rows: readonly { label: string; value: string }[], wide: (label: string) => boolean
): HTMLDListElement {
  const list = document.createElement("dl");
  list.className = "reservoir-tiles";
  for (const row of rows) {
    const tile = document.createElement("div");
    /* The seasonal comparison and the gain since the 4-month low are the
     * longest sentences; each takes two columns. */
    if (wide(row.label)) tile.className = "reservoir-tile-wide";
    const term = document.createElement("dt");
    term.textContent = row.label;
    const definition = document.createElement("dd");
    definition.textContent = row.value;
    tile.append(term, definition);
    list.append(tile);
  }
  return list;
}

function sectionHeading(text: string): HTMLHeadingElement {
  const heading = document.createElement("h2");
  heading.className = "reservoir-subhead";
  heading.textContent = text;
  return heading;
}

/** The year key under the elevation chart: which line is which year. */
function yearKey(chart: ElevationChart): HTMLUListElement {
  const list = document.createElement("ul");
  list.className = "elevation-key";
  for (const { tier, text } of yearKeyEntries(chart)) {
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = `elevation-swatch elevation-swatch-${tier}`;
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, document.createTextNode(text));
    list.append(item);
  }
  return list;
}

/** Each water year's highest and lowest level, for a reader who cannot see the lines. */
function yearTable(chart: ElevationChart): HTMLElement {
  const wrapper = document.createElement("details");
  wrapper.className = "trend-details";
  const summary = document.createElement("summary");
  summary.textContent = "Values for each water year";
  const scroller = document.createElement("div");
  scroller.className = "trend-table-scroll";
  const table = document.createElement("table");
  table.className = "trend-table";
  const headRow = document.createElement("tr");
  for (const label of ["Water year", "Highest level", "Lowest level", "Last reading"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headRow.append(cell);
  }
  const head = document.createElement("thead");
  head.append(headRow);
  const body = document.createElement("tbody");
  const reading = (value: { feet: number; date: string } | null): string => value
    ? `${value.feet.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} `
      + `feet on ${formatDate(value.date)}` : "—";
  for (const line of chart.lines) {
    const row = document.createElement("tr");
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = line.label;
    row.append(name);
    for (const value of [line.highest, line.lowest, line.latest]) {
      const cell = document.createElement("td");
      cell.textContent = reading(value);
      row.append(cell);
    }
    body.append(row);
  }
  table.append(head, body);
  scroller.append(table);
  wrapper.append(summary, scroller);
  return wrapper;
}

/**
 * The surface level: the card now, and the water-year chart once the daily
 * history arrives. A history that cannot be read costs the chart and says
 * so; the card is from the reservoir payload and stays.
 */
function elevationSection(view: ElevationView): { section: HTMLElement; chartHost: HTMLElement } {
  const section = document.createElement("section");
  section.className = "reservoir-elevation";
  const cards = document.createElement("div");
  cards.className = "measurement-cards";
  cards.append(measurementCard(view.card, "h2", "reservoir-subhead"));
  section.append(cards);
  if (view.late) section.append(note(view.late, "detail-late"));
  const chartHost = document.createElement("div");
  chartHost.className = "elevation-chart";
  chartHost.setAttribute("aria-busy", "true");
  section.append(chartHost);
  const heading = document.createElement("h3");
  heading.className = "reservoir-minorhead";
  heading.textContent = view.note.heading;
  section.append(heading, ...view.note.paragraphs.map((text) => note(text)));
  const links = document.createElement("ul");
  links.className = "elevation-sources";
  for (const link of view.note.links) {
    const item = document.createElement("li");
    const anchor = document.createElement("a");
    anchor.href = link.href;
    anchor.textContent = link.text;
    item.append(anchor);
    links.append(item);
  }
  section.append(links);
  return { section, chartHost };
}

function fillElevationChart(host: HTMLElement, chart: ElevationChart | null): boolean {
  host.removeAttribute("aria-busy");
  if (!chart) {
    host.replaceChildren(note("The daily levels could not be loaded just now.", "chart-empty"));
    return false;
  }
  const heading = document.createElement("h3");
  heading.className = "reservoir-minorhead";
  heading.textContent = chart.title;
  const svgHost = document.createElement("div");
  svgHost.className = "elevation-chart-host";
  /* A stable target for a later screenshot of this chart alone, read with
   * `window.__reservoirReady.elevation === "drawn"`. */
  svgHost.id = "reservoir-elevation-chart";
  const parts: HTMLElement[] = [heading, svgHost];
  host.replaceChildren(...parts);
  renderElevationYears(svgHost, chart);
  host.append(yearKey(chart));
  if (chart.drawn.length) {
    const levels = document.createElement("ul");
    levels.className = "elevation-levels";
    for (const group of referenceLevelGroups(chart.drawn)) {
      const item = document.createElement("li");
      const anchor = document.createElement("a");
      anchor.href = group.url;
      anchor.textContent = referenceLevelText(group);
      item.append(anchor);
      levels.append(item);
    }
    host.append(levels);
  }
  const outside = notDrawnSentence(chart.notDrawn);
  if (outside) host.append(note(outside));
  host.append(note(chart.explanation), yearTable(chart));
  return true;
}

/**
 * The page for a reservoir in this morning's payload.
 *
 * The reading and its comparisons come from the same builders the storage
 * map's details panel uses, so one page cannot drift from the other: the
 * wording is a rule, and the rule lives in one module.
 *
 * Readiness includes the aerial image: it is page content like any other,
 * and signalling first would have an accessibility checker reading the
 * map's controls half-hydrated. The image carries its own deadline, so the
 * worst case is bounded -- a slow image delays the signal by that deadline
 * and then says it did not arrive.
 */
async function renderFound(payload: ReservoirPayload,
  state: Extract<ReservoirPageState, { status: "found" }>): Promise<void> {
  const { reservoir, label } = state;
  document.title = `${label} — Western Water Dashboard`;

  const view = describeReservoir(
    reservoir, storageColor(headlinePercent(reservoir)),
    payload.default_baseline ?? "recent",
    baselineChoices(payload),
    payload.climate_normals?.minimum_years ?? 0);

  const heading = document.createElement("h1");
  heading.className = "reservoir-name";
  heading.textContent = label;

  const eyebrow = document.createElement("p");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = "Reservoir details";

  const headline = document.createElement("p");
  headline.className = "detail-headline";
  headline.style.setProperty("--detail-class-color", view.color);
  const value = document.createElement("strong");
  value.textContent = view.percent;
  const basis = document.createElement("span");
  /* A reservoir with a reviewed level (ADR-135) leads with two tiles: the
   * level above its named datum, and percent full with the level it is
   * measured against. Every other reservoir keeps the sentence. */
  const level = levelHeadline(reservoir, payload.generated_at);
  basis.textContent = level && headlinePercent(reservoir) !== null
    ? percentFullBasis(reservoir) : view.basis;
  headline.append(value, basis);
  let headlineBlock: HTMLElement = headline;
  if (level) {
    const levelTile = document.createElement("p");
    levelTile.className = "detail-headline reservoir-level-headline";
    const figure = document.createElement("strong");
    figure.textContent = level.figure;
    const datum = document.createElement("span");
    datum.textContent = level.basis;
    levelTile.append(figure, datum);
    headlineBlock = document.createElement("div");
    headlineBlock.className = "reservoir-headline-pair";
    headlineBlock.append(levelTile, headline);
  }

  /* The answer first: how much is stored, how full that is, how it has
   * moved and whether that is normal. Every other row of the details view
   * follows lower down, under the section it belongs to. */
  const stored = view.rows.find((row) => row.label === "Stored now");
  const answerRows = pickAnswerRows(view.rows, view.baseline.label);
  const restRows = view.rows.filter((row) =>
    row !== stored && !answerRows.includes(row) && row.label !== "Measured by");
  const peakRows = restRows.filter((row) => row.label === "Highest value this year");
  const factRows = restRows.filter((row) => row.label !== "Highest value this year");

  const children: (HTMLElement | SVGElement)[] = [eyebrow, heading];
  if (view.late) children.push(note(view.late, "detail-late"));
  if (stored) {
    const figure = document.createElement("p");
    figure.className = "reservoir-storage";
    const label = document.createElement("span");
    label.textContent = stored.label;
    const amount = document.createElement("strong");
    amount.textContent = stored.value;
    figure.append(label, amount);
    children.push(figure);
  }
  children.push(headlineBlock, answerTiles(answerRows, (label) =>
    label === view.baseline.label || label === "Since the 4-month low"));

  // The same figures as sentences, with their dates and source, to copy.
  const figures = reservoirFigures({
    reservoir, label, runDate: payload.generated_at,
    baseline: payload.default_baseline ?? "recent", choices: baselineChoices(payload),
    minimumYears: payload.climate_normals?.minimum_years ?? 0
  });
  if (figures) {
    let previewUrl = window.location.href;
    void reservoirShareUrl(reservoir.source_station_id, previewUrl).then((url) => { previewUrl = url; });
    const copy = createCopyFigures({
      id: "reservoir-figures", level: 2, headingClass: "reservoir-subhead",
      url: () => previewUrl
    });
    copy.update(figures);
    void reservoirSharePicture(reservoir.source_station_id, window.location.href).then((href) => {
      copy.setPicture(href);
      updateReady({ sharePicture: href !== null });
    });
    children.push(copy.element);
  }

  // The twelve months, drawn by the same SVG builder the details panel uses.
  const chartHost = document.createElement("div");
  chartHost.className = "trend-chart-host";
  const chart = renderTrendChart(chartHost, view.months, view.name);
  const table = renderTrendTable(view.months);
  if (chart || table) {
    children.push(sectionHeading("The last 12 months"));
    if (chart) children.push(chartHost);
    if (table) children.push(table);
  }

  // The reviewed surface level (ADR-135), only where the roster gave one.
  const storageHistory = storageHistorySection(reservoir, (storageHistory) => {
    updateReady({ storageHistory });
  });
  children.push(storageHistory.element);
  const elevationView = describeElevation(reservoir, payload.generated_at);
  const elevationParts = elevationView ? elevationSection(elevationView) : null;
  if (elevationParts) children.push(elevationParts.section);
  const flowSection = reservoirFlowSection(reservoir, payload.generated_at);
  if (flowSection) children.push(flowSection);

  // Both comparisons, each saying how many years stand behind it. A reader
  // who wants only one is on the map page; here they can see what choosing
  // would change.
  const baselines = baselineRows(reservoir).map((row) => ({
    label: row.label,
    value: row.normalAf === null
      ? "No comparison available."
      : `${formatAcreFeet(row.normalAf)} acre-feet, ${row.percentOfNormal ?? 0}% `
        + `of normal now, from ${row.sampleYears} year${row.sampleYears === 1 ? "" : "s"}`
        + `${row.coversFullPeriod ? "" : " (part of the period)"}`
  }));
  if (baselines.length || peakRows.length) {
    children.push(sectionHeading("Comparisons"));
    children.push(definitionList([...baselines, ...peakRows], "detail-rows"));
  }

  // What the committed trace says sits above this reservoir (ADR-077); the
  // section fills in when the index arrives and stays empty if it does not.
  const upstreamHost = document.createElement("div");
  upstreamHost.className = "reservoir-upstream";
  children.push(upstreamHost);

  const location = createLocationFacts(
    hydrologicPath(reservoir.huc6, reservoir.huc6_name, payload.watersheds ?? {},
      reservoir.huc8, reservoir.huc8_name),
    coordinateText(reservoir.lat, reservoir.lon));
  const provenance = provenanceRows(reservoir);
  const countyRows = provenance.filter((row) => row.label === "County");
  children.push(sectionHeading("Location"));
  if (location) children.push(location);
  if (countyRows.length) children.push(definitionList(countyRows, "detail-rows"));

  // The reservoir's own ground, from Esri's World Imagery. Mounted after
  // the page is on screen and outside the readiness signal: a slow image
  // must not hold the page's facts hostage, and its own deadline replaces
  // it with a sentence rather than an empty box.
  const imageryHost = document.createElement("div");
  imageryHost.className = "reservoir-imagery-host";
  imageryHost.setAttribute("aria-busy", "true");
  const imageryHeading = sectionHeading("From above");
  imageryHeading.className = "reservoir-minorhead";
  children.push(imageryHeading, imageryHost);

  // Where the numbers come from, plus the record itself.
  const record = [
    /* Through the same formatter every other date on this page goes
     * through. It was printed raw, so one line of the Source list read
     * "2015-01-01" while "Reading date" a screen above read "Aug 29, 2026"
     * -- the machine form of a date, in front of a reader, on a page where
     * the reader form was already in use. */
    { label: "Record starts", value: formatDate(reservoir.first_obs) },
    {
      label: "Readings held",
      value: `${reservoir.n_obs} readings over ${reservoir.years_of_record} years`
    }
  ];
  children.push(sectionHeading("Sources"));
  children.push(definitionList([
    ...provenance.filter((row) => row.label !== "County"),
    ...factRows, ...record], "detail-rows"));
  children.push(note(view.note));

  const mapLink = document.createElement("p");
  mapLink.className = "reservoir-links";
  const link = document.createElement("a");
  link.href = `./?reservoir=${encodeURIComponent(label)}`;
  link.textContent = "See this reservoir on the storage map";
  mapLink.append(link);
  children.push(mapLink);

  const exportButton = document.createElement("calcite-button");
  exportButton.className = "detail-export";
  exportButton.setAttribute("appearance", "outline");
  exportButton.setAttribute("icon-start", "export");
  exportButton.textContent = "Download this reservoir (CSV file)";
  exportButton.addEventListener("click", () => void downloadCsv(
    reservoirHistoryCsv(reservoir),
    reservoirCsvFilename(label, payload.generated_at.slice(0, 10))));
  children.push(exportButton);

  main.replaceChildren(...children);
  const imageryReady = (async () => { try {
    const imagery = await import("./ui/reservoir-imagery");
    await imagery.mountReservoirImagery(imageryHost, {
      label, lon: reservoir.lon, lat: reservoir.lat
    });
  } catch {
    /* The dynamic import itself failing is the same honest outcome as the
       image timing out: say so and stop claiming to be busy. */
    imageryHost.replaceChildren(note(
      "The aerial image could not be loaded just now.", "chart-empty"));
    imageryHost.removeAttribute("aria-busy");
  } })();
  // A missing index costs the upstream section and nothing else; a screen
  // inside it is stated as what it is rather than shown as an empty count.
  const upstreamReady = (async () => { try {
    const index = await loadUpstreamIndex();
    const station = reservoir.source_station_id;
    const trace = station === null ? null : index.traces[station];
    if (trace && station) {
      upstreamHost.append(...upstreamSection(trace, payload.reservoirs, station));
      mountUpstreamConditions(upstreamHost, trace, station, (upstreamConditions) => updateReady({ upstreamConditions }));
      mountReservoirContext(upstreamHost, trace, station, payload.generated_at, (context) => updateReady({ context }));
      const embed = createEmbedView("reservoir-embed", [{
        label: "Reservoir and water upstream", title: `Water stored at and above ${label}`,
        request: { ok: true, view: "upstream", reservoir: station, theme: null }
      }]);
      if (embed) upstreamHost.append(embed);
    }
  } catch {
    console.error("The upstream index could not be read:");
  } })();
  const elevationReady = (async (): Promise<"drawn" | "card" | "none"> => {
    if (!elevationParts) return "none";
    try {
      const history = await loadElevationHistory();
      const entry = history.reservoirs.find(
        (candidate) => candidate.source_station_id === reservoir.source_station_id);
      const drawn = fillElevationChart(elevationParts.chartHost,
        entry ? elevationChart(reservoir, entry) : null);
      return drawn ? "drawn" : "card";
    } catch (error) {
      console.warn("The elevation history could not be read; the chart is omitted:", error);
      fillElevationChart(elevationParts.chartHost, null);
      return "card";
    }
  })();
  storageHistory.mount();
  const [, , elevationState] = await Promise.all([imageryReady, upstreamReady, elevationReady]);
  finish("found", elevationState);
}

function shareText(tag: "p" | "h1", className: string, content: string): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = content;
  return element;
}

/**
 * The storage frame (ADR-154): stored water, percent full with its basis,
 * the comparison with its period and years, and the twelve months. The chart
 * takes the height the words leave, so a long name or a long comparison
 * shortens the chart and never pushes the source line out of the picture.
 */
function renderStorageShare(frame: StorageShareFrame): boolean {
  main.classList.add("reservoir-share-storage");
  const title = document.createElement("div");
  title.className = "share-title";
  title.append(shareText("p", "share-site", "Western Water Dashboard"),
    shareText("h1", "reservoir-name", frame.name),
    shareText("p", "share-date", frame.readingDate));
  if (frame.late) title.append(shareText("p", "share-late", frame.late));
  const figures = document.createElement("div");
  figures.className = "share-level";
  if (frame.full) {
    figures.append(shareText("p", "share-figure", frame.full.percent),
      shareText("p", "share-basis", frame.full.basis),
      shareText("p", "share-stored", `Stored now: ${frame.storage}`));
  } else {
    figures.append(shareText("p", "share-figure", frame.storage),
      shareText("p", "share-basis", "stored now"));
  }
  const head = document.createElement("header");
  head.className = "share-head";
  head.append(title, figures);
  const comparison = shareText("p", "share-comparison",
    `${frame.comparison.label}: ${frame.comparison.value}${
      frame.comparison.value.endsWith(".") ? "" : "."}${
      frame.partialPeriod ? ` ${frame.partialPeriod}` : ""}`);
  const chartHost = document.createElement("div");
  chartHost.className = "trend-chart-host";
  chartHost.id = "reservoir-trend-chart";
  const key = document.createElement("ul");
  key.className = "trend-key share-key";
  for (const [swatch, label] of [
    ["trend-key-bar", "Average storage for each month"],
    ["trend-key-line", "Normal value"]
  ] as const) {
    const entry = document.createElement("li");
    entry.className = "trend-key-entry";
    const mark = document.createElement("span");
    mark.className = swatch;
    mark.setAttribute("aria-hidden", "true");
    entry.append(mark, label);
    key.append(entry);
  }
  const foot = document.createElement("footer");
  foot.className = "share-foot";
  foot.append(key, shareText("p", "share-source", frame.source));
  main.replaceChildren(head, comparison, chartHost, foot);
  const room = chartHost.getBoundingClientRect().height;
  return renderTrendChart(chartHost, frame.months, frame.name, {
    scale: SHARE_TREND_SCALE, table: false,
    ...(room > 0 ? { height: room / SHARE_TREND_SCALE } : {})
  });
}

/**
 * The share frame: the name, the level with its datum, the reading date and
 * the water-year chart, drawn large enough to read on a link card (ADR-141).
 * A reservoir with no reviewed level, or a history that cannot be read, gets
 * the storage frame instead (ADR-154) and asks for no level history. The
 * deploy never saves an empty frame as a success: `elevation` says `drawn`
 * only when the level chart is on the page, and `share` says which frame is.
 */
async function renderShare(payload: ReservoirPayload,
  state: Extract<ReservoirPageState, { status: "found" }>): Promise<void> {
  const { reservoir, label } = state;
  document.title = `${label} — Western Water Dashboard`;
  const history = !reservoir.elevation ? null
    : await loadElevationHistory().catch((error: unknown) => {
      console.warn("The elevation history could not be read; the level frame is omitted:", error);
      return null;
    });
  const entry = history?.reservoirs.find(
    (candidate) => candidate.source_station_id === reservoir.source_station_id);
  const chart = entry ? elevationChart(reservoir, entry) : null;
  const frame = chart ? shareFrame(reservoir, label, payload.generated_at) : null;
  if (!chart || !frame) {
    const level = reservoir.elevation ? "card" : "none";
    const storage = storageShareFrame({
      reservoir, label, baseline: payload.default_baseline ?? "recent",
      choices: baselineChoices(payload),
      minimumYears: payload.climate_normals?.minimum_years ?? 0
    });
    if (storage && renderStorageShare(storage)) {
      updateReady({ storageHistory: "unavailable" });
      try {
        const history = await loadStorageHistory(reservoir.source_station_id);
        const years = history ? storageYears(history, reservoir.as_of) : null;
        const host = main.querySelector<HTMLElement>("#reservoir-trend-chart");
        if (years && host) {
          const room = host.getBoundingClientRect().height;
          drawStorageYears(host, years, { scale: SHARE_TREND_SCALE,
            ...(room > 0 ? { height: room / SHARE_TREND_SCALE } : {}) });
          const key = main.querySelector(".share-key");
          const next = storageYearKey(years);
          next.classList.add("share-key");
          key?.replaceWith(next);
          updateReady({ storageHistory: "drawn" });
        }
      } catch (error) { console.warn("The storage share frame keeps its monthly chart:", error); }
      return finish("found", level, "storage");
    }
    main.classList.remove("reservoir-share-storage");
    const heading = document.createElement("h1");
    heading.className = "reservoir-name";
    heading.textContent = label;
    main.replaceChildren(heading, note("No storage chart can be shown for this reservoir."));
    return finish("found", level, "none");
  }

  const text = shareText;
  const title = document.createElement("div");
  title.append(text("p", "share-site", "Western Water Dashboard"),
    text("h1", "reservoir-name", frame.name), text("p", "share-date", frame.readingDate));
  const level = document.createElement("div");
  level.className = "share-level";
  level.append(text("p", "share-figure", frame.level), text("p", "share-basis", frame.basis));
  const head = document.createElement("header");
  head.className = "share-head";
  head.append(title, level);
  const chartHost = document.createElement("div");
  chartHost.className = "elevation-chart-host";
  chartHost.id = "reservoir-elevation-chart";
  const key = yearKey(chart);
  key.classList.add("share-key");
  const foot = document.createElement("footer");
  foot.className = "share-foot";
  foot.append(key, text("p", "share-source", frame.source));
  main.replaceChildren(head, chartHost, foot);
  const drawn = renderElevationYears(chartHost, chart,
    { scale: SHARE_CHART_SCALE, height: SHARE_CHART_HEIGHT });
  finish("found", drawn ? "drawn" : "card", "level");
}

/**
 * The page for a reservoir the roster withdrew (ADR-056).
 *
 * The notice carries no measurement, so neither does this page: the name,
 * when the reading was last real, and who published it. That is enough to
 * keep a shared link honest without publishing a figure the pipeline no
 * longer stands behind.
 */
function renderWithdrawn(
  state: Extract<ReservoirPageState, { status: "withdrawn" }>): void {
  document.title = `${state.name} — Western Water Dashboard`;
  const heading = document.createElement("h1");
  heading.className = "reservoir-name";
  heading.textContent = state.name;

  const children: HTMLElement[] = [
    note("Reservoir details", "eyebrow"),
    heading,
    /* The date goes through the same formatter as every other date a reader
     * sees. It was interpolated raw, so the one sentence a withdrawn
     * reservoir has read "It was last read 2024-03-15." -- a machine date in
     * the middle of a plain-English sentence. */
    note("This reservoir is not in the current published data. Its feed went "
      + "quiet for longer than the publication window, so the site stopped "
      + `showing it. It was last read ${
        state.lastRead ? formatDate(state.lastRead) : "at an unknown date"
      }.`, "reservoir-withdrawn")
  ];
  if (state.sourceLabel) {
    children.push(note(`Its readings came from the ${state.sourceLabel}.`,
      "reservoir-note"));
  }
  children.push(note("If readings start again, the reservoir comes back, "
    + "and this link will show it."));
  main.replaceChildren(...children);
  finish("withdrawn");
}

/** A reviewed hold names the issue without displaying the old measurement. */
function renderHeld(state: Extract<ReservoirPageState, { status: "held" }>): void {
  const { notice } = state;
  document.title = `${notice.name} — Western Water Dashboard`;
  const heading = sectionHeading(notice.name);
  const title = document.createElement("h1");
  title.className = "reservoir-name";
  title.textContent = heading.textContent;
  const evidence = document.createElement("a");
  evidence.href = notice.source_url;
  evidence.textContent = "Read the source for this review";
  main.replaceChildren(note("Reservoir details", "eyebrow"), title,
    note("This reservoir is not in the current published data."), note(notice.reason),
    note(`Reviewed ${formatDate(notice.reviewed_on)}.`), evidence);
  finish("held");
}

/** No such name, and no withdrawal either. */
function renderUnknown(
  state: Extract<ReservoirPageState, { status: "unknown" }>): void {
  const heading = document.createElement("h1");
  heading.className = "reservoir-name";
  heading.textContent = "No reservoir by that name";
  const requested = note(`The link asked for \u201C${state.requested}\u201D, `
    + "and no published reservoir carries that name or identifier. If two "
    + "reservoirs share a name, the link must carry the state as well -- "
    + "\u201CLost Creek, OR\u201D, the way the storage map writes it.");
  main.replaceChildren(
    note("Reservoir details", "eyebrow"), heading, requested,
    note("Every published reservoir is listed in the storage charts, and "
      + "every name on it links from there.", "reservoir-links"));
  finish("unknown");
}

/** A bare `reservoir.html` link: say what the page is for. */
function renderLanding(): void {
  const heading = document.createElement("h1");
  heading.className = "reservoir-name";
  heading.textContent = "One reservoir at a time";
  main.replaceChildren(
    note("Reservoir details", "eyebrow"),
    heading,
    note("This page shows one reservoir's storage, its comparisons and its "
      + "sources. Add ?name= to the address, with the reservoir's name -- or "
      + "open the storage map and choose one; every reservoir has a page "
      + "like this one."),
    note("A name shared by two reservoirs needs the state too, exactly as "
      + "the storage map writes it: \u201CLost Creek, OR\u201D.",
      "reservoir-links"));
  finish("none");
}

async function run(): Promise<void> {
  if (requestedName(window.location.search) === null) return renderLanding();
  try {
    const payload = await loadReservoirs();
    const state = resolveReservoirPage(payload, window.location.search);
    switch (state.status) {
      case "found": return shareView ? renderShare(payload, state) : renderFound(payload, state);
      case "withdrawn": return renderWithdrawn(state);
      case "held": return renderHeld(state);
      case "unknown": return renderUnknown(state);
      case "none": return renderLanding();
    }
  } catch (error) {
    console.error("The published data could not be read:", error);
    main.replaceChildren(
      note("Reservoir details", "eyebrow"),
      note("The published data could not be read just now, so this page has "
        + "nothing to show. It is worth reloading later.", "reservoir-error"));
    finish("unknown");
  }
}

void run();
