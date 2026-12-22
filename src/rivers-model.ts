/*
 * The words and rows the river-flow page is made of (ADR-136, ADR-144, ADR-145).
 *
 * Pure: a gauge record in, sentences and labelled rows out. A gauge has no
 * full level and no rank. A shaped gauge has no normal; a natural gauge's
 * newest flow is worded against the day's normal range from the payload,
 * never one computed here. Nothing adds two gauges together or calls one a
 * reservoir's inflow.
 */
import { serializeCsv } from "./data/export";
import { FULL_RECORD_YEARS } from "./data/rivers-validate";
import type {
  NaturalRiverGauge, RiverDay, RiverFlowClass, RiverGauge, RiverPayload, WithdrawnGauge
} from "./types";
import { formatDate, formatShortDate } from "./viz/format";

export interface RiverRow {
  label: string;
  value: string;
}

export interface RiverDayView {
  date: string;
  /** "Oct 26" for the axis; `fullLabel` carries the year for the table. */
  label: string;
  fullLabel: string;
  cfs: number | null;
  value: string;
  status: string;
}

/** A natural gauge's comparison: the class in words and what it rests on. */
export interface RiverComparison {
  label: string;
  detail: string;
  /** Said beside the comparison when the band rests on fewer than 30 years. */
  shortRecord: string | null;
}

export interface RiverView {
  name: string;
  where: string;
  tier: RiverGauge["tier"];
  /** Why this gauge is or is not compared with normal. */
  tierNote: string;
  comparison: RiverComparison | null;
  /** A natural gauge's reason for no comparison today, or null. */
  withheld: string | null;
  late: string | null;
  headline: string;
  basis: string;
  status: string;
  rows: RiverRow[];
  days: RiverDayView[];
  source: RiverRow[];
  pageUrl: string;
}

const STATE_NAMES: Record<string, string> = {
  AZ: "Arizona", CO: "Colorado", NM: "New Mexico", UT: "Utah", WY: "Wyoming"
};

export const FLOW_UNIT = "cubic feet per second";

