import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("v80 app intent", () => { assert.match(appjs, /REELROOM_VERSION = "v100"/); assert.match(appjs, /com\.google\.android\.youtube/); assert.match(appjs, /browser_fallback_url/); });
