import { describe, expect, it } from "vitest";
import { readSnowpackEarlySeasonFixture, readSnowpackSeasonFixture } from "../data/payload-fixture";
import { validateSnowSummary } from "../data/snow-summary";
import { snowHistoryView } from "../snow-history-model";
import { headlineFloor, newestHeadline, payloadForState, regionCurve } from "../snow-model";
import type { PrecipitationHistory, SnowpackPayload, SnowSite } from "../types";
import { readSnowSummary, snowSummary, snowWeekChange } from "./snow-summary";

/** Two earlier seasons at every site of the fixture, one low and one high. */
const names = readSnowpackSeasonFixture().sites.map((site) => site.station);
const history: PrecipitationHistory = {
  schema_version: 1, checked: "2026-10-01", first_water_year: 1991, last_water_year: 1992,
  step_month_days: ["10-01", "03-01", "09-30"], site_count: names.length,
  available_site_count: names.length, partialSites: new Map(),
  sites: new Map(names.map((name) => [name, [[0, 0.1, 0], [0, 90, 0]]]))
};
/** The finished season as it stood on one winter morning. */
const winter = (day: string): SnowpackPayload => {
  const season = readSnowpackSeasonFixture();
  return { ...season, sites: season.sites.map((site) =>
    ({ ...site, late: false, series: site.series.filter(([date]) => date <= day) })) };
};

describe("the front page's snow summary (ADR-182)", () => {
  it("gives the snow page's own headline and history rank for a place", () => {
    const payload = winter("2026-02-01");
    const { places } = validateSnowSummary(JSON.parse(JSON.stringify(snowSummary(payload, history, ["all", "UT"]))));
    for (const code of ["all", "UT"]) {
      const placed = payloadForState(payload, code);
      const headline = newestHeadline(regionCurve(placed), headlineFloor(placed.site_count, 2))!;
      const card = snowHistoryView(placed.sites, history, payload.water_year).headline!;
      expect(places[code]).toMatchObject({ date: headline.date, percent: headline.percent });
      expect(places[code]?.rank).toMatchObject({ date: card.date, rank: card.rank, seasons: card.rankedYears });
      expect(places[code]?.rank).toMatchObject({ rank: 2, seasons: 3 });
    }
  });

  it("gives no figure while there is too little normal snow", () => {
    expect(snowSummary(readSnowpackEarlySeasonFixture(), history, ["all", "UT"]).places).toEqual({});
  });

  it("costs the summary, not the build, when a file cannot be read", async () => {
    expect((await readSnowSummary("no-such-folder")).places).toEqual({});
  });
});

describe("the change over seven days", () => {
  const site = (before: number | null, after: number | null): SnowSite => ({
    station: "A", series: [["2027-01-03", before, 1], ["2027-01-10", after, 1]]
  } as SnowSite);

  it("is the mean over the sites with a value on both days", () => {
    expect(snowWeekChange([site(1, 2), site(4, 3.6), site(9, null)], "2027-01-10"))
      .toEqual({ from: "2027-01-03", change_inches: 0.3, sites: 2 });
  });

  it("is not given for fewer than half the sites, and is never minus zero", () => {
    expect(snowWeekChange([site(1, 2), site(1, 2), site(null, 2), site(null, 2), site(1, null)], "2027-01-10"))
      .toBeNull();
    expect(Object.is(snowWeekChange([site(1, 1), site(1, 0.98)], "2027-01-10")?.change_inches, 0)).toBe(true);
  });
});
