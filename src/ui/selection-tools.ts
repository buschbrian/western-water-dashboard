/*
 * Spatial selection tools for the storage map, built on first open.
 *
 * Mirrors `basemap-gallery.ts`: both ArcGIS 5.2 selection components
 * (`arcgis-selection-toolbar` and `arcgis-selection-list`) are loaded on
 * demand the first time a reader opens the expand control, so the opening
 * page pays nothing for tools a reader has not asked for.
 */

import type FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import type { GalleryExpand } from "./basemap-gallery";

/** Structural view of `SelectionManager`, avoiding `exactOptionalPropertyTypes`
 * friction between `FeatureLayer` and the SDK's `SelectableLayer` union. */
export interface SelectionManagerLike {
  sources: unknown;
  getSelection(layer: unknown): (number | string)[] | undefined;
  replace(layer: unknown, oids: number[]): void;
  clear(): void;
  on(event: "selection-change", listener: () => void): unknown;
}

export interface SelectionToolsHost {
  /** The map component element (`arcgis-map`), passed via `referenceElement`. */
  mapElement: HTMLElement & {
    focusRegionVisible?: boolean;
    focus(): void;
  };
  /** Returns the current reservoir layer (rebuilt when scope changes). */
  getLayer(): FeatureLayer | null;
  /** Returns the map view's shared `SelectionManager` once ready. */
  getSelectionManager(): SelectionManagerLike | null;
  /** Opens a single reservoir in the details panel when picked from the list. */
  onInspectReservoir(name: string): void;
  /** Initial summary sentence before any selection arrives. */
  initialSummary(): string;
}

export interface SelectionToolsHandle {
  /** True while a rectangle, lasso, polygon, or point selection tool is active. */
  isDrawing(): boolean;
  /** Updates the toolbar and list after `drawReservoirs` replaces the layer. */
  setLayer(layer: FeatureLayer | null): void;
  /** Updates the combined storage sentence for the active selection set. */
  updateSummary(sentence: string): void;
  /** Reflects the map's 5.2 Focus Region state on the button inside the tool. */
  syncFocusRegion(visible: boolean): void;
}

type SelectionToolbarElement = HTMLElement & {
  referenceElement?: HTMLElement | string;
  sources?: unknown[] | null;
  selectionManager?: SelectionManagerLike | null;
  defaultOperationType?: string;
  availableOperationTypes?: string[];
  visualScale?: string;
  activeOperation?: unknown;
  syncSources?(): Promise<void>;
};

type SelectionListElement = HTMLElement & {
  referenceElement?: HTMLElement | string;
  layer?: FeatureLayer | null;
  selectionManager?: SelectionManagerLike | null;
  displayMode?: "feature" | "group" | "layer";
  hideChip?: boolean;
  hideLayerFilter?: boolean;
  visualScale?: string;
  afterListItemSelect?: (params: {
    item?: {
      type?: string;
      title?: string;
      graphic?: { attributes?: Record<string, unknown> };
    };
  }) => void;
};

/**
 * Attaches the 5.2 selection toolbar, selection list, and keyboard focus-box
 * control inside `expand` the first time it opens.
 */
