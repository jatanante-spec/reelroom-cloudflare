// v52: expired signed CDN thumbnails recover — Instagram via its
// permanent /media/ address, Facebook via bigger oldest-first batches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const meta = readFileSync(join(root, "lib", "metadata.mjs"), "utf8");
const api = readFileSync(join(root, "lib", "api-core.mjs"), "utf8");

test("the app says v52", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("instagram cards fall back to the permanent media address", () => {
  assert.match(appjs, /function instagramMediaUrl\(item\)/);
  assert.match(appjs, /\/media\/\?size=l/);
  assert.match(appjs, /data-fallback=/);
});

test("facebook refresh is bigger, oldest first, quicker to retry", () => {
  assert.match(api, /refreshExpiringFacebookThumbnails\(db, 8, force\)/);
  assert.match(meta, /sort\(\(a, b\) => a\[0\] - b\[0\]\)/);
  assert.match(meta, /lastAttempt \+ 2 \* 3600000/);
});

test("health fix repairs expired thumbnails too", () => {
  assert.match(appjs, /refresh-facebook-thumbnails", \{ method: "POST", body: \{ force: true \} \}/);
  assert.match(appjs, /missingThumbs: items\.filter\(\(i\) => !i\.thumbnail_custom/);
});
