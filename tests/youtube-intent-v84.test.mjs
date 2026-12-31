import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("v84 intent not vnd", () => { assert.match(appjs, /REELROOM_VERSION = "v100"/); assert.doesNotMatch(appjs, /return "vnd\.youtube/); });
