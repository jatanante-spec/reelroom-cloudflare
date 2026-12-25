// v60: picture posts scroll to read; videos keep swipe-to-next.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v60", () => assert.match(appjs, /const REELROOM_VERSION = "v62";/));
test("swipe layer steps aside for FB picture posts too", () => {
  assert.match(appjs, /const fbPost = cur && cur\.platform === "facebook" && isPostItem\(cur\);/);
  assert.match(appjs, /!igPost && !fbPost;/);
});
test("reading hint on open", () => assert.match(appjs, /Scroll to read · buttons for next/));
test("renderPlayer re-decides the swipe layer per item (v61)", () => {
  assert.match(appjs, /updateSwipeLayer\(\); \/\/ v61: re-decide per item/);
});
test("shell touch handler leaves post gestures alone (v62)", () => {
  assert.match(appjs, /reading\/carousel posts own their gestures/);
  assert.match(appjs, /closest\("\.fb-native-post"\)/);
});
