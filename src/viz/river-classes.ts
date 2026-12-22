/*
 * The river map's marks (ADR-178), in one table that the map and its key read.
 *
 * Shape says whether a gauge is compared with normal: a diamond is, a circle
 * is flow alone. Colour is the comparison and nothing else, so a circle is one
 * neutral slate. A late reading is hollow with the storage map's late colour:
 * its class was true of an older day, so it is not coloured as if it were now.
 *
 * No new colour. The five classes are the soil map's past-years colours, drier
 * brown to wetter blue, which have already passed that table's checks.
 */
import type { RiverFlowClass, RiverGauge } from "../types";
import { STALE_ACCENT } from "./classes";
import { SOIL_HISTORY_CLASSES } from "./soil-history-classes";

export const RIVER_CLASS_COLORS: Record<RiverFlowClass, string> = {
  much_below_normal: SOIL_HISTORY_CLASSES[0]!.color,
  below_normal: SOIL_HISTORY_CLASSES[1]!.color,
  normal: SOIL_HISTORY_CLASSES[2]!.color,
  above_normal: SOIL_HISTORY_CLASSES[3]!.color,
  much_above_normal: SOIL_HISTORY_CLASSES[4]!.color
};

/** The map outline's own slate, for a gauge that has no class. */
export const FLOW_ONLY_COLOR = "#5b6b7a";
export const RIVER_LATE_COLOR = STALE_ACCENT;
/** Ink for the ring of a coloured mark, and for the selected gauge. */
export const RIVER_INK = "#22303a";

/** Three sizes by flow, in cubic feet per second: a size to tell a creek from
 * a river at a glance, not a value to read off. */
export const RIVER_SIZES = [
  { below: 100, px: 7, label: "Under 100" },
  { below: 1000, px: 10, label: "100 to 1,000" },
  { below: Infinity, px: 14, label: "Over 1,000" }
] as const;

export interface RiverMark {
  shape: "diamond" | "circle";
  /** Null draws a hollow mark. */
  fill: string | null;
  ring: string;
  px: number;
}

export function riverMark(gauge: RiverGauge): RiverMark {
  const size = RIVER_SIZES.find((row) => gauge.current_cfs < row.below) ?? RIVER_SIZES[2];
  const shape = gauge.tier === "natural" ? "diamond" : "circle";
  if (gauge.is_stale) return { shape, fill: null, ring: RIVER_LATE_COLOR, px: size.px };
  return gauge.compared_with_normal
    ? { shape, fill: RIVER_CLASS_COLORS[gauge.flow_class], ring: RIVER_INK, px: size.px }
    : { shape, fill: FLOW_ONLY_COLOR, ring: "#ffffff", px: size.px };
}
