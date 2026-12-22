import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { SITE_ADDRESS } from "../reservoir-share-model";
import { validateDigestLedger, type WeeklyDigestEntry, type WeeklyDigestLedger } from "../weekly-digest-model";
import { formatDate } from "../viz/format";
import { escapeHtml as escape, shareFrameDocument } from "./share-frame";

const BASE = `https://${SITE_ADDRESS}`;
const TITLE = "Western Water Dashboard weekly figures";
const FEED_LIMIT = 52;
const slug = (entry: WeeklyDigestEntry): string => `weekly-${entry.week}`;
const updated = (entry: WeeklyDigestEntry): string => entry.corrected ?? entry.published;
const address = (entry: WeeklyDigestEntry): string => `${BASE}/share/${slug(entry)}.html`;

export function weeklyFeeds(ledger: WeeklyDigestLedger): { atom: string; json: string } {
  validateDigestLedger(ledger);
  const newest = [...ledger.entries].reverse().slice(0, FEED_LIMIT);
  const json = JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: TITLE,
    home_page_url: `${BASE}/weekly.html`, feed_url: `${BASE}/feed.json`, language: "en-US",
    description: "Saved weekly storage, mountain snow and drought figures, with their dates and reporting coverage.",
    authors: [{ name: "Western Water Dashboard", url: BASE }],
    items: newest.map((entry) => ({ id: address(entry), url: address(entry), title: entry.frame.name,
      content_text: entry.caption, date_published: entry.published,
      ...(entry.corrected ? { date_modified: entry.corrected } : {}),
      image: `${BASE}/share/${slug(entry)}.png` })) }, null, 2) + "\n";
  const atom = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
<id>${BASE}/feed.xml</id><title>${escape(TITLE)}</title>
<updated>${newest.map(updated).sort().at(-1) ?? "1970-01-01T00:00:00.000Z"}</updated>
<link rel="self" type="application/atom+xml" href="${BASE}/feed.xml"/>
<link rel="alternate" type="text/html" href="${BASE}/weekly.html"/>
<author><name>Western Water Dashboard</name><uri>${BASE}</uri></author>
${newest.map((entry) => `<entry><id>${address(entry)}</id><title>${escape(entry.frame.name)}</title>
<published>${entry.published}</published><updated>${updated(entry)}</updated>
<link rel="alternate" type="text/html" href="${address(entry)}"/>
<link rel="enclosure" type="image/png" href="${BASE}/share/${slug(entry)}.png"/>
<content type="text">${escape(entry.caption)}</content></entry>`).join("\n")}
</feed>\n`;
  return { atom, json };
}

/* The bar's pages in the bar's words (`src/ui/page-header.ts`, which a build
 * script cannot import: it loads the components). These pages are the whole
 * region, so each link says so instead of asking for a place. */
export const WEEKLY_PAGE_LINKS = [
  ["", "Storage map"], ["overview.html", "Storage charts"], ["precipitation.html", "Precipitation"],
  ["snow.html", "Snowpack"], ["drought.html", "Drought"], ["rivers.html", "River flow"],
  ["lakes.html", "Lakes"], ["methods.html", "Methods"]
] as const;

function siteHeader(root: string): string {
  return `<header><a class="brand" href="${root}?state=all"><img src="${root}favicon.svg" alt="" width="36" height="36"/>Western Water Dashboard</a>
