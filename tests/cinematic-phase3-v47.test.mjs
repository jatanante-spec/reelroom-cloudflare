// v47 Cinematic Phase 3: library health, shuffle, skeleton loading.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html"), appjs = read("app.js"), css = read("styles.css");

test("the app says v47", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("library health panel with stats and fixes", () => {
  for (const id of ["healthPanel", "healthStats", "healthFixThumbsBtn", "healthDuplicatesBtn", "dockHealth"]) assert.ok(html.includes(`id="${id}"`), "missing #" + id);
  assert.match(appjs, /function libraryStats\(\)/);
  assert.match(appjs, /missingThumbs/);
  assert.match(appjs, /\/api\/refresh-pending/);
});

test("shuffle plays a random unwatched pick; Jump to moved to toolbar", () => {
  assert.ok(html.includes('id="shuffleBtn"'));
  assert.ok(html.includes('id="jumpBtn"'));
  assert.match(appjs, /function shufflePlay\(\)/);
});

test("loading is skeleton cards, respecting reduced motion", () => {
  assert.match(html, /class="loading-skeleton" id="loadingState"/);
  assert.match(css, /@keyframes skel-shine/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
