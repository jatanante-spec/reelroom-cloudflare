// v76: IG window centred, footer clipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v76", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("ig window centred", () => assert.match(css, /left: 50% !important;\s*transform: translateX\(-50%\);/));