/** 33,800 and 179 and 0.25: the survey's own precision, no trailing zeros. */
export function formatFlow(value: number | null): string {
  return value === null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** The rivers page's reading and normal range, at three significant figures
 * (ADR-145): 101, 15.4, 7.62, 33.8, 0.05. A value of 100 or more is a whole
 * number with separators. No trailing zero is added; the payload keeps full
 * precision. */
export function formatFlowFigures(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return Math.abs(value) >= 100
    ? value.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : value.toLocaleString("en-US", { maximumSignificantDigits: 3 });
}

function signed(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatFlow(Math.abs(value))}`;
}

/** The sentence every shaped gauge carries, true whether dams store the
 * water or canals take it out (decision R8 is still open). */
export const SHAPED_SENTENCE =
  "Dams upstream store and release water, so this flow is not compared with normal.";

/** The sentence every natural gauge carries (ADR-144). */
export const NATURAL_SENTENCE =
  "Little or no water is stored upstream, so this flow is compared with normal for the date.";

/** WaterWatch's five class names. */
export const FLOW_CLASS_WORDS: Record<RiverFlowClass, string> = {
  much_below_normal: "Much below normal",
  below_normal: "Below normal",
  normal: "Normal",
  above_normal: "Above normal",
  much_above_normal: "Much above normal"
};

/** "October 30": the calendar day a band belongs to, with no year. */
export function calendarDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString("en-US", {
    month: "long", day: "numeric", timeZone: "UTC"
  });
}

function cfsText(value: number): string {
  return `${formatFlowFigures(value)} ${FLOW_UNIT}`;
}

/** "The U.S. Geological Survey has 22 years of record for this date, fewer
 * than the usual 30." */
export function shortRecordSentence(years: number): string {
  return `The U.S. Geological Survey has ${years} years of record for this date, `
    + `fewer than the usual ${FULL_RECORD_YEARS}.`;
}

/** What a natural gauge says about today against normal, or why it says nothing. */
export function describeComparison(gauge: NaturalRiverGauge): {
  comparison: RiverComparison | null; withheld: string | null; rows: RiverRow[]; source: RiverRow[];
} {
  const day = calendarDay(gauge.as_of);
  if (!gauge.compared_with_normal) {
    const why = gauge.normal_withheld === "ten_years_or_fewer"
      ? "the U.S. Geological Survey has 10 or fewer years of record for this date"
      : "the U.S. Geological Survey gives no normal range for this date";
    return { comparison: null, withheld: `This flow is not compared with normal for ${day}: ${why}.`,
      rows: [], source: [] };
  }
  const band = gauge.normal_band;
  const short = gauge.short_record ? ` (fewer than the usual ${FULL_RECORD_YEARS})` : "";
  return {
    comparison: {
      label: `${FLOW_CLASS_WORDS[gauge.flow_class]} for ${day}`,
      detail: `Normal for this date is ${formatFlowFigures(band.p25)} to ${cfsText(band.p75)}: `
        + `the middle half of the approved daily values in ${band.years} years of record.`,
      shortRecord: gauge.short_record ? shortRecordSentence(band.years) : null
    },
    withheld: null,
    rows: [
      { label: `Normal range for ${day}`,
        value: `${formatFlowFigures(band.p25)} to ${cfsText(band.p75)}` },
      { label: `Median for ${day}`, value: cfsText(band.p50) },
      { label: "Much below normal", value: `Under ${cfsText(band.p10)}` },
      { label: "Much above normal", value: `Over ${cfsText(band.p90)}` },
      { label: "Years compared",
        value: `${band.years} years with an approved value on this date${short}` }
    ],
    source: [
      { label: "Normal range", value: "Daily values the U.S. Geological Survey approved, "
        + `for each date in the record. Read ${formatDate(band.retrieved)}.` }
    ]
  };
}

/** The state the survey's station name ends with, when it is not the gauge's own. */
function namedForState(gauge: RiverGauge): string | null {
  const code = /,\s*([A-Z]{2})\.?$/.exec(gauge.usgs_name.trim())?.[1];
  return code && code !== gauge.state ? STATE_NAMES[code] ?? null : null;
}

export function whereSentence(gauge: RiverGauge): string {
  const state = STATE_NAMES[gauge.state];
  const place = state ? `This gauge is in ${state}.` : "";
  const named = state ? namedForState(gauge) : null;
  const naming = named
    ? ` The U.S. Geological Survey names it for a place in ${named}.`
    : "";
  const toward = gauge.flows_toward
    ? ` The river flows on toward ${gauge.flows_toward}.`
    : "";
  return `${place}${naming}${toward}`.trim();
}

/** What the survey says about a value's review, in words. */
export function approvalText(approval: string | null): string {
  switch (approval) {
    case "Provisional":
      return "Provisional. The U.S. Geological Survey can still revise this value.";
    case "Approved":
      return "Approved by the U.S. Geological Survey.";
    case null:
      return "The U.S. Geological Survey gives no review status for this value.";
    default:
      return `Review status from the U.S. Geological Survey: ${approval}.`;
  }
}

function shortApproval(day: RiverDay): string {
  if (day.cfs === null && day.approval === null) return "No value";
  const status = day.approval === "Provisional" ? "Provisional"
    : day.approval === "Approved" ? "Approved"
      : day.approval ?? "No status";
  const flags = day.qualifiers.map((q) => (q === "ESTIMATED" ? "estimated" : q));
  return flags.length ? `${status}, ${flags.join(", ")}` : status;
}

export function qualifierText(qualifiers: readonly string[]): string | null {
  if (qualifiers.length === 0) return null;
  const words = qualifiers.map((q) => (q === "ESTIMATED" ? "estimated" : q));
  return `The U.S. Geological Survey marks this value as ${words.join(", ")}.`;
}

export function lateMessage(gauge: RiverGauge): string | null {
  const parts: string[] = [];
  if (gauge.is_stale) {
    parts.push(gauge.days_stale === 1
      ? "This reading is late by one day."
      : `This reading is late by ${gauge.days_stale} days.`);
  }
  if (!gauge.fetch_ok) {
    parts.push("The newest request for this gauge failed, so this is the last "
      + "reading this site received.");
  }
  return parts.length ? parts.join(" ") : null;
}

export function riverDays(gauge: RiverGauge): RiverDayView[] {
  return gauge.daily.map((day) => ({
    date: day.date,
    label: formatShortDate(day.date),
    fullLabel: formatDate(day.date),
    cfs: day.cfs,
    value: day.cfs === null ? "No value" : formatFlow(day.cfs),
    status: shortApproval(day)
  }));
}

export function describeGauge(gauge: RiverGauge): RiverView {
  const change = gauge.change_7d_cfs === null || gauge.change_7d_reference_date === null
    ? "No reading 7 days earlier to compare with."
    : `${signed(gauge.change_7d_cfs)} ${FLOW_UNIT} since ${formatDate(gauge.change_7d_reference_date)}`;
  const status = [approvalText(gauge.current_approval), qualifierText(gauge.current_qualifiers)]
    .filter((part): part is string => part !== null).join(" ");
  const area = gauge.drainage_area_sq_mi === null
    ? null : `${gauge.drainage_area_sq_mi.toLocaleString("en-US")} square miles`;
  const normal = gauge.tier === "natural" ? describeComparison(gauge)
    : { comparison: null, withheld: null, rows: [], source: [] };
  return {
    name: gauge.name,
    where: whereSentence(gauge),
    tier: gauge.tier,
    tierNote: gauge.tier === "natural" ? NATURAL_SENTENCE : SHAPED_SENTENCE,
    comparison: normal.comparison,
    withheld: normal.withheld,
    late: lateMessage(gauge),
    headline: `${formatFlowFigures(gauge.current_cfs)} ${FLOW_UNIT}`,
    basis: `mean flow on ${formatDate(gauge.as_of)}`,
    status,
    rows: [
      { label: "Reading date", value: formatDate(gauge.as_of) },
      ...normal.rows,
      { label: "Change in 7 days", value: change },
      { label: "Highest in 30 days",
        value: `${formatFlow(gauge.window_high_cfs)} ${FLOW_UNIT} on ${formatDate(gauge.window_high_date)}` },
      { label: "Lowest in 30 days",
        value: `${formatFlow(gauge.window_low_cfs)} ${FLOW_UNIT} on ${formatDate(gauge.window_low_date)}` },
      { label: "Days with a value", value: `${gauge.reported_days} of ${gauge.daily.length}` },
      { label: "Provisional values",
        value: `${gauge.provisional_days} of ${gauge.reported_days}` }
    ],
    days: riverDays(gauge),
    source: [
      { label: "Publisher", value: gauge.source_label },
      { label: "Station", value: gauge.source_station_id },
      { label: "Station name at the publisher", value: gauge.usgs_name },
      { label: "Measurement", value: "Daily mean flow, in cubic feet per second" },
      ...(area ? [{ label: "Drainage area", value: area }] : []),
      { label: "Subbasin", value: `${gauge.huc8_name} (${gauge.huc8})` },
      ...normal.source
    ],
    pageUrl: gauge.usgs_page
  };
}

/** One row of the gauge tables (ADR-178). */
export interface RiverTableRow {
  station: string;
  /** The id the gauge's card takes, which the row links to. */
  anchor: string;
  name: string;
  state: string;
  flow: string;
  change: string;
  /** The reading's own day, "Nov 4, late" when it is late. */
  day: string;
  comparison: string;
  tier: RiverGauge["tier"];
  late: boolean;
}

/** The three tables: gauges compared with normal, newest readings first;
 * then flow alone, with late readings kept apart from current ones. */
export interface RiverTables {
  natural: RiverGauge[];
  newest: RiverGauge[];
  late: RiverGauge[];
}

/** The two tiers the page tells apart, natural gauges first. */
export interface RiverGroups {
  natural: RiverGauge[];
  shaped: RiverGauge[];
}

export const NATURAL_GROUP_HEADING = "Compared with normal";
export const SHAPED_GROUP_HEADING = "Flow only: dams upstream";
export const LATE_GROUP_HEADING = "Flow only: late readings";
export const SHAPED_SUMMARY = "Not compared: dams upstream";
export const SHAPED_GROUP_SENTENCE =
  "Dams upstream store and release water, so these flows are not compared with normal.";

export function gaugeAnchor(gauge: RiverGauge): string {
  return `gauge-${gauge.source_station_id}`;
}

/** Natural gauges, then shaped ones, each in the payload's own order. */
export function groupGauges(gauges: readonly RiverGauge[]): RiverGroups {
  return {
    natural: gauges.filter((gauge) => gauge.tier === "natural"),
    shaped: gauges.filter((gauge) => gauge.tier !== "natural")
  };
}

/** The gauges of each table. A late reading is weeks old in some rows, so it
 * is never mixed with the newest ones (ADR-178). */
export function tableGroups(gauges: readonly RiverGauge[]): RiverTables {
  const { natural, shaped } = groupGauges(gauges);
  return {
    natural: [...natural].sort((a, b) => Number(a.is_stale) - Number(b.is_stale)
      || b.as_of.localeCompare(a.as_of)),
    newest: shaped.filter((gauge) => !gauge.is_stale),
    late: shaped.filter((gauge) => gauge.is_stale)
  };
}

/** The gauge the page opens on: the first compared with normal on a current
 * reading, then any current reading, then the first there is. */
export function openingGauge(gauges: readonly RiverGauge[]): RiverGauge | null {
  return gauges.find((gauge) => gauge.compared_with_normal && !gauge.is_stale)
    ?? gauges.find((gauge) => !gauge.is_stale) ?? gauges[0] ?? null;
}

/** Does this gauge answer the search? Every word must be in its name, the
 * survey's name, its station number or its subbasin. */
export function gaugeMatches(gauge: RiverGauge, query: string): boolean {
  const text = [gauge.name, gauge.usgs_name, gauge.source_station_id, gauge.huc8_name]
    .join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

/** The newest reading date of any gauge. */
export function summaryDate(gauges: readonly RiverGauge[]): string | null {
  return gauges.reduce<string | null>((newest, gauge) =>
    newest === null || gauge.as_of > newest ? gauge.as_of : newest, null);
}

function summaryComparison(gauge: RiverGauge): string {
  if (gauge.tier !== "natural") return SHAPED_SUMMARY;
  if (gauge.compared_with_normal) {
    const qualifier = gauge.short_record ? ` (${gauge.normal_band.years} years of record)` : "";
    /* The band is the normal for the reading's own day, so a late class says
     * which day it was true of (ADR-178). */
    const day = gauge.is_stale ? ` on ${formatShortDate(gauge.as_of)}` : "";
    return FLOW_CLASS_WORDS[gauge.flow_class] + day + qualifier;
  }
  return gauge.normal_withheld === "ten_years_or_fewer"
    ? "Not compared: 10 years of record or fewer"
    : "Not compared: no normal for this date";
}

/** A change at three significant figures with its sign (ADR-145's rounding). */
function changeFigures(value: number | null): string {
  if (value === null) return "No value";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${formatFlowFigures(Math.abs(value))}`;
}

