/*
 * The storage summary's comparison with normal and the filtered subtotal
 * (ADR-153). Sentences are held against synthetic figures; the subtotal is
 * held against the committed payload by agreement with the functions it is
 * made from, never against a percentage, so a morning refresh cannot turn
 * this red.
 */
import { describe, expect, it } from "vitest";

import { readPayload } from "../data/payload-fixture";
import { monthKeys, monthlyRollup } from "../data/months";
import { asScoped, rollupOfScoped, type StatewideRollup } from "../data/rollup";
import { ALL_RESERVOIRS, matchesFilter, type FilterState } from "./filters";
import {
  PAST_MONTH_NORMAL,
  PAST_MONTH_SEASONAL,
  describeAreaSplit,
  describeOtherStorage,
  describeStorageScope,
  storageScopeLabel,
  describeStorageWeek,
  describeSubtotal,
  type AreaSplit,
  describeUsualStorage,
  largeReservoirPhrase,
  filteredSubtotal,
  mapSummaryText,
  usualStorageClause,
  type NormalComparison
} from "./storage-summary";
import type { BaselineChoice } from "../types";

const CHOICES: BaselineChoice[] = [
  {
    id: "recent", label: "Recent years", period_label: "2015 through 2025",
    start_year: 2015, end_year: 2025, note: "Every earlier year this site holds."
  },
  {
    id: "climate", label: "Standard climate period", period_label: "1991 through 2020",
    start_year: 1991, end_year: 2020, note: "The standard thirty year period."
  }
];

function comparison(over: Partial<NormalComparison> = {}): NormalComparison {
  return { percentOfNormal: 80, normalCovers: 12, count: 12, normalBaseline: "climate", ...over };
}

describe("the comparison with normal, in words", () => {
  /* The storage charts printed exactly these two sentences before the helper
   * existed. Their visible text must not move when the map starts using it. */
  it("keeps the storage charts' sentence word for word", () => {
    expect(describeUsualStorage(comparison(), CHOICES))
      .toBe("Of the usual storage for this date, 1991 through 2020");
    expect(describeUsualStorage(comparison({ normalCovers: 11 }), CHOICES))
      .toBe("Of the usual storage for this date, 1991 through 2020, for 11 of 12 reservoirs");
  });

  /* ADR-041: the note names the period the figure was measured against. */
  it("names the period the figure used, not another", () => {
    expect(usualStorageClause(comparison({ normalBaseline: "recent" }), CHOICES))
      .toContain("2015 through 2025");
    expect(usualStorageClause(comparison({ normalBaseline: "recent" }), CHOICES))
      .not.toContain("1991");
  });
});

