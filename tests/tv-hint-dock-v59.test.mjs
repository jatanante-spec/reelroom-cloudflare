// v59: TV remote hint must not sit on top of the bottom dock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const css = read("styles.css");
const appjs = read("app.js");

test("the app says v59", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("dock and hint geometry: hint clears the dock in TV mode", () => {
  // Dock: bottom 12px, ~53px tall (labelled buttons), so its top edge
  // is ~65px from the bottom. The TV hint must start above that.
  assert.match(css, /\.dock \{[^}]*bottom: calc\(12px/);
  const hint = [...css.matchAll(/body\.tv-mode \.tv-hint \{([^}]*)\}/g)].map(m=>m[1]).join(" ");
  assert.ok(hint, "no TV-mode hint rule");
  const bottom = hint.match(/bottom: calc\((\d+)px/);
  assert.ok(bottom && Number(bottom[1]) >= 72, "hint does not clear the dock");
});

test("hint never blocks the dock or cards beneath it", () => {
  assert.match(css, /body\.tv-mode \.tv-hint \{[^}]*pointer-events: none;[^}]*\}/);
});

test("grid has clearance for hint + dock in TV mode", () => {
  const main = css.match(/body\.tv-mode \.main \{ padding-bottom: calc\((\d+)px/);
  assert.ok(main && Number(main[1]) >= 120, "last row can hide under hint/dock");
});

test("non-TV hint stays hidden as before", () => {
  assert.match(css, /\.tv-hint \{[^}]*display: none;/);
  assert.match(css, /body\.tv-mode \.tv-hint \{ display: block; \}/);
});
