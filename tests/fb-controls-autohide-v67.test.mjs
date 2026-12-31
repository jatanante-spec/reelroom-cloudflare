// v67: slower auto-hide, chrome above embeds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v67", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("auto-hide is 7s", () => assert.match(appjs, /setTimeout\(hideFsControls, 7000\)/));
test("chrome layers above embeds", () => assert.match(css, /\.player-shell \.fs-bar \{ z-index: 70; \}/));
