import { createServer } from "vite";
import { parseArgs } from "node:util";
import { resolve } from "node:path";

const { values } = parseArgs({ options: {
  output: { type: "string" }, "correct-snow": { type: "boolean" } } });
const server = await createServer({ configFile: false, logLevel: "error", appType: "custom",
  server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
try {
  const { correctWeeklySnow, writeWeeklyDigest } = await server.ssrLoadModule("/src/build/weekly-digest.ts");
  const write = values["correct-snow"] ? correctWeeklySnow : writeWeeklyDigest;
  const result = await write(process.cwd(), values.output ? { output: resolve(values.output) } : {});
  console.log(result);
} finally {
  await server.close();
}
