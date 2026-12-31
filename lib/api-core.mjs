// ReelRoom API core — all /api/* routes, runtime-agnostic.
// The Cloudflare Pages entry point in functions/api/[[path]].mjs calls this.
// Env comes from the Pages bindings (env.DB, env.REELROOM_PASSWORD, ...).
import { parseUrl } from "./parse.mjs";
import { linkedinEmbedFor } from "./linkedin.mjs";
import { makeRepo, d1Adapter, cleanTags, now } from "./store.mjs";
import { fetchMetadata, refreshPending, repairMissingThumbnails, refreshExpiringFacebookThumbnails, resolveFacebookPostShare, fetchResolvedFacebookPostPreview } from "./metadata.mjs";
import {
  passwordRequired, checkPassword, makeCookie, clearCookie,
  isSecureRequest, isAuthenticated,
} from "./auth.mjs";

const MAX_ITEMS = 2000;
const MAX_BULK = 500;

// v21: Facebook-hosted stream extraction. Reads only a capped public embed page
// and returns the signed fbcdn MP4 URL. Video bytes are never proxied or stored.
const FB_STREAM_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FB_STREAM_EMBED_BYTES = 192 * 1024;
const FB_STREAM_PLUGIN_BYTES = 224 * 1024;
// Every rendition Facebook publishes, with a fallback hint when the page does
// not say which one is sharp.
const FB_STREAM_KEYS = [
  ["hd_src", "hd", 720],
  ["browser_native_hd_url", "hd", 720],
  ["playable_url_quality_hd", "hd", 720],
  ["sd_src", "sd", 360],
  ["browser_native_sd_url", "sd", 360],
  ["playable_url", "sd", 360],
];

// Facebook names the rendition inside the signed "efg" parameter, e.g.
// "xpv_progressive.FACEBOOK..C3.720.dash_baseline_1_v1" means 720p and
// "...C3.360..." means 360p. Reading it is more reliable than the key name.
export function facebookStreamResolution(url) {
  try {
    const m = /[?&]efg=([^&]+)/.exec(String(url || ""));
    if (!m) return 0;
    let raw = m[1];
    try { raw = decodeURIComponent(raw); } catch {}
    let json = "";
    try { json = atob(raw); } catch { return 0; }
    const tagM = /"vencode_tag"\s*:\s*"([^"]+)"/.exec(json);
    const tag = tagM ? tagM[1] : json;
    let best = 0;
    const re = /(?:^|[._])(\d{3,4})(?:p\b|[._])/g;
    let mm;
    while ((mm = re.exec(tag)) !== null) {
      const n = Number(mm[1]);
      if (n >= 144 && n <= 2160) best = Math.max(best, n);
    }
    return best;
  } catch { return 0; }
}

function facebookStreamBitrate(url) {
  const m = /[?&]bitrate=(\d+)/.exec(String(url || ""));
  return m ? Number(m[1]) : 0;
}

export function extractFacebookStream(html) {
  // One pass over the capped HTML keeps CPU bounded on the Workers free tier.
  const keys = new Map(FB_STREAM_KEYS.map((k) => [k[0], k]));
  const re = /"(sd_src|hd_src|browser_native_sd_url|playable_url|browser_native_hd_url|playable_url_quality_hd)"\s*:\s*"((?:\\.|[^"\\])*)"/g;
  const found = new Map();
  const text = String(html || "");
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!keys.has(m[1]) || found.has(m[1])) continue;
    let url;
    try { url = JSON.parse('"' + m[2] + '"'); } catch { continue; }
    if (/^https:\/\/[A-Za-z0-9.-]+\.fbcdn\.net\//i.test(url)) found.set(m[1], url);
  }
  const candidates = [];
  for (const [key, quality, hint] of FB_STREAM_KEYS) {
    const url = found.get(key);
    if (!url) continue;
    const resolution = facebookStreamResolution(url) || hint;
    candidates.push({ key, url, quality, resolution, bitrate: facebookStreamBitrate(url) });
  }
  if (!candidates.length) return null;
  // Sharpest file first, then the biggest bitrate, then the key order above.
  candidates.sort((a, b) => (b.resolution - a.resolution) || (b.bitrate - a.bitrate));
  const best = candidates[0];
  const small = candidates.find((c) => c.quality === "sd" && c.url !== best.url);
  return {
    url: best.url,
    quality: best.resolution >= 480 ? "hd" : "sd",
    resolution: best.resolution,
    // The small file stays available so a slow connection can use it.
    fallback_url: small ? small.url : null,
    fallback_resolution: small ? small.resolution : 0,
  };
}

