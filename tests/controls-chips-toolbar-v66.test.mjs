// v66: controls reachable, chips visible, toolbar wraps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v66", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("toolbar wraps, chips own row", () => {
  assert.match(css, /\.toolbar \{ flex-wrap: wrap;/);
  assert.match(css, /\.chips-wrap \{ flex: 1 1 100%;/);
});
test("close stays reachable when idle", () => assert.match(css, /\.player-shell\.fs-idle \.fs-exit \{[^}]*pointer-events: auto !important;/s));
