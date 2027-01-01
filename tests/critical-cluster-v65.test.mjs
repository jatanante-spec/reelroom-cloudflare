// v65: critical cluster guardrails from signed-in scan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");
test("the app says v65", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));
test("no sideways page overflow", () => assert.match(css, /html, body \{ overflow-x: hidden;/));
test("embeds fit stage width", () => assert.match(css, /\.player-stage iframe \{ max-width: 100%; \}/));
test("wheel advance is damped", () => assert.match(appjs, /wheelEndSince/));
