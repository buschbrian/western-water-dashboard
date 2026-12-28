/*
 * Browser smoke test for the production ArcGIS 5.2 application at the root.
 *
 * Separate from tests/smoke.mjs on purpose. That file protects compatibility
 * redirects; this one protects the complete primary application.
 *
 * What only a real browser can answer here:
 *
 *   - Every reservoir in the connected scope actually drew. A shell that
 *     loads, paints a basemap and renders no points looks correct in a
 *     screenshot; the readiness signal counts them.
 *   - The page never asks for ArcGIS credentials. The SDK's sign-in prompt
 *     is a custom element that mounts itself into a shadow root, so an
 *     `innerText` check over the light DOM cannot see it. This walks open
 *     shadow roots, and it runs with the first basemap answering 401 --
 *     the exact condition that produces a prompt when the anonymous-auth
 *     policy is missing.
 *   - Nothing scrolls sideways and the interactive map controls stay in a
 *     clear touch lane at 1280, 390 and 360 pixels.
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createContext, runInContext } from "node:vm";

/*
 * Playwright is deliberately not in `package.json` (see issue #18).
 * scripts/install-playwright.sh installs it separately and links it into
 * node_modules, so application installs can still prune the browser tool.
 *
 * So the failure is caught here and answered with the command that fixes it.
 */
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error([
    "",
    "Playwright is not installed. It is deliberately not a dependency, so an",
    "ordinary `npm install` removes it. Put it back with:",
    "",
    "  bash scripts/install-playwright.sh",
    ""
  ].join("\n"));
  process.exit(1);
}


const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(REPO_ROOT, "dist");
/* Overridable, because this suite binds a real socket and more than one of
 * these can be in flight on a developer's machine at once -- a second run,
 * or several agents working in parallel git worktrees. A fixed port made
 * those runs kill each other's servers mid-suite, which surfaces as asset
 * 404s and `waitForFunction` timeouts on whichever run lost the race: a
 * failure that reads exactly like a real regression and costs an afternoon
 * to prove is not one. `SMOKE_PORT=0` asks the operating system for any
 * free port, which is the right answer when nothing needs to predict it. */
const PORT = Number(process.env.SMOKE_PORT ?? 8138);
const TYPES = {
  ".html": "text/html", ".js": "text/javascript",
  ".json": "application/json", ".css": "text/css"
};

const server = createServer(async (req, res) => {
  let rel = decodeURIComponent(req.url.split("?")[0]);
  /* axe, served from this origin rather than injected as inline script.
   * The pages carry a content policy without `unsafe-inline`, and
   * `addScriptTag({ content })` is inline script -- correctly refused. A
   * same-origin file satisfies `script-src 'self'`, which is also a small
   * proof that the policy is doing its job. */
  if (rel === "/__axe.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(AXE_SOURCE);
    return;
  }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end("forbidden"); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "text/plain" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

/* Cards that share a row must match; a card alone on the last row is a
 * footer that spans the strip, and its height follows its own text. */
function unevenRows(cards) {
  const rows = new Map();
  for (const card of cards) {
    const top = Math.round(card.top);
    rows.set(top, [...(rows.get(top) ?? []), card.height]);
  }
  return [...rows.values()]
    .filter((heights) => Math.max(...heights) - Math.min(...heights) > 1);
}

const payload = JSON.parse(await readFile(path.join(REPO_ROOT, "reservoirs.json"), "utf8"));
/* The reviewed elevation roster (ADR-135): which reservoir pages must show a
 * surface level. Read from the roster, never inferred from the payload. */
const elevationRoster = JSON.parse(await readFile(
  path.join(REPO_ROOT, "admitted_reservoir_elevations.json"), "utf8")).reservoirs;
const snowPayload = JSON.parse(
  await readFile(path.join(REPO_ROOT, "snowpack.json"), "utf8"));
const upstreamIndex = JSON.parse(
  await readFile(path.join(REPO_ROOT, "upstream_index.json"), "utf8"));
const snowSiteInventory = JSON.parse(
  await readFile(path.join(REPO_ROOT, "snow_sites.json"), "utf8"));
/* The scope the shell draws, computed the way src/main.ts computes it: every
 * published reservoir, both dominant ones included, because both switches
 * now open on (ADR-011, ADR-062 -- still controls, started the other way).
 * Derived from the payload rather than written down, so the morning refresh
 * cannot turn this red on its own.
 *
 * It was the waterbodies touching Utah until the roster went west. The old
 * geography control is retired; state choices now live only in Where. */
const isDominantReservoir = (reservoir) =>
  [509, 6124].includes(reservoir.rise_item_id) ||
  ["lake powell", "lake mead"].includes(reservoir.name.trim().toLowerCase());
const inScope = payload.reservoirs.slice();
const expectedReservoirs = inScope.length;
/* The reservoirs the ranking chart can rank: those with a readable headline
 * percentage, computed the way src/viz/symbols.ts computes it. Derived from
 * the payload rather than written down, like the scope above. */
const expectedRanked = inScope.filter((reservoir) =>
  Number.isFinite(reservoir.pct_of_capacity ?? reservoir.pct_of_record_max)).length;
const legacyContext = createContext({ window: {} });
runInContext(await readFile(path.join(REPO_ROOT, "shared/reservoir-viz.js"), "utf8"),
  legacyContext);
const storageClasses = legacyContext.window.ReservoirViz.CLASSES;
const classOf = (reservoir) => {
  const percent = reservoir.pct_of_capacity ?? reservoir.pct_of_record_max;
  if (!Number.isFinite(percent)) return null;
  let index = 0;
  storageClasses.forEach((entry, candidate) => {
    if (percent >= entry.min) index = candidate;
  });
  return index;
};
/* One area-and-class intersection that is non-empty but not the full scope.
 * The class breaks come from the legacy source of truth, not a copied list
 * in this test. */
const sharedFilter = [...new Set(inScope.map((reservoir) => reservoir.huc6))]
  .filter((code) => typeof code === "string")
  .flatMap((drainage) => storageClasses.map((_, storageClass) => ({
    drainage,
    storageClass,
    count: inScope.filter((reservoir) =>
      reservoir.huc6 === drainage && classOf(reservoir) === storageClass).length
  })))
  .find((candidate) => candidate.count > 0 && candidate.count < inScope.length);

const sharedSubregion = [...new Set(inScope
  .map((reservoir) => reservoir.huc6)
  .filter((code) => typeof code === "string")
  .map((code) => code.slice(0, 4)))].sort()
  .map((code) => {
    const rows = inScope.filter((reservoir) => reservoir.huc6?.startsWith(code));
    return {
      code,
      count: rows.length,
      basins: new Set(rows.map((reservoir) => reservoir.huc6)).size,
      /* The label the control has to show. Named rather than left as a bare
       * code, and named at its own level: nineteen of the drawn basins carry
       * their subregion's name exactly, so "Bear" alone would be two rows in
       * one list meaning different things. */
      label: `${payload.watersheds?.subregions
        ?.find((entry) => entry.huc4 === code)?.name ?? code} subregion`
    };
  })
  .find((candidate) => candidate.basins > 1 && candidate.count < inScope.length);

/* The drawn scope's areas, found through the reference export rather than by
 * file name: which file holds the drawn geography moved once already
 * (ADR-063), and a count read from the roster scope's file would have gone on
 * passing while the maps drew five times as many. */
const referenceWatersheds = JSON.parse(
  await readFile(path.join(REPO_ROOT, "reference.json"), "utf8"))
  .geography.watersheds;
const drawnScope = referenceWatersheds.scopes[referenceWatersheds.default_scope];
if (!drawnScope) {
  throw new Error(
    `reference.json names ${referenceWatersheds.default_scope} and does not publish it`);
}

/* And the same at two digits. The region roster is published in the
 * reference export (`west-huc2` carries names), and the Drainage menu reads
 * its labels from there -- so the expected label comes from the export too,
 * not from a table here. A code with no published name falls back to the
 * code itself, which is what `parseDrainageUnits` does. */
const regionNames = new Map((referenceWatersheds.scopes["west-huc2"]?.units ?? [])
  .map((unit) => [unit.huc2 ?? unit.huc6?.slice(0, 2), unit.name]));
const sharedRegion = [...new Set(inScope
  .map((reservoir) => reservoir.huc6)
  .filter((code) => typeof code === "string")
  .map((code) => code.slice(0, 2)))].sort()
  .map((code) => ({
    code,
    count: inScope.filter((reservoir) => reservoir.huc6?.startsWith(code)).length,
    label: regionNames.get(code) ?? code
  }))
  .find((candidate) => candidate.count > 0 && candidate.count < inScope.length);
const expectedAreas = JSON.parse(
  await readFile(path.join(REPO_ROOT, drawnScope.source_file), "utf8")).features.length;
/* The drainage areas the drought view can put a storage figure beside: the
 * ones holding a published reservoir, which is 14 of the 75 drawn. Derived
 * from the two committed payloads the way src/drought-model.ts derives it --
 * `storageByArea` groups every published reservoir by its code and does not
 * filter by scope -- so the morning refresh cannot turn this red, and a
 * roster that expands west moves it on its own. */
const droughtAreas = new Set(JSON.parse(
  await readFile(path.join(REPO_ROOT, "data/drought/usdm-huc6.json"), "utf8"))
  .units.map((unit) => unit.huc6));
const expectedStorageJoined = new Set(payload.reservoirs
  .map((reservoir) => reservoir.huc6)
  .filter((huc6) => typeof huc6 === "string" && droughtAreas.has(huc6))).size;

/* The geographic filters, derived the way src/overview-model.ts derives
 * them: a state means the water (ADR-060, waterbody_states falling back to
 * the point's state), a subregion is the first four digits of the drainage
 * code, and a county is its FIPS code. The state, subregion and county to
 * exercise are chosen from the payload -- each one narrowing the default
 * scope without emptying it -- so the morning refresh cannot turn this red
 * on its own. */
const statesOf = (reservoir) => (reservoir.waterbody_states?.length
  ? reservoir.waterbody_states
  : (reservoir.state ? [reservoir.state] : []));
const filterState = [...new Set(inScope.flatMap(statesOf))].sort()
  .map((code) => ({
    code,
    count: inScope.filter((reservoir) => statesOf(reservoir).includes(code)).length
  }))
  .find((candidate) => candidate.count > 0 && candidate.count < inScope.length);
/* A state that narrows the storage map's default scope without emptying it,
 * and a reservoir outside it. Derived from the payload rather than named, so
 * the morning refresh cannot turn this red on its own -- and `statesOf` is
 * the water's states (ADR-060), which is the question the control asks. */
const storageState = [...new Set(inScope.flatMap(statesOf))].sort()
  .map((code) => ({
    code,
    count: inScope.filter((reservoir) => statesOf(reservoir).includes(code)).length,
    hasDominantReservoir: payload.reservoirs.some((reservoir) =>
      isDominantReservoir(reservoir) && statesOf(reservoir).includes(code))
  }))
  .find((candidate) => candidate.count > 0 && candidate.count < inScope.length
    && !candidate.hasDominantReservoir);
const outsideStorageState = storageState
  ? inScope.find((reservoir) => !statesOf(reservoir).includes(storageState.code))
  : null;
/* A reviewed county that is offered after the chosen Storage state and
 * narrows that state's roster without emptying it. The option builder groups
 * counties by the reservoir point's state, while the state scope follows the
 * waterbody, so both conditions are kept here. */
const storageCounty = storageState
  ? [...new Set(inScope
    .filter((reservoir) => statesOf(reservoir).includes(storageState.code)
      && reservoir.state === storageState.code
      && typeof reservoir.county_fips === "string")
    .map((reservoir) => reservoir.county_fips))].sort()
    .map((code) => {
      const rows = inScope.filter((reservoir) =>
        statesOf(reservoir).includes(storageState.code)
          && reservoir.county_fips === code);
      return {
        code,
        name: rows.find((reservoir) => reservoir.county_name)?.county_name ?? code,
        count: rows.length,
        areas: [...new Set(rows.map((reservoir) => reservoir.huc6)
          .filter((area) => typeof area === "string"))].sort()
      };
    })
    .find((candidate) => candidate.count > 0 && candidate.count < storageState.count
      && candidate.areas.length > 0)
  : null;

/* A subregion the default scope holds more than one basin of, for the link a
 * reader shares after choosing a region rather than a single drainage area.
 *
 * Derived from the payload the way everything here is: `huc6.slice(0, 4)`,
 * because codes are fixed-width and nest and a subregion code is published
 * nowhere -- only its name is, in `watersheds.subregions`. More than one
 * basin inside it is the point of the fixture: it makes the expected count an
 * answer no six-digit choice could have produced, so a page that quietly
 * substituted a basin for the region cannot pass.
 *
 * `applyScope` used to hold the reader's choice against the six-digit basin
 * list by equality, so a four-digit code was reset to "all drainage areas"
 * before it reached `matchesFilter` -- which prefix-matches, and always did.
 * The page answered a subregion link with the whole roster and said so in the
 * summary, which is a shared link silently ignored. */
const stateRows = filterState
  ? inScope.filter((reservoir) => statesOf(reservoir).includes(filterState.code))
  : [];
/* From the whole roster narrowed by the state, not from `inScope`.
 *
 * The charts page builds its subregion and drainage-area lists from the
 * widest scope on purpose: those controls answer "where can a reader go",
 * which is a question about the roster, while the two dominant-reservoir
 * switches answer "what is in the total". A list
 * built from the narrowed set changes shape under the very switch it is
 * meant to be steady beneath -- at the default load that lost four drainage
 * areas including Lake Powell's own. The state and county lists have always
 * been built from the whole roster, so this makes the four agree.
 *
 * It only became visible when the roster went west: while every reservoir
 * touched Utah the two sets were the same, and `inScope` was an accidental
 * synonym for the roster rather than a narrowing. */
const stateRowsWidest = filterState
  ? payload.reservoirs.filter((reservoir) =>
    statesOf(reservoir).includes(filterState.code))
  : [];
const expectedStateSubregions = [...new Set(stateRowsWidest
  .filter((reservoir) => typeof reservoir.huc6 === "string")
  .map((reservoir) => reservoir.huc6.slice(0, 4)))].sort();
const subregionCandidates = expectedStateSubregions.map((code) => ({
  code,
  count: stateRows.filter((reservoir) => reservoir.huc6?.startsWith(code)).length
}));
/* Prefer a subregion that narrows the state's rows further, so the wait
 * below has a row-count change to observe; any non-empty one still proves
 * the control and the address. */
const filterSubregion =
  subregionCandidates.find((c) => c.count > 0 && c.count < stateRows.length)
  ?? subregionCandidates.find((c) => c.count > 0);
const filterCounty = [...new Set(inScope.map((reservoir) => reservoir.county_fips)
  .filter((code) => typeof code === "string"))].sort()
  .map((code) => ({
    code,
    count: inScope.filter((reservoir) => reservoir.county_fips === code).length
  }))
  .find((candidate) => candidate.count > 0 && candidate.count < inScope.length);
/* Everything the connected scope holds once Lake Mead is switched back out,
 * which is the direction the exercise now drives: both controls open on, so
 * the change a reader can make -- and the one the status line and the
 * address have to state -- is the exclusion. Lake Powell's toggle stays on,
 * so this drives exactly one of the two independent controls. */
const lakeMeadRow = payload.reservoirs.find((reservoir) =>
  reservoir.rise_item_id === 6124 ||
  reservoir.name.trim().toLowerCase() === "lake mead");
const expectedConnectedWithoutMead = payload.reservoirs.filter((reservoir) =>
  reservoir.rise_item_id !== 6124 &&
  reservoir.name.trim().toLowerCase() !== "lake mead").length;

/* Assigned once the server is listening, not here: with `SMOKE_PORT=0` the
 * operating system picks the port and only the bound socket knows it. */
let URL = "";

/*
 * axe-core, injected into each page rather than run as a Playwright plugin.
 *
 * One dependency instead of a plugin chain, and the same file the browser
 * would load: `axe.run` walks the composed tree, so it pierces the open
 * shadow roots that Calcite and the ArcGIS components put their real
 * controls inside -- which is the whole reason a DOM-only check was never
 * going to be enough here. The slider handle this found is a `div` three
 * levels inside a shadow root.
 */
const AXE_SOURCE = await readFile(
  path.join(REPO_ROOT, "node_modules", "axe-core", "axe.min.js"), "utf8");

/* WCAG 2.0 and 2.1, levels A and AA. Not the "best-practice" rules: those
 * are opinions worth reading and not worth failing a build over. */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/*
 * The one accepted exception, kept as narrow as a selector can make it.
 *
 * `arcgis-chart` renders an inner `div` carrying an `aria-label` and no role,
 * which `aria-prohibited-attr` correctly reports: the label is inert, because
 * a bare `div` has no role for a name to attach to. It is Esri's markup, in
 * their component, and the honest options were to leave their label inert or
 * to reach into a vendor subtree and add a role to it -- and the second is
 * how you end up owning someone else's component.
 *
 * Nothing is lost by leaving it. Every chart sits in a `section` named by
 * `aria-labelledby` against a real heading, with a sentence under it, so the
 * chart is announced by our markup rather than theirs. Re-check this on the
 * next SDK upgrade; if Esri adds the role, this exception starts matching
 * nothing and should be deleted.
 */
const AXE_EXCEPTIONS = [
  { rule: "aria-prohibited-attr", target: "-arcgis-chart" }
];

function axeViolations(violations) {
  return violations
    .map((violation) => ({
      ...violation,
      nodes: violation.nodes.filter((node) => !AXE_EXCEPTIONS.some((allowed) =>
        allowed.rule === violation.id
        && node.target.join(" ").includes(allowed.target)))
    }))
    .filter((violation) => violation.nodes.length > 0);
}

/**
 * Runs axe over a settled page and reports every violation as its own check,
 * so a failure names the rule and the element rather than a count.
 */
/*
 * Label fonts, watched on the wire rather than in the DOM.
 *
 * A 2D label font is a glyph atlas fetched from Esri's font host under a slug
 * the SDK builds from the family *and* the weight. Ask for one that does not
 * exist and nothing breaks: the request 404s, the labels quietly fall back to
 * the default sans, and the page looks fine. That is exactly what happened
 * when the typeface was first set from the SDK's documented display names --
 * "Atkinson Hyperlegible Next Regular" at normal weight asked for
 * `atkinson-hyperlegible-next-regular-regular`.
 *
 * Nothing in the DOM shows it, and the console message for a 404 carries no
 * URL, so the existing console filter could not tell it from a missing tile.
 * The only place the mistake is visible is the request itself.
 */
/*
 * The lazily-loaded chunks, watched on the wire.
 *
 * The storage map's ranking chart is behind a dynamic import that only runs
 * when the reader opens that row, and the charts package it pulls in is the
 * largest thing this repository can ask a browser for -- roughly 440 KiB
 * gzipped on its own. An ordinary import added anywhere in the entry graph
 * would move all of it onto the first load of the primary page and nothing
 * would look wrong: the page would still work, just slower, for everyone who
 * never opens the row.
 *
 * The build budget cannot see this. It measures the entry's static graph in
 * bytes, and 440 KiB moving from "lazy" to "eager" inside a 2.13 MiB budget
 * does not breach it. Only the request tells you.
 */
const LAZY_CHUNK_MARKERS = ["overview-charts", "charts-components"];

function watchLazyChunks(tab) {
  const loaded = [];
  tab.on("request", (request) => {
    const url = request.url();
    if (LAZY_CHUNK_MARKERS.some((marker) => url.includes(marker))) loaded.push(url);
  });
  return loaded;
}

function checkLazyChunks(check, label, loaded) {
  check(loaded.length === 0,
    `${label}: a lazily-loaded chart chunk was fetched on the first load, ` +
    `so every reader now waits for it: ${[...new Set(loaded)].join(", ")}`);
}

function watchLabelFonts(tab) {
  const missing = [];
  tab.on("response", (response) => {
    const url = response.url();
    if (!url.includes("/fonts/")) return;
    if (response.status() >= 400) missing.push(`${response.status()} ${url}`);
  });
  return missing;
}

function checkLabelFonts(check, label, missing) {
  check(missing.length === 0,
    `${label}: a label font did not resolve, so labels fell back silently: ` +
    [...new Set(missing)].join(", "));
}

/*
 * No text drawn over other text.
 *
 * axe and the width checks both passed a drought page whose area rows laid
 * each reading over its links at every phone width: a shared card style gave
 * a four-block row three grid rows. Neither check looks at where words land.
 * This one measures every visible text run, as a reader sees it -- inside an
 * open element, clipped by any scrolling or clipping box -- and fails when
 * two runs from different elements share more than a sliver. Text in two
 * different positioned layers is not compared: a menu, a sticky bar or an
 * open panel covers what is under it on purpose. The map SDK's own controls
 * are left out: they are not this site's layout.
 */
async function checkTextOverlap(tab, check, label) {
  const found = await tab.evaluate(() => {
    /* Up the tree the browser lays out: slotted content sits inside its
     * slot, and a component's scrolling box is in its shadow root. */
    const up = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host;
    const shown = (element) => {
      for (let node = element; node && node !== document.documentElement;
        node = up(node)) {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const parent = node.parentElement;
        if (parent?.tagName === "DETAILS" && !parent.open && node.tagName !== "SUMMARY") return false;
      }
      return true;
    };
    const clip = (rect, element) => {
      let box = rect;
      for (let node = element; node && node !== document.documentElement;
        node = up(node)) {
        const style = getComputedStyle(node);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const edge = node.getBoundingClientRect();
        const left = Math.max(box.left, edge.left), top = Math.max(box.top, edge.top);
        box = new DOMRect(left, top, Math.max(0, Math.min(box.right, edge.right) - left),
          Math.max(0, Math.min(box.bottom, edge.bottom) - top));
      }
      return box;
    };
    const layer = (element) => {
      for (let node = element; node && node !== document.documentElement;
        node = up(node)) {
        if (["fixed", "absolute", "sticky"].includes(getComputedStyle(node).position)) return node;
      }
      return null;
    };
    const name = (element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`
      + (typeof element.className === "string" && element.className
        ? `.${element.className.trim().split(/\s+/)[0]}` : "");
    const runs = [];
    const walk = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const element = node.parentElement;
        if (!element || !node.textContent.trim() || ["SCRIPT", "STYLE"].includes(element.tagName)) continue;
        if (!shown(element)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        /* A text box is the font's whole content area, which some fallback
         * fonts make half again taller than the type. The letters sit in
         * about one em at the middle of it. */
        const em = parseFloat(getComputedStyle(element).fontSize) || 16;
        for (const rect of range.getClientRects()) {
          const height = Math.min(rect.height, em);
          const middle = rect.top + rect.height / 2;
          const box = clip(new DOMRect(rect.left, middle - height / 2, rect.width, height), element);
          if (box.width >= 2 && box.height >= 2) {
            runs.push({ element, layer: layer(element), text: node.textContent.trim().slice(0, 40), box });
          }
        }
      }
      for (const host of root.querySelectorAll("*")) {
        if (host.shadowRoot && !host.tagName.startsWith("ARCGIS-")) walk(host.shadowRoot);
      }
    };
    walk(document.body);
    runs.sort((a, b) => a.box.top - b.box.top);
    const overlaps = [];
    for (let i = 0; i < runs.length; i++) {
      for (let j = i + 1; j < runs.length && runs[j].box.top < runs[i].box.bottom; j++) {
        const a = runs[i], b = runs[j];
        if (a.element === b.element || a.layer !== b.layer) continue;
        if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
        const wide = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const tall = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (wide > 3 && tall > 2) {
          overlaps.push(`${name(a.element)} "${a.text}" over ${name(b.element)} "${b.text}"`);
        }
      }
    }
    return [...new Set(overlaps)];
  });
  check(found.length === 0,
    `${label}: ${found.length} text run(s) drawn over other text, e.g. ${found.slice(0, 3).join("; ")}`);
}

/* The storage charts draw when they come within a screen of view, so a
 * check of every chart first brings each one near and waits until none is
 * left deferred or drawing. Also holds the readiness sum: every host is in
 * exactly one state. */
async function drawEveryChart(tab, check, label, hostIds) {
  /* More than one pass: a redraw asked for while the reader is further
   * down leaves a chart above waiting until it is near again. */
  for (let pass = 0; pass < 3; pass += 1) {
    for (const id of hostIds) {
      await tab.locator(id).scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => window.__overviewReady?.chartsPending === 0, null, { timeout: 120000 });
    }
    if (await tab.evaluate(() => window.__overviewReady?.chartsDeferred === 0)) break;
  }
  await tab.waitForFunction(() => window.__overviewReady?.chartsDeferred === 0
    && window.__overviewReady?.chartsPending === 0, null, { timeout: 120000 });
  await tab.evaluate(() => window.scrollTo(0, 0));
  const ready = await tab.evaluate(() => window.__overviewReady);
  check(ready.chartsDrawn + ready.chartsEmpty + ready.chartsFailed + ready.chartsDeferred
    + ready.chartsPending === ready.charts,
  `${label}: chart states do not add up to ${ready.charts} (${JSON.stringify(ready)})`);
}

/* The page's name in the bar is whole. It ends in an ellipsis when the bar
 * runs out of room, which is how "Western Reservoir Storage" read
 * "Western Reserv…" on a phone beside six actions. */
async function checkHeaderTitle(tab, check, label) {
  const title = await tab.evaluate(() => {
    const element = document.getElementById("brand-title");
    return element ? { cut: element.scrollWidth > element.clientWidth + 1, text: element.innerText } : null;
  });
  if (title) check(!title.cut, `${label}: the page name in the bar is cut short ("${title.text}")`);
}

/* No shown text is cut off by its own box. A box that clips (overflow hidden
 * or clip, or an ellipsis) and holds text wider than itself has lost words
 * a reader needed: "Bear River At Camp Far West Dam" ended in an ellipsis in
 * the reservoir list at 360 pixels. Scrolling boxes are not clipped, and the
 * map and chart components draw their own text, so both are left out. The
 * bar's alternate full title is a hidden phone/wide pair, not a cut. */
async function checkTextFits(tab, check, label) {
  const cut = await tab.evaluate(() => {
    const skip = ".visually-hidden, .brand-subject-full, arcgis-map, arcgis-scene, arcgis-chart, calcite-navigation";
    const out = [];
    for (const element of document.querySelectorAll("body *")) {
      if (element.closest(skip) || !element.clientWidth || !(element.innerText ?? "").trim()) continue;
      const style = getComputedStyle(element);
      if (!/hidden|clip/.test(style.overflowX) && style.textOverflow !== "ellipsis") continue;
      if (element.scrollWidth > element.clientWidth + 1 && element.getClientRects().length) {
        out.push(`${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ")[0]}` : ""} "${element.innerText.trim().slice(0, 40)}"`);
      }
    }
    return out;
  });
  check(cut.length === 0, `${label}: ${cut.length} text box(es) cut text short, e.g. ${cut.slice(0, 3).join("; ")}`);
}

async function checkAccessibility(tab, check, label, { axe = true } = {}) {
  await checkTextOverlap(tab, check, label);
  await checkHeaderTitle(tab, check, label);
  await checkTextFits(tab, check, label);
  if (!axe) return;
  const violations = await persistentAxeViolations(tab);
  check(violations.length === 0,
    `${label}: axe-core found ${violations.length} accessibility violation(s): ` +
    violations.map((violation) =>
      `${violation.id} (${violation.impact}) on ${violation.nodes.length} node(s) ` +
      `e.g. ${violation.nodes[0]?.target.join(" ")} ${violation.nodes[0]?.html} ` +
      `-- ${violation.nodes[0]?.why}`).join("; "));
}

/* axe over the whole page, after AXE_EXCEPTIONS, keeping only what survives
 * both passes. Shared by every axe check in this file. */
async function persistentAxeViolations(tab) {
  /*
   * Scored twice, and only a finding that survives both counts.
   *
   * On one run in six, `button-name` came back critical on six nodes, every
   * one of them a shadow path into a map control -- `arcgis-fullscreen` ->
   * `calcite-button` -> `button`. On a settled page those same buttons read
   * "Zoom in", "Home", "Reset map orientation", so whatever axe caught was
   * a state the controls pass through rather than one they rest in. It could
   * not be reproduced deliberately: not by scoring the moment the elements
   * appear, and not with the processor slowed twenty-fold. The components
   * carry their `hydrated` attribute from the moment they can be queried, so
   * that attribute is not the signal it looked like, and no honest wait can
   * be written against a boundary that has not been found.
   *
   * What can be said without guessing is that a finding present in one pass
   * and gone in the next was never describing the page a reader gets. So the
   * page is scored again, and only violations in both passes are failures.
   * A real violation is in both. A one-frame artefact is not, and is printed
   * rather than dropped, because the mechanism is still unexplained and the
   * next occurrence should be evidence rather than a surprise.
   *
   * This cannot quieten a genuine finding: nothing here filters by rule or
   * by element, and a violation that persists for one second persists.
   */
  const score = async () => {
    await tab.addScriptTag({ url: `${URL}__axe.js` });
    return tab.evaluate(async (tags) => {
      const result = await window.axe.run(document, {
        runOnly: { type: "tag", values: tags }
      });
      return result.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        help: violation.help,
        nodes: violation.nodes.map((node) => ({
          target: node.target,
          /* Kept so the next unexplained finding arrives with its element
           * and axe's own reason attached. The earlier report carried only
           * a selector, which is why this one took a morning to not
           * explain. */
          html: node.html?.slice(0, 200) ?? "",
          why: node.failureSummary?.split("\n").slice(0, 3).join(" ") ?? ""
        }))
      }));
    }, AXE_TAGS);
  };

  /*
   * Both passes always run, including when the first is clean.
   *
   * The first version of this returned early on a clean first pass, which
   * made the two looks asymmetric in a way that could hide the more serious
   * of the two cases. A finding present only in the first pass is a state
   * the page passed through on its way to settling. A finding present only
   * in the second is the opposite -- it is the *settled* page, which is the
   * page a reader actually gets -- and returning early meant nobody ever
   * looked for it. Neither one fails the run, because the rule is that a
   * finding counts when it survives a second look and a finding seen once
   * has not; but both are printed, and a finding that keeps appearing in
   * the late pass is evidence worth having.
   */
  const first = axeViolations(await score());
  await tab.waitForTimeout(1000);
  const second = axeViolations(await score());
  const persistent = second.filter((violation) =>
    first.some((earlier) => earlier.id === violation.id));
  const kept = (violation) => persistent.some((held) => held.id === violation.id);
  const fleeting = (violation, when) => {
    console.log(`  axe: ${violation.id} appeared ${when}, on `
      + `${violation.nodes.length} node(s) -- not counted, but real enough to `
      + `print: ${violation.nodes[0]?.target.join(" ")} `
      + `${violation.nodes[0]?.html}`);
  };
  for (const violation of first) {
    if (!kept(violation)) fleeting(violation, "and was gone a second later");
  }
  for (const violation of second) {
    if (!kept(violation)) fleeting(violation, "only once the page had settled");
  }
  if (first.length === 0 && second.length === 0) console.log("  axe: clean");
  return persistent;
}
/* Every page in this suite is opened with no `?state=`, no stored place and
 * a fresh profile, which is exactly the condition the first-visit splash
 * exists for -- so without this it opens over every one of them and its
 * modal backdrop swallows the clicks these tests make. Seeded as dismissed
 * so the suite tests the pages; the splash has its own cases below, which
 * start from an unseeded profile and are the only place it is exercised.
 *
 * On the storage map this is also what lets the page start at all: the map
 * SDK is not fetched until the first-visit question is closed, so a context
 * that opens the bare URL without this waits on a dialog nobody answers and
 * never reports readiness. */
const SPLASH_DISMISSED_KEY = "utah-reservoir-dashboard-splash-dismissed";
async function newPageContext(browser, viewport) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript((key) => {
    try { localStorage.setItem(key, "1"); } catch { /* storage refused */ }
  }, SPLASH_DISMISSED_KEY);
  return context;
}

/* Page logic -- counts, links, modes, URL state, readiness values -- does not
 * change with the width, so it is driven once, at desktop (`logic: true`).
 * Layout, overflow and axe still run at all three widths. Ruled 2026-10-31. */
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900, logic: true },
  { name: "mobile", width: 390, height: 844 },
  { name: "small-phone", width: 360, height: 780 }
];

/* The provider acronyms are here for the same reason `RISE` and `AWDB` are:
 * a reader meets "U.S. Geological Survey", never the service's own initials,
 * and every provider's name arrives from a payload field that spells it the
 * short way. `CDEC` was already named in the visible-language rule and had
 * nothing enforcing it; `NWIS`, `CDSS` and `USGS` joined the roster with the
 * fifth provider; `USACE` and `CWMS` with the eighth (ADR-102). */
const RETIRED_TERMS =
  /\bcadence\b|stale feed|period-of-record|seasonal percentile|\baf\b|\bRISE\b|\bAWDB\b|\bCDEC\b|\bCDSS\b|\bUSGS\b|\bNWIS\b|\bUSACE\b|\bCWMS\b/i;

/* Text a reader can see, including inside every open shadow root. Calcite
 * and the ArcGIS components render their own labels in shadow DOM, so the
 * vocabulary rule and the credential check both have to look there. */
const COLLECT_SHADOW_TEXT = `(() => {
  const parts = [];
  const visit = (node) => {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.hidden || node.getAttribute?.("aria-hidden") === "true") return;
    for (const attribute of ["aria-label", "label", "placeholder", "title"]) {
      const value = node.getAttribute?.(attribute);
      if (value) parts.push(value);
    }
    if (node.shadowRoot) visit(node.shadowRoot);
    for (const child of node.childNodes) visit(child);
  };
  visit(document.body);
  return parts.join(" | ");
})()`;

/* The sign-in surfaces the SDK can raise. Element names first, because the
 * prompt exists as an element before it has any text in it. */
const FIND_CREDENTIAL_UI = `(() => {
  const found = [];
  const suspectElement = /^(arcgis|esri|calcite)-.*(login|sign-in|signin|credential|identity|oauth)/i;
  const visit = (root) => {
    for (const element of root.querySelectorAll("*")) {
      const name = element.localName;
      if (suspectElement.test(name)) found.push(name);
      if (name === "input" && element.type === "password") found.push("input[type=password]");
      if (element.shadowRoot) visit(element.shadowRoot);
    }
  };
  visit(document);
  return found;
})()`;

/*
 * Somebody else's outage, told apart from this application's own faults.
 *
 * Several layers on these pages are hosted by Esri and fetched at runtime:
 * the drainage outlines, the state and county boundaries, the drought change
 * surface. Every one is optional by design -- each has a deadline, and a
 * layer that does not answer is simply not added, because a page drawing its
 * own committed data must not go blank when another organisation's service
 * is down.
 *
 * That design is what made this suite untrustworthy. On a machine that
 * cannot reach those services the SDK logs one console error per layer, and
 * every listener below counted each of them as a failure -- so the run
 * failed differently every time and said nothing about the application.
 * Measured on 2026-08-31: thirteen failures on a working branch and four on
 * the same commit's parent, every one of them this.
 *
 * They are now counted apart rather than filtered away, which is the
 * difference that matters. Filtering would hide the day the fallback itself
 * breaks. Counting apart lets the run say "these layers were unreachable"
 * out loud, and lets each page assert the thing that was never asserted
 * before: that it still reached readiness without them.
 */
const HOSTED_LAYER_FAILURE = new RegExp([
  "\\[@arcgis/core/layers/(Feature|VectorTile|Scene)Layer\\]",
  "\\[@arcgis/core/views/support/LayerViewManager\\]",
  "\\[@arcgis/core/portal/"
].join("|"));

/*
 * The same outage told by the other narrator.
 *
 * A refused layer is reported twice: once by the SDK, in the messages above,
 * and once by Chromium itself as a bare `Failed to load resource`. The second
 * one carries no SDK prefix, so the matcher above cannot see it -- which is
 * why a run could still fail three times on a layer it had already excused.
 *
 * These are matched by host instead, and only these hosts. Anything served
 * from this repository's own origin stays a failure: a payload this project
 * publishes and cannot then fetch is exactly the fault these suites exist to
 * catch, and must never be filed under somebody else's outage.
 */
const HOSTED_SERVICE_HOST =
  /https?:\/\/[^\s]*(\.arcgis\.com|hydro\.nationalmap\.gov|tigerweb\.geo\.census\.gov)/;
const NETWORK_REFUSAL = /Failed to load resource|net::ERR_/;

/* Chrome noise that has never meant anything here: a missing favicon, and
 * the basemap's own tiles, sprites and glyph atlases, which have their own
 * watchers above. */
const IGNORED_CONSOLE = /favicon|tile|sprite|font/i;

/** Every hosted-layer failure seen in this run, for the closing summary. */
const hostedLayerOutages = [];

await new Promise((resolve) => server.listen(PORT, resolve));
URL = `http://127.0.0.1:${server.address().port}/`;


const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
  : {});

if (process.argv.includes("--weekly")) {
  await checkWeeklyDigest();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--great-salt-lake")) {
  await checkGreatSaltLake();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--towns")) {
  await checkTownSearch();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--snow-history")) {
  await checkSnowHistory();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--data-docs")) {
  await checkPublicDataReference();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--wave-three")) {
  await checkWaveThree();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--river-places")) {
  await checkRiverPlaces();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

if (process.argv.includes("--embeds")) {
  await checkStoryEmbeds();
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}


/* The first-visit chooser is the only surface the ordinary page contexts
 * deliberately skip. Exercise it in the system state that exposed two
 * independent failures: dark text tokens on a white fallback card, and a
 * closed native dialog left visible by the class's `display: flex` rule. */
{
  const context = await browser.newContext({
    viewport: VIEWPORTS[2], colorScheme: "dark"
  });
  const tab = await context.newPage();
  const label = "First-visit chooser (dark, small-phone)";
  console.log(`\n=== ${label}`);
  await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForSelector("dialog.opening-splash[open]", { timeout: 90000 });

  const opened = await tab.locator("dialog.opening-splash").evaluate((dialog) => {
    const style = getComputedStyle(dialog);
    const luminance = (colour) => {
      const channels = (colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const linear = channels.map((channel) => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      });
      return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    };
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    const contrast = (Math.max(foreground, background) + .05)
      / (Math.min(foreground, background) + .05);
    return {
      contrast, display: style.display, open: dialog.hasAttribute("open"),
      theme: document.documentElement.dataset.theme,
      regionHeading: [...dialog.querySelectorAll(".splash-places h3")]
        .map((heading) => heading.textContent?.trim())
        .find((text) => text === "A region") ?? null,
      regionButtons: [...dialog.querySelectorAll(
        '.splash-place-list[aria-labelledby="splash-regions-heading"] .splash-place')]
        .map((button) => button.textContent?.trim()),
      subjectColumns: new Set([...dialog.querySelectorAll(".splash-subjects label")]
        .map((label) => Math.round(label.getBoundingClientRect().left))).size,
      subjects: [...dialog.querySelectorAll(".splash-subjects label")].map((label) => ({
        name: label.textContent?.trim() ?? "",
        width: label.getBoundingClientRect().width
      })),
      shortestPlaceButton: Math.min(...[...dialog.querySelectorAll(".splash-place")]
        .map((button) => button.getBoundingClientRect().height))
    };
  });
  console.log("  opened:", JSON.stringify(opened));
  check(opened.theme === "dark", `${label}: the dark preference was not applied`);
  check(opened.open && opened.display === "flex", `${label}: the chooser did not open`);
  check(opened.contrast >= 4.5,
    `${label}: text contrast is ${opened.contrast.toFixed(2)}:1, expected at least 4.5:1`);
  check(opened.regionHeading === "A region",
    `${label}: the HUC2 choices are not named as regions`);
  check(await tab.getByRole("group", { name: "A region" }).count() === 1,
    `${label}: the region choices have no accessible group name`);
  const expectedRegionButtons = [...regionNames.values()]
    .map((name) => name.replace(/ Region$/, ""));
  check(JSON.stringify(opened.regionButtons) === JSON.stringify(expectedRegionButtons),
    `${label}: the region buttons repeat their group or lose a roster name `
      + `(${opened.regionButtons.join(", ")})`);
  check(opened.subjectColumns === 2,
    `${label}: the subject choices do not share two column edges`);
  const drought = opened.subjects.at(-1);
  const firstSubject = opened.subjects[0];
  check(opened.subjects.length === 5
      && drought?.name === "Drought"
      && firstSubject
      && drought.width > firstSubject.width * 1.5,
    `${label}: Drought does not take its own row `
      + `(${opened.subjects.map((subject) => `${subject.name} ${Math.round(subject.width)}px`).join(", ")})`);
  check(opened.shortestPlaceButton >= 44,
    `${label}: a place button is only ${opened.shortestPlaceButton}px high`);

  if (process.argv.includes("--chooser")) {
    await tab.route("**/data/reference.json", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.continue();
    });
  }
  await tab.getByRole("button", { name: "Show the whole west" }).click();
  await tab.waitForURL((url) => url.searchParams.get("state") === "all", { timeout: 60000 });
  await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 90000 });
  await tab.waitForFunction(() =>
    !document.querySelector("dialog.opening-splash")?.hasAttribute("open"));
  const closed = await tab.locator("dialog.opening-splash").evaluate((dialog) => ({
    display: getComputedStyle(dialog).display,
    rectangles: dialog.getClientRects().length
  }), undefined, { timeout: process.argv.includes("--chooser") ? 1000 : 30000 });
  console.log("  closed:", JSON.stringify(closed));
  check(closed.display === "none" && closed.rectangles === 0,
    `${label}: the closed chooser remains visible (${closed.display}, `
      + `${closed.rectangles} layout rectangle(s))`);

  /* At phone width the explicit entry point lives in the page menu. Reopen
   * it, change subjects, and choose a state: the destination must contain
   * only the new place, not the page state the chooser opened over. */
  await tab.locator("#page-menu-trigger").click();
  await tab.locator("#menu-place-chooser").click();
  await tab.waitForSelector("dialog.opening-splash[open]", { timeout: 5000 });
  await tab.getByRole("radio", { name: "Storage charts" }).check();
  await tab.locator("dialog.opening-splash .splash-place-list .splash-place").first().click();
  await tab.waitForURL(/overview\.html\?state=[A-Z]{2}$/, { timeout: 60000 });
  check(!/[?&](class|late|reservoir|sort)=/.test(tab.url()),
    `${label}: the reset destination kept page-owned state (${tab.url()})`);
  await context.close();
}

if (process.argv.includes("--chooser")) {
  await browser.close();
  server.close();
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}

/* The first-visit question is asked before the map SDK is fetched, and
 * "not now" is the one answer that stays on this page -- so Escape is what
 * starts the map. Two claims: nothing of the map exists while the question is
 * open, which is the whole point of asking it first, and closing the question
 * without a choice still reaches the same readiness a returning reader gets. */
{
  const context = await browser.newContext({ viewport: VIEWPORTS[0] });
  const tab = await context.newPage();
  const label = "First-visit chooser closed with Escape (desktop)";
  console.log(`
=== ${label}`);
  await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForSelector("dialog.opening-splash[open]", { timeout: 90000 });
  const whileAsking = await tab.evaluate(() => ({
    mapElement: document.querySelector("arcgis-map") !== null,
    mapDefined: customElements.get("arcgis-map") !== undefined,
    ready: window.__dashboardReady !== undefined,
    busy: document.querySelector("#map-host")?.getAttribute("aria-busy") ?? null
  }));
  console.log("  while asking:", JSON.stringify(whileAsking));
  check(!whileAsking.mapElement && !whileAsking.mapDefined,
    `${label}: the map SDK was loaded behind the first-visit question`);
  check(!whileAsking.ready,
    `${label}: readiness was reported before the map had started`);
  check(whileAsking.busy === "true",
    `${label}: the map host stopped reporting busy before the map started`);

  await tab.keyboard.press("Escape");
  await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
  const after = await tab.evaluate(() => ({
    open: document.querySelector("dialog.opening-splash")?.hasAttribute("open") ?? null,
    dialogs: document.querySelectorAll("dialog.opening-splash").length,
    drawn: window.__dashboardReady?.drawn ?? null,
    reservoirs: window.__dashboardReady?.reservoirs ?? null,
    stateFilter: window.__dashboardReady?.stateFilter ?? null,
    dismissed: (() => {
      try {
        return localStorage.getItem("utah-reservoir-dashboard-splash-dismissed") !== null;
      } catch { return null; }
    })(),
    search: window.location.search
  }));
  console.log("  after Escape:", JSON.stringify(after));
  check(after.open === false, `${label}: the chooser is still open after Escape`);
  check(after.dialogs === 1,
    `${label}: the chooser was built ${after.dialogs} times, expected once`);
  check(after.drawn === expectedReservoirs && after.reservoirs === expectedReservoirs,
    `${label}: drew ${after.drawn} of ${after.reservoirs} reservoirs after Escape, `
      + `expected ${expectedReservoirs}`);
  check(after.stateFilter === "all" && !/[?&](state|area)=/.test(after.search),
    `${label}: Escape changed the place (${after.stateFilter}, "${after.search}")`);
  check(after.dismissed === true,
    `${label}: Escape did not record the question as answered`);
  /* Waited for rather than read once: readiness is written when the data is
   * drawn, and the host clears when the view is ready or its own deadline
   * passes, which can be a moment later. */
  const settled = await tab.waitForFunction(() =>
    document.querySelector("#map-host")?.getAttribute("aria-busy") === "false",
  null, { timeout: 30000 }).then(() => true, () => false);
  check(settled, `${label}: the map still reports itself as loading after it started`);

  /* The map-background gallery is built on the first open of its expand,
   * not with the page, because it downloads a thumbnail for every
   * background when it connects. Proved working, not just present: an
   * element that never found its view would pass an existence check. */
  const galleriesBefore = await tab.evaluate(() =>
    document.querySelectorAll("arcgis-basemap-gallery").length);
  check(galleriesBefore === 0,
    `${label}: the background gallery was built before anyone opened it`);
  await tab.locator("#basemap-expand").click();
  const gallery = await tab.waitForFunction(() => {
    const element = document.querySelector("#basemap-expand arcgis-basemap-gallery");
    const basemaps = element?.source?.basemaps?.length ?? 0;
    return element && element.view && element.state === "ready" && basemaps > 0
      ? { state: element.state, basemaps, bound: Boolean(element.view) }
      : null;
  }, null, { timeout: 30000 }).then((handle) => handle.jsonValue()).catch(() => null);
  console.log("  gallery:", JSON.stringify(gallery));
  check(gallery !== null,
    `${label}: opening the background control did not build a working gallery`);
  await tab.keyboard.press("Escape");

  /* The header action is the same chooser, not a second one built by the
   * later boot step. */
  await tab.locator("#place-chooser-trigger").click();
  await tab.waitForSelector("dialog.opening-splash[open]", { timeout: 5000 });
  await tab.keyboard.press("Escape");
  await context.close();
}

/* Wide screens expose the same chooser directly in the shared header. A
 * documentation page is the useful case: it has no analysis panel to fall
 * back to, so a live direct action proves the chooser is genuinely global. */
{
  const context = await browser.newContext({ viewport: VIEWPORTS[0] });
  const tab = await context.newPage();
  const label = "Header place chooser (wide)";
  console.log(`\n=== ${label}`);
  await tab.goto(`${URL}methods.html?sort=name`,
    { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForFunction(() =>
    !document.querySelector("#place-chooser-trigger")?.hasAttribute("hidden"),
  null, { timeout: 60000 });
  check(await tab.locator("#place-chooser-trigger").isVisible(),
    `${label}: the direct header action is not visible`);
  await tab.locator("#place-chooser-trigger").click();
  await tab.waitForSelector("dialog.opening-splash[open]", { timeout: 5000 });
  /* A wide screen has room for every state and region. A height cap below the
   * list's own height once hid the last row of regions under the scroll. */
  const hiddenPlaces = await tab.locator("dialog.opening-splash .splash-places")
    .evaluate((places) => places.scrollHeight - places.clientHeight);
  check(hiddenPlaces <= 0,
    `${label}: ${hiddenPlaces}px of the place choices are under the scroll on a wide screen`);
  await tab.getByRole("radio", { name: "Drought" }).check();
  await tab.getByRole("button", { name: "Show the whole west" }).click();
  await tab.waitForURL(/drought\.html\?state=all$/, { timeout: 60000 });
  check(!/[?&]sort=/.test(tab.url()),
    `${label}: the chooser did not reset the old page query (${tab.url()})`);
  await context.close();
}





/**
 * Collects console errors into `errors`, keeping third-party layer failures
 * out of it. Returns the array of those failures so a caller can assert the
 * page survived them. `ignore` replaces the default noise filter for a block
 * that injects failures of its own.
 */
function watchConsoleErrors(tab, errors, ignore = IGNORED_CONSOLE) {
  const hosted = [];
  tab.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const diagnostic = `${msg.text()} ${msg.location().url}`.trim();
    if (ignore.test(diagnostic)) return;
    const refusedByHost = NETWORK_REFUSAL.test(diagnostic)
      && HOSTED_SERVICE_HOST.test(diagnostic);
    if (HOSTED_LAYER_FAILURE.test(diagnostic) || refusedByHost) {
      hosted.push(diagnostic);
      hostedLayerOutages.push(diagnostic);
      return;
    }
    errors.push(`console: ${diagnostic}`);
  });
  return hosted;
}

/**
 * The fallback contract, asserted where it was previously only hoped for: a
 * page that lost a hosted layer still has to reach readiness and still has
 * to draw what it holds locally.
 */
function checkSurvivedHostedOutage(check, label, hosted, ready) {
  if (hosted.length === 0) return;
  reportHostedOutage(label, hosted);
  check(ready, `${label}: ${hosted.length} hosted layer(s) were unreachable ` +
    "and the page did not reach readiness without them, which is the " +
    "fallback this application promises");
}

/* For the blocks that already assert their own readiness a few lines later:
 * say what was missing, and let their existing checks decide whether the
 * page coped. Called once a block is finished, so the layers have had their
 * whole deadline to fail in. */
function reportHostedOutage(label, hosted) {
  if (hosted.length === 0) return;
  const names = [...new Set(hosted.map((line) => {
    /* The two SDK messages spell it differently: the layer's own load error
     * writes `id: 'x'` and the layer-view manager writes `id:'x'`. */
    const named = /id: ?'([^']+)'/.exec(line);
    return named ? named[1] : "unnamed layer";
  }))];
  console.log(`  hosted layers unavailable (${hosted.length}): ${names.join(", ")}`);
}

/* Find a place, the header search. The names come from the published index,
 * never a literal: the first reservoir and the first snow site whose names
 * nothing else on the index shares, so a roster change picks another. */
{
  const places = JSON.parse(await readFile(
    path.join(ROOT, "data", "assistant", "places.json"), "utf8"));
  const allNames = [...places.reservoirs, ...places.areas, ...places.sites]
    .map((entry) => entry.name);
  const unique = (name) => allNames.filter((other) => other === name).length === 1;
  const reservoir = places.reservoirs.find((entry) => unique(entry.name));
  const site = places.sites.find((entry) => unique(entry.name));
  const optionTexts = (tab) => tab.locator("#place-search-list [role=option]").allInnerTexts();

  /* A reservoir, by keyboard, from a phone in the dark theme. */
  {
    const context = await browser.newContext({ viewport: VIEWPORTS[1], colorScheme: "dark" });
    await context.addInitScript((key) => {
      try { localStorage.setItem(key, "1"); } catch { /* storage refused */ }
    }, SPLASH_DISMISSED_KEY);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
    watchConsoleErrors(tab, errors);
    const label = "Find a place: reservoir (dark, mobile)";
    console.log(`\n=== ${label} -- ${reservoir.name}`);
    await tab.goto(`${URL}drought.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
    const trigger = tab.locator("#place-search-trigger");
    await trigger.waitFor({ state: "visible", timeout: 60000 });
    const bar = await trigger.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, viewport: document.documentElement.clientWidth };
    });
    check(bar.left >= 0 && bar.right <= bar.viewport + 1,
      `${label}: the search action sits at ${bar.left}-${bar.right}, outside the viewport`);
    await trigger.click();
    const input = tab.locator("#place-search-input");
    await input.waitFor({ state: "visible", timeout: 5000 });
    check(await input.evaluate((element) => document.activeElement === element),
      `${label}: opening the search did not put focus in the field`);
    check(await tab.getByRole("combobox", { name: "Find a place" }).count() === 1,
      `${label}: the field is not a combobox named "Find a place"`);
    check(await input.getAttribute("aria-controls") === "place-search-list" &&
      await tab.locator("#place-search-list[role=listbox]").count() === 1,
    `${label}: the combobox does not control a listbox`);
    await input.pressSequentially(reservoir.name, { delay: 10 });
    await tab.waitForFunction((name) => [...document.querySelectorAll(
      "#place-search-list [role=option]")].some((option) =>
      option.textContent?.startsWith(`${name} · Reservoir`)),
    reservoir.name, { timeout: 30000 });
    check(await input.getAttribute("aria-expanded") === "true",
      `${label}: the results are shown but the combobox says it is collapsed`);
    check(!(await input.getAttribute("aria-activedescendant")),
      `${label}: a result was chosen before the reader chose one`);
    const texts = await optionTexts(tab);
    console.log("  results:", JSON.stringify(texts));
    check(texts.length <= 8, `${label}: ${texts.length} results, expected at most 8`);
    check(texts.every((text) => !RETIRED_TERMS.test(text)),
      `${label}: a result uses a retired term`);
    await input.press("ArrowDown");
    const active = await tab.evaluate(() => {
      const id = document.getElementById("place-search-input")
        ?.getAttribute("aria-activedescendant");
      const option = id ? document.getElementById(id) : null;
      return { text: option?.textContent ?? null, selected: option?.getAttribute("aria-selected") };
    });
    check(active.text?.startsWith(`${reservoir.name} · Reservoir`) && active.selected === "true",
      `${label}: ArrowDown did not make the reservoir the active result (${JSON.stringify(active)})`);
    await tab.waitForFunction(() => document.querySelector("#drought-map-host")
      ?.getAttribute("aria-busy") === "false", null, { timeout: 90000 });
    const resultsStillOpen = await tab.evaluate((name) => {
      const input = document.getElementById("place-search-input");
      const active = document.getElementById(input?.getAttribute("aria-activedescendant") ?? "");
      return input?.getAttribute("aria-expanded") === "true"
        && document.getElementById("place-search-list")?.hidden === false
        && active?.getAttribute("aria-selected") === "true"
        && active?.textContent?.startsWith(`${name} · Reservoir`);
    }, reservoir.name);
    check(resultsStillOpen, `${label}: the results or active reservoir changed while the map loaded`);
    // Use the same full-page, settled accessibility check as every other view.
    await checkAccessibility(tab, check, `${label}, results open`);
    await input.press("Enter");
    await tab.waitForURL(/reservoir\.html\?name=/, { timeout: 60000 });
    const landed = await tab.waitForFunction(() => window.__reservoirReady?.status ?? null,
      null, { timeout: 90000 }).then((handle) => handle.jsonValue()).catch(() => null);
    check(landed === "found",
      `${label}: the reservoir page did not find ${reservoir.name} (${landed}, ${tab.url()})`);
    check(errors.length === 0, `${label}: console errors: ${errors.join(" | ")}`);
    await context.close();
  }

  /* A snow site, by pointer, from a documentation page on a small phone;
   * Escape closes the list first and the panel second. */
  {
    const context = await newPageContext(browser, VIEWPORTS[2]);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
    watchConsoleErrors(tab, errors);
    const label = "Find a place: snow site (small-phone)";
    console.log(`\n=== ${label} -- ${site.name}`);
    await tab.goto(`${URL}methods.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.locator("#place-search-trigger").click();
    const input = tab.locator("#place-search-input");
    await input.pressSequentially(site.name, { delay: 10 });
    const option = tab.locator("#place-search-list [role=option]",
      { hasText: `${site.name} · Snow site` }).first();
    await option.waitFor({ state: "visible", timeout: 30000 });
    const panel = await tab.locator("#place-search").evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, viewport: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth };
    });
    check(panel.left >= 0 && panel.right <= panel.viewport + 1 && panel.scroll <= panel.viewport + 1,
      `${label}: the search panel does not fit the screen (${JSON.stringify(panel)})`);
    await checkAccessibility(tab, check, `${label}, results open`);
    await input.press("Escape");
    check(await input.getAttribute("aria-expanded") === "false" &&
      await tab.locator("#place-search-list").isHidden(),
    `${label}: Escape did not close the results`);
    await input.press("Escape");
    check(await tab.locator("#place-search").isHidden(),
      `${label}: a second Escape did not close the search`);
    await tab.locator("#place-search-trigger").click();
    await input.press("ArrowDown");
    await option.click();
    await tab.waitForURL(/snow\.html\?state=all&site=/, { timeout: 60000 });
    const landedSite = new globalThis.URL(tab.url()).searchParams.get("site");
    check(landedSite === site.station,
      `${label}: landed on site ${landedSite}, expected ${site.station}`);
    check(errors.length === 0, `${label}: console errors: ${errors.join(" | ")}`);
    await context.close();
  }
}

for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  const lazyChunks = watchLazyChunks(tab);
  const hostedOutage = watchConsoleErrors(tab, errors);

  const label = `Primary ArcGIS application (${viewport.name})`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    /* Read here, before this block opens the ranking row. That row is what
     * legitimately triggers the dynamic import, so asserting at the end of
     * the block would only ever prove the test clicked it. First load is the
     * claim, so first load is where it is measured. */
    checkLazyChunks(check, label, [...lazyChunks]);

    const ready = await tab.evaluate(() => window.__dashboardReady);
    console.log("  ready:", JSON.stringify(ready));
    /* Logic: the readiness values and what each layer holds. */
    if (viewport.logic) {
      check(ready.engine === "arcgis-5", `${label}: wrong engine signal`);
      check(ready.reservoirs === expectedReservoirs,
        `${label}: scope holds ${ready.reservoirs} reservoirs, expected ${expectedReservoirs}`);
      check(ready.drawn === expectedReservoirs,
        `${label}: drew ${ready.drawn} reservoirs, expected ${expectedReservoirs}`);
      /* The renderer no longer holds one symbol per feature -- size is an
       * expression and colour is the key, so it holds one per storage class
       * per late state. The fact worth asserting is not the count but that
       * every feature has a symbol: a key the renderer does not carry draws
       * nothing, which is exactly the silent failure the old count-based
       * check existed to catch. */
      const symbology = await tab.evaluate(async () => {
        const layer = document.querySelector("arcgis-map")?.map?.findLayerById("reservoirs");
        const renderer = layer?.renderer;
        if (!layer || !renderer) return null;
        const known = new Set((renderer.uniqueValueInfos ?? []).map((info) => String(info.value)));
        const features = await layer.queryFeatures({
          where: "1=1", outFields: ["symbol_key"], returnGeometry: false
        });
        const keys = features.features.map((feature) => String(feature.attributes.symbol_key));
        return {
          symbols: known.size,
          field: renderer.field,
          features: keys.length,
          unsymbolised: keys.filter((key) => !known.has(key)).length
        };
      });
      check(symbology !== null, `${label}: the reservoir renderer is missing`);
      check(symbology?.unsymbolised === 0,
        `${label}: ${symbology?.unsymbolised} reservoirs carry a symbol key the renderer does not have`);
      check(symbology?.features === expectedReservoirs,
        `${label}: the layer holds ${symbology?.features} features, expected ${expectedReservoirs}`);
      check((symbology?.symbols ?? 0) > 1 && (symbology?.symbols ?? 0) < expectedReservoirs,
        `${label}: the renderer holds ${symbology?.symbols} symbols; one per feature is the ` +
        "design this replaced, and it is what made re-symbolising slow");
      check(ready.symbols === symbology?.symbols,
        `${label}: the readiness signal reports ${ready.symbols} symbols, the renderer has ` +
        `${symbology?.symbols}`);
      /* The twelve months the payload has always carried, which this map has
       * only ever shown the newest of. The slider's rightmost position is the
       * newest reading, not a month, which is why `month` opens as null. */
      check(ready.months > 1, `${label}: the month slider offers ${ready.months} positions`);
      check(ready.month === null,
        `${label}: the map opened on ${ready.month} instead of the newest reading`);
      check(ready.listItems === expectedReservoirs,
        `${label}: the reservoir list has ${ready.listItems} entries, expected ${expectedReservoirs}`);
      /* Present, not counted: the shell carries several copies of each row --
       * the panel list, the table under the map, both surfaces' panels -- so
       * the fact under test is that the reservoir is there at all. */
      check(await tab.locator('[data-reservoir="Lake Powell"]').count() > 0,
        `${label}: Lake Powell is missing from the default reservoir list`);
      check(ready.basemap === true, `${label}: no basemap resolved`);
      /* `aria-busy` reports one fact: the map is still starting. Once it has
       * started, every path out of that has to clear it -- the visible loader
       * is replaced by the map element well before the view is ready, so a
       * stuck flag is a screen reader told "busy" with nothing to read. */
      check(await tab.getAttribute("#map-host", "aria-busy") === "false",
        `${label}: the map still reports itself as loading after it started`);
      /* Both production maps already refuse to leave the region. Without the
       * constraint a reader can pan a Utah dashboard into open ocean and find
       * an empty basemap with no way back except reloading. */
      check(ready.navigationBounds === true,
        `${label}: map navigation is not held inside the region`);
      check(ready.minZoom === 5,
        `${label}: the map can zoom out to ${ready.minZoom}, expected 5`);
      /* The basemap's own reference stack draws above every operational layer,
       * so a boundary in it lands on top of the reservoirs no matter how the
       * operational layers are ordered. Moving it below them is the only fix,
       * and this is the count that says it happened. */
      check(ready.basemapReferenceSunk >= 1,
        `${label}: ${ready.basemapReferenceSunk} basemap reference layers were ` +
        "moved below this project's own layers, expected at least one");
      /* ADR-067 retired the translucent Utah mask these two fields used to
       * report on. They stay in the readiness signal rather than being
       * deleted, permanently reporting the retired value -- so this checks
       * that a mask has not quietly come back, not that one is present. */
      check(ready.masked === false, `${label}: the retired Utah mask has come back`);
      check(ready.boundaryPoints === 0,
        `${label}: ${ready.boundaryPoints} boundary points drawn from a mask that no longer exists`);
      check(ready.drainageAreas === expectedAreas,
        `${label}: drew ${ready.drainageAreas} drainage areas, expected ${expectedAreas}`);
      check(ready.drainageLabels === expectedAreas,
        `${label}: configured ${ready.drainageLabels} drainage-area labels, expected ${expectedAreas}`);
      /* ADR-047 replaced the position guarantee with a placement guarantee.
       * The names are the label engine's now, so they draw in its pass above
       * every layer and the ADR-030 field reports false -- and the check that
       * matters is that something is still placing them, because a layer that
       * quietly lost its `labelingInfo` looks exactly like a clean map. */
      /* The size of the drawn areas, from the payload rather than from a
       * constant in the client. A scope published at another level would draw
       * shapes that no figure on the page describes, because every figure here
       * is keyed six digits deep. */
      check(ready.drainageLevel === 6,
        `${label}: the drainage areas drew at hydrologic level ` +
        `${ready.drainageLevel}, and every figure on this page is keyed at 6`);
      check(ready.drainageLabelsDeconflicted === true,
        `${label}: drainage-area names are not being placed by the label engine`);
      check(ready.drainageLabelsUnderReservoirs === false,
        `${label}: a drainage text-symbol layer came back alongside the ` +
        "engine-placed names, which would draw every name twice");

      /* The renderer count above proves what the page built. This proves the
       * layer accepted it: a client-side feature layer whose source is
       * rejected still exists, still reports its renderer, and holds nothing.
       * `queryFeatureCount` answers from the layer, not from a view, so it
       * settles in headless Chromium where the render loop does not run. */
      const layerFeatures = await tab.evaluate(async () => {
        const layer = document.querySelector("arcgis-map")?.map
          ?.findLayerById("reservoirs");
        const drainage = document.querySelector("arcgis-map")?.map
          ?.findLayerById("drainage-areas");
        const drainageLabels = document.querySelector("arcgis-map")?.map
          ?.findLayerById("drainage-labels");
        const labelClass = drainage?.labelingInfo?.at(0);
        const map = document.querySelector("arcgis-map")?.map;
        return {
          type: layer?.type ?? null,
          count: layer ? await layer.queryFeatureCount() : 0,
          drainageType: drainage?.type ?? null,
          /* Null when the service refused, not zero and not a thrown error.
           * The reservoirs above are a client-side layer holding local
           * features, so counting them cannot fail. This one is hosted: its
           * features live on a server, and asking a layer whose own load was
           * rejected rejects in turn. That rejection used to escape this
           * evaluate and land in the run as `page.evaluate: e`, which is a
           * refused third-party service wearing the costume of a broken
           * page. */
          drainageCount: drainage
            ? await drainage.queryFeatureCount().catch(() => null)
            : 0,
          drainageLabelClasses: drainage?.labelingInfo?.length ?? 0,
          drainageLabelsVisible: drainage?.labelsVisible === true,
          drainageDeconfliction: labelClass?.deconflictionStrategy ?? null,
          drainageLabelType: drainageLabels?.type ?? null,
          drainageUnderReservoirs: map && drainage && layer
            ? map.layers.indexOf(drainage) < map.layers.indexOf(layer)
            : false,
          drainageHaloAlpha: labelClass?.symbol?.haloColor?.a ?? null,
          symbolUsesViewScale: JSON.stringify(layer?.renderer?.toJSON?.() ?? layer?.renderer ?? {})
            .includes("$view.scale")
        };
      });
      check(layerFeatures.type === "feature",
        `${label}: the reservoirs layer is "${layerFeatures.type}", expected a feature layer`);
      check(layerFeatures.count === expectedReservoirs,
        `${label}: the reservoir layer holds ${layerFeatures.count} features, ` +
        `expected ${expectedReservoirs}`);
      check(layerFeatures.drainageType === "feature",
        `${label}: the drainage-area layer is "${layerFeatures.drainageType}", expected feature`);
      /* A refused hosted service is a supported outcome here, the same way the
       * drought view already treats its borrowed boundaries: the count is
       * asserted when the layer answered, and its absence is reported by the
       * outage summary rather than counted as a fault in this application.
       * Testing otherwise is testing somebody else's uptime. */
      check(layerFeatures.drainageCount === null
        || layerFeatures.drainageCount === expectedAreas,
        `${label}: the drainage-area layer holds ${layerFeatures.drainageCount}, ` +
        `expected ${expectedAreas}`);
      /* ADR-047. The names are one label class on the drainage layer itself,
       * so the count is fixed at one however many areas are in scope -- which
       * is the whole point, and what fourteen fixed text symbols could not
       * say about a hundred and eighty-one. */
      check(layerFeatures.drainageLabelClasses === 1,
        `${label}: the drainage layer carries ${layerFeatures.drainageLabelClasses} ` +
        "label classes, expected exactly one");
      check(layerFeatures.drainageLabelsVisible,
        `${label}: the drainage layer has labels configured but switched off`);
      /* The guarantee itself. Without this the engine draws every name it is
       * given, which at western scale is the failure ADR-047 exists to end --
       * and it would look identical at fourteen. */
      check(layerFeatures.drainageDeconfliction === "dynamic",
        `${label}: drainage names use "${layerFeatures.drainageDeconfliction}" ` +
        "placement, expected dynamic deconfliction");
      check(layerFeatures.drainageLabelType === null,
        `${label}: a drainage text-symbol layer is still on the map ` +
        `("${layerFeatures.drainageLabelType}"), so every name draws twice`);
      /* ADR-030's intent, kept. The label pass resolves conflicts between
       * layers in operational order, so a reservoir's own name outranks a
       * drainage name where the two compete for the same pixels. */
      check(layerFeatures.drainageUnderReservoirs,
        `${label}: the drainage layer rose above the reservoirs, which hands ` +
        "drainage names priority over reservoir names in the label pass");
      /* ADR-030 was right about this half and it carries over unchanged: a
       * near-opaque halo covered more of the map than the text it separated. */
      check(layerFeatures.drainageHaloAlpha === 0.5,
        `${label}: drainage-area label halo opacity is ${layerFeatures.drainageHaloAlpha}, expected 0.5`);
      check(layerFeatures.symbolUsesViewScale === false,
        `${label}: reservoir symbols still grow with the view scale`);

    }
    const visibleText = await tab.evaluate(COLLECT_SHADOW_TEXT);
    check(!RETIRED_TERMS.test(visibleText),
      `${label}: retired vocabulary is visible ` +
      `("${(visibleText.match(RETIRED_TERMS) || [""])[0]}")`);

    const credentialUi = await tab.evaluate(FIND_CREDENTIAL_UI);
    check(credentialUi.length === 0,
      `${label}: a credential prompt exists (${credentialUi.join(", ")})`);
    /* The page links are text on a wide bar and one menu on a narrow one,
     * because this bar clips rather than wraps. Exactly one of the two has
     * to be showing: both is a duplicated control, neither is a page with no
     * way out. The menu carries every link either way, so it is the one that
     * has to hold the full set. */
    const pageLinks = await tab.evaluate(() => {
      /* Asked of the page as drawn, not of the element's own style: the bar
       * hides the group the links sit in, and a link inside a hidden group
       * still computes `inline-flex`. */
      const shown = (selector) =>
        document.querySelector(selector)?.checkVisibility({ visibilityProperty: true }) ?? false;
      return {
        menu: shown("#page-menu"),
        buttons: ["#map-link", "#overview-link", "#precipitation-link", "#snow-link", "#drought-link", "#rivers-link", "#lakes-link", "#methods-link"].filter(shown),
        menuItems: [...document.querySelectorAll("#page-menu calcite-dropdown-item[href]")]
          .map((item) => item.getAttribute("href")),
        buttonHrefs: ["#map-link", "#overview-link", "#precipitation-link", "#snow-link", "#drought-link", "#rivers-link", "#lakes-link", "#methods-link"]
          .map((selector) => document.querySelector(selector)?.getAttribute("href")),
        current: [...document.querySelectorAll('.page-link[aria-current="page"]')].map((link) => link.id)
      };
    });
    const wideBar = viewport.width >= 1152;
    check(pageLinks.menu === !wideBar,
      `${label}: the page menu is ${pageLinks.menu ? "showing" : "hidden"} at ${viewport.width}px`);
    check(pageLinks.buttons.length === (wideBar ? 8 : 0),
      `${label}: ${pageLinks.buttons.length} page link buttons are showing at ${viewport.width}px`);
    check(pageLinks.menuItems.join(",") === "./,./overview.html,./precipitation.html,./snow.html,./drought.html,./rivers.html,./lakes.html,./methods.html",
      `${label}: the page menu offers ${pageLinks.menuItems.join(", ")}`);
    check(pageLinks.buttonHrefs.join(",") === "./,./overview.html,./precipitation.html,./snow.html,./drought.html,./rivers.html,./lakes.html,./methods.html",
      `${label}: the page link buttons point at ${pageLinks.buttonHrefs.join(", ")}`);
    /* Every page holds the same list, and the current one is marked (ADR-180). */
    check(pageLinks.current.join(",") === "map-link",
      `${label}: the bar marks ${pageLinks.current.join(", ") || "no page"} as current`);
    if (!wideBar) {
      /* Below 72rem the menu is the only way to another page, so its links
       * have to open and take a tap, not only be in the document. */
      const menuLinks = await tab.evaluate(async () => {
        const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
        const menu = document.querySelector("#page-menu");
        document.querySelector("#page-menu-trigger").click();
        await pause(500);
        const opened = menu.open === true;
        const links = [];
        for (const item of menu.querySelectorAll("calcite-dropdown-item[href]")) {
          item.scrollIntoView({ block: "nearest" });
          await pause(50);
          const box = item.getBoundingClientRect();
          /* The middle and all four corners: the row's own padding takes a
           * tap, closes the menu and opens nothing unless the link covers it. */
          const link = item.shadowRoot.querySelector("a");
          const points = [[box.left + box.width / 2, box.top + box.height / 2]];
          for (const x of [box.left + 3, box.right - 3]) {
            for (const y of [box.top + 3, box.bottom - 3]) points.push([x, y]);
          }
          const onLink = ([x, y]) => {
            let hit = document.elementFromPoint(x, y);
            if (hit === item) hit = item.shadowRoot.elementFromPoint(x, y);
            return link !== null && (hit?.assignedSlot ?? hit)?.closest("a") === link;
          };
          links.push({
            id: item.id, name: item.textContent.trim(), height: Math.round(box.height),
            onScreen: box.left >= 0 && box.right <= innerWidth &&
              box.top >= 0 && box.bottom <= innerHeight,
            tappable: points.every(onLink)
          });
        }
        menu.open = false;
        await pause(500);
        return { opened, links };
      });
      check(menuLinks.opened, `${label}: the page menu does not open`);
      check(menuLinks.links.length === 8,
        `${label}: the open page menu has ${menuLinks.links.length} page links`);
      for (const link of menuLinks.links) {
        check(link.name !== "" && link.height >= 24 && link.onScreen && link.tappable,
          `${label}: the open page menu's ${link.id} cannot be used (${JSON.stringify(link)})`);
      }
    }
    check(await tab.locator(".map-stage > .map-alternative").count() === 0,
      `${label}: the old table and charts overlay still covers the map`);

    /* The analysis controls. The map greys what is excluded rather than
     * removing it, so the assertion is that the panel's count, the dimmed
     * rows and the layer's own effect all describe one filter -- three
     * surfaces disagreeing is the failure this catches. */
    // The surface a reader can actually reach at this width; a scripted
    // change on the hidden desktop panel would make the phone run meaningless.
    const mobile = viewport.width < 768;
    const controls = mobile ? "#start-sheet" : "#start-panel";
    if (mobile) {
      /* The phone's primary task is the map. The storage sheet is modal and
       * 82% of the viewport, so opening it automatically turns a map link
       * into a full-screen form. Prove the page opens on the map, then open
       * the real control before exercising the sheet below. */
      const openingSurface = await tab.evaluate(() => {
        const sheet = document.querySelector("#start-sheet");
        const toggle = document.querySelector("#controls-toggle");
        const map = document.querySelector(".map-stage")?.getBoundingClientRect();
        return {
          opened: sheet?.hasAttribute("opened") ?? false,
          togglePressed: toggle?.getAttribute("aria-pressed"),
          mapHeight: map?.height ?? 0
        };
      });
      check(openingSurface.opened === false,
        `${label}: the modal storage summary covers the map on first load`);
      check(openingSurface.togglePressed === "false",
        `${label}: the storage-summary action reports open on first load`);
      check(openingSurface.mapHeight > viewport.height / 2,
        `${label}: the opening map is only ${openingSurface.mapHeight}px tall`);
      await tab.locator("#controls-toggle").click();
      await tab.waitForFunction(
        "document.querySelector('#start-sheet')?.hasAttribute('opened')",
        null, { timeout: 5000 });
    }
    check(await tab.locator(`${controls} [data-filter="storage"]`).isVisible(),
      `${label}: the storage level filter is not visible`);
    check(await tab.locator(`${controls} [data-large-reservoirs]`).isVisible(),
      `${label}: the whole-West view hides the very large reservoir controls`);
    check(await tab.locator(`${controls} [data-large-reservoir="powell"]`).isVisible()
      && await tab.locator(`${controls} [data-large-reservoir="mead"]`).isVisible(),
    `${label}: the whole-West view does not offer both large reservoirs`);
    check(await tab.locator(`${controls} [data-scope="geography"]`).count() === 0,
      `${label}: the retired reservoirs geography control is still visible`);
    /* Logic: the filter, the month slider and reset. */
    if (viewport.logic) {
      check(ready.selectionOnTop,
        `${label}: the selection ring is beneath the reservoirs on the first draw`);
      check(ready.filtered === false,
        `${label}: the map starts filtered`);
      check(ready.shown === expectedReservoirs,
        `${label}: the unfiltered panel reports ${ready.shown} of ${expectedReservoirs}`);

      await tab.evaluate((selector) => {
        const select = document.querySelector(`${selector} [data-filter="reporting"]`);
        select.value = "late";
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      }, controls);
      await tab.waitForFunction(() => window.__dashboardReady.filtered === true, null, { timeout: 5000 });

      const filtered = await tab.evaluate(async (selector) => {
        const layer = document.querySelector("arcgis-map")?.map?.findLayerById("reservoirs");
        const effect = layer?.featureEffect;
        return {
          shown: window.__dashboardReady.shown,
          where: effect?.filter?.where ?? null,
          excludedEffect: effect?.excludedEffect ?? null,
          // Counted from the layer, under the same clause the effect uses.
          included: await layer.queryFeatureCount({ where: effect?.filter?.where }),
          dimmed: document.querySelectorAll(`${selector} .list-btn-excluded`).length,
          listed: document.querySelectorAll(`${selector} .list-btn`).length,
          summary: document.querySelector(`${selector} [data-filter="summary"]`)?.textContent ?? ""
        };
      }, controls);
      check(filtered.where === "late = 1",
        `${label}: the layer filter is "${filtered.where}", expected "late = 1"`);
      check(/grayscale/.test(filtered.excludedEffect ?? ""),
        `${label}: excluded reservoirs are not greyed (${filtered.excludedEffect})`);
      check(filtered.included === filtered.shown,
        `${label}: the map includes ${filtered.included} reservoirs, the panel says ${filtered.shown}`);
      check(filtered.listed - filtered.dimmed === filtered.shown,
        `${label}: ${filtered.listed - filtered.dimmed} rows stayed bright, ` +
        `the panel says ${filtered.shown}`);
      check(filtered.listed === expectedReservoirs,
        `${label}: the filter removed rows from the list instead of dimming them`);
      check(filtered.summary.includes(String(filtered.shown)),
        `${label}: the panel does not report how many reservoirs are shown`);

      /* Moving the slider has to move the map, the list and the headline
       * together. A headline still reporting today while the map draws last
       * November is the page saying two things at once. */
      const monthView = await tab.evaluate(async (selector) => {
        const before = document.querySelector(`${selector} [data-value="percent"]`)?.textContent;
        const slider = document.querySelector(`${selector} [data-month="slider"]`);
        slider.value = 0;
        slider.dispatchEvent(new CustomEvent("calciteSliderChange", { bubbles: true }));
        await new Promise((resolve) => { setTimeout(resolve, 800); });
        return {
          before,
          month: window.__dashboardReady.month,
          drawn: window.__dashboardReady.drawn,
          percent: document.querySelector(`${selector} [data-value="percent"]`)?.textContent,
          updated: document.querySelector(`${selector} [data-value="updated"]`)?.textContent,
          caption: document.querySelector(`${selector} [data-month="label"]`)?.textContent,
          search: window.location.search
        };
      }, controls);
      check(typeof monthView.month === "string" && /^\d{4}-\d{2}$/.test(monthView.month),
        `${label}: the slider did not move the map to a month (${monthView.month})`);
      check(monthView.drawn === expectedReservoirs,
        `${label}: a past month drew ${monthView.drawn} reservoirs, expected ${expectedReservoirs}`);
      check(/[Aa]verage through/.test(monthView.updated ?? ""),
        `${label}: the headline still reads "${monthView.updated}" in a past month`);
      check((monthView.caption ?? "").includes("Showing the average through"),
        `${label}: the slider caption does not say which month is on screen`);
      check(monthView.search.includes(`month=${monthView.month}`),
        `${label}: the month is missing from a shareable link ("${monthView.search}")`);

      // Back to the newest reading, which is what every other number is about.
      await tab.evaluate(async (selector) => {
        document.querySelector(`${selector} [data-month="now"]`).click();
        await new Promise((resolve) => { setTimeout(resolve, 800); });
      }, controls);
      const backToNow = await tab.evaluate((selector) => ({
        month: window.__dashboardReady.month,
        percent: document.querySelector(`${selector} [data-value="percent"]`)?.textContent,
        search: window.location.search
      }), controls);
      check(backToNow.month === null,
        `${label}: the map stayed on ${backToNow.month} after returning to the newest reading`);
      check(backToNow.percent === monthView.before,
        `${label}: the headline came back as ${backToNow.percent}, was ${monthView.before}`);
      check(!backToNow.search.includes("month="),
        `${label}: the newest reading is written into the link as a month`);

      // Excluded reservoirs stay on the map, so their rows stay reachable.
      const dimmedButton = tab.locator(`${controls} .list-btn-excluded`).first();
      if (await dimmedButton.count()) {
        check(await dimmedButton.isEnabled(),
          `${label}: a filtered-out reservoir cannot be selected from the list`);
      }

      await tab.locator(`${controls} [data-filter="reset"]`).first().click();
      await tab.waitForFunction(() => window.__dashboardReady.filtered === false, null, { timeout: 5000 });
      const cleared = await tab.evaluate((selector) => ({
        effect: document.querySelector("arcgis-map")?.map
          ?.findLayerById("reservoirs")?.featureEffect ?? null,
        dimmed: document.querySelectorAll(`${selector} .list-btn-excluded`).length
      }), controls);
      check(cleared.effect === null,
        `${label}: clearing the filter left an effect on the layer`);
      check(cleared.dimmed === 0,
        `${label}: clearing the filter left ${cleared.dimmed} rows dimmed`);

    }
    if (viewport.name === "desktop") {
      const pointerName = await tab.locator("#start-panel .list-btn").first()
        .getAttribute("data-reservoir");
      await tab.evaluate((name) => {
        const map = document.querySelector("arcgis-map");
        const layer = map.map.findLayerById("reservoirs");
        const objectid = layer.source.find((graphic) =>
          graphic.attributes?.name === name)?.attributes?.objectid;
        map.hitTest = async (_point, options) => {
          /* An array now, reservoirs first: the drainage outlines answer
           * too, so a reader gets the area's combined storage where they
           * are not over a reservoir. Order is the priority. */
          window.__reservoirHitIncluded = Array.isArray(options?.include)
            && options.include[0] === layer;
          return ({
            /* A newly materialized client-side layer view can return only the
             * object ID even though the source carries every field. Selection
             * must work on the first draw, before a scope change rebuilds it.
             * `layer` sits on the hit result itself, per the SDK's `GraphicHit`
             * type -- not on `graphic.layer`, which the 2D feature layer view
             * only ever sets for track and aggregate hits. */
            results: [{ type: "graphic", layer, graphic: {
              attributes: { objectid }
            } }]
          });
        };
        map.dispatchEvent(new CustomEvent("arcgisViewPointerMove", {
          detail: { x: 500, y: 300 }
        }));
      }, pointerName);
      await tab.waitForFunction(
        () => document.querySelector("#map-hover")?.hidden === false,
        null, { timeout: 5000 });
      const hoverText = (await tab.locator("#map-hover").innerText()).trim();
      check(hoverText.includes(pointerName) && hoverText.includes("%"),
        `${label}: pointer hover did not summarize ${pointerName}`);
      check(await tab.evaluate(() => window.__reservoirHitIncluded === true),
        `${label}: pointer hit test did not put the reservoir layer first`);
      const hoverBounds = await tab.evaluate(() => {
        const stage = document.querySelector(".map-stage").getBoundingClientRect();
        const card = document.querySelector("#map-hover").getBoundingClientRect();
        return {
          inside: card.left >= stage.left && card.top >= stage.top &&
            card.right <= stage.right && card.bottom <= stage.bottom
        };
      });
      check(hoverBounds.inside, `${label}: pointer hover card extends outside the map`);

      await tab.evaluate(() => {
        document.querySelector("arcgis-map").dispatchEvent(
          new CustomEvent("arcgisViewImmediateClick", { detail: { x: 500, y: 300 } }));
      });
      await tab.waitForFunction(
        (name) => window.__dashboardReady.selected === name,
        pointerName,
        { timeout: 5000 });
      check(await tab.locator("#detail-panel [data-detail]").innerText()
        .then((text) => text.includes(pointerName)),
      `${label}: map pointer selection did not open ${pointerName}`);
    }

    /* The drainage area under the pointer when no reservoir is. This card
     * went silently dark once already: the resolver read `area_name`, a
     * field the hosted features never carry (they answer with `name`), so
     * every drainage hover resolved to nothing while the reservoir hover
     * above kept passing. Driven through the shared helper so the
     * attributes come from the layer's own service fields, the same way
     * the snow and drought maps are checked. */
    await checkViewMapHover(tab, check, label, "map-host", "map-hover",
      "drainage-areas", "reservoir");

    /* Which period "normal" means.
     *
     * The two facts worth a browser check are the ones no unit test can see:
     * that the control is actually on screen with both periods in it, and
     * that changing it reaches the details panel and the address bar. The
     * arithmetic behind each period is held by the unit tests. */
    const baselineSelect = mobile
      ? "#start-sheet [data-baseline=\"period\"]"
      : "#start-panel [data-baseline=\"period\"]";
    /* Logic: the comparison period control's choices and note. */
    if (viewport.logic) {
      const baselineState = await tab.evaluate((selector) => {
        const select = document.querySelector(selector);
        return {
          present: Boolean(select),
          options: select
            ? [...select.querySelectorAll("calcite-option")].map((option) => option.value)
            : [],
          value: select ? select.value : null,
          note: document.querySelector('[data-baseline="note"]')?.textContent ?? "",
          signal: window.__dashboardReady.baseline,
          choices: window.__dashboardReady.baselineChoices
        };
      }, baselineSelect);
      check(baselineState.present, `${label}: the comparison period control is missing`);
      check(baselineState.choices >= 2,
        `${label}: only ${baselineState.choices} comparison period on offer`);
      check(baselineState.options.includes("climate") && baselineState.options.includes("recent"),
        `${label}: the comparison period control offers ${baselineState.options.join(", ")}`);
      check(baselineState.value === baselineState.signal,
        `${label}: the control shows ${baselineState.value} while the page uses ` +
        `${baselineState.signal}`);
      /* The sentence is the control's whole point -- the two periods produce
       * different numbers and nothing in the number says which is which. */
      check(baselineState.note.length > 40,
        `${label}: the comparison period has no explanation beside it`);
    }

    // Selection, through the list rather than the map: `hitTest` is resolved
    // by the render loop, which does not run reliably in headless Chromium.
    const listSelector = mobile ? "#start-sheet .list-btn" : "#start-panel .list-btn";
    const detailSelector = mobile ? "#detail-sheet [data-detail]" :
      "#detail-panel [data-detail]";
    const firstButton = tab.locator(listSelector).first();
    check(await firstButton.isVisible(), `${label}: the active reservoir list is not visible`);
    await checkTextFits(tab, check, `${label}, reservoir list`);
    const firstName = await firstButton.getAttribute("data-reservoir");
    await firstButton.click();
    /* Logic: selection, the address bar, and the comparison period. */
    if (viewport.logic) {
      const selected = await tab.evaluate(() => window.__dashboardReady.selected);
      check(selected === firstName,
        `${label}: selecting ${firstName} left the signal at ${selected}`);
      /* The address bar describes the current view; it is not a log of how
       * the reader got here. Comparing five reservoirs means five clicks, and
       * with pushState the back button would then walk back through all five
       * instead of leaving the page. */
      const shared = await tab.evaluate(() => ({
        search: window.location.search,
        historyLength: window.history.length
      }));
      check(shared.search === `?reservoir=${encodeURIComponent(firstName)}`,
        `${label}: selecting ${firstName} left the address bar at "${shared.search}"`);

      const afterMore = await tab.evaluate((selector) => {
        const before = window.history.length;
        const buttons = [...document.querySelectorAll(selector)].slice(0, 4);
        buttons.forEach((button) => button.click());
        return {
          grewBy: window.history.length - before,
          search: window.location.search,
          last: buttons.at(-1)?.dataset.reservoir ?? null
        };
      }, listSelector);
      check(afterMore.grewBy === 0,
        `${label}: four more selections added ${afterMore.grewBy} history entries`);
      check(afterMore.search === `?reservoir=${encodeURIComponent(afterMore.last)}`,
        `${label}: the address bar lagged behind the selection`);

      /* Changing the period has to reach the open panel and the address bar.
       * The panel is the surface it changes, and the selection store refuses to
       * re-announce an unchanged name, so this is the exact path that would go
       * quiet if the panel were ever redrawn through the store again. */
      const switched = await tab.evaluate(async (args) => {
        const [selector, detail] = args;
        const before = document.querySelector(detail).innerText;
        const select = document.querySelector(selector);
        const other = select.value === "climate" ? "recent" : "climate";
        select.value = other;
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 300));
        return {
          other,
          changed: document.querySelector(detail).innerText !== before,
          signal: window.__dashboardReady.baseline,
          search: window.location.search,
          names: document.querySelector(detail).innerText.includes("through")
        };
      }, [baselineSelect, detailSelector]);
      check(switched.signal === switched.other,
        `${label}: the page stayed on ${switched.signal} after choosing ${switched.other}`);
      check(switched.changed,
        `${label}: choosing ${switched.other} did not change the details panel`);
      check(switched.search.includes(`baseline=${switched.other}`),
        `${label}: the chosen period is missing from "${switched.search}"`);
      check(switched.names,
        `${label}: the comparison does not name the years it came from`);
    }

    /* Back to the first reservoir after the logic block's other selections.
     * Where that block did not run, the first reservoir is still selected and
     * its details are still open; clicking it again would announce nothing,
     * because the selection store ignores an unchanged name. */
    if (viewport.logic) {
      if (mobile) {
        // The detail sheet is modal. Close it before exercising another real
        // list click; clicking through its overlay tests an impossible user
        // path and lets programmatic DOM clicks hide the mistake.
        await tab.locator("#detail-sheet-close").click();
        await tab.waitForFunction(
          "!document.querySelector('#detail-sheet')?.hasAttribute('opened')",
          null, { timeout: 5000 });
      }
      await tab.locator(listSelector).first().click();
    }

    const detailHost = tab.locator(detailSelector);
    check(await detailHost.isVisible(), `${label}: the active detail surface is not visible`);
    /* Logic: what the details panel reports, and its CSV file. */
    if (viewport.logic) {
      const detail = (await detailHost.innerText()).trim();
      /* The readings the legacy popup carried. The panel replaced that popup
       * when 5.1 went to the root, and shipped with five of these -- so the
       * reader lost the comparison with a normal year, the two change figures
       * and the history entirely. */
      for (const expected of [firstName, "%", "Stored now", "Reading date", "Measured by",
        "Normal for this week", "History rank",
        "Highest value this year", "Update schedule", "The last 12 months"]) {
        check(detail.includes(expected),
          `${label}: the details panel does not report ${expected}`);
      }
      /* The two change rows, by shape rather than by name. "30 days" is the
       * interval the pipeline asks for and often not the one it gets -- the
       * nearest usable reading is taken within ten days for a daily feed and
       * forty-five for a month-end one -- so the row states the days it
       * actually covers whenever they differ. On the payload this was written
       * against, 77 of 198 reservoirs had a 30-day row covering 31 days. */
      const changeRows = detail.match(/Change in (?:1 year|\d+ days?)/g) ?? [];
      check(changeRows.length === 2,
        `${label}: the details panel reports ${changeRows.length} change rows, expected two`);
      const detailExport = detailHost.locator("[data-export-reservoir]");
      check(await detailExport.count() === 1,
        `${label}: reservoir details have no CSV file control`);
      check(await detailExport.evaluate((element) => {
        const target = element.shadowRoot?.querySelector("button");
        return Boolean(target && target.tabIndex >= 0 && !target.disabled);
      }),
        `${label}: reservoir CSV file control is not keyboard reachable`);
      const [detailDownload] = await Promise.all([
        tab.waitForEvent("download", { timeout: 5000 }),
        detailExport.click()
      ]);
      const detailCsv = await readFile(await detailDownload.path(), "utf8");
      check(detailCsv.includes(firstName) && detailCsv.includes("History month"),
        `${label}: reservoir CSV file does not contain the selected record and history`);
    }
    /*
     * Let the chart finish fitting itself before measuring it.
     *
     * Opening this panel changes the chart host's width, and
     * `viz/responsive.ts` answers a width change by marking the host busy,
     * waiting out one finite deadline (`CHART_RESIZE_DEADLINE_MS`, 100 ms)
     * and redrawing at the new width. Reading inside that window finds
     * exactly what this test used to report as two failures: the old
     * viewBox, because the redraw has not run, and `aria-busy` still true,
     * because it clears when the redraw ends.
     *
     * Neither was a fault. The suite was measuring a chart mid-settle and
     * had no wait at all -- it went unnoticed because a refused hosted layer
     * used to throw earlier in this block, so these lines were skipped on
     * exactly the runs where anything went wrong. The wait is bounded well
     * above the deadline, so a chart that genuinely never settles still
     * fails here.
     */
    await tab.waitForFunction((selector) => {
      const chart = document.querySelector(selector)?.querySelector(".trend-chart");
      return chart?.parentElement?.getAttribute("aria-busy") !== "true";
    }, detailSelector, { timeout: 5000 });
    const history = await tab.evaluate((selector) => {
      const host = document.querySelector(selector);
      const chart = host?.querySelector(".trend-chart");
      const chartHost = chart?.parentElement;
      return {
        bars: host?.querySelectorAll(".trend-chart rect").length ?? 0,
        rows: host?.querySelectorAll(".trend-table tbody tr").length ?? 0,
        // A chart with no accessible name is a picture of numbers that a
        // reader who cannot see it is simply not given.
        chartLabel: chart?.getAttribute("aria-label") ?? "",
        hostWidth: chartHost?.getBoundingClientRect().width ?? 0,
        chartWidth: chart?.getBoundingClientRect().width ?? 0,
        viewBoxWidth: chart?.viewBox.baseVal.width ?? 0,
        busy: chartHost?.getAttribute("aria-busy"),
        // The table is the text alternative, so it has to be reachable
        // rather than merely present in the markup.
        summary: host?.querySelector(".trend-details summary")?.textContent ?? "",
        /* The month labels along the bottom. How many are drawn is decided
         * from the width now, so the assertion is that they clear each other
         * and stay on the canvas -- not that there is any particular number
         * of them. The newest month has to be one of them, because it is the
         * one a reader looks for first. */
        months: (() => {
          if (!chart) return null;
          const labels = [...chart.querySelectorAll("text.trend-axis")]
            .filter((node) => /^[A-Z][a-z]{2} \d\d$/.test((node.textContent || "").trim()));
          const boxes = labels.map((node) => node.getBoundingClientRect())
            .sort((a, b) => a.left - b.left);
          const canvas = chart.getBoundingClientRect();
          let collisions = 0;
          for (let i = 1; i < boxes.length; i += 1) {
            if (boxes[i].left < boxes[i - 1].right - 0.5) collisions += 1;
          }
          return {
            count: labels.length,
            collisions,
            offCanvas: boxes.filter((box) =>
              box.left < canvas.left - 0.5 || box.right > canvas.right + 0.5).length,
            newest: labels[labels.length - 1]?.textContent?.trim() ?? "",
            rows: host?.querySelectorAll(".trend-table tbody tr").length ?? 0
          };
        })()
      };
    }, detailSelector);
    check(history.bars > 0, `${label}: the twelve-month chart drew no bars`);
    check(history.rows > 0, `${label}: the twelve-month table has no rows`);
    check(history.chartLabel.includes(firstName),
      `${label}: the twelve-month chart has no accessible name`);
    check(Math.abs(history.chartWidth - history.hostWidth) <= 1
      && Math.abs(history.viewBoxWidth - history.hostWidth) <= 1,
    `${label}: history is ${history.chartWidth}px in a ${history.hostWidth}px host `
      + `with a ${history.viewBoxWidth}-unit viewBox`);
    check(history.months !== null && history.months.count > 0,
      `${label}: the twelve-month chart labels no month on its axis`);
    check(history.months === null || history.months.collisions === 0,
      `${label}: ${history.months?.collisions} pairs of month labels overlap`);
    check(history.months === null || history.months.offCanvas === 0,
      `${label}: ${history.months?.offCanvas} month labels start outside the chart`);
    check(history.months === null || history.months.count <= history.months.rows,
      `${label}: ${history.months?.count} month labels for `
      + `${history.months?.rows} months of history`);
    check(history.busy !== "true", `${label}: history is still busy after resize`);
    check(history.summary.length > 0,
      `${label}: the twelve-month table has no control to open it`);

    /* The map key, which the 5.1 application shipped without. Generated from
     * the class table, so the count is the assertion that matters: a sixth
     * class added to that table with no legend entry would mean the map
     * draws a colour the key does not explain. */
    const legend = await tab.evaluate(() => ({
      copies: document.querySelectorAll("[data-legend]").length,
      insideMap: Boolean(document.querySelector(".map-stage #storage-map-legend")),
      open: document.querySelector("#storage-map-legend")?.open ?? null,
      entries: document.querySelectorAll("#storage-map-legend .legend-classes li").length,
      colors: [...document.querySelectorAll("#storage-map-legend .legend-classes .legend-swatch")]
        .map((swatch) => getComputedStyle(swatch).backgroundColor),
      notes: document.querySelectorAll("#storage-map-legend .legend-notes li").length
    }));
    check(legend.copies === 1 && legend.insideMap,
      `${label}: the storage key has ${legend.copies} copies or is outside the map`);
    check(legend.open === !mobile,
      `${label}: the map key starts ${legend.open ? "open" : "closed"} at this width`);
    check(legend.entries === 5,
      `${label}: the map key has ${legend.entries} storage classes, not 5`);
    check(legend.notes === 3,
      `${label}: the map key does not explain size, late data and no data`);
    check(new Set(legend.colors).size === 5,
      `${label}: the map key repeats a colour across its classes`);
    /* Opened on a phone, the key is opaque and the scale bar steps aside
     * rather than sitting under it (2026-11-15 review at 360 px). */
    const openKey = await tab.evaluate(async () => {
      const details = document.querySelector("#storage-map-legend");
      const was = details.open;
      details.open = true;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const scale = document.querySelector(".map-stage arcgis-scale-bar");
      const result = {
        background: getComputedStyle(details).backgroundColor,
        scaleHidden: scale ? getComputedStyle(scale).visibility === "hidden" : null,
        narrow: window.matchMedia("(max-width: 38rem)").matches
      };
      details.open = was;
      return result;
    });
    check(!/\/ 0?\.\d|rgba\(.*, 0?\.\d+\)$/.test(openKey.background)
      && (openKey.scaleHidden === null || openKey.scaleHidden === openKey.narrow),
      `${label}: the open map key ${JSON.stringify(openKey)}`);

    const layout = await tab.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom } : null;
      };
      return {
        viewport: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
        // The map's own controls sit in the component's shadow root; the
        // alternative link and the navigation are the light-DOM surfaces
        // that have covered them before.
        navigation: rect("calcite-navigation"),
        stage: rect(".map-stage"),
        startPanel: rect("#start-panel"),
        detailPanel: rect("#detail-panel"),
        legend: rect("#storage-map-legend"),
        /* The SDK pins its attribution strip to the bottom of the view and
           renders it inside the map component's shadow root, where the
           light-DOM `rect` above cannot see it. */
        attribution: (() => {
          const stack = [document];
          while (stack.length) {
            const root = stack.pop();
            const found = root.querySelector(".esri-attribution");
            if (found) {
              const box = found.getBoundingClientRect();
              return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
            }
            for (const node of root.querySelectorAll("*")) {
              if (node.shadowRoot) stack.push(node.shadowRoot);
            }
          }
          return null;
        })(),
        zoom: rect("arcgis-zoom"),
        home: rect("arcgis-home"),
        compass: rect("arcgis-compass"),
        locate: rect("arcgis-locate"),
        basemap: rect("arcgis-expand"),
        fullscreen: rect("arcgis-fullscreen")
      };
    });
    check(layout.scroll <= layout.viewport + 1,
      `${label}: page overflows horizontally (${layout.scroll}px in ${layout.viewport}px)`);

    /* The header lays its contents out in one row and clips what does not
     * fit, so an overflowing header never widens the page -- the check above
     * cannot see this, and did not: at 375px the title, its description and
     * the former full link label came to 446px of content, which put the
     * reservoir details and theme controls fully off screen with nothing to
     * reveal them. Every control in the bar is measured against the viewport. */
    const navControls = await tab.evaluate(() => {
      /* Whatever is actually on the bar at this width. The link buttons
       * swap for the menu below 72rem, so naming a fixed set here would
       * measure a control that is not drawn and report its zero box. Every
       * other control is on the bar at every width, so it is never skipped. */
      const swapped = ["page-menu", "map-link", "overview-link", "precipitation-link", "snow-link", "drought-link", "rivers-link", "lakes-link", "methods-link"]
        .filter((id) => document.getElementById(id)?.checkVisibility());
      const ids = ["brand", "place-search-trigger", ...swapped,
        "controls-toggle", "detail-toggle", "table-toggle", "theme-toggle"];
      return ids.map((id) => {
        const box = document.getElementById(id)?.getBoundingClientRect();
        return {
          id,
          left: box ? Math.round(box.left) : null,
          right: box ? Math.round(box.right) : null,
          width: box ? Math.round(box.width) : 0
        };
      });
    });
    for (const control of navControls) {
      check(control.width > 0, `${label}: the ${control.id} control has no size`);
      check(control.left !== null && control.left >= -1 &&
        control.right !== null && control.right <= layout.viewport + 1,
      `${label}: the ${control.id} control sits at ${control.left}-${control.right}, ` +
      `outside the ${layout.viewport}px viewport`);
    }

    /* The analysis controls have to come before the reservoir list, which
     * scrolls inside its own box: a control behind a nested scroller is a
     * control most readers never find. Asserted as document order rather
     * than as screen position, because by this point the tests above have
     * driven the slider and the list and the panel has scrolled -- position
     * would be measuring the test, not the layout. */
    const controlsBeforeList = await tab.evaluate((selector) => {
      const filters = document.querySelector(`${selector} .filters`);
      const list = document.querySelector(`${selector} .reservoir-list`);
      if (!filters || !list) return null;
      return Boolean(
        filters.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
    }, controls);
    check(controlsBeforeList === true,
      `${label}: the analysis controls are not before the reservoir list`);
    /* The table under the map.
     *
     * Its rows are the filter's answer rendered a third way, beside the map
     * effect and the panel's sentence, so the assertion that matters is that
     * all three agree -- a table quietly listing a different set from the
     * circles above it is the failure this exists to catch. The export
     * button writes the same array the rows were drawn from, so a count that
     * agrees here is a file that agrees too. */
    const table = await tab.evaluate(async () => {
      const closedRows = document.querySelectorAll(".reservoir-table tbody tr").length;
      const startedClosed = document.getElementById("table-row").collapsed === true;
      document.getElementById("table-toggle").click();
      await new Promise((resolve) => { setTimeout(resolve, 500); });

      const heading = (index) =>
        document.querySelectorAll(".reservoir-table thead th")[index];
      const names = () => [...document.querySelectorAll(".reservoir-table tbody tr")]
        .map((row) => row.dataset.reservoir);
      const before = names();
      // The second column is Full; two presses take it to descending.
      heading(1).querySelector(".table-sort").click();
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      heading(1).querySelector(".table-sort").click();
      await new Promise((resolve) => { setTimeout(resolve, 200); });

      const tools = document.querySelector(".table-tools");
      const scroller = document.querySelector(".table-scroll");
      return {
        startedClosed,
        closedRows,
        openRows: names().length,
        reordered: names().join("|") !== before.join("|"),
        ariaSort: heading(1).getAttribute("aria-sort"),
        unsortedAria: heading(0).getAttribute("aria-sort"),
        sortInUrl: /sort=percent-desc/.test(window.location.search),
        openInUrl: /table=open/.test(window.location.search),
        toolsBeforeRows: Boolean(tools && scroller &&
          (tools.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING)),
        // The scroller owns the sideways overflow; the page may not have any.
        scrollerScrolls: scroller ? scroller.scrollWidth >= scroller.clientWidth : false,
        ready: {
          rows: window.__dashboardReady.tableRows,
          shown: window.__dashboardReady.shown,
          sort: window.__dashboardReady.tableSort,
          open: window.__dashboardReady.tableOpen
        }
      };
    });
    check(table.startedClosed,
      `${label}: the table under the map is open before the reader asks for it`);
    check(table.closedRows === 0 || table.openRows === table.closedRows,
      `${label}: the table changed its rows when it was opened`);
    check(table.openRows === table.ready.rows,
      `${label}: the table drew ${table.openRows} rows and reports ${table.ready.rows}`);
    check(table.ready.rows === table.ready.shown,
      `${label}: the table holds ${table.ready.rows} reservoirs while the map ` +
      `effect includes ${table.ready.shown} -- two answers to one filter`);
    check(table.ready.open === true,
      `${label}: the header control did not open the table`);
    check(table.reordered, `${label}: sorting the Full column did not reorder the table`);
    check(table.ariaSort === "descending",
      `${label}: the sorted column announces ${table.ariaSort}, not descending`);
    check(table.unsortedAria === "none",
      `${label}: an unsorted column does not announce that it can be sorted`);
    check(table.sortInUrl && table.openInUrl,
      `${label}: the table's order and open state are missing from a shareable link`);
    /* The rows scroll inside their own box, so a control placed after them
     * sits behind a nested scroller -- the trap the analysis controls were
     * moved out of above the reservoir list. */
    check(table.toolsBeforeRows,
      `${label}: the table's export control is behind the row scroller`);
    if (viewport.name === "desktop") {
      const geoJsonButton = tab.locator('[data-table="geojson"]').first();
      check(await geoJsonButton.count() === 1,
        `${label}: the reservoir table has no GeoJSON control`);
      const [geoJsonDownload] = await Promise.all([
        tab.waitForEvent("download", { timeout: 5000 }),
        geoJsonButton.click()
      ]);
      const collection = JSON.parse(
        await readFile(await geoJsonDownload.path(), "utf8"));
      check(collection.type === "FeatureCollection"
        && collection.features.length === table.openRows,
      `${label}: GeoJSON holds ${collection.features?.length} points for `
        + `${table.openRows} visible table rows`);
      check(collection.features.every((feature) =>
        feature.geometry?.type === "Point"
        && feature.geometry.coordinates?.length === 2),
      `${label}: the reservoir GeoJSON contains a non-point feature`);
    }

    /* The split between the map and this row.
     *
     * The separator is the component's own, so what is checked is that it is
     * there, that it is reachable and described, and that moving it actually
     * moves the row -- the parts that would go silently missing if the
     * `resizable` attribute were dropped or the panel's display mode changed.
     * The keyboard path is the one exercised because it is the only one that
     * works without a compositing render loop. */
    const split = await tab.evaluate(async () => {
      const row = document.getElementById("table-row");
      const separator = row.shadowRoot?.querySelector('[role="separator"]');
      if (!separator) return { present: false };
      const before = row.getBoundingClientRect().height;
      separator.focus();
      for (let press = 0; press < 8; press += 1) {
        separator.dispatchEvent(new KeyboardEvent("keydown",
          { key: "ArrowUp", bubbles: true, composed: true }));
        await new Promise((resolve) => { setTimeout(resolve, 60); });
      }
      separator.dispatchEvent(new KeyboardEvent("keyup",
        { key: "ArrowUp", bubbles: true, composed: true }));
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      return {
        present: true,
        named: Boolean(separator.ariaLabel),
        focusable: separator.tabIndex >= 0,
        orientation: separator.ariaOrientation,
        before: Math.round(before),
        after: Math.round(row.getBoundingClientRect().height),
        stored: window.localStorage.getItem("utah-reservoir-dashboard-split")
      };
    });
    check(split.present, `${label}: the table row has no resize separator`);
    if (split.present) {
      check(split.named && split.focusable,
        `${label}: the resize separator is not named or not reachable by keyboard`);
      check(split.after > split.before,
        `${label}: the keyboard did not move the split (${split.before} to ${split.after})`);
      /* Remembered as a share of the window, never as pixels -- a position
       * from one screen has to mean the same share of another. */
      check(split.stored !== null && Number(split.stored) > 0 && Number(split.stored) < 1,
        `${label}: the split was stored as "${split.stored}"`);
    }

    const afterTable = await tab.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    check(afterTable.scroll <= afterTable.viewport + 1,
      `${label}: the open table widens the page ` +
      `(${afterTable.scroll}px in ${afterTable.viewport}px)`);

    /* Phase 4's ranking chart, in the same row. It is built from the same
     * rows the table renders, so the assertion that matters is the count:
     * every reservoir the filter matches that has a readable percentage,
     * and only those -- a chart ranking unknowns at zero would invent a
     * drought. Opening the row is what builds it, so this waits on the
     * readiness field the render writes last. */
    await tab.waitForFunction(() => window.__dashboardReady.rankingBars > 0, null, { timeout: 60000 });
    const ranking = await tab.evaluate(() => {
      const chart = document.querySelector('[data-ranking="host"] arcgis-chart');
      return {
        bars: window.__dashboardReady.rankingBars,
        shown: window.__dashboardReady.shown,
        busy: document.querySelector('[data-ranking="host"]')?.getAttribute("aria-busy"),
        chartLabel: chart?.aria?.label ?? "",
        caption: document.querySelector('[data-ranking="caption"]')?.textContent ?? "",
        marks: [...(chart?.shadowRoot?.querySelectorAll("svg rect, svg path") ?? [])]
          .filter((node) => node.getBoundingClientRect().width > 3).length,
        /* The chart's box and the table's box, which must not overlap: the
         * chart's scroller was once painted straight through the table
         * region below it, because the grid holding both was allowed to
         * shrink beneath its content. Scroll positions do not move these --
         * both rects are the boxes themselves, not their contents. */
        overlap: (() => {
          const a = document.querySelector(".ranking-scroll")?.getBoundingClientRect();
          const b = document.querySelector(".table-scroll")?.getBoundingClientRect();
          if (!a || !b) return null;
          return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
            Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        })(),
        viewport: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth
      };
    });
    check(ranking.bars === expectedRanked,
      `${label}: the ranking chart holds ${ranking.bars} bars, expected ${expectedRanked}`);
    check(ranking.bars <= ranking.shown,
      `${label}: the ranking chart holds more bars (${ranking.bars}) than the filter ` +
      `matches (${ranking.shown})`);
    check(ranking.busy === "false",
      `${label}: the ranking chart still reports itself as loading after it drew`);
    check(ranking.chartLabel.length > 0,
      `${label}: the ranking chart has no accessible name`);
    check(ranking.caption.includes(String(ranking.bars)),
      `${label}: the ranking caption does not say how many reservoirs are ranked`);
    check(ranking.marks > 0, `${label}: the ranking chart drew no marks`);
    check(ranking.overlap === 0,
      `${label}: the ranking chart's box overlaps the table's by ${ranking.overlap}pxÂ²`);
    check(ranking.scroll <= ranking.viewport + 1,
      `${label}: the ranking chart widens the page ` +
      `(${ranking.scroll}px in ${ranking.viewport}px)`);

    await tab.evaluate(async () => {
      document.getElementById("table-close").click();
      await new Promise((resolve) => { setTimeout(resolve, 300); });
    });

    /* The map key must not sit on the attribution.
     *
     * Both are pinned to the bottom of the same stage -- the key by this
     * project, the strip by the SDK -- so a key inset measured from the stage
     * alone lands on top of it. At half a rem the key covered the upper half
     * of "Esri | GEBCO | Garmin | NaturalVue" at every width, which no
     * headless screenshot could show and no other assertion here looked at.
     * Geometry is readable even where the canvas is blank, so this check runs
     * everywhere the suite does. Attribution a reader cannot read is
     * attribution the map does not carry. */
    const boxesOverlap = (a, b) => Boolean(a && b &&
      Math.max(a.left, b.left) < Math.min(a.right, b.right) &&
      Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom));
    check(layout.attribution !== null, `${label}: the map draws no attribution strip`);
    check(!boxesOverlap(layout.legend, layout.attribution),
      `${label}: the map key covers the map's attribution`);

    check(layout.navigation && layout.navigation.right <= layout.viewport + 1,
      `${label}: the navigation is clipped`);
    for (const [control, box] of [["Zoom", layout.zoom], ["Home", layout.home],
      ["Compass", layout.compass], ["Locate", layout.locate],
      ["Map background", layout.basemap], ["Fullscreen", layout.fullscreen]]) {
      check(box && box.left >= 0 && box.right <= layout.viewport + 1 &&
        box.top >= (layout.navigation?.bottom ?? 0) && box.bottom <= viewport.height + 1,
      `${label}: the ${control} map control is clipped or covered by navigation`);
    }
    if (!mobile) {
      const overlaps = (a, b) => Boolean(a && b &&
        Math.max(a.left, b.left) < Math.min(a.right, b.right) &&
        Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom));
      for (const [control, box] of [["Zoom", layout.zoom], ["Home", layout.home],
        ["Compass", layout.compass], ["Locate", layout.locate],
        ["Map background", layout.basemap], ["Fullscreen", layout.fullscreen],
        ["Map key", layout.legend]]) {
        check(!overlaps(box, layout.startPanel) && !overlaps(box, layout.detailPanel),
          `${label}: the ${control} is behind an open shell panel`);
      }
    }

    if (mobile) {
      await tab.locator("#detail-sheet-close").click();
      await tab.waitForFunction(
        "!document.querySelector('#detail-sheet')?.hasAttribute('opened')",
        null, { timeout: 5000 });
      // The application restores focus on the next animation frame so it
      // runs after Calcite's own close lifecycle has finished.
      await tab.waitForFunction(
        "document.activeElement?.matches(" +
          "'#start-sheet .list-btn[aria-pressed=\"true\"]') === true",
        null, { timeout: 5000 });
    }

    /* Last, on a settled page: every control is wired, every table is
     * filled, and the shadow roots have rendered their real controls. */
    checkLabelFonts(check, label, labelFonts);
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/modern-${viewport.name}.png`, fullPage: false });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
    await tab.screenshot({ path: `screenshots/modern-${viewport.name}-failure.png` }).catch(() => {});
  }

  /* After the block, not inside it: a hosted layer has a deadline to fail
   * in, and asking before that deadline has passed only ever proves the
   * request had not given up yet. */
  checkSurvivedHostedOutage(check, label, hostedOutage,
    await tab.evaluate(() => window.__dashboardReady !== undefined)
      .catch(() => false));

  for (const err of errors) {
    console.log("  ERROR", err);
    failures.push(`${label}: ${err}`);
  }
  await context.close();
}

for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  /* One vendor teardown race is accepted here, like AXE_EXCEPTIONS and for
   * the same reason. `mountChart` stops waiting for
   * `arcgisRenderingComplete` after a deadline because the event has been
   * observed never to arrive, so a filter change can replace a chart the
   * SDK is still measuring -- and the disposed component's pending
   * callback then reads getComputedStyle of an element it no longer has.
   * The chart is already off the page when it fires, nothing a reader can
   * see is affected, and the component exposes no dispose to cancel the
   * callback with. Only this exact message is excepted; any other uncaught
   * error still fails the run. */
  const CHART_TEARDOWN_ERROR = "Failed to execute 'getComputedStyle' on " +
    "'Window': parameter 1 is not of type 'Element'.";
  tab.on("pageerror", (err) => {
    if (err.message.includes(CHART_TEARDOWN_ERROR)) return;
    errors.push(`uncaught: ${err.message}`);
  });
  const labelFonts = watchLabelFonts(tab);
  const hostedOutage = watchConsoleErrors(tab, errors, /favicon/i);
  const label = `ArcGIS data workspace (${viewport.name})`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}overview.html`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    const CHART_HOSTS = ["#capacity-chart", "#watershed-chart", "#trend-chart",
      "#normal-chart", "#distribution-chart", "#spread-chart"];
    /* Five of the six are the charts SDK. The spread chart is hand-built SVG
     * since ADR-075, because the SDK could not give a box plot one colour per
     * box; it is checked on its own further down. */
    const SDK_CHART_HOSTS = CHART_HOSTS.filter((host) => host !== "#spread-chart");
    /* A real function, not a string. Playwright evaluates a string as an
       expression, so an arrow-function source text evaluates to a Function
       object -- which is truthy, so the wait returned at once and the next
       line read `undefined.lakePowellExcluded`. */
    await tab.waitForFunction(
      (expected) => window.__overviewReady?.charts === expected, CHART_HOSTS.length,
      { timeout: 120000 });
    /* Off-screen charts wait until they are near; at load, only those near
     * the screen draw. */
    const atLoad = await tab.evaluate(() => window.__overviewReady);
    console.log("  charts at load:", JSON.stringify({
      drawn: atLoad.chartsDrawn, deferred: atLoad.chartsDeferred, pending: atLoad.chartsPending }));
    await drawEveryChart(tab, check, label, CHART_HOSTS);
    const overviewReady = await tab.evaluate(() => window.__overviewReady);
    /* Every chart drew, as the page itself judged it: an SDK chart counts
     * only once its drawing surface exists (`mountChart`). 1.1.0 shipped
     * five charts with no marks while `charts` above still read six. */
    check(overviewReady.chartsDrawn === CHART_HOSTS.length && overviewReady.chartsFailed === 0,
      `${label}: ${overviewReady.chartsDrawn} of ${CHART_HOSTS.length} charts drew, ` +
        `${overviewReady.chartsFailed} failed`);
    /* Every large number names its unit, and the scatter's guide carries no
     * label: the SDK draws it at the line's right end with no offset, over
     * the biggest reservoirs' dots, so text is kept off the plot instead. */
    const unitsAndGuide = await tab.evaluate(() => ({
      change: document.querySelector('[data-kpi="change"]')?.textContent ?? "",
      volume: document.querySelector('[data-kpi="volume"]')?.textContent ?? "",
      guideLabel: document.querySelector("#normal-chart arcgis-chart")?.model?.getGuideLabelText(0, "y")
    }));
    check(/acre-feet/i.test(unitsAndGuide.change) && /acre-feet/i.test(unitsAndGuide.volume),
      `${label}: a storage figure has no unit (${JSON.stringify(unitsAndGuide)})`);
    check(unitsAndGuide.guideLabel === "",
      `${label}: the scatter's guide line carries the label "${unitsAndGuide.guideLabel}" over its marks`);
    check(overviewReady.lakePowellExcluded === false,
      `${label}: readiness signal reports Lake Powell out of the opening scope`);
    check(await tab.locator("arcgis-chart").count() === SDK_CHART_HOSTS.length,
      `${label}: ${await tab.locator("arcgis-chart").count()} of ${SDK_CHART_HOSTS.length} charts rendered`);
    check(await tab.locator("arcgis-charts-action-bar").count() === 0,
      `${label}: an empty collapsible chart rail is still rendered`);

    /* The phone opens on the summary instead of several long supporting panels. Each
     * disclosure must still reveal its complete content before the rest of
     * this test drives the controls. Desktop keeps all three areas open and
     * does not expose phone-only buttons. */
    const mobileDisclosures = await tab.evaluate(() => ({
      weeklyHeight: document.querySelector("#weekly-summary")?.getBoundingClientRect().height ?? 0,
      filterHeight: document.querySelector(".mobile-filterbar")?.getBoundingClientRect().height ?? 0,
      settingsHeight: document.querySelector(".chart-settings")?.getBoundingClientRect().height ?? 0,
      buttons: ["weekly-toggle", "overview-filter-toggle", "chart-settings-toggle",
        "overview-table-toggle"].map((id) => ({
        id,
        display: getComputedStyle(document.getElementById(id)).display,
        expanded: document.getElementById(id)?.getAttribute("aria-expanded")
      })),
      content: ["weekly-sections", "overview-filter-controls", "chart-settings-controls",
        "overview-table-scroll"]
        .map((id) => getComputedStyle(document.getElementById(id)).display)
    }));
    if (viewport.width <= 672) {
      check(mobileDisclosures.buttons.every((button) => button.display !== "none"
        && button.expanded === "false"),
      `${label}: phone disclosures do not start closed`);
      check(mobileDisclosures.content.every((display) => display === "none"),
        `${label}: a phone disclosure still shows its long content`);
      check(mobileDisclosures.weeklyHeight < 220
        && mobileDisclosures.filterHeight < 120
        && mobileDisclosures.settingsHeight < 180,
      `${label}: compact cards are ${mobileDisclosures.weeklyHeight}px, ` +
        `${mobileDisclosures.filterHeight}px and ${mobileDisclosures.settingsHeight}px tall`);
      for (const id of ["weekly-toggle", "overview-filter-toggle", "chart-settings-toggle",
        "overview-table-toggle"]) {
        await tab.locator(`#${id}`).click();
      }
      const opened = await tab.evaluate(() => ({
        buttons: ["weekly-toggle", "overview-filter-toggle", "chart-settings-toggle",
          "overview-table-toggle"]
          .map((id) => document.getElementById(id)?.getAttribute("aria-expanded")),
        content: ["weekly-sections", "overview-filter-controls", "chart-settings-controls",
          "overview-table-scroll"]
          .map((id) => getComputedStyle(document.getElementById(id)).display)
      }));
      check(opened.buttons.every((expanded) => expanded === "true")
        && opened.content.every((display) => display !== "none"),
      `${label}: a phone disclosure did not reveal its content`);
      /* The filter and chart controls stay open for the interactions below;
       * the digest can return to its compact state. */
      await tab.locator("#weekly-toggle").click();
    } else {
      check(mobileDisclosures.buttons.every((button) => button.display === "none")
        && mobileDisclosures.content.every((display) => display !== "none"),
      `${label}: desktop hides content or shows a phone disclosure button`);
    }
    const chartSettings = await tab.evaluate(() => {
      const row = document.querySelector(".chart-settings");
      const grid = document.querySelector(".overview-chart-grid");
      return {
        rows: document.querySelectorAll(".chart-settings").length,
        controls: row?.querySelectorAll("select").length ?? 0,
        insideFirstCard: document.querySelector(".overview-chart-grid .overview-card select") !== null,
        beforeCharts: Boolean(row && grid && (row.compareDocumentPosition(grid)
          & Node.DOCUMENT_POSITION_FOLLOWING)),
        copy: row?.textContent ?? ""
      };
    });
    check(chartSettings.rows === 1 && chartSettings.controls === 3,
      `${label}: chart display settings are not in one three-control row`);
    check(chartSettings.insideFirstCard === false && chartSettings.beforeCharts === true,
      `${label}: chart display settings still read as part of the first chart`);
    check(chartSettings.copy.includes("filters above change every chart")
      && chartSettings.copy.includes("Storage charts measure")
      && chartSettings.copy.includes("Largest reservoirs"),
    `${label}: chart setting scope is not explained`);

    /* One legend on the histogram, under the x-axis, carrying the numbers.
     * The SDK draws its own rail inside the plot on the right, and with this
     * key added underneath and the rail left on, the card had two legends --
     * the names in both and the values in only the one a reader reaches
     * last. */
    const histogramKey = await tab.evaluate(() => {
      const node = document.querySelector("#distribution-chart arcgis-chart");
      return {
        sdkLegend: node?.model?.config?.legend?.visible ?? null,
        lines: [...document.querySelectorAll("#distribution-key li")]
          .map((item) => item.textContent.trim()),
        swatches: document.querySelectorAll("#distribution-key .overlay-key-line").length,
        keys: document.querySelectorAll(".overview-card .overlay-key").length
      };
    });
    check(histogramKey.sdkLegend === false,
      `${label}: the histogram still draws the SDK's own legend beside the key`);
    check(histogramKey.keys === 1,
      `${label}: ${histogramKey.keys} overlay keys are on the page, expected one`);
    /* Three lines: a mean and a median the chart draws, and a middle half it
     * states. The SDK's standard-deviation band and fitted normal curve are
     * off -- both describe a sample from one homogeneous population, and
     * these reservoirs differ by size, purpose and operating rules. */
    check(histogramKey.lines.length === 3 && histogramKey.swatches === 3,
      `${label}: the histogram key names ${histogramKey.lines.length} of its three lines`);
    /* The values, not just the names: they are what the SDK's rail carried
     * and what moving the key would otherwise have dropped. Matched by shape
     * rather than by number, so the morning refresh cannot turn this red. */
    check(/^Mean \d+\.\d%$/.test(histogramKey.lines[0] ?? ""),
      `${label}: the key's mean reads "${histogramKey.lines[0]}"`);
    check(/^Middle value \d+\.\d%$/.test(histogramKey.lines[1] ?? ""),
      `${label}: the key's middle value reads "${histogramKey.lines[1]}"`);
    check(/^Middle half \d+\.\d% to \d+\.\d%$/.test(histogramKey.lines[2] ?? ""),
      `${label}: the key's middle half reads "${histogramKey.lines[2]}"`);

    /* The disclosures above moved the charts and may have asked for a
     * redraw while they were far off; a chart draws when it is near
     * (ADR-132), so the ones read below are brought near first. */
    await drawEveryChart(tab, check, `${label}, after the disclosures`, CHART_HOSTS);
    const rankedChart = await tab.locator("#capacity-chart arcgis-chart").evaluate((chart) => ({
      sort: chart.model?.getSortOrder(),
      categoryFormat: chart.model?.getAxisValueFormat(0),
      order: [...(chart.model?.orderByList ?? [])],
      source: chart.layer?.source?.toArray()
        ?.map((graphic) => graphic.attributes?.label) ?? []
    }));
    check(rankedChart.sort === "customSort",
      `${label}: the reservoir chart overrides the selected rank with ${rankedChart.sort}`);
    check(JSON.stringify(rankedChart.order) === JSON.stringify(rankedChart.source),
      `${label}: the reservoir chart did not preserve its selected rank`);
    check(rankedChart.categoryFormat?.type === "category"
      && rankedChart.categoryFormat?.characterLimit === null,
    `${label}: the reservoir chart still shortens category names`);

    /* A reservoir is one route into the map, from both exact-value surfaces:
     * the table exposes real anchors (copyable and openable in a new tab),
     * and the chart carries the same canonical labels into its selection
     * handler. Shared names are qualified before either surface sees them. */
    const storageMapLinks = await tab.evaluate(() => {
      const links = [...document.querySelectorAll("#reservoir-rows .overview-reservoir-link")];
      const table = links.map((link) => ({
        text: link.textContent?.trim() ?? "",
        reservoir: new URL(link.href).searchParams.get("reservoir"),
        path: new URL(link.href).pathname
      }));
      const chart = document.querySelector("#capacity-chart arcgis-chart");
      const chartLabels = chart?.layer?.source?.toArray()
        ?.map((graphic) => String(graphic.attributes?.label ?? "")) ?? [];
      return { table, chartLabels };
    });
    check(storageMapLinks.table.length === expectedReservoirs,
      `${label}: ${storageMapLinks.table.length} of ${expectedReservoirs} table rows link to the map`);
    check(storageMapLinks.table.every((link) =>
      link.path.endsWith("/") && link.reservoir === link.text),
    `${label}: a reservoir table link is not a canonical storage-map deep link`);
    const tableLinkLabels = new Set(storageMapLinks.table.map((link) => link.text));
    check(storageMapLinks.chartLabels.every((name) => tableLinkLabels.has(name)),
      `${label}: a ranked-chart reservoir has no matching storage-map link`);

    /* The category charts carry many more names than the trend, scatter and
     * histogram. Their hosts grow with those names, and the box plot turns
     * sideways so every category reads as a row instead of a clipped,
     * diagonal fragment. The count comes from each chart's own source, not
     * from today's payload. */
    const categoryCharts = await tab.evaluate(() =>
      ["capacity-chart", "watershed-chart"].map((id) => {
        const host = document.getElementById(id);
        const chart = host?.querySelector("arcgis-chart");
        const source = chart?.layer?.source?.toArray() ?? [];
        const categories = new Set(source.map((graphic) => graphic.attributes?.label));
        return {
          id,
          expectedRows: categories.size,
          rows: Number(host?.style.getPropertyValue("--chart-category-count") ?? 0),
          height: host?.getBoundingClientRect().height ?? 0,
          format: chart?.model?.getAxisValueFormat(0),
          rotated: chart?.model?.rotatedState
        };
      }));
    for (const chart of categoryCharts) {
      check(chart.rows === chart.expectedRows && chart.rows > 0,
        `${label}: #${chart.id} sized for ${chart.rows} of ${chart.expectedRows} categories`);
      check(chart.height >= chart.rows * 16,
        `${label}: #${chart.id} gives ${chart.height}px to ${chart.rows} category rows`);
      check(chart.format?.type === "category" && chart.format?.characterLimit === null,
        `${label}: #${chart.id} still shortens category names`);
      check(chart.rotated === true,
        `${label}: #${chart.id} does not put categories into readable rows`);
    }
    for (const host of ["#capacity-chart", "#trend-chart", "#normal-chart",
      "#distribution-chart"]) {
      check(await tab.locator(`${host} arcgis-chart`).evaluate((chart) =>
        typeof chart.tooltipFormatter === "function"),
      `${label}: ${host} has no arranged pointer summary`);
    }

    /* The bar and trend charts draw into SVG; the scatterplot and the
     * histogram draw into a 2D canvas, which headless Chromium does paint
     * (measured 2026-10-24: the histogram's canvas holds its teal bars),
     * unlike the map's WebGL canvas. Whether each chart drew is the page's
     * own `chartsDrawn`, checked where readiness is first read above. */
    /* The spread chart, on its own terms. It is hand-built SVG (ADR-075) and
     * the properties worth holding are the ones the SDK version could not
     * deliver: one colour per box, taken from the class table, and a row per
     * drainage area with its whole name in it. */
    const spread = await tab.evaluate(() => {
      const host = document.getElementById("spread-chart");
      const boxes = [...(host?.querySelectorAll(".spread-box") ?? [])];
      const names = [...(host?.querySelectorAll(".spread-name") ?? [])]
        .map((node) => node.textContent ?? "");
      return {
        rows: host?.querySelectorAll(".spread-row").length ?? 0,
        fills: boxes.map((node) => node.getAttribute("fill")),
        widest: boxes.reduce(
          (most, node) => Math.max(most, node.getBoundingClientRect().width), 0),
        truncated: names.filter((name) => name.endsWith("…")).length,
        longest: names.reduce((most, name) => Math.max(most, name.length), 0),
        /* Measured, not counted. A name is right-anchored against a lane, so
         * one too wide for that lane is not shortened -- it keeps every
         * character and starts to the left of the canvas, where the first
         * word simply is not drawn. The two string checks above cannot see
         * that, and did not: eight western names ran off this chart's left
         * edge while both of them passed. */
        offCanvas: (() => {
          const svg = host?.querySelector("svg");
          if (!svg) return 0;
          const edge = svg.getBoundingClientRect().left;
          return [...(host?.querySelectorAll(".spread-name") ?? [])]
            .filter((node) => node.getBoundingClientRect().left < edge - 0.5).length;
        })(),
        busy: host?.getAttribute("aria-busy"),
        hostWidth: host?.getBoundingClientRect().width ?? 0,
        svgWidth: host?.querySelector("svg")?.getBoundingClientRect().width ?? 0,
        viewBoxWidth: host?.querySelector("svg")?.viewBox.baseVal.width ?? 0
      };
    });
    check(spread.rows > 1, `${label}: #spread-chart drew ${spread.rows} rows`);
    check(spread.widest > 3, `${label}: #spread-chart drew no boxes`);
    /* The whole reason this chart left the SDK. A box plot there is one
     * series however many categories it has, and every colour API is per
     * series, so every box came out the same colour whatever renderer it was
     * given. More than one distinct fill here is the fix, asserted. */
    check(new Set(spread.fills).size > 1,
      `${label}: #spread-chart drew every box in one colour (${spread.fills.length} boxes, `
      + `${new Set(spread.fills).size} colour)`);
    check(spread.truncated === 0,
      `${label}: #spread-chart shortened ${spread.truncated} area names`);
    check(spread.longest > 12,
      `${label}: #spread-chart names look clipped, longest is ${spread.longest} characters`);
    check(spread.offCanvas === 0,
      `${label}: #spread-chart draws ${spread.offCanvas} area names off its left edge`);
    check(spread.busy === "false", `${label}: #spread-chart still reports itself busy`);
    check(Math.abs(spread.svgWidth - spread.hostWidth) <= 1
      && Math.abs(spread.viewBoxWidth - spread.hostWidth) <= 1,
    `${label}: #spread-chart is ${spread.svgWidth}px in a ${spread.hostWidth}px host `
      + `with a ${spread.viewBoxWidth}-unit viewBox`);

    const svgCharts = ["#capacity-chart", "#watershed-chart", "#trend-chart"];
    for (const host of svgCharts) {
      check(await tab.locator(`${host} arcgis-chart`).evaluate((chart) =>
        [...(chart.shadowRoot?.querySelectorAll("svg rect, svg path, svg circle") ?? [])]
          .some((node) => node.getBoundingClientRect().width > 3)),
      `${label}: ${host} drew no marks`);
    }
    const computed = await tab.evaluate(async (hosts) => {
      const out = {};
      await Promise.all(hosts.map((host) => new Promise((resolve) => {
        const chart = document.querySelector(`${host} arcgis-chart`);
        if (!chart) { out[host] = null; resolve(); return; }
        const done = setTimeout(() => { out[host] = out[host] ?? "no event"; resolve(); }, 20000);
        chart.addEventListener("arcgisDataProcessComplete", (event) => {
          out[host] = event.detail?.chartData ?? "empty";
          clearTimeout(done);
          resolve();
        }, { once: true });
        void chart.refresh();
      })));
      const trend = out["#trend-chart"];
      return {
        histogramBins: Array.isArray(out["#distribution-chart"]?.bins)
          ? out["#distribution-chart"].bins.length : 0,
        histogramMean: out["#distribution-chart"]?.mean ?? null,
        scatterPoints: Array.isArray(out["#normal-chart"]?.dataItems)
          ? out["#normal-chart"].dataItems.length : 0,
        /* The months the line is actually drawn from, in the order the SDK
           will draw them. Read here rather than off the axis: the tick
           labels are <p> elements scattered through a shadow tree with a
           hidden readout among them carrying the same text, so scraping
           them measured the tooltip as if it were a tick. */
        trendMonths: Array.isArray(trend?.dataItems)
          ? trend.dataItems.map((item) => item.month_label ?? item.x ?? null)
          : []
      };
    }, ["#distribution-chart", "#normal-chart", "#trend-chart"]);
    check(computed.histogramBins > 0,
      `${label}: the distribution chart computed no bins`);
    check(typeof computed.histogramMean === "number" && computed.histogramMean > 0,
      `${label}: the distribution chart computed no mean`);
    check(computed.scatterPoints > 0,
      `${label}: the storage-against-normal chart computed no points`);

    check(await tab.locator("#reservoir-rows tr").count() === expectedReservoirs,
      `${label}: table does not match the map scope`);
    /* Matched on the reservoir cell, not on the whole table's text. Five
     * reservoirs sit in the drainage area called "Lower Colorado-Lake Mead"
     * and print its name in their second column, so a substring search over
     * `innerText` answers "Lake Mead" whether or not the reservoir is
     * there -- which is a test that cannot fail. */
    const namedRows = (rows, name) => rows
      .map((row) => row.split("\t")[0]?.trim())
      .filter((cell) => cell === name).length;
    const openingRows = (await tab.locator("#reservoir-rows").innerText()).split("\n");
    check(namedRows(openingRows, "Lake Powell") === 1,
      `${label}: Lake Powell is missing from the default overview table`);
    /* ADR-134 and ruling R2: the place total always names its coverage. */
    const sinceLowNote = (await tab.locator('[data-kpi="since-low-note"]').innerText()).trim();
    check(/for \d+ of \d+ daily reservoirs$/.test(sinceLowNote),
      `${label}: the gain since the low does not say how many daily reservoirs it holds `
      + `("${sinceLowNote}")`);
    const overviewExport = tab.locator("#download-overview-csv");
    check(await overviewExport.count() === 1,
      `${label}: filtered overview has no CSV file control`);
    check(await overviewExport.evaluate((element) => {
      const target = element.shadowRoot?.querySelector("button");
      return Boolean(target && target.tabIndex >= 0 && !target.disabled);
    }),
      `${label}: filtered overview CSV file control is not keyboard reachable`);
    // A chart host that finished drawing must stop announcing itself busy.
    for (const host of CHART_HOSTS) {
      check(await tab.getAttribute(host, "aria-busy") === "false",
        `${label}: ${host} still reports itself as loading`);
    }
    for (const host of SDK_CHART_HOSTS) {
      check(await tab.locator(`${host} arcgis-chart`)
        .evaluate((chart) => Boolean(chart.aria?.label)),
      `${label}: ${host} has no accessible name`);
    }
    /* The spread chart names itself on its own root, because it is an SVG
     * rather than a component with an `aria` property. */
    check(await tab.locator("#spread-chart svg")
      .evaluate((svg) => Boolean(svg.getAttribute("aria-label"))),
    `${label}: #spread-chart has no accessible name`);

    /* The month axis, which sorted alphabetically twice before it sorted by
     * time: first as month names, then as year-plus-abbreviation. The
     * labels are the payload's own month keys, so ascending text order is
     * chronological order -- and this asserts the order the line is drawn
     * in rather than the label format, because the format is only the
     * means. */
    check(computed.trendMonths.length > 1,
      `${label}: the trend chart drew no months`);
    check(computed.trendMonths.every((month) => /^\d{4}-\d{2}$/.test(String(month))),
      `${label}: the trend chart months are not month keys: ` +
      `${computed.trendMonths.join(", ")}`);
    check(JSON.stringify(computed.trendMonths)
      === JSON.stringify([...computed.trendMonths].sort()),
    `${label}: the trend chart months are out of order: ${computed.trendMonths.join(", ")}`);
    /* Twelve at most. Each reservoir carries twelve months, but a late
       reservoir's window is older, so the union across the set can span
       fifteen -- and this chart's title says "the last 12 months". */
    check(computed.trendMonths.length <= 12,
      `${label}: the trend chart draws ${computed.trendMonths.length} months ` +
      "under a twelve-month title");

    /* The scatter summary names its reservoir and drainage area. The SDK
       queries the scatter layer for numeric fields and the renderer's field
       only, so the drainage-area string never arrives in `dataContext`; the
       formatter has to find it another way. This hands the formatter what
       the SDK actually passes -- the plotted values and a context without
       `watershed` -- and expects the drainage area named anyway. */
    const scatterTooltip = await tab.locator("#normal-chart arcgis-chart")
      .evaluate((chart) => {
        const graphic = chart.layer?.source?.toArray()?.[0];
        if (!graphic || typeof chart.tooltipFormatter !== "function") return null;
        const point = graphic.attributes;
        return {
          expectedName: point.label,
          expectedArea: point.watershed,
          summary: chart.tooltipFormatter(
            point.normal_af, point.percent_of_normal, undefined, {
              ObjectID: point.ObjectID,
              normal_af: point.normal_af,
              percent_of_normal: point.percent_of_normal,
              storage_af: point.storage_af,
              label: point.label
            })
        };
      });
    check(Boolean(scatterTooltip?.summary?.includes(scatterTooltip.expectedName)),
      `${label}: the scatter summary does not name its reservoir`);
    check(Boolean(scatterTooltip?.summary?.includes(scatterTooltip.expectedArea))
      && !scatterTooltip?.summary?.includes("Not reported"),
    `${label}: the scatter summary does not name its drainage area ` +
      `(${scatterTooltip?.summary})`);
    /* Logic: search, CSV export, shared links and the geographic filters. */
    if (viewport.logic) {
      await tab.locator("#reservoir-search").fill("Jordan");
      await tab.waitForFunction(
        (expected) => window.__overviewReady?.visible > 0
          && window.__overviewReady?.visible < expected, expectedReservoirs,
        { timeout: 60000 });
      const filtered = await tab.locator("#reservoir-rows tr").count();
      check(filtered > 0 && filtered < expectedReservoirs,
        `${label}: drainage-area search did not filter the table`);
      const [overviewDownload] = await Promise.all([
        tab.waitForEvent("download", { timeout: 5000 }),
        overviewExport.click()
      ]);
      const overviewCsv = await readFile(await overviewDownload.path(), "utf8");
      const overviewCsvRows = overviewCsv.trim().split(/\r?\n/);
      check(overviewCsvRows.length === filtered + 1,
        `${label}: filtered CSV file has ${overviewCsvRows.length - 1} rows, expected ${filtered}`);
      check(overviewCsvRows[0]?.startsWith(
        "Reservoir,State,Waterbody states,Drainage area,Full (percent)"),
      `${label}: filtered CSV file does not keep state facts in their own columns`);

      /* The link. This page carried no URL state at all, so no view of it
       * could be handed to anybody -- and the more the six charts can say,
       * the more a view is worth sending. The assertion is the whole promise:
       * open the address the page produced, get the view back. */
      await tab.waitForFunction(() => window.location.search.includes("q="),
        null, { timeout: 30000 });
      const shared = await tab.evaluate(() => window.location.href);
      check(shared.includes("q=Jordan"),
        `${label}: the filtered view is not in the address (${shared})`);

      const recipient = await context.newPage();
      try {
        await recipient.goto(shared, { waitUntil: "domcontentloaded", timeout: 60000 });
        await recipient.waitForFunction((expected) =>
          window.__overviewReady?.charts === expected, CHART_HOSTS.length, { timeout: 120000 });
        const restored = await recipient.evaluate(() => ({
          rows: document.querySelectorAll("#reservoir-rows tr").length,
          query: document.querySelector("#reservoir-search")?.value ?? "",
          search: window.location.search
        }));
        check(restored.query === "Jordan",
          `${label}: a shared link did not restore the search (${restored.query})`);
        check(restored.rows === filtered,
          `${label}: a shared link restored ${restored.rows} rows, not ${filtered}`);
        /* Restoring must not rewrite the address. A link that changes the
           moment it is opened is a link that cannot be shared twice.
           `URL` is a string constant at the top of this file, so the query is
           taken off the href directly rather than parsed. */
        const sharedQuery = shared.slice(shared.indexOf("?"));
        check(restored.search === sharedQuery,
          `${label}: opening a shared link rewrote ${sharedQuery} to ${restored.search}`);
      } finally {
        await recipient.close();
      }

      /* The geographic filters, driven the way a reader drives them. These
       * controls shipped inert once -- present in the markup, missing from
       * the update() wiring -- and nothing here noticed, so every step waits
       * on a consequence the reader can see (rows, the address, the
       * readiness signal), never on the select's own value. */
      check(Boolean(filterState && filterSubregion),
        `${label}: no state and subregion in the payload narrow the scope`);
      if (filterState && filterSubregion) {
        await tab.locator("#reset-filters").click();
        await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
          expectedReservoirs, { timeout: 60000 });

        check(await tab.locator("#opening-scope-summary").isHidden(),
          `${label}: resetting the place left an old opening sentence`);
        // Picking a state narrows the table and writes the address, on its own.
    /* The merged Where menu is a Calcite component now, so driving it is
     * set-value-plus-event rather than Playwright's native-select helper. */
    const pickPlace = async (value) => {
      await tab.evaluate((chosen) => {
        const select = document.querySelector(".where-menu calcite-select");
        select.value = chosen;
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      }, value);
    };
        await pickPlace(filterState.code);
        await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
          filterState.count, { timeout: 60000 });
        check((await tab.evaluate(() => window.location.search))
          .includes(`state=${filterState.code}`),
        `${label}: the state choice is not in the address`);

        check(await tab.locator("#opening-scope-summary").isVisible(),
          `${label}: selecting a state did not update the place sentence`);

        /* The shared Drainage area menu spans all three tiers. A held state
         * narrows the occupied subregion rows rather than leaving a separate
         * native select to keep in sync. */
        const offeredSubregions = await tab.evaluate(() =>
          [...document.querySelectorAll(".drainage-menu calcite-option")]
            .map((option) => option.getAttribute("value"))
            .filter((value) => /^\d{4}$/.test(value ?? "")));
        check(JSON.stringify(offeredSubregions.sort())
          === JSON.stringify(expectedStateSubregions),
        `${label}: the Drainage area menu's subregions are not what the state leaves ` +
          `(${offeredSubregions.join(",")} vs ${expectedStateSubregions.join(",")})`);

        // Picking a subregion narrows further and writes the shared area parameter.
        await tab.evaluate((chosen) => {
          const select = document.querySelector(".drainage-menu calcite-select");
          select.value = chosen;
          select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
        }, filterSubregion.code);
        await tab.waitForFunction((expected) =>
          window.__overviewReady?.visible === expected
          && window.location.search.includes("area="),
        filterSubregion.count, { timeout: 60000 });
        check(await tab.evaluate(() =>
          document.querySelector(".drainage-menu calcite-select")?.value)
          === filterSubregion.code,
        `${label}: the subregion choice did not survive its own repopulation`);

        // A keystroke in the search box must not reset the geographic choices.
        await tab.locator("#reservoir-search").fill("zzz-no-such-reservoir");
        await tab.waitForFunction(() => window.__overviewReady?.visible === 0,
          null, { timeout: 60000 });
        const kept = await tab.evaluate(() => ({
          state: document.querySelector(".where-menu calcite-select")?.value,
          drainage: document.querySelector(".drainage-menu calcite-select")?.value
        }));
        check(kept.state === filterState.code && kept.drainage === filterSubregion.code,
          `${label}: a keystroke reset the geographic filters ` +
          `(${kept.state}, ${kept.drainage})`);
        /* Nothing matches: every chart, once near, settles on its empty
         * message or an empty drawing, and none fails. */
        await drawEveryChart(tab, check, `${label}, no match`, CHART_HOSTS);
        const noMatch = await tab.evaluate(() => window.__overviewReady);
        check(noMatch.chartsFailed === 0 && noMatch.chartsDrawn + noMatch.chartsEmpty === noMatch.charts,
          `${label}: with no match the charts report ${JSON.stringify({
            drawn: noMatch.chartsDrawn, empty: noMatch.chartsEmpty, failed: noMatch.chartsFailed })}`);

        /* A shared link carrying the state and the subregion restores both --
         * the subregion needs its options to exist before the restore runs,
         * which a link is the only way to exercise. */
        const geoLink = `${URL}overview.html` +
          `?state=${filterState.code}&huc4=${filterSubregion.code}`;
        const geoRecipient = await context.newPage();
        try {
          await geoRecipient.goto(geoLink,
            { waitUntil: "domcontentloaded", timeout: 60000 });
          await geoRecipient.waitForFunction((expected) =>
            window.__overviewReady?.charts === expected, CHART_HOSTS.length,
          { timeout: 120000 });
          const restored = await geoRecipient.evaluate(() => ({
            state: document.querySelector(".where-menu calcite-select")?.value,
            drainage: document.querySelector(".drainage-menu calcite-select")?.value,
            rows: document.querySelectorAll("#reservoir-rows tr").length
          }));
          check(restored.state === filterState.code
            && restored.drainage === filterSubregion.code,
          `${label}: a shared link restored (${restored.state}, ${restored.drainage}), ` +
            `not (${filterState.code}, ${filterSubregion.code})`);
          check(restored.rows === filterSubregion.count,
            `${label}: a shared geographic link restored ${restored.rows} rows, ` +
            `not ${filterSubregion.count}`);
        } finally {
          await geoRecipient.close();
        }

        /* And the canonical shared spelling reaches the same row and count.
         * `?huc4=` remains readable above; new menu picks write `?area=`. */
        const areaRecipient = await context.newPage();
        try {
          await areaRecipient.goto(`${URL}overview.html` +
            `?state=${filterState.code}&area=${filterSubregion.code}`,
          { waitUntil: "domcontentloaded", timeout: 60000 });
          await areaRecipient.waitForFunction((expected) =>
            window.__overviewReady?.charts === expected, CHART_HOSTS.length,
          { timeout: 120000 });
          const restored = await areaRecipient.evaluate(() => ({
            drainage: document.querySelector(".drainage-menu calcite-select")?.value,
            rows: document.querySelectorAll("#reservoir-rows tr").length
          }));
          check(restored.drainage === filterSubregion.code
            && restored.rows === filterSubregion.count,
          `${label}: ?area=${filterSubregion.code} restored `
            + `${restored.drainage} with ${restored.rows} rows`);
        } finally {
          await areaRecipient.close();
        }

        // The county axis, offered exactly when the payload carries counties.
        await tab.locator("#reset-filters").click();
        await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
          expectedReservoirs, { timeout: 60000 });
        if (filterCounty) {
          check(await tab.evaluate(() =>
            [...document.querySelectorAll(".where-menu calcite-option")]
              .some((option) => option.getAttribute("value") === undefined
                ? false : /^\d{5}$/.test(option.getAttribute("value") ?? ""))),
          `${label}: the payload carries counties and the Where menu has none`);
          await pickPlace(filterCounty.code);
          await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
            filterCounty.count, { timeout: 60000 });
          /* ADR-149: the weekly storage figures follow the filters, and the
           * card's scope line counts the filtered rows. */
          const weeklyScope = await tab.waitForFunction((expected) => {
            const text = document.querySelector('[data-weekly="scope"]')?.textContent ?? "";
            return text.startsWith(`Storage covers ${expected} of `) ? text : false;
          }, filterCounty.count, { timeout: 30000 }).then((handle) => handle.jsonValue())
            .catch(() => null);
          check(weeklyScope !== null,
            `${label}: the weekly scope line does not count the ${filterCounty.count} filtered reservoirs`);
          await tab.locator("#reset-filters").click();
          await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
            expectedReservoirs, { timeout: 60000 });
        }

        /* Lake Mead's own control (ADR-062): included by default and reported
         * so, and when a reader takes it back out, the page has to say so in
         * the one sentence it states its scope with -- 28 million acre-feet
         * leaving every total is not a footnote. Lake Powell's toggle stays
         * on, so this drives exactly one of the two independent controls. */
        check((await tab.evaluate(() => window.__overviewReady?.lakeMeadExcluded)) === false,
          `${label}: readiness signal reports Lake Mead out of the opening scope`);
        await tab.locator("#lake-mead-toggle").uncheck();
        await tab.waitForFunction((expected) =>
          window.__overviewReady?.visible === expected
          && window.__overviewReady?.lakeMeadExcluded === true,
        expectedConnectedWithoutMead, { timeout: 60000 });
        const meadStatus = await tab.locator("#filter-status").innerText();
        check(meadStatus.includes("Lake Powell included")
          && meadStatus.includes("Lake Mead excluded"),
        `${label}: the status line does not state both dominant controls (${meadStatus})`);
        if (lakeMeadRow) {
          const meadRows = (await tab.locator("#reservoir-rows").innerText()).split("\n");
          check(namedRows(meadRows, lakeMeadRow.name) === 0,
            `${label}: Lake Mead is toggled out and still in the table`);
        }
        check((await tab.evaluate(() => window.location.search)).includes("mead=exclude"),
          `${label}: the Lake Mead choice is not in the address`);

        // Leave the page as the reader first found it.
        await tab.locator("#reset-filters").click();
        await tab.waitForFunction((expected) => window.__overviewReady?.visible === expected,
          expectedReservoirs, { timeout: 60000 });
      }
    }
    const layout = await tab.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      nav: document.querySelector(".overview-nav")?.getBoundingClientRect().toJSON(),
      chart: document.querySelector("#capacity-chart")?.getBoundingClientRect().toJSON()
    }));
    check(layout.scroll <= layout.viewport + 1,
      `${label}: page overflows horizontally (${layout.scroll}px in ${layout.viewport}px)`);
    check(layout.nav?.left >= 0 && layout.nav?.right <= layout.viewport + 1,
      `${label}: navigation is clipped`);

    /* Only primary ArcGIS surfaces belong in this page's flow. The former
     * paths remain compatibility URLs, but a comparison card here would
     * still present retired implementations as equal product choices. */
    const promotedComparisons = await tab.locator(
      'a[href="./legacy/"], a[href="./maplibre/"], a[href="./explore.html"]'
    ).count();
    check(promotedComparisons === 0,
      `${label}: the overview promotes ${promotedComparisons} comparison-page links`);
    const navLinks = {
      "theme-toggle": null,
      "place-search-trigger": null,
      // The header's own links swap for the menu below 72rem, so only
      // whichever is actually showing at this width is measured.
      ...(viewport.width >= 1152
        ? {
          "map-link": "./", "precipitation-link": "./precipitation.html", "snow-link": "./snow.html",
          "drought-link": "./drought.html", "rivers-link": "./rivers.html", "methods-link": "./methods.html"
        }
        : { "page-menu-trigger": null })
    };
    const navControls = await tab.evaluate((ids) => ids.map((id) => {
      const element = document.getElementById(id);
      const box = element?.getBoundingClientRect();
      return {
        id,
        href: element?.getAttribute("href") ?? null,
        left: box ? Math.round(box.left) : null,
        right: box ? Math.round(box.right) : null,
        width: box ? Math.round(box.width) : 0
      };
    }), Object.keys(navLinks));
    for (const control of navControls) {
      check(control.width > 0, `${label}: the ${control.id} control has no size`);
      check(control.left !== null && control.left >= -1 &&
        control.right !== null && control.right <= layout.viewport + 1,
      `${label}: the ${control.id} control sits at ${control.left}-${control.right}, ` +
      `outside the ${layout.viewport}px viewport`);
      const expected = navLinks[control.id];
      if (expected !== null) {
        check(control.href === expected,
          `${label}: the ${control.id} control points at ${control.href}, not ${expected}`);
      }
    }
    check(layout.chart?.left >= 0 && layout.chart?.right <= layout.viewport + 1,
      `${label}: chart card is clipped`);
    /* Last, on a settled page: every control is wired, every table is
     * filled, and the shadow roots have rendered their real controls. */
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/overview-${viewport.name}.png`, fullPage: false });

    /* Logic: the chart selection navigates to the map link. */
    if (viewport.logic) {
      /* Drive the actual chart-selection contract last because success leaves
       * this page: selecting its first bar must navigate to the map's public
       * `?reservoir=` link, not turn the chart into a hidden extra filter. */
      await drawEveryChart(tab, check, `${label}, before the chart selection`, CHART_HOSTS);
      const chartTarget = await tab.locator("#capacity-chart arcgis-chart").evaluate((chart) => {
        const graphic = chart.layer?.source?.toArray()?.[0];
        return {
          id: Number(graphic?.attributes?.ObjectID),
          label: String(graphic?.attributes?.label ?? "")
        };
      });
      const followedChartLink = tab.waitForURL((url) =>
        url.pathname.endsWith("/") && url.searchParams.get("reservoir") === chartTarget.label,
      { timeout: 60000 });
      await tab.locator("#capacity-chart arcgis-chart").evaluate((chart, id) => {
        chart.dispatchEvent(new CustomEvent("arcgisSelectionComplete", {
          detail: { selectionData: { selectionOIDs: [id] } }
        }));
      }, chartTarget.id);
      await followedChartLink;
    }
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The drawn check, tested against the failure mode E1 revealed. Calcite 5.2's
 * own `light-dark()` tokens are now resolved by `@arcgis/charts-components` 5.2
 * via `@arcgis/toolkit/dom/color`, so every chart draws cleanly under normal
 * page styles. To keep the unreadable-colour fallback proved, inject a CSS
 * colour syntax (`oklch(...)`) that `getCssColor` passes straight through to
 * amCharts' parser, at two moments:
 *
 * - at page start, where every chart throws on its first update and
 *   `componentOnReady` rejects;
 * - after the first chart is ready, where the throw comes on the update after
 *   `layer` and `model` are set, so no promise of ours rejects.
 *
 * Both have to end as the failure message, counted in readiness. */
for (const timing of ["page-start", "after-first-chart"]) {
  const context = await newPageContext(browser, VIEWPORTS[0]);
  await context.addInitScript((late) => {
    const unreadable = () => document.documentElement.style.setProperty(
      "--calcite-color-foreground-1", "oklch(0.95 0.02 90)");
    const watch = setInterval(() => {
      if (!late) {
        if (!document.documentElement) return;
        clearInterval(watch);
        unreadable();
        return;
      }
      const chart = document.querySelector("arcgis-chart");
      if (!chart) return;
      clearInterval(watch);
      void chart.componentOnReady().then(unreadable);
    }, 1);
  }, timing === "after-first-chart");
  const tab = await context.newPage();
  const label = `Storage charts with an unreadable chart colour (${timing}, desktop)`;
  console.log(`\n=== ${label}`);
  const pageErrors = [];
  tab.on("pageerror", (err) => pageErrors.push(err.message));
  const consoleErrors = [];
  tab.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  try {
    await tab.goto(`${URL}overview.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__overviewReady?.charts === 6, null,
      { timeout: 120000 });
    const SDK_CHART_HOSTS = ["capacity-chart", "watershed-chart", "trend-chart",
      "normal-chart", "distribution-chart"];
    await drawEveryChart(tab, check, label,
      [...SDK_CHART_HOSTS, "spread-chart"].map((id) => `#${id}`));
    const ready = await tab.evaluate(() => window.__overviewReady);
    check(ready.chartsFailed === SDK_CHART_HOSTS.length && ready.chartsDrawn === 1,
      `${label}: readiness reports ${ready.chartsDrawn} drawn and ` +
        `${ready.chartsFailed} failed, expected 1 and ${SDK_CHART_HOSTS.length}`);
    const hosts = await tab.evaluate((ids) => ids.map((id) => {
      const host = document.getElementById(id);
      return {
        id,
        busy: host?.getAttribute("aria-busy"),
        charts: host?.querySelectorAll("arcgis-chart").length ?? -1,
        alert: host?.querySelector('[role="alert"]')?.textContent ?? null
      };
    }), SDK_CHART_HOSTS);
    for (const host of hosts) {
      check(host.alert === "This chart could not be drawn. The table below has the same values.",
        `${label}: #${host.id} shows "${host.alert}" instead of the failure message`);
      check(host.charts === 0, `${label}: #${host.id} still holds the blank chart`);
      check(host.busy === "false", `${label}: #${host.id} still reports aria-busy`);
    }
    /* Proof the injection reproduced the unreadable-colour parser failure
     * rather than some other error: the parser's own message, and nothing
     * else uncaught. */
    check(pageErrors.some((message) => message.includes("Unknown color syntax: oklch(")),
      `${label}: the charts never reported the colour they could not read`);
    const unexpected = pageErrors.filter((message) =>
      !message.includes("Unknown color syntax") && !message.includes("getComputedStyle"));
    check(unexpected.length === 0, `${label}: uncaught ${unexpected.join(" | ")}`);
    check(consoleErrors.some((text) => text.startsWith("A chart could not be drawn:")),
      `${label}: the page did not log the chart failure`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  await context.close();
}

/* The public data reference is a build entry, not part of the map runtime.
 * Its readiness counts protect against a page that paints the shared shell
 * but silently loses one file or a section of field documentation. */
async function checkPublicDataReference() {
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  const hostedOutage = watchConsoleErrors(tab, errors);
  const label = `Public data reference (${viewport.name} ${viewport.width}px)`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}data.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dataDocsReady !== undefined, null, { timeout: 60000 });
    const state = await tab.evaluate(() => ({
      ready: window.__dataDocsReady,
      files: document.querySelectorAll(".api-file").length,
      groups: document.querySelectorAll(".api-field-group").length,
      links: [...document.querySelectorAll(".api-file a")]
        .map((link) => link.getAttribute("href")),
      text: document.querySelector("#access")?.textContent ?? "",
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    console.log("  ready:", JSON.stringify(state.ready));
    check(state.ready?.files === 16 && state.files === 16,
      `${label}: rendered ${state.files} file cards, readiness reported ${state.ready?.files}`);
    check(state.ready?.groups === state.groups && state.groups >= 20,
      `${label}: rendered ${state.groups} field groups, readiness reported ${state.ready?.groups}`);
    check(JSON.stringify(state.links) === JSON.stringify([
      "./api/reservoirs.json", "./",
      "./weekly.html", "./feed.xml", "./feed.json",
      // The reviewed reservoir levels, day by day (ADR-135).
      "./api/elevation_history.json", "./reservoir.html?name=Lake%20Powell",
      "./reservoir.html?name=Lake%20Mead",
      // The terminal lakes (ADR-118, ADR-119): their own file and page.
      "./api/lakes.json", "./lakes.html",
      // Daily river flow (ADR-136): its own file and page.
      "./api/rivers.json", "./rivers.html",
      // Storage and reviewed reservoir flow (ADR-160, ADR-161).
      "./data/storage-history/index.json", "./data/storage-history/current.json",
      "./api/reservoir_flow_history.json",
      // Its history, kept day by day (ADR-146).
      "./api/river_history.json",
      "./api/snowpack.json", "./snow.html",
      // Each finished snow season, frozen (ADR-121).
      "./data/snow/snowpack-wy2026.json",
      "./data/precipitation.json", "./precipitation.html",
      "./data/precipitation_history.json",
      // Snow water on the same weekly steps (ADR-165).
      "./data/snow_history.json", "./snow.html",
      // The week's change in soil moisture (ADR-142).
      "./data/soil_moisture.json", "./precipitation.html",
      "./api/soil_moisture_history.json",
      "./data/drought/usdm-huc6.json", "./drought.html",
      "./data/drought/usdm-current.geojson",
      // The same week over larger areas, published because the reader can
      // choose the level (ADR-064). Named on the page rather than left to be
      // guessed at from the other file's name.
      "./data/drought/usdm-huc2.json",
      "./data/drought/usdm-huc4.json",
      "./data/drought/usdm-huc8.json",
      // Ten years of weeks at the three levels that keep them (ADR-122).
      "./data/drought/usdm-huc2-history.json",
      "./data/drought/usdm-huc4-history.json",
      "./data/drought/usdm-huc6-history.json",
      "./api/reference.json",
      // The upstream sets (ADR-077), published under /data/ rather than /api/
      // because they are a derived trace, not an observation series.
      "./data/upstream_index.json", "./reservoir.html"
    ]), `${label}: file card links are ${JSON.stringify(state.links)}`);
    check(state.text.includes("Access-Control-Allow-Origin: *"),
      `${label}: cross-origin browser access is not disclosed`);
    check(state.text.includes("10 minutes") && state.text.includes("no uptime guarantee"),
      `${label}: cache or availability terms are missing`);
    check(state.scroll <= state.viewport + 1,
      `${label}: page overflows horizontally (${state.scroll}px in ${state.viewport}px)`);
    /* Last, on a settled page: every control is wired, every table is
     * filled, and the shadow roots have rendered their real controls. */
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/data-${viewport.name}.png`, fullPage: false });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}
}

await checkPublicDataReference();

/* The static pages have no script and no readiness field, and ADR-036 holds
 * them to the same accessibility check. Their policy refuses every script,
 * axe included, so these contexts bypass it. */
for (const name of ["terms", "reporters", "landscape"]) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, bypassCSP: true });
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    watchConsoleErrors(tab, errors);
    const label = `Static page ${name}.html (${viewport.name} ${viewport.width}px)`;
    console.log(`\n=== ${label}`);
    try {
      await tab.goto(`${URL}${name}.html`, { waitUntil: "load", timeout: 60000 });
      await checkAccessibility(tab, check, label);
    } catch (err) {
      failures.push(`${label}: ${err.message}`);
    }
    for (const err of errors) failures.push(`${label}: ${err}`);
    await context.close();
  }
}

/*
 * The parity every view map is held to against the storage map.
 *
 * Three maps of the same fourteen drainage areas that each open at a
 * different box, carry a different control set, or let a reader pan to a
 * different place are three maps a reader cannot flip between. Each fact is
 * measured rather than assumed -- the framing especially, because it depends
 * on the shape of the card, and the last time it was written as a zoom the
 * component snapped it to an integer and the region spanned a continent.
 */
async function checkViewMapParity(
  tab, check, label, hostId, cardId, layerIds, scaleBand = null) {
  const frame = await tab.evaluate(({ hostId, cardId }) => {
    const element = document.querySelector("#" + hostId + " arcgis-map");
    const view = element?.view;
    if (!view?.ready) return null;
    const host = document.querySelector("#" + hostId).getBoundingClientRect();
    return {
      controls: [...element.children].map((child) => child.tagName.toLowerCase()),
      layers: view.map.layers.map((layer) => layer.id).toArray(),
      bounded: Boolean(view.constraints.geometry),
      minZoom: view.constraints.effectiveMinZoom,
      scale: Math.round(view.scale),
      card: Boolean(document.querySelector("#" + cardId)),
      /* The card is placed inside the host, so the host has to be the box
       * it is positioned against. A static host would put every card at the
       * top left of the page instead. */
      hostPositioned: getComputedStyle(document.querySelector("#" + hostId))
        .position === "relative",
      controlsInside: [...element.querySelectorAll(
        "arcgis-zoom,arcgis-home,arcgis-fullscreen,arcgis-scale-bar")]
        .every((control) => {
          const box = control.getBoundingClientRect();
          return box.right <= host.right + 1 && box.left >= host.left - 1
            && box.bottom <= host.bottom + 1;
        })
    };
  }, { hostId, cardId });
  check(frame !== null, `${label}: ${hostId} has no ready view to measure`);
  if (!frame) return;
  /* Navigation on the right edge, appearance on the left, and no locate.
   * The storage map's six-control stack measures about 240px, which a
   * full-viewport map holds down its edge and a 416px card mostly cannot,
   * so these cards split it: zoom, home and compass -- what a lost reader
   * reaches for -- stay top-right, and the basemap expand and fullscreen
   * take the otherwise-empty top-left, above the legend's corner. Locate
   * is gone on purpose: the view is constrained to the region, so for any
   * reader outside it the control is an error with a button on it. The
   * compass is there because rotation is not disabled, so a reader can
   * turn the map and needs a way back to north. */
  check(frame.controls.join(",") ===
    "arcgis-zoom,arcgis-home,arcgis-compass,arcgis-expand," +
    "arcgis-fullscreen,arcgis-scale-bar",
  `${label}: ${hostId} carries ${frame.controls.join(",")}`);
  check(frame.controlsInside,
    `${label}: a map control on ${hostId} sits outside the card`);
  /* The expected list is what this project draws, in order. The basemap's
   * own reference layer is sunk to the bottom of the same stack (see
   * `arcgis/basemap-reference.ts`), so it is stripped before comparing --
   * checking it is there at all is a separate assertion below, and folding
   * the two together would let either one go missing unnoticed. */
  /* A basemap's reference layers are either sunk below this project's data
   * or removed outright, and which one is right depends on the map: the
   * drought map draws and labels states and counties itself, so a sunk copy
   * there is a buried duplicate of its own names rather than context. What
   * must never happen is one of them left drawing *above* the data, so the
   * check is that none is in the operational stack after our own layers. */
  const ownLayers = frame.layers.filter((id) => !/-reference-layer$/.test(id));
  const strayIndex = frame.layers.findIndex((id) => /-reference-layer$/.test(id));
  check(strayIndex === -1 || strayIndex === 0,
    `${label}: ${hostId} draws a basemap reference layer at position ` +
    `${strayIndex}, which is above its own data`);
  check(ownLayers.join(",") === layerIds.join(","),
    `${label}: ${hostId} draws ${ownLayers.join(",")}, expected ${layerIds.join(",")}`);
  check(frame.bounded && frame.minZoom === 5,
    `${label}: ${hostId} navigation bounds ${frame.bounded}, minimum zoom ${frame.minZoom}`);
  /* The storage map opens near 1:10,700,000. A card is a different shape,
   * so this is a band rather than a number -- but a view that has fallen
   * out to the minimum zoom, which is what an unframed short card does,
   * lands at 1:18,000,000 and fails it.
   *
   * The band is a parameter because a card opening on a scope the reader
   * chose is framed on that scope, not on the region. A link naming one
   * basin should open on that basin -- that is the whole point of reading
   * `?area=` -- and it lands far tighter than a region-wide card without
   * being unframed. What must stay true either way is the upper bound: a
   * card at the minimum zoom has failed to frame itself whatever the
   * reader asked for. */
  const [tightest, widest] = scaleBand ?? [3000000, 16000000];
  check(frame.scale > tightest && frame.scale < widest,
    `${label}: ${hostId} opens at 1:${frame.scale}, outside ` +
    `1:${tightest}-1:${widest}`);
  check(frame.card && frame.hostPositioned,
    `${label}: ${hostId} hover card ${frame.card}, host positioned ${frame.hostPositioned}`);
}

/*
 * One hover on a view map, driven the way the storage map's is.
 *
 * `hitTest` is settled by the render loop, so it is stubbed here rather than
 * pointed at a real feature: what is being proved is that a pointer move
 * reaches the shared hover module, that the module limits the test to the
 * map's own layers, and that the card it builds describes what was under
 * the pointer and stays inside the map it belongs to.
 */
async function checkViewMapHover(tab, check, label, hostId, cardId, layerId, expected) {
  const status = await tab.evaluate(async ({ hostId, cardId, layerId }) => {
    const element = document.querySelector("#" + hostId + " arcgis-map");
    /* Put the card back to "nothing hovered" first.
     *
     * The wait below is for the card to become visible, and a card left
     * open by the previous hover is already visible -- so without this the
     * wait returns at once and the assertion reads the last hover's text.
     * It passed for as long as every resolve settled within a microtask,
     * and stopped passing the moment one of these layers had to ask a
     * server for the attributes to hover over. */
    const previous = document.querySelector("#" + cardId);
    if (previous) previous.hidden = true;
    const layer = element.view.map.findLayerById(layerId);
    /* Three of the layers hovered here are hosted, and a hosted layer whose
     * load was refused cannot be hovered over: it has no attributes to put
     * on a card, and asking it for some rejects. That rejection used to
     * leave this evaluate and land in the run as `page.evaluate: e` -- four
     * of them on the morning this was written, one for each hosted layer
     * the network had not answered for. It is a refused service, not a
     * broken card, so it is reported and skipped. */
    if (!layer || layer.loadStatus === "failed") return "unavailable";
    /* Three kinds of layer answer this differently. A client-side feature
     * layer holds its features in `source`, a graphics layer in `graphics`,
     * and a hosted layer's features are on a server, so the attributes have
     * to be asked for. The hosted case is detected by capability rather
     * than by absence: once a hosted layer has loaded, `source` is the
     * SDK's internal source object -- truthy, and not a collection -- so
     * "is there a collection with features in it" is the only test that
     * answers the same before and after load. `queryFeatures` answers from
     * the layer rather than from a view, so it settles here where the
     * render loop does not run. */
    const source = layer.type === "feature" ? layer.source : layer.graphics;
    const first = typeof source?.at === "function" ? source.at(0) : null;
    const queried = first ? null : await layer.queryFeatures({
      where: layer.definitionExpression || "1=1",
      outFields: ["*"],
      num: 1,
      returnGeometry: false
    /* A layer that answered its load and then refused the query is the same
     * outcome by a slower route. */
    }).catch(() => null);
    if (!first && !queried) return "unavailable";
    const attributes = first ? first.attributes : queried.features[0]?.attributes;
    const graphic = { attributes, layer };
    element.hitTest = async (_point, options) => {
      const included = options?.include;
      window.__viewMapHitIncluded = Array.isArray(included)
        ? included.includes(layer)
        : included === layer;
      return { results: [{ type: "graphic", layer, graphic }] };
    };
    element.dispatchEvent(new CustomEvent("arcgisViewPointerMove",
      { detail: { x: 220, y: 140 } }));
    return "ok";
  }, { hostId, cardId, layerId });
  if (status === "unavailable") {
    console.log(`  hover not checked: ${layerId} was not available to hover over`);
    return;
  }
  await tab.waitForFunction(
    (cardId) => document.querySelector("#" + cardId)?.hidden === false,
    cardId, { timeout: 10000 });
  const hover = await tab.evaluate(({ hostId, cardId }) => {
    const host = document.querySelector("#" + hostId).getBoundingClientRect();
    const card = document.querySelector("#" + cardId);
    const box = card.getBoundingClientRect();
    return {
      text: card.innerText.trim(),
      lines: card.querySelectorAll("span").length,
      included: window.__viewMapHitIncluded,
      inside: box.left >= host.left && box.top >= host.top
        && box.right <= host.right && box.bottom <= host.bottom
    };
  }, { hostId, cardId });
  check(hover.included === true,
    `${label}: the ${hostId} hit test was not limited to the map's own layers`);
  check(hover.text.includes(expected),
    `${label}: the ${layerId} card reads ${JSON.stringify(hover.text)}`);
  check(hover.lines > 0, `${label}: the ${layerId} card has no detail lines`);
  check(hover.inside, `${label}: the ${layerId} card extends outside the map`);
}

/**
 * The Snowpack and Drought pages share one phone disclosure. Prove both its
 * compact opening state and the complete form it reveals; desktop keeps the
 * same always-open bar it had before this control existed.
 */
async function exerciseMobileFilterDisclosure(tab, check, label, prefix, viewport) {
  const selector = `#${prefix}-filter-toggle`;
  const opening = await tab.evaluate((toggleSelector) => {
    const toggle = document.querySelector(toggleSelector);
    const bar = toggle?.closest(".dashboard-filterbar");
    const controlled = (toggle?.getAttribute("aria-controls") ?? "")
      .split(/\s+/).filter(Boolean)
      .map((id) => ({ id, display: getComputedStyle(document.getElementById(id)).display }));
    return {
      toggleDisplay: toggle ? getComputedStyle(toggle).display : null,
      expanded: toggle?.getAttribute("aria-expanded"),
      controlled,
      height: bar ? Math.round(bar.getBoundingClientRect().height) : null
    };
  }, selector);
  const mobile = viewport.width <= 672;
  if (!mobile) {
    check(opening.toggleDisplay === "none",
      `${label}: the phone-only filter button is visible on desktop`);
    check(opening.controlled.length > 0
      && opening.controlled.every((entry) => entry.display !== "none"),
    `${label}: desktop hides part of the filter form`);
    return false;
  }

  check(opening.toggleDisplay !== null && opening.toggleDisplay !== "none",
    `${label}: the filter disclosure is not visible on a phone`);
  check(opening.expanded === "false",
    `${label}: the filter disclosure reports open on first load`);
  check(opening.controlled.length > 0
    && opening.controlled.every((entry) => entry.display === "none"),
  `${label}: the ${opening.height}px filter card opens with its form expanded`);
  check(opening.height !== null && opening.height < 150,
    `${label}: the collapsed filter card is ${opening.height}px tall`);

  await tab.locator(selector).click();
  const expanded = await tab.evaluate((toggleSelector) => {
    const toggle = document.querySelector(toggleSelector);
    return {
      expanded: toggle?.getAttribute("aria-expanded"),
      text: toggle?.textContent?.trim(),
      controlled: (toggle?.getAttribute("aria-controls") ?? "")
        .split(/\s+/).filter(Boolean)
        .map((id) => getComputedStyle(document.getElementById(id)).display)
    };
  }, selector);
  check(expanded.expanded === "true" && expanded.text === "Hide filters",
    `${label}: opening the filter form leaves the button at "${expanded.text}"`);
  check(expanded.controlled.every((display) => display !== "none"),
    `${label}: the filter disclosure does not reveal the complete form`);
  return true;
}

/* The snowpack view (ADR-021). Loaded through a drainage-area deep link so
 * the shared `?area=` vocabulary is proven, then switched to the whole
 * region. The readiness counts protect against a page that paints the shell
 * and draws no snow at all; the curve check is consistency, not presence,
 * because in the first days of October no day has met the reporting floor
 * yet and an empty chart with an explanation is the correct page. */
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  const hostedOutage = watchConsoleErrors(tab, errors);
  const label = `Snowpack view (${viewport.name} ${viewport.width}px)`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}snow.html?area=140100`, {
      waitUntil: "domcontentloaded", timeout: 60000
    });
    await tab.waitForFunction(() => window.__snowReady !== undefined, null, { timeout: 60000 });
    const linked = await tab.evaluate(() => ({
      ready: window.__snowReady,
      tableRows: document.querySelectorAll("#snow-site-rows tr").length,
      areaControl: document.querySelector(".drainage-menu calcite-select")?.value
    }));
    console.log("  ready:", JSON.stringify(linked.ready));
    check(linked.ready?.area === "140100" && linked.areaControl === "140100",
      `${label}: the shared link restored area ${linked.ready?.area}, control ${linked.areaControl}`);
    check(linked.tableRows === linked.ready?.tableRows && linked.tableRows > 0,
      `${label}: ${linked.tableRows} site rows rendered, readiness reported ${linked.ready?.tableRows}`);
    check(linked.tableRows < linked.ready?.sites,
      `${label}: a narrowed view shows ${linked.tableRows} of ${linked.ready?.sites} sites`);

    /* The visible site rows, as points. Same promise as the CSV download:
     * the file holds exactly the rows on screen, so it is checked against
     * the count the page just rendered rather than against the payload. */
    if (viewport.name === "desktop") {
      const geoJsonButton = tab.locator("#snow-geojson");
      check(await geoJsonButton.count() === 1,
        `${label}: the measurement site table has no GeoJSON control`);
      const [geoJsonDownload] = await Promise.all([
        tab.waitForEvent("download", { timeout: 15000 }),
        geoJsonButton.click()
      ]);
      const collection = JSON.parse(
        await readFile(await geoJsonDownload.path(), "utf8"));
      check(collection.type === "FeatureCollection"
        && collection.features.length === linked.tableRows,
      `${label}: GeoJSON holds ${collection.features?.length} points for `
        + `${linked.tableRows} visible site rows`);
      check(collection.features.every((feature) =>
        feature.geometry?.type === "Point"
        && feature.geometry.coordinates?.length === 2),
      `${label}: the snow GeoJSON contains a non-point feature`);
    }

    const snowFiltersOpened = await exerciseMobileFilterDisclosure(
      tab, check, label, "snow", viewport);

    await tab.evaluate(() => {
      const select = document.querySelector(".drainage-menu calcite-select");
      select.value = "all";
      select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
    });
    await tab.waitForFunction(
      () => window.__snowReady && window.__snowReady.area === null, null, { timeout: 10000 });
    check(await tab.locator("#snow-scope-summary").isHidden(),
      `${label}: the opening place sentence survived clearing the drainage area`);
    const state = await tab.evaluate(() => ({
      ready: window.__snowReady,
      tableRows: document.querySelectorAll("#snow-site-rows tr").length,
      monthRows: document.querySelectorAll("#snow-month-rows tr").length,
      curveDrawn: Boolean(document.querySelector("#snow-curve-host svg")),
      /* The season curve is drawn on a canvas measured from its host, so one
       * SVG unit is one CSS pixel and the axis type is the size it was chosen
       * to be at every width. On the old fixed 640-unit canvas the whole
       * picture scaled with the card: the axis rendered around 21 pixels on a
       * desktop and around 5 on a phone. The viewBox width tracking the drawn
       * width is what holds that. */
      curveScale: (() => {
        const svg = document.querySelector("#snow-curve-host svg");
        if (!svg) return null;
        const box = svg.getBoundingClientRect();
        const viewBox = (svg.getAttribute("viewBox") || "").split(/\s+/).map(Number);
        const label = svg.querySelector("text.snow-axis");
        return {
          drawnWidth: Math.round(box.width),
          viewBoxWidth: Math.round(viewBox[2] ?? 0),
          labelHeight: label ? Math.round(label.getBoundingClientRect().height) : 0
        };
      })(),
      /* The class spread bar. Measured, not counted: it is built from the
       * shared `.drought-bar` shape, and while that shape lived in a sheet
       * this page does not load the bar had seven segments and no height --
       * a chart present in the DOM and invisible on the page. */
      spread: (() => {
        const bar = document.querySelector("#snow-spread .drought-bar");
        if (!bar) return null;
        const box = bar.getBoundingClientRect();
        return {
          height: Math.round(box.height),
          width: Math.round(box.width),
          segments: bar.querySelectorAll(".drought-segment").length,
          painted: [...bar.querySelectorAll(".drought-segment")]
            .filter((piece) => piece.getBoundingClientRect().width > 0).length
        };
      })(),
      summaryCards: [...document.querySelectorAll(".snow-summary .overview-kpi")]
        .map((card) => ({
          top: card.getBoundingClientRect().top,
          height: card.getBoundingClientRect().height,
          overflowCount: [...card.querySelectorAll("span, strong, small")]
            .filter((node) => node.scrollWidth > node.clientWidth + 1).length
        })),
      search: window.location.search,
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    check(state.tableRows === state.ready?.sites && state.tableRows > 0,
      `${label}: the whole region renders ${state.tableRows} of ${state.ready?.sites} sites`);
    check(state.spread !== null && state.spread.segments > 0,
      `${label}: the site table has no class spread bar`);
    check(state.spread === null || state.spread.height > 0,
      `${label}: the class spread bar drew ${state.spread?.segments} segments `
      + `at ${state.spread?.height}px tall, so the reader sees nothing`);
    check(state.spread === null || state.spread.painted === state.spread.segments,
      `${label}: ${state.spread?.painted} of ${state.spread?.segments} spread `
      + "segments have any width");
    check(state.curveScale === null
      || Math.abs(state.curveScale.viewBoxWidth - state.curveScale.drawnWidth) <= 1,
    `${label}: the season curve draws ${state.curveScale?.viewBoxWidth} units `
      + `across ${state.curveScale?.drawnWidth} pixels, so its type is scaled`);
    check(state.curveScale === null || state.curveScale.labelHeight >= 12,
      `${label}: the season curve's axis type renders at `
      + `${state.curveScale?.labelHeight}px`);
    /* Drawn when this season or the season behind it has a line (ADR-121):
     * in October the other season can be the whole chart. */
    check(state.curveDrawn
      === (state.ready?.curvePoints > 0 || state.ready?.comparisonPoints > 0),
    `${label}: curve drawn ${state.curveDrawn}, readiness holds ${state.ready?.curvePoints} `
      + `points and ${state.ready?.comparisonPoints} for the other season`);
    check(state.ready?.curvePoints === 0 || state.monthRows > 0,
      `${label}: a drawn curve published no month table rows`);
    check(state.summaryCards.length === 5
      && state.summaryCards.every((card) => card.overflowCount === 0),
    `${label}: summary text leaves its card ${JSON.stringify(state.summaryCards)}`);
    const unevenSnowRows = unevenRows(state.summaryCards);
    check(unevenSnowRows.length === 0,
      `${label}: summary card heights differ within a row ${JSON.stringify(unevenSnowRows)}`);
    check(!state.search.includes("area="),
      `${label}: the whole region still carries ${state.search}`);
    check(state.scroll <= state.viewport + 1,
      `${label}: page overflows horizontally (${state.scroll}px in ${state.viewport}px)`);

    /* The map half. Its readiness fields arrive after the figures, so this
     * is a second wait; the counts prove the choropleth and the sites were
     * actually built, which a blank-canvas screenshot cannot. */
    await tab.waitForFunction(
      () => window.__snowReady && window.__snowReady.mapDay !== undefined,
      null, { timeout: 60000 });
    const mapState = await tab.evaluate(() => ({
      ready: window.__snowReady,
      slider: Boolean(document.querySelector("#snow-day")),
      legendItems: document.querySelectorAll(".snow-map-legend .drought-legend-item").length
    }));
    console.log("  map:", JSON.stringify({
      basins: mapState.ready?.mapBasins,
      sites: mapState.ready?.mapSites,
      withValues: mapState.ready?.mapBasinsWithValues,
      day: mapState.ready?.mapDay,
      basemap: mapState.ready?.mapBasemap
    }));
    check(mapState.ready?.mapBasins === mapState.ready?.basins,
      `${label}: the map drew ${mapState.ready?.mapBasins} basins of ${mapState.ready?.basins}`);
    check(mapState.ready?.mapSites === mapState.ready?.sites,
      `${label}: the map drew ${mapState.ready?.mapSites} sites of ${mapState.ready?.sites}`);
    /* Drawn means classed or, early in a season, shown apart as having too
     * little normal snow to compare (ADR-121). In October the first count can
     * honestly be zero; both being zero is a map that drew nothing. */
    check(mapState.ready?.mapBasinsWithValues + mapState.ready?.mapBasinsBelowFloor > 0
      && mapState.ready?.mapSitesWithValues + mapState.ready?.mapSitesBelowFloor > 0,
    `${label}: the shown day coloured ${mapState.ready?.mapBasinsWithValues} basins ` +
      `(${mapState.ready?.mapBasinsBelowFloor} below the floor) and ` +
      `${mapState.ready?.mapSitesWithValues} sites ` +
      `(${mapState.ready?.mapSitesBelowFloor} below the floor)`);
    /* The reading calls a day the high point only when the season has one,
     * and only that day. */
    const dayReading = await tab.evaluate(() =>
      document.querySelector("#snow-day-reading")?.textContent ?? "");
    check(/high point|most snow so far/.test(dayReading)
      === (mapState.ready?.mapPeak === mapState.ready?.mapDay),
    `${label}: the day reading "${dayReading}" disagrees with the peak `
      + `${mapState.ready?.mapPeak} on ${mapState.ready?.mapDay}`);
    check(typeof mapState.ready?.mapDay === "string",
      `${label}: the map has no shown day`);
    /* One chip per class, plus two for the two ways of having no fair value:
     * no reading, and a normal too small to compare against (ADR-121). Read
     * from the table the page publishes rather than written here: this
     * assertion was a hardcoded 6 and it broke the moment the table gained a
     * class, which is a test measuring itself rather than the page. */
    const expectedChips = (mapState.ready?.mapClasses ?? 0) + 2;
    check(mapState.slider && mapState.legendItems === expectedChips,
      `${label}: day control ${mapState.slider}, legend ${mapState.legendItems} ` +
      `chips for ${mapState.ready?.mapClasses} classes plus two no-value states`);
    /* The reservoirs are deliberately absent here. This map already carries
     * fourteen filled basins and 217 site markers; the same points that are
     * useful context on the drought map buried the readings on this one. */
    /* This view is opened with `?area=140100`, so it frames that one basin
     * rather than the region -- the reader named a place and the map goes
     * there. Still bounded above: a card that fell out to the minimum zoom
     * has not framed anything, and that is what this assertion is for. */
    await checkViewMapParity(tab, check, label, "snow-map-host", "snow-map-hover",
      ["snow-basins", "snow-sites"], [200000, 16000000]);
    /* Two layers, two cards, one check each: the resolver walks the hits in
     * layer order, so a mistake there shows up as one kind of feature
     * answering with another kind of description. */
    await checkViewMapHover(tab, check, label, "snow-map-host", "snow-map-hover",
      "snow-basins", "of normal");
    await checkViewMapHover(tab, check, label, "snow-map-host", "snow-map-hover",
      "snow-sites", "of normal");

    /* Logic: one site's season, picked from the list. */
    if (viewport.logic) {
      /* One site's season. Chosen through the picker the way a reader would;
       * the drawn-point count is what proves a curve, not a prompt, is on
       * screen, and the address bar has to carry the choice. */
      const firstStation = await tab.evaluate(() =>
        document.querySelector("#snow-site optgroup option")?.getAttribute("value") ?? null);
      check(typeof firstStation === "string" && firstStation.length > 0,
        `${label}: the site picker offers no sites`);
      await tab.selectOption("#snow-site", firstStation);
      await tab.waitForFunction(
        () => window.__snowReady && window.__snowReady.site !== null, null, { timeout: 10000 });
      const siteState = await tab.evaluate(() => ({
        ready: window.__snowReady,
        chart: Boolean(document.querySelector("#snow-site-detail svg")),
        normalLine: Boolean(document.querySelector("#snow-site-detail .site-curve-normal")),
        monthRows: document.querySelectorAll("#snow-site-detail tbody tr").length,
        pathRows: document.querySelectorAll(
          "#snow-site-detail .hydrologic-path li").length,
        coordinates: document.querySelector(
          "#snow-site-detail .coordinate-facts")?.textContent ?? "",
        copyControl: Boolean(document.querySelector(
          "#snow-site-detail .coordinate-copy")),
        search: window.location.search,
        nameButtons: document.querySelectorAll(".site-name-button").length
      }));
      check(siteState.ready?.site === firstStation,
        `${label}: readiness reports site ${siteState.ready?.site}`);
      check(siteState.chart && siteState.ready?.siteCurvePoints > 0,
        `${label}: the site curve drew ${siteState.ready?.siteCurvePoints} points`);
      check(siteState.normalLine,
        `${label}: the site curve has no normal line to compare against`);
      check(siteState.monthRows > 0,
        `${label}: the site card published no month table rows`);
      check(siteState.pathRows === 3,
        `${label}: the site card has ${siteState.pathRows} hydrologic path rows`);
      check(siteState.coordinates.includes("Station point")
        && siteState.coordinates.includes("°") && siteState.copyControl,
      `${label}: the site card does not show both coordinate forms and a copy action`);
      check(siteState.search.includes("site="),
        `${label}: the chosen site is not in the address bar (${siteState.search})`);
      check(siteState.nameButtons === siteState.ready?.tableRows,
        `${label}: ${siteState.nameButtons} site name buttons for ${siteState.ready?.tableRows} rows`);
    }
    if (snowFiltersOpened) await tab.locator("#snow-filter-toggle").click();
    /* Last, on a settled page: every control is wired, every table is
     * filled, and the shadow roots have rendered their real controls. */
    checkLabelFonts(check, label, labelFonts);
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/snow-${viewport.name}.png`, fullPage: false });
    if (viewport.name === "desktop") {
      await tab.goto(`${URL}snow.html?state=all&area=14`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__snowReady !== undefined, null, { timeout: 60000 });
      await tab.waitForSelector(".drainage-menu calcite-select");
      await tab.evaluate(() => {
        const select = document.querySelector(".drainage-menu calcite-select");
        select.value = "all";
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      });
      await tab.waitForURL((url) => !url.searchParams.has("area"), { timeout: 10000 });
      await tab.waitForFunction((sites) => window.__snowReady?.sites === sites,
        snowPayload.site_count, { timeout: 60000 });
      check(await tab.locator("#snow-scope-summary").isHidden(),
        `${label}: clearing a coarser place did not restore the whole station set`);
    }

    /* A link to one site shows that site. The station is read from the
     * payload, never written here. The map's own framing cannot be read from
     * pixels (the canvas is blank headless), so the readiness field and the
     * card's place on screen carry the proof. */
    const linkedStation = snowPayload.sites[0]?.station;
    check(typeof linkedStation === "string" && linkedStation.length > 0,
      `${label}: the snow payload lists no site to link to`);
    await tab.goto(`${URL}snow.html?state=all&site=${encodeURIComponent(linkedStation)}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(
      (station) => window.__snowReady?.mapSite === station, linkedStation,
      { timeout: 60000 });
    const linkedState = await tab.evaluate(() => {
      const section = document.querySelector("#snow-site-detail")?.closest("section");
      const box = section?.getBoundingClientRect();
      return {
        ready: window.__snowReady,
        summary: document.querySelector("#snow-scope-summary")?.textContent ?? "",
        summaryHidden: document.querySelector("#snow-scope-summary")?.hidden ?? true,
        nowText: document.querySelector('[data-snow-kpi="now"]')?.textContent ?? "",
        nowNote: document.querySelector('[data-snow-kpi="now-note"]')?.textContent ?? "",
        peakText: document.querySelector('[data-snow-kpi="peak"]')?.textContent ?? "",
        peakNote: document.querySelector('[data-snow-kpi="peak-note"]')?.textContent ?? "",
        cardTop: box ? box.top : null,
        cardBottom: box ? box.bottom : null,
        viewport: window.innerHeight
      };
    });
    check(linkedState.ready?.mapSite === linkedStation && linkedState.ready?.site === linkedStation,
      `${label}: a link to ${linkedStation} framed ${linkedState.ready?.mapSite} and opened ${linkedState.ready?.site}`);
    /* The scroll runs a frame after the card is drawn, so the position is
     * polled rather than read once. */
    const cardShown = await tab.waitForFunction(() => {
      const box = document.querySelector("#snow-site-detail")?.closest("section")
        ?.getBoundingClientRect();
      return Boolean(box) && box.top < window.innerHeight && box.bottom > 0;
    }, null, { timeout: 5000 }).then(() => true, () => false);
    check(cardShown,
      `${label}: the linked site's card is not in the viewport (top ${linkedState.cardTop}, bottom ${linkedState.cardBottom}, viewport ${linkedState.viewport})`);
    check(!linkedState.summaryHidden && linkedState.summary.includes("The map is centred on "),
      `${label}: the place sentence does not say which site the map is centred on: "${linkedState.summary}"`);
    /* Early in the season the percent is refused and inches stand alone, so
     * this holds only when a percent is shown: then its two amounts are too. */
    const amounts = /Snow water is \d+\.\d+ in\. The usual amount for this date is \d+\.\d+ in\./;
    if (linkedState.nowText.trim().endsWith("%")) {
      check(amounts.test(linkedState.nowNote)
        && linkedState.nowNote.includes("not with a whole winter"),
      `${label}: the newest percent "${linkedState.nowText}" has no inches beside it: "${linkedState.nowNote}"`);
    }
    if (linkedState.peakText.trim().endsWith("%")) {
      check(amounts.test(linkedState.peakNote),
        `${label}: the best percent "${linkedState.peakText}" has no inches beside it: "${linkedState.peakNote}"`);
    }
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The precipitation view (ADR-130). Loaded through the same drainage-area
 * deep link as the snowpack view, so the two pages are proven to read one
 * place vocabulary. */
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const hostedOutage = watchConsoleErrors(tab, errors);
  const label = `Precipitation view (${viewport.name} ${viewport.width}px)`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}precipitation.html?area=140100`, {
      waitUntil: "domcontentloaded", timeout: 60000
    });
    await tab.waitForFunction(() => window.__precipReady !== undefined, null, { timeout: 60000 });
    const linked = await tab.evaluate(() => ({
      ready: window.__precipReady,
      areaControl: document.querySelector(".drainage-menu calcite-select")?.value,
      snowLink: document.querySelector("#precip-content a[href*='snow.html']:not(.precip-storm-name)")?.getAttribute("href") ?? null
    }));
    console.log("  ready:", JSON.stringify(linked.ready));
    check(linked.ready?.area === "140100" && linked.areaControl === "140100",
      `${label}: the shared link restored area ${linked.ready?.area}, control ${linked.areaControl}`);
    check(linked.ready?.sites > 0, `${label}: the place holds ${linked.ready?.sites} sites`);
    check(linked.snowLink?.includes("area=140100") === true,
      `${label}: the snowpack link does not carry the place (${linked.snowLink})`);

    /* The precipitation card loads on its own (ADR-125). Checked for what it
     * drew against what it reported, never against today's numbers: on the
     * first morning of a water year it may honestly have no line yet. It
     * fetches only once it nears the screen, so it is scrolled to first. */
    await tab.locator("#precip-card").scrollIntoViewIfNeeded();
    await tab.waitForFunction(
      () => window.__precipReady?.precipitation && window.__precipReady.precipitation.state !== "loading",
      null, { timeout: 60000 });
    const precip = await tab.evaluate(() => ({
      status: window.__precipReady?.precipitation,
      busy: document.querySelector(".precip-curve-host")?.getAttribute("aria-busy"),
      svg: Boolean(document.querySelector(".precip-curve-host svg")),
      empty: Boolean(document.querySelector(".precip-curve-host .chart-empty")),
      monthRows: document.querySelectorAll("#precip-card tbody tr").length,
      overflow: (() => {
        const card = document.querySelector("#precip-card");
        return card ? card.scrollWidth - card.clientWidth : -1;
      })()
    }));
    console.log("  precipitation:", JSON.stringify(precip));
    check(precip.status?.state === "ready",
      `${label}: the precipitation card ended as ${precip.status?.state}`);
    check(precip.busy === "false", `${label}: the precipitation chart left aria-busy ${precip.busy}`);
    check(precip.status?.stations <= linked.ready?.sites,
      `${label}: precipitation used ${precip.status?.stations} stations from ${linked.ready?.sites} in view`);
    check(precip.status?.curveDays > 0 ? precip.svg && precip.status.bandDays >= 365 : precip.empty,
      `${label}: precipitation drew ${precip.status?.curveDays} days and ${precip.status?.bandDays} steps, `
        + `svg ${precip.svg}, empty message ${precip.empty}`);
    check(precip.status?.curveDays === 0 || precip.monthRows === 13,
      `${label}: the precipitation table has ${precip.monthRows} rows`);
    check(precip.overflow <= 1, `${label}: the precipitation card overflows by ${precip.overflow}px`);
    /* Recent totals (ADR-129): checked against what the card reported, never
     * today's numbers. Every value is inches or a dash, never a percent. */
    const storm = await tab.evaluate(() => {
      const block = document.querySelector("#precip-card .precip-storm");
      return {
        shown: Boolean(block && !block.hidden),
        values: [...(block?.querySelectorAll(".precip-storm-kpis strong") ?? [])].map((node) => node.textContent),
        notes: [...(block?.querySelectorAll(".precip-storm-kpis small") ?? [])].map((node) => node.textContent),
        listed: block?.querySelectorAll(".precip-storm-list li").length ?? 0,
        text: block?.innerText ?? ""
      };
    });
    const stormStatus = precip.status?.storm;
    console.log("  storm totals:", JSON.stringify({ ...stormStatus, values: storm.values, listed: storm.listed }));
    check(stormStatus && stormStatus.endDate !== undefined && stormStatus.leftOut >= 0,
      `${label}: the readiness object has no storm totals`);
    /* Logic: the storm totals, their links and day buttons. */
    if (viewport.logic) {
      if (stormStatus?.endDate) {
        check(storm.shown && storm.values.length === 3
          && storm.values.every((value) => /^(\d+\.\d in|Less than 0\.1 in|—)$/.test(value)),
        `${label}: the storm totals read ${JSON.stringify(storm.values)}`);
        check(!storm.text.includes("%"), `${label}: the storm totals print a percent`);
        check(storm.listed === stormStatus.rows && storm.listed <= 8,
          `${label}: the storm list shows ${storm.listed} rows, readiness ${stormStatus.rows}`);
        const stationLinks = await tab.evaluate(() => [...document.querySelectorAll("#precip-card .precip-storm-list a.precip-storm-name")]
          .map((link) => link.getAttribute("href") ?? ""));
        check(stationLinks.length === storm.listed
          && stationLinks.every((href) => href.startsWith("./snow.html?state=all&site=")),
        `${label}: the station names link to ${JSON.stringify(stationLinks.slice(0, 2))}`);
        check(!stormStatus.available || stormStatus.stations === 0
          || storm.notes.some((note) => note === `Mean of ${stormStatus.stations} station${stormStatus.stations === 1 ? "" : "s"}`),
        `${label}: no storm total names its ${stormStatus.stations} stations`);
        await tab.locator(".precip-storm .precip-range button", { hasText: "7 days" }).click();
        await tab.waitForFunction(() => window.__precipReady?.precipitation?.storm?.window === 7, null, { timeout: 10000 });
        await tab.locator(".precip-storm .precip-range button", { hasText: "3 days" }).click();
      } else {
        check(!storm.shown, `${label}: storm totals show with no end day`);
      }
    }
    /* Logic: the chart's range buttons. */
    if (viewport.logic) {
      if (precip.status?.curveDays > 0) {
        /* The chart opens on the season so far and can show the whole year;
         * the whole year holds every band day the season view does not. */
        check(precip.status.range === "season",
          `${label}: the precipitation chart opened on ${precip.status.range}`);
        await tab.locator(".precip-range button", { hasText: "Whole water year" }).click();
        await tab.waitForFunction(() => window.__precipReady?.precipitation?.range === "year", null, { timeout: 10000 });
        const pressed = await tab.evaluate(() => [...document.querySelectorAll(".precip-controls .precip-range button")]
          .map((button) => button.getAttribute("aria-pressed")).join(","));
        check(pressed === "false,true", `${label}: the range buttons report ${pressed}`);
        await tab.locator(".precip-range button", { hasText: "Season so far" }).click();
      }
    }

    /* The map of recent totals (ADR-131). It starts only near the screen
     * and after the totals; the canvas is blank headless, so this checks
     * what the map reports and the text beside it, never its pixels. */
    await tab.locator("#precip-map-host").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => ["ready", "failed"].includes(window.__precipReady?.map?.state), null, { timeout: 60000 });
    const precipMap = await tab.evaluate(() => ({
      map: window.__precipReady?.map,
      busy: document.querySelector("#precip-map-host")?.getAttribute("aria-busy"),
      keyItems: document.querySelectorAll(".precip-map-key [role='listitem']").length,
      rankedLayout: (() => {
        const slot = document.querySelector(".precip-map-slot")?.getBoundingClientRect();
        const results = document.querySelector(".precip-storm-results")?.getBoundingClientRect();
        if (!slot || !results) return null;
        return matchMedia("(min-width: 72rem)").matches
          ? results.left >= slot.right - 1 && results.top < slot.bottom
          : results.top >= slot.bottom - 1;
      })()
    }));
    console.log("  precipitation map:", JSON.stringify(precipMap));
    check(precipMap.map?.state === "ready", `${label}: the precipitation map ended as ${precipMap.map?.state}`);
    check(precipMap.busy === "false", `${label}: the map host left aria-busy ${precipMap.busy}`);
    check(precipMap.map?.stations === linked.ready?.sites
      && precipMap.map.withValue + precipMap.map.notUsed === precipMap.map.stations,
    `${label}: the map counts ${JSON.stringify(precipMap.map)} for ${linked.ready?.sites} sites`);
    check(precipMap.map?.basins > 0 && precipMap.map.basinsWithValue <= precipMap.map.basins,
      `${label}: the map drew ${precipMap.map?.basins} drainage areas`);
    check(precipMap.keyItems === 7, `${label}: the map key has ${precipMap.keyItems} entries, not 7`);
    check(precipMap.rankedLayout === true,
      `${label}: the most precipitation list is out of place beside or below the map`);
    /* Logic: the map's day buttons and the values table. */
    if (viewport.logic) {
      if (stormStatus?.endDate) {
        await tab.locator(".precip-storm .precip-range button", { hasText: "7 days" }).click();
        await tab.waitForFunction(() => window.__precipReady?.map?.window === 7, null, { timeout: 10000 });
        await tab.locator(".precip-storm .precip-range button", { hasText: "3 days" }).click();
        await tab.waitForFunction(() => window.__precipReady?.map?.window === 3, null, { timeout: 10000 });
      }
      await tab.locator(".precip-map-table summary").click();
      /* The rows are built on the toggle event, which follows the click. */
      await tab.waitForFunction(() => document.querySelectorAll(".precip-map-table tbody tr").length > 0,
        null, { timeout: 10000 }).catch(() => {});
      const tableRows = await tab.locator(".precip-map-table tbody tr").count();
      check(tableRows === linked.ready?.sites,
        `${label}: the values table has ${tableRows} rows for ${linked.ready?.sites} sites`);
      await tab.locator(".precip-map-table summary").click();
    }

    /* The soil-moisture mode (ADR-142): the same map turned to the week's
     * change. Checked against what the page reports, never today's numbers;
     * the canvas is blank headless. Switching must not fetch the SDK or the
     * areas again: the soil file is the only new request. */
    /* Logic only: lets the refetch check below ignore the first area load. */
    if (viewport.logic) {
      /* The map starts when the card nears the screen, and its area layer asks
       * for its shapes after the section reports ready. Wait for that first
       * load to finish so it is not counted as the switch's request. */
      await tab.waitForFunction(() => {
        const map = window.__precipReady?.map;
        const view = document.querySelector("#precip-map-host arcgis-map")?.view;
        return map?.state === "ready" && map.viewReady && view?.updating === false;
      }, null, { timeout: 30000 });
    }
    const switchRequests = [];
    const onSwitchRequest = (request) => switchRequests.push(request.url());
    tab.on("request", onSwitchRequest);
    await tab.locator(".precip-map-mode-head button", { hasText: "Soil moisture" }).click();
    await tab.waitForFunction(() => ["ready", "failed"].includes(window.__precipReady?.map?.soil?.state),
      null, { timeout: 30000 });
    tab.off("request", onSwitchRequest);
    /* ADR-169: with stations compared, soil opens on past years. Check that
     * view, then choose the week's change, which the checks below read. A
     * file with no station compared opens on the change itself. */
    const firstSoil = await tab.evaluate(() => window.__precipReady?.map?.soil);
    if ((firstSoil?.compared ?? 0) > 0) {
      const pastYears = await tab.evaluate(() => {
        const visible = (element) => Boolean(element && element.getClientRects().length > 0);
        return {
          view: window.__precipReady?.map?.soil?.view,
          keyItems: [...document.querySelectorAll(".precip-soil-history-key [role='listitem']")].map((item) => item.textContent),
          keyShown: visible(document.querySelector(".precip-soil-history-key")),
          changeKeyShown: visible(document.querySelector(".precip-soil-key")),
          pressed: [...document.querySelectorAll(".precip-soil-views button")]
            .map((button) => button.getAttribute("aria-pressed")).join(","),
          counts: document.querySelector(".precip-soil-view-history .precip-note")?.textContent ?? "",
          search: window.location.search
        };
      });
      console.log("  soil past years:", JSON.stringify({ ...pastYears, keyItems: pastYears.keyItems.length }));
      const pastSearch = new URLSearchParams(pastYears.search);
      check(pastYears.view === "history" && pastYears.keyShown && !pastYears.changeKeyShown
        && pastYears.keyItems.length === 6 && pastYears.pressed === "true,false" && pastYears.counts !== ""
        && pastSearch.get("layer") === "soil" && !pastSearch.has("soil"),
      `${label}: soil opens on past years ${JSON.stringify(pastYears)}`);
      if (viewport.logic) {
        await tab.locator(".precip-soil-history-table summary").click();
        await tab.waitForFunction(() => document.querySelectorAll(".precip-soil-history-table tbody tr").length > 0,
          null, { timeout: 10000 }).catch(() => {});
        const pastRows = await tab.locator(".precip-soil-history-table tbody tr").count();
        check(pastRows === firstSoil.stations,
          `${label}: the past-years soil table has ${pastRows} rows for ${firstSoil.stations} stations`);
        await tab.locator(".precip-soil-history-table summary").click();
      }
      await checkAccessibility(tab, check, `${label}, soil past years`);
      await tab.locator(".precip-soil-views button", { hasText: "Change in 7 days" }).click();
      await tab.waitForFunction(() => window.__precipReady?.map?.soil?.view === "change", null, { timeout: 10000 });
      check(new URLSearchParams(await tab.evaluate(() => window.location.search)).get("soil") === "change",
        `${label}: the week's change is not in the link`);
    }
    const soilView = await tab.evaluate(() => {
      const visible = (element) => Boolean(element && element.getClientRects().length > 0);
      const card = document.querySelector("#precip-card");
      return {
        map: window.__precipReady?.map,
        pressed: [...document.querySelectorAll(".precip-map-mode-head button")]
          .map((button) => button.getAttribute("aria-pressed")).join(","),
        switchLabel: document.querySelectorAll(".precip-map-mode-head button")[1]?.textContent ?? "",
        switchOverflow: (() => {
          const head = document.querySelector(".precip-map-mode-head");
          return head ? head.scrollWidth - head.clientWidth : -1;
        })(),
        keyItems: [...document.querySelectorAll(".precip-soil-key [role='listitem']")].map((item) => item.textContent),
        keyShown: visible(document.querySelector(".precip-soil-key")),
        rainKeyShown: visible(document.querySelector(".precip-map-key")),
        dayButtonsShown: visible(document.querySelector("[aria-label='Days in the map and the station list']")),
        rainListShown: visible(document.querySelector(".precip-storm-list")),
        listed: document.querySelectorAll(".precip-soil-list li").length,
        sides: [...document.querySelectorAll(".precip-soil-side")].map((side) => ({
          title: side.querySelector(".chart-axis-title")?.textContent ?? "",
          rows: side.querySelectorAll("li").length,
          shown: visible(side),
          empty: visible(side.querySelector(".precip-soil-empty"))
        })),
        values: [...document.querySelectorAll(".precip-soil-list .precip-storm-value")].map((node) => node.textContent),
        busy: document.querySelector(".precip-map-mode-soil")?.getAttribute("aria-busy"),
        overflow: card ? card.scrollWidth - card.clientWidth : -1
      };
    });
    console.log("  soil mode:", JSON.stringify({ ...soilView.map?.soil, mode: soilView.map?.mode, listed: soilView.listed }));
    check(soilView.map?.soil?.state === "ready", `${label}: the soil file ended as ${soilView.map?.soil?.state}`);
    check(soilView.map?.mode === "soil" && soilView.pressed === "false,true,false",
      `${label}: the switch reports ${soilView.map?.mode}, pressed ${soilView.pressed}`);
    check(soilView.busy === "false", `${label}: the soil block left aria-busy ${soilView.busy}`);
    check(soilView.keyShown && !soilView.rainKeyShown && soilView.keyItems.length === 7
      && soilView.keyItems.includes("Within 2 points: steady")
      && soilView.keyItems.includes("No value: too few stations, or no reading on both days"),
    `${label}: the soil key reads ${JSON.stringify(soilView.keyItems)}`);
    check(!soilView.dayButtonsShown && !soilView.rainListShown,
      `${label}: soil mode still shows the day buttons (${soilView.dayButtonsShown}) or the rain list (${soilView.rainListShown})`);
    check(soilView.listed === soilView.map?.soil?.rows && soilView.listed <= 8
      && soilView.values.every((value) => /^(\d+\.\d points? (wetter|drier)|No change)$/.test(value)),
    `${label}: the soil list shows ${soilView.listed} rows (${JSON.stringify(soilView.values.slice(0, 3))})`);
    /* Ruling U6: the soil end date is on the switch, and the switch fits. */
    check(/^Soil moisture to [A-Z][a-z]{2} \d{1,2}$/.test(soilView.switchLabel)
      && soilView.switchOverflow <= 1,
    `${label}: the soil switch reads "${soilView.switchLabel}" and overflows by ${soilView.switchOverflow}px`);
    /* Ruling U5: four wetter and four drier, apart; an empty side says so. */
    check(soilView.sides.map((side) => side.title).join() === "Largest increase,Largest decrease"
      && soilView.sides.every((side) => side.rows <= 4
        && (!side.shown || (side.rows > 0) !== side.empty)),
    `${label}: the soil lists read ${JSON.stringify(soilView.sides)}`);
    check(soilView.map?.withValue + soilView.map?.notUsed === soilView.map?.stations
      && soilView.map?.soil?.withChange <= soilView.map?.soil?.stations,
    `${label}: soil mode counts ${JSON.stringify(soilView.map)}`);
    check(soilView.overflow <= 1, `${label}: the card overflows by ${soilView.overflow}px in soil mode`);
    /* Logic: the soil link, no refetch on the switch, and the soil table. */
    if (viewport.logic) {
      const soilSearch = new URLSearchParams(await tab.evaluate(() => window.location.search));
      check(soilSearch.get("layer") === "soil" && soilSearch.get("area") === "140100",
        `${label}: the link reads ${soilSearch} in soil mode`);
      /* The SDK may still pull its own worker chunks and ask the area service
       * for a count; what must not happen is the page's map module loading
       * again or the area shapes being fetched again. */
      const refetched = switchRequests.filter((url) => url.includes("reference.json")
        || /\/assets\/(precip-map|view-map)-[^/]*\.js/.test(url)
        || (/FeatureServer\/\d+\/query/.test(url) && !url.includes("returnGeometry=false")));
      check(refetched.length === 0, `${label}: switching to soil fetched ${JSON.stringify(refetched.slice(0, 3))}`);
      await tab.locator(".precip-soil-table summary").click();
      await tab.waitForFunction(() => document.querySelectorAll(".precip-soil-table tbody tr").length > 0,
        null, { timeout: 10000 }).catch(() => {});
      const soilRows = await tab.locator(".precip-soil-table tbody tr").count();
      check(soilRows === soilView.map?.soil?.stations,
        `${label}: the soil table has ${soilRows} rows for ${soilView.map?.soil?.stations} stations`);
      await tab.locator(".precip-soil-table summary").click();
    }
    await checkAccessibility(tab, check, `${label}, soil mode`);
    await tab.locator(".precip-map-mode-head button", { hasText: /^Precipitation$/ }).click();
    await tab.waitForFunction(() => window.__precipReady?.map?.mode === "rain", null, { timeout: 10000 });
    const backToRain = await tab.evaluate(() => ({
      dayButtons: Boolean(document.querySelector("[aria-label='Days in the map and the station list']")?.getClientRects().length),
      rainKey: Boolean(document.querySelector(".precip-map-key")?.getClientRects().length)
    }));
    check(backToRain.dayButtons && backToRain.rainKey,
      `${label}: back on rain, day buttons ${backToRain.dayButtons}, rain key ${backToRain.rainKey}`);
    /* Logic: the link back on rain. */
    if (viewport.logic) {
      const rainSearch = new URLSearchParams(await tab.evaluate(() => window.location.search));
      check(!rainSearch.has("layer") && rainSearch.get("area") === "140100",
        `${label}: the link reads ${rainSearch} back on rain`);
    }
    /* Past years (ADR-170): the third mode, its key and its lists, and its
     * link. Data-independent: counts are compared with the readiness
     * object, never with today's numbers. */
    await tab.locator(".precip-map-mode-head button", { hasText: "Season against past years" }).click();
    await tab.waitForFunction(() => window.__precipReady?.map?.mode === "years"
      && window.__precipReady?.map?.years?.state === "ready", null, { timeout: 60000 });
    const yearsView = await tab.evaluate(() => ({
      map: window.__precipReady?.map,
      key: Boolean(document.querySelector(".precip-years-key")?.getClientRects().length),
      rainKey: Boolean(document.querySelector(".precip-map-key")?.getClientRects().length),
      dayButtons: Boolean(document.querySelector("[aria-label='Days in the map and the station list']")?.getClientRects().length),
      listRows: document.querySelectorAll(".precip-map-mode-years .precip-years-list li").length,
      pressed: [...document.querySelectorAll(".precip-map-mode-head button")].map((b) => b.getAttribute("aria-pressed")).join(",")
    }));
    check(yearsView.key && !yearsView.rainKey && !yearsView.dayButtons && yearsView.pressed === "false,false,true"
      && yearsView.listRows === yearsView.map?.years?.rows && (yearsView.map?.years?.stations ?? 0) > 0,
      `${label}: past years mode ${JSON.stringify({ ...yearsView, map: yearsView.map?.years })}`);
    if (viewport.logic) {
      const yearsSearch = new URLSearchParams(await tab.evaluate(() => window.location.search));
      check(yearsSearch.get("layer") === "years", `${label}: the past years link reads ${yearsSearch}`);
    }
    await checkAccessibility(tab, check, `${label}, past years mode`);
    await tab.locator(".precip-map-mode-head button", { hasText: /^Precipitation$/ }).click();
    await tab.waitForFunction(() => window.__precipReady?.map?.mode === "rain", null, { timeout: 10000 });
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/precipitation-${viewport.name}.png`, fullPage: false });
    /* Logic: shared soil and unknown-layer links. */
    if (viewport.logic) {
      /* A shared soil link opens in soil mode (ADR-142), area kept; an unknown
       * value opens on rain. */
      await tab.goto(`${URL}precipitation.html?area=140100&layer=soil`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__precipReady?.map?.soil?.state === "ready", null, { timeout: 60000 });
      const soilLink = await tab.evaluate(() => ({
        map: window.__precipReady?.map,
        area: window.__precipReady?.area,
        pressed: [...document.querySelectorAll(".precip-map-mode-head button")].map((b) => b.getAttribute("aria-pressed")).join(","),
        search: window.location.search
      }));
      check(soilLink.map?.mode === "soil" && soilLink.pressed === "false,true,false" && soilLink.area === "140100"
        && soilLink.search === "?area=140100&layer=soil",
      `${label}: the soil link opened ${JSON.stringify(soilLink)}`);
      await tab.goto(`${URL}precipitation.html?area=140100&layer=snow`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__precipReady?.map !== undefined, null, { timeout: 60000 });
      const oddLink = await tab.evaluate(() => window.__precipReady?.map?.mode);
      check(oddLink === "rain", `${label}: an unknown layer opened ${oddLink}`);
    }
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The recent totals need only the 10 KB daily file. They must not wait for
 * the half-megabyte history: held back here for eight seconds, the totals
 * still draw while the season figures are loading. */
{
  const context = await newPageContext(browser, VIEWPORTS[2]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const label = "Precipitation view, slow history (small-phone)";
  console.log(`\n=== ${label}`);
  await context.route("**/precipitation_history.json", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 8000));
    await route.continue();
  });
  try {
    await tab.goto(`${URL}precipitation.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__precipReady?.precipitation?.recent === "ready", null, { timeout: 30000 });
    const early = await tab.evaluate(() => ({
      season: window.__precipReady?.precipitation?.state,
      figures: document.querySelectorAll("#precip-card .precip-storm-kpis strong").length,
      listed: document.querySelectorAll("#precip-card .precip-storm-list li").length
    }));
    console.log("  before the history:", JSON.stringify(early));
    check(early.season === "loading",
      `${label}: the season figures were ${early.season} before the held history arrived`);
    check(early.figures === 3 && early.listed > 0,
      `${label}: ${early.figures} recent figures and ${early.listed} stations drew before the history`);
    await tab.waitForFunction(() => window.__precipReady?.precipitation?.state === "ready", null, { timeout: 60000 });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* Past years without the history (ADR-170). While the history loads, the
 * past-years mode draws no value anywhere, so rain colours never stand
 * under its key. When the history fails, the map returns to rain and says
 * so. Choosing past years again fetches it again and draws the comparison. */
{
  const context = await newPageContext(browser, VIEWPORTS[2]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const label = "Precipitation view, past years without the history (small-phone)";
  console.log(`\n=== ${label}`);
  let release = () => {};
  const gate = new Promise((resolve) => { release = resolve; });
  let phase = "fail";
  await context.route("**/precipitation_history.json", async (route) => {
    await gate;
    if (phase === "fail") await route.abort();
    else await route.continue();
  });
  try {
    await tab.goto(`${URL}precipitation.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__precipReady?.precipitation?.recent === "ready", null, { timeout: 30000 });
    await tab.locator(".precip-map-mode-head").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => ["ready", "failed"].includes(window.__precipReady?.map?.state), null, { timeout: 20000 })
      .catch(() => {});
    const yearsButton = tab.locator(".precip-map-mode-head button", { hasText: "Season against past years" });
    await yearsButton.click();
    await tab.waitForFunction(() => window.__precipReady?.map?.mode === "years", null, { timeout: 10000 });
    const loading = await tab.evaluate(() => ({
      map: window.__precipReady?.map,
      yearsKey: Boolean(document.querySelector(".precip-years-key")?.getClientRects().length),
      rainKey: Boolean(document.querySelector(".precip-map-mode-rain")?.getClientRects().length)
    }));
    console.log("  while the history loads:", JSON.stringify({ state: loading.map?.state, years: loading.map?.years?.state,
      basinsWithValue: loading.map?.basinsWithValue, withValue: loading.map?.withValue }));
    check(loading.map?.years?.state === "waiting" && loading.yearsKey && !loading.rainKey
      && loading.map?.withValue === 0 && (loading.map?.state !== "ready" || loading.map?.basinsWithValue === 0),
      `${label}: past years while the history loads ${JSON.stringify(loading)}`);
    release();
    await tab.waitForFunction(() => window.__precipReady?.map?.years?.state === "failed", null, { timeout: 30000 });
    const failed = await tab.evaluate(() => ({
      mode: window.__precipReady?.map?.mode,
      pressed: [...document.querySelectorAll(".precip-map-mode-head button")].map((b) => b.getAttribute("aria-pressed")).join(","),
      yearsKey: Boolean(document.querySelector(".precip-years-key")?.getClientRects().length),
      rainKey: Boolean(document.querySelector(".precip-map-mode-rain")?.getClientRects().length),
      failure: [...document.querySelectorAll("#precip-card p")].map((p) => p.textContent ?? "")
        .find((text) => text.startsWith("The past years could not load")) ?? null,
      layer: new URLSearchParams(window.location.search).get("layer")
    }));
    console.log("  after the history failed:", JSON.stringify(failed));
    check(failed.mode === "rain" && failed.pressed === "true,false,false" && failed.rainKey && !failed.yearsKey
      && failed.failure !== null && failed.layer !== "years",
      `${label}: a failed history must return the map to rain and say so ${JSON.stringify(failed)}`);
    phase = "pass";
    await yearsButton.click();
    await tab.waitForFunction(() => window.__precipReady?.map?.mode === "years"
      && window.__precipReady?.map?.years?.state === "ready", null, { timeout: 60000 });
    const recovered = await tab.evaluate(() => ({
      years: window.__precipReady?.map?.years,
      season: window.__precipReady?.precipitation?.state,
      yearsKey: Boolean(document.querySelector(".precip-years-key")?.getClientRects().length),
      layer: new URLSearchParams(window.location.search).get("layer")
    }));
    console.log("  after the retry:", JSON.stringify(recovered));
    check(recovered.season === "ready" && recovered.yearsKey && (recovered.years?.stations ?? 0) > 0
      && recovered.layer === "years",
      `${label}: choosing past years again must fetch the history and draw it ${JSON.stringify(recovered)}`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The season turn (ADR-121). The current season with the finished one drawn
 * behind it on the chart, then the finished season itself through its own
 * link. Neither check names a date the daily file decides: the current
 * season is held to its own peak rule, the finished one to its frozen file. */
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const hostedOutage = watchConsoleErrors(tab, errors);
  const label = `Snowpack seasons (${viewport.name} ${viewport.width}px)`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}snow.html?state=all`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__snowReady?.mapDay !== undefined, null, { timeout: 60000 });
    const before = await tab.evaluate(() => window.__snowReady);
    check(before.seasonsOffered >= 2 && before.comparisonSeason === before.season - 1,
      `${label}: offers ${before.seasonsOffered} seasons, compares with ${before.comparisonSeason}`);
    /* Fetched only near the chart, so a reader who never scrolls never pays
     * for a second season. */
    await tab.locator("#snow-curve-host").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => ["loaded", "failed"]
      .includes(window.__snowReady?.comparisonStatus), null, { timeout: 60000 });
    const current = await tab.evaluate(() => ({
      ready: window.__snowReady,
      keyItems: document.querySelectorAll("#snow-curve-key [role=listitem]").length,
      otherLine: Boolean(document.querySelector("#snow-curve-host .snow-line-other")),
      monthColumns: document.querySelectorAll("#snow-month-head th").length,
      monthRows: document.querySelectorAll("#snow-month-rows tr").length,
      reading: document.querySelector("#snow-day-reading")?.textContent ?? "",
      route: document.querySelector(".snow-season-route-link")?.getAttribute("href") ?? null,
      scroll: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth
    }));
    console.log("  seasons:", JSON.stringify({
      season: current.ready.season, peak: current.ready.mapPeak, day: current.ready.mapDay,
      comparison: current.ready.comparisonStatus, points: current.ready.comparisonPoints
    }));
    check(current.ready.comparisonStatus === "loaded" && current.ready.comparisonPoints > 0
      && current.otherLine && current.keyItems === 3,
    `${label}: the finished season drew ${current.ready.comparisonPoints} points `
      + `(${current.ready.comparisonStatus}), key ${current.keyItems}`);
    check(current.monthColumns === 4 && current.monthRows === 12,
      `${label}: the month table has ${current.monthColumns} columns and `
      + `${current.monthRows} rows with a second season`);
    /* Early in a season there is no peak; the map says so and links to the
     * last finished season's. Later there is a peak and no link. */
    if (current.ready.mapPeak === null) {
      check(current.route !== null && current.route.includes(`season=${
        current.ready.season - 2}-`) && !/high point|most snow/.test(current.reading),
      `${label}: no peak yet, route ${current.route}, reading "${current.reading}"`);
    } else {
      check(current.route === null,
        `${label}: the season has a peak and still links to another (${current.route})`);
    }
    check(current.scroll <= current.viewport + 1,
      `${label}: page overflows horizontally (${current.scroll}px in ${current.viewport}px)`);

    /* Logic: a finished season, opened from its link. */
    if (viewport.logic) {
      const finished = current.ready.season - 1;
      await tab.goto(`${URL}snow.html?state=all&season=${finished - 1}-${
        String(finished % 100).padStart(2, "0")}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__snowReady?.mapDay !== undefined, null, { timeout: 60000 });
      const archived = await tab.evaluate(() => ({
        ready: window.__snowReady,
        reading: document.querySelector("#snow-day-reading")?.textContent ?? "",
        note: document.querySelector("#snow-season-note")?.textContent ?? "",
        control: document.querySelector("#snow-season")?.value ?? null,
        search: window.location.search
      }));
      console.log("  finished:", JSON.stringify({
        season: archived.ready.season, peak: archived.ready.mapPeak, day: archived.ready.mapDay
      }));
      check(archived.ready.season === finished && archived.control === String(finished),
        `${label}: the season link opened ${archived.ready.season}, control ${archived.control}`);
      check(archived.ready.mapPeak !== null && archived.ready.mapDay === archived.ready.mapPeak
        && archived.reading.includes("season high point"),
      `${label}: the finished season opened on ${archived.ready.mapDay}, peak `
        + `${archived.ready.mapPeak}, reading "${archived.reading}"`);
      check(archived.ready.mapBasinsWithValues > 0,
        `${label}: the finished season's peak coloured no basin`);
      check(archived.note.includes("finished") && archived.search.includes("season="),
        `${label}: the finished season is not named as such (${archived.note}, ${archived.search})`);
    }
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/snow-season-${viewport.name}.png`, fullPage: false });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The drought view. The readiness counts protect against a page that paints
 * the shell and renders no drainage areas; the storage join is asserted
 * separately because it is allowed to fail without failing the page, and a
 * silent join failure would quietly remove the page's whole point. */
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  const hostedOutage = watchConsoleErrors(tab, errors);
  const label = `Drought view (${viewport.name} ${viewport.width}px)`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}drought.html`, {
      waitUntil: "domcontentloaded", timeout: 60000
    });
    await tab.waitForFunction(() => window.__droughtReady !== undefined, null, { timeout: 60000 });
    const droughtFiltersOpened = await exerciseMobileFilterDisclosure(
      tab, check, label, "drought", viewport);
    /* The comparison charts sit in sections that start closed, and a chart
     * measures its host, so none is drawn until its section is opened. Check
     * both halves of that, then open them the way a reader does. */
    const closedFirst = await tab.evaluate(() => ({
      open: ["drought-scatter-details", "drought-gap-details", "drought-calendar-card"]
        .map((id) => document.getElementById(id)?.open),
      drawn: ["drought-scatter-host", "drought-gap-host"]
        .map((id) => document.getElementById(id)?.querySelector("svg") !== null),
      totalRows: document.querySelectorAll(".drought-row").length,
      visibleRows: [...document.querySelectorAll(".drought-row")]
        .filter((row) => !row.hidden).length,
      toc: [...document.querySelectorAll(".drought-toc a")]
        .map((link) => link.getAttribute("href")),
      pageHeight: document.documentElement.scrollHeight
    }));
    console.log("  closed first:", JSON.stringify(closedFirst));
    check(closedFirst.open.every((value) => value === false)
      && closedFirst.drawn.every((value) => value === false),
    `${label}: a comparison section starts open or drawn ${JSON.stringify(closedFirst)}`);
    check(closedFirst.visibleRows === Math.min(12, closedFirst.totalRows),
    `${label}: ${closedFirst.visibleRows} area rows show before the reader asks for more`);
    check(closedFirst.toc.length > 0 && (await tab.evaluate((hrefs) =>
      hrefs.every((href) => document.querySelector(href) !== null), closedFirst.toc)),
    `${label}: an "On this page" link points at nothing ${JSON.stringify(closedFirst.toc)}`);
    await tab.locator("#drought-scatter-details > summary").click();
    await tab.locator("#drought-gap-details > summary").click();
    await tab.waitForFunction(() =>
      ["drought-scatter-host", "drought-gap-host"].every((id) => {
        const host = document.getElementById(id);
        return host?.querySelector("svg") !== null
          && host?.getAttribute("aria-busy") !== "true";
      }), null, { timeout: 10000 });
    /* Every area stays reachable: the control shows the rest. */
    const showAll = tab.locator("#drought-show-all-areas");
    if (await showAll.isVisible()) {
      await showAll.click();
      const shown = await tab.evaluate(() => [...document.querySelectorAll(".drought-row")]
        .filter((row) => !row.hidden).length);
      check(shown === (await tab.evaluate(() => window.__droughtReady?.rows)),
        `${label}: "Show all areas" shows ${shown} rows`);
    }
    const state = await tab.evaluate(() => ({
      ready: window.__droughtReady,
      rows: document.querySelectorAll(".drought-row").length,
      bars: document.querySelectorAll(".drought-bar").length,
      tableRows: document.querySelectorAll("#drought-table-rows tr").length,
      legendItems: document.querySelectorAll(".drought-legend-item").length,
      gapRows: document.querySelectorAll(".drought-gap-row").length,
      severityBars: document.querySelectorAll(".drought-severity-bar").length,
      summaryCards: [...document.querySelectorAll(".drought-summary .overview-kpi")]
        .map((card) => ({
          width: card.getBoundingClientRect().width,
          overflowCount: [...card.querySelectorAll("span, strong, small")]
            .filter((node) => node.scrollWidth > node.clientWidth + 1).length
        })),
      /* Every row and every bar carries its own sentence. A chart whose
       * marks a screen reader cannot read is half a chart on this page. */
      gapTitles: document.querySelectorAll(".drought-gap-row > title").length,
      severityTitles: document.querySelectorAll(".drought-severity-bar > title").length,
      /* The label lane is fixed, so a long drainage-area name can start left
       * of the canvas and lose its first word -- which is what 140 units of
       * padding did to "Escalante Desert-Sevier Lake". */
      clippedNames: [...document.querySelectorAll(".drought-gap-name")]
        .filter((node) => node.getBBox().x < 0).length,
      responsiveCharts: ["drought-scatter-host", "drought-gap-host", "drought-change-host"]
        .map((id) => {
          const host = document.getElementById(id);
          const svg = host?.querySelector("svg");
          return {
            id,
            hostWidth: host?.getBoundingClientRect().width ?? 0,
            svgWidth: svg?.getBoundingClientRect().width ?? 0,
            viewBoxWidth: svg?.viewBox.baseVal.width ?? 0,
            busy: host?.getAttribute("aria-busy")
          };
        }),
      areaLinks: [...document.querySelectorAll(".drought-row-links a")]
        .map((link) => link.getAttribute("href")),
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth
    }));
    console.log("  ready:", JSON.stringify(state.ready));
    check(state.ready?.units > 0 && state.rows === state.ready?.rows,
      `${label}: rendered ${state.rows} area rows, readiness reported ${state.ready?.rows}`);
    check(state.bars === state.rows && state.tableRows === state.rows,
      `${label}: ${state.bars} bars and ${state.tableRows} table rows for ${state.rows} areas`);
    check(state.summaryCards.length === 4
      && state.summaryCards.every((card) => card.overflowCount === 0),
    `${label}: summary text leaves its card ${JSON.stringify(state.summaryCards)}`);
    const summaryWidths = state.summaryCards.map((card) => card.width);
    check(Math.max(...summaryWidths) - Math.min(...summaryWidths) <= 1,
      `${label}: summary card widths differ ${JSON.stringify(summaryWidths)}`);
    check(expectedStorageJoined > 0
      && state.ready?.storageJoined === expectedStorageJoined,
      `${label}: storage joined ${state.ready?.storageJoined} areas, expected `
      + `${expectedStorageJoined} of ${state.ready?.units} drawn`);
    const badLink = state.areaLinks.find((href) =>
      !/^\.\/(snow\.html)?\?area=\d{6}$/.test(href));
    check(state.areaLinks.length === state.rows * 2 && badLink === undefined,
      `${label}: cross links are malformed (${badLink ?? "count " + state.areaLinks.length})`);

    /* The two charts that rank and count the areas.
     *
     * They answer different questions over different sets, which is why the
     * counts are checked separately rather than against each other: the
     * ranked comparison covers the areas that have a reservoir reading, and
     * the severity distribution covers every published area. */
    check(state.gapRows === state.ready?.gapRows && state.gapRows > 0,
      `${label}: drew ${state.gapRows} ranked rows, readiness reported ` +
      `${state.ready?.gapRows}`);
    check(state.ready?.severityAreas === state.ready?.units,
      `${label}: the severity chart accounted for ${state.ready?.severityAreas} ` +
      `of ${state.ready?.units} areas`);
    /* Every published class plus the no-drought bucket, whether or not any
     * area is at it -- a chart with different bars each week cannot be
     * compared with last week's. */
    check(state.severityBars === 6,
      `${label}: the severity chart drew ${state.severityBars} levels, expected 6`);
    check(state.gapTitles === state.gapRows
      && state.severityTitles === state.severityBars,
    `${label}: ${state.gapTitles}/${state.gapRows} ranked rows and ` +
    `${state.severityTitles}/${state.severityBars} severity bars carry a description`);
    check(state.clippedNames === 0,
      `${label}: ${state.clippedNames} drainage-area names are cut off by the chart edge`);
    for (const chart of state.responsiveCharts.filter((entry) => entry.svgWidth > 0)) {
      check(Math.abs(chart.svgWidth - chart.hostWidth) <= 1
        && Math.abs(chart.viewBoxWidth - chart.hostWidth) <= 1,
      `${label}: #${chart.id} is ${chart.svgWidth}px in a ${chart.hostWidth}px host `
        + `with a ${chart.viewBoxWidth}-unit viewBox`);
      check(chart.busy !== "true", `${label}: #${chart.id} is still busy after drawing`);
    }
    /* A real resize, not only three fresh loads at three sizes. The observer
     * has a fixed deadline and redraws against the latest measured width. */
    if (viewport.name === "desktop") {
      const originalScatterWidth = state.responsiveCharts[0]?.viewBoxWidth ?? 0;
      await tab.setViewportSize({ width: viewport.width - 80, height: viewport.height });
      await tab.waitForFunction((before) => {
        const host = document.getElementById("drought-scatter-host");
        const svg = host?.querySelector("svg");
        return host?.getAttribute("aria-busy") === "false"
          && svg?.viewBox.baseVal.width !== before
          && Math.abs((svg?.viewBox.baseVal.width ?? 0)
            - (host?.getBoundingClientRect().width ?? 0)) <= 1;
      }, originalScatterWidth, { timeout: 5000 });
      await tab.setViewportSize({ width: viewport.width, height: viewport.height });
      await tab.waitForFunction((wanted) => {
        const host = document.getElementById("drought-scatter-host");
        const svg = host?.querySelector("svg");
        return host?.getAttribute("aria-busy") === "false"
          && Math.abs((svg?.viewBox.baseVal.width ?? 0) - wanted) <= 1;
      }, originalScatterWidth, { timeout: 5000 });
    }
    check(state.scroll <= state.viewport + 1,
      `${label}: page overflows horizontally (${state.scroll}px in ${state.viewport}px)`);

    /* The map half: the weekly polygons in the monitor's palette under the
     * drainage outlines. Counted, because a blank canvas screenshots fine. */
    await tab.waitForFunction(
      () => window.__droughtReady && window.__droughtReady.mapClassesDrawn !== undefined,
      null, { timeout: 60000 });
    const mapState = await tab.evaluate(() => ({ ready: window.__droughtReady }));
    console.log("  map:", JSON.stringify({
      classes: mapState.ready?.mapClassesDrawn,
      outlines: mapState.ready?.mapOutlines,
      basemap: mapState.ready?.mapBasemap
    }));
    check(mapState.ready?.mapClassesDrawn > 0 && mapState.ready?.mapClassesDrawn <= 5,
      `${label}: the map drew ${mapState.ready?.mapClassesDrawn} drought classes`);
    check(mapState.ready?.mapOutlines === mapState.ready?.units,
      `${label}: ${mapState.ready?.mapOutlines} outlines for ${mapState.ready?.units} areas`);
    check(mapState.ready?.mapAreaLabels === mapState.ready?.units,
      `${label}: ${mapState.ready?.mapAreaLabels} names for ` +
      `${mapState.ready?.units} drainage areas`);
    check(mapState.ready?.mapAreaLabelsDeconflicted === true,
      `${label}: the drainage names are not being placed by the label engine`);
    check(mapState.ready?.mapReservoirs > 0,
      `${label}: the drought map placed ${mapState.ready?.mapReservoirs} reservoirs`);
    /* The key now lives on the map rather than above it, so it is attached
     * once the component has claimed the host -- checked here rather than
     * with the figures, which is where it used to be. It is attached on the
     * failure path too, because a key still describes the bars below. */
    const legend = await tab.evaluate(() => {
      const host = document.querySelector("#drought-map-host")?.getBoundingClientRect();
      const inset = document.querySelector(".map-inset-legend");
      const box = inset?.getBoundingClientRect();
      return {
        items: document.querySelectorAll(".drought-legend-item").length,
        /* Whether it is *actually* over the map, not whether it carries the
         * class: below 42rem the same element is deliberately laid out under
         * the map instead, because a card that short would lose a third of
         * itself to a key sitting on it. */
        inset: Boolean(inset) && getComputedStyle(inset).position === "absolute",
        insideMap: box && host
          ? box.left >= host.left - 1 && box.right <= host.right + 1
            && box.top >= host.top - 1 && box.bottom <= host.bottom + 1
          : null,
        /* The right of the map is the zoom control's lane, the same rule the
         * title card follows on the storage map. */
        clearsControls: box && host ? box.right <= host.right - 40 : null
      };
    });
    check(legend.items === 6,
      `${label}: the legend shows ${legend.items} classes, expected 6`);
    if (legend.inset) {
      check(legend.insideMap === true,
        `${label}: the inset legend is not inside the map it explains`);
      check(legend.clearsControls === true,
        `${label}: the inset legend reaches into the map control lane`);
    }
    check(mapState.ready?.mapReservoirLabels === true,
      `${label}: the drought map drew reservoirs without their names`);
    /* Placed, and not on screen until a reader asks. The whole roster of
     * labelled points over five broad classes is more ink than this map's
     * one question asks for, and the roster is about three times the size
     * the last judgement of that balance was made against. The points stay
     * built so the toggle costs no fetch, which is why the count above is
     * still greater than zero while this is false. */
    check(mapState.ready?.mapReservoirsShown === false,
      `${label}: the drought map shows reservoirs on load ` +
      `(${mapState.ready?.mapReservoirsShown})`);
    check(mapState.ready?.mapSnowSites === snowSiteInventory.site_count,
      `${label}: the drought map placed ${mapState.ready?.mapSnowSites} of `
      + `${snowSiteInventory.site_count} snowpack sites`);
    check(mapState.ready?.mapSnowSitesShown === false,
      `${label}: the drought map shows snowpack sites on load `
      + `(${mapState.ready?.mapSnowSitesShown})`);
    await tab.locator("#drought-show-snow-sites").check();
    await tab.waitForFunction(
      () => window.__droughtReady?.mapSnowSitesShown === true,
      null, { timeout: 5000 });

    /* The hosted boundaries are optional, so the layer list is checked
     * against what actually loaded rather than against a fixed list -- a
     * refused state service is a supported outcome, and a test that failed
     * on it would be testing Esri's uptime. */
    /* On this map the borrowed geography draws *above* the classes, because
     * the classes are continuous (ADR-061) -- so the states and counties come
     * late in the layer list here and early on the maps whose subject is a
     * point. Their labels are unaffected either way: the SDK paints those
     * above every layer whatever the operational order. */
    const boundaryLayers = [
      ...(mapState.ready?.mapStateBoundaries ? ["reference-states"] : []),
      ...(mapState.ready?.mapCountyBoundaries ? ["reference-counties"] : [])
    ];
    console.log("  boundaries:", JSON.stringify({
      states: mapState.ready?.mapStateBoundaries,
      counties: mapState.ready?.mapCountyBoundaries
    }));
    await checkViewMapParity(tab, check, label, "drought-map-host", "drought-map-hover",
      /* No terrain, and the borrowed boundaries above the classes rather
       * than beneath them (ADR-061). Drought classes are a continuous
       * surface: they tile the region with no gaps, so a line over them
       * always has fill on both sides and partitions the subject instead of
       * hiding it. That is why this order is safe here and why the storage
       * and snow maps, whose subject is a point, keep theirs sunk -- a line
       * across a point occludes it, which is the Flaming Gorge failure
       * ADR-042 was written from. */
      /* The boundary is cased: a wide bright pass under a narrow dark one,
       * so the outline reads on the palest class and on the darkest. They
       * are two layers over one service because a casing has to be down
       * before any core is drawn, and one layer cannot order that across
       * features -- a neighbour's casing would paint over a shared edge.
       * The names ride the core layer's label pass (ADR-047). */
      /* The change fill sits directly over the classes and under the
       * outlines, because it replaces them rather than joining them: only
       * one of the two is ever visible (ADR-074), and both are continuous
       * surfaces the reference geometry above is there to locate. The map
       * opens on the classes, so this is the stacking order and not what is
       * on screen -- `mapMode` is the field that reports the second. */
      ["usdm-classes", "usdm-change", "drainage-outline-casing",
        "drainage-outlines", ...boundaryLayers, "reservoir-reference",
        "snow-site-reference"]);
    /* The label ladder: at the opening view the states and the drainage areas
     * are named and the reservoirs are not, which is the whole point of the
     * thresholds -- the drainage areas are this map's subject and the
     * reservoirs are reference points with a map of their own. The counties
     * are not even fetched yet. */
    const ladder = await tab.evaluate(() => {
      const view = document.querySelector("#drought-map-host arcgis-map").view;
      const at = (id) => {
        const layer = view.map.findLayerById(id);
        if (!layer) return null;
        const info = layer.labelingInfo?.[0];
        return {
          layerHidden: (layer.minScale > 0 && view.scale > layer.minScale),
          labelsOn: Boolean(info)
            && (info.minScale === 0 || view.scale <= info.minScale)
            && (info.maxScale === 0 || view.scale >= info.maxScale),
          size: info?.symbol?.font?.size ?? null
        };
      };
      return {
        scale: Math.round(view.scale),
        areaNames: at("drainage-outlines"),
        states: at("reference-states"),
        counties: at("reference-counties"),
        reservoirs: at("reservoir-reference")
      };
    });
    check(ladder.reservoirs?.labelsOn === false,
      `${label}: reservoir names are already on at 1:${ladder.scale}`);
    /* What this map does name at its opening view is the drainage areas,
     * which is what every figure below it is keyed to. Without them a reader
     * matches an outline to a table row by position. */
    check(ladder.areaNames?.labelsOn === true,
      `${label}: the drainage areas are not named at 1:${ladder.scale}, which ` +
      "leaves a reader matching an outline to a table row by position");
    /* A name inside another name's shape is never larger than it, and a
     * drainage area sits inside a state. */
    check(ladder.states === null
      || ladder.states.size > ladder.areaNames?.size,
    `${label}: state names (${ladder.states?.size}) are not larger than ` +
      `drainage-area names (${ladder.areaNames?.size})`);
    check(ladder.counties === null || ladder.counties.layerHidden === true,
      `${label}: county outlines are already drawn at 1:${ladder.scale}`);
    check(ladder.states === null || ladder.states.labelsOn === true,
      `${label}: state names are not on at 1:${ladder.scale}`);
    /* A name inside another name's shape is never larger than it. */
    check(ladder.states === null
      || ladder.states.size > ladder.reservoirs.size,
    `${label}: state names (${ladder.states?.size}) are not larger than ` +
      `reservoir names (${ladder.reservoirs?.size})`);
    await checkViewMapHover(tab, check, label, "drought-map-host", "drought-map-hover",
      "drainage-outlines", "of the land is");
    await checkViewMapHover(tab, check, label, "drought-map-host", "drought-map-hover",
      "usdm-classes", "Drought class");
    await checkViewMapHover(tab, check, label, "drought-map-host", "drought-map-hover",
      "reservoir-reference", "Reservoir,");
    if (droughtFiltersOpened) await tab.locator("#drought-filter-toggle").click();

    /* The ten-year cards (ADR-123). The archive is fetched only when they
     * come near the screen, so this scrolls to them first and then waits on
     * the readiness field rather than on a fixed delay. */
    await tab.locator("#drought-decade-card").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => ["loaded", "failed"].includes(
      window.__droughtReady?.decadeState ?? ""), null, { timeout: 30000 });
    const decade = await tab.evaluate(() => {
      const host = document.getElementById("drought-decade-host");
      const svg = host?.querySelector("svg");
      return {
        ready: window.__droughtReady,
        bands: host?.querySelectorAll(".drought-history-band").length ?? 0,
        now: host?.querySelectorAll(".drought-history-now").length ?? 0,
        svgWidth: svg?.getBoundingClientRect().width ?? 0,
        hostWidth: host?.getBoundingClientRect().width ?? 0,
        busy: [host, document.getElementById("drought-calendar-host")]
          .map((node) => node?.getAttribute("aria-busy")),
        calendarNames: document.querySelectorAll(".drought-calendar-name").length,
        calendarStrips: [...document.querySelectorAll(".drought-calendar-strip")]
          .filter((strip) => (strip.getAttribute("aria-label") ?? "").length > 0).length,
        pressed: [...document.querySelectorAll(".drought-calendar-name[aria-pressed=\"true\"]")]
          .map((button) => button.dataset.code),
        yearRows: document.querySelectorAll("#drought-decade-year-rows tr").length,
        tableRows: document.querySelectorAll("#drought-calendar-rows tr").length,
        keyItems: document.querySelectorAll("#drought-calendar-key li").length,
        scroll: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth
      };
    });
    console.log("  decade:", JSON.stringify({
      state: decade.ready?.decadeState, weeks: decade.ready?.decadeWeeks,
      area: decade.ready?.decadeArea, rows: decade.ready?.calendarRows
    }));
    check(decade.ready?.decadeState === "loaded",
      `${label}: the ten-year record is ${decade.ready?.decadeState}`);
    check(decade.bands > 0 && decade.bands <= 5 && decade.now === 1,
      `${label}: the ten-year chart drew ${decade.bands} class bands and ${decade.now} week marks`);
    check(Math.abs(decade.svgWidth - decade.hostWidth) <= 1,
      `${label}: the ten-year chart is ${decade.svgWidth}px in a ${decade.hostWidth}px host`);
    check(decade.busy.every((value) => value === "false"),
      `${label}: a ten-year card is still busy (${decade.busy.join(", ")})`);
    check(decade.calendarNames === decade.ready?.units
      && decade.ready?.calendarRows === decade.ready?.units
      && decade.calendarStrips === decade.calendarNames
      && decade.tableRows === decade.calendarNames,
    `${label}: the calendar drew ${decade.calendarNames} rows, ${decade.calendarStrips} ` +
      `described strips and ${decade.tableRows} table rows for ${decade.ready?.units} areas`);
    check(decade.pressed.length === 1 && decade.pressed[0] === decade.ready?.decadeArea,
      `${label}: the calendar marks ${JSON.stringify(decade.pressed)} as shown, ` +
      `the chart draws ${decade.ready?.decadeArea}`);
    check(decade.yearRows > 0 && decade.keyItems === 7,
      `${label}: ${decade.yearRows} year rows and ${decade.keyItems} key entries`);
    check(decade.scroll <= decade.viewport + 1,
      `${label}: the ten-year cards overflow the page (${decade.scroll}px)`);
    /* Logic: a calendar name redraws the chart and moves focus. */
    if (viewport.logic) {
      /* A calendar name is a control: choosing one redraws the chart above. */
      const other = await tab.evaluate((shown) => [...document.querySelectorAll(
        ".drought-calendar-name")].map((button) => button.dataset.code)
        .find((code) => code !== shown), decade.ready?.decadeArea);
      if (other) {
        await tab.locator("#drought-calendar-card > summary").click();
        await tab.locator(`.drought-calendar-name[data-code="${other}"]`).click();
        await tab.waitForFunction((code) => window.__droughtReady?.decadeArea === code,
          other, { timeout: 5000 });
        const after = await tab.evaluate(() => ({
          focused: document.activeElement?.id,
          readout: document.getElementById("drought-decade-readout")?.textContent ?? ""
        }));
        check(after.focused === "drought-decade-host" && after.readout.startsWith("Week of"),
          `${label}: choosing a calendar row left focus on ${after.focused} ` +
          `and the readout as "${after.readout}"`);
        await tab.keyboard.press("ArrowLeft");
        const stepped = await tab.evaluate(() =>
          document.getElementById("drought-decade-readout")?.textContent ?? "");
        check(stepped.startsWith("Week of") && stepped !== after.readout,
          `${label}: the arrow key did not move the ten-year readout ("${stepped}")`);
      }
    }

    /* Last, on a settled page: every control is wired, every table is
     * filled, and the shadow roots have rendered their real controls. */
    checkLabelFonts(check, label, labelFonts);
    await checkAccessibility(tab, check, label);
    await tab.screenshot({ path: `screenshots/drought-${viewport.name}.png`, fullPage: false });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  reportHostedOutage(label, hostedOutage);
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* Snowpack's five-card strip changes row count at medium widths. Keep the
 * cards in each row equal and every card contained there, between the
 * standard desktop and phone widths. */
{
  const viewport = { name: "medium", width: 860, height: 900 };
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const label = "Snowpack summary (medium 860px)";
  try {
    await tab.goto(`${URL}snow.html`, {
      waitUntil: "domcontentloaded", timeout: 60000
    });
    await tab.waitForFunction(() => window.__snowReady !== undefined,
      null, { timeout: 60000 });
    const summary = await tab.evaluate(() => {
      const cards = [...document.querySelectorAll(".snow-summary .overview-kpi")];
      return {
        cards: cards.length,
        boxes: cards.map((card) => {
          const box = card.getBoundingClientRect();
          return { top: box.top, height: box.height };
        }),
        overflows: cards.flatMap((card, cardIndex) =>
          [...card.querySelectorAll("span, strong, small")]
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => ({ cardIndex, tag: node.tagName, text: node.textContent }))),
        scroll: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth
      };
    });
    check(summary.cards === 5,
      `${label}: rendered ${summary.cards} summary cards`);
    check(summary.overflows.length === 0,
      `${label}: summary text leaves its box ${JSON.stringify(summary.overflows)}`);
    const uneven = unevenRows(summary.boxes);
    check(uneven.length === 0,
      `${label}: card heights differ within a row ${JSON.stringify(uneven)}`);
    check(summary.scroll <= summary.viewport + 1,
      `${label}: page overflows horizontally (${summary.scroll}px in ${summary.viewport}px)`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    await context.close();
  }
}

/* Medium widths are where a long drought class used to draw through the
 * next summary card. The standard matrix proves desktop and phone; this one
 * holds the exact four-card layout between them. */
{
  const viewport = { name: "medium", width: 860, height: 900 };
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const label = "Drought summary (medium 860px)";
  try {
    await tab.goto(`${URL}drought.html`, {
      waitUntil: "domcontentloaded", timeout: 60000
    });
    await tab.waitForFunction(() => window.__droughtReady !== undefined,
      null, { timeout: 60000 });
    const summary = await tab.evaluate(() => {
      const cards = [...document.querySelectorAll(".drought-summary .overview-kpi")];
      return {
        cards: cards.length,
        heights: cards.map((card) => card.getBoundingClientRect().height),
        overflows: cards.flatMap((card, cardIndex) =>
          [...card.querySelectorAll("span, strong, small")]
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => ({ cardIndex, tag: node.tagName, text: node.textContent }))),
        scroll: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth
      };
    });
    check(summary.cards === 4,
      `${label}: rendered ${summary.cards} summary cards`);
    check(summary.overflows.length === 0,
      `${label}: summary text leaves its box ${JSON.stringify(summary.overflows)}`);
    check(Math.max(...summary.heights) - Math.min(...summary.heights) <= 1,
      `${label}: card heights differ ${JSON.stringify(summary.heights)}`);
    check(summary.scroll <= summary.viewport + 1,
      `${label}: page overflows horizontally (${summary.scroll}px in ${summary.viewport}px)`);
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    await context.close();
  }
}

/* The precipitation map under the same refusal (ADR-131): its sign-in
 * policy is installed in its own lazy start, not by any other page, so a
 * 401 on the first background must fall to the next one with no prompt,
 * and the totals beside it must not notice. */
{
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  let firstItem = null;
  await tab.route(/\/sharing\/rest\/content\/items\/[0-9a-f]+/i, async (route) => {
    const id = /items\/([0-9a-f]+)/i.exec(route.request().url())?.[1];
    if (firstItem === null) firstItem = id;
    if (id !== firstItem) return route.continue();
    return route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: 401, message: "You do not have permissions to access this resource." } })
    });
  });
  const label = "Precipitation map (first basemap refused)";
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(`${URL}precipitation.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__precipReady?.precipitation?.recent === "ready", null, { timeout: 60000 });
    await tab.locator("#precip-map-host").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => ["ready", "failed"].includes(window.__precipReady?.map?.state), null, { timeout: 60000 });
    await tab.waitForTimeout(2000);
    const state = await tab.evaluate(() => ({
      map: window.__precipReady?.map,
      figures: document.querySelectorAll("#precip-card .precip-storm-kpis strong").length
    }));
    console.log("  map:", JSON.stringify(state.map));
    check(firstItem !== null, `${label}: nothing was refused, so nothing was tested`);
    check(state.map?.state === "ready" && (state.map.basemapDegraded || !state.map.basemap),
      `${label}: the map did not fall back (${JSON.stringify(state.map)})`);
    check(state.figures === 3, `${label}: ${state.figures} recent figures beside the refused map`);
    const credentialUi = await tab.evaluate(FIND_CREDENTIAL_UI);
    check(credentialUi.length === 0, `${label}: a credential prompt appeared (${credentialUi.join(", ")})`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/*
 * The basemap fallback, with the first choice answering 401.
 *
 * 401 rather than a dropped connection because 401 is the case that used to
 * open a sign-in dialog: the SDK reads it as "this resource is secured" and,
 * without the anonymous-only policy installed before any layer is built,
 * asks the reader for an ArcGIS account they do not have and cannot get.
 * The first portal item the page requests is the first basemap candidate,
 * so refusing exactly that one leaves the rest of the chain to answer.
 */
{
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  const refused = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);

  let firstItem = null;
  await tab.route(/\/sharing\/rest\/content\/items\/[0-9a-f]+/i, async (route) => {
    const id = /items\/([0-9a-f]+)/i.exec(route.request().url())?.[1];
    if (firstItem === null) firstItem = id;
    if (id !== firstItem) return route.continue();
    refused.push(route.request().url());
    return route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: 401, message: "You do not have permissions to access this resource." }
      })
    });
  });

  const label = "Primary ArcGIS application (first basemap refused)";
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const ready = await tab.evaluate(() => window.__dashboardReady);
    console.log("  ready:", JSON.stringify(ready), `\n  refused: ${refused.length} request(s)`, refused.slice(0,4));

    check(refused.length > 0, `${label}: nothing was refused, so nothing was tested`);
    // Without this the test can pass by refusing something the page never
    // needed: the fallback has to have actually engaged.
    check(ready.basemapDegraded === true,
      `${label}: the refusal did not push the page onto a later basemap`);
    check(ready.drawn === expectedReservoirs,
      `${label}: drew ${ready.drawn} reservoirs, expected ${expectedReservoirs}`);

    // Given a second or two for a prompt to mount, which it would do
    // asynchronously after the refusal.
    await tab.waitForTimeout(2000);
    const credentialUi = await tab.evaluate(FIND_CREDENTIAL_UI);
    check(credentialUi.length === 0,
      `${label}: a credential prompt appeared (${credentialUi.join(", ")})`);

    const visibleText = await tab.evaluate(COLLECT_SHADOW_TEXT);
    check(!/sign in|username|password/i.test(visibleText),
      `${label}: the page asks the reader to sign in`);

    await tab.screenshot({ path: "screenshots/modern-basemap-refused.png" });
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
    await tab.screenshot({ path: "screenshots/modern-basemap-refused-failure.png" }).catch(() => {});
  }
  for (const err of errors) {
    console.log("  ERROR", err);
    failures.push(`${label}: ${err}`);
  }
  await context.close();
}

/* A reader may block every ArcGIS background through a privacy extension,
 * network policy or temporary service outage. The reservoir and boundary
 * layers are local, so losing geographic context must not delete the map's
 * actual subject. */
{
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  const refused = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  /* This block injects its own failures, so its noise filter is the set it
   * injects rather than the shared one. */
  watchConsoleErrors(tab, errors,
    /401 \(Unauthorized\)|\[@arcgis\/core\/layers\/VectorTileLayer\]/);
  await tab.route(/\/sharing\/rest\/content\/items\/[0-9a-f]+/i, async (route) => {
    refused.push(route.request().url());
    return route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: 401, message: "This background is unavailable anonymously." }
      })
    });
  });

  const label = "Primary ArcGIS application (all basemaps refused)";
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const ready = await tab.evaluate(() => window.__dashboardReady);
    console.log("  ready:", JSON.stringify(ready), `\n  refused: ${refused.length} request(s)`);
    check(refused.length >= 3, `${label}: the complete fallback chain was not exercised`);
    check(ready.basemap === false, `${label}: a refused basemap was reported as available`);
    check(ready.drawn === expectedReservoirs,
      `${label}: drew ${ready.drawn} reservoirs, expected ${expectedReservoirs}`);
    check(await tab.locator("arcgis-map").count() === 1,
      `${label}: the local map was removed with the background`);
    check(/background is unavailable/i.test(await tab.locator("#map-host").innerText()),
      `${label}: the missing background is not explained`);
    check((await tab.evaluate(FIND_CREDENTIAL_UI)).length === 0,
      `${label}: a credential prompt appeared`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* A shared link, which is the one part of a view a reader can hand to
 * somebody else. Loaded in its own context because it is a different first
 * paint: the selection resolves before the view is ready, and the map has
 * to move anyway. Deliberately spelled the awkward way -- lower case, with
 * a "+" for the space -- because that is what a link typed by hand or
 * pasted out of a chat window looks like, and the shared parser has
 * accepted both spellings since explore.html. */
{
  /* Reduced motion, for two reasons that happen to agree. It is the branch
   * the plan asks for -- the view still moves, it just arrives -- and it is
   * the only branch this environment can observe: an eased `goTo` is driven
   * by the same render loop that leaves the ArcGIS canvas blank here, so an
   * animated move would never progress and the assertion below would be
   * measuring the headless renderer rather than the application. */
  const context = await browser.newContext({
    viewport: VIEWPORTS[0],
    reducedMotion: "reduce"
  });
  /* This block ends on the bare URL, which is a first visit in a fresh
   * profile; seeded like `newPageContext` so the map starts. */
  await context.addInitScript((key) => {
    try { localStorage.setItem(key, "1"); } catch { /* storage refused */ }
  }, SPLASH_DISMISSED_KEY);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);
  watchConsoleErrors(tab, errors);

  const wanted = payload.reservoirs.find((reservoir) =>
    reservoir.intersects_utah === true &&
    reservoir.name.trim().toLowerCase() !== "lake powell" &&
    reservoir.name.includes(" "));
  const label = `Primary ArcGIS application (shared link to ${wanted?.name})`;
  console.log(`\n=== ${label}`);
  try {
    check(Boolean(wanted), `${label}: no two-word reservoir to build a link from`);
    const link = `${URL}?reservoir=${wanted.name.toLowerCase().replace(/ /g, "+")}`;
    await tab.goto(link, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const ready = await tab.evaluate(() => window.__dashboardReady);
    console.log("  ready:", JSON.stringify(ready));

    check(ready.deepLink === wanted.name,
      `${label}: the link resolved to ${ready.deepLink}`);
    check(ready.selected === wanted.name,
      `${label}: the link did not select ${wanted.name}`);
    check(await tab.locator("#detail-panel [data-detail]").innerText()
      .then((text) => text.includes(wanted.name)),
    `${label}: the details panel does not describe the linked reservoir`);

    // The awkward spelling is rewritten to the one the overview produces,
    // so a link copied back out of the address bar is the canonical one.
    const search = await tab.evaluate(() => window.location.search);
    check(search === `?reservoir=${encodeURIComponent(wanted.name)}`,
      `${label}: the address bar reads "${search}" after restoring the link`);

    /* The map has to move, not just the panel. `goTo` is rejected outright
     * by a view that is not ready, and the selection from a link routinely
     * lands before that -- which is a link that silently opens the details
     * and leaves the map where it started. */
    await tab.waitForFunction(
      (target) => {
        const view = document.querySelector("arcgis-map")?.view;
        if (!view?.ready) return false;
        return Math.abs(view.center.longitude - target.lon) < 0.5 &&
          Math.abs(view.center.latitude - target.lat) < 0.5;
      },
      { lon: wanted.lon, lat: wanted.lat },
      { timeout: 15000 }
    ).catch(() => {});
    const moved = await tab.evaluate(() => {
      const view = document.querySelector("arcgis-map")?.view;
      return view ? { zoom: view.zoom, lon: view.center.longitude, lat: view.center.latitude } : null;
    });
    check(moved !== null && Math.abs(moved.lon - wanted.lon) < 0.5 &&
      Math.abs(moved.lat - wanted.lat) < 0.5,
    `${label}: the map stayed at ${moved?.lon}, ${moved?.lat} instead of moving to ` +
      `${wanted.lon}, ${wanted.lat}`);
    check(moved !== null && moved.zoom >= 8 - 0.01,
      `${label}: the map ended at zoom ${moved?.zoom}, closer than 8 was expected`);

    /* The rest of the view, not just the selection. A filtered link that
     * opened on an unfiltered dashboard would show numbers that disagree
     * with the words printed beside them. */
    /* The narrow answer for both lakes, which is the one a link now has to
     * spell: the page opens with them in, so `include` is what absence
     * already means and would prove nothing about restoring a link. */
    await tab.goto(`${URL}?reservoir=${wanted.name.toLowerCase().replace(/ /g, "+")}` +
      "&reporting=late&powell=exclude&mead=exclude",
    { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const restored = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      search: window.location.search,
      reporting: document.querySelector('#start-panel [data-filter="reporting"]')?.value,
      scope: document.querySelector('#start-panel [data-scope="powell"]')?.checked
        ? "include" : "exclude",
      mead: document.querySelector('#start-panel [data-scope="mead"]')?.checked
        ? "include" : "exclude",
      where: document.querySelector("arcgis-map")?.map
        ?.findLayerById("reservoirs")?.featureEffect?.filter?.where ?? null
    }));
    check(restored.ready.lakePowell === "exclude",
      `${label}: the link's scope was not restored`);
    check(restored.scope === "exclude",
      `${label}: the Lake Powell switch does not show the scope the link asked for`);
    /* Mead's own switch and its own parameter (ADR-062): two dominant
     * reservoirs, two questions, and a link may answer them differently. */
    check(restored.ready.lakeMead === "exclude",
      `${label}: the link's Lake Mead scope was not restored`);
    check(restored.mead === "exclude",
      `${label}: the Lake Mead switch does not show the scope the link asked for`);
    check(restored.reporting === "late",
      `${label}: the reporting control does not show the filter the link asked for`);
    check(restored.ready.filtered === true,
      `${label}: the link's filter was not applied`);
    check(restored.where === "late = 1",
      `${label}: the map filter is "${restored.where}" after restoring a filtered link`);
    check(/powell=exclude/.test(restored.search) && /late=true/.test(restored.search)
      && /mead=exclude/.test(restored.search),
    `${label}: the address bar dropped the view it restored ("${restored.search}")`);

    /* The control, driven rather than described: a switch that reports a
     * scope it did not change is the failure this catches. Mead is the only
     * reservoir in its drainage area, so this exercises exactly one
     * inclusion choice. */
    await tab.goto(URL,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const withMead = await tab.evaluate(() => window.__dashboardReady.reservoirs);
    await tab.evaluate(() => {
      const toggle = document.querySelector('#start-panel [data-scope="mead"]');
      toggle.checked = false;
      toggle.dispatchEvent(new CustomEvent("calciteSwitchChange", { bubbles: true }));
    });
    const afterMead = await tab.evaluate(() => ({
      reservoirs: window.__dashboardReady.reservoirs,
      scope: window.__dashboardReady.lakeMead,
      search: window.location.search
    }));
    check(afterMead.reservoirs === withMead - 1,
      `${label}: excluding Lake Mead moved the count from ${withMead} to ` +
      `${afterMead.reservoirs}, expected one fewer`);
    check(afterMead.scope === "exclude",
      `${label}: the readiness signal reports Lake Mead ${afterMead.scope} after excluding it`);
    check(/mead=exclude/.test(afterMead.search),
      `${label}: the address bar did not record the Lake Mead choice ` +
      `("${afterMead.search}")`);

    /* The drainage-area filter, which is a filter and not a scope: the map
     * keeps every reservoir and greys the ones outside the area, so the
     * count drawn must not move while the count shown does. */
    check(Boolean(sharedFilter), `${label}: no non-empty area and class combination exists`);
    const area = sharedFilter?.drainage;
    const storageClass = sharedFilter?.storageClass;
    await tab.goto(`${URL}?drainage=${area}&class=${storageClass}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const narrowed = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      control: document.querySelector('#start-panel .drainage-menu calcite-select')?.value,
      storage: document.querySelector('#start-panel [data-filter="storage"]')?.value,
      summary: document.querySelector('#start-panel [data-filter="summary"]')?.textContent ?? "",
      listShown: document.querySelectorAll(
        '#start-panel .list-btn:not(.list-btn-excluded)').length,
      where: document.querySelector("arcgis-map")?.map
        ?.findLayerById("reservoirs")?.featureEffect?.filter?.where ?? null
    }));
    check(narrowed.ready.areaFilter === area,
      `${label}: the link's drainage area was not applied (${narrowed.ready.areaFilter})`);
    check(narrowed.control === area,
      `${label}: the drainage-area control shows "${narrowed.control}", not the link's area`);
    check(narrowed.storage === String(storageClass),
      `${label}: the storage control shows "${narrowed.storage}", not class ${storageClass}`);
    /* `LIKE 'code%'`, not equality: the clause and the predicate state one
     * rule, and the predicate compares by prefix so a four-digit subregion
     * matches the basins inside it. At full width the two forms are the same
     * comparison. */
    check(narrowed.where?.includes(`drainage_area LIKE '${area}%'`) &&
      /fill_percent/.test(narrowed.where),
    `${label}: the map filter is "${narrowed.where}" after restoring both filters`);
    check(narrowed.ready.drawn === expectedReservoirs,
      `${label}: filtering by drainage area removed reservoirs from the map`);
    check(narrowed.ready.shown === sharedFilter?.count,
      `${label}: map filter showed ${narrowed.ready.shown}, expected ${sharedFilter?.count}`);
    check(narrowed.listShown === narrowed.ready.shown,
      `${label}: list showed ${narrowed.listShown}, map reported ${narrowed.ready.shown}`);
    check(narrowed.summary.includes("grey"),
      `${label}: the summary does not say the other reservoirs stay on the map`);

    const beforeHistory = await tab.evaluate(() => history.length);
    await tab.locator('#start-panel [data-filter="reporting"]').evaluate((select) => {
      select.value = "late";
      select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
    });
    await tab.waitForFunction(() => window.location.search.includes("late=true"));
    check(await tab.evaluate(() => history.length) === beforeHistory,
      `${label}: a filter change added an entry to browser history`);

    const share = tab.locator('#start-panel [data-share="copy"]');
    check(await share.evaluate(async (button) => {
      await button.setFocus();
      return document.activeElement === button || Boolean(button.shadowRoot?.activeElement);
    }),
      `${label}: copy-link control cannot receive keyboard focus`);
    await tab.keyboard.press("Enter");
    await tab.waitForFunction(() =>
      document.querySelector('#start-panel [data-share="copy"]')?.textContent?.includes("Link copied"));
    const copied = await tab.evaluate(() => navigator.clipboard.readText());
    check(copied === tab.url(), `${label}: copied "${copied}" instead of "${tab.url()}"`);

    /* The same link one level coarser. `?area=` is the alias `?drainage=` is
     * the canonical spelling of, and it is the spelling a reader arrives with
     * from another surface, so the coarse case is exercised through it. */
    check(Boolean(sharedSubregion),
      `${label}: the scope holds no subregion spanning more than one drainage area`);
    await tab.goto(`${URL}?area=${sharedSubregion?.code}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const bySubregion = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      control: document.querySelector('#start-panel .drainage-menu calcite-select')?.value,
      /* ADR-095 offers only the exact drawn tier. A coarser saved link still
       * filters by prefix, while this control honestly shows every basin. */
      options: [...document.querySelectorAll(
        '#start-panel .drainage-menu calcite-option')]
        .map((option) => ({ value: option.getAttribute("value"), label: option.textContent })),
      summary: document.querySelector('#start-panel [data-filter="summary"]')?.textContent ?? "",
      listShown: document.querySelectorAll(
        '#start-panel .list-btn:not(.list-btn-excluded)').length,
      where: document.querySelector("arcgis-map")?.map
        ?.findLayerById("reservoirs")?.featureEffect?.filter?.where ?? null
    }));
    check(bySubregion.ready.areaFilter === sharedSubregion?.code,
      `${label}: a four-digit ?area= was not applied ` +
      `(${bySubregion.ready.areaFilter}), so the link was ignored`);
    check(bySubregion.ready.shown === sharedSubregion?.count,
      `${label}: the subregion showed ${bySubregion.ready.shown} reservoirs, ` +
      `expected ${sharedSubregion?.count} across its ${sharedSubregion?.basins} ` +
      "drainage areas");
    check(bySubregion.listShown === bySubregion.ready.shown,
      `${label}: the list showed ${bySubregion.listShown} for the subregion, ` +
      `the map reported ${bySubregion.ready.shown}`);
    // A filter, not a scope: nothing leaves the map, exactly as at six digits.
    check(bySubregion.ready.drawn === expectedReservoirs,
      `${label}: filtering by subregion removed reservoirs from the map`);
    check(bySubregion.where === `drainage_area LIKE '${sharedSubregion?.code}%'`,
      `${label}: the map filter is "${bySubregion.where}" for a subregion link`);
    check(bySubregion.control === "all",
      `${label}: a coarser saved area makes the Basin control show ` +
      `"${bySubregion.control}", expected "all"`);
    check(!bySubregion.options.some((option) =>
      option.value === sharedSubregion?.code)
      && bySubregion.options.slice(1).every((option) => /^\d{6}$/.test(option.value ?? "")),
    `${label}: the Basin control mixes tiers for a subregion link: ` +
    JSON.stringify(bySubregion.options.map((option) => option.value)));
    check(bySubregion.summary.includes(`in ${sharedSubregion?.label}`),
      `${label}: the summary reads "${bySubregion.summary}" and does not ` +
      "name the subregion the reader asked for");

    /* `?state=` on the storage map (S3a). The slice that added it committed
     * no coverage of its own, so this is where it is held: a state narrows
     * the reservoirs, leaves every drawn area alone -- decision D5, the areas
     * are context here and context is the point -- and says so in words. */
    check(Boolean(storageState),
      `${label}: no state narrows the storage map's scope without emptying it`);
    await tab.goto(`${URL}?state=${storageState?.code}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const byState = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      summary: document.querySelector('#start-panel [data-filter="summary"]')?.textContent ?? "",
      scope: document.querySelector('#start-panel [data-value="scope"]')?.textContent ?? "",
      largeReservoirGroups: [...document.querySelectorAll('[data-large-reservoirs]')]
        .map((group) => group.hidden),
      listShown: document.querySelectorAll(
        '#start-panel .list-btn:not(.list-btn-excluded)').length
    }));
    check(byState.ready.stateFilter === storageState?.code,
      `${label}: a ?state= link reported ${byState.ready.stateFilter}, ` +
      "so the link was ignored");
    check(byState.ready.shown === storageState?.count,
      `${label}: the state showed ${byState.ready.shown} reservoirs, ` +
      `expected ${storageState?.count}`);
    check(byState.listShown === byState.ready.shown,
      `${label}: the list showed ${byState.listShown}, the map reported ` +
      `${byState.ready.shown}`);
    check(byState.largeReservoirGroups.length >= 2
      && byState.largeReservoirGroups.every(Boolean),
      `${label}: a state with neither large reservoir still shows its lake controls`);
    check(!byState.scope.includes("Lake Powell") && !byState.scope.includes("Lake Mead"),
      `${label}: a state with neither lake has the scope text "${byState.scope}"`);
    /* D5: on this surface the drainage areas are context, so a state choice
     * narrows the reservoirs and draws every area regardless. The snow and
     * drought maps do the opposite, and that difference is deliberate. */
    check(byState.ready.drainageAreas === 75,
      `${label}: a state choice left ${byState.ready.drainageAreas} drawn ` +
      "areas, expected all 75 -- they are context on this map");
    /* A state is a *scope*, not a filter, and this page draws place and
     * analysis choices differently: state and the dominant-reservoir switches narrow
     * what is on the map, while the search box, the drainage-area select and
     * the reporting choice dim what is already there. State joins the first
     * group -- a reader who asks for one state is saying where they are, not
     * which of the reservoirs in front of them to highlight. That is why the
     * subregion case above asserts the opposite for `?area=`. */
    check(byState.ready.drawn === storageState?.count,
      `${label}: a state scope drew ${byState.ready.drawn} reservoirs, ` +
      `expected ${storageState?.count} -- state narrows the map, unlike the ` +
      "drainage-area filter, which dims it");
    check(byState.summary.trim().length > 0,
      `${label}: a state choice produced no summary sentence`);

    /* A link naming both a state and a reservoir outside it. The reservoir
     * wins: a reader following a link to one reservoir must not find it
     * missing, so the scope widens back and the summary says why. */
    check(Boolean(outsideStorageState),
      `${label}: every reservoir in scope is in ${storageState?.code}, ` +
      "so the widening case cannot be exercised");
    await tab.goto(
      `${URL}?state=${storageState?.code}&reservoir=${encodeURIComponent(outsideStorageState?.name ?? "")}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const widened = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      summary: document.querySelector('#start-panel [data-filter="summary"]')?.textContent ?? ""
    }));
    check(widened.ready.selected === outsideStorageState?.name,
      `${label}: the linked reservoir is "${widened.ready.selected}", ` +
      `expected "${outsideStorageState?.name}" -- a state filter dropped a deep link`);
    check(widened.ready.shown === expectedReservoirs,
      `${label}: the scope did not widen for the linked reservoir ` +
      `(${widened.ready.shown} of ${expectedReservoirs})`);
    check(widened.summary.includes(outsideStorageState?.name ?? "\u0000"),
      `${label}: the summary does not name the reservoir it widened for: ` +
      `"${widened.summary}"`);

    // Two digits is a region, and the only difference from a subregion is the
    // name: nothing publishes region names, so the code is said in words.
    check(Boolean(sharedRegion),
      `${label}: the scope holds no region narrower than the whole roster`);
    await tab.goto(`${URL}?area=${sharedRegion?.code}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const byRegion = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      control: document.querySelector('#start-panel .drainage-menu calcite-select')?.value,
      options: [...document.querySelectorAll(
        '#start-panel .drainage-menu calcite-option')]
        .map((option) => option.getAttribute("value")),
      summary: document.querySelector('#start-panel [data-filter="summary"]')?.textContent ?? ""
    }));
    check(byRegion.ready.areaFilter === sharedRegion?.code,
      `${label}: a two-digit ?area= was not applied (${byRegion.ready.areaFilter})`);
    check(byRegion.ready.shown === sharedRegion?.count,
      `${label}: the region showed ${byRegion.ready.shown} reservoirs, ` +
      `expected ${sharedRegion?.count}`);
    check(byRegion.control === "all"
      && byRegion.options.slice(1).every((value) => /^\d{6}$/.test(value ?? "")),
    `${label}: a region link made the Basin control ` +
    `${byRegion.control} with ${byRegion.options.join(", ")}`);
    check(byRegion.summary.includes(`in ${sharedRegion?.label}`),
      `${label}: the summary reads "${byRegion.summary}" and does not name ` +
      "the region the reader asked for");

    // A link that names nothing this page draws is not an error; it is no
    // selection, and the reader gets the ordinary starting view.
    await tab.goto(`${URL}?reservoir=Not+A+Reservoir`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const unknown = await tab.evaluate(() => ({
      ready: window.__dashboardReady,
      search: window.location.search
    }));
    check(unknown.ready.deepLink === null,
      `${label}: an unknown name resolved to ${unknown.ready.deepLink}`);
    check(unknown.ready.selected === null,
      `${label}: an unknown name selected ${unknown.ready.selected}`);
    check(unknown.ready.drawn === expectedReservoirs,
      `${label}: an unknown name cost the map its reservoirs`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

/* The data state, which nothing asserted on until now.
 *
 * "Replace loading copy with loader states *without hiding error
 * explanations*" is only meaningful if a failure actually produces an
 * explanation. Two failures are worth separating: a file that answers with
 * an error, and a file that never answers at all. The second used to be a
 * spinner forever -- there was no deadline on the data path, so the promise
 * never settled and the panel never left "Loading reservoir data". */
for (const failure of [
  { name: "data refused", fulfil: { status: 503, body: "" } },
  { name: "data never answers", hang: true }
]) {
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  let heldRoute = null;
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const labelFonts = watchLabelFonts(tab);

  await tab.route(/reservoirs\.json/i, async (route) => {
    if (failure.hang) {
      heldRoute = route;
      return; // held until the application deadline proves it can recover
    }
    return route.fulfill(failure.fulfil);
  });

  const label = `Primary ArcGIS application (${failure.name})`;
  console.log(`\n=== ${label}`);
  try {
    await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const ready = await tab.evaluate(() => window.__dashboardReady);
    console.log("  ready:", JSON.stringify(ready));

    check(ready.drawn === 0, `${label}: drew ${ready.drawn} reservoirs from a failed load`);

    const state = await tab.evaluate(() => {
      const element = document.querySelector("#start-panel .data-state");
      if (!element) return null;
      return {
        hidden: element.hidden,
        role: element.getAttribute("role"),
        text: element.textContent.trim(),
        // A spinner on an error is a promise the page cannot keep.
        spinner: element.querySelectorAll("calcite-loader").length
      };
    });
    check(state !== null, `${label}: the data state element is gone`);
    check(state?.hidden === false, `${label}: the failure is hidden from the reader`);
    check(state?.role === "alert",
      `${label}: the failure is announced as "${state?.role}", expected an alert`);
    check(Boolean(state?.text) && /unavailable/i.test(state?.text ?? ""),
      `${label}: no explanation on screen, only "${state?.text}"`);
    check(state?.spinner === 0,
      `${label}: still spinning after the load failed`);

    // The map is a separate path and must survive a data failure.
    check(await tab.locator("arcgis-map").count() === 1,
      `${label}: the map was removed along with the data`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  /* The application has already proved that it leaves its loading state.
   * Release the request the test held on purpose before closing the browser
   * context; newer Chromium builds otherwise wait forever for that route. */
  if (heldRoute) await heldRoute.abort("aborted").catch(() => {});
  await context.close();
}

/*
 * The second area size, on all three maps.
 *
 * The control changes what every figure on a page counts, so the check is
 * that each surface really is drawn over the coarser areas -- not that a
 * select exists. Every expected number is derived from the committed payloads
 * the way the client derives it: codes are fixed-width and nest, so a
 * subregion is the first four digits of a basin code (ADR-064), and the
 * morning refresh cannot turn this red on its own.
 */
{
  const coarse = JSON.parse(
    await readFile(path.join(REPO_ROOT, "data/drought/usdm-huc4.json"), "utf8"));
  const snowPayload = JSON.parse(
    await readFile(path.join(REPO_ROOT, "snowpack.json"), "utf8"));
  const coarseScope = referenceWatersheds.scopes[referenceWatersheds.drawn_scopes["4"]];
  const expectedCoarseAreas = JSON.parse(
    await readFile(path.join(REPO_ROOT, coarseScope.source_file), "utf8")).features.length;
  /* Subregions the snow page can speak for at the coarser level: the sites
   * regrouped on a four-digit prefix, then held to the same reporting floor
   * the basins are. A subregion with fewer sites than the floor publishes no
   * mean, so the map does not draw it and the picker does not offer it --
   * counting it here would expect an outline with nothing behind it
   * (ADR-050). The floor comes from the payload rather than a literal,
   * because it is the payload's to state. */
  const coarseSnowFloor = snowPayload.rollups.reduce(
    (highest, rollup) => Math.max(highest, rollup.minimum_reporting_sites), 2);
  const coarseSnowSites = new Map();
  for (const site of snowPayload.sites) {
    const code = site.huc6.slice(0, 4);
    coarseSnowSites.set(code, (coarseSnowSites.get(code) ?? 0) + 1);
  }
  const coarseSnowBasins = [...coarseSnowSites.values()]
    .filter((count) => count >= coarseSnowFloor).length;
  const coarseDroughtAreas = new Set(coarse.units.map((unit) => unit.huc4));
  const coarseStorageJoined = new Set(payload.reservoirs
    .map((reservoir) => reservoir.huc6?.slice(0, 4))
    .filter((code) => typeof code === "string" && coarseDroughtAreas.has(code))).size;

  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  watchConsoleErrors(tab, errors);

  const cases = [
    {
      label: "Storage map at subregions",
      url: `${URL}?level=4`,
      signal: "__dashboardReady",
      levelsOffered: 4,
      /* The storage map publishes its readiness once, with the map already
       * drawn, so the signal appearing is enough here. */
      drawn: "drainageAreas",
      check: (ready) => {
        check(ready.level === 4,
          `the storage map reports level ${ready.level}, expected 4`);
        check(ready.drainageAreas === expectedCoarseAreas,
          `the storage map drew ${ready.drainageAreas} areas, expected ${expectedCoarseAreas}`);
        check(ready.drainageLevel === 4,
          `the storage map drew level ${ready.drainageLevel}, expected 4`);
        /* The rollup the hover card reads has to be keyed at the level the
         * areas were drawn at. These came apart once: the areas drew at four,
         * the rollup stayed at six, and every hovered subregion answered "No
         * reservoirs in this drainage area are in view" while holding
         * nineteen of them. Nothing else the map publishes can see that. */
        check(ready.drainageStorageLevel === ready.drainageLevel,
          `the storage rollup is keyed at ${ready.drainageStorageLevel} `
          + `while the map drew level ${ready.drainageLevel}`);
        check(ready.reservoirs === expectedReservoirs,
          `the storage map lost reservoirs at the coarser level: ${ready.reservoirs}`);
      }
    },
    {
      label: "Snowpack at subregions",
      url: `${URL}snow.html?level=4`,
      signal: "__snowReady",
      levelsOffered: 4,
      /* The map starts after the figures are on screen by design, so its own
       * fields arrive on a later publish than the page's. */
      drawn: "mapBasins",
      check: (ready) => {
        check(ready.level === 4,
          `the snow page reports level ${ready.level}, expected 4`);
        check(ready.basins === coarseSnowBasins,
          `the snow page grouped ${ready.basins} areas, expected ${coarseSnowBasins}`);
        check(ready.mapBasins === coarseSnowBasins,
          `the snow map drew ${ready.mapBasins} areas, expected ${coarseSnowBasins}`);
        check(ready.sites === snowPayload.site_count,
          `the snow page lost sites at the coarser level: ${ready.sites}`);
      }
    },
    {
      label: "Drought at subregions",
      url: `${URL}drought.html?level=4`,
      signal: "__droughtReady",
      levelsOffered: 4,
      drawn: "mapOutlines",
      check: (ready) => {
        check(ready.level === 4,
          `the drought page reports level ${ready.level}, expected 4`);
        check(ready.units === coarse.unit_count && ready.rows === coarse.unit_count,
          `the drought page read ${ready.units} areas, expected ${coarse.unit_count}`);
        check(ready.storageJoined === coarseStorageJoined,
          `storage joined ${ready.storageJoined} subregions, expected ${coarseStorageJoined}`);
        check(ready.mapOutlines === coarse.unit_count,
          `the drought map drew ${ready.mapOutlines} outlines, expected ${coarse.unit_count}`);
      }
    }
  ];

  for (const scenario of cases) {
    console.log(`
=== ${scenario.label}`);
    await tab.goto(scenario.url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(
      (key) => window[key] !== undefined, scenario.signal, { timeout: 90000 });
    /* Two later publishes to wait for, both of which arrive after the figures
     * are on screen by design: the control, which needs the reference export,
     * and the map's own count of what it drew. */
    await tab.waitForFunction(
      ([key, field]) => window[key]?.levelsOffered !== undefined
        && window[key]?.[field] !== undefined,
      [scenario.signal, scenario.drawn], { timeout: 90000 });
    const state = await tab.evaluate((key) => ({
      ready: window[key],
      control: document.querySelectorAll(".level-control calcite-select").length,
      chosen: document.querySelector(".level-control calcite-select")?.value ?? null,
      storageAreaLabel: [...(document.querySelector(
        ".storage-drainage-menu calcite-label")?.childNodes ?? [])]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent.trim()).join(" "),
      storageAreaValues: [...document.querySelectorAll(
        ".storage-drainage-menu calcite-option")]
        .map((option) => option.getAttribute("value")),
      snowAreaLabel: [...(document.querySelector(
        ".snow-drainage-menu calcite-label")?.childNodes ?? [])]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent.trim()).join(" "),
      snowAreaValues: [...document.querySelectorAll(
        ".snow-drainage-menu calcite-option")]
        .map((option) => option.getAttribute("value")),
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      /* Both renderings of the bar. They are generated from one table so
       * they cannot offer different sets, and the hrefs are built now
       * rather than written down, so both are read. */
      navHrefs: [...document.querySelectorAll("#page-menu calcite-dropdown-item[href], .page-link")]
        .map((link) => link.getAttribute("href"))
    }), scenario.signal);
    console.log("  ready:", JSON.stringify({
      level: state.ready?.level, levelsOffered: state.ready?.levelsOffered,
      control: state.control, chosen: state.chosen
    }));
    scenario.check(state.ready ?? {});
    check(state.ready?.levelsOffered === scenario.levelsOffered,
      `${scenario.label}: reported ${state.ready?.levelsOffered} area sizes on offer, `
      + `expected ${scenario.levelsOffered}`);
    check(state.control >= 1,
      `${scenario.label}: no area-size control was built`);
    check(state.chosen === "4",
      `${scenario.label}: the control shows ${state.chosen}, not the level in the address`);
    if (scenario.label === "Storage map at subregions") {
      check(state.storageAreaLabel === "Subregion",
        `${scenario.label}: the area control is labelled ${state.storageAreaLabel}`);
      check(state.storageAreaValues.length > 1
          && state.storageAreaValues.filter((value) => value !== "all")
            .every((value) => value?.length === 4),
        `${scenario.label}: the area control mixes tiers ${state.storageAreaValues.join(", ")}`);
    }
    if (scenario.label === "Snowpack at subregions") {
      check(state.snowAreaLabel === "Subregion",
        `${scenario.label}: the area control is labelled ${state.snowAreaLabel}`);
      check(state.snowAreaValues.length > 1
          && state.snowAreaValues.slice(1).every((value) => value?.length === 4),
        `${scenario.label}: the area control mixes tiers ${state.snowAreaValues.join(", ")}`);
    }
    check(state.scroll <= state.viewport + 1,
      `${scenario.label}: the page scrolls sideways at the coarser level`);
    /* The level is one parameter across all three maps, and the bar is where
     * that promise was being broken: these hrefs were written down as
     * constants, so every click dropped the reader's choice and landed them
     * on a map drawn in basins. */
    check(state.navHrefs.length > 0,
      `${scenario.label}: the bar offers no page links to check`);
    check(state.navHrefs.every((href) => /[?&]level=4(?:&|$)/.test(href ?? "")),
      `${scenario.label}: the bar drops the level: ${state.navHrefs.join(", ")}`);
  }

  /* ADR-088 offered the fourth tier on drought and ADR-103 offered it
   * everywhere. The figures, outlines, level control and Drainage menu all
   * have to agree on it, and an eight-digit place now travels whole to
   * every page rather than being coarsened on the way. */
  const fine = JSON.parse(
    await readFile(path.join(REPO_ROOT, "data/drought/usdm-huc8.json"), "utf8"));
  await tab.goto(`${URL}drought.html?level=8`,
    { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForFunction(() =>
    window.__droughtReady?.levelsOffered === 4
      && window.__droughtReady?.mapOutlines !== undefined,
  null, { timeout: 60000 });
  const fineState = await tab.evaluate(() => ({
    ready: window.__droughtReady,
    chosen: document.querySelector(".level-control calcite-select")?.value ?? null,
    subbasinRows: [...document.querySelectorAll(".drainage-menu calcite-option")]
      .filter((option) => /^\d{8}$/.test(option.getAttribute("value") ?? "")).length,
    hrefs: Object.fromEntries(["map", "overview", "snow", "drought", "methods"]
      .map((id) => [id, document.querySelector(`#menu-${id}-link`)?.getAttribute("href")]))
  }));
  check(fineState.ready?.level === 8 && fineState.chosen === "8",
    `Drought at subbasins: level is ${fineState.ready?.level} and control is ${fineState.chosen}`);
  check(fineState.ready?.units === fine.unit_count
    && fineState.ready?.rows === fine.unit_count
    && fineState.ready?.mapOutlines === fine.unit_count,
  `Drought at subbasins: figures or outlines do not cover all ${fine.unit_count} areas`);
  check(fineState.ready?.mapChangeAreas === 0,
    `Drought at subbasins: ${fineState.ready?.mapChangeAreas} areas make an unarchived change claim`);
  check(fineState.subbasinRows === fine.unit_count,
    `Drought at subbasins: menu offers ${fineState.subbasinRows} of ${fine.unit_count}`);
  for (const id of ["map", "overview", "snow", "drought", "methods"]) {
    check(/[?&]level=8(?:&|$)/.test(fineState.hrefs[id] ?? ""),
      `Drought at subbasins: ${id} link drops level 8 (ADR-103)`);
  }

  /* The storage map at the same size: the level control offers it, the
   * control shows it, and the Drainage menu offers eight-digit rows. This
   * is the half ADR-103 added, and nothing else here could catch it. */
  await tab.goto(`${URL}?level=8`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForFunction(() =>
    window.__dashboardReady?.levelsOffered !== undefined
      && window.__dashboardReady?.drainageAreas !== undefined, null, { timeout: 60000 });
  const fineStorage = await tab.evaluate(() => ({
    ready: window.__dashboardReady,
    chosen: document.querySelector(".level-control calcite-select")?.value ?? null,
    areaValues: [...document.querySelectorAll(".storage-drainage-menu calcite-option")]
      .map((option) => option.getAttribute("value")).filter((value) => value !== "all")
  }));
  check(fineStorage.ready?.level === 8 && fineStorage.chosen === "8",
    `Storage map at subbasins: level is ${fineStorage.ready?.level} `
    + `and the control shows ${fineStorage.chosen}`);
  check(fineStorage.ready?.levelsOffered === 4,
    `Storage map at subbasins: ${fineStorage.ready?.levelsOffered} area sizes on offer`);
  check(fineStorage.areaValues.length > 0
      && fineStorage.areaValues.every((value) => value?.length === 8),
  `Storage map at subbasins: the area control mixes tiers`);

  /* The default is the absence of the parameter, so a page with no `?level=`
   * must be the basins page it always was. */
  await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
  const fallback = await tab.evaluate(() => ({
    level: window.__dashboardReady?.level,
    navHrefs: [...document.querySelectorAll("#page-menu calcite-dropdown-item[href], .page-link")]
      .map((link) => link.getAttribute("href"))
  }));
  check(fallback.level === 6, `the storage map opens at level ${fallback.level}, expected 6`);
  /* And absence stays absence: a default is never written into a link, so an
   * untouched dashboard still links to clean addresses. */
  check(fallback.navHrefs.every((href) => !(href ?? "").includes("?")),
    `the bar carries a query with nothing chosen: ${fallback.navHrefs.join(", ")}`);

  /* The bar keeps up with the address bar. Narrowing the map is a
   * `replaceState`, not a navigation, so nothing re-renders the links --
   * they are rewritten in place, or they carry the URL from first paint and
   * are quietly wrong by the time one is clicked. The map spells its own
   * parameter `drainage=`; the bar must carry it under the one name every
   * page reads. */
  await tab.waitForFunction(() => document.querySelector(
    '#start-panel .drainage-menu calcite-option[value]:not([value="all"])')
    !== null, null, { timeout: 60000 });
  const narrowedBar = await tab.evaluate(() => {
    const select = document.querySelector('#start-panel .drainage-menu calcite-select');
    const area = [...select.querySelectorAll("calcite-option")]
      .map((option) => option.value).find((value) => value && value !== "all");
    select.value = area;
    select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
    return {
      area,
      search: window.location.search,
      navHrefs: [...document.querySelectorAll("#page-menu calcite-dropdown-item[href], .page-link")]
        .map((link) => link.getAttribute("href"))
    };
  });
  check(narrowedBar.search.includes(`drainage=${narrowedBar.area}`),
    `narrowing the map did not reach the address bar ("${narrowedBar.search}")`);
  check(narrowedBar.navHrefs.every((href) =>
    new RegExp(`[?&]area=${narrowedBar.area}(?:&|$)`).test(href ?? "")),
    `the bar kept its first-paint links after the map was narrowed: ` +
    narrowedBar.navHrefs.join(", "));

  /* The panel renders twice -- desktop and phone sheet -- so two exact-tier
   * area controls exist, and they are two views of one filter state, not two
   * filters (ADR-095; the same invariant shell.ts states for every control
   * it keeps in step). A pick in one must appear in the other, and "Show
   * every reservoir" must leave neither naming an area the page is not
   * filtered to. Readiness carries the answer both menus have to agree
   * with. */
  await tab.waitForFunction((expected) =>
    window.__dashboardReady?.areaFilter === expected, narrowedBar.area,
    { timeout: 60000 });
  const pickedSync = await tab.evaluate(() => ({
    menus: [...document.querySelectorAll(".drainage-menu calcite-select")]
      .map((select) => select.value),
    areaFilter: window.__dashboardReady?.areaFilter ?? null
  }));
  check(pickedSync.menus.length >= 2 && new Set(pickedSync.menus).size === 1
    && pickedSync.menus[0] === pickedSync.areaFilter,
    `after picking ${narrowedBar.area}, the panels' drainage menus show ` +
    `${JSON.stringify(pickedSync.menus)} against areaFilter ` +
    `${pickedSync.areaFilter} -- two answers to one question`);
  /* Programmatic click: this context runs with the first-visit splash
   * unseeded (unlike `newPageContext`), and its modal backdrop intercepts
   * pointer events a real click would need. */
  await tab.locator('#start-panel [data-filter="reset"]')
    .evaluate((button) => button.click());
  await tab.waitForFunction(() =>
    window.__dashboardReady?.areaFilter === null, null, { timeout: 60000 });
  const resetSync = await tab.evaluate(() => ({
    menus: [...document.querySelectorAll(".drainage-menu calcite-select")]
      .map((select) => select.value),
    areaFilter: window.__dashboardReady?.areaFilter ?? null,
    search: window.location.search
  }));
  check(resetSync.menus.every((value) => value === "all"),
    `reset left the drainage menus at ${JSON.stringify(resetSync.menus)} ` +
    `while areaFilter is ${resetSync.areaFilter} -- a menu naming an area ` +
    "the page no longer filters to");

  for (const message of errors) failures.push(`Area size: ${message}`);
  await context.close();
}

/*
 * The shared State and exact-tier area contract, beside Area size in the
 * Storage panel and the Snowpack and Drought filter bars. This is its own
 * committed coverage: a slice that ships no coverage of its own is how a
 * whole feature ends up untested.
 *
 * `storageState` is the state the storage-map coverage above already proved
 * narrows the default scope without emptying it. Reused here rather than
 * re-derived, on the reasonable expectation that a drainage area holding a
 * reservoir also carries that reservoir's state in its own `states` field
 * (ADR-060's water-reaches-the-state rule) -- and if that expectation is
 * ever wrong for a real payload, this is exactly the test that should catch
 * it.
 */
{
  check(Boolean(storageState),
    "Place controls: no state narrows the default scope without emptying it");

  /*
   * All three maps use sequential State and drawn-tier area controls
   * (ADR-095, ADR-094, ADR-091). The cases use each surface's selectors while
   * holding the shared contract: a state link is shown as chosen and the
   * hydrologic area stays at all.
   */
  const cases = [
    {
      label: "Storage map", url: `${URL}?state=${storageState?.code}`,
      signal: "__dashboardReady", drawn: "drainageAreas",
      stateSelector: '.storage-state-menu calcite-select[label="Which state to show"]',
      drainageSelector: ".storage-drainage-menu calcite-select"
    },
    {
      label: "Snowpack", url: `${URL}snow.html?state=${storageState?.code}`,
      signal: "__snowReady", drawn: "mapBasins",
      stateSelector: '.snow-state-menu calcite-select[label="Which state to show"]',
      drainageSelector: ".snow-drainage-menu calcite-select"
    },
    {
      label: "Drought", url: `${URL}drought.html?state=${storageState?.code}`,
      signal: "__droughtReady", drawn: "mapOutlines",
      stateSelector: '.drought-state-menu calcite-select[label="Which state to show"]',
      drainageSelector: ".drought-drainage-menu calcite-select"
    }
  ];

  // Every width the rest of this suite tests at (CLAUDE.md: "no page may
  // scroll sideways" at 1280, 390 or 360), because the where control adds
  // three or four selects to a filter bar that already has to reflow at the
  // narrowest one, and a control that clips or widens the page there is
  // exactly the failure `.filterbar-controls`'s own `min-width: 0` rules
  // exist to catch.
  for (const viewport of VIEWPORTS) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    watchConsoleErrors(tab, errors);

    for (const scenario of cases) {
      const label = `Where control: ${scenario.label} (${viewport.name})`;
      console.log(`\n=== ${label}`);
      await tab.goto(scenario.url, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(
        (key) => window[key] !== undefined, scenario.signal, { timeout: 90000 });
      /* Settled, not merely present: the map's own readiness fields arrive
       * on a later publish than the page's (the same two-wait shape the
       * snow and drought per-page checks above use), and axe-core run
       * before then would be scoring a slider or a map host that has not
       * finished initializing -- a false positive with nothing to do with
       * this control. */
      await tab.waitForFunction(
        ([key, field]) => window[key]?.[field] !== undefined,
        [scenario.signal, scenario.drawn], { timeout: 90000 });
      await tab.waitForFunction(([stateSelector, drainageSelector]) =>
        document.querySelector(stateSelector) !== null
          && document.querySelector(drainageSelector) !== null,
      [scenario.stateSelector, scenario.drainageSelector], { timeout: 90000 });
      const state = await tab.evaluate(({ stateSelector, drainageSelector }) => ({
        stateValues: [...document.querySelectorAll(stateSelector)]
          .map((select) => select.value),
        drainageValues: [...document.querySelectorAll(drainageSelector)]
          .map((select) => select.value),
        /* Every visible control label in each group the menus join, so two
         * controls answering one question under one word fail here
         * (AGENTS.md invariant 8). Own text nodes only: a `<label>` wrapping
         * a native `<select>` has every option's text in its `textContent`,
         * and the word a reader sees is the one before the control. */
        groupLabels: [...document.querySelectorAll(
          ".where-menu, .drainage-menu, .storage-state-menu, .storage-county-menu, "
          + ".snow-state-menu, .drought-state-menu")]
          /* Past the slot, to the group the control actually joins. The
             control is placed into a `.control-slot` now, which is
             `display: contents` and so is not the row it appears in -- and
             a duplicate-label check scoped to a slot holding one control
             can never find a duplicate. */
          .map((where) => where.closest(".filterbar-controls, .filters")
            ?? where.parentElement)
          .filter((group) => group !== null)
          .map((group) => [...group.querySelectorAll("label, calcite-label")]
            .map((label) => [...label.childNodes]
              .filter((node) => node.nodeType === 3)
              .map((node) => node.textContent.trim())
              .join(" ").trim())
            .filter((text) => text !== "")),
        filterbar: (() => {
          const bar = document.querySelector(".dashboard-filterbar");
          const menu = bar?.querySelector(
            ".where-menu, .drainage-menu, .storage-state-menu, .storage-county-menu, "
            + ".snow-state-menu, .drought-state-menu");
          const grid = bar?.querySelector(".filterbar-controls");
          return bar && menu ? {
            height: Math.round(bar.getBoundingClientRect().height),
            /* The grid the place menus live in, measured apart from the
               card around it. The card also carries a title row and, on the
               pages that have one, a search row -- both legitimate height
               that has nothing to do with the failure this budget was
               written for. */
            controlsHeight: grid ? Math.round(grid.getBoundingClientRect().height) : null
          } : null;
        })(),
        viewport: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth
      }), {
        stateSelector: scenario.stateSelector,
        drainageSelector: scenario.drainageSelector
      });
      console.log("  where control:", JSON.stringify(state));
      check(state.stateValues.length >= 1, `${label}: no State control was built`);
      check(state.drainageValues.length >= 1, `${label}: no Drainage-area menu was built`);
      /* The control has to carry the reader's choice, or the state narrows
       * while the select beside it reads "All states" -- the same
       * requirement every exact-tier area control follows. */
      check(state.stateValues.every((value) => value === storageState?.code),
        `${label}: the State control shows ${state.stateValues.join(", ")}, ` +
        `not the state the link opened on (${storageState?.code})`);
      /* A link naming only a state leaves the drainage menu at "all" --
       * which is a row like any other, not an unset value. */
      check(state.drainageValues.every((value) => value === "all"),
        `${label}: the Drainage menu shows ${state.drainageValues.join(", ")}, ` +
        `expected "all" for a state-only link`);
      for (const labels of state.groupLabels) {
        const repeated = labels.filter(
          (text, index) => labels.indexOf(text) !== index);
        check(repeated.length === 0,
          `${label}: "${repeated.join('", "')}" labels more than one control ` +
          `in the group the where control joins (${JSON.stringify(labels)})`);
      }
      check(state.scroll <= state.viewport + 1,
        `${label}: the page scrolls sideways with the where control carrying a link`);
      if (viewport.name === "desktop" && scenario.label !== "Storage map") {
        /* The regression this guards is the place controls stacking into
           one grid cell, which makes the control row several selects tall
           instead of one. Measured on the control grid rather than on the
           whole card: the card grew a search row of its own, which is
           height the reader asked for and not the failure being watched
           for. */
        check((state.filterbar?.controlsHeight ?? Infinity) < 260,
          `${label}: the filter controls are ${state.filterbar?.controlsHeight}px tall, `
          + "expected under 260px -- the place menus have stacked into one cell");
      }
      await checkAccessibility(tab, check, label);
    }

    for (const message of errors) failures.push(`Where control (${viewport.name}): ${message}`);
    await context.close();
  }
}

/* A reservoir's committed upstream snow set, through the real cross-link.
 * Counts are derived from the two payloads: an indexed station can be absent
 * from today's snow file, and the page must say and count the current
 * intersection rather than treating the index as current telemetry. */
{
  const nameCounts = new Map(payload.reservoirs.map((reservoir) => [
    reservoir.name,
    payload.reservoirs.filter((candidate) => candidate.name === reservoir.name).length
  ]));
  const stationRoster = new Set(snowPayload.sites.map((site) => site.station));
  const candidate = payload.reservoirs
    .map((reservoir) => ({
      reservoir,
      station: reservoir.source_station_id,
      trace: reservoir.source_station_id
        ? upstreamIndex.traces[reservoir.source_station_id] : null
    }))
    .find(({ reservoir, trace }) => nameCounts.get(reservoir.name) === 1
      && trace && !trace.screen
      && trace.upstream_snow_sites.filter((station) => stationRoster.has(station)).length > 1);
  check(Boolean(candidate),
    "Upstream snow cross-link: no uniquely named reservoir has current upstream snow sites");
  if (candidate) {
    const expected = candidate.trace.upstream_snow_sites
      .filter((station) => stationRoster.has(station)).length;
    const outside = snowPayload.sites.find(
      (site) => !candidate.trace.upstream_snow_sites.includes(site.station));
    const context = await newPageContext(browser, VIEWPORTS[0]);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
    watchConsoleErrors(tab, errors);
    const label = "Upstream snow cross-link";
    console.log(`\n=== ${label}`);
    try {
      await tab.goto(
        `${URL}reservoir.html?name=${encodeURIComponent(candidate.reservoir.name)}`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__reservoirReady?.status === "found",
        null, { timeout: 60000 });
      const href = await tab.locator(
        'a[href*="snow.html"][href*="upstream="]').getAttribute("href");
      check(Boolean(href), `${label}: the reservoir page offers no Snowpack link`);
      const linked = new globalThis.URL(href ?? "", tab.url());
      check(linked.searchParams.get("state") === "all",
        `${label}: direct link does not protect itself from a stored place (${href})`);
      check(linked.searchParams.get("upstream") === candidate.station,
        `${label}: direct link carries ${linked.searchParams.get("upstream")}, `
        + `expected ${candidate.station}`);

      await tab.goto(linked.href, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(
        () => window.__snowReady?.upstreamStatus === "applied",
        null, { timeout: 60000 });
      const applied = await tab.evaluate(() => ({
        ready: window.__snowReady,
        summary: document.querySelector("#snow-upstream-summary")?.textContent ?? "",
        rows: document.querySelectorAll("#snow-site-rows tr").length,
        clear: Boolean(document.querySelector("#snow-upstream-summary button"))
      }));
      check(applied.ready?.upstream === candidate.station,
        `${label}: readiness reports ${applied.ready?.upstream}, expected ${candidate.station}`);
      check(applied.ready?.sites === expected && applied.ready?.upstreamSites === expected,
        `${label}: shows ${applied.ready?.sites} sites and reports `
        + `${applied.ready?.upstreamSites}, expected ${expected}`);
      check(applied.rows === expected,
        `${label}: rendered ${applied.rows} site rows, expected ${expected}`);
      check(applied.summary.includes(candidate.reservoir.name)
        && applied.summary.includes("upstream of") && applied.clear,
      `${label}: active summary does not name the reservoir, relationship and clear action`);

      check(Boolean(outside), `${label}: every current site is in the candidate set`);
      if (outside) {
        await tab.goto(
          `${linked.href}&site=${encodeURIComponent(outside.station)}`,
          { waitUntil: "domcontentloaded", timeout: 60000 });
        await tab.waitForFunction(
          () => window.__snowReady?.upstreamStatus === "linked-site-wins",
          null, { timeout: 60000 });
        const precedence = await tab.evaluate(() => ({
          ready: window.__snowReady,
          summary: document.querySelector("#snow-upstream-summary")?.textContent ?? ""
        }));
        check(precedence.ready?.site === outside.station,
          `${label}: the linked site resolved as ${precedence.ready?.site}, `
          + `expected ${outside.station}`);
        check(precedence.summary.includes("more specific"),
          `${label}: the page did not explain why the linked site won`);
      }
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    }
    for (const message of errors) failures.push(`${label}: ${message}`);
    await context.close();
  }
}

/*
 * The one-reservoir page, at every width and in every state a link can
 * produce.
 *
 * A shared link lands here directly, so each of the five outcomes is a page
 * a reader can arrive on: a published reservoir, a withdrawn one (ADR-056's
 * notice, no measurement), a held one (ADR-115's notice, a reviewer's reason
 * and no measurement), an unknown name, and a bare link. What is checked
 * is the contract rather than the numbers: the readiness signal names the
 * state, aria-busy has cleared on every exit including the unhappy ones, the
 * reservoir's name is what the page says when it says "found", and nothing
 * scrolls sideways.
 */
{
  const cases = [
    ["found", "reservoir.html?name=Flaming%20Gorge", "Flaming Gorge"],
    /* Leroy Anderson is the first reviewed hold (ADR-113); a link by its
     * station id must land on the notice, not on "no reservoir by that name". */
    ["held", "reservoir.html?name=LRA", "Leroy Anderson"],
    ["unknown", "reservoir.html?name=Not%20A%20Reservoir", null],
    ["none", "reservoir.html", null],
    /* ADR-127: Lake Powell's upstream set spans several basins in the
     * committed trace, so its page must group them, not list chips. */
    ["upstream", "reservoir.html?name=Lake%20Powell", "Lake Powell"],
    /* ADR-135: Lake Mead's level is on Reclamation's own project datum;
     * Lake Powell's (the upstream case above) is above NGVD 1929. Both draw a
     * surface level; Flaming Gorge (found) does not. */
    ["level", "reservoir.html?name=Lake%20Mead", "Lake Mead"]
  ];
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height }
    });
    const tab = await context.newPage();
    for (const [label, path] of cases) {
      const errors = [];
      tab.on("pageerror", (error) => errors.push(String(error)));
      watchConsoleErrors(tab, errors);
      await tab.goto(`${URL}${path}`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__reservoirReady !== undefined,
        null, { timeout: 90000 }).catch(() => {});
      check(await tab.evaluate(() => window.__reservoirReady !== undefined),
        `Reservoir page (${viewport.name}, ${label}): never signalled readiness`);
      const state = await tab.evaluate(() => ({
        ready: window.__reservoirReady?.status ?? null,
        busy: document.querySelector("#reservoir-main")?.getAttribute("aria-busy"),
        text: document.body.innerText,
        pathRows: document.querySelectorAll(
          "#reservoir-main .hydrologic-path li").length,
        coordinateText: document.querySelector(
          "#reservoir-main .coordinate-facts")?.textContent ?? "",
        coordinateCopy: Boolean(document.querySelector(
          "#reservoir-main .coordinate-copy")),
        scroll: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
        elevation: window.__reservoirReady?.elevation ?? null,
        levelCards: document.querySelectorAll(
          "#reservoir-main .reservoir-elevation .measurement-cards > section").length,
        levelLines: document.querySelectorAll(
          "#reservoir-elevation-chart .elevation-line").length,
        currentLines: document.querySelectorAll(
          "#reservoir-elevation-chart .elevation-line-current").length,
        referenceLines: document.querySelectorAll(
          "#reservoir-main .elevation-years .elevation-reference").length,
        chartBusy: document.querySelector("#reservoir-main .elevation-chart")
          ?.getAttribute("aria-busy") ?? null,
        levelText: document.querySelector("#reservoir-main .reservoir-elevation")
          ?.textContent ?? "",
        chartTarget: Boolean(document.querySelector("#reservoir-elevation-chart svg")),
        headlineTiles: [...document.querySelectorAll(
          "#reservoir-main .reservoir-headline-pair > .detail-headline")]
          .map((tile) => tile.textContent ?? "")
      }));
      const caseName = cases.find(([caseLabel]) => caseLabel === label)?.[2];
      const elevationExpected = Boolean(elevationRoster[payload.reservoirs.find(
        (r) => r.name === caseName)?.source_station_id]);
      if (["found", "upstream", "level"].includes(label)) {
        if (elevationExpected) {
          check(state.elevation === "drawn" && state.levelCards === 1
            && state.levelLines >= 2 && state.currentLines >= 1 && state.referenceLines >= 1
            && state.chartBusy === null,
          `Reservoir page (${viewport.name}, ${label}): the surface level did not draw `
            + JSON.stringify({ ready: state.elevation, cards: state.levelCards,
              lines: state.levelLines, references: state.referenceLines, busy: state.chartBusy }));
          check(state.text.includes("Surface level")
            && state.text.includes("National Geodetic Vertical Datum of 1929")
            && /Why (the Geological Survey|other sources) can show a different level/
              .test(state.text)
            && state.chartTarget,
          `Reservoir page (${viewport.name}, ${label}): the card or the datum note is missing`);
          check(!/\bNGVD29\b|\bNAVD88\b/.test(state.text),
            `Reservoir page (${viewport.name}, ${label}): the datum reaches a reader as its initials`);
          check(!state.levelText.includes("%"),
            `Reservoir page (${viewport.name}, ${label}): a level was given a percentage`);
          /* Ruling U7: the level and percent full side by side, each with its basis. */
          check(state.headlineTiles.length === 2
            && /^[\d,]+\.\d\d feetabove \S/.test(state.headlineTiles[0])
            && !state.headlineTiles[0].includes("%")
            && /^[\d.]+%full( \(.+\))?$/.test(state.headlineTiles[1]),
          `Reservoir page (${viewport.name}, ${label}): the headline tiles read `
            + JSON.stringify(state.headlineTiles));
        } else {
          check(state.headlineTiles.length === 0,
            `Reservoir page (${viewport.name}, ${label}): a reservoir with no reviewed level `
            + "has a level tile");
          check(state.elevation === "none" && state.levelCards === 0 && state.levelLines === 0
            && !/can show a different level/.test(state.text),
          `Reservoir page (${viewport.name}, ${label}): a reservoir with no reviewed level `
            + `shows one (${state.elevation}, ${state.levelCards} cards)`);
        }
      }
      check(state.ready !== null && state.busy === "false",
        `Reservoir page (${viewport.name}, ${label}): state "${state.ready}" `
        + `with aria-busy="${state.busy}" -- every exit clears it`);
      check(state.scroll <= state.viewport + 1,
        `Reservoir page (${viewport.name}, ${label}): scrolls sideways `
        + `(${state.scroll} > ${state.viewport})`);
      if (label === "upstream") {
        /* ADR-134: the row is there exactly when the payload has a figure. */
        const powell = payload.reservoirs.find((row) => row.name === "Lake Powell");
        const sinceLow = /Since the 4-month low\s+(Up [\d,]+ acre-feet since its low on |At its lowest in 4 months)/
          .test(state.text);
        check(sinceLow === (typeof powell?.change_since_low_af === "number"),
          `Reservoir page (${viewport.name}): Lake Powell's gain since the low is `
          + `${sinceLow ? "shown without a published figure" : "missing"}`);
        await tab.waitForSelector("#reservoir-main .upstream-group, #reservoir-main .reservoir-note",
          { timeout: 30000 }).catch(() => {});
        const upstream = await tab.evaluate(() => ({
          traced: !/could not be traced/.test(document.body.innerText),
          groups: document.querySelectorAll("#reservoir-main .upstream-group").length,
          rows: document.querySelectorAll("#reservoir-main .upstream-row").length,
          rowsWithBars: document.querySelectorAll("#reservoir-main .upstream-row .upstream-bar").length,
          chips: document.querySelectorAll("#reservoir-main .upstream-links a").length,
          total: /Together they hold [\d,]+ acre-feet/.test(document.body.innerText),
          counted: Number(/(\d+) published reservoirs? and/.exec(document.body.innerText)?.[1] ?? NaN)
        }));
        console.log(`  upstream (${viewport.name}):`, JSON.stringify(upstream));
        if (upstream.traced) {
          check(upstream.groups >= 2 && upstream.rows > 0 && upstream.rows === upstream.rowsWithBars
            && upstream.chips === 0 && upstream.total,
            `Reservoir page (${viewport.name}): Lake Powell's upstream set is not grouped `
            + `as stored water (${JSON.stringify(upstream)})`);
          /* The sentence counts what is published today, the rows below it. */
          check(upstream.counted === upstream.rows,
            `Reservoir page (${viewport.name}): Lake Powell's upstream sentence counts `
            + `${upstream.counted} published reservoirs over ${upstream.rows} rows`);
        }
      }
      if (label === "found") {
        check(state.text.includes("Flaming Gorge"),
          `Reservoir page (${viewport.name}): resolved a found state without `
          + "the reservoir's name on it");
        check(state.text.includes("acre-feet"),
          `Reservoir page (${viewport.name}): a found page with no reading on it`);
        /* Four since ADR-103: region, subregion, basin and the subbasin the
         * record carries its own code for. A reservoir the finer boundaries
         * do not hold shows the three it can prove, which is why this reads
         * the path of one that has all four. */
        check(state.pathRows === 4,
          `Reservoir page (${viewport.name}): has ${state.pathRows} hydrologic path rows`);
        check(state.coordinateText.includes("Published point")
          && state.coordinateText.includes("°") && state.coordinateCopy,
        `Reservoir page (${viewport.name}): does not show both coordinate forms `
          + "and a copy action");
      }
      if (label === "held") {
        check(state.ready === "held" && state.text.includes("Leroy Anderson")
          && state.text.includes("not in the current published data")
          && state.text.includes("Read the source for this review"),
        `Reservoir page (${viewport.name}): a held reservoir rendered as `
          + `"${state.ready}" rather than its notice`);
        check(!state.text.includes("acre-feet"),
          `Reservoir page (${viewport.name}): a held page published a measurement`);
      }
      if (label === "unknown") {
        check(state.text.includes("No reservoir by that name"),
          `Reservoir page (${viewport.name}): an unknown name rendered as `
          + "something other than the not-found state");
      }
      await checkAccessibility(tab, check,
        `Reservoir page (${viewport.name}, ${label})`);
      for (const message of errors) {
        failures.push(`Reservoir page (${viewport.name}, ${label}): ${message}`);
      }
    }
    await context.close();
  }
  console.log("\n=== Reservoir page: five link states and the surface level at "
    + `${VIEWPORTS.length} widths`);
}

/*
 * The share frame (ADR-141): `reservoir.html?name=...&view=share` is the
 * picture a shared link shows, and the deploy photographs it at 1200 by 630.
 * What only a browser can answer: it fits that window without scrolling, it
 * has no navigation, the chart drew, and it says the name, the level with
 * its datum and the date. A reservoir with no reviewed level gets the storage
 * frame (ADR-154): its stored water, percent full, comparison, monthly chart
 * and source, all inside the window. It must not signal a drawn level chart,
 * because that signal is what lets the deploy keep a capture.
 */
{
  const context = await newPageContext(browser, { width: 1200, height: 630 });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  watchConsoleErrors(tab, errors);
  for (const [name, drawn] of [["Lake Powell", true], ["Lake Mead", true],
    ["Flaming Gorge", false]]) {
    await tab.goto(`${URL}reservoir.html?name=${encodeURIComponent(name)}&view=share`,
      { waitUntil: "load", timeout: 90000 });
    await tab.waitForFunction(() => window.__reservoirReady !== undefined,
      null, { timeout: 90000 }).catch(() => {});
    const share = await tab.evaluate(() => ({
      elevation: window.__reservoirReady?.elevation ?? null,
      frame: window.__reservoirReady?.share ?? null,
      footBottom: document.querySelector(".share-foot")?.getBoundingClientRect().bottom ?? 0,
      bars: document.querySelectorAll("#reservoir-trend-chart .trend-bar").length,
      storageLines: document.querySelectorAll("#reservoir-trend-chart .elevation-line").length,
      storageHistory: window.__reservoirReady?.storageHistory,
      comparison: document.querySelector(".share-comparison")?.textContent ?? "",
      trendAxis: (() => {
        const svg = document.querySelector("#reservoir-trend-chart svg");
        const label = svg?.querySelector(".trend-axis, .elevation-axis");
        return svg && label ? Number.parseFloat(getComputedStyle(label).fontSize)
          * (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width) : 0;
      })(),
      busy: document.querySelector("#reservoir-main")?.getAttribute("aria-busy"),
      text: document.body.innerText,
      navigation: document.querySelectorAll("calcite-navigation").length,
      lines: document.querySelectorAll("#reservoir-elevation-chart .elevation-line").length,
      fitsHeight: document.documentElement.scrollHeight <= window.innerHeight,
      fitsWidth: document.documentElement.scrollWidth <= window.innerWidth,
      level: document.querySelector(".share-figure")?.textContent ?? "",
      source: document.querySelector(".share-source")?.textContent ?? "",
      keyYears: [...document.querySelectorAll(".share-key li")]
        .filter((item) => /water years?$/.test(item.textContent ?? "")).length,
      axis: (() => {
        const svg = document.querySelector("#reservoir-elevation-chart svg");
        const label = svg?.querySelector(".elevation-axis");
        return svg && label ? Number.parseFloat(getComputedStyle(label).fontSize)
          * (svg.getBoundingClientRect().width / svg.viewBox.baseVal.width) : 0;
      })()
    }));
    check(share.busy === "false" && share.navigation === 0 && share.fitsHeight && share.fitsWidth,
      `Share frame (${name}): busy ${share.busy}, ${share.navigation} navigation bars, `
      + `fits ${share.fitsWidth}x${share.fitsHeight}`);
    if (drawn) {
      check(share.elevation === "drawn" && share.frame === "level" && share.lines >= 2
        && share.text.includes(name) && /[\d,.]+ feet/.test(share.level)
        && share.text.includes("Reading date:") && share.text.includes("above the "),
      `Share frame (${name}): the name, level, datum, date and chart are not all there `
        + JSON.stringify({ elevation: share.elevation, lines: share.lines, level: share.level }));
      /* Ruling U9: the picture names its source and the year before. */
      check(share.source.startsWith("Readings: Bureau of Reclamation")
        && share.source.includes("buschbrian.github.io/western-water-dashboard")
        && share.keyYears >= 2,
      `Share frame (${name}): the source line or the key is missing `
        + JSON.stringify({ source: share.source, keyYears: share.keyYears }));
      check(share.axis >= 20,
        `Share frame (${name}): the axis type is ${share.axis}px; a link card shrinks it to a fifth`);
      check(!/\bNGVD29\b|\bNAVD88\b/.test(share.text) && !share.text.includes("%"),
        `Share frame (${name}): the datum reaches a reader as its initials, or a level has a percent`);
      const retired = RETIRED_TERMS.exec(share.text);
      check(retired === null, `Share frame (${name}): uses a retired term: "${retired?.[0]}"`);
    } else {
      check(share.elevation === "none" && share.lines === 0,
        `Share frame (${name}): a reservoir with no reviewed level signalled ${share.elevation}`);
      check(share.frame === "storage" && share.storageHistory === "drawn" && share.storageLines >= 1 && share.text.includes(name)
        && /^[\d.]+%$/.test(share.level) && share.text.includes("Reading date:")
        && /Stored now: [\d,]+ acre-feet/.test(share.text)
        && share.comparison.startsWith("Normal for this week, "),
      `Share frame (${name}): the storage frame is not all there `
        + JSON.stringify({ frame: share.frame, bars: share.bars, level: share.level,
          comparison: share.comparison }));
      check(share.source.startsWith("Readings: ")
        && share.source.includes("buschbrian.github.io/western-water-dashboard"),
      `Share frame (${name}): the source line is missing: ${share.source}`);
      /* The frame clips what does not fit, so the last line is measured. */
      check(share.footBottom > 0 && share.footBottom <= 630 && share.trendAxis >= 20,
        `Share frame (${name}): the source line ends at ${share.footBottom}px of 630, `
        + `and the axis type is ${share.trendAxis}px`);
      const retired = RETIRED_TERMS.exec(share.text);
      check(retired === null, `Share frame (${name}): uses a retired term: "${retired?.[0]}"`);
    }
  }
  for (const message of errors) failures.push(`Share frame: ${message}`);
  await context.close();
  console.log("\n=== Share frame: two reviewed levels and one storage frame");
}

/*
 * "Copy these figures": the sentences a reporter can copy, built by code from
 * what the page shows. What only a browser can answer: the block is on the
 * reservoir page with its name, its reading date as the page writes it and
 * the site's address; the copy button confirms and then returns; the picture
 * view has no block; and the storage charts, precipitation and snow pages
 * carry one. Compared with the page's own text, never with a literal number.
 */
{
  const SITE_ADDRESS = "buschbrian.github.io/western-water-dashboard";
  const context = await newPageContext(browser, VIEWPORTS[0]);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  watchConsoleErrors(tab, errors);
  const label = "Copy these figures";
  console.log(`\n=== ${label}`);
  const readBlock = (scope) => tab.evaluate((root) => {
    const block = document.querySelector(`${root} [data-copy-figures="block"]`);
    const labelledBy = block?.getAttribute("aria-labelledby") ?? "";
    return {
      present: Boolean(block),
      hidden: block?.hidden ?? null,
      heading: block?.querySelector("h2, h3")?.textContent ?? "",
      labelled: labelledBy ? (document.getElementById(labelledBy)?.textContent ?? "") : "",
      lines: [...(block?.querySelectorAll('[data-copy-figures="text"] p') ?? [])]
        .map((line) => line.textContent ?? ""),
      buttons: [...(block?.querySelectorAll("button") ?? [])].map((button) => ({
        text: button.textContent ?? "", height: button.getBoundingClientRect().height })),
      readingDate: [...document.querySelectorAll("#reservoir-main .reservoir-tiles > div")]
        .find((tile) => tile.querySelector("dt")?.textContent === "Reading date")
        ?.querySelector("dd")?.textContent ?? "",
      afterTiles: (() => {
        const tiles = document.querySelector("#reservoir-main .reservoir-tiles");
        return Boolean(block && tiles
          && (tiles.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING));
      })()
    };
  }, scope);
  try {
    for (const name of ["Lake Powell", "Flaming Gorge"]) {
      const row = payload.reservoirs.find((reservoir) => reservoir.name === name);
      const expectsLevel = Boolean(elevationRoster[row?.source_station_id]);
      await tab.goto(`${URL}reservoir.html?name=${encodeURIComponent(name)}`,
        { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__reservoirReady?.status === "found",
        null, { timeout: 90000 });
      const block = await readBlock("#reservoir-main");
      const text = block.lines.join("\n");
      check(block.present && block.hidden === false && block.heading === "Copy these figures"
        && block.labelled === "Copy these figures" && block.afterTiles,
      `${label} (${name}): the block is missing, hidden, unnamed or not after the answer tiles `
        + JSON.stringify({ present: block.present, hidden: block.hidden, heading: block.heading,
          labelled: block.labelled, afterTiles: block.afterTiles }));
      check(text.includes(name) && block.readingDate !== "" && text.includes(block.readingDate)
        && text.includes(SITE_ADDRESS),
      `${label} (${name}): the text lacks the name, the page's reading date "${block.readingDate}" `
        + `or the site address: ${JSON.stringify(block.lines)}`);
      check(block.lines[block.lines.length - 1]?.startsWith("Source: ") === true,
        `${label} (${name}): the credit line is not last`);
      check(text.includes("The surface level was") === expectsLevel,
        `${label} (${name}): a level sentence is ${expectsLevel ? "missing" : "present without a reviewed level"}`);
      check(["Copy text", "Copy link"].every((text) => block.buttons.some((b) => b.text === text))
        && block.buttons.every((b) => b.height >= 43.5),
      `${label} (${name}): the buttons are missing or under 44px ${JSON.stringify(block.buttons)}`);
      const retired = RETIRED_TERMS.exec(text);
      check(retired === null, `${label} (${name}): uses a retired term: "${retired?.[0]}"`);

      const copy = tab.locator('[data-copy-figures="copy-text"]');
      await copy.focus();
      check(await tab.evaluate(() => document.activeElement?.getAttribute("data-copy-figures")
        === "copy-text"), `${label} (${name}): "Copy text" cannot receive keyboard focus`);
      await copy.click();
      await tab.waitForFunction(() => document.querySelector(
        '[data-copy-figures="copy-text"]')?.textContent === "Text copied", null, { timeout: 5000 });
      const copied = await tab.evaluate(() => navigator.clipboard.readText());
      check(copied === text,
        `${label} (${name}): copied ${JSON.stringify(copied.slice(0, 80))}, not the text shown`);
      await tab.waitForFunction(() => document.querySelector(
        '[data-copy-figures="copy-text"]')?.textContent === "Copy text", null, { timeout: 8000 });
      await tab.locator('[data-copy-figures="copy-link"]').click();
      await tab.waitForFunction(() => document.querySelector(
        '[data-copy-figures="copy-link"]')?.textContent === "Link copied", null, { timeout: 5000 });
      const ledger = JSON.parse(await readFile(path.join(ROOT, "share/ledger.json"), "utf8"));
      const address = ledger.find((entry) => entry.source_station_id === row.source_station_id);
      check(await tab.evaluate(() => navigator.clipboard.readText()) === `${URL}share/${address.slug}.html`,
        `${label} (${name}): "Copy link" did not copy the permanent preview address`);
      await tab.waitForFunction(() => window.__reservoirReady?.sharePicture !== undefined,
        null, { timeout: 15000 });
      const picture = await tab.evaluate(() => {
        const link = document.querySelector('[data-copy-figures="picture"]');
        const box = link?.getBoundingClientRect();
        return link instanceof HTMLAnchorElement && !link.hidden
          ? { href: link.href, download: link.hasAttribute("download"), height: box?.height ?? 0 } : null;
      });
      check(picture?.href === `${URL}share/${address.slug}.png` && picture.download && picture.height >= 43.5,
        `${label} (${name}): "Download picture" is missing or wrong ${JSON.stringify(picture)}`);
      await tab.goto(`${URL}share/${address.slug}.html`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__reservoirReady?.status === "found",
        null, { timeout: 90000 });
      check((await tab.locator("h1.reservoir-name").textContent()) === name,
        `${label} (${name}): the permanent preview opened the wrong reservoir`);
    }

    /* The picture view is a picture, not a page to copy from. */
    await tab.goto(`${URL}reservoir.html?name=Lake%20Powell&view=share`,
      { waitUntil: "load", timeout: 90000 });
    await tab.waitForFunction(() => window.__reservoirReady !== undefined,
      null, { timeout: 90000 });
    check(await tab.evaluate(() =>
      document.querySelectorAll('[data-copy-figures="block"]').length) === 0,
    `${label}: the share view has a copy block`);

    /* The other states offer none. */
    for (const path of ["reservoir.html?name=LRA", "reservoir.html?name=Not%20A%20Reservoir",
      "reservoir.html"]) {
      await tab.goto(`${URL}${path}`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__reservoirReady !== undefined,
        null, { timeout: 90000 });
      check(await tab.evaluate(() =>
        document.querySelectorAll('[data-copy-figures="block"]').length) === 0,
      `${label}: ${path} has a copy block`);
    }

    /* The storage charts page: the block follows the same rows as the card. */
    for (const query of ["", "?state=UT"]) {
      await tab.goto(`${URL}overview.html${query}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__overviewReady?.weeklySections !== undefined,
        null, { timeout: 120000 });
      const week = await readBlock("#weekly-summary");
      const scope = await tab.evaluate(() =>
        document.querySelector('[data-weekly="scope"]')?.textContent ?? "");
      check(week.present && week.hidden === false && week.heading === "Copy these figures"
        && week.labelled === "Copy these figures",
      `${label} (storage charts${query}): the block is missing or hidden `
        + JSON.stringify({ present: week.present, hidden: week.hidden }));
      check(week.lines[0] === scope && scope.startsWith("Storage covers"),
        `${label} (storage charts${query}): the first sentence "${week.lines[0]}" is not the card's `
        + `scope line "${scope}"`);
      check(week.lines.join("\n").includes(SITE_ADDRESS)
        && week.lines.some((line) => /^Readings? are from |^All readings are from /.test(line)),
      `${label} (storage charts${query}): the date range or the site address is missing`);
    }

    /* The precipitation page: the card loads when it nears the screen. */
    await tab.goto(`${URL}precipitation.html?state=UT`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__precipReady !== undefined, null, { timeout: 60000 });
    await tab.locator("#precip-card").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => window.__precipReady?.precipitation
      && window.__precipReady.precipitation.state !== "loading", null, { timeout: 60000 });
    const precip = await readBlock("#precip-card");
    const drawn = await tab.evaluate(() => ({
      date: window.__precipReady?.precipitation?.date ?? null,
      kpiNote: document.querySelector("#precip-card .precip-kpis small")?.textContent ?? ""
    }));
    if (drawn.date === null) {
      /* First days of a water year: no headline, so no block. */
      check(!precip.present || precip.hidden === true,
        `${label} (precipitation): a block is shown with no headline`);
    } else {
      const pageDate = /to (.+)$/.exec(drawn.kpiNote)?.[1] ?? "";
      const precipText = precip.lines.join("\n");
      check(precip.present && precip.hidden === false && precip.heading === "Copy these figures"
        && precip.labelled === "Copy these figures",
      `${label} (precipitation): the block is missing or hidden `
        + JSON.stringify({ present: precip.present, hidden: precip.hidden }));
      check(pageDate !== "" && precipText.includes(pageDate) && precipText.includes(SITE_ADDRESS)
        && precipText.includes("Source: Natural Resources Conservation Service data")
        && /water years \d{4} to \d{4}/.test(precipText),
      `${label} (precipitation): the date "${pageDate}", period, provider or address is missing `
        + JSON.stringify(precip.lines));
    }

    /* The snow page: the block follows the map and says what the
     * first tile says. Early in a season that tile has a depth and no
     * percent, or nothing at all; the block follows it each time. */
    await tab.goto(`${URL}snow.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__snowReady?.tableRows !== undefined,
      null, { timeout: 120000 });
    const snow = await readBlock("#snow-content");
    const tiles = await tab.evaluate(() => {
      const block = document.querySelector('#snow-content [data-copy-figures="block"]');
      const mapCard = document.querySelector("#snow-map-host")?.closest(".overview-card");
      return {
        now: document.querySelector('[data-snow-kpi="now"]')?.textContent ?? "",
        note: document.querySelector('[data-snow-kpi="now-note"]')?.textContent ?? "",
        place: document.querySelector("#snow-scope-summary")?.textContent ?? "",
        afterMap: Boolean(block && mapCard?.nextElementSibling === block)
      };
    });
    if (tiles.now === "\u2014") {
      check(snow.present && snow.hidden === true,
        `${label} (snow): a block is shown with no newest value`);
    } else {
      const snowDate = /^(?:Snow water on )?(\w+ \d{1,2}, \d{4})/.exec(tiles.note)?.[1] ?? "";
      const snowText = snow.lines.join("\n");
      check(snow.present && snow.hidden === false && snow.heading === "Copy these figures"
        && snow.labelled === "Copy these figures" && tiles.afterMap,
      `${label} (snow): the block is missing, hidden or not after the map card `
        + JSON.stringify({ present: snow.present, hidden: snow.hidden, after: tiles.afterMap }));
      check(snow.lines[0] === "These figures are for Utah."
        && tiles.place === "Showing snow measurements for Utah.",
      `${label} (snow): the first sentence "${snow.lines[0]}" does not name the place in `
        + `"${tiles.place}"`);
      check(snowDate !== "" && snowText.includes(snowDate) && snowText.includes(SITE_ADDRESS)
        && snowText.includes("Source: Natural Resources Conservation Service data"),
      `${label} (snow): the date "${snowDate}", provider or address is missing `
        + JSON.stringify(snow.lines));
      check(tiles.now.endsWith("%") ? snowText.includes(`${tiles.now} of normal`)
        && /in the years \d{4} through \d{4}/.test(snowText)
        : !snowText.includes("%"),
      `${label} (snow): the text does not carry the tile's value "${tiles.now}" `
        + JSON.stringify(snow.lines));
    }
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  }
  for (const message of errors) failures.push(`${label}: ${message}`);
  await context.close();
}

/*
 * The terminal-lakes page (ADR-119), at every width.
 *
 * One page for every published lake, so the contract is the readiness
 * signal's: what the payload published is what the page drew, aria-busy has
 * cleared, the page names its lake and its two units, says no percent full
 * anywhere, and does not scroll sideways. The vocabulary check catches the
 * datum's initials or the provider's on their way to a reader. The card
 * count comes from the payload: one level card per gauge, a volume card only
 * where the gauge has a volume, and a gauge is the lake or one arm (ADR-159).
 */
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser,
    { width: viewport.width, height: viewport.height });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  watchConsoleErrors(tab, errors);
  await tab.goto(`${URL}lakes.html`, { waitUntil: "load", timeout: 90000 });
  await tab.waitForFunction(() => window.__lakesReady !== undefined,
    null, { timeout: 90000 }).catch(() => {});
  const state = await tab.evaluate(() => ({
    ready: window.__lakesReady ?? null,
    busy: document.querySelector("#lakes-main")?.getAttribute("aria-busy"),
    text: document.body.innerText,
    // `innerText` skips a closed <details>, and the monthly table is one.
    // The full-level refusal reads every text node instead, with source
    // line breaks collapsed the way `innerText` collapses them, so a
    // negation wrapped across lines still matches its allowed phrase.
    allText: (() => {
      const copy = document.body.cloneNode(true);
      copy.querySelectorAll("script, style, template, noscript")
        .forEach((node) => node.remove());
      return copy.textContent.replace(/\s+/g, " ");
    })(),
    cards: document.querySelectorAll("#lakes-main .lake-measurements > section").length,
    pathRows: document.querySelectorAll("#lakes-main .hydrologic-path li").length,
    paths: document.querySelectorAll("#lakes-main .hydrologic-path").length,
    scroll: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth
  }));
  check(state.ready !== null && state.busy === "false",
    `Lakes page (${viewport.name}): readiness ${JSON.stringify(state.ready)} `
    + `with aria-busy="${state.busy}" -- every exit clears it`);
  check(state.ready?.failed === false && state.ready?.lakes > 0
    && state.ready?.rendered === state.ready?.lakes,
  `Lakes page (${viewport.name}): published ${state.ready?.lakes} lake(s) and drew `
    + `${state.ready?.rendered}`);
  const expectedCards = await tab.evaluate(async () => {
    const published = await (await fetch(new URL("lakes.json", location.href))).json();
    return published.lakes.reduce((sum, lake) => sum
      + ((lake.arms ?? []).length > 0 ? lake.arms : [lake])
        .reduce((cards, gauge) => cards + 1 + (gauge.volume ? 1 : 0), 0), 0);
  });
  check(state.cards === expectedCards,
    `Lakes page (${viewport.name}): ${state.cards} measurement cards for `
    + `${state.ready?.rendered} lake(s); the payload has ${expectedCards}`);
  check(state.text.includes("Walker Lake") && state.text.includes("acre-feet")
    && state.text.includes("feet"),
  `Lakes page (${viewport.name}): the page does not name its lake and both units`);
  check(!/percent full|% full|full level/i.test(
    state.allText.replace(/no percent full|no full level|not as a full level|never a percent full/gi, "")),
  `Lakes page (${viewport.name}): a terminal lake was given a full level`);
  check(state.paths === state.ready?.rendered && state.pathRows === 4 * state.paths,
    `Lakes page (${viewport.name}): has ${state.paths} hydrologic paths and `
    + `${state.pathRows} rows`);
  check(state.scroll <= state.viewport + 1,
    `Lakes page (${viewport.name}): scrolls sideways (${state.scroll} > ${state.viewport})`);
  const visible = await tab.evaluate(COLLECT_SHADOW_TEXT);
  const retired = RETIRED_TERMS.exec(visible);
  check(retired === null,
    `Lakes page (${viewport.name}): visible text uses a retired term: "${retired?.[0]}"`);
  check(!/\bNGVD29\b|\bNAVD88\b/.test(state.text),
    `Lakes page (${viewport.name}): the datum reaches a reader as its initials`);
  await checkAccessibility(tab, check, `Lakes page (${viewport.name})`);
  for (const message of errors) {
    failures.push(`Lakes page (${viewport.name}): ${message}`);
  }
  await context.close();
}
console.log(`\n=== Lakes page: ${VIEWPORTS.length} widths`);

/*
 * The river-flow page (ADR-136, ADR-144, ADR-145, ADR-178): one table row per
 * published gauge, natural gauges compared with normal first, late flows in
 * their own closed table; one card for the chosen gauge; and a map that draws
 * the same gauges. A `#gauge-` link, a row and a mark all choose a gauge.
 * Nothing names a gauge as an inflow or adds gauges together; nothing scrolls
 * sideways; the provider's initials stay out of visible text. No number is
 * read: the payload's own records are the oracle.
 */
const riverRecords = JSON.parse(await readFile(path.join(REPO_ROOT, "rivers.json"), "utf8")).gauges;
for (const viewport of VIEWPORTS) {
  const context = await newPageContext(browser,
    { width: viewport.width, height: viewport.height });
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  watchConsoleErrors(tab, errors);
  await tab.goto(`${URL}rivers.html`, { waitUntil: "load", timeout: 90000 });
  await tab.waitForFunction(() => window.__riversReady !== undefined,
    null, { timeout: 90000 }).catch(() => {});
  await tab.locator(".rivers-map-host").scrollIntoViewIfNeeded().catch(() => {});
  await tab.waitForFunction(() => ["ready", "failed"].includes(window.__riversReady?.map),
    null, { timeout: 120000 }).catch(() => {});
  const state = await tab.evaluate(() => ({
    ready: window.__riversReady ?? null,
    busy: document.querySelector("#rivers-main")?.getAttribute("aria-busy"),
    mapBusy: document.querySelector(".rivers-map-host")?.getAttribute("aria-busy"),
    mapNote: document.querySelector(".rivers-map-host .chart-empty")?.textContent ?? null,
    text: document.body.innerText,
    articles: document.querySelectorAll("#rivers-main article.river[data-station]").length,
    charts: document.querySelectorAll("#rivers-main svg.flow-chart").length,
    /* Every gauge once: its table, its link, its day and its comparison. */
    rows: [...document.querySelectorAll(".rivers-table tbody tr[data-station]")].map((row) => ({
      station: row.dataset.station,
      tier: row.dataset.tier,
      late: row.dataset.late === "true",
      inLateTable: row.closest("details.rivers-late") !== null,
      target: row.querySelector("a")?.getAttribute("href") ?? "",
      day: row.querySelector(".rivers-day")?.textContent ?? "",
      comparison: row.dataset.tier === "natural" ? row.lastElementChild?.textContent ?? "" : null
    })),
    lateOpen: document.querySelector("details.rivers-late")?.open ?? null,
    scroll: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth
  }));
  check(state.ready !== null && state.busy === "false",
    `Rivers page (${viewport.name}): readiness ${JSON.stringify(state.ready)} `
    + `with aria-busy="${state.busy}" -- every exit clears it`);
  check(state.ready?.failed === false && state.ready?.gauges > 0
    && state.ready?.rendered === state.ready?.gauges && state.rows.length === state.ready?.gauges
    && new Set(state.rows.map((row) => row.station)).size === state.ready?.gauges,
  `Rivers page (${viewport.name}): published ${state.ready?.gauges} gauge(s), drew `
    + `${state.ready?.rendered}, found ${state.rows.length} rows`);
  check(state.ready?.placeMenus === 2,
    `Rivers page (${viewport.name}): ${state.ready?.placeMenus} place menus; Where and `
    + "Drainage area are both offered (ADR-168)");
  check(state.articles === 1 && state.charts === 1 && state.ready?.charts === 1,
    `Rivers page (${viewport.name}): ${state.articles} cards and ${state.charts} charts; one gauge is open at a time`);
  check(["ready", "failed"].includes(state.ready?.map) && state.mapBusy === "false"
    && (state.ready?.map === "ready" ? state.ready?.mapped === state.ready?.rendered : state.mapNote !== null),
  `Rivers page (${viewport.name}): map ${state.ready?.map}, ${state.ready?.mapped} marks, busy ${state.mapBusy}, note ${state.mapNote}`);
  check(state.rows.every((row) => row.target === `#gauge-${row.station}`)
    && /^(natural,)*(shaped,)*$/.test(state.rows.map((row) => `${row.tier},`).join("")),
  `Rivers page (${viewport.name}): a row does not link to its gauge, or natural gauges are not first`);
  const shortDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US",
    { month: "short", day: "numeric", timeZone: "UTC" });
  const recordOf = (row) => riverRecords.find((entry) => entry.source_station_id === row.station);
  /* Each row against its own published record, not against itself. */
  const wrongDay = state.rows.find((row) => {
    const gauge = recordOf(row);
    return !gauge || row.late !== gauge.is_stale || row.day.replace(/\s/g, " ")
      !== shortDay(gauge.as_of) + (gauge.is_stale ? ", late" : "");
  });
  check(!wrongDay, `Rivers page (${viewport.name}): a row does not give its reading's own day: ${JSON.stringify(wrongDay)}`);
  const naturalDays = state.rows.filter((row) => row.tier === "natural").map((row) => recordOf(row))
    .map((gauge) => `${gauge?.is_stale ? 0 : 1} ${gauge?.as_of}`);
  check(naturalDays.join() === [...naturalDays].sort().reverse().join(),
    `Rivers page (${viewport.name}): the compared gauges are not newest first: ${naturalDays}`);
  check(state.rows.every((row) => row.inLateTable === (row.late && row.tier === "shaped"))
    && state.rows.filter((row) => row.late).length === state.ready?.late
    && state.lateOpen !== true,
  `Rivers page (${viewport.name}): a late flow is not marked late in its own closed table`);
  check(state.rows.every((row) => {
    const gauge = riverRecords.find((entry) => entry.source_station_id === row.station);
    if (!gauge || row.tier !== gauge.tier) return false;
    if (gauge.tier !== "natural") return true;
    if (!gauge.compared_with_normal) return row.comparison.startsWith("Not compared");
    return / normal\b|^Normal\b/.test(row.comparison) && (!gauge.is_stale || row.comparison.replace(/\s/g, " ").includes(` on ${shortDay(gauge.as_of)}`))
      && (!gauge.short_record || /years of record\)$/.test(row.comparison));
  }), `Rivers page (${viewport.name}): a natural gauge's row does not say its class, its day or why it has none`);

  /* One gauge of each kind, opened by its link. */
  const kinds = {
    shaped: (gauge) => gauge.tier === "shaped",
    compared: (gauge) => gauge.compared_with_normal,
    short: (gauge) => gauge.compared_with_normal && gauge.short_record,
    withheld: (gauge) => gauge.tier === "natural" && !gauge.compared_with_normal,
    late: (gauge) => gauge.is_stale
  };
  for (const [kind, test] of Object.entries(kinds)) {
    const gauge = riverRecords.find(test);
    if (!gauge) continue;
    await tab.evaluate((id) => { window.location.hash = id; }, `#gauge-${gauge.source_station_id}`);
    await tab.waitForFunction((id) => window.__riversReady?.selected === id
      && document.querySelector(`article.river[data-station="${id}"]`) !== null,
    gauge.source_station_id, { timeout: 15000 }).catch(() => {});
    const card = await tab.evaluate(() => {
      const article = document.querySelector("article.river[data-station]");
      const text = (selector) => article?.querySelector(selector)?.textContent ?? null;
      return {
        id: article?.id ?? null, name: text("h3"), focused: document.activeElement === article?.querySelector("h3"),
        shaped: text(".river-shaped"), natural: text(".river-natural"), verdict: text(".river-class"),
        withheld: text(".river-withheld"), short: text(".river-short"), late: text(".detail-late"),
        source: [...(article?.querySelectorAll("a[href]") ?? [])]
          .filter((link) => link.href.startsWith("https://waterdata.usgs.gov/monitoring-location/")).length,
        moreOpen: article?.querySelector("details.river-more")?.open ?? null,
        current: document.querySelector('.rivers-table a[aria-current="true"]')?.getAttribute("href") ?? null
      };
    });
    const label = `Rivers page (${viewport.name}), a ${kind} gauge: ${JSON.stringify(card)}`;
    check(card.id === `gauge-${gauge.source_station_id}` && card.name === gauge.name && card.focused
      && card.current === `#${card.id}` && card.source === 1 && card.moreOpen === false, label);
    check(gauge.tier === "shaped"
      ? card.shaped?.includes("not compared with normal") && card.natural === null
        && card.verdict === null && card.withheld === null
      : card.shaped === null && card.natural?.includes("compared with normal")
        && (gauge.compared_with_normal
          ? /\bnormal for [A-Z][a-z]+ \d{1,2}$/i.test(card.verdict ?? "") && card.withheld === null
          : card.verdict === null && card.withheld?.includes("not compared with normal")),
    `${label} -- the comparison, or why there is none, is wrong`);
    check(gauge.short_record ? /fewer than the usual 30\.$/.test(card.short ?? "") : card.short === null,
      `${label} -- a short record does not say so beside its comparison`);
    check(gauge.is_stale ? card.late?.includes("late") : true, `${label} -- a late reading does not say so`);
  }

  /* The name filter narrows the tables and says how many it found. */
  const named = riverRecords[0];
  await tab.locator(".rivers-search input").fill(named.source_station_id);
  const found = await tab.evaluate(() => ({
    rows: [...document.querySelectorAll(".rivers-table tbody tr[data-station]")].map((row) => row.dataset.station),
    said: document.querySelector(".rivers-matches")?.textContent ?? ""
  }));
  check(found.rows.join() === named.source_station_id && /matches this search/.test(found.said),
    `Rivers page (${viewport.name}): the name filter found ${JSON.stringify(found)}`);
  await tab.locator(".rivers-search input").fill("");

  check(state.text.includes("cubic feet per second"),
    `Rivers page (${viewport.name}): the flow unit is not written out`);
  check(!/\binflow\b|\btotal flow\b|combined flow/i.test(state.text),
    `Rivers page (${viewport.name}): a gauge was named an inflow or added to another`);
  check(state.scroll <= state.viewport + 1,
    `Rivers page (${viewport.name}): scrolls sideways (${state.scroll} > ${state.viewport})`);
  const visible = await tab.evaluate(COLLECT_SHADOW_TEXT);
  const retired = RETIRED_TERMS.exec(visible);
  check(retired === null,
    `Rivers page (${viewport.name}): visible text uses a retired term: "${retired?.[0]}"`);
  /* A table scrolls in its own box, so the page's width cannot show one that
   * does not fit. */
  const tableWidths = await tab.evaluate(() => {
    const late = document.querySelector("details.rivers-late");
    if (late) late.open = true;
    const widths = [...document.querySelectorAll(".rivers-table-scroll")]
      .map((box) => [box.scrollWidth, box.clientWidth]);
    if (late) late.open = false;
    return widths;
  });
  check(tableWidths.every(([content, box]) => content <= box + 1),
    `Rivers page (${viewport.name}): a table scrolls sideways ${JSON.stringify(tableWidths)}`);
  await checkAccessibility(tab, check, `Rivers page (${viewport.name})`);
  await tab.screenshot({ path: `screenshots/rivers-${viewport.name}.png`, fullPage: true });
  /* A malformed fragment is not a gauge, and never takes the page down.
   * Last, because it loads the page again. */
  if (viewport.logic) {
    await tab.evaluate(() => { window.location.hash = "#gauge-%"; });
    await tab.reload({ waitUntil: "load" });
    await tab.waitForFunction(() => window.__riversReady !== undefined,
      null, { timeout: 90000 }).catch(() => {});
    const odd = await tab.evaluate(() => ({ failed: window.__riversReady?.failed,
      rows: document.querySelectorAll(".rivers-table tbody tr[data-station]").length }));
    check(odd.failed === false && odd.rows === state.rows.length,
      `Rivers page (${viewport.name}): a malformed gauge link left ${JSON.stringify(odd)}`);
    /* A new place reaches the tables, the address and the links to the other pages. */
    const place = await tab.evaluate((states) => {
      const select = document.querySelector(".where-menu calcite-select");
      const to = states.find((code) => code !== select.value);
      select.value = to;
      select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      return to;
    }, [...new Set(riverRecords.map((gauge) => gauge.state))]);
    const moved = await tab.evaluate(() => ({
      address: new URLSearchParams(window.location.search).get("state"),
      link: new URL(document.getElementById("menu-snow-link").getAttribute("href"),
        window.location.href).searchParams.get("state"),
      rows: document.querySelectorAll(".rivers-table tbody tr[data-station]").length
    }));
    check(moved.address === place && moved.link === place
      && moved.rows === riverRecords.filter((gauge) => gauge.state === place).length,
    `Rivers page (${viewport.name}): choosing ${place} left ${JSON.stringify(moved)}`);
    /* A subbasin is finer than the other pages' own level, so its link says so. */
    const finer = await tab.evaluate(() => {
      const select = document.querySelector(".drainage-menu calcite-select");
      const area = [...select.querySelectorAll("calcite-option")].map((option) => option.value)
        .find((value) => /^\d{8}$/.test(value));
      select.value = area;
      select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      const link = new URL(document.getElementById("menu-drought-link").getAttribute("href"),
        window.location.href).searchParams;
      return { area, linkArea: link.get("area"), level: link.get("level") };
    });
    check(finer.area && finer.linkArea === finer.area && finer.level === "8",
      `Rivers page (${viewport.name}): a subbasin's page links carry ${JSON.stringify(finer)}`);
  }
  for (const message of errors) {
    failures.push(`Rivers page (${viewport.name}): ${message}`);
  }
  await context.close();
}
console.log(`\n=== Rivers page: ${VIEWPORTS.length} widths`);

/* The embed code must work as an iframe, with the selected place intact. */
async function checkStoryEmbeds() {
  const station = payload.reservoirs.find((row) => row.source_station_id
    && upstreamIndex.traces[row.source_station_id]
    && upstreamIndex.traces[row.source_station_id].screen == null)?.source_station_id;
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const context = await newPageContext(browser, viewport);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL });
    const tab = await context.newPage();
    await tab.emulateMedia({ colorScheme: viewport.name === "small-phone" ? "dark" : "light" });
    const errors = [];
    tab.on("pageerror", (error) => errors.push(String(error)));
    for (const scenario of [
      { path: "precipitation.html?state=UT&area=1404&level=4", views: ["precip", "strip"] },
      { path: `reservoir.html?name=${encodeURIComponent(station)}`, views: ["upstream"] }
    ]) {
      const label = `Embed code (${viewport.name}, ${scenario.views[0]})`;
      try {
        await tab.goto(`${URL}${scenario.path}`, { waitUntil: "load", timeout: 90000 });
        await tab.waitForSelector(".embed-view", { timeout: 60000 });
        const disclosure = tab.locator(".embed-view > summary");
        await disclosure.focus();
        await tab.keyboard.press("Enter");
        check(await tab.locator(".embed-view").getAttribute("open") !== null,
          `${label}: cannot open the embed control with the keyboard`);
        for (const [index, view] of scenario.views.entries()) {
          if (scenario.views.length > 1) await tab.locator(".embed-view select").selectOption(String(index));
          const state = await tab.locator(".embed-code").evaluate((field) => ({
            value: field.value, readOnly: field.readOnly, labelled: Boolean(document.querySelector(`label[for="${field.id}"]`))
          }));
          check(state.readOnly && state.labelled, `${label}: the code is editable or unlabelled`);
          await tab.getByRole("button", { name: "Copy embed code", exact: true }).click();
          await tab.waitForFunction(() => document.querySelector(".embed-view [role=status]")?.textContent === "Embed code copied");
          await tab.waitForFunction(async (expected) => await navigator.clipboard.readText() === expected,
            state.value, { timeout: 5000 });
          const copied = await tab.evaluate(() => navigator.clipboard.readText());
          check(copied === state.value, `${label}: copied code differs from the shown code`);
          const attributes = await tab.evaluate((code) => {
            const frame = new DOMParser().parseFromString(code, "text/html").querySelector("iframe");
            return { src: frame?.getAttribute("src"), title: frame?.title, loading: frame?.loading, sandbox: frame?.getAttribute("sandbox") };
          }, copied);
          const query = new globalThis.URL(attributes.src).searchParams;
          check(query.get("view") === view && attributes.title && attributes.loading === "lazy",
            `${label}: iframe attributes are incomplete`);
          check(view === "upstream" ? query.get("reservoir") === station
            : query.get("state") === "UT" && query.get("area") === "1404" && query.get("level") === "4",
          `${label}: the embed lost its place or reservoir`);
          const host = await context.newPage();
          const localCode = copied.replace(/src="[^"]+"/, `src="${URL}story.html?${query.toString().replaceAll("&", "&amp;")}"`);
          await host.setContent(`<main>${localCode}</main>`);
          const iframe = await host.waitForSelector("iframe");
          const frame = await iframe.contentFrame();
          await frame.waitForFunction(() => window.__storyReady?.state === "ready", null, { timeout: 60000 });
          await frame.waitForFunction(() => document.querySelectorAll('[aria-busy="true"]').length === 0,
            null, { timeout: 5000 });
          check(await frame.evaluate(() => document.querySelectorAll('[aria-busy="true"]').length) === 0,
            `${label}: the embedded view stayed busy`);
          await host.close();
        }
        const fit = await tab.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth,
          height: document.querySelector(".embed-view > summary").getBoundingClientRect().height }));
        check(fit.scroll <= fit.width + 1 && fit.height >= 43.5, `${label}: code overflows or the target is under 44px`);
        await checkAccessibility(tab, check, label);
        await tab.locator(".embed-view").screenshot({ path: `screenshots/embed-${scenario.views[0]}-${viewport.name}.png` });
      } catch (error) { failures.push(`${label}: ${error.message}`); }
    }
    for (const error of errors) failures.push(`Embed code: ${error}`);
    await context.close();
  }
  console.log("\n=== Story embed controls: copied code rendered in real iframes at two widths");
}

await checkStoryEmbeds();

/*
 * Snow water against earlier seasons (ADR-165). The history is fetched only
 * when the card nears the screen; once in, the card is held to the file's
 * own window and to the page's own site count, never to a number the
 * morning decides. A refused file must say so and clear aria-busy.
 */
async function checkSnowHistory() {
  const file = JSON.parse(await readFile(path.join(REPO_ROOT, "snow_history.json"), "utf8"));
  for (const viewport of VIEWPORTS) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    const hostedOutage = watchConsoleErrors(tab, errors);
    const asked = [];
    tab.on("request", (request) => { if (request.url().includes("snow_history.json")) asked.push(request.url()); });
    const label = `Snow history (${viewport.name} ${viewport.width}px)`;
    console.log(`\n=== ${label}`);
    try {
      await tab.goto(`${URL}snow.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__snowReady?.snowHistory !== undefined, null, { timeout: 60000 });
      const before = await tab.evaluate(() => window.__snowReady.snowHistory.state);
      check(before === "waiting" && asked.length === 0,
        `${label}: the history was ${before} with ${asked.length} request(s) before the card neared the screen`);
      await tab.locator("#snow-history-card").scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => ["ready", "failed"].includes(window.__snowReady?.snowHistory?.state), null,
        { timeout: 60000 });
      const state = await tab.evaluate(() => {
        const card = document.querySelector("#snow-history-card");
        return {
          ready: window.__snowReady,
          busy: card.querySelectorAll('[aria-busy="true"]').length,
          kpis: card.querySelectorAll(".precip-kpis .overview-kpi").length,
          regions: card.querySelectorAll("svg.precip-curve .precip-region").length,
          key: card.querySelectorAll(".precip-history-key .precip-legend-item").length,
          line: card.querySelectorAll("svg.precip-curve .precip-line").length,
          lineEnd: [...card.querySelectorAll("svg.precip-curve .precip-line")].at(-1)
            ?.getAttribute("points").split(" ").at(-1) ?? "",
          dot: ["cx", "cy"].map((name) => card.querySelector("svg.precip-curve .precip-latest")
            ?.getAttribute(name)).join(","),
          rows: card.querySelectorAll("tbody tr").length,
          sites: card.querySelector(".snow-history-sites summary")?.textContent ?? "",
          text: card.innerText,
          scroll: document.documentElement.scrollWidth,
          width: document.documentElement.clientWidth
        };
      });
      const history = state.ready.snowHistory;
      console.log("  history:", JSON.stringify({ before, asked: asked.length, ...history }));
      check(history.state === "ready" && asked.length === 1,
        `${label}: the card is ${history.state} after ${asked.length} request(s)`);
      check(state.busy === 0, `${label}: the card is still busy`);
      check(history.firstWaterYear === file.first_water_year
        && history.lastWaterYear === Math.min(file.last_water_year, state.ready.season - 1)
        && history.years === history.lastWaterYear - history.firstWaterYear + 1,
      `${label}: compares ${history.firstWaterYear}-${history.lastWaterYear} (${history.years} seasons)`);
      check(history.placeSites === state.ready.tableRows && history.stations > 0
        && history.stations <= Math.min(file.available_site_count, history.placeSites),
      `${label}: ${history.stations} sites in the set of ${history.placeSites} in the place`);
      check(state.sites.startsWith(`The ${history.stations} site`),
        `${label}: the site list names "${state.sites}" for ${history.stations} sites`);
      check(history.bandDays >= 365 && history.curveDays > 0 && history.date !== null,
        `${label}: ${history.bandDays} band days, ${history.curveDays} days of this season`);
      check(state.kpis === 4 && state.regions === 5 && state.key === 5 && state.line > 0,
        `${label}: ${state.kpis} figures, ${state.regions} regions, ${state.key} key items, ${state.line} lines`);
      /* ADR-181: a silent site is filled, so with no day left out the season is
       * one line and it ends at the newest reading's dot. */
      check(history.gapDays > 0 || (state.line === 1 && state.lineEnd === state.dot),
        `${label}: ${state.line} lines end at ${state.lineEnd}, the newest reading is at ${state.dot}`);
      check(state.rows === history.tableRows && state.rows === 13,
        `${label}: the month table has ${state.rows} rows`);
      check(/not snowfall/.test(state.text) && /snow water equivalent/i.test(state.text),
        `${label}: the card does not say what it measures`);
      /* The page-wide sentence check reads the page before this card loads,
       * so the card's own sentences answer to the same 25-word limit here. */
      const long = state.text.split("\n").flatMap((line) => line.trim()
        .split(/(?<=[.!?])\s+(?=[A-Z"\u2014\d])/))
        .filter((sentence) => sentence.trim().split(/\s+/).length > 25);
      check(long.length === 0, `${label}: sentences over 25 words: ${long.join(" | ")}`);
      check(state.scroll <= state.width + 1,
        `${label}: page overflows horizontally (${state.scroll}px in ${state.width}px)`);
      await tab.getByRole("button", { name: "Whole season", exact: true }).click();
      check(await tab.evaluate(() => window.__snowReady.snowHistory.range) === "year",
        `${label}: the whole season was not shown`);
      await checkAccessibility(tab, check, label);
      await tab.locator("#snow-history-card").screenshot({ path: `screenshots/snow-history-${viewport.name}.png` });

      const finished = state.ready.season - 1;
      await tab.goto(`${URL}snow.html?state=UT&season=${finished - 1}-${String(finished % 100).padStart(2, "0")}`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__snowReady?.snowHistory !== undefined, null, { timeout: 60000 });
      await tab.locator("#snow-history-card").scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => window.__snowReady?.snowHistory?.state === "ready", null, { timeout: 60000 });
      const archived = await tab.evaluate(() => ({
        history: window.__snowReady.snowHistory,
        label: document.querySelector("#snow-history-card .overview-kpi-primary span")?.textContent ?? ""
      }));
      check(archived.history.lastWaterYear === Math.min(file.last_water_year, finished - 1)
        && archived.label.startsWith("The ") && archived.label.endsWith(" season"),
      `${label}: a finished season compares to ${archived.history.lastWaterYear} as "${archived.label}"`);
    } catch (err) {
      failures.push(`${label}: ${err.message}`);
    }
    reportHostedOutage(label, hostedOutage);
    for (const err of errors) failures.push(`${label}: ${err}`);
    await context.close();
  }

  const context = await newPageContext(browser, VIEWPORTS[2]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  watchConsoleErrors(tab, errors, /favicon|tile|sprite|font|snow water history|snow_history/i);
  const label = "Snow history, refused file (small-phone)";
  console.log(`\n=== ${label}`);
  await context.route("**/snow_history.json", (route) => route.abort());
  try {
    await tab.goto(`${URL}snow.html?state=UT`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__snowReady?.snowHistory !== undefined, null, { timeout: 60000 });
    await tab.locator("#snow-history-card").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => window.__snowReady?.snowHistory?.state === "failed", null, { timeout: 60000 });
    const failed = await tab.evaluate(() => ({
      busy: document.querySelectorAll('#snow-history-card [aria-busy="true"]').length,
      message: document.querySelector("#snow-history-card .chart-empty")?.textContent ?? "",
      kpis: document.querySelectorAll("#snow-history-card .overview-kpi").length,
      season: window.__snowReady.curvePoints
    }));
    console.log("  refused:", JSON.stringify(failed));
    check(failed.busy === 0 && /could not load/.test(failed.message) && failed.kpis === 0,
      `${label}: busy ${failed.busy}, message "${failed.message}", ${failed.kpis} figures`);
  } catch (err) {
    failures.push(`${label}: ${err.message}`);
  }
  for (const err of errors) failures.push(`${label}: ${err}`);
  await context.close();
}

await checkSnowHistory();

/*
 * The story views (ADR-128): one figure, alone, filling the frame a story
 * embeds it in.
 *
 * Each view is loaded at the two widths every page is tested at, in both
 * themes, and in the frames a story gives it: the large embed, a side panel
 * and two small ones. In every one the view must be ready, carry no site
 * header, fill the frame without scrolling either way, clear aria-busy,
 * leave nothing cut off, hold no inner scroller, take its theme from the
 * link (or the system, with none) and never from the reader's stored
 * choice, write nothing to storage and open every link in a new tab. Six
 * of them also pass axe (`AXE_FRAMES`). Nothing here reads a number: the reservoir is the published one with
 * the most published reservoirs above it.
 */
{
  const THEME_KEY = "utah-reservoir-dashboard-theme";
  const published = new Set(payload.reservoirs.map((reservoir) => reservoir.source_station_id));
  const [upstreamStation] = Object.entries(upstreamIndex.traces)
    .filter(([station, trace]) => published.has(station) && trace.screen == null)
    .map(([station, trace]) => [station,
      trace.upstream_reservoirs.filter((above) => published.has(above)).length])
    .sort((a, b) => b[1] - a[1])[0] ?? [null];
  check(upstreamStation !== null, "Story views: no published reservoir has a traced upstream set");
  const views = [
    { name: "precip", query: "view=precip&state=UT", full: "precipitation.html?state=UT" },
    { name: "strip", query: "view=strip&state=UT", full: "precipitation.html?state=UT" },
    { name: "upstream", query: `view=upstream&reservoir=${encodeURIComponent(upstreamStation)}`,
      full: "reservoir.html?name=" }
  ];
  /* `theme: null` is no parameter: the view follows the system setting. */
  const frames = [
    { name: "desktop", width: 1280, height: 900, theme: "light" },
    { name: "desktop", width: 1280, height: 900, theme: "dark" },
    { name: "mobile", width: 390, height: 844, theme: "light" },
    { name: "mobile", width: 390, height: 844, theme: "dark" },
    { name: "large embed", width: 1298, height: 730, theme: "light" },
    { name: "side panel", width: 900, height: 900, theme: null, system: "dark" },
    { name: "small embed", width: 640, height: 480, theme: "dark" },
    { name: "phone embed", width: 360, height: 640, theme: null, system: "light" },
    { name: "smallest", width: 320, height: 480, theme: "light" }
  ];
  /* axe runs on 6 of the 27 view-frame pairs (ruled 2026-10-31); the layout
   * checks in checkAccessibility still run on all 27. The six are the first
   * pair and the last, and each view at one wide and one narrow frame, in
   * both themes and through both theme sources (link and system). */
  const AXE_FRAMES = new Set([
    "precip|0", // desktop light: the first pair
    "precip|3", // mobile dark
    "strip|1", // desktop dark
    "strip|7", // phone embed, system light
    "upstream|5", // side panel, system dark
    "upstream|8" // smallest light: the last pair
  ]);
  for (const view of views) {
    for (const [frameIndex, frame] of frames.entries()) {
      const expected = frame.theme ?? frame.system;
      /* The opposite of what the view must show, in both places a page
       * could take it from: the stored choice and the system. */
      const opposite = expected === "dark" ? "light" : "dark";
      const label = `Story view ${view.name} (${frame.name} ${frame.width}x${frame.height}, `
        + `${frame.theme ?? `system ${frame.system}`})`;
      const context = await browser.newContext({
        viewport: { width: frame.width, height: frame.height },
        colorScheme: frame.theme ? opposite : frame.system
      });
      await context.addInitScript(([key, value]) => {
        try { localStorage.setItem(key, value); } catch { /* storage refused */ }
      }, [THEME_KEY, opposite]);
      const tab = await context.newPage();
      const errors = [];
      tab.on("pageerror", (error) => errors.push(String(error)));
      watchConsoleErrors(tab, errors);
      try {
        const search = frame.theme ? `${view.query}&theme=${frame.theme}` : view.query;
        await tab.goto(`${URL}story.html?${search}`, { waitUntil: "load", timeout: 90000 });
        await tab.waitForFunction(() => window.__storyReady && window.__storyReady.state !== "loading",
          null, { timeout: 90000 });
        /* The fit runs again as the charts settle; give it the charts' own
         * redraw deadline and more. */
        await tab.waitForTimeout(400);
        const state = await tab.evaluate((themeKey) => {
          const doc = document.documentElement;
          const content = document.querySelector(".story-content");
          const main = document.querySelector("#story-main");
          const scrollers = [...document.querySelectorAll("body *")].filter((node) => {
            const style = getComputedStyle(node);
            const scrolls = (value) => value === "auto" || value === "scroll";
            return (scrolls(style.overflowY) && node.scrollHeight > node.clientHeight + 1)
              || (scrolls(style.overflowX) && node.scrollWidth > node.clientWidth + 1);
          }).map((node) => node.className || node.tagName);
          const links = [...document.querySelectorAll("a[href]")]
            .filter((link) => getComputedStyle(link).visibility !== "hidden" && link.getClientRects().length);
          const full = links.find((link) => link.textContent === "Open the full page");
          return {
            ready: window.__storyReady,
            title: document.title,
            headers: document.querySelectorAll("header, calcite-navigation, nav").length,
            busy: document.querySelectorAll('[aria-busy="true"]').length,
            scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth,
            scrollHeight: doc.scrollHeight, clientHeight: doc.clientHeight,
            content: content ? content.getBoundingClientRect().height : -1,
            main: main ? main.clientHeight : -1,
            scrollers,
            theme: doc.dataset.theme,
            calcite: doc.classList.contains(`calcite-mode-${doc.dataset.theme}`)
              && !doc.classList.contains(`calcite-mode-${doc.dataset.theme === "dark" ? "light" : "dark"}`),
            stored: Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])),
            storedTheme: localStorage.getItem(themeKey),
            fullHref: full?.getAttribute("href") ?? null,
            fullTarget: full?.target ?? null,
            fullRel: full?.rel ?? null,
            sameTab: links.filter((link) => link.target !== "_blank" || !link.rel.includes("noopener")).length,
            strip: document.querySelectorAll(".precip-strip-host svg").length,
            curve: document.querySelectorAll(".precip-curve-host svg").length,
            curveTouch: [...document.querySelectorAll(".precip-curve, .precip-strip")]
              .map((svg) => getComputedStyle(svg).touchAction),
            text: document.body.innerText
          };
        }, THEME_KEY);
        console.log(`  ${label}:`, JSON.stringify({ ...state.ready, text: undefined }));
        check(state.ready?.state === "ready" && state.ready?.view === view.name,
          `${label}: readiness ${JSON.stringify(state.ready)}`);
        check(state.title.endsWith("Western Water Dashboard") && !state.title.startsWith("Story View"),
          `${label}: the tab does not name the view ("${state.title}")`);
        check(state.headers === 0, `${label}: carries ${state.headers} header or navigation element(s)`);
        check(state.busy === 0, `${label}: ${state.busy} element(s) left aria-busy`);
        check(state.scrollWidth <= state.clientWidth + 1,
          `${label}: scrolls sideways (${state.scrollWidth} > ${state.clientWidth})`);
        check(state.scrollHeight <= state.clientHeight + 1,
          `${label}: the page scrolls (${state.scrollHeight} > ${state.clientHeight})`);
        check(state.ready?.fits === true && state.content <= state.main + 1,
          `${label}: the view is cut off (${state.content} of ${state.main} px shown)`);
        check(state.scrollers.length === 0,
          `${label}: holds an inner scroller: ${state.scrollers.join(", ")}`);
        check(state.theme === expected && state.calcite,
          `${label}: shows theme ${state.theme} (Calcite agrees: ${state.calcite}), expected ${expected}`);
        check(state.storedTheme === opposite && Object.keys(state.stored).length === 1,
          `${label}: storage changed: ${JSON.stringify(state.stored)}`);
        check(state.fullHref?.startsWith(view.full) && state.fullTarget === "_blank"
          && state.fullRel?.includes("noopener"),
        `${label}: "Open the full page" is ${state.fullHref} target=${state.fullTarget} rel=${state.fullRel}`);
        check(state.sameTab === 0, `${label}: ${state.sameTab} link(s) would open inside the frame`);
        check(state.text.includes("Western Water Dashboard"), `${label}: no credit line`);
        check(state.curveTouch.every((value) => value === "pan-y"),
          `${label}: a chart takes a finger's drag (touch-action ${JSON.stringify(state.curveTouch)})`);
        if (view.name === "strip") {
          check(state.strip === 1 && state.curve === 0 && state.ready?.stripYears > 0,
            `${label}: the strip view drew ${state.strip} strip(s) and ${state.curve} chart(s)`);
        }
        if (view.name === "precip") {
          check(state.ready?.stations > 0 && state.ready?.bandDays >= 365,
            `${label}: precipitation from ${state.ready?.stations} stations, ${state.ready?.bandDays} days of history`);
        }
        if (view.name === "upstream") {
          check(state.ready?.upstreamItems > 0, `${label}: listed ${state.ready?.upstreamItems} upstream rows`);
        }
        const visible = await tab.evaluate(COLLECT_SHADOW_TEXT);
        const retired = RETIRED_TERMS.exec(visible);
        check(retired === null, `${label}: visible text uses a retired term: "${retired?.[0]}"`);
        await checkAccessibility(tab, check, label,
          { axe: AXE_FRAMES.has(`${view.name}|${frameIndex}`) });
      } catch (error) {
        failures.push(`${label}: ${error.message}`);
      } finally {
        for (const message of errors) failures.push(`${label}: ${message}`);
        await context.close();
      }
    }
  }

  /* A link the views cannot draw says so in one sentence, and is still not
   * a blank frame or a busy one. */
  for (const [query, reason] of [
    ["view=map&state=UT", "view"],
    ["view=precip", "place-missing"],
    ["view=precip&state=XX", "place"],
    ["view=strip&area=999999", "place"],
    ["view=upstream&reservoir=No+such+reservoir+anywhere", "reservoir-unknown"]
  ]) {
    const label = `Story view invalid (${query})`;
    const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(String(error)));
    watchConsoleErrors(tab, errors);
    try {
      await tab.goto(`${URL}story.html?${query}`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__storyReady && window.__storyReady.state !== "loading",
        null, { timeout: 90000 });
      const state = await tab.evaluate(() => ({
        ready: window.__storyReady,
        sentences: [...document.querySelectorAll(".story-message")].map((node) => node.textContent),
        busy: document.querySelectorAll('[aria-busy="true"]').length,
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight
      }));
      check(state.ready?.state === "invalid" && state.ready?.reason === reason,
        `${label}: readiness ${JSON.stringify(state.ready)}, expected ${reason}`);
      check(state.sentences.length === 1 && /^[A-Z].*\.$/.test(state.sentences[0] ?? ""),
        `${label}: shows ${JSON.stringify(state.sentences)} rather than one sentence`);
      check(state.busy === 0, `${label}: ${state.busy} element(s) left aria-busy`);
      check(state.scrollHeight <= state.clientHeight + 1, `${label}: the page scrolls`);
      await checkAccessibility(tab, check, label);
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    } finally {
      for (const message of errors) failures.push(`${label}: ${message}`);
      await context.close();
    }
  }
  console.log(`\n=== Story views: ${views.length} views at ${frames.length} frames, and 5 links they cannot draw`);
}

/*
 * Simplified Technical English, measured on what a reader actually sees.
 *
 * ADR-006 has always been enforced as a vocabulary -- a list of retired terms
 * that must not reappear. That is one of ASD-STE100's rules and not the only
 * one. This checks the structural rule that a reader feels first: sentence
 * length. The specification allows 20 words in a procedural sentence and 25 in
 * a descriptive one, and every page here is descriptive.
 *
 * Measured on `innerText` rather than on source, because that is the text as
 * the page renders it -- the same reason the retired-vocabulary check reads
 * rendered text (a `text-transform` makes the page say something the source
 * does not).
 */
{
  const STE_WORD_LIMIT = 25;
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const pages = [
    ["Storage map", "", "__dashboardReady"],
    ["Storage charts", "overview.html", "__overviewReady"],
    ["Precipitation", "precipitation.html", "__precipReady"],
    ["Snowpack", "snow.html", "__snowReady"],
    ["Drought", "drought.html", "__droughtReady"],
    ["Methods", "methods.html", null],
    ["Data reference", "data.html", "__dataDocsReady"],
    ["Terms", "terms.html", null],
    ["For reporters", "reporters.html", null],
    ["Drought on the ground", "landscape.html", null],
    ["Reservoir page", "reservoir.html?name=Pearl%20Lake", "__reservoirReady"],
    ["River flow", "rivers.html", "__riversReady"]
  ];
  console.log("\n=== Simplified Technical English");
  for (const [label, path, signal] of pages) {
    await tab.goto(`${URL}${path}`, { waitUntil: "load", timeout: 90000 });
    if (signal) {
      await tab.waitForFunction((key) => window[key] !== undefined, signal,
        { timeout: 90000 }).catch(() => {});
    }
    await tab.waitForFunction(() => document.body.innerText.length > 800,
      null, { timeout: 60000 }).catch(() => {});
    const long = await tab.evaluate((limit) => {
      /* Prose lines only. A table row, a legend entry and a number are not
       * sentences, and counting them would make the rule meaningless. A
       * sentence ends at a full stop followed by a capital or a digit. */
      const sentences = [];
      for (const line of document.body.innerText.split("\n")) {
        const text = line.trim();
        if (text.length < 40 || text.includes("\t")) continue;
        for (const part of text.split(/(?<=[.!?])\s+(?=[A-Z"\u2014\d])/)) {
          if (part.trim().split(/\s+/).length >= 4) sentences.push(part.trim());
        }
      }
      return sentences
        .map((sentence) => ({ words: sentence.split(/\s+/).length, sentence }))
        .filter((entry) => entry.words > limit);
    }, STE_WORD_LIMIT);
    console.log(`  ${label}: ${long.length} sentence(s) over ${STE_WORD_LIMIT} words`);
    for (const entry of long) {
      failures.push(`${label}: a ${entry.words}-word sentence, over the `
        + `${STE_WORD_LIMIT}-word limit -- "${entry.sentence.slice(0, 90)}..."`);
    }
  }
  await context.close();
}

/*
 * Stream B: the nested navigation. Counties sit under their state and
 * drainage areas under their subregion as indented option groups inside one
 * menu -- not flyout submenus, measured out at 360px, where the full county
 * list is several screens of popup scroll and hover does not exist. What
 * only the browser can see here: the groups actually render as optgroup /
 * calcite-option-group elements, choosing a state leaves that state's
 * counties and nothing else, and every choice stays reachable by keyboard.
 */
{
  console.log("\n=== Nested navigation");
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    watchConsoleErrors(tab, errors);
    const label = `Nested navigation (${viewport.name})`;
    try {
      // Storage Charts first: one Where menu holds states and, beneath
        // their state headings, counties; basins stay grouped under their
        // subregion in their own select.
      await tab.goto(`${URL}overview.html`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__overviewReady !== undefined,
        null, { timeout: 120000 });
      const readNesting = () => tab.evaluate(() => {
        const nativeGroups = (selector) => [...document.querySelectorAll(
          `${selector} optgroup`)].map((group) => ({
            label: group.label,
            options: group.querySelectorAll("option").length
          }));
        const calciteGroups = (rootSelector) => {
          const root = document.querySelector(rootSelector);
          return root ? [...root.querySelectorAll("calcite-option-group")]
            .map((group) => ({
              label: group.getAttribute("label"),
              options: group.querySelectorAll("calcite-option").length
            })) : [];
        };
        const looseCodes = (selector, test) => [...document.querySelectorAll(
          `${selector} > option`)]
          .map((option) => option.value)
          .filter((value) => value !== "all" && test(value)).length;
        const looseCalcite = (rootSelector, test) => {
          const root = document.querySelector(rootSelector);
          if (!root) return -1;
          return [...root.querySelectorAll(":scope > * > calcite-option")]
            .map((option) => option.getAttribute("value") ?? "")
            .filter((value) => value !== "all" && test(value)).length;
        };
        return {
          /* The merged Where menu is Calcite here, like on every page:
           * one implementation of one menu (ADR-084). */
          placeGroups: calciteGroups(".where-menu"),
          /* A five-digit FIPS outside any grouping would be a county the
           * hierarchy forgot to place; state rows sit at the top level on
           * purpose. */
          countyLoose: looseCalcite(".where-menu", (v) => /^\d{5}$/.test(v)),
          countyCount: (() => {
            const root = document.querySelector(".where-menu");
            if (!root) return 0;
            return [...root.querySelectorAll("calcite-option")]
              .filter((option) => /^\d{5}$/.test(option.getAttribute("value") ?? ""))
              .length;
          })(),
          drainageGroups: calciteGroups(".drainage-menu"),
          drainageRegions: (() => {
            const root = document.querySelector(".drainage-menu calcite-select");
            return root ? [...root.querySelectorAll(":scope > calcite-option")]
              .filter((option) => /^\d{2}$/.test(
                option.getAttribute("value") ?? "")).length : 0;
          })(),
          oldDrainageSelects: document.querySelectorAll(
            "#subregion-filter, #watershed-filter").length,
          viewport: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth
        };
      });
      const before = await readNesting();
      console.log(`  ${label}:`, JSON.stringify({
        placeGroups: before.placeGroups.length,
        countyCount: before.countyCount,
        drainageGroups: before.drainageGroups.length
      }));
      check(before.scroll <= before.viewport + 1,
        `${label}: the page scrolls sideways with grouped selects`);
      /* Every county under exactly one named-state heading, none loose: the
       * hierarchy is stated, not implied -- and the heading carries the same
       * name the top-level rows use, so one menu never names one state two
       * ways (AGENTS.md invariant 8). */
      check(before.placeGroups.length > 0 || before.countyCount === 0,
        `${label}: the Where menu has no state groupings`);
      check(before.countyLoose === 0,
        `${label}: ${before.countyLoose} county options sit outside any state grouping`);
      check(before.placeGroups.reduce((sum, group) => sum + group.options, 0)
        === before.countyCount,
        `${label}: county groupings do not hold every county option`);
      for (const group of before.placeGroups) {
        check(/^[A-Z]/.test(group.label) && !/^\d+$/.test(group.label),
          `${label}: a county grouping is labelled "${group.label}", `
          + "not a published state name");
      }
      check(before.oldDrainageSelects === 0,
        `${label}: ${before.oldDrainageSelects} retired drainage select(s) remain`);
      check(before.drainageRegions > 0,
        `${label}: the Drainage area menu offers no region rows`);
      for (const group of before.drainageGroups) {
        check(!/^\d+$/.test(group.label),
          `${label}: a drainage-area grouping is labelled "${group.label}", `
          + "a raw code no reader asked for");
      }

      /* A county pick leaves ?state= alone (ADR-084: "The two axes stay
       * two"). state is portable across the navigation and county is not,
       * so dropping it silently strips a reader's scope the moment they
       * click through to another page. */
      const utahCounty = payload.reservoirs.find((reservoir) =>
        reservoir.state === "UT" && typeof reservoir.county_fips === "string")
        ?.county_fips;
      const outsideCounty = payload.reservoirs.find((reservoir) =>
        typeof reservoir.county_fips === "string"
        && typeof reservoir.state === "string"
        && reservoir.state !== "UT")?.county_fips;
      if (utahCounty) {
        await tab.goto(`${URL}overview.html?state=UT`,
          { waitUntil: "domcontentloaded", timeout: 60000 });
        await tab.waitForFunction(() => window.__overviewReady !== undefined,
          null, { timeout: 120000 });
        await tab.locator("#overview-filter-toggle")
          .click({ timeout: 5000 }).catch(() => {});
        /* With a state held, only that state's counties are on the menu
         * (ADR-084's narrowing clause). Anything else is a two-click
         * emptying of the charts: ?state=UT&county=<elsewhere> holds zero
         * reservoirs and the page would say so in no words at all. */
        if (outsideCounty) {
          const offered = await tab.evaluate(() =>
            [...document.querySelectorAll(".where-menu calcite-option")]
              .map((option) => option.getAttribute("value")));
          check(!offered.includes(outsideCounty),
            `?state=UT still offers county ${outsideCounty}, whose state `
            + "Utah does not hold -- one click from an unexplained empty table");
          check(offered.includes(utahCounty),
            `?state=UT dropped its own county ${utahCounty} from the menu`);
        }
        await tab.evaluate((value) => {
          const select = document.querySelector("#place-filter")
            ?? document.querySelector(".where-menu calcite-select");
          select.value = value;
          select.dispatchEvent(select.tagName === "SELECT"
            ? new Event("change", { bubbles: true })
            : new CustomEvent("calciteSelectChange", { bubbles: true }));
        }, utahCounty);
        await tab.waitForFunction(() =>
          window.location.search.includes("county="), null, { timeout: 60000 });
        const pickedCounty = await tab.evaluate(() => window.location.search);
        check(pickedCounty.includes("state=UT") && pickedCounty.includes(`county=${utahCounty}`),
          `picking county ${utahCounty} under ?state=UT produced ` +
          `"${pickedCounty}" -- the state axis did not survive`);
        // And the combined link round-trips unchanged.
        await tab.goto(`${URL}overview.html?state=UT&county=${utahCounty}`,
          { waitUntil: "domcontentloaded", timeout: 60000 });
        await tab.waitForFunction(() => window.__overviewReady !== undefined,
          null, { timeout: 120000 });
        const roundTrip = await tab.evaluate(() => window.location.search);
        check(roundTrip.includes("state=UT") && roundTrip.includes(`county=${utahCounty}`),
          `the link ?state=UT&county=${utahCounty} came back as "${roundTrip}"`);
      }

      /* Storage's page-specific sequence (ADR-095). Its County and area
       * controls filter reservoirs in place; State remains the waterbody
       * scope, so the map draws the state roster while the matching count,
       * list and layer clause narrow together. */
      check(Boolean(storageCounty),
        `${label}: no reviewed county narrows the chosen Storage state`);
      await tab.goto(`${URL}?state=all&level=6`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__dashboardReady !== undefined,
        null, { timeout: 90000 });
      check(await tab.locator("#start-panel .storage-county-menu").count() === 0,
        `${label}: Storage County appears before a state is selected`);

      await tab.goto(`${URL}?state=${storageState?.code}&level=6`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__dashboardReady !== undefined,
        null, { timeout: 90000 });
      await tab.waitForFunction(() =>
        document.querySelector("#start-panel .storage-state-menu calcite-select") !== null
          && document.querySelector("#start-panel .storage-county-menu calcite-select") !== null
          && document.querySelector("#start-panel .level-control calcite-select") !== null
          && document.querySelector("#start-panel .storage-drainage-menu calcite-select") !== null,
      null, { timeout: 60000 });
      const storageOpening = await tab.evaluate(() => {
        const state = document.querySelector("#start-panel .storage-state-menu");
        const county = document.querySelector("#start-panel .storage-county-menu");
        const level = document.querySelector("#start-panel .level-control");
        const area = document.querySelector("#start-panel .storage-drainage-menu");
        return {
          order: state && county && level && area
            ? Boolean(state.compareDocumentPosition(county)
                & Node.DOCUMENT_POSITION_FOLLOWING)
              && Boolean(county.compareDocumentPosition(level)
                & Node.DOCUMENT_POSITION_FOLLOWING)
              && Boolean(level.compareDocumentPosition(area)
                & Node.DOCUMENT_POSITION_FOLLOWING)
            : false,
          areaLabel: [...(area?.querySelector("calcite-label")?.childNodes ?? [])]
            .filter((node) => node.nodeType === 3)
            .map((node) => node.textContent.trim()).join(" "),
          areaValues: [...(area?.querySelectorAll("calcite-option") ?? [])]
            .map((option) => option.getAttribute("value")),
          countyValues: [...(county?.querySelectorAll("calcite-option") ?? [])]
            .map((option) => option.getAttribute("value"))
        };
      });
      check(storageOpening.order,
        `${label}: Storage controls do not flow State, County, Area size, Basin`);
      check(storageOpening.areaLabel === "Basin"
        && storageOpening.areaValues.slice(1)
          .every((value) => /^\d{6}$/.test(value ?? "")),
      `${label}: Storage Basin control is "${storageOpening.areaLabel}" with `
        + storageOpening.areaValues.join(", "));
      check(storageOpening.countyValues.includes(storageCounty?.code),
        `${label}: Storage state ${storageState?.code} does not offer county `
        + `${storageCounty?.code}`);

      const expectedStorageCountyAreas = (storageCounty?.areas ?? []).filter((code) =>
        drawnScope.units.some((unit) => unit.huc6 === code
          && String(unit.states ?? "").split(",").map((state) => state.trim())
            .includes(storageState?.code)));

      await tab.evaluate((county) => {
        const select = document.querySelector(
          "#start-panel .storage-county-menu calcite-select");
        select.value = county;
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      }, storageCounty?.code);
      await tab.waitForFunction((county) =>
        window.__dashboardReady?.countyFilter === county,
      storageCounty?.code, { timeout: 60000 });
      const storageByCounty = await tab.evaluate(() => ({
        ready: window.__dashboardReady,
        listShown: document.querySelectorAll(
          "#start-panel .list-btn:not(.list-btn-excluded)").length,
        areaValues: [...document.querySelectorAll(
          "#start-panel .storage-drainage-menu calcite-option")]
          .map((option) => option.getAttribute("value")),
        summary: document.querySelector(
          '#start-panel [data-filter="summary"]')?.textContent ?? "",
        where: document.querySelector("arcgis-map")?.map
          ?.findLayerById("reservoirs")?.featureEffect?.filter?.where ?? null,
        search: window.location.search
      }));
      check(storageByCounty.ready?.drawn === storageState?.count
        && storageByCounty.ready?.shown === storageCounty?.count
        && storageByCounty.listShown === storageCounty?.count,
      `${label}: Storage County drew ${storageByCounty.ready?.drawn}, showed `
        + `${storageByCounty.ready?.shown} and listed ${storageByCounty.listShown}`);
      check(storageByCounty.where === `county_fips = '${storageCounty?.code}'`,
        `${label}: Storage County layer filter is "${storageByCounty.where}"`);
      check(storageByCounty.search.includes(`county=${storageCounty?.code}`)
        && storageByCounty.summary.includes(storageCounty?.name ?? "\u0000")
        && storageByCounty.summary.includes("grey"),
      `${label}: Storage County URL or summary lost ${storageCounty?.name}`);
      check(JSON.stringify(storageByCounty.areaValues.slice(1).sort())
        === JSON.stringify([...expectedStorageCountyAreas].sort()),
      `${label}: Storage County basins are ${storageByCounty.areaValues.join(", ")}, `
        + `expected all,${expectedStorageCountyAreas.join(",")}`);

      const storageCountyArea = expectedStorageCountyAreas[0];
      const storageCountyAreaCount = inScope.filter((reservoir) =>
        statesOf(reservoir).includes(storageState?.code)
          && reservoir.county_fips === storageCounty?.code
          && reservoir.huc6 === storageCountyArea).length;
      await tab.evaluate((area) => {
        const select = document.querySelector(
          "#start-panel .storage-drainage-menu calcite-select");
        select.value = area;
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      }, storageCountyArea);
      await tab.waitForFunction((area) =>
        window.__dashboardReady?.areaFilter === area,
      storageCountyArea, { timeout: 60000 });
      const storageByCountyArea = await tab.evaluate(() => ({
        ready: window.__dashboardReady,
        where: document.querySelector("arcgis-map")?.map
          ?.findLayerById("reservoirs")?.featureEffect?.filter?.where ?? null,
        search: window.location.search
      }));
      check(storageByCountyArea.ready?.shown === storageCountyAreaCount
        && storageByCountyArea.ready?.drawn === storageState?.count,
      `${label}: combined Storage place filter showed `
        + `${storageByCountyArea.ready?.shown} of ${storageByCountyArea.ready?.drawn}`);
      check(storageByCountyArea.where?.includes(
        `county_fips = '${storageCounty?.code}'`)
        && storageByCountyArea.where?.includes(
          `drainage_area LIKE '${storageCountyArea}%'`)
        && storageByCountyArea.search.includes(`county=${storageCounty?.code}`)
        && storageByCountyArea.search.includes(`drainage=${storageCountyArea}`),
      `${label}: combined Storage URL or layer clause is not congruent`);

      await tab.evaluate(() => {
        const select = document.querySelector(
          "#start-panel .level-control calcite-select");
        select.value = "4";
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      });
      await tab.waitForFunction((county) =>
        window.__dashboardReady?.level === 4
          && window.__dashboardReady?.countyFilter === county
          && window.__dashboardReady?.areaFilter === null,
      storageCounty?.code, { timeout: 90000 });
      const storageAtNewSize = await tab.evaluate(() => ({
        search: window.location.search,
        label: [...(document.querySelector(
          "#start-panel .storage-drainage-menu calcite-label")?.childNodes ?? [])]
          .filter((node) => node.nodeType === 3)
          .map((node) => node.textContent.trim()).join(" "),
        values: [...document.querySelectorAll(
          "#start-panel .storage-drainage-menu calcite-option")]
          .map((option) => option.getAttribute("value"))
      }));
      check(storageAtNewSize.search.includes(`county=${storageCounty?.code}`)
        && !/[?&](?:area|drainage)=/.test(storageAtNewSize.search),
      `${label}: Storage Area size did not keep County and clear area: `
        + storageAtNewSize.search);
      check(storageAtNewSize.label === "Subregion"
        && storageAtNewSize.values.slice(1)
          .every((value) => /^\d{4}$/.test(value ?? "")),
      `${label}: Storage level 4 is "${storageAtNewSize.label}" with `
        + storageAtNewSize.values.join(", "));

      /* Drought's page-specific sequence (ADR-091). Stub only the two
       * selected-scope queries so this checks our wiring rather than the
       * boundary publishers' uptime; map tile and reference-layer queries
       * continue to their ordinary services. */
      await context.route(
        "**/USA_Census_Counties/FeatureServer/0/query**", async (route) => {
          const requestUrl = new globalThis.URL(route.request().url());
          const where = requestUrl.searchParams.get("where");
          if (where === "STATE_ABBR='UT'") {
            await route.fulfill({ contentType: "application/json", body: JSON.stringify({
              features: [
                { attributes: { FIPS: "49049", NAME: "Utah County", STATE_ABBR: "UT" } },
                { attributes: { FIPS: "49051", NAME: "Wasatch County", STATE_ABBR: "UT" } }
              ]
            }) });
            return;
          }
          if (where === "FIPS='49049'") {
            await route.fulfill({ contentType: "application/json", body: JSON.stringify({
              features: [{
                attributes: { FIPS: "49049", NAME: "Utah County", STATE_ABBR: "UT" },
                geometry: { rings: [[
                  [-112, 40], [-111, 40], [-111, 41], [-112, 41], [-112, 40]
                ]] }
              }]
            }) });
            return;
          }
          await route.continue();
        });
      await context.route(
        "**/Watershed_Boundary_Dataset_HUC_6s/FeatureServer/0/query**",
        async (route) => {
          if ((route.request().postData() ?? "").includes("esriSpatialRelIntersects")) {
            await route.fulfill({ contentType: "application/json", body: JSON.stringify({
              features: [
                { attributes: { huc6: "160202" } },
                { attributes: { huc6: "160203" } }
              ]
            }) });
            return;
          }
          await route.continue();
        });

      await tab.goto(`${URL}drought.html?state=all&level=6`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__droughtReady !== undefined,
        null, { timeout: 120000 });
      await tab.waitForFunction(() =>
        document.querySelector('.drought-state-menu calcite-select') !== null
          && document.querySelector('.level-control calcite-select') !== null
          && document.querySelector('.drought-drainage-menu calcite-select') !== null,
      null, { timeout: 60000 });
      const droughtOpening = await tab.evaluate(() => {
        const state = document.querySelector(".drought-state-menu");
        const level = document.querySelector(".level-control");
        const area = document.querySelector(".drought-drainage-menu");
        return {
          county: Boolean(document.querySelector(".drought-county-menu")),
          order: state && level && area
            ? Boolean(state.compareDocumentPosition(level) & Node.DOCUMENT_POSITION_FOLLOWING)
              && Boolean(level.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING)
            : false,
          areaLabel: area?.querySelector("calcite-label")?.firstChild?.textContent?.trim(),
          areaValues: [...(area?.querySelectorAll("calcite-option") ?? [])]
            .map((option) => option.getAttribute("value"))
        };
      });
      check(droughtOpening.county === false,
        `${label}: County appears before a state is selected`);
      check(droughtOpening.order,
        `${label}: drought controls do not flow State, Area size, Basin`);
      check(droughtOpening.areaLabel === "Basin",
        `${label}: level 6 labels its area control "${droughtOpening.areaLabel}"`);
      check(droughtOpening.areaValues.slice(1).every((value) => /^\d{6}$/.test(value ?? "")),
        `${label}: the Basin control mixes hydrologic tiers`);

      /* Select State as a reader does. The navigation clears the old area
       * and the next page reveals County as its own control. */
      await tab.evaluate(() => {
        const select = document.querySelector(".drought-state-menu calcite-select");
        select.value = "UT";
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      });
      await tab.waitForFunction(() => window.location.search.includes("state=UT")
        && document.querySelectorAll(".drought-county-menu calcite-option").length === 3,
      null, { timeout: 60000 });
      const countyState = await tab.evaluate(() => ({
        values: [...document.querySelectorAll(".drought-county-menu calcite-option")]
          .map((option) => option.getAttribute("value")),
        order: (() => {
          const state = document.querySelector(".drought-state-menu");
          const county = document.querySelector(".drought-county-menu");
          const level = document.querySelector(".level-control");
          return state && county && level
            ? Boolean(state.compareDocumentPosition(county) & Node.DOCUMENT_POSITION_FOLLOWING)
              && Boolean(county.compareDocumentPosition(level) & Node.DOCUMENT_POSITION_FOLLOWING)
            : false;
        })()
      }));
      check(countyState.values.join(",") === "all,49049,49051",
        `${label}: Utah counties are ${countyState.values.join(",")}`);
      check(countyState.order,
        `${label}: County does not follow State and precede Area size`);

      await tab.evaluate(() => {
        const select = document.querySelector(".drought-county-menu calcite-select");
        select.value = "49049";
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      });
      await tab.waitForFunction(() => window.__droughtReady?.countyFilter === "49049"
        && window.__droughtReady?.countyScopeResolved === true,
      null, { timeout: 60000 });
      const countyFiltered = await tab.evaluate(() => ({
        ready: window.__droughtReady,
        rows: document.querySelectorAll(".drought-row").length,
        areaValues: [...document.querySelectorAll(
          ".drought-drainage-menu calcite-option")]
          .map((option) => option.getAttribute("value")),
        summary: document.querySelector("#drought-scope-summary")?.textContent ?? ""
      }));
      check(countyFiltered.ready?.units === 2 && countyFiltered.rows === 2,
        `${label}: county filter rendered ${countyFiltered.rows} rows and reported `
        + `${countyFiltered.ready?.units}, expected 2`);
      check(countyFiltered.areaValues.join(",") === "all,160202,160203",
        `${label}: county Basin choices are ${countyFiltered.areaValues.join(",")}`);
      check(countyFiltered.summary.includes("intersect Utah County")
        && countyFiltered.summary.includes("drawn whole"),
      `${label}: county summary does not state the whole-area intersection rule`);
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    } finally {
      if (errors.length) {
        for (const message of errors) failures.push(`${label}: ${message}`);
      }
      await context.close();
    }
  }
}

/*
 * One control family to a filter bar. The place menus are Calcite; a native
 * `<select>` beside them differs in height, focus ring and open behaviour.
 * Drought's presentation controls and Snowpack's table filters remain in
 * their own labelled panes because neither group changes the selected place.
 * Each pane sits inside the same card after the place controls and owns its
 * upper-right action (ADR-092, ADR-094).
 */
{
  console.log("\n=== Filter bar families");
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    const label = `Filter bar families (${viewport.name})`;
    try {
      for (const page of [
        { name: "Storage Charts", url: `${URL}overview.html`, signal: "__overviewReady" },
        { name: "Snowpack", url: `${URL}snow.html`, signal: "__snowReady" },
        { name: "Drought", url: `${URL}drought.html`, signal: "__droughtReady" }
      ]) {
        await tab.goto(page.url, { waitUntil: "domcontentloaded", timeout: 60000 });
        await tab.waitForFunction((key) => window[key] !== undefined,
          page.signal, { timeout: 120000 });
        if (viewport.width <= 670) {
          const prefix = page.name === "Drought" ? "drought"
            : page.name === "Snowpack" ? "snow" : "overview";
          await tab.locator(`#${prefix}-filter-toggle`).click({ timeout: 5000 });
          if (prefix === "snow") {
            await tab.locator("#snow-site-options-toggle").click({ timeout: 5000 });
          }
        }
        const state = await tab.evaluate(() => {
          const bar = document.querySelector(".dashboard-filterbar");
          const selects = bar ? [...bar.querySelectorAll("select")] : [];
          const calciteSelects = bar
            ? [...bar.querySelectorAll("calcite-select")] : [];
          return {
            nativeSelects: selects.length,
            calciteSelects: calciteSelects.length,
            scales: [...new Set(calciteSelects.map((select) =>
              select.getAttribute("scale")))],
            /* The drought map's group: present inside the card after the
             * filter grid, holding its own labelled row. */
            mapGroup: Boolean(document.querySelector(".map-controls")),
            mapGroupInsideBar: (() => {
              const group = document.querySelector(".map-controls");
              const bar = document.querySelector(".dashboard-filterbar");
              return Boolean(group && bar && bar.contains(group));
            })(),
            mapGroupAfterFilters: (() => {
              const group = document.querySelector(".map-controls");
              const filters = document.querySelector(".filterbar-controls");
              return Boolean(group && filters && Boolean(
                filters.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING));
            })(),
            siteGroupAboveTable: (() => {
              const group = document.querySelector("#snow-site-options");
              const table = document.querySelector("#snow-site-rows")?.closest(".table-scroll");
              const status = document.querySelector("#snow-status");
              return Boolean(group && status && table && group.nextElementSibling === status
                && status.nextElementSibling === table);
            })(),
            siteSearchInGroup: Boolean(document.querySelector(
              ".snow-site-controls #snow-query")),
            elevationInGroup: Boolean(document.querySelector(
              ".snow-site-controls #snow-elev")),
            reportingInGroup: Boolean(document.querySelector(
              ".snow-site-controls #snow-reporting")),
            siteFiltersInPlaceGrid: Boolean(document.querySelector(
              ".snow-place-controls #snow-query, .snow-place-controls #snow-elev, "
              + ".snow-place-controls #snow-reporting")),
            siteResetInHeader: Boolean(document.querySelector(
              ".filterbar-pane-head #snow-reset")),
            siteActionTop: document.querySelector("#snow-reset")
              ?.getBoundingClientRect().top ?? 0,
            siteFilterTop: document.querySelector(".snow-site-filter-controls")
              ?.getBoundingClientRect().top ?? 0,
            siteFilterBoxes: ["#snow-query", "#snow-elev", "#snow-reporting"]
              .map((selector) => {
                const control = document.querySelector(selector);
                const box = control?.closest("label, calcite-label")
                  ?.getBoundingClientRect();
                return box ? { left: box.left, top: box.top, width: box.width } : null;
              }),
            snowPlaceBoxes: [".snow-state-menu", ".level-control", ".snow-drainage-menu"]
              .concat(document.querySelector("#snow-season-row:not([hidden])") ? ["#snow-season-row"] : [])
              .map((selector) => {
                const box = document.querySelector(selector)?.getBoundingClientRect();
                return box ? { left: box.left, top: box.top, width: box.width } : null;
              }),
            toggleInGroup: Boolean(document.querySelector(
              ".map-controls #drought-show-reservoirs")),
            snowSitesInGroup: Boolean(document.querySelector(
              ".map-controls #drought-show-snow-sites")),
            toggleInBar: Boolean(document.querySelector(
              ".dashboard-filterbar .filterbar-toggle")),
            conditionInGroup: Boolean(document.querySelector(
              ".map-controls #drought-worse")),
            orderInGroup: Boolean(document.querySelector(
              ".map-controls #drought-sort")),
            presentationInPlaceGrid: Boolean(document.querySelector(
              ".filterbar-controls #drought-worse, .filterbar-controls #drought-sort")),
            layersInOwnGroup: Boolean(document.querySelector(
              ".map-layer-controls #drought-show-reservoirs")),
            layersInHeader: Boolean(document.querySelector(
              ".map-controls-head .map-layer-controls #drought-show-reservoirs")),
            layerActionTop: document.querySelector(
              "label[for='drought-show-reservoirs']")?.getBoundingClientRect().top ?? 0,
            mapFilterTop: document.querySelector(
              ".map-filter-controls")?.getBoundingClientRect().top ?? 0,
            toggleHeight: document.querySelector(
              "label[for='drought-show-reservoirs']")?.getBoundingClientRect().height ?? 0,
            presentationBoxes: ["#drought-worse", "#drought-sort"].map((selector) => {
              const box = document.querySelector(selector)
                ?.closest("calcite-label")?.getBoundingClientRect();
              return box ? { left: box.left, top: box.top, width: box.width } : null;
            }),
            modeInGroup: Boolean(document.querySelector(
              ".map-controls #drought-map-mode")),
            modeInBar: Boolean(document.querySelector(
              ".dashboard-filterbar #drought-map-mode"))
          };
        });
        console.log(`  ${label} ${page.name}:`, JSON.stringify(state));
        check(state.nativeSelects === 0,
          `${label} ${page.name}: ${state.nativeSelects} native select(s) `
          + "still sit in the filter bar beside the Calcite place menus");
        check(state.calciteSelects > 0,
          `${label} ${page.name}: no Calcite selects found in the bar`);
        check(state.scales.every((scale) => scale === state.scales[0]),
          `${label} ${page.name}: the bar's Calcite selects mix scales `
          + `${JSON.stringify(state.scales)}`);
        if (page.name === "Snowpack") {
          check(state.siteGroupAboveTable,
            `${label} ${page.name}: Site options and status are not directly above the table`);
          check(state.siteSearchInGroup && state.elevationInGroup
              && state.reportingInGroup && !state.siteFiltersInPlaceGrid,
            `${label} ${page.name}: a table filter is outside Site options `
            + "or inside the place row");
          check(state.siteResetInHeader && state.siteActionTop < state.siteFilterTop,
            `${label} ${page.name}: Show every site is not in the Site options header`);
          const siteBoxes = state.siteFilterBoxes.filter(Boolean);
          const placeBoxes = state.snowPlaceBoxes.filter(Boolean);
          check(siteBoxes.length === 3 && placeBoxes.length >= 3,
            `${label} ${page.name}: a place or Site options control is missing`);
          if (siteBoxes.length === 3 && placeBoxes.length >= 3) {
            if (viewport.width > 670) {
              check(Math.max(...siteBoxes.map((box) => box.top))
                  - Math.min(...siteBoxes.map((box) => box.top)) <= 2,
                `${label} ${page.name}: Site options do not align in one row`);
              check(Math.max(...placeBoxes.map((box) => box.top))
                  - Math.min(...placeBoxes.map((box) => box.top)) <= 2
                  && placeBoxes.every((box, i) => i === 0 || placeBoxes[i - 1].left < box.left),
                `${label} ${page.name}: place controls are not State, Area size, area`);
            } else {
              check(siteBoxes[0].top < siteBoxes[1].top
                  && siteBoxes[1].top < siteBoxes[2].top
                  && Math.max(...siteBoxes.map((box) => box.width))
                    - Math.min(...siteBoxes.map((box) => box.width)) <= 2,
                `${label} ${page.name}: stacked Site options do not align`);
              check(placeBoxes.every((box, i) => i === 0 || placeBoxes[i - 1].top < box.top),
                `${label} ${page.name}: stacked place controls are out of order`);
            }
          }
        }
        if (page.name === "Drought") {
          check(state.mapGroup && state.mapGroupInsideBar && state.mapGroupAfterFilters,
            `${label} ${page.name}: map options are not a final row inside `
            + "the filter card");
          check(state.toggleInGroup && state.toggleInBar,
            `${label} ${page.name}: the reservoir toggle is not inside the `
            + "card's map-options row");
          check(state.snowSitesInGroup,
            `${label} ${page.name}: the snowpack-site toggle is not in the `
            + "map's own group");
          check(state.conditionInGroup && state.orderInGroup
              && !state.presentationInPlaceGrid,
            `${label} ${page.name}: condition or order is not in the map-options pane`);
          check(state.layersInOwnGroup && state.toggleHeight > 0
              && state.toggleHeight <= 40,
            `${label} ${page.name}: layer toggles are not grouped compactly `
            + `(height ${state.toggleHeight})`);
          check(state.layersInHeader && state.layerActionTop < state.mapFilterTop,
            `${label} ${page.name}: layer actions are not in the Map options header`);
          const [conditionBox, orderBox] = state.presentationBoxes;
          if (conditionBox && orderBox) {
            if (viewport.width > 670) {
              check(Math.abs(conditionBox.top - orderBox.top) <= 2,
                `${label} ${page.name}: map filters do not align in one row`);
            } else {
              check(Math.abs(conditionBox.left - orderBox.left) <= 2
                  && Math.abs(conditionBox.width - orderBox.width) <= 2
                  && orderBox.top > conditionBox.top,
                `${label} ${page.name}: stacked map filters do not align`);
            }
          }
          if (state.modeInGroup || state.modeInBar) {
            check(state.modeInGroup && state.modeInBar,
              `${label} ${page.name}: the map-mode select landed in the `
              + "wrong control container");
          }
        }
      }
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
    } finally {
      if (errors.length) {
        for (const message of errors) failures.push(`${label}: ${message}`);
      }
      await context.close();
    }
  }
}

/*
 * The type ladder, on every filter surface.
 *
 * Section heading, then group heading, then control label, each strictly
 * smaller than the one above it -- and one control-label size for the whole
 * surface whether the label is native or Calcite. That last clause is the
 * one that broke: a `calcite-label` paints its slotted text inside its own
 * shadow root at `--calcite-font-size-relative-base`, so the `font-size` the
 * stylesheet set on the host was never read and half the labels in a row
 * drew at 14px in Calcite's own text colour beside native ones at 11.5px.
 * The measurement therefore has to reach the shadow container; reading the
 * host would have reported the ladder as correct throughout.
 */
{
  console.log("\n=== Filter type ladder");
  const viewport = VIEWPORTS[0];
  const context = await newPageContext(browser, viewport);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  const label = "Filter type ladder";
  try {
    for (const page of [
      { name: "Storage map", url: `${URL}index.html`, signal: "__dashboardReady" },
      { name: "Storage Charts", url: `${URL}overview.html`, signal: "__overviewReady" },
      { name: "Precipitation", url: `${URL}precipitation.html`, signal: "__precipReady" },
      { name: "Snowpack", url: `${URL}snow.html`, signal: "__snowReady" },
      { name: "Drought", url: `${URL}drought.html`, signal: "__droughtReady" }
    ]) {
      await tab.goto(page.url, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction((key) => window[key] !== undefined,
        page.signal, { timeout: 120000 });
      const state = await tab.evaluate(() => {
        const surface = document.querySelector(".dashboard-filterbar")
          || document.querySelector(".filters");
        if (!surface) return null;
        /* The text a reader sees, not the host a stylesheet can reach. */
        const textStyle = (el) => {
          if (el.tagName === "CALCITE-LABEL" && el.shadowRoot) {
            const container = el.shadowRoot.querySelector(".container");
            if (container) return getComputedStyle(container);
          }
          return getComputedStyle(el);
        };
        const px = (value) => Math.round(parseFloat(value) * 100) / 100;
        const heading = surface.querySelector("h2, h3");
        const group = document.querySelector(
          ".map-controls-label, .large-reservoirs legend");
        /* Every label that names one control. The inline chips in a pane
         * header are their own kind of control and are measured with them. */
        const labels = [...surface.querySelectorAll("label, calcite-label")];
        const sizes = [...new Set(labels.map((el) => px(textStyle(el).fontSize)))];
        const colors = [...new Set(labels
          .filter((el) => el.closest(
            ".filterbar-search, .filterbar-controls, .map-filter-controls, "
            + ".snow-site-filter-controls") || el.parentElement === surface)
          .map((el) => textStyle(el).color))];
        return {
          labelCount: labels.length,
          sizes,
          colors,
          headingSize: heading ? px(getComputedStyle(heading).fontSize) : 0,
          groupSize: group ? px(getComputedStyle(group).fontSize) : 0
        };
      });
      console.log(`  ${label} (${page.name}):`, JSON.stringify(state));
      if (!state) {
        failures.push(`${label} ${page.name}: no filter surface found`);
        continue;
      }
      check(state.labelCount > 0, `${label} ${page.name}: no control labels found`);
      check(state.sizes.length === 1,
        `${label} ${page.name}: the surface's control labels render at `
        + `${state.sizes.length} different sizes ${JSON.stringify(state.sizes)} -- `
        + "a Calcite label needs --calcite-font-size-relative-base, not a font-size");
      check(state.colors.length === 1,
        `${label} ${page.name}: stacked control labels render in `
        + `${state.colors.length} different colours ${JSON.stringify(state.colors)} -- `
        + "a Calcite label needs --calcite-label-text-color, not a color");
      check(state.headingSize > Math.max(...state.sizes),
        `${label} ${page.name}: the section heading (${state.headingSize}) does not `
        + `stand above the control labels (${JSON.stringify(state.sizes)})`);
      /* Not every surface holds a group. The storage charts bar is one row
       * of filters and names no group inside itself. */
      if (state.groupSize > 0) {
        check(state.headingSize > state.groupSize,
          `${label} ${page.name}: the section heading (${state.headingSize}) does not `
          + `stand above the group heading (${state.groupSize})`);
        check(state.groupSize > Math.max(...state.sizes),
          `${label} ${page.name}: the group heading (${state.groupSize}) does not `
          + `stand above the control labels (${JSON.stringify(state.sizes)})`);
      }
    }
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    if (errors.length) {
      for (const message of errors) failures.push(`${label}: ${message}`);
    }
    await context.close();
  }
}

/*
 * The storage map's comparison with normal and its filtered subtotal
 * (ADR-153). Every expected value is read from the page's own readiness
 * signal or derived from the payload, never written down, so the morning
 * refresh cannot turn this red. The arithmetic is held by the unit tests in
 * src/state/storage-summary.test.ts; this checks what only a browser can see:
 * that the tile, the subtotal and the phone control are drawn, follow the
 * controls, and say the period they used.
 */
{
  const label = "Storage map summary against normal";
  console.log(`\n=== ${label}`);
  const powell = payload.reservoirs.find((reservoir) =>
    reservoir.rise_item_id === 509 || reservoir.name.trim().toLowerCase() === "lake powell");
  const mead = payload.reservoirs.find((reservoir) =>
    reservoir.rise_item_id === 6124 || reservoir.name.trim().toLowerCase() === "lake mead");
  const summaryState = "UT";
  const inSummaryState = payload.reservoirs.filter((reservoir) =>
    statesOf(reservoir).includes(summaryState));
  const powellHere = Boolean(powell && statesOf(powell).includes(summaryState));
  const meadHere = Boolean(mead && statesOf(mead).includes(summaryState));
  /* A drainage area inside the state that narrows it without emptying it. */
  const summaryArea = [...new Set(inSummaryState.map((reservoir) => reservoir.huc6))]
    .filter((code) => typeof code === "string").sort()
    .map((code) => ({
      code,
      count: inSummaryState.filter((reservoir) => reservoir.huc6?.startsWith(code)).length
    }))
    .find((candidate) => candidate.count > 0 && candidate.count < inSummaryState.length);
  const periodOf = (id) => payload.baselines?.find((choice) => choice.id === id)?.period_label;
  const readSummary = (selector) => ({
    ready: window.__dashboardReady,
    percent: document.querySelector(`${selector} [data-value="percent"]`)?.textContent ?? "",
    scope: document.querySelector(`${selector} [data-value="scope"]`)?.textContent ?? "",
    scopeLabel: document.querySelector(`${selector} [data-value="scope-label"]`)?.textContent ?? "",
    week: document.querySelector(`${selector} [data-value="week"]`)?.textContent ?? "",
    weekHidden: document.querySelector(`${selector} [data-value="week"]`)?.hidden ?? null,
    storage: document.querySelector(`${selector} [data-value="storage"]`)?.textContent ?? "",
    normal: document.querySelector(`${selector} [data-value="normal"]`)?.textContent ?? "",
    note: document.querySelector(`${selector} [data-value="normal-note"]`)?.textContent ?? "",
    subtotalHidden: document.querySelector(`${selector} [data-summary="subtotal"]`)?.hidden ?? null,
    subtotal: document.querySelector(`${selector} [data-value="subtotal"]`)?.textContent ?? "",
    filter: document.querySelector(`${selector} [data-filter="summary"]`)?.textContent ?? "",
    chipDisplay: (() => {
      const chip = document.querySelector("#map-summary");
      return chip ? getComputedStyle(chip).display : null;
    })()
  });

  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  const errors = [];
  tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  watchConsoleErrors(tab, errors);
  try {
    check(inSummaryState.length > 0, `${label}: no reservoir is in ${summaryState}`);

    // (a) A state shows both figures, and the note names the period used.
    await tab.goto(`${URL}?state=${summaryState}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const byState = await tab.evaluate(readSummary, "#start-panel");
    check(/^\d+\.\d%$/.test(byState.percent),
      `${label}: the headline percent reads "${byState.percent}"`);
    check(typeof byState.ready.summaryNormal === "number",
      `${label}: ?state=${summaryState} reports no percent of normal ` +
      `(${byState.ready.summaryNormal})`);
    check(byState.normal === `${Number(byState.ready.summaryNormal).toFixed(1)}%`,
      `${label}: the tile reads "${byState.normal}" while the page reports ` +
      `${byState.ready.summaryNormal}`);
    check(byState.ready.summaryNormalBaseline === byState.ready.baseline,
      `${label}: the tile used ${byState.ready.summaryNormalBaseline} while the ` +
      `page compares against ${byState.ready.baseline}`);
    const usedPeriod = periodOf(byState.ready.summaryNormalBaseline);
    check(Boolean(usedPeriod) && byState.note.includes(usedPeriod ?? "\u0000")
      && byState.note.startsWith("Of the usual storage for this date"),
    `${label}: the tile's note "${byState.note}" does not name ${usedPeriod}`);
    check(byState.ready.subtotalShown === false && byState.subtotalHidden === true,
      `${label}: a subtotal shows with nothing narrowing the rows`);
    check(byState.storage.includes("Lake Powell") === powellHere,
      `${label}: the Storage tile reads "${byState.storage}" for ${summaryState}`);
    check(byState.storage.includes("Lake Mead") === meadHere,
      `${label}: the Storage tile reads "${byState.storage}" for ${summaryState}`);
    check(byState.scope.startsWith("The figures for ") && byState.scope.includes("combined full level"),
      `${label}: the reading scope or denominator is missing from "${byState.scope}"`);
    check(/^On-time readings: [\d.]+% of the full level$/.test(byState.scopeLabel),
      `${label}: the closed coverage note does not give the on-time share ("${byState.scopeLabel}")`);
    check(!byState.weekHidden && /seven-day change|Over seven days/.test(byState.week),
      `${label}: the seven-day line is missing for current readings`);
    check(byState.chipDisplay === "none",
      `${label}: the phone summary control shows on a wide screen (${byState.chipDisplay})`);

    // (d) Compare against changes the tile, not only the details panel.
    const other = byState.ready.baseline === "climate" ? "recent" : "climate";
    if (byState.ready.baselineChoices >= 2) {
      await tab.evaluate((value) => {
        const select = document.querySelector('#start-panel [data-baseline="period"]');
        select.value = value;
        select.dispatchEvent(new CustomEvent("calciteSelectChange", { bubbles: true }));
      }, other);
      await tab.waitForFunction((value) => window.__dashboardReady.baseline === value,
        other, { timeout: 5000 });
      const switched = await tab.evaluate(readSummary, "#start-panel");
      check(switched.ready.summaryNormalBaseline === other,
        `${label}: the tile stayed on ${switched.ready.summaryNormalBaseline} ` +
        `after choosing ${other}`);
      check(switched.note !== byState.note && switched.note.includes(periodOf(other) ?? "\u0000"),
        `${label}: choosing ${other} left the note at "${switched.note}"`);
    }

    /* (a2) In winter the page opens on mountain snow, as the build's file
     * gives it, and the snow page gives the same percent (ADR-182). */
    const snowFile = JSON.parse(await readFile(path.join(ROOT, "data/snow-summary.json"), "utf8"));
    const snowPlace = snowFile.places[summaryState];
    const winter = Boolean(snowPlace) && ["12", "01", "02", "03", "04"].includes(snowPlace.date.slice(5, 7));
    await tab.waitForFunction(() => window.__dashboardReady?.snowSummaryState !== "loading", null, { timeout: 30000 });
    const snowShown = await tab.evaluate(() => {
      const section = document.querySelector("#start-panel .snow-now");
      return {
        hidden: section?.hidden ?? null,
        first: Boolean(section && section.compareDocumentPosition(
          document.querySelector('#start-panel .summary[aria-label="Current storage summary"]'))
          & Node.DOCUMENT_POSITION_FOLLOWING),
        percent: section?.querySelector('[data-snow="percent"]')?.textContent ?? "",
        href: section?.querySelector("a")?.getAttribute("href") ?? "",
        state: window.__dashboardReady.snowSummaryState,
        reported: window.__dashboardReady.snowSummaryPercent
      };
    });
    check(snowShown.state === "ready", `${label}: the snow summary is ${snowShown.state}`);
    check(snowShown.hidden === !winter && (snowShown.reported !== null) === winter,
      `${label}: the snow summary is ${snowShown.hidden ? "hidden" : "shown"} with a figure for ${snowPlace?.date}`);
    if (winter) {
      check(snowShown.first && snowShown.percent === `${snowPlace.percent.toFixed(1)}%`,
        `${label}: the snow summary reads "${snowShown.percent}" for ${snowPlace.percent}`);
      check(snowShown.href.startsWith("./snow.html?") && snowShown.href.includes(`state=${summaryState}`),
        `${label}: the snow summary links to ${snowShown.href}`);
      await tab.goto(`${URL}snow.html?state=${summaryState}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__snowReady !== undefined, null, { timeout: 60000 });
      const snowPage = await tab.locator('[data-snow-kpi="now"]').textContent();
      check(snowPage === snowShown.percent,
        `${label}: the front page gives snow as ${snowShown.percent} and the snow page ${snowPage}`);
      await tab.goto(`${URL}?state=${summaryState}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    }

    // (b) Lake Powell off changes both the headline and the comparison.
    if (powellHere) {
      await tab.goto(`${URL}?state=${summaryState}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
      const withPowell = await tab.evaluate(readSummary, "#start-panel");
      await tab.evaluate(() => {
        const toggle = document.querySelector('#start-panel [data-scope="powell"]');
        toggle.checked = false;
        toggle.dispatchEvent(new CustomEvent("calciteSwitchChange", { bubbles: true }));
      });
      await tab.waitForFunction(() => window.__dashboardReady.lakePowell === "exclude",
        null, { timeout: 5000 });
      const withoutPowell = await tab.evaluate(readSummary, "#start-panel");
      check(withoutPowell.ready.summaryPercent !== withPowell.ready.summaryPercent
        && withoutPowell.percent !== withPowell.percent,
      `${label}: excluding Lake Powell left the headline at ${withoutPowell.percent}`);
      check(withoutPowell.ready.summaryNormal !== withPowell.ready.summaryNormal
        && withoutPowell.normal !== withPowell.normal,
      `${label}: excluding Lake Powell left the comparison at ${withoutPowell.normal}`);
      check(withoutPowell.storage.includes("excluding Lake Powell"),
        `${label}: the Storage tile reads "${withoutPowell.storage}" after excluding Lake Powell`);
    }

    // (c) A drainage filter adds a subtotal and leaves the headline alone.
    check(Boolean(summaryArea),
      `${label}: no drainage area narrows ${summaryState} without emptying it`);
    if (summaryArea) {
      await tab.goto(`${URL}?state=${summaryState}&drainage=${summaryArea.code}`,
        { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
      const narrowed = await tab.evaluate(readSummary, "#start-panel");
      check(narrowed.ready.areaFilter === summaryArea.code,
        `${label}: the drainage link was not applied (${narrowed.ready.areaFilter})`);
      check(narrowed.ready.summaryPercent === byState.ready.summaryPercent
        && narrowed.percent === byState.percent,
      `${label}: a drainage filter moved the headline from ${byState.percent} ` +
        `to ${narrowed.percent}`);
      check(narrowed.ready.subtotalShown === true && narrowed.subtotalHidden === false,
        `${label}: a drainage filter shows no subtotal`);
      check(narrowed.ready.subtotalReservoirs === summaryArea.count
        && narrowed.ready.subtotalReservoirs === narrowed.ready.shown,
      `${label}: the subtotal holds ${narrowed.ready.subtotalReservoirs} reservoirs, ` +
        `the filter shows ${narrowed.ready.shown}, expected ${summaryArea.count}`);
      check(narrowed.subtotal.includes(summaryArea.count === 1
        ? "This reservoir" : `These ${summaryArea.count} reservoirs`),
      `${label}: the subtotal reads "${narrowed.subtotal}"`);
      check(narrowed.filter.includes("grey"),
        `${label}: the filter sentence changed beside the subtotal ("${narrowed.filter}")`);

      // (e) A past month clears every comparison with normal.
      await tab.evaluate(() => {
        const slider = document.querySelector('#start-panel [data-month="slider"]');
        slider.value = 0;
        slider.dispatchEvent(new CustomEvent("calciteSliderChange", { bubbles: true }));
      });
      await tab.waitForFunction(() => window.__dashboardReady.month !== null,
        null, { timeout: 5000 });
      const pastMonth = await tab.evaluate(readSummary, "#start-panel");
      check(pastMonth.ready.summaryNormal === null && pastMonth.normal === "—",
        `${label}: a past month kept a comparison with normal ("${pastMonth.normal}")`);
      check(pastMonth.ready.summaryNormalBaseline === null,
        `${label}: a past month reports a normal period (${pastMonth.ready.summaryNormalBaseline})`);
      check(pastMonth.weekHidden && pastMonth.week === "",
        `${label}: a past month shows a current seven-day line`);
      check(pastMonth.note.includes("newest reading"),
        `${label}: a past month's tile note reads "${pastMonth.note}"`);
      check(pastMonth.ready.subtotalShown === true && pastMonth.ready.subtotalNormal === null
        && !pastMonth.subtotal.includes("usual storage"),
      `${label}: a past month's subtotal reads "${pastMonth.subtotal}"`);
    }
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
  } finally {
    for (const message of errors) failures.push(`${label}: ${message}`);
    await context.close();
  }

  // (f) On a phone, one control over the map carries the figures and opens the sheet.
  const phoneLabel = `${label} (${VIEWPORTS[1].name})`;
  const phone = await newPageContext(browser, VIEWPORTS[1]);
  const phoneTab = await phone.newPage();
  const phoneErrors = [];
  phoneTab.on("pageerror", (err) => phoneErrors.push(`uncaught: ${err.message}`));
  watchConsoleErrors(phoneTab, phoneErrors);
  try {
    await phoneTab.goto(`${URL}?state=${summaryState}`,
      { waitUntil: "domcontentloaded", timeout: 60000 });
    await phoneTab.waitForFunction(() => window.__dashboardReady !== undefined, null, { timeout: 60000 });
    const chip = await phoneTab.evaluate(() => {
      const button = document.querySelector("#map-summary");
      const rect = (element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom,
          width: box.width, height: box.height };
      };
      const overlaps = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right
        && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const self = button ? rect(button) : null;
      const sdk = [...document.querySelectorAll(
        'arcgis-map > [slot="top-left"], arcgis-map > [slot="top-right"]')].map(rect);
      const legend = document.querySelector("#storage-map-legend");
      return {
        present: Boolean(button),
        notice: Boolean(document.querySelector("#map-host > calcite-notice")),
        display: button ? getComputedStyle(button).display : null,
        text: button?.innerText ?? "",
        /* The name is the control's own text, lines then action. */
        label: (button?.textContent ?? "").trim(),
        ariaLabel: button?.getAttribute("aria-label") ?? null,
        height: self?.height ?? 0,
        overSdk: self ? sdk.some((box) => overlaps(self, box)) : false,
        legendOpen: legend?.open ?? null,
        overLegend: self && legend ? overlaps(self, rect(legend)) : false,
        normal: window.__dashboardReady.summaryNormal
      };
    });
    check(chip.present, `${phoneLabel}: the phone summary control is missing`);
    if (chip.notice) {
      /* A map notice takes the same top band and hides the control by
       * design; the run cannot judge its position then. */
      console.log("  a map notice is showing; the control's position is not judged");
      check(chip.display === "none",
        `${phoneLabel}: the summary control shows over a map notice`);
    } else {
      check(chip.display !== "none", `${phoneLabel}: the phone summary control is hidden`);
      check(chip.text.includes("Utah") && /\d+ reservoirs?/.test(chip.text)
        && /full/.test(chip.text),
      `${phoneLabel}: the control reads "${chip.text}"`);
      check(typeof chip.normal !== "number" || chip.text.includes("of normal"),
        `${phoneLabel}: the control has no comparison with normal ("${chip.text}")`);
      check(chip.label.endsWith("Open the storage summary.") && chip.ariaLabel === null,
        `${phoneLabel}: the control's name is "${chip.label}" (aria-label ${chip.ariaLabel})`);
      check(chip.height >= 44, `${phoneLabel}: the control is ${chip.height}px tall`);
      check(!chip.overSdk, `${phoneLabel}: the control covers a map control`);
      check(chip.legendOpen === false && !chip.overLegend,
        `${phoneLabel}: the control covers the collapsed legend`);

      /* A tap card docked to the top takes the same band: the control steps
       * aside. Docked to the bottom, the two must not touch. Driven by the
       * card's own classes, because a tap cannot be made in headless
       * Chromium (hitTest never settles there). */
      const docked = await phoneTab.evaluate(() => {
        const card = document.querySelector("#map-hover");
        const button = document.querySelector("#map-summary");
        card.textContent = "Test";
        card.hidden = false;
        card.classList.add("is-docked");
        const top = getComputedStyle(button).display;
        card.classList.add("is-docked-end");
        const a = button.getBoundingClientRect();
        const b = card.getBoundingClientRect();
        const end = {
          display: getComputedStyle(button).display,
          overlap: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        };
        card.classList.remove("is-docked", "is-docked-end");
        card.hidden = true;
        card.replaceChildren();
        return { top, end };
      });
      check(docked.top === "none",
        `${phoneLabel}: the control stays under a card docked to the top`);
      check(docked.end.display !== "none" && !docked.end.overlap,
        `${phoneLabel}: the control and a card docked to the bottom overlap`);

      await phoneTab.locator("#map-summary").click();
      await phoneTab.waitForFunction(
        "document.querySelector('#start-sheet')?.hasAttribute('opened')", null,
        { timeout: 5000 });
      const opened = await phoneTab.evaluate(() => ({
        pressed: document.querySelector("#controls-toggle")?.getAttribute("aria-pressed"),
        percent: document.querySelector('#start-sheet [data-value="percent"]')?.textContent ?? ""
      }));
      check(opened.pressed === "true",
        `${phoneLabel}: the header action reports ${opened.pressed} after the control opened the summary`);
      check(chip.text.includes(opened.percent),
        `${phoneLabel}: the control reads "${chip.text}" and the summary ${opened.percent}`);
    }
  } catch (error) {
    failures.push(`${phoneLabel}: ${error.message}`);
  } finally {
    for (const message of phoneErrors) failures.push(`${phoneLabel}: ${message}`);
    await phone.close();
  }
}

async function checkWaveThree() {
  console.log("\n=== Wave three: storage history, upstream conditions and daily reservoir flow");
  const snow = JSON.parse(await readFile(path.join(ROOT, "data/snowpack.json"), "utf8"));
  const upstream = JSON.parse(await readFile(path.join(ROOT, "data/upstream_index.json"), "utf8"));
  const expected = snow.sites.filter((site) => upstream.traces["509"].upstream_snow_sites.includes(site.station)).length;
  for (const viewport of VIEWPORTS) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const label = `Wave three (${viewport.name})`;
    const errors = [];
    tab.on("pageerror", (error) => errors.push(error.message));
    watchConsoleErrors(tab, errors);
    try {
      await tab.goto(`${URL}reservoir.html?name=Flaming%20Gorge`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__reservoirReady?.status === "found", null, { timeout: 90000 });
      check(await tab.locator("#reservoir-main").getAttribute("aria-busy") === "false",
        `${label}: optional history signalled page readiness before the page settled`);
      await tab.locator("#reservoir-storage-history").scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => window.__reservoirReady?.storageHistory === "drawn", null, { timeout: 35000 });
      check(await tab.locator("#reservoir-storage-chart .elevation-line").count() >= 1,
        `${label}: no storage water-year line drew`);
      const download = tab.waitForEvent("download");
      await tab.getByRole("button", { name: "Download the full storage record (CSV)" }).click();
      check((await download).suggestedFilename() === "reservoir-storage-history.csv", `${label}: no full-record CSV download`);
      await tab.locator("#reservoir-storage-history").screenshot({ path: path.join(REPO_ROOT, `screenshots/wave-three-storage-${viewport.name}.png`) });
      await checkAccessibility(tab, check, `${label}, storage history`);

      await tab.goto(`${URL}reservoir.html?name=Lake%20Powell`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__reservoirReady?.status === "found", null, { timeout: 90000 });
      check((await tab.locator("#reservoir-water-flow").innerText()).includes("Reclamation computes inflow"),
        `${label}: the computed inflow has no operator definition`);
      await tab.locator("#reservoir-upstream-conditions").scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => window.__reservoirReady?.upstreamConditions === "loaded", null, { timeout: 35000 });
      check((await tab.locator("#reservoir-upstream-conditions").innerText()).includes("not reservoir inflow"),
        `${label}: upstream catch has no caution`);
      await tab.locator("#reservoir-context").scrollIntoViewIfNeeded();
      await tab.waitForFunction(() => window.__reservoirReady?.context === "drawn", null, { timeout: 35000 });
      check(await tab.locator("#reservoir-context svg").count() >= 7,
        `${label}: the aligned daily charts did not draw`);
      await tab.locator("#reservoir-context").screenshot({ path: path.join(REPO_ROOT, `screenshots/wave-three-context-${viewport.name}.png`) });
      await checkAccessibility(tab, check, `${label}, upstream and flow`);

      await tab.goto(`${URL}precipitation.html?state=all&upstream=509`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.waitForFunction(() => window.__precipReady?.precipitation?.recent === "ready", null, { timeout: 90000 });
      const result = await tab.evaluate(() => ({ ...window.__precipReady,
        chooser: Boolean(document.querySelector("dialog.opening-splash[open]")),
        wide: document.documentElement.scrollWidth > window.innerWidth + 1 }));
      check(result.upstreamApplied && result.sites === expected && !result.chooser && !result.wide,
        `${label}: the upstream precipitation link resolved incorrectly: ${JSON.stringify(result)}`);
      await checkAccessibility(tab, check, `${label}, precipitation link`);
      await tab.getByRole("button", { name: "Clear upstream filter" }).click();
      await tab.waitForFunction(() => window.__precipReady?.sites > 0, null, { timeout: 90000 });
      check(!new globalThis.URL(tab.url()).searchParams.has("upstream"), `${label}: clear kept the upstream filter`);
    } catch (error) { failures.push(`${label}: ${error.message}`); }
    for (const error of errors) failures.push(`${label}: ${error}`);
    await context.close();
  }
  const context = await newPageContext(browser, VIEWPORTS[0]);
  const tab = await context.newPage();
  await tab.route("**/data/storage-history/**", (route) => route.fulfill({ status: 503, body: "Unavailable" }));
  try {
    await tab.goto(`${URL}reservoir.html?name=Flaming%20Gorge`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await tab.waitForFunction(() => window.__reservoirReady?.status === "found", null, { timeout: 90000 });
    await tab.locator("#reservoir-storage-history").scrollIntoViewIfNeeded();
    await tab.waitForFunction(() => window.__reservoirReady?.storageHistory === "unavailable", null, { timeout: 35000 });
    check(await tab.locator('#reservoir-storage-history [aria-busy="true"]').count() === 0,
      "Wave three: a failed history left the card busy");
    check(await tab.locator(".trend-bar").count() > 0, "Wave three: a failed history lost the monthly fallback");
  } catch (error) { failures.push(`Wave three failed-history path: ${error.message}`); }
  await context.close();
}

await checkWaveThree();

async function checkGreatSaltLake() {
  for (const viewport of [...VIEWPORTS, { width: 1024, height: 800, name: "compact-desktop" }]) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const label = `Lakes navigation (${viewport.name})`;
    const errors = [];
    tab.on("pageerror", (error) => errors.push(error.message));
    watchConsoleErrors(tab, errors);
    try {
      await tab.goto(URL, { waitUntil: "domcontentloaded", timeout: 90000 });
      await tab.waitForSelector("#menu-lakes-link", { state: "attached", timeout: 90000 });
      const menu = tab.locator("#menu-lakes-link");
      check(await menu.getAttribute("href") === "./lakes.html", `${label}: the menu lost its lakes link`);
      const button = tab.locator("#lakes-link");
      const barShown = await button.waitFor({ state: viewport.width >= 1152 ? "visible" : "hidden", timeout: 10000 })
        .then(() => true, () => false);
      check(barShown, `${label}: the bar link has the wrong visibility`);
      for (const control of await tab.locator('calcite-navigation #brand, calcite-navigation [slot="content-end"]').all()) {
        if (!await control.isVisible()) continue;
        const rect = await control.boundingBox();
        check(rect !== null && rect.x >= 0 && rect.x + rect.width <= viewport.width + 1,
          `${label}: a navigation action is clipped`);
      }
      await tab.goto(`${URL}lakes.html?state=all`, { waitUntil: "domcontentloaded", timeout: 90000 });
      await tab.waitForFunction(() => window.__lakesReady !== undefined, null, { timeout: 90000 });
      check(await tab.locator("#menu-lakes-link").getAttribute("aria-current") === "page",
        `${label}: the menu does not identify the current page`);
      check(await tab.locator("#lakes-link").getAttribute("aria-current") === "page",
        `${label}: the bar does not identify the current page`);
      check(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${label}: the page scrolls sideways`);
      await checkAccessibility(tab, check, label);
      await tab.screenshot({ path: `screenshots/lakes-navigation-${viewport.name}.png`, fullPage: true });
    } catch (error) { failures.push(`${label}: ${error.message}`); }
    for (const error of errors) failures.push(`${label}: ${error}`);
    await context.close();
  }
}

await checkGreatSaltLake();

/* The river page's place filter over the whole roster (ADR-168). A shared
 * state or drainage link opens only those gauges and keeps the link, a
 * place with no gauge says so, and a file that cannot load says so and does
 * not stay busy. Every expected count is read from the committed payload. */
async function checkRiverPlaces() {
  const rivers = JSON.parse(await readFile(path.join(REPO_ROOT, "rivers.json"), "utf8"));
  const byState = new Map();
  for (const gauge of rivers.gauges) {
    if (!byState.has(gauge.state)) byState.set(gauge.state, new Set());
    byState.get(gauge.state).add(gauge.huc8.slice(0, 4));
  }
  /* The state with the most drainage areas, so the area link narrows it. */
  const [state] = [...byState.entries()].sort((a, b) => b[1].size - a[1].size)[0];
  const inState = rivers.gauges.filter((gauge) => gauge.state === state);
  const areaCounts = new Map();
  for (const gauge of inState) areaCounts.set(gauge.huc8.slice(0, 4), (areaCounts.get(gauge.huc8.slice(0, 4)) ?? 0) + 1);
  const [area] = [...areaCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const inArea = inState.filter((gauge) => gauge.huc8.startsWith(area));
  const empty = [...new Set(payload.reservoirs.map((row) => row.state))].find((code) => !byState.has(code));
  const scenarios = [
    { search: `state=${state}`, expect: inState },
    { search: `state=${state}&area=${area}`, expect: inArea },
    { search: `state=${empty}`, expect: [] }
  ];
  for (const viewport of [VIEWPORTS[1], VIEWPORTS[2]]) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
    const label = `Rivers page, places (${viewport.name})`;
    console.log(`\n=== ${label}`);
    try {
      for (const scenario of scenarios) {
        await tab.goto(`${URL}rivers.html?${scenario.search}`, { waitUntil: "load", timeout: 90000 });
        await tab.waitForFunction(() => window.__riversReady !== undefined, null, { timeout: 60000 });
        const shown = await tab.evaluate(() => ({
          ready: window.__riversReady,
          busy: document.querySelector("main")?.getAttribute("aria-busy"),
          mapBusy: document.querySelector(".rivers-map-host")?.getAttribute("aria-busy") ?? null,
          names: [...document.querySelectorAll(".rivers-table tbody tr[data-station] a")]
            .map((link) => link.textContent ?? ""),
          emptyNote: [...document.querySelectorAll("p:not([hidden])")].some((p) => /No published gauge is in this place/.test(p.textContent ?? "")),
          search: window.location.search,
          scroll: document.documentElement.scrollWidth <= window.innerWidth + 1,
          /* The open card keeps its figures and source behind one closed
           * disclosure (ADR-178). */
          collapsed: [...document.querySelectorAll("article.river[data-station]")]
            .every((article) => {
              const more = article.querySelector("details.river-more");
              return more !== null && !more.open && more.querySelector(".river-status") !== null
                && more.querySelector("summary")?.textContent === "Details and source";
            })
        }));
        const expected = scenario.expect.map((gauge) => gauge.name).sort();
        console.log(`  ${scenario.search}: ${shown.ready?.rendered} of ${shown.ready?.gauges}, ${shown.ready?.placeMenus} menus`);
        check(shown.ready?.failed === false && shown.busy === "false" && shown.ready?.rendered === expected.length
          && JSON.stringify([...shown.names].sort()) === JSON.stringify(expected)
          && (expected.length > 0 || shown.mapBusy !== "true")
          && shown.emptyNote === (expected.length === 0) && shown.scroll && shown.collapsed,
          `${label}: ${scenario.search} shows ${JSON.stringify({ ...shown, names: shown.names.length })}, expected ${expected.length}`);
        check(new URLSearchParams(shown.search).get("state") === new URLSearchParams(scenario.search).get("state")
          && new URLSearchParams(shown.search).get("area") === new URLSearchParams(scenario.search).get("area"),
          `${label}: the link ${scenario.search} became ${shown.search}`);
      }
      /* A saved link to a subbasin, with no level, still reaches that subbasin. */
      const subbasin = inArea[0].huc8;
      await tab.goto(`${URL}rivers.html?state=${state}&area=${subbasin}`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__riversReady !== undefined, null, { timeout: 60000 });
      const carried = await tab.evaluate(() => {
        const link = new URL(document.getElementById("menu-drought-link").getAttribute("href"),
          window.location.href).searchParams;
        return { area: link.get("area"), level: link.get("level") };
      });
      check(carried.area === subbasin && carried.level === "8",
        `${label}: the subbasin ${subbasin} became ${JSON.stringify(carried)} on the drought page`);
      await checkAccessibility(tab, check, `${label}, one drainage area`);
      await tab.route("**/rivers.json", (route) => route.abort());
      await tab.goto(`${URL}rivers.html?state=${state}`, { waitUntil: "load", timeout: 90000 });
      await tab.waitForFunction(() => window.__riversReady !== undefined, null, { timeout: 60000 });
      const failed = await tab.evaluate(() => ({
        ready: window.__riversReady,
        busy: document.querySelector("main")?.getAttribute("aria-busy"),
        error: document.querySelector(".reservoir-error")?.textContent ?? null
      }));
      console.log("  without the file:", JSON.stringify(failed));
      check(failed.ready?.failed === true && failed.busy === "false" && failed.error !== null,
        `${label}: a failed river file ${JSON.stringify(failed)}`);
    } catch (error) { failures.push(`${label}: ${error.message}`); }
    for (const error of errors) failures.push(`${label}: ${error}`);
    await context.close();
  }
}

await checkRiverPlaces();

async function checkTownSearch() {
  const index = JSON.parse(await readFile(path.join(ROOT, "data/assistant/places.json"), "utf8"));
  const towns = JSON.parse(await readFile(path.join(ROOT, "data/assistant/towns.json"), "utf8")).towns;
  const names = [...index.reservoirs, ...index.areas, ...index.sites, ...towns].map((row) => row.name);
  const town = towns.find((row) => row.name === "Millcreek" && names.filter((name) => name === row.name).length === 1)
    ?? towns.find((row) => names.filter((name) => name === row.name).length === 1);
  const area = index.areas.filter((row) => town.huc8.startsWith(row.code)
    && index.reservoirs.some((reservoir) => reservoir.huc8?.startsWith(row.code)))
    .sort((a, b) => b.level - a.level)[0];
  for (const viewport of VIEWPORTS) {
    const label = `Town search (${viewport.name})`;
    console.log(`\n=== ${label}`);
    const context = await browser.newContext({ viewport, colorScheme: viewport.name === "mobile" ? "dark" : "light" });
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(error.message));
    tab.on("console", (message) => {
      if (message.type() === "error" && !/font|favicon/i.test(message.text() + message.location().url)) errors.push(message.text());
    });
    try {
      await tab.goto(`${URL}methods.html?state=all`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await tab.locator("#place-search-trigger").click();
      await tab.getByRole("combobox", { name: "Find a place" }).fill(town.name);
      const option = tab.locator("#place-search-list .place-search-option").filter({ hasText: "Town or city" }).first();
      await option.waitFor({ state: "visible", timeout: 30000 });
      check((await option.innerText()).includes(`point in ${area.name}`), `${label}: result does not name the containing area`);
      check((await tab.locator("#town-search-note").innerText()).includes("do not show where a town gets water"), `${label}: missing water-supply limit`);
      check(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: horizontal overflow`);
      await checkAccessibility(tab, check, label);
      await tab.screenshot({ path: `screenshots/town-search-${viewport.name}.png` });
      await option.click();
      await tab.waitForURL((url) => url.searchParams.get("area") === area.code, { timeout: 30000 });
      check(new globalThis.URL(tab.url()).searchParams.get("state") === "all", `${label}: town link lost explicit all-state scope`);
      await tab.waitForFunction(() => window.__dashboardReady, null, { timeout: 90000 });
      check(await tab.locator("dialog.opening-splash[open]").count() === 0, `${label}: a chooser covers the town link`);
    } catch (error) { failures.push(`${label}: ${error.message}`); }
    finally {
      errors.forEach((error) => failures.push(`${label}: ${error}`));
      await context.close();
    }
  }
}

await checkTownSearch();


async function checkWeeklyDigest() {
  const ledger = JSON.parse(await readFile(path.join(REPO_ROOT, "data/weekly-digest.json"), "utf8"));
  const entry = ledger.entries.at(-1);
  if (!entry) { failures.push("Weekly digest: no saved entry to verify"); return; }
  const check = (condition, message) => { if (!condition) failures.push(message); };
  for (const viewport of [...VIEWPORTS, { name: "tiny-phone", width: 320, height: 640 }]) {
    const context = await newPageContext(browser, viewport);
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (error) => errors.push(error.message));
    tab.on("console", (message) => {
      const diagnostic = `${message.text()} ${message.location().url}`;
      if (message.type() === "error" && !/favicon/.test(diagnostic)) errors.push(diagnostic);
    });
    const label = `Weekly digest (${viewport.name})`;
    console.log(`\n=== ${label}`);
    try {
      await tab.goto(`${URL}weekly.html`, { waitUntil: "load", timeout: 60000 });
      const feeds = await tab.evaluate(async () => {
        const [atom, json] = await Promise.all([fetch("./feed.xml").then((r) => r.text()), fetch("./feed.json").then((r) => r.json())]);
        const xml = new DOMParser().parseFromString(atom, "application/xml");
        return { namespace: xml.documentElement.namespaceURI, invalid: xml.querySelectorAll("parsererror").length,
          entries: xml.getElementsByTagNameNS("http://www.w3.org/2005/Atom", "entry").length,
          caption: xml.getElementsByTagNameNS("http://www.w3.org/2005/Atom", "content")[0]?.textContent,
          json, wide: document.documentElement.scrollWidth > window.innerWidth + 1 };
      });
      check(!feeds.invalid && feeds.namespace === "http://www.w3.org/2005/Atom" && feeds.entries > 0,
        `${label}: Atom is not a readable feed`);
      check(feeds.json.version === "https://jsonfeed.org/version/1.1" && feeds.json.items[0].content_text === entry.caption
        && feeds.caption === entry.caption && !feeds.wide, `${label}: the feeds differ from the frozen entry`);
      await tab.getByRole("link", { name: entry.frame.name, exact: true }).click();
      await tab.waitForURL(new RegExp(`weekly-${entry.week}\\.html$`));
      check(await tab.locator("#weekly-caption").inputValue() === entry.caption, `${label}: the caption changed`);
      await tab.locator("#weekly-caption").focus();
      await tab.keyboard.press("Control+A");
      const selected = await tab.locator("#weekly-caption").evaluate((element) => element.selectionEnd - element.selectionStart);
      check(selected === entry.caption.length, `${label}: the caption cannot be selected to copy`);
      check(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${label}: the page scrolls sideways`);
      await checkAccessibility(tab, check, label);
      await tab.screenshot({ path: path.join(REPO_ROOT, `screenshots/weekly-${viewport.name}.png`) });
    } catch (error) { failures.push(`${label}: ${error.message}`); }
    for (const error of errors) failures.push(`${label}: ${error}`);
    await context.close();
  }
  const context = await newPageContext(browser, { width: 1200, height: 630 });
  const tab = await context.newPage();
  await tab.goto(`${URL}share/weekly-${entry.week}.frame.html`, { waitUntil: "load" });
  check(await tab.locator(".figure").innerText() === entry.frame.figure, "Weekly picture: wrong figure");
  check(await tab.evaluate(() => document.documentElement.scrollWidth <= 1200 && document.documentElement.scrollHeight <= 630),
    "Weekly picture: the frame does not fit 1200 by 630");
  await tab.screenshot({ path: path.join(REPO_ROOT, "screenshots/weekly-picture.png") });
  await context.close();
}

await checkWeeklyDigest();
await browser.close();
server.close();

if (hostedLayerOutages.length) {
  /* Said once, loudly, at the end: a run that could not reach Esri has
   * tested less than a run that could, and the difference must not be
   * something a reader has to infer from a quiet log. */
  console.warn(`\n${hostedLayerOutages.length} hosted layer request(s) failed ` +
    "during this run. Those layers are optional by design and are not " +
    "counted as failures, but map layer loading was not exercised.");
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`\nThe primary ArcGIS application rendered cleanly at ${VIEWPORTS.length} viewport sizes, ` +
  "kept local data when every basemap was refused, and never asked for credentials.");
