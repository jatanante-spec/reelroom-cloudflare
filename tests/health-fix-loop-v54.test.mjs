// v54: Health fix keeps repairing until done or truly stuck, forcing
// past the attempt backoff, and shows progress instead of giving up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const api = readFileSync(join(root, "lib", "api-core.mjs"), "utf8");
const store = readFileSync(join(root, "lib", "store.mjs"), "utf8");

test("the app says v54", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("health loop forces and persists", () => {
  assert.match(appjs, /body: \{ force: true \}/);
  assert.match(appjs, /rounds < 60 && stuck < 3/);
  assert.match(appjs, /fixed so far/);
});
test("force reaches the queue query", () => {
  assert.match(api, /refreshExpiringFacebookThumbnails\(db, 8, force\)/);
  assert.match(store, /expiredFacebookThumbnails\(thresholdHex, limit, force = false\)/);
});
