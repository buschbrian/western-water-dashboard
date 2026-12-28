/*
 * The front page's winter snow summary (ADR-182): the file the build writes,
 * when it shows, and its words. The figures are made in
 * `src/build/snow-summary.ts` by the snow page's own functions, so the two
 * pages give one number for one place. Pure, so it is unit-tested.
 */
import { ordinal } from "../precip-model";
import { amountInches, seasonName } from "../snow-model";
import { formatDate, formatPercent } from "../viz/format";

export interface SnowSummaryPlace {
  /** The day of the snow page's "Newest value". */
  date: string;
  percent: number;
  inches: number | null;
  normal_inches: number | null;
  /** The mean change since seven days earlier, over the sites with a value on
   * both days. Null when fewer than half the place's sites have both. */
  week: { from: string; change_inches: number; sites: number } | null;
  /** The snow page's history rank (ADR-165), or null with no site to rank. */
  rank: {
    date: string; rank: number; seasons: number; first_water_year: number; sites: number;
  } | null;
}

export interface SnowSummary {
  schema_version: 1;
  as_of: string | null;
  /** "all" and each state code that has a figure. */
  places: Record<string, SnowSummaryPlace>;
}

export interface SnowSummaryText {
  heading: string;
  percent: string;
  percentNote: string;
  week: string;
  weekNote: string;
  rank: string | null;
}

/** December through April: from when the snow is deep enough to compare in
 * most states until the usual high point has passed. */
const WINTER_MONTHS: ReadonlySet<string> = new Set(["12", "01", "02", "03", "04"]);

export function inSnowSummarySeason(date: string): boolean {
  return WINTER_MONTHS.has(date.slice(5, 7));
}

/** The place's figures while they belong on the front page, or null. */
export function shownSnowPlace(summary: SnowSummary | null, state: string): SnowSummaryPlace | null {
  const place = summary?.places[state];
  return place && inSnowSummarySeason(place.date) ? place : null;
}

export function describeSnowSummary(place: SnowSummaryPlace, placeName: string): SnowSummaryText {
  const { week, rank } = place;
  /* A true minus sign, and no sign on a change that rounds to nothing. */
  const sign = !week || week.change_inches === 0 ? "" : week.change_inches > 0 ? "+" : "−";
  return {
    heading: `Mountain snow, ${placeName}`,
    percent: formatPercent(place.percent),
    percentNote: place.inches === null || place.normal_inches === null
      ? `Snow water on ${formatDate(place.date)}`
      : `${amountInches(place.inches)} in of snow water on ${formatDate(place.date)}. ` +
        `Normal is ${amountInches(place.normal_inches)} in.`,
    week: week ? `${sign}${Math.abs(week.change_inches).toFixed(1)} in` : "—",
    weekNote: week ? `Mean at ${week.sites} sites since ${formatDate(week.from)}`
      : "Too few sites have a value on both days",
    rank: rank
      ? `${ordinal(rank.rank)} highest of ${rank.seasons} seasons on ` +
        `${rank.date === place.date ? "this date" : formatDate(rank.date)}, at ${rank.sites} ` +
        `${rank.sites === 1 ? "site" : "sites"} with a full record from ${seasonName(rank.first_water_year)}.`
      : null
  };
}
