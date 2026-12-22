import { describe, expect, it } from "vitest";

import {
  naturalRiverGauge, riverBand, riverDays, riverGauge, riverPayload
} from "./data/river-fixture";
import {
  NATURAL_SENTENCE, SHAPED_SENTENCE, SHAPED_SUMMARY, approvalText, calendarDay, describeGauge,
  drainageHasGauge, formatFlow, formatFlowFigures, freshnessSentence, gaugeAnchor, gaugeBounds,
  gaugeInPlace, gaugeMapLines, gaugeMatches, groupGauges, lateMessage, openingGauge, orderGauges,
  placeCountSentence, riversCsv, riversCsvFilename, shortRecordSentence, summaryDate, tableGroups,
  tableRow, whereSentence, withdrawnSentence
} from "./rivers-model";
import type { RiverGauge } from "./types";

describe("river model", () => {
  it("words the current reading in full units with its date", () => {
    const view = describeGauge(riverGauge());
    const gauge = riverGauge();
    expect(view.headline).toBe(`${formatFlowFigures(gauge.current_cfs)} cubic feet per second`);
    expect(view.basis).toMatch(/^mean flow on [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    expect(view.tierNote).toBe(SHAPED_SENTENCE);
    expect(view.comparison).toBeNull();
    expect(view.withheld).toBeNull();
    expect(view.days).toHaveLength(30);
  });

  it("says a value is provisional, approved, or has no status", () => {
    expect(approvalText("Provisional")).toContain("can still revise");
    expect(approvalText("Approved")).toContain("Approved");
    expect(approvalText(null)).toContain("no review status");
    const view = describeGauge(riverGauge({ current_qualifiers: ["ESTIMATED"] }));
    expect(view.status).toContain("estimated");
  });

  it("says late by how many days, and when the newest request failed", () => {
    expect(lateMessage(riverGauge())).toBeNull();
    expect(lateMessage(riverGauge({ is_stale: true, days_stale: 5 })))
      .toBe("This reading is late by 5 days.");
    expect(lateMessage(riverGauge({ is_stale: true, days_stale: 1 })))
      .toBe("This reading is late by one day.");
    expect(lateMessage(riverGauge({ is_stale: true, days_stale: 4, fetch_ok: false })))
      .toContain("newest request for this gauge failed");
  });

  it("names the water downstream only as the river flowing toward it", () => {
    expect(whereSentence(riverGauge())).toBe(
      "This gauge is in Utah. The river flows on toward Lake Powell.");
    expect(whereSentence(riverGauge({ flows_toward: null }))).toBe("This gauge is in Utah.");
  });

  it("says so when the survey names a gauge for a place in another state", () => {
    const gauge = riverGauge({ flows_toward: null, usgs_name: "EXAMPLE R NR SOMEWHERE, WY" });
    expect(whereSentence(gauge)).toBe(
      "This gauge is in Utah. The U.S. Geological Survey names it for a place in Wyoming.");
    expect(whereSentence(riverGauge({ flows_toward: null, usgs_name: "Example River, UT" })))
      .toBe("This gauge is in Utah.");
    expect(whereSentence(riverGauge({ flows_toward: null, usgs_name: "Example River" })))
      .toBe("This gauge is in Utah.");
  });

  it("never words a gauge as an inflow, a total or a comparison with normal", () => {
    const view = describeGauge(riverGauge());
    const text = JSON.stringify(view).toLowerCase();
    expect(text).not.toMatch(/inflow|total|percent of normal|% of normal|rank/);
  });

  it("words a natural gauge's class and the band it rests on, from the payload alone", () => {
    const gauge = naturalRiverGauge();
    const view = describeGauge(gauge);
    expect(view.tierNote).toBe(NATURAL_SENTENCE);
    expect(view.comparison?.label).toBe("Normal for October 26");
    expect(view.comparison?.detail).toBe("Normal for this date is 200 to 400 cubic feet per "
      + "second: the middle half of the approved daily values in 44 years of record.");
    const rows = Object.fromEntries(view.rows.map((row) => [row.label, row.value]));
    expect(rows["Normal range for October 26"]).toBe("200 to 400 cubic feet per second");
    expect(rows["Median for October 26"]).toBe("300 cubic feet per second");
    expect(rows["Much below normal"]).toBe("Under 100 cubic feet per second");
    expect(rows["Much above normal"]).toBe("Over 500 cubic feet per second");
    expect(rows["Years compared"]).toBe("44 years with an approved value on this date");
    expect(view.comparison?.shortRecord).toBeNull();
    const much = describeGauge({ ...gauge, flow_class: "much_above_normal" } as typeof gauge);
    expect(much.comparison?.label).toBe("Much above normal for October 26");
    expect(JSON.stringify(view).toLowerCase()).not.toMatch(/inflow|total|% of normal|rank/);
  });

  it("says beside the comparison when the band rests on fewer than 30 years", () => {
    const base = naturalRiverGauge();
    const short = { ...base, short_record: true,
      normal_band: riverBand(base.as_of, { years: 22, p25: 33.75, p75: 59.875 }) } as typeof base;
    const view = describeGauge(short);
    expect(view.comparison?.shortRecord).toBe("The U.S. Geological Survey has 22 years of "
      + "record for this date, fewer than the usual 30.");
    expect(view.comparison?.detail).toBe("Normal for this date is 33.8 to 59.9 cubic feet per "
      + "second: the middle half of the approved daily values in 22 years of record.");
    const rows = Object.fromEntries(view.rows.map((row) => [row.label, row.value]));
    expect(rows["Years compared"])
      .toBe("22 years with an approved value on this date (fewer than the usual 30)");
    expect(shortRecordSentence(22).split(/\s+/).length).toBeLessThanOrEqual(25);
  });

  it("says why a natural gauge has no comparison today, without a class", () => {
    const thin = describeGauge(naturalRiverGauge({}, "ten_years_or_fewer"));
    expect(thin.comparison).toBeNull();
    expect(thin.withheld).toBe("This flow is not compared with normal for October 26: the "
      + "U.S. Geological Survey has 10 or fewer years of record for this date.");
    expect(thin.withheld!.split(/\s+/).length).toBeLessThanOrEqual(25);
    expect(thin.rows.some((row) => row.label.startsWith("Normal range"))).toBe(false);
    const gap = describeGauge(naturalRiverGauge({}, "percentile_missing"));
    expect(gap.withheld).toContain("gives no normal range for this date");
  });

  it("names the band's calendar day without a year", () => {
    expect(calendarDay("2028-02-29")).toBe("February 29");
    expect(riverBand("2026-10-30").day).toBe("10-30");
  });

  it("states a missing 7-day reference instead of inventing a change", () => {
    const values = Array.from({ length: 30 }, (_, i) => (i === 22 ? null : 4));
    const gauge = riverGauge({ daily: riverDays("2026-10-26", values) });
    const change = describeGauge(gauge).rows.find((row) => row.label === "Change in 7 days");
    expect(change?.value).toBe("No reading 7 days earlier to compare with.");
    const gap = describeGauge(gauge).days[22]!;
    expect(gap.value).toBe("No value");
    expect(gap.status).toBe("No value");
  });

  it.each([
    [101, "101"], [15.4, "15.4"], [7.62, "7.62"], [33.75, "33.8"], [59.875, "59.9"],
    [4.947, "4.95"], [4.9, "4.9"], [7.5, "7.5"], [0.05, "0.05"], [0.18, "0.18"],
    [0.012, "0.012"], [0.374, "0.374"], [9.625, "9.63"], [99.96, "100"], [100, "100"],
    [1234.5, "1,235"], [3920, "3,920"], [33800, "33,800"], [0, "0"], [null, "—"],
    [Number.NaN, "—"]
  ] as [number | null, string][])("shows %s as %s at three significant figures", (value, text) => {
    expect(formatFlowFigures(value)).toBe(text);
  });

  it("formats flow at the survey's precision", () => {
    expect(formatFlow(33800)).toBe("33,800");
    expect(formatFlow(0.25)).toBe("0.25");
    expect(formatFlow(0)).toBe("0");
    expect(formatFlow(null)).toBe("—");
  });

  it("writes one CSV row per gauge and day with the flags", () => {
    const csv = riversCsv(riverPayload([riverGauge(), riverGauge({ source_station_id: "2" })]));
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("station,name,publisher_station_name,date,daily_mean_cfs,"
      + "approval_status,qualifiers,compared_with_normal,source_url");
    expect(lines).toHaveLength(61);
    expect(lines[1]).toContain(",Provisional,,false,");
    expect(riversCsvFilename("2026-10-27")).toBe("river-flow-2026-10-27.csv");
  });

  it("states a withdrawal without a measurement", () => {
    expect(withdrawnSentence({ name: "Gone River", as_of: "2026-07-01", days_stale: 118,
      source_label: null, reason: "quiet" })).toContain("It was last read Jul 1, 2026.");
  });

  it("groups natural gauges first and keeps the payload's order in each group", () => {
    const shapedA = riverGauge({ source_station_id: "A" });
    const natural = naturalRiverGauge();
    const shapedB = riverGauge({ source_station_id: "B" });
    const groups = groupGauges([shapedA, natural, shapedB]);
    expect(groups.natural).toEqual([natural]);
    expect(groups.shaped).toEqual([shapedA, shapedB]);
  });

  it("gives each gauge one row that links to its card and carries its own day", () => {
    const shaped = riverGauge({ current_cfs: 3921.4, change_7d_cfs: -70.26, as_of: "2026-10-26" });
    const natural = naturalRiverGauge({ current_cfs: 15.44, change_7d_cfs: 0 });
    expect(tableRow(shaped)).toMatchObject({ anchor: gaugeAnchor(shaped), flow: "3,921",
      change: "−70.3", day: "Oct 26", late: false, comparison: SHAPED_SUMMARY });
    expect(tableRow(natural)).toMatchObject({ flow: "15.4", change: "0", comparison: "Normal" });
    expect(tableRow(riverGauge({ change_7d_cfs: 12 })).change).toBe("+12");
    expect(tableRow(riverGauge({ change_7d_cfs: null })).change).toBe("No value");
    const short = { ...natural, short_record: true,
      normal_band: riverBand(natural.as_of, { years: 22 }) } as typeof natural;
    expect(tableRow(short).comparison).toBe("Normal (22 years of record)");
    expect(tableRow(naturalRiverGauge({}, "ten_years_or_fewer")).comparison)
      .toBe("Not compared: 10 years of record or fewer");
  });

  it("says which day a late reading and its class belong to (ADR-178)", () => {
    const late = naturalRiverGauge({ as_of: "2026-10-04", is_stale: true, days_stale: 22 });
    expect(tableRow(late)).toMatchObject({ day: "Oct 4, late", comparison: "Normal on Oct 4",
      late: true });
    expect(gaugeMapLines(late)).toEqual([
      expect.stringMatching(/cubic feet per second on Oct 4, 2026$/), "Normal on Oct 4",
      "This reading is late by 22 days."]);
    expect(summaryDate([late, riverGauge({ as_of: "2026-10-26" })])).toBe("2026-10-26");
    expect(summaryDate([])).toBeNull();
  });

  it("keeps late flows out of the newest table, and never drops a gauge", () => {
    const old = { is_stale: true, days_stale: 9 };
    const gauges: RiverGauge[] = [
      riverGauge({ source_station_id: "late", ...old }), naturalRiverGauge({ source_station_id: "n-late", ...old }),
      riverGauge({ source_station_id: "new" }), naturalRiverGauge({ source_station_id: "n-new" })
    ];
    const ids = (rows: RiverGauge[]) => rows.map((gauge) => gauge.source_station_id);
    const tables = tableGroups(gauges);
    expect(ids(tables.natural)).toEqual(["n-new", "n-late"]);
    /* Newest day first inside each half, whatever order the payload has. */
    const day = (id: string, as_of: string, is_stale: boolean): RiverGauge =>
      naturalRiverGauge({ source_station_id: id, as_of, is_stale });
    expect(ids(tableGroups([day("a", "2026-12-01", true), day("b", "2026-12-09", true),
      day("c", "2026-12-18", false), day("d", "2026-12-20", false)]).natural))
      .toEqual(["d", "c", "b", "a"]);
    expect(ids(tables.newest)).toEqual(["new"]);
    expect(ids(tables.late)).toEqual(["late"]);
    expect(openingGauge(gauges)?.source_station_id).toBe("n-new");
    expect(openingGauge(gauges.slice(0, 3))?.source_station_id).toBe("new");
    expect(openingGauge(gauges.slice(0, 2))?.source_station_id).toBe("late");
    expect(openingGauge([])).toBeNull();
  });

  it("finds a gauge by name, station number or subbasin, whatever the word order", () => {
    const gauge = riverGauge({ name: "San Juan River near Bluff", source_station_id: "09379500",
      huc8_name: "Lower San Juan-Four Corners" });
    for (const query of ["bluff", "Bluff san juan", "093795", "four corners"]) {
      expect(gaugeMatches(gauge, query)).toBe(true);
    }
    expect(gaugeMatches(gauge, "bluff green")).toBe(false);
  });

  it("frames every gauge with room, and one gauge on the country around it", () => {
    const [[west, south], [east, north]] = gaugeBounds([
      riverGauge({ lon: -114, lat: 33 }), riverGauge({ lon: -106, lat: 41 })])!;
    expect(west).toBeLessThan(-114);
    expect(south).toBeLessThan(33);
    expect(east).toBeGreaterThan(-106);
    expect(north).toBeGreaterThan(41);
    const [[left], [right]] = gaugeBounds([riverGauge({ lon: -110, lat: 38 })])!;
    expect(right - left).toBeCloseTo(1);
    expect(gaugeBounds([])).toBeNull();
  });
});

describe("the river page's place filter (ADR-168)", () => {
  const at = (state: string, huc8: string, name: string) =>
    riverGauge({ state, huc8, name }) as RiverGauge;
  const gauges = [at("UT", "14070006", "B"), at("CO", "14010001", "A"), at("UT", "16020101", "C")];

  it("narrows by state and by a nested drainage code", () => {
    expect(gauges.filter((g) => gaugeInPlace(g, { state: "UT", area: null })).map((g) => g.name))
      .toEqual(["B", "C"]);
    expect(gauges.filter((g) => gaugeInPlace(g, { state: "all", area: "14" })).map((g) => g.name))
      .toEqual(["B", "A"]);
    expect(gauges.filter((g) => gaugeInPlace(g, { state: "CO", area: "16" }))).toEqual([]);
  });

  it("orders by state, then drainage code, then name", () => {
    expect(orderGauges(gauges).map((g) => g.name)).toEqual(["A", "B", "C"]);
  });

  it("offers a drainage area only when the chosen state has a gauge in it", () => {
    expect(drainageHasGauge("1401", gauges, "all")).toBe(true);
    expect(drainageHasGauge("1401", gauges, "UT")).toBe(false);
    expect(drainageHasGauge("16", gauges, "UT")).toBe(true);
  });

  it("says how many gauges it shows", () => {
    expect(placeCountSentence(3, 3, ["Utah"])).toBe("This page covers 3 reviewed gauges in Utah.");
    expect(placeCountSentence(1, 3, ["Utah"])).toBe("This page shows 1 of 3 reviewed gauges in Utah.");
  });

  it("says how new the readings are, and how many are late", () => {
    const current = riverGauge({ as_of: "2026-10-26" });
    const late = riverGauge({ as_of: "2026-10-04", is_stale: true, days_stale: 22 });
    expect(freshnessSentence([current])).toBe("The newest reading is from Oct 26, 2026.");
    expect(freshnessSentence([current, late])).toMatch(/One gauge has a late reading\.$/);
    expect(freshnessSentence([current, late, late])).toMatch(/2 gauges have late readings\.$/);
    expect(freshnessSentence([])).toBe("");
  });
});
