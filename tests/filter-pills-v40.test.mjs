// v40: polished scrolling filter row (option A).
// The platform pills scroll horizontally beside fixed Collections/sort
// buttons. Before: no scroll hint, sidebar selection left the highlighted
// pill off-screen, and platform never appeared in the active-filter tags,
// so a platform filter could be active with no visible indication.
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

test("the app says v40", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("the pill row is wrapped for fade hints", () => {
  assert.match(html, /class="chips-wrap" id="platformChipsWrap"/);
  assert.match(css, /\.chips-wrap::before, \.chips-wrap::after/);
  assert.match(css, /\.chips-wrap\.can-scroll-left::before \{ opacity: 1; \}/);
  assert.match(css, /\.chips-wrap\.can-scroll-right::after \{ opacity: 1; \}/);
});

test("fade hints track scroll position", () => {
  assert.match(appjs, /function syncChipFades\(\)/);
  assert.match(appjs, /chipRow\.addEventListener\("scroll", syncChipFades, \{ passive: true \}\)/);
  assert.match(appjs, /window\.addEventListener\("resize", syncChipFades\)/);
});

test("selecting a platform scrolls its pill into view", () => {
  const fn = appjs.slice(appjs.indexOf("function renderChips()"));
  assert.match(fn.slice(0, 900), /state\.platform !== lastSyncedPlatform/);
  assert.match(fn.slice(0, 900), /row\.querySelector\("\.chip\.active"\)/);
  assert.match(fn.slice(0, 900), /row\.scrollTo\(\{ left: Math\.max\(0, left\), behavior: "smooth" \}\)/);
});

test("platform appears in the active-filter tags with a clear action", () => {
  const fn = appjs.slice(appjs.indexOf("function renderActiveFilters()"));
  assert.match(fn.slice(0, 900), /if \(state\.platform\) parts\.push\(\{ label: PLATFORM_LABEL\[state\.platform\]/);
  assert.match(fn.slice(0, 900), /clear: \(\) => \{ state\.platform = ""; \}/);
});

test("Hide collections is shortened to Collections but keeps its label", () => {
  assert.match(html, /id="collectionHideToggle"[^>]*aria-label="Hide collections"[^>]*>Collections<\/button>/);
});
