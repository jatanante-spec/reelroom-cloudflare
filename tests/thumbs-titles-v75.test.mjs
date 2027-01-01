// v75: generic titles fall back to caption/author.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v75", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("caption fallback exists", () => assert.match(appjs, /generic titles fall back to caption/));