export function selectionOnFirstExpand(
  expand: GalleryExpand,
  host: SelectionToolsHost
): SelectionToolsHandle {
  let toolbar: SelectionToolbarElement | null = null;
  let list: SelectionListElement | null = null;
  let summaryEl: HTMLElement | null = null;
  let focusBtn: HTMLElement | null = null;
  let focusHint: HTMLElement | null = null;
  let latestSummary: string | null = null;
  let building = false;

  const applyLayer = (layer: FeatureLayer | null): void => {
    const manager = host.getSelectionManager();
    if (toolbar) {
      if (manager) toolbar.selectionManager = manager;
      toolbar.sources = layer ? [layer] : [];
      void toolbar.syncSources?.();
    }
    if (list) {
      if (manager) list.selectionManager = manager;
      list.layer = layer;
    }
  };

  const applyFocusState = (visible: boolean): void => {
    if (focusBtn) {
      focusBtn.setAttribute("aria-pressed", String(visible));
      focusBtn.setAttribute("appearance", visible ? "solid" : "outline");
      focusBtn.setAttribute("kind", visible ? "brand" : "neutral");
    }
    if (focusHint) focusHint.hidden = !visible;
  };

  const build = (): void => {
    if (building || toolbar) return;
    building = true;
    Promise.all([
      import("@arcgis/map-components/components/arcgis-selection-toolbar"),
      import("@arcgis/map-components/components/arcgis-selection-list")
    ]).then(() => {
      expand.removeEventListener("arcgisPropertyChange", onChange);

      const panel = document.createElement("div");
      panel.className = "selection-tools-panel";

      const header = document.createElement("div");
      header.className = "selection-tools-head";
      const heading = document.createElement("strong");
      heading.textContent = "Select reservoirs";
      header.append(heading);

      const nextToolbar = document.createElement("arcgis-selection-toolbar") as unknown as SelectionToolbarElement;
      nextToolbar.referenceElement = host.mapElement;
      nextToolbar.defaultOperationType = "replace";
      nextToolbar.availableOperationTypes = ["replace", "add", "remove"];
      nextToolbar.visualScale = "s";

      const nextSummary = document.createElement("p");
      nextSummary.className = "selection-tools-summary";
      nextSummary.setAttribute("role", "status");
      nextSummary.setAttribute("aria-live", "polite");
      nextSummary.textContent = latestSummary ?? host.initialSummary();

      const focusRow = document.createElement("div");
      focusRow.className = "selection-focus-row";
      const nextFocusBtn = document.createElement("calcite-button");
      nextFocusBtn.id = "focus-region-button";
      nextFocusBtn.setAttribute("scale", "s");
      nextFocusBtn.setAttribute("icon-start", "cursor-selection");
      nextFocusBtn.setAttribute("width", "full");
      nextFocusBtn.textContent = "Keyboard selection box";
      nextFocusBtn.addEventListener("click", () => {
        const next = !Boolean(host.mapElement.focusRegionVisible);
        host.mapElement.focusRegionVisible = next;
        applyFocusState(next);
        if (next) {
          /* Collapse the popover and move focus to the map surface so arrow
           * keys, Shift+Alt+Up/Down, and Enter drive the Focus Region at once. */
          (expand as { expanded?: boolean }).expanded = false;
          requestAnimationFrame(() => {
            const surface = host.mapElement.shadowRoot
              ?.querySelector<HTMLElement>(".esri-view-surface");
            (surface ?? host.mapElement).focus();
          });
        }
      });

      const nextFocusHint = document.createElement("p");
      nextFocusHint.className = "selection-focus-hint";
      nextFocusHint.textContent =
        "Use arrow keys to pan, Shift+Alt+Up or Down to resize, Enter to select, and Shift+Alt+O to hide.";
      focusRow.append(nextFocusBtn, nextFocusHint);

      const listWrap = document.createElement("div");
      listWrap.className = "selection-list-wrap";
      const nextList = document.createElement("arcgis-selection-list") as unknown as SelectionListElement;
      nextList.referenceElement = host.mapElement;
      nextList.displayMode = "feature";
      nextList.hideChip = true;
      nextList.hideLayerFilter = true;
      nextList.visualScale = "s";
      nextList.afterListItemSelect = ({ item }) => {
        if (!item || item.type !== "feature") return;
        const attrName = item.graphic?.attributes?.name;
        const chosen = typeof attrName === "string" && attrName.length > 0
          ? attrName
          : (typeof item.title === "string" && item.title.length > 0 ? item.title : null);
        if (chosen) host.onInspectReservoir(chosen);
      };
      listWrap.append(nextList);

      panel.append(header, nextToolbar, nextSummary, focusRow, listWrap);
      expand.append(panel);

      toolbar = nextToolbar;
      list = nextList;
      summaryEl = nextSummary;
      focusBtn = nextFocusBtn;
      focusHint = nextFocusHint;

      applyLayer(host.getLayer());
      applyFocusState(Boolean(host.mapElement.focusRegionVisible));
    }, (error: unknown) => {
      building = false;
      console.warn("The map selection tools could not be built:", error);
    });
  };

  const onChange = (): void => {
    if (expand.expanded) build();
  };
  expand.addEventListener("arcgisPropertyChange", onChange);
  if (expand.expanded) build();

  return {
    isDrawing: () => Boolean(toolbar?.activeOperation),
    setLayer: applyLayer,
    updateSummary(sentence: string) {
      latestSummary = sentence;
      if (summaryEl) summaryEl.textContent = sentence;
    },
    syncFocusRegion: applyFocusState
  };
}
