import { describe, expect, it } from "vitest";
import type { Reservoir } from "../types";
import {
  boundsFromExtent,
  pickFocusReservoirs,
  reservoirsFromObjectIds,
  rowsInMapBounds,
  summarizeSelectedReservoirs
} from "./map-selection";

function makeReservoir(overrides: Partial<Reservoir> & { name: string }): Reservoir {
  return {
    state: "UT",
    lon: -111.5,
    lat: 40.5,
    huc6: "160202",
    capacity_af: 100_000,
    record_max_af: null,
    current_storage_af: 50_000,
    pct_of_capacity: 50,
    pct_of_record_max: null,
    as_of: "2026-12-10",
    provider: "USBR",
    cadence: "daily",
    monthly: [],
    ...overrides
  } as Reservoir;
}

describe("boundsFromExtent", () => {
  it("normalizes geographic extents directly", () => {
    const bounds = boundsFromExtent({
      xmin: -112,
      ymin: 37,
      xmax: -109,
      ymax: 42,
      spatialReference: { wkid: 4326, isGeographic: true }
    });
    expect(bounds).toEqual({ xmin: -112, ymin: 37, xmax: -109, ymax: 42 });
  });

  it("converts Web Mercator extents to geographic lon/lat bounds", () => {
    const bounds = boundsFromExtent({
      xmin: -12467782.9,
      ymin: 4439106.7,
      xmax: -12133824.4,
      ymax: 5160979.4,
      spatialReference: { wkid: 3857, isWebMercator: true }
    });
    expect(bounds).not.toBeNull();
    expect(bounds!.xmin).toBeCloseTo(-112, 1);
    expect(bounds!.xmax).toBeCloseTo(-109, 1);
    expect(bounds!.ymin).toBeCloseTo(37, 1);
    expect(bounds!.ymax).toBeCloseTo(42, 1);
  });

  it("returns null for non-finite or unsupported spatial references", () => {
    expect(boundsFromExtent(null)).toBeNull();
    expect(boundsFromExtent({
      xmin: 0, ymin: 0, xmax: 100, ymax: 100,
      spatialReference: { wkid: 26912 }
    })).toBeNull();
  });
});

describe("rowsInMapBounds", () => {
  it("keeps only points inside the bounding box", () => {
    const rows = [
      { name: "Inside", lon: -111.5, lat: 40.5 },
      { name: "West", lon: -115, lat: 40.5 },
      { name: "North", lon: -111.5, lat: 45 }
    ];
    expect(rowsInMapBounds(rows, { xmin: -113, ymin: 39, xmax: -110, ymax: 42 })
      .map((row) => row.name)).toEqual(["Inside"]);
  });
});

describe("pickFocusReservoirs", () => {
  it("deduplicates hits and places the largest reservoir first", () => {
    const small = makeReservoir({ name: "Deer Creek", capacity_af: 150_000 });
    const large = makeReservoir({ name: "Jordanelle", capacity_af: 314_000 });
    const drawn = [small, large];
    const picked = pickFocusReservoirs(drawn, [
      { layer: { id: "reservoirs" }, graphic: { attributes: { name: "Deer Creek", objectid: 1 } } },
      { layer: { id: "reservoirs" }, graphic: { attributes: { name: "Jordanelle", objectid: 2 } } },
      { layer: { id: "reservoirs" }, graphic: { attributes: { name: "Deer Creek", objectid: 1 } } },
      { layer: { id: "watersheds" }, graphic: { attributes: { name: "Weber", objectid: 1 } } }
    ]);
    expect(picked.reservoirs.map((r) => r.name)).toEqual(["Jordanelle", "Deer Creek"]);
    expect(picked.objectIds).toEqual([2, 1]);
  });
});

describe("reservoirsFromObjectIds", () => {
  it("maps valid unique 1-based object IDs back to drawn reservoirs", () => {
    const drawn = [
      makeReservoir({ name: "Alpha" }),
      makeReservoir({ name: "Beta" })
    ];
    expect(reservoirsFromObjectIds(drawn, [2, "2", 0, 99, 1]).map((r) => r.name))
      .toEqual(["Beta", "Alpha"]);
  });
});

describe("summarizeSelectedReservoirs", () => {
  it("reports empty, single, and capacity-weighted multi-reservoir summaries", () => {
    const a = makeReservoir({ name: "Lake Powell", capacity_af: 1000, current_storage_af: 250, pct_of_capacity: 25 });
    const b = makeReservoir({ name: "Flaming Gorge", capacity_af: 3000, current_storage_af: 2550, pct_of_capacity: 85 });
    const drawn = [a, b];

    expect(summarizeSelectedReservoirs([], drawn).sentence)
      .toContain("keyboard selection box");
    expect(summarizeSelectedReservoirs([a], drawn).sentence)
      .toBe("1 reservoir selected: Lake Powell, 25.0% full.");

    const multi = summarizeSelectedReservoirs([a, b], drawn);
    expect(multi.count).toBe(2);
    expect(multi.percentFull).toBeCloseTo(70, 5);
    expect(multi.sentence).toBe("2 reservoirs selected: 70.0% full combined, 2,800 acre-feet stored.");
  });
});
