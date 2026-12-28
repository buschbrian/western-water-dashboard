/*
 * Writes the front page's snow summary (ADR-182). The rank needs the snow
 * history, which is larger than everything else the front page loads, so the
 * build reads it once and publishes the few figures the page prints. They
 * come from the snow page's own functions, never from a second method.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validateSnowHistory } from "../data/snow-history";
import { validateSnowpackPayload } from "../data/snow-validate";
import { snowHistoryView } from "../snow-history-model";
import { headlineFloor, newestHeadline, payloadForState, regionCurve } from "../snow-model";
import type { SnowSummary, SnowSummaryPlace } from "../state/snow-summary";
import type { PrecipitationHistory, SnowpackPayload, SnowSite } from "../types";
import { STATES } from "./share-pages";

const WEEK_DAYS = 7;
const roundTenth = (value: number): number => Math.round(value * 10) / 10;

/** The mean change over seven days at the sites with a value on both days.
 * Unlike a storm total (ADR-129), a loss counts: snow melts. */
export function snowWeekChange(sites: readonly SnowSite[], date: string): SnowSummaryPlace["week"] {
  const start = new Date(`${date}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - WEEK_DAYS);
  const from = start.toISOString().slice(0, 10);
  const changes = sites.flatMap((site) => {
    const on = (day: string): number | null =>
      site.series.find(([entry]) => entry === day)?.[1] ?? null;
    const [before, after] = [on(from), on(date)];
    return before === null || after === null ? [] : [after - before];
  });
  if (changes.length < headlineFloor(sites.length, 2)) return null;
  const mean = changes.reduce((sum, change) => sum + change, 0) / changes.length;
  /* `+ 0` so a change that rounds to nothing is never written as -0. */
  return { from, change_inches: roundTenth(mean) + 0, sites: changes.length };
}

export function snowSummary(
  payload: SnowpackPayload, history: PrecipitationHistory, codes: readonly string[] = ["all", ...STATES]
): SnowSummary {
  const places: SnowSummary["places"] = {};
  for (const code of codes) {
    const placed = payloadForState(payload, code);
    const latest = newestHeadline(regionCurve(placed), headlineFloor(placed.site_count, 2));
    if (!latest || latest.percent === null) continue;
    const view = snowHistoryView(placed.sites, history, payload.water_year);
    places[code] = {
      date: latest.date, percent: latest.percent,
      inches: latest.meanInches ?? null, normal_inches: latest.normalInches ?? null,
      week: snowWeekChange(placed.sites, latest.date),
      rank: view.headline ? {
        date: view.headline.date, rank: view.headline.rank, seasons: view.headline.rankedYears,
        first_water_year: view.firstWaterYear, sites: view.stations.length
      } : null
    };
  }
  return { schema_version: 1, as_of: payload.as_of, places };
}

/** Never throws: an unreadable snow file costs the summary, not the deploy
 * that carries the morning's storage figures. */
export async function readSnowSummary(root: string): Promise<SnowSummary> {
  const json = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(resolve(root, name), "utf8"));
  try {
    return snowSummary(validateSnowpackPayload(await json("snowpack.json")),
      validateSnowHistory(await json("snow_history.json")));
  } catch (error) {
    console.warn("The front page has no snow summary:", String(error));
    return { schema_version: 1, as_of: null, places: {} };
  }
}

export async function writeSnowSummary(root: string, outDir: string): Promise<void> {
  await mkdir(resolve(outDir, "data"), { recursive: true });
  await writeFile(resolve(outDir, "data", "snow-summary.json"),
    JSON.stringify(await readSnowSummary(root)) + "\n");
}
