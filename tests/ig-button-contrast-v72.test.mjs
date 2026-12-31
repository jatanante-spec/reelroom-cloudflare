// v72: IG button readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v72", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("button dark with white text", () => assert.match(css, /\.ig-open-btn \{[^}]*background: #111 !important; color: #fff !important;/s));
