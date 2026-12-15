/*
 * Pure helpers for ArcGIS 5.2 map-driven selection and visible-map filtering.
 *
 * Kept free of ArcGIS runtime classes so unit tests exercise extent conversion,
 * focus-region hit deduplication, and multi-reservoir rollups in milliseconds.
 */

import { sizeBasis } from "../data/rollup";
import type { NullableNumber, Reservoir } from "../types";
import { formatAcreFeet, formatPercent } from "../viz/format";
import { headlinePercent } from "../viz/symbols";
import { reservoirFromHits, type GraphicHit } from "../ui/hit";
import { reservoirLabel } from "./selection";

/** Geographic WGS84 bounding box covering the currently visible map frame. */
export interface MapBounds {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

export interface ExtentLike {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  spatialReference?: {
    isGeographic?: boolean;
    isWebMercator?: boolean;
    wkid?: number | null;
  } | null;
}

const WEB_MERCATOR_RADIUS = 20037508.342789244;

function mercatorToLon(x: number): number {
  return (x / WEB_MERCATOR_RADIUS) * 180;
}

function mercatorToLat(y: number): number {
  const radians = (y / WEB_MERCATOR_RADIUS) * Math.PI;
  return (Math.atan(Math.sinh(radians)) * 180) / Math.PI;
}

/**
 * Converts a view extent (geographic WGS84 or Web Mercator) into lon/lat bounds.
 * Returns null for missing, non-finite, or unsupported spatial references.
 */
export function boundsFromExtent(extent: ExtentLike | null | undefined): MapBounds | null {
  if (!extent) return null;
  const { xmin, ymin, xmax, ymax, spatialReference } = extent;
  if (![xmin, ymin, xmax, ymax].every(Number.isFinite)) return null;

  const wkid = spatialReference?.wkid ?? null;
  const isGeographic = spatialReference?.isGeographic === true
    || wkid === 4326
    || (wkid === null && Math.abs(xmin) <= 180 && Math.abs(xmax) <= 180
      && Math.abs(ymin) <= 90 && Math.abs(ymax) <= 90);
  if (isGeographic) {
    return {
      xmin: Math.min(xmin, xmax),
      ymin: Math.min(ymin, ymax),
      xmax: Math.max(xmin, xmax),
      ymax: Math.max(ymin, ymax)
    };
  }

  const isWebMercator = spatialReference?.isWebMercator === true
    || wkid === 3857
    || wkid === 102100
    || wkid === 102113;
  if (isWebMercator) {
    const lonMin = mercatorToLon(xmin);
    const lonMax = mercatorToLon(xmax);
    const latMin = mercatorToLat(ymin);
    const latMax = mercatorToLat(ymax);
    return {
      xmin: Math.min(lonMin, lonMax),
      ymin: Math.min(latMin, latMax),
      xmax: Math.max(lonMin, lonMax),
      ymax: Math.max(latMin, latMax)
    };
  }

  return null;
}

/** Returns only rows whose published reservoir point sits inside `bounds`. */
export function rowsInMapBounds<T extends { lon: number; lat: number }>(
  rows: readonly T[],
  bounds: MapBounds
): T[] {
  return rows.filter((row) =>
    row.lon >= bounds.xmin
    && row.lon <= bounds.xmax
    && row.lat >= bounds.ymin
    && row.lat <= bounds.ymax);
}

/**
 * Deduplicates hitTest results from a 5.2 keyboard Focus Region into unique
 * reservoirs and their layer Object IDs (1-based index in `drawn`).
 *
 * Ordered largest-first by capacity so when several circles fall inside one
 * focus box, the main reservoir opens in `Reservoir details` while every hit
 * reservoir joins the map's `selectionManager`.
 */
export function pickFocusReservoirs(
  drawn: readonly Reservoir[],
  results: readonly GraphicHit[]
): { reservoirs: Reservoir[]; objectIds: number[] } {
  const indexByReservoir = new Map<Reservoir, number>();
  drawn.forEach((reservoir, index) => { indexByReservoir.set(reservoir, index + 1); });

  const unique: Reservoir[] = [];
  const seen = new Set<Reservoir>();
  for (const result of results) {
    const hit = reservoirFromHits(drawn, [result]);
    if (!hit || seen.has(hit.reservoir)) continue;
    seen.add(hit.reservoir);
    unique.push(hit.reservoir);
  }

  unique.sort((a, b) => (sizeBasis(b) ?? 0) - (sizeBasis(a) ?? 0));
  const objectIds = unique
    .map((reservoir) => indexByReservoir.get(reservoir))
    .filter((id): id is number => id !== undefined);
  return { reservoirs: unique, objectIds };
}

/** Resolves 1-based layer Object IDs from `SelectionManager` back to reservoirs. */
export function reservoirsFromObjectIds(
  drawn: readonly Reservoir[],
  objectIds: readonly (number | string)[]
): Reservoir[] {
  const unique: Reservoir[] = [];
  const seen = new Set<number>();
  for (const raw of objectIds) {
    const id = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(id) || id < 1 || id > drawn.length || seen.has(id)) continue;
    seen.add(id);
    const reservoir = drawn[id - 1];
    if (reservoir) unique.push(reservoir);
  }
  return unique;
}

export interface SelectionSummary {
  count: number;
  percentFull: number | null;
  storedAf: number;
  capacityAf: number;
  sentence: string;
}

/**
 * Summarizes the reservoirs selected on the map in plain language (ADR-006).
 *
 * Combined percentage sums storage over capacity across selected reservoirs
 * that publish both numbers -- matching how the storage summary rolls up a
 * set of reservoirs rather than averaging percentages of unequal lakes.
 */
export function summarizeSelectedReservoirs(
  selected: readonly Reservoir[],
  allDrawn: readonly Reservoir[],
  percentOf: (reservoir: Reservoir) => NullableNumber = headlinePercent
): SelectionSummary {
  if (selected.length === 0) {
    return {
      count: 0,
      percentFull: null,
      storedAf: 0,
      capacityAf: 0,
      sentence: "Draw on the map or use the keyboard selection box to select reservoirs."
    };
  }

  if (selected.length === 1) {
    const only = selected[0]!;
    const label = reservoirLabel(only, allDrawn);
    const percent = percentOf(only);
    const storedAf = Number.isFinite(only.current_storage_af) ? only.current_storage_af : 0;
    const capacityAf = sizeBasis(only) ?? 0;
    return {
      count: 1,
      percentFull: percent,
      storedAf,
      capacityAf,
      sentence: percent === null
        ? `1 reservoir selected: ${label}.`
        : `1 reservoir selected: ${label}, ${formatPercent(percent)} full.`
    };
  }

  let storedAf = 0;
  let capacityAf = 0;
  for (const reservoir of selected) {
    const capacity = sizeBasis(reservoir);
    const storage = reservoir.current_storage_af;
    if (capacity !== null && capacity > 0 && Number.isFinite(storage)) {
      storedAf += storage;
      capacityAf += capacity;
    }
  }
  const percentFull = capacityAf > 0 ? (storedAf / capacityAf) * 100 : null;
  const sentence = percentFull === null
    ? `${selected.length} reservoirs selected.`
    : `${selected.length} reservoirs selected: ${formatPercent(percentFull)} full combined, `
      + `${formatAcreFeet(storedAf)} acre-feet stored.`;

  return {
    count: selected.length,
    percentFull,
    storedAf,
    capacityAf,
    sentence
  };
}