async function readCappedBody(resp, maxBytes) {
  if (!resp.body) {
    const t = await resp.text();
    return t.length > maxBytes ? t.slice(0, maxBytes) : t;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }
  const buf = new Uint8Array(Math.min(total, maxBytes));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, buf.byteLength - off);
    if (take <= 0) break;
    buf.set(c.subarray(0, take), off);
    off += take;
  }
  return new TextDecoder("utf-8").decode(buf);
}

async function fetchFacebookPage(url, maxBytes) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "User-Agent": FB_STREAM_UA, "Accept-Language": "en-US,en;q=0.9" },
    });
    if (!resp.ok) return { error: "http-" + resp.status };
    return { html: await readCappedBody(resp, maxBytes) };
  } catch {
    return { error: "fetch-failed" };
  } finally {
    clearTimeout(timer);
  }
}

export function extractInstagramStream(html) {
  const s = String(html || "");
  const patterns = [
    /"video_url"\s*:\s*"([^"]+)"/,
    /property="og:video"[^>]*content="([^"]+)"/,
    /content="([^"]+)"[^>]*property="og:video"/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const url = m[1].replace(/\\u0026/g, "&").replace(/\\\//g, "/").replace(/&amp;/g, "&");
      if (/^https:\/\//.test(url)) return { url };
    }
  }
  return null;
}

async function fetchInstagramStream(item) {
  const canonical = String(item.canonical_url || item.url || "");
  const m = canonical.match(/instagram\.com\/(reel|p|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) return { ok: false, reason: "no-code" };
  const page = await fetchFacebookPage(`https://www.instagram.com/${m[1]}/${m[2]}/embed/`, 512 * 1024);
  const stream = page.html ? extractInstagramStream(page.html) : null;
  if (stream) return { ok: true, stream_url: stream.url, source: "instagram-cdn" };
  return { ok: false, reason: page.error || "no-stream" };
}

async function fetchFacebookStream(item) {
  if (item.platform === "instagram") return fetchInstagramStream(item);
  if (item.platform !== "facebook") return { ok: false, reason: "not-facebook" };
  if (!["video", "reel"].includes(item.media_type)) return { ok: false, reason: "not-video" };
  const canonical = String(item.canonical_url || item.url || "");
  let id = /^\d{1,30}$/.test(String(item.external_id || "")) ? String(item.external_id) : "";
  if (!id) {
    const m = canonical.match(/\/reel\/(\d{1,30})/) || canonical.match(/\/videos\/(?:[^/]+\/)?(\d{1,30})/) || canonical.match(/[?&]v=(\d{1,30})/);
    if (m) id = m[1];
  }

  // The legacy embed page is smaller and usually has the media keys early.
  if (id) {
    const page = await fetchFacebookPage("https://www.facebook.com/video/embed?video_id=" + encodeURIComponent(id), FB_STREAM_EMBED_BYTES);
    const stream = page.html ? extractFacebookStream(page.html) : null;
    if (stream) {
      return {
        ok: true, stream_url: stream.url, quality: stream.quality,
        resolution: stream.resolution, fallback_url: stream.fallback_url,
        source: "facebook-cdn",
      };
    }
  }

  // Some videos only expose the stream in the official plugin page. Its media
  // keys sit a little deeper, so allow a slightly larger capped read.
  if (/^https:\/\/www\.facebook\.com\//.test(canonical)) {
    const plugin = "https://www.facebook.com/plugins/video.php?href=" + encodeURIComponent(canonical) + "&show_text=false&autoplay=true";
    const page = await fetchFacebookPage(plugin, FB_STREAM_PLUGIN_BYTES);
    const stream = page.html ? extractFacebookStream(page.html) : null;
    if (stream) {
      return {
        ok: true, stream_url: stream.url, quality: stream.quality,
        resolution: stream.resolution, fallback_url: stream.fallback_url,
        source: "facebook-cdn",
      };
    }
    return { ok: false, reason: page.error || "no-stream" };
  }
  return { ok: false, reason: id ? "no-stream" : "no-video-id" };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extraHeaders },
  });
}

function repo(env) {
  if (!env?.DB) throw new Error("Database not connected. Add a D1 binding named DB in the Pages project settings.");
  return makeRepo(d1Adapter(env.DB), { noSeed: Boolean(env.NO_SEED) });
}

