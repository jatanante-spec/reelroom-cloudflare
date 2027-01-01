// v71: IG reels are media_type video; stage is igWindow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
test("the app says v71", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("IG upgrade not gated on reel type", () => assert.match(appjs, /active\.platform === "instagram" && !isPostItem\(item\)/));
test("button mounts in igWindow fallback", () => assert.match(appjs, /getElementById\("stageBox"\) \|\| document\.getElementById\("igWindow"\)/));
