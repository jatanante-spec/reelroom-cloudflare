// v41: honest empty states + no dead actions.
// John's decisions: 1) one "Clear everything" escape from a no-matches
// result; 2) Organize/★ dimmed until something is selected;
// 3) "Add all links" dimmed until the box has text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html");
const appjs = read("app.js");
const css = read("styles.css");

test("the app says v41", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("empty state is dynamic with a Clear everything button", () => {
  for (const id of ["emptyIcon", "emptyTitle", "emptyText", "emptyAddBtn", "emptyClearBtn"])
    assert.ok(html.includes(`id="${id}"`), "missing #" + id);
  assert.match(html, /id="emptyClearBtn" hidden>Clear everything<\/button>/);
  assert.match(appjs, /function renderEmptyState\(\)/);
  assert.match(appjs, /No matches for/);
  assert.match(appjs, /No favorites yet/);
  assert.match(appjs, /videos here/);
  // truly-empty library keeps the original message and add button
  assert.match(appjs, /if \(!state\.items\.length\) \{[\s\S]{0,200}No links here yet/);
  assert.match(appjs, /add\.hidden = state\.items\.length > 0;/);
  assert.match(appjs, /clear\.hidden = state\.items\.length === 0;/);
});

test("Clear everything resets view, platform, collection, tag and search", () => {
  const fn = appjs.slice(appjs.indexOf("function clearEverything()"));
  assert.match(fn.slice(0, 400), /state\.view = "all"; state\.platform = ""; state\.collection = ""; state\.tag = ""; state\.search = "";/);
  assert.match(appjs, /emptyClear\.addEventListener\("click", clearEverything\)/);
});

test("Organize and star dim at zero selection", () => {
  assert.match(html, /id="bulkOrganizeBtn" disabled>Organize/);
  assert.match(html, /id="bulkFavBtn"[^>]*disabled>★/);
  const fn = appjs.slice(appjs.indexOf("function updateBulkCount()"));
  assert.match(fn.slice(0, 700), /const none = state\.selected\.size === 0;/);
  assert.match(fn.slice(0, 700), /org\.disabled = none;/);
  assert.match(fn.slice(0, 700), /fav\.disabled = none;/);
  assert.match(fn.slice(0, 900), /all\.disabled = list\.length === 0;/);
  assert.match(appjs, /async function bulkFav\(\) \{\s*const ids = \[\.\.\.state\.selected\];\s*if \(!ids\.length\) return;/);
});

test("Add all links dims until the box has text", () => {
  assert.match(html, /id="bulkAddBtn" disabled>Add all links/);
  assert.match(appjs, /function syncBulkAddBtn\(\)/);
  assert.match(appjs, /bulkUrls\.addEventListener\("input", syncBulkAddBtn\)/);
  assert.match(appjs, /finally \{ btn\.textContent = "Add all links"; syncBulkAddBtn\(\); \}/);
});

test("disabled buttons look disabled", () => {
  assert.match(css, /\.btn:disabled \{ opacity: \.38; cursor: not-allowed; \}/);
});
