// v46 Cinematic Phase 2: search hub + grid/list toggle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html"), appjs = read("app.js"), css = read("styles.css");

test("the app says v46", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("search hub: recent searches, quick filters, collections", () => {
  for (const id of ["searchHub", "hubRecent", "hubFilters", "hubCollections"]) assert.ok(html.includes(`id="${id}"`), "missing #" + id);
  for (const kind of ["unwatched", "favorites", "posts", "month"]) assert.ok(html.includes(`data-hub="${kind}"`), "missing filter " + kind);
  assert.match(appjs, /function renderSearchHub\(signedOut\)/);
  assert.match(appjs, /function rememberSearch\(q\)/);
  assert.match(appjs, /state\.mediaFilter === "posts"/);
  assert.match(appjs, /state\.monthFilter/);
});

test("grid/list toggle is remembered", () => {
  assert.ok(html.includes('id="viewModeBtn"'));
  assert.match(appjs, /viewMode: "grid"/);
  assert.match(appjs, /function applyViewMode\(\)/);
  assert.match(css, /body\.list-view \.group-grid \{ grid-template-columns: 1fr !important; \}/);
});
