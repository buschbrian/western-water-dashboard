import "@esri/calcite-components/components/calcite-notice";
import "@arcgis/map-components/components/arcgis-compass";
import "@arcgis/map-components/components/arcgis-expand";
import "@arcgis/map-components/components/arcgis-locate";
import "@arcgis/map-components/components/arcgis-fullscreen";
import "@arcgis/map-components/components/arcgis-home";
import "@arcgis/map-components/components/arcgis-map";
import "@arcgis/map-components/components/arcgis-scale-bar";
import "@arcgis/map-components/components/arcgis-zoom";

import ArcGISMap from "@arcgis/core/Map";
import type FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import type GraphicsLayer from "@arcgis/core/layers/GraphicsLayer";

import { resolveBasemap } from "../arcgis/basemaps";
import {
  createWatershedLayer,
  watershedCodeField,
  WATERSHED_NAME_FIELD
} from "../arcgis/watershed-layers";
import { followBasemapReference } from "../arcgis/basemap-reference";
import { THEME_CHANGE_EVENT, effectiveThemeNow } from "./theme";
import type { DrainageAreaBox, DrainageScope } from "../data/boundaries";
import {
  boundsFromExtent,
  pickFocusReservoirs,
  reservoirsFromObjectIds,
  summarizeSelectedReservoirs,
  type ExtentLike,
  type MapBounds
} from "../state/map-selection";
import { findReservoir, reservoirLabel, type SelectionStore } from "../state/selection";
import type { NullableNumber, Reservoir } from "../types";
import {
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  navigableExtent,
  openingExtent,
  selectionTarget,
  mapExtentFromBox
} from "../viz/extent";
import { storageByArea } from "../drought-model";
import { galleryOnFirstExpand } from "./basemap-gallery";
import { elementById } from "./dom";
import { drainageAreaLines, storageReservoirLines } from "./hover-content";
import { reservoirFromHits, type GraphicHit, type HitGraphic } from "./hit";
import {
  eventPoint,
  wireMapHover,
  type HighlightView,
  type HoverResolution
} from "./map-hover";
import {
  selectionOnFirstExpand,
  type SelectionManagerLike,
  type SelectionToolsHandle
} from "./selection-tools";

import {
  createHighlightLayer,
  drainageLabelingInfo,
  drainageRenderer,
  createReservoirLayer,
  showHighlight,
  updateReservoirPercents
} from "./layers";

const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

/** What the readiness signal reports about the map. Each field is one fact. */
export interface MapStatus {
  basemap: boolean;
  /** True when a preferred background failed and a later candidate served. */
  basemapDegraded: boolean;
  /* Added, never replacing `basemap`: that field says whether the map has a
   * background at all, this says which one, and one field cannot answer
   * both without the readiness signal making two claims about one word. */
  basemapName: string | null;
  /** Basemap reference layers moved below this project's own layers. */
  basemapReferenceSunk: number;

  drainageAreas: number;
  /** Drainage-area background text symbols, one per HUC6. */
  drainageLabels: number;
  /** True while drainage-area text is below the reservoir symbols. */
  drainageLabelsUnderReservoirs: boolean;
  drainageLabelsDeconflicted: boolean;
  drainageLevel: number;
  /**
   * The level the hover card's per-area storage rollup is keyed at.
   *
   * A separate fact from `drainageLevel`, and separate because the two came
   * apart: the areas drew at four and the rollup stayed keyed at six, so
   * every code the hover looked up missed and each subregion answered "No
   * reservoirs in this drainage area are in view" while holding nineteen.
   * Nothing the map published could tell, which is why this is published.
   * It should equal `drainageLevel` once both have arrived.
   */
  drainageStorageLevel: number;
  reservoirsDrawn: number;
  /** Symbols the reservoir renderer holds -- see `ReservoirLayerResult`. */
  reservoirSymbols: number;
  /** True while the reservoir layer is carrying its names. Separate from
   * `reservoirsDrawn`: a layer draws points whether or not it labels them. */
  reservoirLabels: boolean;
  /** True when the map is greying reservoirs the reader filtered out. */
  filtered: boolean;
  /* True while the selection ring is drawn over the reservoirs rather than
   * under them. A separate fact from `reservoirsDrawn`: the ring was added
   * to the map once, so it sat above the opening layer and below every
   * layer that replaced it, and nothing counted could tell. */
  selectionOnTop: boolean;
  /** True when navigation is held inside the region (ADR-009). */
  navigationBounds: boolean;
  /** The closest the reader is allowed to zoom out. */
  minZoom: number;
  /** True when ArcGIS 5.2 keyboard map Focus Region (`Shift+Alt+O`) is enabled. */
  focusRegionShortcut: boolean;
  /** Count of reservoirs currently held in the view's `selectionManager`. */
  mapSelected: number;
}

