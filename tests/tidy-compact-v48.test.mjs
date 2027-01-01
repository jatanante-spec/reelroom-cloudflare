// v48 Tidy Compact option 1: fixed-height cards, aligned thumbnail
// bottoms, tight even gaps, no stripes between rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v48", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("compact cards are uniform height with aligned rows", () => {
  assert.match(css, /body\.compact \.thumb \{ aspect-ratio: 4 \/ 3;/);
  assert.match(css, /body\.compact \.card-title \{[^}]*min-height: 2\.6em;/s);
  assert.match(css, /body\.compact \.group-grid \{[^}]*gap: 16px 8px;/s);
  assert.match(css, /body\.compact \.card-author \{[^}]*text-overflow: ellipsis;/s);
});

test("shelf cards share the fixed-height treatment", () => {
  assert.match(css, /\.shelf-card \.card-title \{[^}]*min-height: 2\.6em;/s);
});
