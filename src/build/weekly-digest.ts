import { execFile } from "node:child_process";
import { readFile, writeFile, rename, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { validateReservoirPayload } from "../data/validate";
import { validateSnowpackPayload } from "../data/snow-validate";
import { validateDroughtCoverage } from "../data/drought-validate";
import { appendDigest, correctSnow, digestEntry, validateDigestLedger, weekOf, type WeeklyDigestLedger } from "../weekly-digest-model";

function localDay(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (key: string): string => parts.find((value) => value.type === key)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

async function writeLedger(path: string, ledger: WeeklyDigestLedger): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(ledger, null, 2) + "\n", "utf8");
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/**
 * Restate saved snow figures by ADR-176, each from the `snowpack.json` in the
 * commit that saved its week. Needs the full git history, so it runs by hand.
 */
export async function correctWeeklySnow(root: string,
  options: { output?: string; corrected?: string } = {}): Promise<string> {
  const corrected = options.corrected ?? new Date().toISOString();
  const path = resolve(root, "data/weekly-digest.json");
  const ledger = validateDigestLedger(JSON.parse(await readFile(path, "utf8")));
  const git = async (...args: string[]): Promise<string> =>
    (await promisify(execFile)("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
  const entries = [];
  for (const entry of ledger.entries) {
    if (entry.sourceDates.snow === null) { entries.push(entry); continue; }
    const commits = await git("log", "--reverse", "--format=%H", `-S"week": "${entry.week}"`, "--", "data/weekly-digest.json");
    const commit = commits.split("\n")[0];
    if (!commit) throw new Error(`No commit saved week ${entry.week}`);
    entries.push(correctSnow(entry, validateSnowpackPayload(JSON.parse(await git("show", `${commit}:snowpack.json`))), corrected));
  }
  const weeks = entries.filter((entry, index) => entry !== ledger.entries[index]).map((entry) => entry.week);
  if (weeks.length === 0) return "No saved snow figure needs a correction";
  await writeLedger(options.output ?? path, validateDigestLedger({ ...ledger, entries }));
  return `Corrected the snow figures of ${weeks.join(", ")}`;
}

export async function writeWeeklyDigest(root: string,
  options: { output?: string; published?: string } = {}): Promise<string> {
  const published = options.published ?? new Date().toISOString();
  const day = localDay(new Date(published));
  const path = options.output ?? resolve(root, "data/weekly-digest.json");
  let ledger: WeeklyDigestLedger;
  try { ledger = validateDigestLedger(JSON.parse(await readFile(path, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    ledger = { schema_version: 1, entries: [] };
  }
  if (ledger.entries.some((entry) => entry.week === weekOf(day))) {
    return `Weekly digest already captured for this week; ${ledger.entries.length} entries unchanged`;
  }
  async function json(file: string): Promise<unknown> { return JSON.parse(await readFile(resolve(root, file), "utf8")); }
  async function optional<T>(file: string, validate: (value: unknown) => T): Promise<T | null> {
    try { return validate(await json(file)); }
    catch { console.warn(`Weekly digest: ${file} is unavailable; its section will say so`); return null; }
  }
  const payload = validateReservoirPayload(await json("reservoirs.json"));
  const [snow, drought] = await Promise.all([
    optional("snowpack.json", validateSnowpackPayload),
    optional("data/drought/usdm-huc6.json", validateDroughtCoverage)
  ]);
  const next = appendDigest(ledger, digestEntry(payload, snow, drought, day, published));
  if (next === ledger) return `Weekly digest already captured for this week; ${ledger.entries.length} entries unchanged`;
  await writeLedger(path, next);
  return `Captured weekly digest ${next.entries.at(-1)!.week}; ${next.entries.length} frozen entries`;
}