export interface MapController {
  status: MapStatus;
  /** `percentOf` decides what each fill shows -- today's reading, or a
   * month the reader has moved the slider to. */
  drawReservoirs(
    reservoirs: readonly Reservoir[],
    percentOf?: (reservoir: Reservoir) => NullableNumber
  ): void;
  drawDrainageAreas(scope: DrainageScope): void;
  /**
   * Greys the reservoirs a `where` clause excludes, and leaves them on the
   * map. Pass null to clear. Set on the layer rather than on the layer view:
   * the layer view inherits it, and the layer exists before the view that
   * draws it does -- so a filter chosen while the map is still starting is
   * applied rather than dropped.
   */
  setFilter(where: string | null): void;
  /**
   * Redraws at new percentages without replacing the layer. Use this for
   * anything that changes what a reservoir shows; `drawReservoirs` is for
   * changing *which* reservoirs there are.
   */
  setPercents(percentOf: (reservoir: Reservoir) => NullableNumber): void;
  /**
   * Overrides the opening extent this map was constructed with
   * (`openingExtent()`, set internally below) -- for a reader who has chosen
   * an opening scope (`?state=`/`?area=`,
   * docs/OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md, S3a). `main.ts` is the
   * only caller: `loadMap` has no other one, so this stays the one place
   * that knows the element's own extent property exists at all, rather than
   * a second, private copy of `MapElement`'s shape reached for from outside.
   *
   * Call this before anything asynchronous has had a chance to let the view
   * start resolving -- the same "set before the view resolves" contract
   * `openingExtent()` itself already fulfills, stated in full on this
   * function's caller.
   */
  setOpeningExtent(box: DrainageAreaBox): void;
  /** Current visible map bounds in geographic coordinates, or null before ready. */
  currentBounds(): MapBounds | null;
  /** Subscribes to settled map viewport changes for extent-synced surfaces. */
  onExtentChange(listener: (bounds: MapBounds | null) => void): () => void;
  /** Subscribes to multi-reservoir selection changes from `SelectionManager`. */
  onMapSelectionChange(listener: (selected: readonly Reservoir[]) => void): () => void;
}

/** What excluded reservoirs look like: present, readable, clearly not chosen. */
const EXCLUDED_EFFECT = "grayscale(100%) opacity(35%)";

interface GoToTarget { center: [number, number]; zoom: number }

interface ViewPadding { top: number; right: number; bottom: number; left: number }

/**
 * How much of the map each shell panel is covering.
 *
 * The shell draws its panels *over* the map (`content-behind`), so the map's
 * centre is the centre of a rectangle whose left third is behind the storage
 * summary. Without this the reservoirs sit under the panel and everything
 * that frames the view -- the starting extent, Home, and the ease toward a
 * selected reservoir -- centres on a point the reader cannot see.
 */
function panelPadding(): ViewPadding {
  const stage = document.querySelector(".map-stage")?.getBoundingClientRect();
  const overlap = (id: string): number => {
    const panel = document.getElementById(id)?.getBoundingClientRect();
    if (!stage || !panel || panel.width === 0) return 0;
    // Only the part actually over the map counts; a collapsed panel is zero
    // wide and a sheet is at the bottom, which the map does not centre on.
    return Math.max(0, Math.min(panel.right, stage.right) - Math.max(panel.left, stage.left));
  };
  function overlapBottom(id: string): number {
    const el = document.getElementById(id);
    if (!stage || !el || el.hasAttribute("collapsed")) return 0;
    const panel = el.getBoundingClientRect();
    if (panel.height === 0) return 0;
    return Math.max(0, Math.min(panel.bottom, stage.bottom) - Math.max(panel.top, stage.top));
  }
  return {
    top: 0,
    right: overlap("detail-panel"),
    bottom: overlapBottom("table-row"),
    left: overlap("start-panel")
  };
}

/** Keeps light-DOM map furniture in the same visible rectangle as the view.
 * View padding protects the geography, but the component's slotted controls
 * do not follow it: when the details panel opened over the right edge, the
 * tools stayed behind it. These inset values move both control clusters, the
 * scale bar and the map key clear of whichever shell panels are open. */
function setMapStageInsets(padding: ViewPadding): void {
  const stage = document.querySelector<HTMLElement>(".map-stage");
  if (!stage) return;
  stage.style.setProperty("--map-left-inset", `${padding.left}px`);
  stage.style.setProperty("--map-right-inset", `${padding.right}px`);
  stage.style.setProperty("--map-bottom-inset", `${padding.bottom}px`);
}

type ScreenRectLike = { x: number; y: number; width: number; height: number };

type MapElement = HTMLElement & {
  map?: ArcGISMap | null;
  basemap?: unknown;
  animationsDisabled?: boolean;
  constraints?: unknown;
  padding?: ViewPadding;
  zoom?: number;
  focusRegion?: ScreenRectLike | null;
  focusRegionShortcutEnabled?: boolean | undefined;
  focusRegionVisible?: boolean;
  goTo?(target: GoToTarget, options?: { animate?: boolean; duration?: number; easing?: string }):
    Promise<unknown>;
  extent?: unknown;
  view?: {
    whenLayerView(layer: unknown): Promise<unknown>;
    container?: HTMLElement | null;
    ready?: boolean;
    interacting?: boolean;
    zoom?: number;
    extent?: ExtentLike | null;
    padding?: ViewPadding;
    selectionManager?: SelectionManagerLike | null;
    constraints?: {
      geometry?: unknown;
      effectiveMinZoom?: number;
    };
    goTo?(target: GoToTarget, options?: { animate?: boolean; duration?: number; easing?: string }):
      Promise<unknown>;
  };
  hitTest(target: { x: number; y: number } | ScreenRectLike, options?: { include?: unknown }): Promise<{
    results: { type: string; graphic?: HitGraphic; layer?: { id?: string } | null }[];
  }>;
};

