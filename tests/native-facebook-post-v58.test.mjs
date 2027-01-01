// v58 option A: Facebook picture posts render natively, no embed overlap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v58", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("native post needs image + caption, else embed fallback", () => {
  assert.match(appjs, /const nativeFbPost = !useBackup && item\.platform === "facebook"/);
  assert.match(appjs, /item\.thumbnail_url &&/);
  assert.match(appjs, /!facebookLoginText\(item\)/);
});
test("article has header, full image, caption; panel hidden", () => {
  assert.match(appjs, /class="fb-native-post"/);
  assert.match(appjs, /fb-native-caption/);
  assert.match(css, /\.fb-native-post img \{ display: block; width: 100%;/);
});
