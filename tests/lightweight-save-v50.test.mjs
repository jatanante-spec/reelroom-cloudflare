// v50: saving and favouriting/editing must not parse/stringify the whole
// ~1.4MB library in the Worker (the v49 delete 503, same cause). Insert
// appends and update rewrites one item inside SQLite instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { makeRepo, d1Adapter } from "../lib/store.mjs";
import { fakeD1 } from "./helpers.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");

test("the app says v50", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("insert appends one item and still spots duplicates", async () => {
  const db = fakeD1();
  const repo = makeRepo(d1Adapter(db), { noSeed: true });
  const first = await repo.insert({ id: "a", title: "A", canonical_url: "https://example.com/a", created_at: "2026-01-01" });
  assert.equal(first.duplicate, false);
  const second = await repo.insert({ id: "b", title: "B", canonical_url: "https://example.com/b", created_at: "2026-01-02" });
  assert.equal(second.duplicate, false);
  const dupe = await repo.insert({ id: "c", title: "A again", canonical_url: "https://example.com/a", created_at: "2026-01-03" });
  assert.equal(dupe.duplicate, true);
  assert.equal(dupe.item.id, "a");
  assert.deepEqual((await repo.list()).map((i) => i.id).sort(), ["a", "b"]);
  assert.ok(db._calls.some(([, sql]) => /json_insert/.test(sql)), "insert should use json_insert");
});

test("update rewrites one item via the item-level path", async () => {
  const db = fakeD1();
  const repo = makeRepo(d1Adapter(db), { noSeed: true });
  await repo.insert({ id: "a", title: "A", canonical_url: "https://example.com/a", favorite: false, created_at: "2026-01-01" });
  await repo.insert({ id: "b", title: "B", canonical_url: "https://example.com/b", favorite: false, created_at: "2026-01-02" });
  const updated = await repo.update("a", { favorite: true });
  assert.equal(updated.favorite, true);
  assert.equal(await repo.update("missing", { favorite: true }), null);
  const items = await repo.list();
  assert.equal(items.find((i) => i.id === "b").favorite, false);
  assert.ok(db._calls.some(([, sql]) => /json_set/.test(sql)), "update should use json_set");
});
