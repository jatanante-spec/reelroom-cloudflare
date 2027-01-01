import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const html = readFileSync(join(root, "public", "index.html"), "utf8");

test("v91 health duplicates button mirrors the thumbnail button", () => {
  assert.match(appjs, /REELROOM_VERSION = "v100"/);
  // Button exists in the Health panel.
  assert.match(html, /id="healthDuplicatesBtn"/);
  // At 0 duplicates it is disabled with an honest label; above 0 it
  // stays enabled and shows the count (items in duplicate groups).
  assert.match(appjs, /const dup = \$\("#healthDuplicatesBtn"\);/);
  assert.match(appjs, /dup\.disabled = s\.duplicates === 0;/);
  assert.match(appjs, /Review possible duplicates \(\$\{s\.duplicates\}\)/);
  assert.match(appjs, /"No possible duplicates ✓"/);
});
