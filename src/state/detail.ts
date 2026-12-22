/*
 * What the details panel says about one reservoir.
 *
 * Kept apart from the DOM so the wording is testable, because the wording is
 * a rule and not a detail (ADR-006): the panel is where the words most
 * likely to leak are -- the provider names in the data are written as
 * "Bureau of Reclamation RISE" and "USDA NRCS AWDB", and neither acronym may
 * reach a reader. The provider name is therefore derived from the source
 * key, never from the label the payload carries.
 */

import { monthObservationDate, sizeBasisOn } from "../data/capacity";
import { monthLabel } from "../data/months";
import { isLate } from "../data/rollup";
import type {
  BaselineChoice,
  BaselineId,
  Reservoir,
  SourceKey,
  UpstreamTrace
} from "../types";
import {
  activeBaseline, baselineRowLabel, describeBaseline, FALLBACK_CHOICES
} from "./baseline";
import { publishedUpstream } from "../upstream-model";
import { storageColor } from "../viz/classes";
import { formatAcreFeet, formatDate, formatPercent, relativeWaterChange } from "../viz/format";
import { headlineBasis, headlinePercent } from "../viz/symbols";

export interface DetailRow {
  label: string;
  value: string;
  /** Marks a fall, so the panel can colour it without re-reading the number. */
  negative?: boolean;
}

/** One month of the twelve the payload carries, ready to draw and to tabulate. */
export interface DetailMonth {
  key: string;
  label: string;
  storageAf: number | null;
  /** Share of the reservoir's own size basis, the same denominator the map uses. */
  percent: number | null;
  normalAf: number | null;
  /**
   * The years behind `normalAf` (ADR-083). Null when the payload predates
   * the count; every month of one chart reports the same number, because
   * they draw on one anchored population.
   */
  normalYears: number | null;
  /** Difference from the normal value, as a percentage of it. */
  changeFromNormal: number | null;
  color: string;
}

/** Which period the chart's normal line is drawn from. */
export interface DetailBaseline {
  /** The row's own heading, which names the period rather than saying "normal". */
  label: string;
  value: string;
  /** True when this reservoir has no figures for the period the reader chose. */
  substituted: boolean;
}

export interface DetailView {
  name: string;
  percent: string;
  /** The one-line reading under the headline number. */
  basis: string;
  rows: DetailRow[];
  /** Present only when the reading is older than this reservoir's schedule. */
  late: string | null;
  color: string;
  /** Oldest first, so the chart reads left to right as time moves forward. */
  months: DetailMonth[];
  /** Where the numbers came from, and what the history rank means. */
  note: string;
  /** The period the comparison used, and whether it is the one asked for. */
  baseline: DetailBaseline;
}

const PROVIDER_NAMES: Record<SourceKey, string> = {
  rise: "Bureau of Reclamation",
  awdb: "Natural Resources Conservation Service",
  cdec: "California Department of Water Resources",
  cdss: "Colorado Division of Water Resources",
  usgs: "U.S. Geological Survey",
  srp: "Salt River Project",
  dnrc: "Montana Department of Natural Resources and Conservation",
  cwms: "U.S. Army Corps of Engineers",
  cap: "Central Arizona Project"
};

export function providerName(reservoir: Reservoir): string {
  return PROVIDER_NAMES[reservoir.source_key];
}

export function lateMessage(reservoir: Reservoir): string | null {
  if (!isLate(reservoir)) return null;
  const days = Math.max(1, Math.round(reservoir.days_stale));
  return days === 1
    ? "This reading is late by one day."
    : `This reading is late by ${days} days.`;
}

