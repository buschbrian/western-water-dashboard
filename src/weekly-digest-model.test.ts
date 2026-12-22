import { describe, expect, it } from "vitest";
import { readPayload, readSnowpackSeasonFixture } from "./data/payload-fixture";
import { weeklyScopeText, weeklySummary, type WeeklySnow } from "./weekly-model";
import { describeWeek } from "./viz/weekly-summary";
import { appendDigest, correctSnow, digestEntry, snowFrameLine, validateDigestLedger, weekOf } from "./weekly-digest-model";
import { existsSync } from "node:fs";
import { WEEKLY_PAGE_LINKS, weeklyFeeds, weeklyIndex, weeklyPage } from "./build/weekly-pages";
import { weeklyReadingNotes } from "./state/figures-text";
import { formatDate } from "./viz/format";

const payload = readPayload();
const snow = readSnowpackSeasonFixture();
const captured = "2026-11-11T16:00:00.000Z";
const entry = () => digestEntry(payload, snow, null, "2026-11-11", captured);

describe("frozen weekly digests", () => {
  it("uses the existing weekly models and preserves their scope and dates", () => {
    const saved = entry();
    expect(saved.sections).toEqual(describeWeek(weeklySummary(payload.reservoirs, snow, null)));
    expect(saved.scope).toBe(weeklyScopeText(payload.reservoirs, payload.reservoirs));
    expect(saved.sourceDates).toEqual({ storage: payload.generated_at, snow: snow.as_of, drought: null });
    expect(saved.notes).toEqual(expect.arrayContaining(weeklyReadingNotes(payload.reservoirs)));
    expect(saved.caption.match(/buschbrian\.github\.io\/western-water-dashboard/g)).toHaveLength(1);
    expect(saved.caption).toContain("Drought measurements were unavailable.");
  });
  it("titles an entry by its newest reading and never shows a snow percent the caption refuses", () => {
    const saved = entry();
    expect(saved.frame.name).toBe(`Week ending ${formatDate(weeklySummary(payload.reservoirs, snow, null).through)}`);
    const base: WeeklySnow = { comparable: false, day: "2026-11-09", previousDay: "2026-11-02",
      percentNow: 54.6, percentBefore: null, reporting: 40 };
    expect(snowFrameLine(base)).toBe("Snow: no comparison with normal is available.");
    expect(snowFrameLine({ ...base, comparable: true, percentBefore: 50 }))
      .toBe("Snow: 54.6% of normal on Nov 9, 2026.");
  });
  it("keys a week by its Monday across year and leap-day boundaries", () => {
    expect(weekOf("2027-01-01")).toBe("2026-12-28");
    expect(weekOf("2028-02-29")).toBe("2028-02-28");
    expect(() => weekOf("2026-02-30")).toThrow();
  });
  it("does not rewrite an earlier entry when a source or model changes", () => {
    const first = appendDigest({ schema_version: 1, entries: [] }, entry());
    const before = JSON.stringify(first);
    const replacement = { ...entry(), caption: "A revised source changed this text." };
    expect(appendDigest(first, replacement)).toBe(first);
    expect(JSON.stringify(first)).toBe(before);
    const next = { ...entry(), week: "2026-11-16", published: "2026-11-16T16:00:00.000Z" };
    const extended = appendDigest(first, next);
    expect(extended.entries[0]).toEqual(first.entries[0]);
    expect(extended.entries).toHaveLength(2);
    expect(() => validateDigestLedger({ ...extended, entries: [...extended.entries].reverse() })).toThrow();
  });
  it("announces a snow correction, keeps the first figures and changes nothing else", () => {
    const right = entry();
    const index = right.sections.findIndex((section) => section.heading.startsWith("Mountain snow"));
    const line = right.sections[index]!.lines[0]!;
    const wrongLine = "Snow gained ground against normal: 1.0% of normal on an earlier day.";
    const wrong = { ...right,
      sections: right.sections.map((section, at) => at === index
        ? { heading: "Mountain snow, whole region — 3 reporting sites", lines: [wrongLine, ...section.lines.slice(1)] } : section),
      caption: right.caption.replace(right.sections[index]!.heading, "Mountain snow, whole region — 3 reporting sites").replace(line, wrongLine) };
    const corrected = "2026-12-15T21:00:00.000Z";
    const fixed = correctSnow(wrong, snow, corrected);
    const note = fixed.notes.at(-1)!;
    expect(note).toContain("Corrected on Dec 15, 2026.");
    expect(note).toContain(wrongLine);
    expect(fixed.sections).toEqual(right.sections);
    expect(fixed.frame).toEqual(right.frame);
    expect(fixed.caption.replace(`${note}\n\n`, "")).toBe(right.caption);
    expect({ ...fixed, notes: right.notes, caption: right.caption, corrected: undefined }).toEqual({ ...right, corrected: undefined });
    // A second run, or a week already right, changes nothing.
    expect(correctSnow(fixed, snow, "2026-12-16T21:00:00.000Z")).toBe(fixed);
    expect(correctSnow(right, snow, corrected)).toBe(right);
    expect(() => correctSnow(wrong, { ...snow, as_of: "2020-01-01" }, corrected)).toThrow();

    const ledger = validateDigestLedger({ schema_version: 1, entries: [fixed] });
    expect(() => validateDigestLedger({ schema_version: 1, entries: [{ ...fixed, corrected: "soon" }] })).toThrow();
    const feeds = weeklyFeeds(ledger);
    expect(feeds.atom).toContain(`<published>${captured}</published><updated>${corrected}</updated>`);
    expect(JSON.parse(feeds.json).items[0]).toMatchObject({ date_published: captured, date_modified: corrected });
    expect(weeklyPage(fixed, "default-src 'self'")).toContain("Corrected on Dec 15, 2026.");
  });
  it("keeps permanent item identities and escapes caption text in XML and HTML", () => {
    const saved = { ...entry(), caption: "A & B <water> </textarea><script>bad()</script>" };
    const feeds = weeklyFeeds({ schema_version: 1, entries: [saved] });
    const json = JSON.parse(feeds.json);
    expect(json.items[0].id).toBe(json.items[0].url);
    expect(json.items[0].content_text).toBe(saved.caption);
    expect(feeds.atom).toContain("A &amp; B &lt;water&gt;");
    expect(feeds.atom).not.toContain("<script>");
    const html = weeklyPage(saved, "default-src 'self'; style-src 'unsafe-inline'");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;/textarea&gt;");
    expect(html).toContain("weekly-2026-11-09.png");
  });
  it("carries the site's header, face and mark at both depths, with links that exist", () => {
    const saved = entry();
    const policy = "default-src 'self'";
    for (const [root, html] of [["./", weeklyIndex({ schema_version: 1, entries: [saved] }, policy)],
      ["../", weeklyPage(saved, policy)]] as const) {
      expect(html).toContain(`<a class="brand" href="${root}?state=all">`);
      for (const [page, text] of WEEKLY_PAGE_LINKS) {
        expect(html).toContain(`<a href="${root}${page}?state=all">${text}</a>`);
        expect(existsSync(page || "index.html"), page).toBe(true);
      }
      for (const asset of ["favicon.svg", "fonts/atkinson-hyperlegible-next/latin-wght-normal.woff2"]) {
        expect(html).toContain(`"${root}${asset}"`);
        expect(existsSync(`public/${asset}`), asset).toBe(true);
      }
      expect(html).not.toMatch(/Arial|<script/);
    }
  });
  it("lists each saved week with the figure its picture shows", () => {
    const saved = entry();
    const html = weeklyIndex({ schema_version: 1, entries: [saved] }, "default-src 'self'");
    expect(html).toContain(`share/weekly-${saved.week}.html`);
    expect(html).toContain(`<p class="figure">${saved.frame.figure}</p>`);
    expect(html).not.toContain("corrected on");
    /* A corrected figure says so wherever it is shown (ADR-176). */
    expect(weeklyIndex({ schema_version: 1, entries: [{ ...saved, corrected: "2026-12-15T20:38:49.080Z" }] },
      "default-src 'self'")).toContain("Snow figures corrected on Dec 15, 2026.");
    expect(weeklyIndex({ schema_version: 1, entries: [] }, "default-src 'self'"))
      .toContain("No weekly summary has been captured yet.");
  });
  it("bounds the feed to 52 weeks without changing the saved ledger", () => {
    const template = entry();
    const entries = Array.from({ length: 55 }, (_, i) => {
      const week = new Date(Date.parse("2025-01-06") + i * 7 * 86400000).toISOString().slice(0, 10);
      return { ...template, week, published: `${week}T16:00:00.000Z` };
    });
    const ledger = { schema_version: 1 as const, entries };
    const before = JSON.stringify(ledger);
    const feed = JSON.parse(weeklyFeeds(ledger).json);
    expect(feed.items).toHaveLength(52);
    expect(feed.items[0].url).toContain(entries.at(-1)!.week);
    expect(feed.items[51].url).toContain(entries[3]!.week);
    expect(JSON.stringify(ledger)).toBe(before);
  });
});
