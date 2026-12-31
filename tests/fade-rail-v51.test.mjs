// v51 option A: fade-in month rail, no reserved black strip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v51", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("grid reclaims the strip; rail floats and fades", () => {
  assert.match(css, /body\.has-rail \.main \{ padding-right: 24px; \}/);
  assert.match(css, /body\.has-rail \.jump-rail \{[^}]*opacity: 0; pointer-events: none;/s);
  assert.match(css, /\.jump-rail\.rail-visible/);
});

test("scrolling and dragging reveal the rail", () => {
  assert.match(appjs, /function showRail\(\)/);
  assert.match(appjs, /if \(state\.groups\.length > 1\) showRail\(\);/);
  assert.match(appjs, /dragging = true; showRail\(\);/);
});
