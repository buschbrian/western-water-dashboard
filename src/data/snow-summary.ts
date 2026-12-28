import { fetchWithin } from "./fetch";
import type { SnowSummary } from "../state/snow-summary";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (value: unknown): boolean => typeof value === "string" && DAY.test(value);
const number = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value);
const count = (value: unknown): boolean => Number.isInteger(value) && Number(value) > 0;
const fields = (value: unknown): Record<string, unknown> => (value ?? {}) as Record<string, unknown>;

/** Refuses the whole file when one place is unreadable: the summary is
 * optional, and a half-read one is worse than none. */
export function validateSnowSummary(value: unknown): SnowSummary {
  const raw = fields(value);
  if (raw.schema_version !== 1 || typeof raw.places !== "object" || raw.places === null) {
    throw new Error("The snow summary has an unreadable structure.");
  }
  for (const [code, entry] of Object.entries(raw.places)) {
    const place = fields(entry);
    const week = fields(place.week);
    const rank = fields(place.rank);
    const readable = day(place.date) && number(place.percent)
      && [place.inches, place.normal_inches].every((amount) => amount === null || number(amount))
      && (place.week === null || (day(week.from) && number(week.change_inches) && count(week.sites)))
      && (place.rank === null || (day(rank.date) && count(rank.rank) && count(rank.seasons)
        && Number(rank.rank) <= Number(rank.seasons) && count(rank.first_water_year) && count(rank.sites)));
    if (!readable) throw new Error(`The snow summary has unreadable figures for ${code}.`);
  }
  return value as SnowSummary;
}

/** A few kilobytes, written by the build (ADR-182). The development server
 * answers the same address (`vite.config.ts`). */
export async function loadSnowSummary(url = "./data/snow-summary.json"): Promise<SnowSummary> {
  const response = await fetchWithin(url);
  return validateSnowSummary(await response.json() as unknown);
}
