// v49: deleting must not parse/stringify the whole ~1.4MB library in the
// Worker (free-tier CPU limit -> 503). Item-level json_remove instead,
// plus one gentle client retry if the worker was busy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeRepo, d1Adapter } from "../lib/store.mjs";
import { fakeD1 } from "./helpers.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");

test("the app says v49", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("remove deletes one item via the item-level path", async () => {
  const db = fakeD1();
  const repo = makeRepo(d1Adapter(db), { noSeed: true });
  await repo.insert({ id: "a", title: "A", canonical_url: "https://example.com/a", created_at: "2026-01-01" });
  await repo.insert({ id: "b", title: "B", canonical_url: "https://example.com/b", created_at: "2026-01-02" });
  assert.equal(await repo.remove("a"), true);
  assert.deepEqual((await repo.list()).map((i) => i.id), ["b"]);
  assert.equal(await repo.remove("missing"), false);
  assert.ok(db._calls.some(([, sql]) => /json_remove/.test(sql)), "delete should use json_remove");
});

test("client retries a 503 delete once", () => {
  assert.match(appjs, /if \(e\.status !== 503\) throw e;/);
});
