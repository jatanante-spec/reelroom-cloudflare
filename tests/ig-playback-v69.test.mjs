// v69: Instagram direct video attempt + honest fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { extractInstagramStream } from "../lib/api-core.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v69", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("extracts video_url", () => {
  const r = extractInstagramStream('{"video_url":"https:\\/\\/cdn.example\\/v.mp4?a=1\\u0026b=2"}');
  assert.equal(r.url, "https://cdn.example/v.mp4?a=1&b=2");
});
test("no stream returns null", () => assert.equal(extractInstagramStream("<html></html>"), null));
test("honest fallback button exists", () => assert.match(appjs, /Open in Instagram/));
