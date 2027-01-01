import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("v79 selected solid white", () => { assert.match(appjs, /REELROOM_VERSION = "v100"/); assert.match(css, /\.org-pick\.on \{ background:#fff !important;/); });