/** A gauge's row: flow and change at three significant figures, and the day
 * the reading is from, on every row. */
export function tableRow(gauge: RiverGauge): RiverTableRow {
  const day = formatShortDate(gauge.as_of);
  return {
    station: gauge.source_station_id,
    anchor: gaugeAnchor(gauge),
    name: gauge.name,
    state: gauge.state,
    flow: formatFlowFigures(gauge.current_cfs),
    change: changeFigures(gauge.change_7d_cfs),
    day: gauge.is_stale ? `${day}, late` : day,
    comparison: summaryComparison(gauge),
    tier: gauge.tier,
    late: gauge.is_stale
  };
}

/** The lines the map says about a gauge under the pointer. */
export function gaugeMapLines(gauge: RiverGauge): string[] {
  const late = lateMessage(gauge);
  return [
    `${cfsText(gauge.current_cfs)} on ${formatDate(gauge.as_of)}`,
    summaryComparison(gauge),
    ...(late ? [late] : [])
  ];
}

/** The box around a set of gauges with room at its edges, never smaller than
 * a degree, so one gauge still opens on the country around it. */
export function gaugeBounds(gauges: readonly RiverGauge[]):
[[number, number], [number, number]] | null {
  if (gauges.length === 0) return null;
  const lons = gauges.map((gauge) => gauge.lon);
  const lats = gauges.map((gauge) => gauge.lat);
  const pad = (low: number, high: number): [number, number] => {
    const middle = (low + high) / 2;
    const half = Math.max(0.5, ((high - low) / 2) * 1.12);
    return [middle - half, middle + half];
  };
  const [west, east] = pad(Math.min(...lons), Math.max(...lons));
  const [south, north] = pad(Math.min(...lats), Math.max(...lats));
  return [[west, south], [east, north]];
}

