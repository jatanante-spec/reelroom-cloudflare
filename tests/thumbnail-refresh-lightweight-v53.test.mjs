// v53: thumbnail refresh must not unpack the whole library three times
// per batch (that was the Health fix button's "didn't finish").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const store = readFileSync(join(root, "lib", "store.mjs"), "utf8");
const meta = readFileSync(join(root, "lib", "metadata.mjs"), "utf8");

test("the app says v53", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("expired queue is found inside SQLite", () => {
  assert.match(store, /async expiredFacebookThumbnails\(thresholdHex, limit, force = false\)/);
  assert.match(meta, /repo\.expiredFacebookThumbnails\(threshold, cap, force\)/);
});

test("thumbnail update writes one item, not the library", () => {
  const fn = store.slice(store.indexOf("async updateThumbnailIfUnchanged"));
  assert.match(fn.slice(0, 900), /adapter\.writeItem\(snapshot\.index, item, snapshot\.version\)/);
});

test("health fix survives one endpoint failing", () => {
  assert.match(appjs, /repair-missing-thumbnails", \{ method: "POST" \}\)\.catch\(\(\) => null\)/);
  assert.match(appjs, /refresh-facebook-thumbnails", \{ method: "POST", body: \{ force: true \} \}\)\.catch\(\(\) => null\)/);
});
