// v64: native post not clipped sideways; wheel at ends moves on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v64", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("post constrained to stage width", () => assert.match(css, /\.fb-native-post \{ max-width: 100%;/));
test("wheel at caption ends steps items", () => {
  assert.match(appjs, /mouse wheel at caption ends/);
  assert.match(appjs, /e\.deltaY > 24 && atEnd/);
});
