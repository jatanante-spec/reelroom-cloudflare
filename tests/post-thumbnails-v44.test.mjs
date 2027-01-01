// v44: missing Facebook post thumbnails recover instead of staying blank.
// Share links resolve in the background, missing photos retry daily, and
// expiring post photos refresh like reel thumbnails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fetchMetadata, facebookThumbnailDueAt, refreshExpiringFacebookThumbnails } from "../lib/metadata.mjs";
import { makeRepo, memoryAdapter } from "../lib/store.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const image = "https://scontent.xx.fbcdn.net/photo.jpg?oe=70000000";
const plugin = `<img src="${image.replace(/&/g, "&amp;")}" width="500" height="500"><div data-testid="post_message">Caption here</div>`;

test("the app says v44", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("a share-link post resolves in the background and gets its photo", async () => {
  const old = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = String(url); seen.push(u);
    if (u.includes("/share/p/")) return new Response("", { status: 302, headers: { location: "https://www.facebook.com/123/posts/456/" } });
    if (u.includes("plugins/post.php")) return new Response(plugin, { status: 200 });
    return new Response("<html>login</html>", { status: 200 });
  };
  try {
    const item = { platform: "facebook", media_type: "post", url: "https://www.facebook.com/share/p/abc123/", canonical_url: "https://www.facebook.com/share/p/abc123/", thumbnail_url: null, post_image_checked: true, post_text_checked: true, metadata_fetched_at: new Date().toISOString() };
    const u = await fetchMetadata(item);
    assert.equal(u.thumbnail_url, image);
    assert.equal(u.post_image_source, "plugin");
    assert.ok(u.post_image_attempt_at, "attempt is stamped for daily backoff");
    assert.ok(seen.some((s) => s.includes("/share/p/")), "share link was resolved");
  } finally { globalThis.fetch = old; }
});

test("an expiring post photo refreshes from the embed", async () => {
  const hex = (ms) => Math.floor(ms / 1000).toString(16);
  const expired = `https://scontent.xx.fbcdn.net/old.jpg?oe=${hex(Date.now() - 10000)}`;
  const item = { id: "1", platform: "facebook", media_type: "post", url: "https://www.facebook.com/123/posts/456/", canonical_url: "https://www.facebook.com/123/posts/456/", thumbnail_url: expired, title: "Keep me", created_at: "2026-01-01T00:00:00Z" };
  assert.ok(facebookThumbnailDueAt(item) < Date.now());
  const repo = makeRepo(memoryAdapter(), { noSeed: true });
  await repo.insert(item);
  const old = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(String(url).includes("plugins/post.php") ? plugin : "<html></html>", { status: 200 });
  try {
    const res = await refreshExpiringFacebookThumbnails(repo);
    assert.equal(res.updated, 1);
    const [saved] = await repo.list();
    assert.equal(saved.thumbnail_url, image);
    assert.equal(saved.title, "Keep me");
  } finally { globalThis.fetch = old; }
});
