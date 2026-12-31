import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");

// 2026-12-31 daily scan: a transient "Request failed (503)" toast appeared
// while Home shelves reshuffled — a background metadata/thumbnail reload
// failed and loadItems toasted it, and renderHome rebuilt the random
// For You shelf on every render.
test("v93 background reloads are silent and report failure to callers", () => {
  assert.match(appjs, /REELROOM_VERSION = "v100"/);
  assert.match(appjs, /async function loadItems\(opts = \{\}\)/);
  assert.match(appjs, /const silent = !!opts\.silent && state\.items\.length > 0;/);
  assert.match(appjs, /if \(state\.items\.length && !silent\) toast\(e\.message\);/);
  // Both background callers use silent mode and back off on failure.
  assert.match(appjs, /if \(!\(await loadItems\(\{ silent: true \}\)\)\) scheduleFacebookThumbnails\(5 \* 60000\);/);
  assert.match(appjs, /if \(!\(await loadItems\(\{ silent: true \}\)\)\) failed = true;/);
  // First/user-initiated load still surfaces an error state.
  assert.match(appjs, /else if \(!state\.items\.length\) state\.loadError = e\.message/);
});

test("v93 For You home shelf picks are stable for the session", () => {
  assert.match(appjs, /homeForYouIds: null/);
  assert.match(appjs, /let shelfIds = \(state\.homeForYouIds \|\| \[\]\)\.filter/);
  assert.match(appjs, /state\.homeForYouIds = shelfIds;/);
  // The old every-render rebuild is gone from renderHome.
  assert.doesNotMatch(appjs, /const forYou = buildForYou\("mix"\)\.slice\(0, 10\)/);
});
