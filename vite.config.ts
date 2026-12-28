import { readFileSync } from "node:fs";
import { copyFile, cp, mkdir, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
// From vitest/config rather than vite: it is the same defineConfig with the
// `test` block added to the type. Vite's own does not know that key exists.
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { writeSharePages } from "./src/build/share-pages";
import { readSnowSummary, writeSnowSummary } from "./src/build/snow-summary";

const root = process.cwd();
const outDir = resolve(root, "dist");

/* What the build publishes, in one list: the pages it builds, the runtime
 * data it copies to dist/ and dist/data/, and the API aliases. The deploy
 * checks dist/ against the same file (scripts/check-dist.mjs). The later
 * additions each have a record: the story page ADR-128, reservoir levels
 * ADR-135, precipitation ADR-125, snow history ADR-165, soil moisture
 * ADR-142, river flow ADR-136, and the day-by-day histories ADR-146. */
const published = JSON.parse(
  readFileSync(resolve(root, "scripts", "published-files.json"), "utf8")) as {
  pages: string[]; runtime_data: string[]; api_aliases: string[];
};

function preserveRuntimeDataAndRedirects(): Plugin {
  return {
    name: "preserve-runtime-data-and-retired-route-redirects",
    apply: "build",
    async closeBundle() {
      await mkdir(resolve(outDir, "data"), { recursive: true });
      await mkdir(resolve(outDir, "api"), { recursive: true });
      await mkdir(resolve(outDir, "legacy"), { recursive: true });
      await mkdir(resolve(outDir, "maplibre"), { recursive: true });
      // Every drought file the pages fetch, and not the one they do not.
      // `usdm-previous.geojson` is last week's polygons, kept so a change
      // between two weeks can be measured from shapes rather than from basin
      // shares. Nothing fetches it, and it is about two megabytes: publishing
      // it would put that in every deploy for nobody, which is the same
      // reason no boundary polygon is here (ADR-048).
      await cp(resolve(root, "data", "drought"), resolve(outDir, "data", "drought"),
        {
          recursive: true,
          filter: (source) => !source.endsWith("usdm-previous.geojson")
        });
      await cp(resolve(root, "data", "assistant"), resolve(outDir, "data", "assistant"),
        { recursive: true });
      // Each finished snow season, frozen (ADR-121). Fetched only when a
      // reader asks for that season or the season chart sets it beside this
      // one, never on first paint.
      await cp(resolve(root, "data", "snow"), resolve(outDir, "data", "snow"),
        { recursive: true });
      await cp(resolve(root, "data", "storage-history"), resolve(outDir, "data", "storage-history"),
        { recursive: true });

      // Boundary GeoJSON joins the runtime data for the same reason as the
      // other files: it is fetched, never imported. It is also what lets the pages
      // stop querying the USGS service on every load -- a page that draws
      // its own committed boundaries cannot disagree with the assignments in
      // reservoirs.json, and cannot go blank when that service is down.
      // `reference.json` is the capacity table and the geography in one
      // versioned payload (ADR-018), and it is what the typed stack fetches.
      //
      // No boundary polygon file is here and that is deliberate (ADR-048).
      // `data/watersheds/west-huc6.geojson` is the drawn scope the pipeline
      // assigns and measures against and `huc6.geojson` the roster scope the
      // map opens on (ADR-063); `data/watersheds/west-huc2.geojson` is the
      // region scope registered so `reference.json` can publish the five
      // region names (OPENING-SCOPE-AND-THE-WESTERN-ROSTER.md, decision D3).
      // All three stay committed -- but no page has fetched a polygon file
      // since the outlines became the hosted layer's, and publishing one put
      // megabytes in every deploy, twice, for nobody. It is reviewable in the repository
      // like `normals.json`, which is the same arrangement for the same
      // reason. The Utah state boundary joined them under ADR-067: no map
      // draws a mask from it any more, so the reviewed polygon stays
      // committed for Python's point-in-state classification and stops
      // being copied here.
      for (const file of published.runtime_data) {
        await copyFile(resolve(root, file), resolve(outDir, file));
        await copyFile(resolve(root, file), resolve(outDir, "data", file));
      }
      // Stable public API aliases. These are second copies of the same
      // runtime files, never imports and never a second source of truth.
      for (const file of published.api_aliases) {
        await copyFile(resolve(root, file), resolve(outDir, "api", file));
      }
      await copyFile(resolve(root, "legacy", "index.html"),
        resolve(outDir, "legacy", "index.html"));
      await copyFile(resolve(root, "maplibre", "index.html"),
        resolve(outDir, "maplibre", "index.html"));

      // public/photos/ is copied whole. Only the photographs are published:
      // not its README, and not an `exiftool` `*_original` backup that still
      // carries the fields the procedure strips.
      const photos = resolve(outDir, "photos");
      for (const name of await readdir(photos).catch(() => [])) {
        if (!name.endsWith(".jpg")) await rm(resolve(photos, name), { recursive: true });
      }
      await writeSharePages(root, outDir);
      await writeSnowSummary(root, outDir);
    }
  };
}

/** The build writes this file into dist/; the development server has no
 * dist/, so it makes the same file when the front page asks (ADR-182). */
function serveSnowSummary(): Plugin {
  return {
    name: "serve-snow-summary",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/data/snow-summary.json", (_request, response) => {
        void readSnowSummary(root).then((summary) => {
          response.setHeader("Content-Type", "application/json");
          response.end(JSON.stringify(summary));
        });
      });
    }
  };
}

export default defineConfig({
  base: "./",
  // Agent worktrees are checkouts of this repository inside this repository,
  // so an unqualified test glob collects every copy of every test file and
  // reports five times the real count -- passing, and meaningless.
  test: {
    // .atlas and .agents are gitignored local skill installs that carry their
    // own test files; CI never sees them, but a local run would collect them.
    exclude: ["**/node_modules/**", "**/dist/**", ".claude/**", ".atlas/**", ".agents/**"],
    // The roster tests walk every published reservoir: about 2 s each on an
    // idle laptop, past the 5 s default when the machine is loaded (measured
    // 6.2 s at a load average of 40 on 2026-10-24). They test correctness,
    // not speed, so a timeout there is noise that can redden a build.
    testTimeout: 20000
  },
  build: {
    outDir,
    emptyOutDir: true,
    /* Calcite 5.2 defines its color tokens with CSS `light-dark(...)`. Vite's
     * default CSS target asks LightningCSS to polyfill `light-dark(...)` with
     * `--lightningcss-light`/`--lightningcss-dark` toggles, which are omitted
     * across separate stylesheets so every token degrades to two concatenated
     * colours (e.g. `#0000#fff0`, invalid CSS). ArcGIS Maps SDK 5.2 already
     * requires evergreen browsers where `light-dark()` is native. */
    cssTarget: ["chrome123", "edge123", "firefox120", "safari17.5"],
    rollupOptions: {
      input: Object.fromEntries(published.pages
        .map((page) => [page.replace(/\.html$/, ""), resolve(root, page)]))
    }
  },
  plugins: [preserveRuntimeDataAndRedirects(), serveSnowSummary()]
});
