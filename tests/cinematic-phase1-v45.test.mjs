// v45 Cinematic Phase 1: Home shelves, labelled bottom nav, cleaner
// cards with an action sheet. John's chosen direction A, features 1-3.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html"), appjs = read("app.js"), css = read("styles.css");

test("the app says v45", () => assert.match(appjs, /const REELROOM_VERSION = "v46";/));

test("Home shelves exist and only show on the unfiltered home view", () => {
  for (const id of ["homeShelves", "homeHero", "homeForYouRail", "homeUnwatchedRail"]) assert.ok(html.includes(`id="${id}"`), "missing #" + id);
  assert.match(appjs, /function homeVisible\(signedOut\)/);
  assert.match(appjs, /state\.view === "all" && !state\.platform && !state\.collection && !state\.tag && !state\.search/);
  assert.match(css, /\.shelf-rail \{[^}]*overflow-x: auto;/s);
});

test("bottom navigation is labelled with an active state", () => {
  for (const label of ["Home", "Library", "Add", "Search", "Jump to"]) assert.ok(html.includes(`<span class="dk-label">${label}</span>`), "missing label " + label);
  assert.match(appjs, /function syncDockNav\(signedOut\)/);
  assert.match(css, /\.dk-on \{/);
});

test("cards are cleaner and actions live in a sheet", () => {
  assert.match(css, /\.card \.card-snippet, \.card \.card-meta \{ display: none; \}/);
  assert.ok(html.includes('id="cardSheet"'));
  assert.match(appjs, /data-act="sheet"/);
  assert.match(appjs, /function openCardSheet\(item\)/);
  for (const act of ["play", "fav", "org", "edit", "original", "delete"]) assert.ok(appjs.includes(`data-sheet="${act}"`), "missing sheet action " + act);
});