function normalizeItemInput(data, parsed, env) {
  const stamp = now();
  const wantsFetch = parsed.platform === "youtube" || parsed.platform === "tiktok" ||
    parsed.platform === "web" ||                                  // v37: read the page title
    (parsed.platform === "instagram" && Boolean(env?.META_OEMBED_TOKEN));
  const item = {
    id: crypto.randomUUID(),
    url: String(data.url || "").trim().slice(0, 2000),
    ...parsed,
    title: data.title ? String(data.title).slice(0, 300) : parsed.title,
    author: data.author ? String(data.author).slice(0, 200) : null,
    tags: cleanTags(data.tags),
    collection: String(data.collection || "").trim().slice(0, 80),
    notes: String(data.notes || "").trim().slice(0, 2000),
    favorite: Boolean(data.favorite),
    watched: Boolean(data.watched),
    visited: Boolean(data.visited),   // v37: for saved links
    progress: 0,
    watch_seconds: 0,
    last_opened_at: null,
    demo: false,
    metadata_status: wantsFetch ? "pending" : "manual",
    created_at: stamp,
    updated_at: stamp,
  };
  if (data.thumbnail_url) { item.thumbnail_url = String(data.thumbnail_url).slice(0, 2000); item.thumbnail_custom = true; }
  return item;
}

