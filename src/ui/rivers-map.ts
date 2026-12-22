/*
 * The river page's map (ADR-178): one mark per gauge in the chosen place.
 *
 * Loaded by `rivers.ts` only when its box is near the screen, after the
 * tables are drawn, so no reading waits for the map SDK. Selecting a mark
 * selects the gauge on the page; the tables are the keyboard route to the same
 * card.
 */
import ArcGISMap from "@arcgis/core/Map";
import Graphic from "@arcgis/core/Graphic";
import Extent from "@arcgis/core/geometry/Extent";
import Point from "@arcgis/core/geometry/Point";
import { geographicToWebMercator } from "@arcgis/core/geometry/support/webMercatorUtils";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";

import { gaugeBounds, gaugeMapLines } from "../rivers-model";
import type { RiverGauge } from "../types";
import { mapExtentFromBox } from "../viz/extent";
import { LATE_FILL_ALPHA, RIVER_INK, riverMark } from "../viz/river-classes";
import type { GraphicHit } from "./hit";
import { eventPoint, wireMapHover } from "./map-hover";
import { followThemeBasemap } from "./theme-basemap";
import { createViewMap, hexRgba, mapStatusNote, viewReadyWithin } from "./view-map";

/** An answer to a click later than this would move a reader who has gone on. */
const CLICK_ANSWER_MS = 5000;

export interface RiversMapController {
  /** Marks drawn for the chosen place. */
  readonly mapped: number;
  readonly viewReady: boolean;
  /** Draw this place's gauges and frame them. */
  show(gauges: readonly RiverGauge[]): void;
  select(station: string | null): void;
}

function symbol(gauge: RiverGauge, selected: boolean): unknown {
  const mark = riverMark(gauge);
  return {
    type: "simple-marker",
    style: mark.shape,
    size: mark.px + (mark.shape === "diamond" ? 4 : 0) + (selected ? 6 : 0),
    color: mark.fill === null ? hexRgba("#ffffff", LATE_FILL_ALPHA) : hexRgba(mark.fill, 0.95),
    /* A chosen late mark keeps its late colour: larger and heavier says chosen. */
    outline: selected ? { color: mark.fill === null ? mark.ring : RIVER_INK, width: 3.5 }
      : { color: mark.ring, width: mark.fill === null ? 1.8 : 0.9 }
  };
}

/** The gauges' box in the map's own projection. Given in degrees, the opening
 * frame came out about a fifth too close and cut off the gauges at the north
 * and south edges (measured 2026-12-21). */
function frame(gauges: readonly RiverGauge[]): Extent | null {
  const bounds = gaugeBounds(gauges);
  return bounds
    ? geographicToWebMercator(new Extent(mapExtentFromBox(bounds))) as Extent : null;
}

export async function createRiversMap(
  host: HTMLElement,
  gauges: readonly RiverGauge[],
  start: readonly RiverGauge[],
  onSelect: (station: string) => void
): Promise<RiversMapController> {
  const { element, card } = createViewMap(host, {
    label: "A map of the river gauges. The tables below list the same gauges.",
    cardId: "rivers-map-hover"
  });
  const opening = frame(start.length > 0 ? start : gauges);
  if (opening) element.extent = opening;

  const layer = new GraphicsLayer({ id: "river-gauges" });
  const byStation = new Map(gauges.map((gauge) => [gauge.source_station_id, gauge]));
  const graphics = new Map<string, Graphic>();
  for (const gauge of gauges) {
    const graphic = new Graphic({
      geometry: new Point({ longitude: gauge.lon, latitude: gauge.lat }),
      attributes: { station: gauge.source_station_id }
    });
    graphic.symbol = symbol(gauge, false) as never;
    graphics.set(gauge.source_station_id, graphic);
  }
  /* Late marks under current ones, large under small. */
  const drawOrder = [...gauges].sort((a, b) => Number(b.is_stale) - Number(a.is_stale)
    || b.current_cfs - a.current_cfs);
  for (const gauge of drawOrder) layer.add(graphics.get(gauge.source_station_id)!);

  const map = new ArcGISMap({ layers: [layer] });
  let degraded = false;
  let basemap = false;
  await followThemeBasemap(map, (status) => {
    basemap = status.basemap;
    degraded = status.degraded;
  });
  element.map = map;

  let chosen: string | null = null;
  /* A click's answer counts only if nothing was chosen while it was awaited. */
  let request = 0;
  let shown = new Set(start.map((gauge) => gauge.source_station_id));
  const applyVisibility = (): void => {
    for (const [station, graphic] of graphics) graphic.visible = shown.has(station);
  };
  applyVisibility();

  const gaugeOf = (results: readonly GraphicHit[]): { gauge: RiverGauge; hit: GraphicHit } | null => {
    for (const hit of results) {
      const gauge = byStation.get(String(hit.graphic?.attributes?.["station"] ?? ""));
      if (gauge) return { gauge, hit };
    }
    return null;
  };

  const hover = wireMapHover(element, {
    card,
    include: () => [layer],
    resolve: (results) => {
      const found = gaugeOf(results);
      return found ? {
        content: { heading: found.gauge.name, lines: gaugeMapLines(found.gauge) },
        graphic: found.hit.graphic
      } : null;
    },
    /* A tap selects the gauge, and its card says all of this and more. */
    tapAnsweredElsewhere: true
  });
  /* The immediate event: the plain click waits to rule out a double click, and
   * a choice made in that wait would then be replaced by the older one. */
  element.addEventListener("arcgisViewImmediateClick", (event) => {
    const point = eventPoint(event);
    if (!point) return;
    const asked = ++request;
    const at = performance.now();
    void element.hitTest(point, { include: [layer] }).then(({ results }) => {
      const found = gaugeOf(results);
      if (found && asked === request && performance.now() - at < CLICK_ANSWER_MS) onSelect(found.gauge.source_station_id);
    }).catch((error: unknown) => {
      console.warn("The river map could not answer a click:", error);
    });
  });

  await viewReadyWithin(element);
  if (!basemap) {
    host.append(mapStatusNote("The map background is unavailable. The gauges are still drawn."));
  } else if (degraded) {
    host.append(mapStatusNote("The preferred map background was unavailable. An alternate is shown."));
  }

  return {
    get mapped() { return shown.size; },
    get viewReady() { return Boolean(element.view?.ready); },
    show(next) {
      request += 1;
      shown = new Set(next.map((gauge) => gauge.source_station_id));
      applyVisibility();
      hover.clear();
      const bounds = frame(next);
      const view = element.view;
      if (!bounds || !view?.ready || !view.goTo) return;
      const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      void Promise.resolve(view.goTo(bounds, { animate })).catch(() => undefined);
    },
    select(station) {
      request += 1;
      if (chosen === station) return;
      const before = chosen === null ? undefined : graphics.get(chosen);
      if (before) before.symbol = symbol(byStation.get(chosen!)!, false) as never;
      chosen = station;
      const graphic = station === null ? undefined : graphics.get(station);
      if (!station || !graphic) return;
      graphic.symbol = symbol(byStation.get(station)!, true) as never;
      layer.remove(graphic);
      layer.add(graphic);
    }
  };
}