describe("the storage map headline in sentences", () => {
  it("keeps the share that reported in the coverage note's label", () => {
    expect(storageScopeLabel({ earliestDate: "2026-11-30", latestDate: "2026-12-24", percentCapacityCurrent: 10.1 }))
      .toBe("On-time readings: 10.1% of the full level");
    expect(storageScopeLabel({ reporting: 7, scopeCount: 10, percentCapacityReporting: 70 }))
      .toBe("Reported that month: 70.0% of the full level");
    expect(storageScopeLabel(null)).toBe("What these figures cover");
  });

  it("names the place, count, reading dates and capacity denominator", () => {
    expect(describeStorageScope("Utah", 12, {
      earliestDate: "2025-04-01", latestDate: "2025-04-14", percentCapacityCurrent: 85
    }, [{ name: "Lake Powell", included: true }], null)).toBe(
      "The figures for Utah cover 12 reservoirs. The readings are from Apr 1, 2025 to Apr 14, 2025. "
      + "On-time readings cover 85.0% of the combined full level. "
      + "The total includes Lake Powell."
    );
  });

  it("uses one date for one reading day and describes seasonal coverage", () => {
    expect(describeStorageScope("Idaho", 3, {
      earliestDate: "2025-04-14", latestDate: "2025-04-14", percentCapacityCurrent: 100
    }, [], 1)).toBe(
      "The figures for Idaho cover 1 seasonal reservoir of the 3 here. The readings are from Apr 14, 2025. "
      + "On-time readings cover 100.0% of the combined full level of seasonal reservoirs."
    );
  });

  it("states past-month coverage without a current reading claim", () => {
    expect(describeStorageScope("Arizona", 2, {
      reporting: 2, scopeCount: 4, percentCapacityReporting: 70
    }, [{ name: "Lake Mead", included: false }], null)).toBe(
      "The figures for Arizona cover the reservoirs that reported for this month: 2 of 4. "
      + "They account for 70.0% of the combined full level. The total excludes Lake Mead."
    );
  });

  it("names both very large reservoirs once, whatever each switch says", () => {
    const both = (powell: boolean, mead: boolean) =>
      [{ name: "Lake Powell", included: powell }, { name: "Lake Mead", included: mead }];
    expect(largeReservoirPhrase(both(true, true))).toBe("including Lake Powell and Lake Mead");
    expect(largeReservoirPhrase(both(false, true))).toBe("including Lake Mead, excluding Lake Powell");
    expect(largeReservoirPhrase([])).toBe("");
    expect(describeStorageScope("all states", 3, null, both(true, false), null))
      .toMatch(/The total includes Lake Powell and excludes Lake Mead\.$/);
  });

  it("leaves out absent coverage and keeps the companion storage sentences", () => {
    expect(describeStorageScope("Utah", 0, {
      earliestDate: null, latestDate: null, percentCapacityCurrent: null
    }, [], null)).toBe("The figures for Utah cover 0 reservoirs.");
    const split = {
      percentFull: 12,
      steadyPools: { count: 1, storageAf: 450, capacityAf: 500 },
      floodSpace: { count: 1, storageAf: 20, capacityAf: 100, emptyAf: 80 }
    };
    const companion = describeOtherStorage(split);
    expect(companion).toEqual(describeAreaSplit("Utah", split)?.slice(1));
    expect(companion).toHaveLength(2);
    expect(companion.join(" ")).not.toContain("12.0%");
  });
});

describe("the storage map's seven-day change", () => {
  /* Fixed here, so no morning's refresh can change what these cases test. */
  const row = { ...readPayload().reservoirs[0]!, is_stale: false, change_7d_elapsed_days: 7 };
  delete row.operating_character;
  it("uses the model's net movement and counts the rows with a weekly reading", () => {
    expect(describeStorageWeek(asScoped([
      { ...row, change_7d_af: 500 },
      { ...row, change_7d_af: -200 },
      { ...row, change_7d_af: null }
    ]), null)).toBe(
      "Over seven days, on-time readings from 2 reservoirs that report every day show a gain of 300 acre-feet."
    );
  });

  it("leaves a steady pool out of the change, as the headline leaves it out", () => {
    expect(describeStorageWeek(asScoped([
      { ...row, change_7d_af: 500 },
      { ...row, change_7d_af: -9000,
        operating_character: { character: "run_of_river", source_url: "https://example.gov/pool" } }
    ]), null)).toBe(
      "Over seven days, on-time readings from 1 seasonal reservoir that reports every day show a gain of 500 acre-feet."
    );
  });

  it("handles one reporter, no change, and absent change", () => {
    expect(describeStorageWeek(asScoped([{ ...row, change_7d_af: -500 }]), null)).toBe(
      "Over seven days, on-time readings from 1 reservoir that reports every day show a loss of 500 acre-feet."
    );
    expect(describeStorageWeek(asScoped([{ ...row, change_7d_af: 0 }]), null)).toContain("no net change");
    expect(describeStorageWeek(asScoped([{ ...row, change_7d_af: null }]), null))
      .toBe("No reservoir has an on-time seven-day change.");
  });

  it("leaves out a late reading, whose change is for an earlier week", () => {
    expect(describeStorageWeek(asScoped([
      { ...row, change_7d_af: 500, is_stale: false },
      { ...row, change_7d_af: -9000, is_stale: true }
    ]), null)).toBe(
      "Over seven days, on-time readings from 1 reservoir that reports every day show a gain of 500 acre-feet."
    );
  });

  it("leaves out a change measured over eight days", () => {
    expect(describeStorageWeek(asScoped([
      { ...row, change_7d_af: 500, change_7d_elapsed_days: 7 },
      { ...row, change_7d_af: -9000, change_7d_elapsed_days: 8 }
    ]), null)).toBe(
      "Over seven days, on-time readings from 1 reservoir that reports every day show a gain of 500 acre-feet."
    );
  });

  it("reads a file from before the days were published", () => {
    const older = { ...row, change_7d_af: 500 };
    delete (older as Partial<typeof older>).change_7d_elapsed_days;
    expect(describeStorageWeek(asScoped([older]), null)).toContain("a gain of 500 acre-feet");
  });

  it("hides the weekly line for past months", () => {
    expect(describeStorageWeek(asScoped([{ ...row, change_7d_af: 10 }]), "2025-04")).toBeNull();
  });
});