function showMapMessage(heading: string, detail: string, role: "status" | "alert"): void {
  const host = elementById<HTMLElement>("map-host");
  host.setAttribute("aria-busy", "false");
  const state = document.createElement("div");
  state.className = role === "alert" ? "map-state map-state-error" : "map-state";
  state.setAttribute("role", role);
  const title = document.createElement("strong");
  title.textContent = heading;
  const copy = document.createElement("p");
  copy.textContent = detail;
  state.append(title, copy);
  host.replaceChildren(state);
}

function showDegradedBasemap(name: string | null): void {
  const notice = document.createElement("calcite-notice");
  notice.setAttribute("kind", "warning");
  notice.setAttribute("open", "");
  notice.setAttribute("icon", "");
  const title = document.createElement("div");
  title.slot = "title";
  title.textContent = "Alternate map background";
  const message = document.createElement("div");
  message.slot = "message";
  message.textContent = `The preferred background was unavailable. Using ${name ?? "an alternate"}.`;
  notice.append(title, message);
  elementById("map-host").append(notice);
}

/**
 * How long the map may claim to be starting before it has to say something.
 *
 * Generous: this is a WebGL view fetching a basemap, not a JSON file. The
 * point is that there is a terminal state at all, not that it is prompt.
 */
const VIEW_READY_TIMEOUT_MS = 25000;

/** The notice the watchdog raises, so a later ready can take it back down. */
const SLOW_NOTICE_ID = "map-slow-notice";

function showSlowMap(): void {
  if (document.getElementById(SLOW_NOTICE_ID)) return;
  const notice = document.createElement("calcite-notice");
  notice.id = SLOW_NOTICE_ID;
  notice.setAttribute("kind", "warning");
  notice.setAttribute("open", "");
  notice.setAttribute("icon", "");
  const title = document.createElement("div");
  title.slot = "title";
  title.textContent = "The map is slow to start";
  const message = document.createElement("div");
  message.slot = "message";
  message.textContent =
    "Storage figures are in the summary. The map appears when it is ready.";
  notice.append(title, message);
  elementById("map-host").append(notice);
}

function clearSlowMap(): void {
  document.getElementById(SLOW_NOTICE_ID)?.remove();
}

function showMissingBasemap(): void {
  const notice = document.createElement("calcite-notice");
  notice.setAttribute("kind", "warning");
  notice.setAttribute("open", "");
  notice.setAttribute("icon", "");
  const title = document.createElement("div");
  title.slot = "title";
  title.textContent = "Map background is unavailable";
  const message = document.createElement("div");
  message.slot = "message";
  message.textContent = "Reservoirs and drainage areas are still shown from local data.";
  notice.append(title, message);
  elementById("map-host").append(notice);
}

/* The pointer half of selection. The keyboard half is the reservoir list in
 * the storage summary, which is a real focusable control rather than a
 * keyboard trap over a canvas -- and it works in the one environment the
 * canvas does not, a hidden or headless browser, where `hitTest` never
 * settles because the render loop that resolves it never runs. */

function wirePointerSelection(
  element: MapElement,
  selection: SelectionStore,
  drawn: () => readonly Reservoir[],
  layer: () => FeatureLayer | null,
  isToolActive: () => boolean
): void {
  let request = 0;
  /* The immediate event is intended for direct feedback. Waiting for the
   * delayed click made the opening map feel inert, especially while the
   * component was still settling its own gesture recognizers. */
  element.addEventListener("arcgisViewImmediateClick", (event) => {
    /* While a spatial selection tool (rectangle, lasso, polygon, point) is
     * active, the toolbar owns map pointer gestures so drawing a selection
     * never clears or replaces it with a bare basemap click. */
    if (isToolActive()) return;
    const screenPoint = eventPoint(event);
    if (!screenPoint) return;
    const targetLayer = layer();
    if (!targetLayer) return;
    const current = ++request;
    void element.hitTest(screenPoint, { include: targetLayer }).then((response) => {
      if (current !== request || layer() !== targetLayer) return;
      const hit = reservoirFromHits(drawn(), response.results);
      // Clicking the basemap clears the selection: the reader pointed at
      // something that is not a reservoir, and leaving the old details open
      // makes the panel describe a reservoir nobody is looking at.
      selection.set(hit?.reservoir.name ?? null, { source: "map" });
    }).catch((error: unknown) => {
      console.warn("The map could not answer a pointer selection:", error);
    });
  });
}

