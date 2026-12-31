// v55 option A: vertical reels fill the screen, controls overlay,
// caption floats — no black bars, nothing cropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v55", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("vertical stage fills the screen", () => {
  assert.match(css, /\.stage-vertical \{\s*height: min\(92dvh, 100dvh\);/);
  assert.match(css, /\.player-shell\.pseudo-fs \.stage-vertical \{\s*width: 100%; height: 100%;/s);
});
test("caption overlays instead of shrinking the video", () => {
  assert.match(css, /\.player-shell\.pseudo-fs \.player-post-text/);
});
