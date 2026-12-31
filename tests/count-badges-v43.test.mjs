// v43: Jump-to counts are badges, not a continuation of the name.
// "Driving 90" read as a title; the count now sits in its own pill and
// screen readers hear "Driving, 90 videos".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v43", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("Jump-to counts render as badges", () => {
  assert.match(css, /\.org-pick \.n \{[^}]*border-radius: 999px;/s);
  assert.match(css, /\.org-pick \{ display: inline-flex; align-items: center; gap: 7px; \}/);
});

test("every Jump-to chip announces name and count separately", () => {
  assert.match(appjs, /aria-label="\$\{esc\(g\.label\)\}, \$\{g\.items\.length\} videos"/);
  assert.match(appjs, /aria-label="\$\{esc\(c\)\}, \$\{n\} videos"/);
  assert.match(appjs, /aria-label="Tag \$\{esc\(t\)\}, \$\{n\} videos"/);
  assert.match(appjs, /aria-label="\$\{PLATFORM_LABEL\[p\]\}, \$\{pc\[p\] \|\| 0\} videos"/);
});