export async function loadMap(
  selection: SelectionStore
): Promise<MapController> {
  const resolution = await resolveBasemap(effectiveThemeNow());

  /* The SDK's `basemap` property is typed as basemap *properties*, and an
   * already-constructed Basemap does not satisfy that shape under
   * `exactOptionalPropertyTypes`: its own optional members are
   * `T | null | undefined` where the property type accepts only `T | null`.
   * The SDK passes an instance straight through at runtime, so the one
   * assignment is narrowed here rather than the whole map being untyped. */
  const map = new ArcGISMap();
  /* The background this module chose last, as an object identity. The theme
   * listener below swaps the canvas with the theme only while this is still
   * what the map is wearing -- a background the reader picked from the
   * gallery is a choice, and a theme toggle must not overrule it. */
  let assignedBasemap: unknown = resolution.resource;
  if (resolution.resource) {
    (map as { basemap: unknown }).basemap = resolution.resource;
  }
  const highlightLayer = createHighlightLayer();
  /* The basemap's boundaries and place names belong under this project's
   * data, not over it. See `arcgis/basemap-reference.ts` -- this is the line
   * that stops a borrowed grey state line drawing through Flaming Gorge. */
  /* Watched, not applied once. This map has a basemap gallery, so the
   * reader can replace the basemap without going through any of the code
   * that resolved the first one. */
  /* Declared before the call: the callback runs synchronously during the
   * first application, so initialising from it reads both this and `status`
   * inside their temporal dead zones. */
  let referenceSunk = 0;
  let mapStatus: MapStatus | null = null;
  followBasemapReference(map, "sink", (count) => {
    referenceSunk = count;
    if (mapStatus) mapStatus.basemapReferenceSunk = count;
  });

  const element = document.createElement("arcgis-map") as MapElement;
  element.id = "storage-map";
  /* ArcGIS 5.2 keyboard Focus Region (`Shift+Alt+O` to open, arrows to pan,
   * `Shift+Alt+Up/Down` to resize, `Enter` to select). Explicitly enabled
   * because this page uses `Reservoir details` instead of the SDK popup. */
  element.focusRegionShortcutEnabled = true;
  element.setAttribute("aria-keyshortcuts", "Shift+Alt+O");
  /* The comparison MapView supplies padding in its constructor, before its
   * opening extent is resolved. Do the same through the map component's
   * equivalent property: setting padding only after ready makes the SDK fit
   * the region behind the summary panel and then shift an already-resolved
   * view. */
  const openingPadding = panelPadding();
  element.padding = openingPadding;
  setMapStageInsets(openingPadding);
  /* The opening view is the areas this map draws, centred on them
   * (`OPENING_BOUNDS`). It was `regionExtent()` -- the Utah-connected box of
   * ADR-063 expanded a level -- which stayed put when the roster moved west,
   * so the map opened four degrees east of its own subject and left 182 of
   * 404 reservoirs off a phone screen. Set here rather than eased into after
   * the layer loads: the target is a fixed box, not something that has to be
   * measured from the data, so there is nothing to wait for and no race to
   * lose. */
  element.extent = { type: "extent", ...openingExtent() };
  /* Both production maps already refuse to leave this region. Without it a
   * reader could pan a Utah dashboard into the middle of the Pacific and
   * find an empty basemap with no way back except reloading. `snapToZoom`
   * off so an eased `goTo` lands where it was asked to rather than at the
   * nearest whole level. */
  element.constraints = {
    snapToZoom: false,
    minZoom: MAP_MIN_ZOOM,
    // Deep enough to read an individual dam.
    maxZoom: MAP_MAX_ZOOM,
    geometry: { type: "extent", ...navigableExtent() }
  };
  element.setAttribute("aria-label", "Interactive map of western reservoirs and drainage areas");
  element.map = map;
  element.animationsDisabled = reducedMotionQuery.matches;
  /* The same two clusters as the snow and drought maps. Navigation stays on
   * the right; appearance and fullscreen sit on the left. Locate remains on
   * this full map because a reader can be standing near a reservoir. The
   * stage insets above move each cluster clear of an open shell panel. Zoom
   * is explicit because a map component adds no controls of its own. */
  /* The SDK's own basemap gallery, in the SDK's own expand, rather than a
   * select in the storage summary: the background belongs to the map, and a
   * second control panel inside the panel that holds the analysis controls
   * made the reader look in two places for map settings. The gallery also
   * brings its own list, so the four backgrounds this shell used to name by
   * hand are no longer a list that can go stale against the SDK. */
  element.innerHTML = `
    <arcgis-zoom slot="top-right"></arcgis-zoom>
    <arcgis-home slot="top-right"></arcgis-home>
    <arcgis-compass slot="top-right"></arcgis-compass>
    <arcgis-locate slot="top-right"></arcgis-locate>
    <arcgis-expand slot="top-left" id="basemap-expand" close-on-esc
      expand-icon="basemap" expand-tooltip="Map background"></arcgis-expand>
    <arcgis-fullscreen slot="top-left"></arcgis-fullscreen>
    <arcgis-expand slot="top-left" id="selection-expand" close-on-esc
      expand-icon="selection-set" expand-tooltip="Select reservoirs on the map"></arcgis-expand>
    <arcgis-scale-bar slot="bottom-right" unit="dual"></arcgis-scale-bar>`;
  /* The gallery is put in the expand when a reader first opens it: built
   * with the page, it downloaded every background's thumbnail on every load
   * (`basemap-gallery.ts`). */
  const basemapExpand = element.querySelector("#basemap-expand");
  if (basemapExpand) void galleryOnFirstExpand(basemapExpand as never);
  const selectionExpand = element.querySelector("#selection-expand");
  let selectionTools: SelectionToolsHandle | null = null;
  let selectionManagerWired = false;
  let syncingSelectionManager = false;
  let currentPercentOf: ((reservoir: Reservoir) => NullableNumber) | undefined;
  let mapSelectedReservoirs: Reservoir[] = [];
  const extentListeners = new Set<(bounds: MapBounds | null) => void>();
  const mapSelectionListeners = new Set<(selected: readonly Reservoir[]) => void>();
  let extentTimer = 0;

  const notifyMapSelection = (selected: Reservoir[]): void => {
    mapSelectedReservoirs = selected;
    status.mapSelected = selected.length;
    if (window.__dashboardReady) window.__dashboardReady.mapSelected = selected.length;
    const summary = summarizeSelectedReservoirs(selected, drawn, currentPercentOf);
    selectionTools?.updateSummary(summary.sentence);
    mapSelectionListeners.forEach((listener) => listener(selected));
  };

  const wireSelectionManager = (): void => {
    const manager = element.view?.selectionManager;
    if (!manager || selectionManagerWired) return;
    selectionManagerWired = true;
    if (reservoirLayer) manager.sources = [reservoirLayer];
    manager.on("selection-change", () => {
      if (!reservoirLayer) {
        notifyMapSelection([]);
        return;
      }
      const ids = manager.getSelection(reservoirLayer) ?? [];
      const selected = reservoirsFromObjectIds(drawn, ids);
      notifyMapSelection(selected);
      if (!syncingSelectionManager && selected.length === 1) {
        selection.set(reservoirLabel(selected[0]!, drawn), { source: "map" });
      }
    });
    selectionTools?.setLayer(reservoirLayer);
  };

  if (selectionExpand) {
    selectionTools = selectionOnFirstExpand(selectionExpand as never, {
      mapElement: element,
      getLayer: () => reservoirLayer,
      getSelectionManager: () => element.view?.selectionManager ?? null,
      onInspectReservoir: (name) => selection.set(name, { source: "map" }),
      initialSummary: () => summarizeSelectedReservoirs(
        mapSelectedReservoirs, drawn, currentPercentOf).sentence
    });
  }

  element.addEventListener("arcgisViewFocusRegionSelect", (event) => {
    (event as CustomEvent<{ preventDefault?: () => void }>).detail?.preventDefault?.();
    const region = element.focusRegion;
    const targetLayer = reservoirLayer;
    if (!region || !targetLayer) return;
    void element.hitTest(region, { include: targetLayer }).then((response) => {
      if (reservoirLayer !== targetLayer) return;
      const picked = pickFocusReservoirs(drawn, response.results);
      const manager = element.view?.selectionManager;
      if (manager) {
        syncingSelectionManager = true;
        try {
          if (picked.objectIds.length > 0) manager.replace(targetLayer, picked.objectIds);
          else manager.clear();
        } finally {
          syncingSelectionManager = false;
        }
      }
      const primary = picked.reservoirs[0];
      selection.set(primary ? reservoirLabel(primary, drawn) : null, { source: "map" });
    }).catch((error: unknown) => {
      console.warn("The map could not answer a keyboard selection:", error);
    });
  });

  element.addEventListener("arcgisViewKeyUp", () => {
    selectionTools?.syncFocusRegion(Boolean(element.focusRegionVisible));
  });

  element.addEventListener("arcgisViewChange", () => {
    window.clearTimeout(extentTimer);
    extentTimer = window.setTimeout(() => {
      if (element.view?.interacting) return;
      const bounds = boundsFromExtent(element.view?.extent);
      extentListeners.forEach((listener) => listener(bounds));
    }, 220);
  });

  element.addEventListener("arcgisViewReadyChange", () => {
    /* Not `{ once: true }` any more, and guarded on the view's own `ready`
     * flag: this event also fires for the transition *out* of ready, which
     * is what once-only listening quietly turned into "the first thing that
     * happened", whatever it was. */
    if (!element.view?.ready) return;
    settleMapHost();
    syncPadding();
    syncConstraintStatus();
    wireSelectionManager();
    if (pendingSelection) easeToSelection(pendingSelection);
  });
  element.addEventListener("arcgisViewReadyError", () => {
    settleMapHost();
    showMapMessage(
      "The map could not start",
      "Reservoir data remains available in the summary and statewide overview.",
      "alert"
    );
  }, { once: true });

  /* `aria-busy` reports one fact -- the map is still starting -- so every
   * way of no longer starting has to clear it. It used to be cleared only
   * on ready, and the visible loader is replaced by the map element before
   * that, so a view that neither readied nor errored left a screen reader
   * told "busy" indefinitely with nothing to read. */
  const watchdog = setTimeout(() => {
    if (element.view?.ready) return;
    elementById("map-host").setAttribute("aria-busy", "false");
    showSlowMap();
  }, VIEW_READY_TIMEOUT_MS);

  function settleMapHost(): void {
    clearTimeout(watchdog);
    clearSlowMap();
    elementById("map-host").setAttribute("aria-busy", "false");
  }
  let drainageLayer: FeatureLayer | null = null;
  let drainageLabelLayer: GraphicsLayer | null = null;
  /* The attribute the hosted features carry their code in. Named by the
   * scope's own level when the areas draw (ADR-050); null until then, and
   * until then there is nothing drawn to hover over. */
  let drainageCodeField: string | null = null;
  let reservoirLayer: FeatureLayer | null = null;
  let reservoirLayerView: HighlightView | null = null;
  let pendingFilter: string | null = null;
  let pendingSelection: Reservoir | null = null;
  let drawn: readonly Reservoir[] = [];
  /* Rebuilt with every draw rather than per hover: the hover path runs on
   * an animation frame, and rolling up every reservoir there would do the
   * same arithmetic sixty times a second to answer one question.
   *
   * Keyed at the level the areas are actually drawn at, which is the whole
   * point of the second argument. Built at the default six and looked up
   * with whatever code the hovered polygon carries, every hover at
   * `?level=4` missed: the keys were six digits and the codes were four, so
   * a subregion holding fourteen reservoirs answered "No reservoirs in this
   * drainage area are in view". `storageByArea` regroups by the shorter code
   * exactly -- hydrologic codes nest by construction -- so the fix is to
   * tell it which level to group at. */
  let areaStorage = storageByArea([]);
  /* The level `areaStorage` is keyed at, and the level the hovered polygons
   * carry their codes at. Zero until the areas draw, and nothing can be
   * hovered before that: `drainageCodeField` is null over the same span. */
  let drainageLevel = 0;
  /* Both halves arrive on their own schedule -- the reservoirs with the
   * payload, the areas with the roster -- and either can be last, so the
   * rollup is rebuilt from whichever fact just changed rather than at one
   * of the two call sites. */
  const refreshAreaStorage = (): void => {
    areaStorage = drainageLevel === 0
      ? storageByArea(drawn)
      : storageByArea(drawn, drainageLevel);
    status.drainageStorageLevel = drainageLevel;
    if (window.__dashboardReady) {
      window.__dashboardReady.drainageStorageLevel = drainageLevel;
    }
  };
  wirePointerSelection(
    element,
    selection,
    () => drawn,
    () => reservoirLayer,
    () => Boolean(selectionTools?.isDrawing())
  );
  /* Hover, on the shared wiring the snow and drought maps also use. The
   * card is the one the shell template already places inside `.map-stage`;
   * the include is the layer itself rather than an array, and the browser
   * gate asserts that identity -- a hit test that is not limited to the
   * reservoirs answers with drainage polygons the reader cannot select. */
  wireMapHover(element, {
    card: elementById<HTMLElement>("map-hover"),
    /* This map already answers a tap: `wirePointerSelection` above selects
     * the reservoir, which opens the details sheet. That sheet says
     * everything the docked card would and eleven more fields besides, so
     * the card would only arrive behind its scrim and outlive it. Hover on
     * a fine pointer is untouched. */
    tapAnsweredElsewhere: true,
    /* Both layers, reservoirs first, so a reservoir standing on a boundary
     * answers as a reservoir. Limited to these two: without an include, a
     * hit test also answers with the basemap, and the reader would get a
     * card for pointing at open ground. */
    include: () => (reservoirLayer
      ? (drainageLayer ? [reservoirLayer, drainageLayer] : [reservoirLayer])
      : null),
    layerView: () => reservoirLayerView,
    resolve: (results: readonly GraphicHit[]): HoverResolution | null => {
      const hit = reservoirFromHits(drawn, results);
      if (hit) {
        return {
          content: {
            heading: hit.reservoir.name,
            lines: storageReservoirLines(hit.reservoir)
          },
          graphic: hit.graphic
        };
      }
      /* The drainage area under the pointer, when no reservoir is. The
       * outlines carried a name and nothing else until now; this is the one
       * number a reader wants from an area, and it is the same arithmetic
       * the drought view joins storage by. */
      for (const result of results) {
        if (!drainageCodeField) break;
        const name = result.graphic?.attributes?.[WATERSHED_NAME_FIELD];
        const code = result.graphic?.attributes?.[drainageCodeField];
        if (typeof name !== "string" || typeof code !== "string") continue;
        return {
          content: {
            heading: name,
            lines: drainageAreaLines(areaStorage.get(code))
          }
          /* No `graphic`: the emphasis is the reservoir layer view's named
           * highlight, and lighting up a whole drainage polygon under the
           * pointer would be a much louder answer than the question. */
        };
      }
      return null;
    }
  });
  elementById("map-host").replaceChildren(element);
  if (!resolution.resource) showMissingBasemap();
  else if (resolution.degraded) showDegradedBasemap(resolution.name);

  /* The background re-resolves with the theme, unless the reader has chosen
   * one from the gallery -- detected by the map no longer wearing the one
   * this module assigned. Oceans leads both chains, so this normally lands
   * back on the same background; what it protects is the fallback, which is
   * still theme-aware a step down. Sequenced through one in-flight promise
   * so two quick toggles cannot race their resolutions into the wrong
   * order. */
  let themeSwap: Promise<void> = Promise.resolve();
  document.addEventListener(THEME_CHANGE_EVENT, () => {
    themeSwap = themeSwap.then(async () => {
      if (!assignedBasemap || map.basemap !== assignedBasemap) return;
      const next = await resolveBasemap(effectiveThemeNow());
      if (!next.resource || map.basemap !== assignedBasemap) return;
      (map as { basemap: unknown }).basemap = next.resource;
      assignedBasemap = next.resource;
      status.basemapName = next.name;
      status.basemapDegraded = next.degraded;
    });
  });

  const status: MapStatus = {
    basemap: resolution.resource !== null,
    basemapDegraded: resolution.degraded,
    basemapName: resolution.resource ? resolution.name : null,
    /* Reference layers moved out of the basemap and under this project's own
     * data. Its own field because a map that quietly stopped moving them
     * looks identical until someone sees a line through a reservoir. */
    basemapReferenceSunk: referenceSunk,
    drainageAreas: 0,
    drainageLabels: 0,
    drainageLabelsUnderReservoirs: false,
    drainageLabelsDeconflicted: false,
    drainageLevel: 0,
    drainageStorageLevel: 0,
    reservoirsDrawn: 0,
    reservoirSymbols: 0,
    reservoirLabels: false,
    filtered: false,
    selectionOnTop: false,
    navigationBounds: (element.constraints as { geometry?: unknown } | undefined)
      ?.geometry !== undefined,
    minZoom: MAP_MIN_ZOOM,
    focusRegionShortcut: element.focusRegionShortcutEnabled === true,
    mapSelected: 0
  };
  /* The callback above needs the status object, which does not exist until
   * here. Handing it over now keeps the field current on every later
   * basemap change without reading it before it is built. */
  mapStatus = status;

  function syncConstraintStatus(): void {
    const constraints = element.view?.constraints;
    if (!constraints) return;
    status.navigationBounds = constraints.geometry !== undefined
      && constraints.geometry !== null;
    if (Number.isFinite(constraints.effectiveMinZoom)) {
      status.minZoom = constraints.effectiveMinZoom as number;
    }
    if (window.__dashboardReady) {
      window.__dashboardReady.navigationBounds = status.navigationBounds;
      window.__dashboardReady.minZoom = status.minZoom;
    }
  }
  /**
   * Eases the view toward the selected reservoir.
   *
   * Skipped entirely under reduced motion -- not shortened, skipped: the
   * view still moves, it just arrives. `animationsDisabled` already tells
   * the component the same thing, and this says it at the call as well so
   * the behaviour does not depend on which of the two the SDK honours.
   *
   * A failed `goTo` is swallowed. It rejects when it is interrupted by the
   * next one, which is exactly what happens when a reader clicks down the
   * list, and an interrupted animation is not an error worth a console.
   */
  function easeToSelection(reservoir: Reservoir | null): void {
    /* Held rather than dropped. A shared link selects its reservoir as soon
     * as the data resolves, which is routinely before the view is ready --
     * and `goTo` on a view that is not ready rejects, which this swallows,
     * so the link silently opened the details panel and left the map where
     * it started. The ready handler replays whatever is pending. */
    pendingSelection = reservoir;
    if (!reservoir) return;
    const view = element.view;
    if (!view?.ready) return;
    const move = element.goTo?.bind(element) ?? view.goTo?.bind(view);
    if (!move) return;
    const target = selectionTarget(reservoir, view?.zoom ?? element.zoom);
    const animate = !reducedMotionQuery.matches;
    void Promise.resolve(move(target, animate ? { animate: true, duration: 550, easing: "ease-in-out" } : { animate: false }))
      .catch(() => undefined);
  }

  selection.subscribe((name) => {
    const reservoir = findReservoir(drawn, name);
    showHighlight(highlightLayer, reservoir, drawn);
    easeToSelection(reservoir);
    const manager = element.view?.selectionManager;
    if (!manager || !reservoirLayer) return;
    /* Keep multi-reservoir selections intact while inspecting one member of
     * that set from the selection list; otherwise mirror the active single
     * reservoir into `selectionManager` so list, chart, and map agree. */
    if (reservoir && mapSelectedReservoirs.length > 1
      && mapSelectedReservoirs.includes(reservoir)) {
      return;
    }
    const oid = reservoir ? drawn.indexOf(reservoir) + 1 : 0;
    syncingSelectionManager = true;
    try {
      if (oid > 0) manager.replace(reservoirLayer, [oid]);
      else manager.clear();
    } finally {
      syncingSelectionManager = false;
    }
  });

  /* Kept current: the panels open and close, and the window resizes. A
   * padding that is right only at load frames the map around a panel that
   * is no longer there. */
  function syncPadding(): void {
    const view = element.view;
    const padding = panelPadding();
    setMapStageInsets(padding);
    if (!view?.ready) return;
    view.padding = padding;
  }

  const shellResize = new ResizeObserver(() => syncPadding());
  for (const id of ["start-panel", "detail-panel", "table-row"]) {
    const panel = document.getElementById(id);
    if (panel) {
      shellResize.observe(panel);
      const innerPanel = panel.querySelector("calcite-panel");
      if (innerPanel) shellResize.observe(innerPanel);
    }
  }
  document.addEventListener("dashboard-layout-change", () => {
    syncPadding();
    requestAnimationFrame(() => syncPadding());
  });
  window.addEventListener("resize", () => syncPadding());

  function applyFilter(where: string | null): void {
    // Held until the layer exists rather than dropped: the reader can reach
    // the controls before the first draw finishes.
    pendingFilter = where;
    status.filtered = where !== null;
    if (!reservoirLayer) return;
    reservoirLayer.featureEffect = where === null
      ? null
      : { filter: { where }, excludedEffect: EXCLUDED_EFFECT };
  }

  /* One fact, one formula, every reader. Both draw paths can reorder the
   * label and reservoir layers, so both go through here; computing it twice
   * is how the status field and the readiness field learn to disagree.
   *
   * Two facts now, because the guarantee changed rather than moved. The
   * first still asks the question ADR-030 asked -- is there drainage text
   * the map placed itself, below the reservoirs -- and answers no, because
   * the names come from the label engine. The second is the guarantee that
   * replaced it. Neither is derivable from the other: text symbols under
   * the reservoirs and engine placement are both ways of having names, and
   * a map with no names at all reports false to both. */
  function syncDrainageLabelOrder() {
    status.drainageLabelsUnderReservoirs = drainageLabelLayer !== null
      && reservoirLayer !== null
      && map.layers.indexOf(drainageLabelLayer) < map.layers.indexOf(reservoirLayer);
    status.drainageLabelsDeconflicted = drainageLayer !== null
      && drainageLabelLayer === null
      && (drainageLayer as { labelsVisible?: boolean }).labelsVisible === true;
    if (window.__dashboardReady) {
      window.__dashboardReady.drainageLabelsUnderReservoirs =
        status.drainageLabelsUnderReservoirs;
      window.__dashboardReady.drainageLabelsDeconflicted =
        status.drainageLabelsDeconflicted;
    }
  }

  return {
    status,
    drawReservoirs(reservoirs, percentOf) {
      // Replaced, not added to. The scope control redraws, and a second
      // call used to leave the first layer underneath the new one: the map
      // then showed reservoirs that were no longer in scope, drawn by a
      // renderer nothing could reach to filter or grey.
      if (reservoirLayer) map.remove(reservoirLayer);
      reservoirLayerView = null;
      const result = createReservoirLayer(reservoirs, percentOf);
      currentPercentOf = percentOf;
      drawn = reservoirs;
      refreshAreaStorage();
      reservoirLayer = result.layer;
      map.add(result.layer);
      const manager = element.view?.selectionManager;
      if (manager) {
        manager.sources = [result.layer];
        notifyMapSelection([]);
      }
      selectionTools?.setLayer(result.layer);
      /* Added after the points so a selected reservoir is not covered by
       * the reservoir drawn next to it -- and re-added on every draw, not
       * only the first. Adding it once put it above the opening layer and
       * below every layer that replaced it, so the invariant this line
       * states held until the reader changed the scope and then silently
       * stopped holding. Removing a layer that is not on the map is a
       * no-op, and a graphics layer keeps its graphics across the move. */
      map.remove(highlightLayer);
      map.add(highlightLayer);
      status.reservoirsDrawn = result.drawn;
      status.reservoirSymbols = result.symbols;
      status.reservoirLabels = result.labelled;
      status.selectionOnTop =
        map.layers.indexOf(highlightLayer) > map.layers.indexOf(result.layer);
      if (window.__dashboardReady) {
        window.__dashboardReady.selectionOnTop = status.selectionOnTop;
      }
      syncDrainageLabelOrder();
      if (pendingFilter !== null) applyFilter(pendingFilter);
      /* The layer view is what the hover highlight needs, and it only ever
       * arrives in a browser that is actually painting: `whenLayerView` is
       * settled by the same render loop `hitTest` is, which does not run in
       * a hidden pane. Nothing else waits on it. */
      void element.view?.whenLayerView(result.layer).then((view) => {
        reservoirLayerView = view as HighlightView;
      }).catch((error: unknown) => {
        console.warn("The map cannot emphasize a reservoir under the pointer:", error);
      });
    },
    setFilter: applyFilter,
    setPercents(percentOf) {
      currentPercentOf = percentOf;
      if (!reservoirLayer) return;
      updateReservoirPercents(reservoirLayer, drawn, percentOf);
      if (mapSelectedReservoirs.length > 0) {
        const summary = summarizeSelectedReservoirs(mapSelectedReservoirs, drawn, currentPercentOf);
        selectionTools?.updateSummary(summary.sentence);
      }
    },
    drawDrainageAreas({ level, areas }) {
      if (drainageLayer) map.remove(drainageLayer);
      if (drainageLabelLayer) map.remove(drainageLabelLayer);
      drainageLabelLayer = null;
      /*
       * Outlines and names from the hosted service, both placed by the label
       * engine. See `arcgis/watershed-layers.ts` for the transfer figures and
       * the new record for why this stops obeying ADR-030's layer order.
       *
       * The short of it: ADR-030 put the names in a text-symbol layer below
       * the reservoirs so a name could never cover a point, and recorded that
       * "a later denser geography would need a measured decluttering rule".
       * That geography is the reason this exists. Text symbols have no
       * deconfliction, so past a couple of dozen areas the names stop
       * covering reservoirs and start covering each other, which is worse.
       *
       * Counted from `referenceSunk` rather than from zero: the basemap's
       * own reference layers are sunk to the bottom of this stack
       * (ADR-042), and this module owned a mask layer to count from until
       * ADR-067 retired it. `referenceSunk` is the same fact by a more
       * direct route -- it is kept current by `followBasemapReference`'s
       * own callback below, including across a later basemap swap -- and it
       * does not depend on a reservoir or highlight layer that may not be
       * on the map yet: `loadContext` runs even when the reservoirs failed
       * to load.
       */
      drainageLayer = createWatershedLayer({
        level,
        codes: areas.map((area) => area.huc6),
        renderer: drainageRenderer(),
        labelingInfo: drainageLabelingInfo(WATERSHED_NAME_FIELD, level),
        labelsVisible: true
      });
      drainageCodeField = watershedCodeField(level);
      drainageLevel = level;
      refreshAreaStorage();
      map.add(drainageLayer, referenceSunk);
      status.drainageLevel = level;
      status.drainageAreas = areas.length;
      status.drainageLabels = areas.length;
      syncDrainageLabelOrder();
    },
    setOpeningExtent(box) {
      // The same conversion `openingExtent()`'s own assignment above went
      // through, so the corner order and spatial reference cannot drift
      // between the fixed default and a reader's chosen override.
      element.extent = mapExtentFromBox(box);
    },
    currentBounds() {
      return boundsFromExtent(element.view?.extent);
    },
    onExtentChange(listener) {
      extentListeners.add(listener);
      return () => { extentListeners.delete(listener); };
    },
    onMapSelectionChange(listener) {
      mapSelectionListeners.add(listener);
      return () => { mapSelectionListeners.delete(listener); };
    }
  };
}
