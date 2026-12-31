// v60: picture posts scroll to read; videos keep swipe-to-next.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v60", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("swipe layer steps aside for FB picture posts too", () => {
  assert.match(appjs, /const fbPost = cur && cur\.platform === "facebook" && isPostItem\(cur\);/);
  assert.match(appjs, /!igPost && !fbPost;/);
});
test("reading hint on open", () => assert.match(appjs, /Scroll to read · swipe up at end for next/));
test("renderPlayer re-decides the swipe layer per item (v61)", () => {
  assert.match(appjs, /updateSwipeLayer\(\); \/\/ v61: re-decide per item/);
});
test("shell touch handler leaves post gestures alone (v62)", () => {
  assert.match(appjs, /posts own their gestures/);
  assert.match(appjs, /querySelector\(\.fb-native-post\)|querySelector\(".fb-native-post"\)/);
});
test("smart swipe at caption ends (v63)", () => {
  assert.match(appjs, /smart swipe: at caption end\/top/);
  assert.match(appjs, /dy < -60 && s\.atEnd/);
  assert.match(appjs, /dy > 60 && s\.atTop/);
});
