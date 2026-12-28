import { describe, expect, it } from "vitest";
import { validateSnowSummary } from "../data/snow-summary";
import {
  describeSnowSummary, inSnowSummarySeason, shownSnowPlace, type SnowSummary, type SnowSummaryPlace
} from "./snow-summary";

const place = (over: Partial<SnowSummaryPlace> = {}): SnowSummaryPlace => ({
  date: "2027-01-10", percent: 88.4, inches: 6.1, normal_inches: 6.9,
  week: { from: "2027-01-03", change_inches: 0.5, sites: 40 },
  rank: { date: "2027-01-10", rank: 21, seasons: 37, first_water_year: 1991, sites: 30 }, ...over
});
const summary = (places: SnowSummary["places"]): SnowSummary =>
  ({ schema_version: 1, as_of: "2027-01-11", places });

describe("when the front page shows snow (ADR-182)", () => {
  it("shows it from December through April", () => {
    const shown = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"))
      .filter((month) => inSnowSummarySeason(`2027-${month}-15`));
    expect(shown).toEqual(["01", "02", "03", "04", "12"]);
  });

  it("shows the state's own figure, and nothing for a state without one", () => {
    const both = summary({ all: place(), UT: place({ percent: 50 }) });
    expect(shownSnowPlace(both, "UT")?.percent).toBe(50);
    expect(shownSnowPlace(both, "NM")).toBeNull();
    expect(shownSnowPlace(summary({ UT: place({ date: "2027-05-01" }) }), "UT")).toBeNull();
    expect(shownSnowPlace(null, "UT")).toBeNull();
  });
});

describe("the snow summary in words", () => {
  it("names the place, the day, the change and the rank", () => {
    const text = describeSnowSummary(place(), "Utah");
    expect(text.heading).toBe("Mountain snow, Utah");
    expect(text.percent).toBe("88.4%");
    expect(text.percentNote).toBe("6.10 in of snow water on Jan 10, 2027. Normal is 6.90 in.");
    expect(text.week).toBe("+0.5 in");
    expect(text.weekNote).toBe("Mean at 40 sites since Jan 3, 2027");
    expect(text.rank).toBe("21st highest of 37 seasons on this date, " +
      "at 30 sites with a full record from 1990–91.");
  });

  it("names the rank's own day when it trails the percent's", () => {
    const late = place({ rank: { ...place().rank!, date: "2027-01-08" } });
    expect(describeSnowSummary(late, "Utah").rank).toContain("seasons on Jan 8, 2027, at");
  });

  it("writes a loss with a minus, and no sign on no change", () => {
    const week = (change_inches: number) =>
      describeSnowSummary(place({ week: { from: "2027-01-03", change_inches, sites: 40 } }), "Utah").week;
    expect(week(-0.3)).toBe("−0.3 in");
    expect(week(0)).toBe("0.0 in");
  });

  it("says when a change or a rank cannot be given", () => {
    const text = describeSnowSummary(place({ week: null, rank: null }), "Utah");
    expect(text.week).toBe("—");
    expect(text.weekNote).toBe("Too few sites have a value on both days");
    expect(text.rank).toBeNull();
  });
});

describe("the snow summary file", () => {
  it("accepts figures, and an empty file from a failed build", () => {
    expect(validateSnowSummary(summary({ UT: place(), all: place({ week: null, rank: null }) })).places.UT?.percent)
      .toBe(88.4);
    expect(validateSnowSummary({ schema_version: 1, as_of: null, places: {} }).places).toEqual({});
  });

  it("refuses an unreadable place", () => {
    const refused = (over: object) => () => validateSnowSummary(summary({ UT: { ...place(), ...over } }));
    expect(refused({ percent: "88" })).toThrow(/UT/);
    expect(refused({ date: "January" })).toThrow(/UT/);
    expect(refused({ week: { from: "2027-01-03", change_inches: null, sites: 3 } })).toThrow(/UT/);
    expect(refused({ rank: { ...place().rank, rank: 38 } })).toThrow(/UT/);
    expect(() => validateSnowSummary({ schema_version: 2, places: {} })).toThrow();
  });
});