describe("the filtered subtotal", () => {
  const reservoirs = asScoped(readPayload().reservoirs);
  const area = reservoirs.map((reservoir) => reservoir.huc6)
    .find((code): code is string => typeof code === "string"
      && reservoirs.some((reservoir) => reservoir.huc6 !== code));
  const byArea: FilterState = { ...ALL_RESERVOIRS, drainageArea: area ?? null };

  it("is absent when nothing narrows the rows", () => {
    expect(filteredSubtotal(reservoirs, ALL_RESERVOIRS,
      { baseline: "climate", minimumBaselineYears: 10, month: null })).toBeNull();
  });

  it("totals exactly the rows the filter keeps", () => {
    expect(area).toBeDefined();
    const shown = reservoirs.filter((reservoir) => matchesFilter(reservoir, byArea));
    const subtotal = filteredSubtotal(reservoirs, byArea,
      { baseline: "climate", minimumBaselineYears: 10, month: null });
    const expected = rollupOfScoped(asScoped(shown),
      { baseline: "climate", minimumBaselineYears: 10 });

    expect(subtotal).not.toBeNull();
    expect(subtotal?.count).toBe(shown.length);
    expect(subtotal?.count).toBeLessThan(reservoirs.length);
    expect(subtotal?.percentFull).toBe(expected.percentFull);
    expect(subtotal?.normal?.percentOfNormal).toBe(expected.percentOfNormal);
    expect(subtotal?.normal?.normalBaseline).toBe("climate");
  });

  it("follows the chosen period", () => {
    const recent = filteredSubtotal(reservoirs, byArea,
      { baseline: "recent", minimumBaselineYears: 10, month: null });
    expect(recent?.normal?.normalBaseline).toBe("recent");
  });

  it("gives a past month's percent full and no normal", () => {
    const month = monthKeys(reservoirs).at(-1);
    expect(month).toBeDefined();
    if (!month) return;
    const shown = reservoirs.filter((reservoir) => matchesFilter(reservoir, byArea));
    const subtotal = filteredSubtotal(reservoirs, byArea,
      { baseline: "climate", minimumBaselineYears: 10, month });
    const monthly = monthlyRollup(shown, month);

    expect(subtotal?.normal).toBeNull();
    expect(subtotal?.month).toBe(month);
    expect(subtotal?.percentFull).toBe(monthly.percentFull);
    expect(subtotal?.reporting).toBe(monthly.reporting);
  });
});

