// v57 option A: Instagram carousel posts get their sideways swipe back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v57", () => assert.match(appjs, /const REELROOM_VERSION = "v57";/));
test("swipe layer steps aside for IG photo posts", () => {
  assert.match(appjs, /const igPost = state\.igActive && isPostItem/);
  assert.match(appjs, /!igPost; \/\/ v57 carousel mode/);
});
test("hint + full-screen post stage", () => {
  assert.match(appjs, /Swipe sideways for more photos/);
  assert.match(css, /\.player-shell\.pseudo-fs \.stage-post \{\s*width: 100%; height: 100%;/s);
});