/** Acre-feet with a sign, because a change of zero and a fall of zero differ. */
function formatSignedAcreFeet(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("en-US")} acre-feet`;
}

/** A movement in both absolute and relative terms, so small and large reservoirs compare. */
export function formatChange(
  amount: number | null, percent: number | null, since: string | null | undefined,
  current: number | null
): string {
  const acreFeet = formatSignedAcreFeet(amount);
  if (acreFeet === "—") return acreFeet;
  const relative = relativeWaterChange(percent, amount, current, since);
  if (relative) return `${acreFeet}, ${relative}`;
  /* The reading it is a change *from*. Without it the row is a difference
   * between one named date and one the reader has to assume. */
  return since ? `${acreFeet}, since ${formatDate(since)}` : acreFeet;
}

/**
 * Storage gained since the reservoir's own lowest reading in the last 120 days
 * (ADR-134), or null where the payload publishes none: a monthly feed, a late
 * record, a gap in the window, or a payload written before the field.
 */
export function describeSinceLow(
  reservoir: Pick<Reservoir, "change_since_low_af" | "low_120d_date">
): string | null {
  const gain = reservoir.change_since_low_af;
  if (gain === null || gain === undefined || !Number.isFinite(gain)) return null;
  const rounded = Math.round(gain);
  if (rounded <= 0) return "At its lowest in 4 months";
  const since = reservoir.low_120d_date ? ` since its low on ${formatDate(reservoir.low_120d_date)}` : "";
  return `Up ${rounded.toLocaleString("en-US")} acre-feet${since}`;
}

/**
 * The interval a change actually covers, where it is not the one in its name.
 *
 * "30 days" is the date the pipeline asks for, not the one it gets. The
 * nearest usable reading is taken within a tolerance of ten days for a daily
 * feed and forty-five for a month-end one, so a row headed "Change in 1 year"
 * has covered anything from 320 days to 410. Where the elapsed days differ
 * from the name, the name gives way to the measurement.
 *
 * Optional: a payload written before the pipeline published the elapsed days
 * keeps the plain label rather than losing the row.
 */
export function changeLabel(base: string, elapsed: number | null | undefined): string {
  if (elapsed === null || elapsed === undefined || !Number.isFinite(elapsed)) {
    return base;
  }
  const named = base === "Change in 1 year" ? 365 : 30;
  if (elapsed === named) return base;
  return `Change in ${Math.round(elapsed)} days`;
}

/**
 * What a reservoir's full level actually measures.
 *
 * Three different quantities are published as "capacity" across the seven
 * providers, and until now the details panel called all three of them the
 * same thing. They are not the same thing: a normal full level is the pool a
 * reservoir is operated to hold, and a maximum level includes storage above
 * it that exists to catch a flood and is not meant to be occupied. A
 * reservoir at 60% of one is not at 60% of the other.
 *
 * It matters more than the count of each suggests. Ninety-two of the 392
 * reservoirs are measured against a maximum level, and those ninety-two are
 * more than a fifth of the combined denominator every regional percentage is
 * divided by -- Lake Powell alone is three quarters of it. So a reader
 * comparing two reservoirs, or reading a combined figure, is comparing
 * against mixed bases unless the panel says which. (It read "four of the
 * sixty-nine" and "71%", then "fifteen of the 198": a count in a comment goes
 * stale the same way a count in a sentence does, and `statewideRollup`
 * publishes these as `basisShares` so no surface has to state them.)
 */
const CAPACITY_BASIS_NAMES: Record<string, string> = {
  normal_storage: "the normal full level",
  max_storage: "the maximum level, which includes storage kept for floods",
  /* The dam inventory's headline figure, reached only where neither pool
     above contains water this reservoir has actually been seen holding
     (ADR-072). One reservoir today. */
  nid_storage: "the largest level the dam inventory publishes",
  reclamation_project_record: "the full level published by the reservoir operator",
  awdb_reservoir_metadata: "the full level published with the readings",
  cdec_reservoir_report: "the full level published by the reservoir operator",
  /* The Salt River Project and Montana's Department of Natural Resources and
     Conservation each measure water they operate themselves, so each
     published full level is the operator's own figure and reads as one
     (ADR-070). Montana's is the only full level on the roster with no dam
     inventory record behind it, which ADR-099 accepts on the operator's
     authority; the phrase does not have to say so, because it already names
     who published it. */
  srp_reservoir_metadata: "the full level published by the reservoir operator",
  dnrc_stage_metadata: "the full level published by the reservoir operator",
  /* A government or owner report reviewed in place of a missing inventory
     record (ADR-110). Topaz Lake is the first. */
  authoritative_water_report: "the full level in a reviewed water report",
  /* Not a property of the structure but of how it is run today: a safety
     order holds the reservoir below what it can take, and the panel has to
     say so, or a reservoir at its allowed level reads as short of full for a
     reason the reader cannot see (ADR-111). The fact that the allowed level
     is the lower one belongs in its own sentence rather than stapled to a
     phrase this appears inside (ADR-006). */
  operating_restriction: "the full level a safety order allows"
};

/** The words for a basis, or null when the provider named none. */
export function capacityBasisName(basis: string | null): string | null {
  if (!basis) return null;
  return CAPACITY_BASIS_NAMES[basis] ?? null;
}

/** The same bases, short enough to sit in brackets after a percent full:
 * "23.7% full (maximum level)". Keyed like the table above, which says each
 * one in full lower down the page. */
const CAPACITY_BASIS_SHORT_NAMES: Record<string, string> = {
  normal_storage: "normal full level",
  max_storage: "maximum level",
  nid_storage: "largest inventory level",
  reclamation_project_record: "operator's full level",
  awdb_reservoir_metadata: "published full level",
  cdec_reservoir_report: "operator's full level",
  srp_reservoir_metadata: "operator's full level",
  dnrc_stage_metadata: "operator's full level",
  authoritative_water_report: "full level in a water report",
  operating_restriction: "full level a safety order allows"
};

/** The short words for a basis, or null when the provider named none. */
export function capacityBasisShortName(basis: string | null): string | null {
  if (!basis) return null;
  return CAPACITY_BASIS_SHORT_NAMES[basis] ?? null;
}

/** Every basis the full-name table knows, for a test that holds the two tables together. */
export const CAPACITY_BASIS_KEYS: readonly string[] = Object.keys(CAPACITY_BASIS_NAMES);

/**
 * "full (maximum level)": what a percent full is measured against, in the
 * words a headline has room for. A reservoir measured against its highest
 * recorded storage says so; a basis the table does not know says "full".
 */
export function percentFullBasis(reservoir: Reservoir): string {
  if (headlineBasis(reservoir) !== "capacity") return "full (highest recorded storage)";
  const short = capacityBasisShortName(reservoir.capacity_basis);
  return short ? `full (${short})` : "full";
}

/**
 * The history rank, said as a position first and a percentage second.
 *
 * A rank is a position in a list, and a position in a list of eight is a
 * different claim from a position in a list of thirty. The record starts in
 * 2015, so every rank here rests on eight to eleven values.
 *
 * "18.2%" invites a reader to take two ranks four points apart as different,
 * which with eleven years behind them they are not -- one year moving past
 * another moves the figure about nine points, so every value in between is
 * unreachable. "Third-lowest of eleven" says the same thing and cannot be
 * over-read, so it leads. The percentage stays because it is comparable
 * across reservoirs with different record lengths, which the ordinal is not.
 *
 * `rank` and `rankOf` are optional: they arrive from the pipeline, and a
 * payload written before they did still answers with the percentage alone
 * rather than losing the row.
 */
/**
 * The fewest prior years a printed percentile can be trusted to mean.
 *
 * With n prior years, `mean(population < current) × 100` can take only n+1
 * distinct values, 100/n apart -- with four prior years that is 0, 25, 50,
 * 75 and 100, yet the figure prints as "0.0%", which reads as a measurement.
 * Ten prior years puts the steps ten points apart, coarse but honest; below
 * it the row prints the ordinal only, which carries its own sample size.
 * The payload's `seasonal_percentile` is untouched: it is correct
 * arithmetic and part of the public data API. This is a presentation rule.
 */
export const MINIMUM_YEARS_FOR_PERCENTILE = 10;

/**
 * " (between 2015 and 2026)": the years a rank was taken from, from the first
 * reading held to the reading ranked. "Between", because a year with no
 * reading near the date is not one of them.
 *
 * Empty where the rank counts more years than that span holds: near the new
 * year, an early-January reading votes with the year before it
 * (`annual_seasonal_values`), so the first vote can precede the first reading.
 */
export function rankSpan(firstObs: string, asOf: string, rankOf: number | null): string {
  const first = Number(firstObs.slice(0, 4));
  const last = Number(asOf.slice(0, 4));
  return first < last && (rankOf === null || rankOf <= last - first + 1)
    ? ` (between ${first} and ${last})` : "";
}

/**
 * A position among `rankOf` years, counted from the nearer end: "Lowest of
 * 12 years", "3rd-lowest of 12 years", "2nd-highest of 12 years". "11th-lowest
 * of 12" makes the reader do the subtraction, and "1st-lowest" is not how
 * anyone says it. A middle position counts from the lowest. `rank` counts
 * from the lowest, as the pipeline publishes it.
 */
export function rankPosition(rank: number, rankOf: number, span = ""): string {
  const years = `of ${rankOf} years${span}`;
  if (rank <= 1) return `Lowest ${years}`;
  if (rank >= rankOf) return `Highest ${years}`;
  const fromTop = rankOf - rank + 1;
  return rank <= fromTop
    ? `${ordinal(rank)}-lowest ${years}`
    : `${ordinal(fromTop)}-highest ${years}`;
}

export function rankWithYears(
  percentile: number | null, years: number,
  rank: number | null = null, rankOf: number | null = null, span = ""
): string {
  const share = formatPercent(percentile);
  if (percentile === null) return share;
  if (rank !== null && rankOf !== null && rankOf > 1) {
    // The position leads either way. The percentage joins it only when the
    // sample is big enough for its steps to mean something, and never at
    // either end, where it can only repeat the position as 0% or 100%.
    const position = rankPosition(rank, rankOf, span);
    const atAnEnd = rank <= 1 || rank >= rankOf;
    const priorYears = rankOf - 1;
    if (priorYears >= MINIMUM_YEARS_FOR_PERCENTILE && !atAnEnd) {
      return `${position}, ${share}`;
    }
    return position;
  }
  if (!Number.isFinite(years) || years <= 0) return share;
  const rounded = Math.floor(years);
  return `${share}, out of ${rounded} earlier ${rounded === 1 ? "year" : "years"}`;
}

/**
 * "3rd", "11th", "21st". Written out rather than reached for from a library:
 * this is the only place the site needs one, and the rule is four lines.
 */
export function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}

const SCHEDULE_NAMES: Record<string, string> = {
  daily: "Every day",
  monthly: "Once a month"
};

/**
 * What the committed trace says sits above one reservoir, as panel rows.
 *
 * "Upstream of", never "feeds" or "supplies": the trace is about water on
 * land, and transbasin diversions move some of that water somewhere else
 * entirely (ADR-077). A screen means no set could be produced, which is
 * stated rather than shown as an empty count.
 */
export function upstreamRows(trace: UpstreamTrace, roster: readonly Reservoir[]): DetailRow[] {
  if (trace.screen != null) {
    return [{ label: "Upstream of it", value: "Not traced." }];
  }
  /* Published today, the count the reservoir page gives: the trace can
   * name a reservoir withdrawn since it was taken (ADR-127). */
  const reservoirs = publishedUpstream(trace.upstream_reservoirs, roster).length;
  const sites = trace.upstream_snow_sites.length;
  return [{
    label: "Upstream of it",
    value: `${reservoirs} published reservoir${reservoirs === 1 ? "" : "s"}, `
      + `${sites} snow-measuring site${sites === 1 ? "" : "s"}`
  }];
}

/**
 * The twelve months, with the same denominator the map colours by.
 *
 * A size basis rather than `record_max_af` directly: the map sizes and colours
 * a reservoir against its capacity where one is known, and a chart under a
 * circle that used a different denominator would be a second answer to the
 * question the circle already answered. Per month rather than once for the
 * chart, for the same reason -- the map's month colours come from
 * `monthPercent`, which divides each month by the full level in force at that
 * month's end (ADR-111), and a chart holding one denominator across a
 * restriction would disagree with the circle above it.
 */
export function monthlyDetail(
  reservoir: Reservoir, baseline: BaselineId = "recent"
): DetailMonth[] {
  return reservoir.monthly.map((entry) => {
    const basis = sizeBasisOn(reservoir, monthObservationDate(reservoir, entry.month));
    const storage = entry.mean_af !== null && Number.isFinite(entry.mean_af)
      ? entry.mean_af : null;
    const percent = storage !== null && basis ? (storage / basis) * 100 : null;
    /* The climate line falls back to the recent one rather than vanishing:
     * a chart that loses its reference line when the reader changes period
     * reads as a broken chart, and the panel's own row says which period the
     * reservoir could actually answer for. */
    const chosen = baseline === "climate" && entry.climate_normal_af !== undefined
      && entry.climate_normal_af !== null
      ? entry.climate_normal_af
      : entry.normal_af;
    const normal = chosen !== null && chosen !== undefined && Number.isFinite(chosen)
      ? chosen : null;
    return {
      key: entry.month,
      label: monthLabel(entry.month),
      storageAf: storage,
      percent,
      normalAf: normal,
      normalYears: typeof entry.normal_years === "number" ? entry.normal_years : null,
      changeFromNormal: storage !== null && normal ? ((storage - normal) / normal) * 100 : null,
      color: storageColor(percent)
    };
  });
}

/** "May 27, 2015": the date in ADR-114's sentence, with the month in full. */
function longDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric", timeZone: "UTC"
  });
}

/**
 * How the reservoir is run, in ADR-114's words, or null for ordinary
 * storage. The sentences are decided in that record and used as written.
 */
export function operatingCharacterSentence(reservoir: Reservoir): string | null {
  const found = reservoir.operating_character;
  if (!found) return null;
  if (found.character === "restricted") {
    return "A dam safety order holds this reservoir below its full level."
      + (found.effective_from ? ` The order started on ${longDate(found.effective_from)}.` : "");
  }
  if (found.character === "run_of_river") {
    return "The operator keeps this reservoir at a steady level all year. "
      + "Its percent full changes very little.";
  }
  return "This reservoir keeps space empty to catch floods. It is not expected to fill.";
}

function characterRows(reservoir: Reservoir): DetailRow[] {
  const sentence = operatingCharacterSentence(reservoir);
  return sentence === null ? [] : [{ label: "How it is run", value: sentence }];
}

function sinceLowRows(reservoir: Reservoir): DetailRow[] {
  const value = describeSinceLow(reservoir);
  return value === null ? [] : [{ label: "Since the 4-month low", value }];
}

export function describeReservoir(
  reservoir: Reservoir,
  color: string,
  baseline: BaselineId = "recent",
  choices: readonly BaselineChoice[] = FALLBACK_CHOICES,
  minimumYears = 0,
  upstream?: { trace: UpstreamTrace; roster: readonly Reservoir[] },
  locationRows: readonly DetailRow[] = []
): DetailView {
  const active = activeBaseline(reservoir, baseline, minimumYears);
  const comparison = {
    label: baselineRowLabel(active, choices),
    value: describeBaseline(active, choices),
    substituted: active.substituted
  };
  const percent = headlinePercent(reservoir);
  const basis = headlineBasis(reservoir);
  const capacityLabel = basis === "capacity" ? "Capacity" : "Highest recorded storage";
  return {
    name: reservoir.name,
    percent: formatPercent(percent),
    basis: percent === null
      ? "No recent storage reading."
      : `Full, measured against ${basis === "capacity"
        ? "the reservoir's capacity" : "its highest recorded storage"}.`,
    /* The order the legacy popup used, which is not the order the fields sit
     * in the payload: what is stored now, what that is measured against, how
     * it compares with a normal year, then how it has moved, then the
     * bookkeeping. A reader stops as soon as they have their answer, so the
     * answer goes first. */
    rows: [
      { label: "Stored now", value: `${formatAcreFeet(reservoir.current_storage_af)} acre-feet` },
      {
        label: capacityLabel,
        /* Which full level this is, not just how much it is. */
        value: `${formatAcreFeet(reservoir.capacity_af ?? reservoir.record_max_af)} acre-feet${
          basis === "capacity" && capacityBasisName(reservoir.capacity_basis)
            ? `, measured as ${capacityBasisName(reservoir.capacity_basis)}`
            : ""}`
      },
      ...(reservoir.physical_capacity_af != null ? [{
        label: "What the reservoir can hold",
        value: `${formatAcreFeet(reservoir.physical_capacity_af)} acre-feet`
      }] : []),
      ...characterRows(reservoir),
      { label: comparison.label, value: comparison.value },
      {
        label: changeLabel("Change in 30 days", reservoir.change_30d_elapsed_days),
        value: formatChange(reservoir.change_30d_af, reservoir.change_30d_pct,
          reservoir.change_30d_reference_date, reservoir.current_storage_af),
        negative: (reservoir.change_30d_af ?? 0) < 0
      },
      {
        label: changeLabel("Change in 1 year", reservoir.change_365d_elapsed_days),
        value: formatChange(reservoir.change_365d_af, reservoir.change_365d_pct,
          reservoir.change_365d_reference_date, reservoir.current_storage_af),
        negative: (reservoir.change_365d_af ?? 0) < 0
      },
      ...sinceLowRows(reservoir),
      {
        label: "Highest value this year",
        value: reservoir.peak_this_year_af === null
          ? "—"
          : `${formatAcreFeet(reservoir.peak_this_year_af)} acre-feet${
            reservoir.peak_this_year_date ? ` (${formatDate(reservoir.peak_this_year_date)})` : ""}`
      },
      {
        label: "History rank",
        value: rankWithYears(
          reservoir.seasonal_percentile, reservoir.seasonal_sample_years,
          reservoir.seasonal_rank ?? null, reservoir.seasonal_rank_of ?? null,
          rankSpan(reservoir.first_obs, reservoir.as_of, reservoir.seasonal_rank_of ?? null))
      },
      { label: "Reading date", value: formatDate(reservoir.as_of) },
      {
        label: "Update schedule",
        value: SCHEDULE_NAMES[reservoir.data_frequency] ?? "Every day"
      },
      { label: "Measured by", value: providerName(reservoir) },
      ...locationRows,
      ...(upstream ? upstreamRows(upstream.trace, upstream.roster) : [])
    ],
    late: lateMessage(reservoir),
    color,
    months: monthlyDetail(reservoir, active.shown ?? "recent"),
    baseline: comparison,
    /* The history rank is the one number here a reader cannot work out from
     * the others, and the legacy popup explained it every time rather than
     * once somewhere else. */
    note: `History rank compares this value with one value from each earlier year ` +
      `near the same date. "Third-lowest of eleven" places it among those years and ` +
      `this one. 90% means it is higher than 90% of them. The rank always uses the ` +
      `years this site collects. For this reservoir they start in ` +
      `${reservoir.first_obs.slice(0, 4)}, so the rank rests on a small number of years and is ` +
      `an indication rather than a measurement. The normal value ` +
      `above uses the period named beside it. Storage data from the ` +
      `${providerName(reservoir)}, which can revise these values later.`
  };
}