async function readBody(req, maxBytes = 5_000_000) {
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// v32: best-effort per-isolate login rate limit (10 tries / 15 min / IP).
const loginAttempts = new Map();
function loginRateLimited(req) {
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "local";
  const now = Date.now();
  let rec = loginAttempts.get(ip);
  if (!rec || now > rec.reset) { rec = { count: 0, reset: now + 15 * 60 * 1000 }; }
  rec.count++;
  loginAttempts.set(ip, rec);
  if (loginAttempts.size > 1000) loginAttempts.clear();
  return rec.count > 10;
}

// Safe diagnostic categories: never return raw database errors or user content.
export function classifySaveError(error) {
  const msg = String(error?.message || "").toLowerCase();
  if (/too many concurrent writes/.test(msg)) return "WRITE_CONFLICT";
  if (/too big|sqlite_toobig|row.*(?:size|limit)|string.*(?:size|limit)/.test(msg)) return "ROW_TOO_LARGE";
  if (/quota|limit exceeded|exceeded.*limit|too many requests/.test(msg)) return "SERVICE_LIMIT";
  if (/timeout|timed out|deadline/.test(msg)) return "TIMEOUT";
  if (/database|sqlite|d1[_ :]/.test(msg)) return "DATABASE_ERROR";
  return "SERVER_ERROR";
}

export async function handler(req, env, executionCtx = null) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method.toUpperCase();
  const secure = isSecureRequest(req);

  try {
    // ---- public endpoints ----
    if (path === "/api/health") return json({ ok: true, time: now() });

    if (path === "/api/login" && method === "POST") {
      if (loginRateLimited(req)) return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
      const raw = await req.text();
      if (raw.length > 4096) return json({ error: "Invalid password" }, 400);
      let body = null; try { body = JSON.parse(raw); } catch {}
      if (!passwordRequired(env)) return json({ ok: true, required: false });
      if (typeof body?.password === "string" && body.password.length > 200) return json({ error: "Invalid password" }, 400);
      if (!checkPassword(body?.password, env)) return json({ error: "Incorrect password" }, 401);
      return json({ ok: true }, 200, { "Set-Cookie": await makeCookie(env, secure) });
    }

    if (path === "/api/logout" && method === "POST") {
      return json({ ok: true }, 200, { "Set-Cookie": clearCookie(secure) });
    }

    if (path === "/api/me") {
      return json({ required: passwordRequired(env), authenticated: await isAuthenticated(req, env) });
    }

    // ---- everything below requires auth (when a password is set) ----
    if (!(await isAuthenticated(req, env))) return json({ error: "Authentication required" }, 401);

    const db = repo(env);

    const fbPreviewMatch = path.match(/^\/api\/items\/([A-Za-z0-9-]+)\/facebook-post-preview$/);
    if (fbPreviewMatch && method === "POST") {
      const item = await db.findById(fbPreviewMatch[1]);
      if (!item) return json({ error: "Not found" }, 404);
      if (item.platform !== "facebook" || !["post", "image"].includes(item.media_type)) return json({ item });
      if (item.post_text && (item.thumbnail_url || item.thumbnail_custom)) return json({ item });
      const source = item.canonical_url || item.url;
      const href = await resolveFacebookPostShare(source);
      const preview = href ? await fetchResolvedFacebookPostPreview(href) : null;
      if (!preview || (!preview.caption && !preview.image)) return json({ item });
      const updated = await db.fillFacebookPostPreview(item.id, source, preview);
      return json({ item: updated });
    }

    const fbPostMatch = path.match(/^\/api\/items\/([A-Za-z0-9-]+)\/facebook-post-href$/);
    if (fbPostMatch && method === "GET") {
      const item = await db.findById(fbPostMatch[1]);
      if (!item) return json({ error: "Not found" }, 404);
      if (item.platform !== "facebook" || !["post", "image"].includes(item.media_type)) return json({ href: null });
      const href = await resolveFacebookPostShare(item.canonical_url || item.url);
      return json({ href });
    }

    const linkedinMatch = path.match(/^\/api\/items\/([A-Za-z0-9-]+)\/linkedin-embed$/);
    if (linkedinMatch && method === "GET") {
      const item = (await db.list()).find(i => i.id === linkedinMatch[1]);
      if (!item) return json({ error: "Not found" }, 404);
      const embed_url = item.platform === "web" ? await linkedinEmbedFor(item.canonical_url || item.url) : null;
      return json({ embed_url });
    }

    const streamMatch = path.match(/^\/api\/items\/([A-Za-z0-9-]+)\/stream$/);
    if (streamMatch && method === "GET") {
      const items = await db.list();
      const item = items.find((i) => i.id === streamMatch[1]);
      if (!item) return json({ error: "Not found" }, 404);
      return json(await fetchFacebookStream(item));
    }

    if (path === "/api/items" && method === "GET") {
      return json(await db.list());
    }

    if (path === "/api/items" && method === "POST") {
      const body = await readBody(req);
      if (!body?.url) return json({ error: "URL is required" }, 400);
      let parsed;
      try { parsed = await parseUrl(body.url); } catch (e) { return json({ error: e.message }, 400); }
      const existing = await db.findByCanonical(parsed.canonical_url);
      if (existing) return json({ item: existing, duplicate: true }, 200);
      const count = (await db.list()).length;
      if (count >= MAX_ITEMS) return json({ error: `Library is full (max ${MAX_ITEMS} items)` }, 400);
      const item = normalizeItemInput(body, parsed, env);
      // Fetch metadata for single adds so the card is complete right away.
      if (item.metadata_status === "pending") {
        Object.assign(item, await fetchMetadata(item));
      }
      const result = await db.insert(item);
      // A Facebook share remains a quick save: request its preview after the
      // response instead of waiting for Facebook or bringing the app forward.
      if (!result.duplicate && item.platform === "facebook" && item.metadata_status === "manual" && executionCtx?.waitUntil) {
        executionCtx.waitUntil((async () => {
          try { const updates = await fetchMetadata(item); await db.applyBackgroundMetadataIfUnchanged(item, updates); } catch {}
        })());
      }
      return json(result, result.duplicate ? 200 : 201);
    }

    if (path === "/api/items/bulk" && method === "POST") {
      const body = await readBody(req);
      const raw = body?.urls ?? body?.text ?? "";
      const allLines = (Array.isArray(raw) ? raw.map(String) : String(raw).split(/\r?\n/))
        .map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
      const truncated = Math.max(0, allLines.length - MAX_BULK);
      const lines = allLines.slice(0, MAX_BULK);
      const added = [], duplicates = [], errors = [];
      let toInsert = [];
      const seen = new Set();
      for (const line of lines) {
        try {
          const parsed = await parseUrl(line);
          if (seen.has(parsed.canonical_url)) { duplicates.push({ url: line }); continue; }
          seen.add(parsed.canonical_url);
          toInsert.push(normalizeItemInput({ url: line, tags: body?.tags, collection: body?.collection }, parsed, env));
        } catch (e) {
          errors.push({ url: line, error: e.message });
        }
      }
      const remaining = Math.max(0, MAX_ITEMS - (await db.list()).length);
      let skippedFull = 0;
      if (toInsert.length > remaining) { skippedFull = toInsert.length - remaining; toInsert = toInsert.slice(0, remaining); }
      const result = await db.insertMany(toInsert);
      added.push(...result.added);
      duplicates.push(...result.duplicates);
      const warnings = [];
      if (truncated) warnings.push(`Only the first ${MAX_BULK} links were processed; ${truncated} more were ignored.`);
      if (skippedFull) warnings.push(`Library is full (max ${MAX_ITEMS}); ${skippedFull} links were not added.`);
      return json({ added, duplicates, errors, warnings });
    }

    if (path === "/api/refresh-facebook-thumbnails" && method === "POST") {
      let force = false;
      try { force = Boolean((await request.json())?.force); } catch {}
      return json(await refreshExpiringFacebookThumbnails(db, 8, force));
    }

    if (path === "/api/repair-missing-thumbnails" && method === "POST") {
      const body = await readBody(req);
      const ids = Array.isArray(body?.ids) ? body.ids.filter(x => typeof x === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(x)).slice(0, 12) : null;
      return json(await repairMissingThumbnails(db, ids));
    }
    if (path === "/api/refresh-pending" && method === "POST") {
      return json(await refreshPending(db, 4));
    }

    const itemMatch = path.match(/^\/api\/items\/([A-Za-z0-9-]+)(\/refresh)?$/);
    if (itemMatch) {
      const id = itemMatch[1];
      const isRefresh = Boolean(itemMatch[2]);
      if (isRefresh && method === "POST") {
        const items = await db.list();
        const item = items.find((i) => i.id === id);
        if (!item) return json({ error: "Not found" }, 404);
        const updates = await fetchMetadata(item);
        const updated = await db.update(id, updates);
        return json(updated);
      }
      if (method === "GET" && !isRefresh) {
        const item = await db.findById(id);
        return item ? json(item) : json({ error: "Not found" }, 404);
      }
      if (method === "PATCH") {
        const body = await readBody(req);
        if (!body) return json({ error: "Invalid JSON" }, 400);
        const allowed = ["title", "author", "thumbnail_url", "tags", "collection", "notes", "favorite", "watched", "visited", "media_type", "progress", "watch_seconds", "last_opened_at"];
        const updates = {};
        for (const key of allowed) {
          if (!(key in body)) continue;
          let v = body[key];
          if (key === "tags") v = cleanTags(v);
          else if (key === "collection") v = String(v).trim().slice(0, 80);
          else if (key === "notes") v = String(v).trim().slice(0, 2000);
          else if (key === "title") v = String(v).trim().slice(0, 300);
          else if (key === "author") v = String(v).trim().slice(0, 200);
          else if (key === "thumbnail_url") v = v ? String(v).slice(0, 2000) : null;
          else if (key === "media_type") {
            if (!["video", "short", "reel", "image", "post", "page"].includes(v)) return json({ error: "Invalid media_type" }, 400);
          } else if (key === "progress") {
            const n = Number(v);
            v = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
          } else if (key === "watch_seconds") {
            const n = Number(v);
            v = Number.isFinite(n) ? Math.min(600000, Math.max(0, Math.round(n))) : 0;
          } else if (key === "last_opened_at") {
            if (!v) { v = null; }
            else {
              const d = new Date(String(v));
              if (!Number.isFinite(d.getTime())) return json({ error: "Invalid last_opened_at" }, 400);
              v = d.toISOString();
            }
          } else if (key === "favorite" || key === "watched" || key === "visited") v = Boolean(v);
          updates[key] = v;
        }
        // Editing unrelated fields must not reclassify the existing image.
        if ("thumbnail_url" in updates) {
          const old = (await db.list()).find(i => i.id === id);
          if (old && (old.thumbnail_url || null) !== (updates.thumbnail_url || null)) {
            updates.thumbnail_custom = !!updates.thumbnail_url;
            updates.post_image_source = null;
            updates.thumbnail_refresh_attempt_at = null;
          }
        }
        if ("backup_url" in body) {
          const raw = String(body.backup_url || "").trim();
          if (!raw) {
            updates.backup_url = null;
            updates.backup_canonical_url = null;
            updates.backup_platform = null;
            updates.backup_media_type = null;
            updates.backup_embed_url = null;
          } else {
            let bp;
            try {
              bp = await parseUrl(raw);
            } catch (err) {
              return json({ error: "Backup link: " + (err && err.message ? err.message : "unsupported") }, 400);
            }
            updates.backup_url = raw.slice(0, 2000);
            updates.backup_canonical_url = bp.canonical_url;
            updates.backup_platform = bp.platform;
            updates.backup_media_type = bp.media_type;
            updates.backup_embed_url = bp.embed_url;
          }
        }
        let updated;
        if (body.organize_expected !== undefined) {
          const keys = Object.keys(updates);
          const expected = body.organize_expected;
          if (!expected || typeof expected !== "object" || Array.isArray(expected) || !keys.length || keys.some(k => !["collection", "tags"].includes(k) || !(k in expected))) return json({ error: "Invalid organize recovery" }, 400);
          try { updated = await db.updateOrganizeIfUnchanged(id, updates, expected); }
          catch (e) { if (e?.code === "ORGANIZE_CONFLICT") return json({ error: "Collection or tags changed elsewhere. Review before saving again." }, 409); throw e; }
        } else updated = await db.update(id, updates);
        if (!updated) return json({ error: "Not found" }, 404);
        return json(updated);
      }
      if (method === "DELETE") {
        const ok = await db.remove(id);
        if (!ok) return json({ error: "Not found" }, 404);
        return json({ ok: true });
      }
    }

    if (path === "/api/demo" && method === "DELETE") {
      return json({ deleted: await db.clearDemo() });
    }

    if (path === "/api/export" && method === "GET") {
      const items = await db.list();
      return new Response(JSON.stringify(items, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": "attachment; filename=reelroom-library.json",
          "Cache-Control": "no-store",
        },
      });
    }

    if (path === "/api/import" && method === "POST") {
      let body = await readBody(req);
      if (body && !Array.isArray(body) && Array.isArray(body.items)) body = body.items;
      if (!Array.isArray(body)) return json({ error: "Expected a JSON array of items" }, 400);
      let toInsert = []; const errors = [];
      const seen = new Set();
      const truncated = Math.max(0, body.length - MAX_ITEMS);
      const existingItems = await db.list();
      const existingIds = new Set(existingItems.map((i) => i.id));
      for (const entry of body.slice(0, MAX_ITEMS)) {
        if (!entry || typeof entry !== "object" || !entry.url) { errors.push({ url: String(entry), error: "Missing url" }); continue; }
        try {
          const parsed = await parseUrl(entry.url);
          if (seen.has(parsed.canonical_url)) continue;
          seen.add(parsed.canonical_url);
          const item = normalizeItemInput(entry, parsed, env);
          // Preserve user data from the export when present.
          // v32: repair ids to the URL-safe character set so every imported video
          // can still be edited / deleted; fall back to a fresh id on collision.
          if (entry.id) {
            let id = String(entry.id).replace(/[^A-Za-z0-9-]/g, "-").slice(0, 64);
            if (!id || existingIds.has(id)) id = crypto.randomUUID();
            item.id = id;
            existingIds.add(id);
          }
          if (entry.created_at) item.created_at = String(entry.created_at);
          if (typeof entry.watched === "boolean") item.watched = entry.watched;
          if (typeof entry.favorite === "boolean") item.favorite = entry.favorite;
          item.metadata_status = entry.metadata_status === "ok" ? "ok" : item.metadata_status;
          toInsert.push(item);
        } catch (e) {
          errors.push({ url: entry.url, error: e.message });
        }
      }
      const remaining = Math.max(0, MAX_ITEMS - existingItems.length);
      let skippedFull = 0;
      if (toInsert.length > remaining) { skippedFull = toInsert.length - remaining; toInsert = toInsert.slice(0, remaining); }
      const result = await db.insertMany(toInsert);
      const warnings = [];
      if (truncated) warnings.push(`Only the first ${MAX_ITEMS} items were processed; ${truncated} more were ignored.`);
      if (skippedFull) warnings.push(`Library is full (max ${MAX_ITEMS}); ${skippedFull} items were not added.`);
      return json({ added: result.added.length, duplicates: result.duplicates.length, errors, warnings });
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    // Only collection-edit diagnostics are sanitised. Do not log or return
    // item IDs, URLs, captions, collection names or raw exception text.
    if (method === "PATCH" && /^\/api\/items\/[A-Za-z0-9-]+$/.test(path)) {
      const code = classifySaveError(e);
      const requestId = crypto.randomUUID();
      console.error(JSON.stringify({ event: "organize_save_failure", code, requestId, time: new Date().toISOString() }));
      return json({ error: "Unable to save changes", diagnostic: { code, requestId } }, 500);
    }
    return json({ error: e.message || "Server error" }, 500);
  }
}
