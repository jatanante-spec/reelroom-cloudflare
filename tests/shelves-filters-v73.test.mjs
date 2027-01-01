// v73: Continue Watching respects filters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v73", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("continue shelf hidden while filtering", () => assert.match(appjs, /sec\.hidden = items\.length === 0 \|\| !!filtering;/));
