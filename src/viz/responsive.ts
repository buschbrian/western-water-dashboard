/*
 * Hand-built SVG charts use real CSS-pixel dimensions.
 *
 * A fixed viewBox plus `inline-size: 100%` scales every part of a chart when
 * its card grows: type, padding and row height grow with the marks. These
 * helpers instead give the renderer the host's measured width, so one SVG
 * unit remains one CSS pixel and only the data lane takes the extra room.
 */

export const CHART_RESIZE_DEADLINE_MS = 100;

interface WatchedChart {
  observer: ResizeObserver;
  render: (width: number) => void;
  width: number;
  unmeasured: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  raf: number | null;
  fallbackWidth: number;
  minimumWidth: number;
}

const watched = new WeakMap<HTMLElement, WatchedChart>();

function rawWidth(host: HTMLElement): number {
  return Math.round(host.getBoundingClientRect().width);
}

/** Stop observing a chart that no longer has anything to draw. */
export function stopResponsiveChart(host: HTMLElement): void {
  const current = watched.get(host);
  if (!current) return;
  current.observer.disconnect();
  if (current.timer !== null) clearTimeout(current.timer);
  if (current.raf !== null) cancelAnimationFrame(current.raf);
  watched.delete(host);
  host.setAttribute("aria-busy", "false");
}

/**
 * Draw now and keep the same chart fitted to its host.
 *
 * ResizeObserver may fire continuously while a window or split is dragged.
 * The first changed width starts one finite timer; later notifications update
 * the width that timer will draw but never move its deadline. When the first
 * draw happened while the host had zero width (for example, inside a mobile
 * sheet that is still opening), the first real measurement redraws right away
 * instead of waiting for the drag debounce.
 */
export function renderResponsiveChart<T>(
  host: HTMLElement,
  render: (width: number) => T,
  options: { fallbackWidth: number; minimumWidth: number }
): T {
  const initialRaw = rawWidth(host);
  const width = Math.max(options.minimumWidth, initialRaw > 0 ? initialRaw : options.fallbackWidth);
  let current = watched.get(host);

  const flushImmediate = (state: WatchedChart, next: number): void => {
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    state.width = next;
    state.unmeasured = false;
    try {
      state.render(state.width);
    } catch (error) {
      console.error("A chart could not be resized:", error);
    } finally {
      host.setAttribute("aria-busy", "false");
    }
  };

  if (!current) {
    const state = {} as WatchedChart;
    const observer = new ResizeObserver(() => {
      const measured = rawWidth(host);
      if (measured <= 0) return;
      const next = Math.max(state.minimumWidth, measured);
      if (state.unmeasured) {
        if (next !== state.width) flushImmediate(state, next);
        else state.unmeasured = false;
        return;
      }
      if (next === state.width) return;
      state.width = next;
      if (state.timer !== null) return;
      host.setAttribute("aria-busy", "true");
      state.timer = setTimeout(() => {
        state.timer = null;
        try {
          state.render(state.width);
        } catch (error) {
          console.error("A chart could not be resized:", error);
        } finally {
          host.setAttribute("aria-busy", "false");
        }
      }, CHART_RESIZE_DEADLINE_MS);
    });
    current = {
      observer,
      render: () => undefined,
      width,
      unmeasured: initialRaw <= 0,
      timer: null,
      raf: null,
      fallbackWidth: options.fallbackWidth,
      minimumWidth: options.minimumWidth
    };
    Object.assign(state, current);
    current = state;
    watched.set(host, current);
    observer.observe(host);
  }

  current.render = render;
  current.width = width;
  current.unmeasured = initialRaw <= 0;
  current.fallbackWidth = options.fallbackWidth;
  current.minimumWidth = options.minimumWidth;
  const result = render(width);
  if (current.unmeasured && typeof requestAnimationFrame === "function") {
    if (current.raf !== null) cancelAnimationFrame(current.raf);
    const state = current;
    state.raf = requestAnimationFrame(() => {
      state.raf = null;
      const measured = rawWidth(host);
      if (measured > 0) {
        const next = Math.max(state.minimumWidth, measured);
        if (next !== state.width) flushImmediate(state, next);
        else state.unmeasured = false;
      }
    });
  }
  return result;
}
