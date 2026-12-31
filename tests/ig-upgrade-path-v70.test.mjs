// v70: IG upgrade runs from renderPlayer, not shuffle toggle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v70", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("IG upgrade follows FB upgrade in render path", () => {
  const fb = appjs.indexOf("tryFacebookStreamUpgrade(item, state.fbStreamSeq, prepared);");
  const ig = appjs.indexOf("tryInstagramStreamUpgrade(item, state.fbStreamSeq);");
  assert.ok(fb > 0 && ig > fb && ig - fb < 600);
});