describe("the subtotal in words", () => {
  /* Every reservoir in these fixtures is seasonal storage (ADR-156), so the
   * comparison is out of `count`, as it was before the split. */
  const rollup = (over: Partial<StatewideRollup> = {}): StatewideRollup => ({
    ...rollupOfScoped(asScoped([])), count: 12, seasonalCount: over.count ?? 12,
    percentFull: 63.24, percentOfNormal: 88.06, normalCovers: 11, normalBaseline: "climate",
    ...over
  });

  it("states the count, percent full and the comparison with its period", () => {
    expect(describeSubtotal(
      { count: 12, percentFull: 63.24, normal: rollup(), month: null, reporting: 12 },
      CHOICES, null))
      .toBe("These 12 reservoirs are 63.2% full. They hold 88.1% of the usual storage "
        + "for this date, 1991 through 2020, for 11 of 12 reservoirs.");
  });

  it("says when no reservoir has the chosen period rather than borrow one", () => {
    const text = describeSubtotal(
      { count: 3, percentFull: 40, month: null, reporting: 3,
        normal: rollup({ count: 3, percentOfNormal: null, normalCovers: 0 }) },
      CHOICES, null);
    expect(text).toBe("These 3 reservoirs are 40.0% full. "
      + "None of them has a normal for 1991 through 2020.");
  });

  it("gives a past month without a normal", () => {
    const text = describeSubtotal(
      { count: 5, percentFull: 51, normal: null, month: "2026-03", reporting: 4 },
      CHOICES, "March 2026");
    expect(text).toBe("These 5 reservoirs were 51.0% full on average through March 2026. "
      + `4 of them reported that month. ${PAST_MONTH_NORMAL}`);
    expect(text).not.toMatch(/usual storage/);
  });

  it("speaks of one reservoir in the singular", () => {
    expect(describeSubtotal(
      { count: 1, percentFull: 70, month: null, reporting: 1,
        normal: rollup({ count: 1, normalCovers: 1, percentOfNormal: 95 }) },
      CHOICES, null))
      .toBe("This reservoir is 70.0% full. It holds 95.0% of the usual storage for "
        + "this date, 1991 through 2020.");
  });

  it("says when the filter matches nothing", () => {
    expect(describeSubtotal(
      { count: 0, percentFull: null, normal: rollup({ count: 0 }), month: null, reporting: 0 },
      CHOICES, null)).toBe("No reservoir matches the filters.");
  });

  /* ADR-006: every sentence a reader sees is 25 words or fewer. */
  it("keeps every sentence within 25 words", () => {
    const texts = [
      describeSubtotal({ count: 120, percentFull: 63, normal: rollup({ count: 120,
        normalCovers: 119 }), month: null, reporting: 120 }, CHOICES, null),
      describeSubtotal({ count: 120, percentFull: 63, normal: null, month: "2025-11",
        reporting: 110 }, CHOICES, "November 2025")
    ];
    for (const text of texts) {
      for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z\d])/)) {
        expect(sentence.split(/\s+/).length).toBeLessThanOrEqual(25);
      }
    }
  });
});

describe("the phone's summary over the map", () => {
  it("carries the place, the count and both percentages", () => {
    const text = mapSummaryText({
      place: "Utah", count: 45, percentFull: 60.12, percentOfNormal: 85.26, monthName: null,
      subtotal: null
    });
    expect(text.lines).toEqual(["Utah, 45 reservoirs", "60.1% full, 85.3% of normal"]);
    expect(text.action).toBe("Open the storage summary.");
  });

  it("drops the comparison on a past month and names the month", () => {
    const text = mapSummaryText({
      place: "All states", count: 1, percentFull: 50, percentOfNormal: 90,
      monthName: "May 2026", subtotal: null
    });
    expect(text.lines).toEqual(["All states, 1 reservoir", "50.0% full, May 2026"]);
    expect(text.lines.join(" ")).not.toContain("normal");
  });

  it("adds the filtered rows' subtotal as a third line", () => {
    const text = mapSummaryText({
      place: "Utah", count: 60, percentFull: 33.4, percentOfNormal: 56.1, monthName: null,
      subtotal: { count: 6, percentFull: 54.32 }
    });
    expect(text.lines).toEqual([
      "Utah, 60 reservoirs", "33.4% full, 56.1% of normal", "Subtotal: 6 reservoirs, 54.3% full"
    ]);
    const none = mapSummaryText({
      place: "Utah", count: 60, percentFull: 33.4, percentOfNormal: 56.1, monthName: null,
      subtotal: { count: 1, percentFull: null }
    });
    expect(none.lines[2]).toBe("Subtotal: 1 reservoir");
  });

  it("adds mountain snow while the snow summary shows", () => {
    const text = mapSummaryText({
      place: "Utah", count: 60, percentFull: 33.4, percentOfNormal: 56.1, monthName: null,
      subtotal: null, snowPercent: 91
    });
    expect(text.lines).toEqual(["Utah, 60 reservoirs", "33.4% full, 56.1% of normal",
      "Mountain snow 91.0% of normal"]);
  });

  it("says the figure is seasonal storage where the place holds other waters", () => {
    const text = mapSummaryText({
      place: "Middle Columbia", count: 11, percentFull: 12, percentOfNormal: null,
      monthName: null, subtotal: null, seasonalOnly: true
    });
    expect(text.lines[1]).toBe("Seasonal storage 12.0% full");
  });
});