/** What the page says about a gauge the payload withdrew (ADR-056). */
export function withdrawnSentence(notice: WithdrawnGauge): string {
  return `${notice.name} is not in the current published data. Its feed went quiet for `
    + `longer than the publication window. It was last read ${formatDate(notice.as_of)}.`;
}

interface CsvRow {
  gauge: RiverGauge;
  day: RiverDay;
}

/** One row per gauge and day: the exact values and flags the page draws. */
export function riversCsv(payload: RiverPayload): string {
  const rows: CsvRow[] = payload.gauges.flatMap((gauge) =>
    gauge.daily.map((day) => ({ gauge, day })));
  return serializeCsv(rows, [
    { header: "station", value: (row) => row.gauge.source_station_id },
    { header: "name", value: (row) => row.gauge.name },
    { header: "publisher_station_name", value: (row) => row.gauge.usgs_name },
    { header: "date", value: (row) => row.day.date },
    { header: "daily_mean_cfs", value: (row) => row.day.cfs },
    { header: "approval_status", value: (row) => row.day.approval },
    { header: "qualifiers", value: (row) => row.day.qualifiers.join(";") },
    { header: "compared_with_normal", value: (row) => row.gauge.compared_with_normal },
    { header: "source_url", value: (row) => row.gauge.source_url }
  ]);
}

