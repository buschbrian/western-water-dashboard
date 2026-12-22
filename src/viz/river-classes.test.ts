import { describe, expect, it } from "vitest";

import { naturalRiverGauge, riverGauge } from "../data/river-fixture";
import { FLOW_CLASS_WORDS } from "../rivers-model";
import { STALE_ACCENT } from "./classes";
import { FLOW_ONLY_COLOR, RIVER_CLASS_COLORS, RIVER_SIZES, riverMark } from "./river-classes";
import { SOIL_HISTORY_CLASSES } from "./soil-history-classes";

describe("river map marks (ADR-178)", () => {
  it("colours the five classes from the soil map's table, drier to wetter", () => {
    expect(Object.keys(RIVER_CLASS_COLORS)).toEqual(Object.keys(FLOW_CLASS_WORDS));
    expect(Object.values(RIVER_CLASS_COLORS)).toEqual(SOIL_HISTORY_CLASSES.map((row) => row.color));
  });

  it("tells a compared gauge from flow alone by shape as well as colour", () => {
    expect(riverMark(naturalRiverGauge())).toMatchObject({ shape: "diamond", fill: RIVER_CLASS_COLORS.normal });
    expect(riverMark(riverGauge())).toMatchObject({ shape: "circle", fill: FLOW_ONLY_COLOR });
    expect(riverMark(naturalRiverGauge({}, "percentile_missing"))).toMatchObject({
      shape: "circle", fill: FLOW_ONLY_COLOR });
    expect(Object.values(RIVER_CLASS_COLORS)).not.toContain(FLOW_ONLY_COLOR);
  });

  it("never gives a late reading a class colour", () => {
    const late = { is_stale: true, days_stale: 9 };
    for (const gauge of [naturalRiverGauge(late), riverGauge(late)]) {
      expect(riverMark(gauge)).toMatchObject({ fill: null, ring: STALE_ACCENT });
    }
  });

  it("sizes a mark by its flow alone", () => {
    const px = [0, 99.9, 100, 1000, 1000.1, 50000].map((current_cfs) => riverMark(riverGauge({ current_cfs })).px);
    const [small, middle, large] = RIVER_SIZES.map((row) => row.px);
    expect(px).toEqual([small, small, middle, middle, large, large]);
  });
});