describe("seasonal storage apart from steady pools and flood space (ADR-156)", () => {
  const split = (over: Partial<AreaSplit> = {}): AreaSplit => ({
    percentFull: 12, steadyPools: null, floodSpace: null, ...over
  });

  it("shows nothing where the place holds seasonal storage only", () => {
    expect(describeAreaSplit("Sevier", split())).toBeNull();
  });

  it("uses ADR-156's three lines", () => {
    expect(describeAreaSplit("Middle Columbia", split({
      steadyPools: { count: 9, storageAf: 2_200_000, capacityAf: 2_300_000 },
      floodSpace: { count: 1, storageAf: 4_400, capacityAf: 130_000, emptyAf: 125_600 }
    }))).toEqual([
      "Middle Columbia: seasonal storage is 12.0% full.",
      "2,200,000 acre-feet in pools held at a steady level for barges and power.",
      "4,400 acre-feet held in flood-control basins, which are kept empty to catch storms. "
        + "Their empty space is 125,600 acre-feet."
    ]);
  });

  it("gives a place with no seasonal storage no percent", () => {
    const lines = describeAreaSplit("Lower Snake", split({
      percentFull: null,
      steadyPools: { count: 4, storageAf: 1_900_000, capacityAf: 2_000_000 }
    }));
    expect(lines?.[0]).toBe("Lower Snake: no seasonal storage.");
    expect(mapSummaryText({
      place: "Lower Snake", count: 4, percentFull: null, percentOfNormal: null,
      monthName: null, subtotal: null, seasonalOnly: true
    }).lines[1]).toBe("No seasonal storage");
    expect(lines?.join(" ")).not.toMatch(/%/);
  });

  it("never gives a percent for steady pools or flood space", () => {
    const lines = describeAreaSplit("Somewhere", split({
      steadyPools: { count: 1, storageAf: 95, capacityAf: 100 },
      floodSpace: { count: 1, storageAf: 5, capacityAf: 100, emptyAf: 95 }
    })) ?? [];
    expect(lines.slice(1).join(" ")).not.toMatch(/%|percent/);
  });

  it("words a subtotal that holds other waters as its seasonal storage", () => {
    const normal = { percentOfNormal: 80, normalCovers: 3, count: 5, seasonalCount: 3,
      normalBaseline: "climate" as const };
    expect(describeSubtotal(
      { count: 5, percentFull: 40, normal, month: null, reporting: 5, seasonalCount: 3 },
      CHOICES, null))
      .toBe("Seasonal storage in these 5 reservoirs is 40.0% full. It holds 80.0% of the "
        + "usual storage for this date, 1991 through 2020.");
    expect(describeSubtotal(
      { count: 2, percentFull: null, normal, month: null, reporting: 2, seasonalCount: 0 },
      CHOICES, null)).toBe("These 2 reservoirs hold no seasonal storage.");
    expect(describeSubtotal(
      { count: 5, percentFull: 51, normal: null, month: "2026-03", reporting: 3,
        seasonalCount: 3 },
      CHOICES, "March 2026"))
      .toBe("Seasonal storage in these 5 reservoirs was 51.0% full on average through "
        + `March 2026. ${PAST_MONTH_NORMAL}`);
  });

  it("keeps every split sentence within 25 words", () => {
    const lines = describeAreaSplit("Tulare-Buena Vista Lakes", split({
      steadyPools: { count: 1, storageAf: 1, capacityAf: 1 },
      floodSpace: { count: 1, storageAf: 1, capacityAf: 1, emptyAf: 0 }
    })) ?? [];
    for (const sentence of [...lines, PAST_MONTH_SEASONAL].join(" ")
      .split(/(?<=[.!?])\s+(?=[A-Z\d])/)) {
      expect(sentence.split(/\s+/).length).toBeLessThanOrEqual(25);
    }
  });
});