<nav aria-label="Pages">${WEEKLY_PAGE_LINKS.map(([page, text]) =>
    `<a href="${root}${page}?state=all">${text}</a>`).join("")}</nav></header>`;
}

/* The site's own face and its two palettes (`src/styles/app.css`). These pages
 * carry no script, so the reader's system chooses light or dark. */
const styles = (root: string): string => `@font-face{font-family:"Atkinson Hyperlegible Next";font-weight:200 800;font-display:swap;src:url("${root}fonts/atkinson-hyperlegible-next/latin-wght-normal.woff2") format("woff2")}
:root{color-scheme:light dark;--accent:#356b6f;--border:#d4c5b2;--muted:#655f55;--surface:#f3eee6;--raised:#fffaf2;--text:#2f342f}
@media (prefers-color-scheme:dark){:root{--accent:#86b9b5;--border:#5f5a50;--muted:#c9c0b2;--surface:#242723;--raised:#30332e;--text:#f5efe5}}
body{margin:0;background:var(--surface);color:var(--text);font-family:"Atkinson Hyperlegible Next","Avenir Next",Avenir,"Segoe UI",sans-serif;font-size:1rem;line-height:1.6}
a{color:var(--accent)}a:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem 1.5rem;padding:.5rem 1.25rem;background:var(--raised);border-block-end:1px solid var(--border)}
header a{color:var(--text);text-decoration:none}header nav a:hover{text-decoration:underline}
.brand{display:flex;align-items:center;gap:.6rem;font-weight:700;font-size:1.1rem}
main{max-width:48rem;margin:auto;padding:2rem 1.25rem}h1{font-size:2rem;line-height:1.2}h2{font-size:1.25rem;margin-block-start:2rem}
nav{display:flex;gap:0 1.25rem;flex-wrap:wrap}nav a{padding-block:.75rem}
.weeks{padding:0;list-style:none}.weeks li{padding-block:1rem;border-block-start:1px solid var(--border)}.weeks p{margin:0;color:var(--muted)}
.weeks a{font-weight:700}.weeks .figure{color:var(--text);font-size:1.25rem;font-weight:700}
textarea{box-sizing:border-box;width:100%;font:inherit;min-height:18rem;padding:.75rem;background:var(--raised);color:var(--text);border:1px solid var(--muted)}time{color:var(--muted)}`;

function document(title: string, body: string, path: string, policy: string, preview?: WeeklyDigestEntry): string {
  const root = path.startsWith("share/") ? "../" : "./";
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta http-equiv="Content-Security-Policy" content="${escape(policy)}"/>
<title>${escape(title)} — Western Water Dashboard</title>
<link rel="canonical" href="${BASE}/${path}"/>
<link rel="icon" type="image/svg+xml" href="${root}favicon.svg"/>
<link rel="apple-touch-icon" href="${root}brand/mark-512.png"/>
<link rel="alternate" type="application/atom+xml" title="Weekly figures" href="${BASE}/feed.xml"/>
<link rel="alternate" type="application/feed+json" title="Weekly figures" href="${BASE}/feed.json"/>
${preview ? `<meta property="og:type" content="article"/><meta property="og:title" content="${escape(title)}"/>
<meta property="og:description" content="${escape(preview.scope)}"/>
<meta property="og:url" content="${address(preview)}"/>
<meta property="og:image" content="${BASE}/share/${slug(preview)}.png"/>
<meta property="og:image:width" content="1200"/><meta property="og:image:height" content="630"/>
<meta property="og:image:alt" content="${escape(`${title}: ${preview.frame.figure}; net storage change over seven days.`)}"/>
<meta name="twitter:card" content="summary_large_image"/>` : ""}
<style>${styles(root)}</style>
</head><body>${siteHeader(root)}<main>${body}</main></body></html>\n`;
}

export function weeklyPage(entry: WeeklyDigestEntry, policy: string): string {
  const body = `<nav aria-label="Weekly summary links"><a href="../weekly.html">All weekly summaries</a><a href="../overview.html?state=all">Current storage charts</a></nav>
<h1>${escape(entry.frame.name)}</h1><p><time datetime="${entry.published}">Captured ${formatDate(entry.published.slice(0, 10))} (UTC).</time></p>
<p>This is a saved weekly summary. It is not updated when a source revises a reading. The live dashboard can show newer values.</p>
<p>${escape(entry.scope)}</p>
${entry.notes.map((note) => `<p>${escape(note)}</p>`).join("")}
${entry.sections.map((section) => `<section><h2>${escape(section.heading)}</h2>${section.lines.map((line) => `<p>${escape(line)}</p>`).join("")}</section>`).join("")}
<section aria-labelledby="weekly-caption-heading"><h2 id="weekly-caption-heading">Caption to copy</h2>
<p>Select the caption and copy it. It includes the reading dates, coverage and sources.</p>
<label for="weekly-caption">Weekly caption</label><textarea id="weekly-caption" readonly>${escape(entry.caption)}</textarea>
<p><a href="${slug(entry)}.png" download>Download the picture</a></p></section>`;
  return document(entry.frame.name, body, `share/${slug(entry)}.html`, policy, entry);
}

/** Every saved week, newest first, each with the figure its picture shows. */
export function weeklyIndex(ledger: WeeklyDigestLedger, policy: string): string {
  const weeks = [...ledger.entries].reverse().map((entry) =>
    `<li><a href="share/${slug(entry)}.html">${escape(entry.frame.name)}</a><p class="figure">${escape(entry.frame.figure)}</p>${
      [entry.frame.stored, ...entry.frame.lines].filter(Boolean).map((line) => `<p>${escape(line!)}</p>`).join("")}${
      entry.corrected ? `<p>Snow figures corrected on ${formatDate(entry.corrected.slice(0, 10))}. The week's page gives the first figures.</p>` : ""}</li>`).join("");
  return document("Weekly summaries",
    `<nav aria-label="Weekly summary links"><a href="overview.html?state=all">Current storage charts</a><a href="feed.xml">Atom feed</a><a href="feed.json">JSON feed</a></nav>
<h1>Weekly summaries</h1><p>Saved figures for the whole West, with their dates and reporting coverage. Nothing is posted automatically.</p>
${weeks ? `<ol class="weeks" role="list">${weeks}</ol>` : "<p>No weekly summary has been captured yet.</p>"}`, "weekly.html", policy);
}

export async function writeWeeklyPages(root: string, outDir: string, policy: string): Promise<{
  file: string; name: string; frame: string; kind: "weekly"
}[]> {
  let ledger: WeeklyDigestLedger;
  try { ledger = validateDigestLedger(JSON.parse(await readFile(resolve(root, "data/weekly-digest.json"), "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    ledger = { schema_version: 1, entries: [] };
  }
  const feeds = weeklyFeeds(ledger);
  await writeFile(resolve(outDir, "feed.xml"), feeds.atom);
  await writeFile(resolve(outDir, "feed.json"), feeds.json);
  await writeFile(resolve(outDir, "weekly.html"), weeklyIndex(ledger, policy));
  const folder = resolve(outDir, "share");
  await mkdir(folder, { recursive: true });
  for (const entry of ledger.entries) {
    await writeFile(resolve(folder, `${slug(entry)}.html`), weeklyPage(entry, policy));
    await writeFile(resolve(folder, `${slug(entry)}.frame.html`), shareFrameDocument(entry.frame, policy, "weekly"));
    await copyFile(resolve(root, "public/share/fallback.png"), resolve(folder, `${slug(entry)}.png`));
  }
  return [...ledger.entries].reverse().map((entry) => ({ file: slug(entry), name: entry.frame.name,
    frame: `share/${slug(entry)}.frame.html`, kind: "weekly" }));
}