export function riversCsvFilename(runDate: string): string {
  return `river-flow-${runDate.slice(0, 10)}.csv`;
}

/**
 * Where a reader is looking on the river page: the state and drainage-area
 * axes the other pages use (ADR-084), read from the same `state` and `area`
 * parameters. `"all"` and `null` narrow nothing.
 */
export interface RiverPlace {
  state: string;
  area: string | null;
}

/** Is this gauge inside the chosen state and drainage area? A drainage code
 * nests, so a two-digit region holds every eight-digit subbasin under it. */
export function gaugeInPlace(gauge: RiverGauge, place: RiverPlace): boolean {
  if (place.state !== "all" && gauge.state !== place.state) return false;
  return place.area === null || gauge.huc8.startsWith(place.area);
}

/** The gauges in reading order: by state, then by drainage code, so gauges
 * on one river system sit together, then by name. */
export function orderGauges(gauges: readonly RiverGauge[]): RiverGauge[] {
  return [...gauges].sort((a, b) => a.state.localeCompare(b.state)
    || a.huc8.localeCompare(b.huc8) || a.name.localeCompare(b.name));
}

/** Does any gauge in the chosen state sit inside this drainage code? Keeps a
 * drainage menu from offering an area that would empty the page. */
export function drainageHasGauge(code: string, gauges: readonly RiverGauge[],
  state: string): boolean {
  return gauges.some((gauge) => (state === "all" || gauge.state === state)
    && gauge.huc8.startsWith(code));
}

/** The sentence above the list: how many gauges the reader is looking at. */
export function placeCountSentence(shown: number, total: number,
  states: readonly string[]): string {
  const where = states.length
    ? ` in ${new Intl.ListFormat("en-US").format(states)}` : "";
  return shown === total
    ? `This page covers ${total} reviewed gauges${where}.`
    : `This page shows ${shown} of ${total} reviewed gauges${where}.`;
}

/** How current the gauges in view are: the newest day, and how many are late. */
export function freshnessSentence(gauges: readonly RiverGauge[]): string {
  const date = summaryDate(gauges);
  if (date === null) return "";
  const late = gauges.filter((gauge) => gauge.is_stale).length;
  const newest = `The newest reading is from ${formatDate(date)}.`;
  if (late === 0) return newest;
  return late === 1 ? `${newest} One gauge has a late reading.`
    : `${newest} ${late.toLocaleString("en-US")} gauges have late readings.`;
}
