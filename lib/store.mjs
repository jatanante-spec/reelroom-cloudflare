// Data layer for ReelRoom on Cloudflare D1.
// The whole library is stored as one JSON document in a single row, with a
// version column giving us compare-and-swap writes (safe read-modify-write
// even with concurrent requests). The storage backend is an adapter, so the
// library logic below is identical in production and in tests.
//
// Multi-user later: add a user_id column and key reads/writes by it. The
// repository interface below does not need to change.

export const LIBRARY_KEY = "library";
export const TABLE = "library";
const MAX_RETRIES = 25;

export function now() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function cleanTags(value) {
  if (value == null) return [];
  const arr = Array.isArray(value) ? value : String(value).split(/[,\n]/);
  const out = [];
  for (let t of arr) {
    t = String(t).trim().replace(/^#+/, "");
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t.slice(0, 40));
    if (out.length >= 20) break;
  }
  return out;
}

const DEMO = [
  { url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", title: "Me at the zoo", author: "jawed", tags: ["demo", "history"] },
  { url: "https://www.youtube.com/watch?v=h6fcK_fRYaI", title: "The Egg — A Short Story", author: "Kurzgesagt – In a Nutshell", tags: ["demo", "animation", "science"] },
  { url: "https://www.youtube.com/watch?v=OmJ-4B-mS-Y", title: "The Map of Mathematics", author: "Domain of Science", tags: ["demo", "math", "science"] },
  { url: "https://www.youtube.com/watch?v=fJ9rUzIMcZQ", title: "Queen – Bohemian Rhapsody (Official Video Remastered)", author: "Queen Official", tags: ["demo", "music"] },
  { url: "https://www.youtube.com/watch?v=9bZkp7q19f0", title: "PSY - GANGNAM STYLE M/V", author: "officialpsy", tags: ["demo", "music"] },
  { url: "https://www.tiktok.com/@scout2015/video/6718335390845095173", title: "TikTok demo video", author: "@scout2015", tags: ["demo"], platform: "tiktok", media_type: "video", external_id: "6718335390845095173" },
  { url: "https://www.instagram.com/p/B7hAEQ7l3y5/", title: "Earth from the ISS (NASA photo)", author: "@nasa", tags: ["demo", "space", "photo"], platform: "instagram", media_type: "post", external_id: "B7hAEQ7l3y5" },
  { url: "https://www.facebook.com/NASA/videos/695595847675337/", title: "Watch NASA and SpaceX Launch Astronauts to Space!", author: "NASA", tags: ["demo", "space"], platform: "facebook", media_type: "video", external_id: "695595847675337" },
];

function demoParsed(entry) {
  const u = new URL(entry.url);
  if (entry.platform === "youtube" || u.hostname.includes("youtube")) {
    const id = u.searchParams.get("v");
    return {
      platform: "youtube", media_type: "video", external_id: id,
      canonical_url: `https://www.youtube.com/watch?v=${id}`,
      embed_url: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`,
      thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  if (entry.platform === "tiktok") {
    return {
      platform: "tiktok", media_type: "video", external_id: entry.external_id,
      canonical_url: entry.url,
      embed_url: `https://www.tiktok.com/player/v1/${entry.external_id}?autoplay=1&music_info=1&description=1`,
      thumbnail_url: null,
    };
  }
  if (entry.platform === "instagram") {
    return {
      platform: "instagram", media_type: "post", external_id: entry.external_id,
      canonical_url: entry.url,
      embed_url: `https://www.instagram.com/p/${entry.external_id}/embed/captioned/`,
      thumbnail_url: null,
    };
  }
  return {
    platform: "facebook", media_type: "video", external_id: entry.external_id,
    canonical_url: entry.url,
    embed_url: "https://www.facebook.com/plugins/video.php?" + new URLSearchParams({ href: entry.url, show_text: "false", autoplay: "true", mute: "0" }),
    thumbnail_url: null,
  };
}

export function makeDemoLibrary() {
  const stamp = now();
  const items = DEMO.map((entry) => {
    const parsed = demoParsed(entry);
    return {
      id: crypto.randomUUID(),
      url: entry.url,
      ...parsed,
      title: entry.title,
      author: entry.author || null,
      tags: entry.tags || ["demo"],
      collection: "Demo",
      notes: "Demo item — clear the demo collection to start your own library.",
      favorite: false,
      watched: false,
      demo: true,
      metadata_status: parsed.platform === "youtube" ? "ok" : "manual",
      created_at: stamp,
      updated_at: stamp,
    };
  });
  return { version: 1, seeded: true, items };
}

export function emptyLibrary() {
  return { version: 1, seeded: true, items: [] };
}

// ---------------------------------------------------------------------------
// Storage adapters
// ---------------------------------------------------------------------------
// An adapter supplies two operations:
//   read()                     -> { data: object|null, version: number|null }
//                                data must be an independent mutable snapshot
//   write(data, expectVersion) -> boolean  (true when the write landed)
// expectVersion === null means "only write if the row does not exist yet".

export function d1Adapter(db) {
  let ready = null;
  function init() {
    if (!ready) {
      ready = db
        .prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (id INTEGER PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL)`)
        .run();
    }
    return ready;
  }
  return {
    async read() {
      await init();
      const row = await db.prepare(`SELECT data, version FROM ${TABLE} WHERE id = 1`).first();
      if (!row) return { data: null, version: null };
      return { data: JSON.parse(row.data), version: row.version };
    },
    // Read just one item; JSON traversal happens in SQLite, not in Worker JS.
    async readItem(id) {
      await init();
      const row = await db.prepare(`SELECT j.value AS item, j.key AS item_index, library.version AS version FROM ${TABLE} AS library, json_each(library.data, '$.items') AS j WHERE library.id = 1 AND json_extract(j.value, '$.id') = ? LIMIT 1`).bind(id).first();
      return row ? { item: JSON.parse(row.item), index: Number(row.item_index), version: row.version } : null;
    },
    // v49: delete one item inside SQLite. The library JSON is ~1.4MB;
    // parsing + restringifying it in the Worker on every delete can hit
    // the free-tier CPU limit and surface as a 503.
    async removeItemAt(index, version) {
      await init();
      const res = await db.prepare(`UPDATE ${TABLE} SET data = json_remove(data, '$.items[' || CAST(? AS INTEGER) || ']'), version = version + 1 WHERE id = 1 AND version = ?`).bind(index, version).run();
      return (res?.meta?.changes ?? 0) > 0;
    },
    async writeItem(index, item, version) {
      await init();
      const res = await db.prepare(`UPDATE ${TABLE} SET data = json_set(data, '$.items[' || CAST(? AS INTEGER) || ']', json(?)), version = version + 1 WHERE id = 1 AND version = ?`).bind(index, JSON.stringify(item), version).run();
      return (res?.meta?.changes ?? 0) > 0;
    },
    // v50: same lightweight treatment for saving. Look up a duplicate and
    // append inside SQLite instead of unpacking the whole library in JS.
    async readByCanonical(canonical) {
      await init();
      const row = await db.prepare(`SELECT library.version AS version, (SELECT j.value FROM json_each(library.data, '$.items') AS j WHERE json_extract(j.value, '$.canonical_url') = ? LIMIT 1) AS item FROM ${TABLE} AS library WHERE library.id = 1`).bind(canonical).first();
      return row ? { item: row.item ? JSON.parse(row.item) : null, version: row.version } : null;
    },
    async appendItem(item, version) {
      await init();
      const res = await db.prepare(`UPDATE ${TABLE} SET data = json_insert(data, '$.items[#]', json(?)), version = version + 1 WHERE id = 1 AND version = ?`).bind(JSON.stringify(item), version).run();
      return (res?.meta?.changes ?? 0) > 0;
    },
    // v53: find expired Facebook thumbnails inside SQLite. oe is a hex
    // expiry; equal-length hex strings compare correctly as text.
    async expiredFacebookThumbnails(thresholdHex, limit, force = false) {
      await init();
      const where = `json_extract(j.value, '$.platform') = 'facebook'
        AND coalesce(json_extract(j.value, '$.thumbnail_custom'), 0) = 0
        AND json_extract(j.value, '$.thumbnail_url') LIKE '%fbcdn.net%'
        AND substr(json_extract(j.value, '$.thumbnail_url'), instr(json_extract(j.value, '$.thumbnail_url'), 'oe=') + 3, 8) <= ?
        AND (? = 1 OR json_extract(j.value, '$.thumbnail_refresh_attempt_at') IS NULL
             OR json_extract(j.value, '$.thumbnail_refresh_attempt_at') < datetime('now', '-2 hours'))`;
      const rows = await db.prepare(`SELECT j.value AS item FROM ${TABLE} AS library, json_each(library.data, '$.items') AS j WHERE library.id = 1 AND ${where} ORDER BY substr(json_extract(j.value, '$.thumbnail_url'), instr(json_extract(j.value, '$.thumbnail_url'), 'oe=') + 3, 8) LIMIT ?`).bind(thresholdHex, force ? 1 : 0, limit).all();
      const count = await db.prepare(`SELECT count(*) AS n FROM ${TABLE} AS library, json_each(library.data, '$.items') AS j WHERE library.id = 1 AND ${where}`).bind(thresholdHex, force ? 1 : 0).first();
      return { items: (rows?.results || []).map(r => JSON.parse(r.item)), total: Number(count?.n || 0) };
    },
    // v100: missing TikTok/web thumbnails queried in SQLite, no library unpack
    async missingThumbnails(limit = 12) {
      await init();
      const rows = await db.prepare(`SELECT j.value AS item FROM ${TABLE} AS library, json_each(library.data, '$.items') AS j WHERE library.id = 1 AND json_extract(j.value, '$.thumbnail_url') IS NULL AND coalesce(json_extract(j.value, '$.thumbnail_custom'),0)=0 AND json_extract(j.value, '$.platform') IN ('tiktok','web') LIMIT ?`).bind(limit).all();
      return (rows?.results || []).map(r => JSON.parse(r.item));
    },
    async write(data, expectVersion) {
      await init();
      const json = JSON.stringify(data);
      if (expectVersion == null) {
        // Insert only if absent; INSERT OR IGNORE makes this atomic.
        const res = await db
          .prepare(`INSERT OR IGNORE INTO ${TABLE} (id, data, version) VALUES (1, ?, 1)`)
          .bind(json)
          .run();
        return (res?.meta?.changes ?? 0) > 0;
      }
      const res = await db
        .prepare(`UPDATE ${TABLE} SET data = ?, version = version + 1 WHERE id = 1 AND version = ?`)
        .bind(json, expectVersion)
        .run();
      return (res?.meta?.changes ?? 0) > 0;
    },
  };
}

// In-memory adapter with the same compare-and-swap semantics, for tests.
export function memoryAdapter() {
  let data = null;
  let version = null;
  return {
    async read() {
      return { data: data == null ? null : structuredClone(data), version };
    },
    async write(next, expectVersion) {
      if (expectVersion == null) {
        if (data != null) return false;
        data = structuredClone(next);
        version = 1;
        return true;
      }
      if (version !== expectVersion) return false;
      data = structuredClone(next);
      version = version + 1;
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------
export function makeRepo(adapter, opts = {}) {
  const noSeed = Boolean(opts.noSeed);
  const blank = () => (noSeed ? emptyLibrary() : makeDemoLibrary());

  async function read() {
    return adapter.read();
  }

  async function ensureSeeded() {
    const { data } = await read();
    if (data) return data;
    const lib = blank();
    if (await adapter.write(lib, null)) return lib;
    const again = await read();
    return again.data || lib;
  }

  // Apply a mutation with optimistic concurrency control.
  // fn receives a mutable library object and returns the response payload.
  async function mutate(fn) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data, version } = await read();
      // Both adapters return an independent snapshot: D1 JSON.parse creates
      // one and memoryAdapter.read clones its data. Re-cloning a whole growing
      // library on every write wastes CPU and memory and can trigger 1102.
      // After a CAS loss we discard this snapshot and read a new one.
      const base = data || blank();
      const result = await fn(base);
      if (await adapter.write(base, data ? version : null)) return result;
      // Someone else wrote first; back off briefly and retry with fresh data.
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
    }
    throw new Error("Could not save (too many concurrent writes). Please try again.");
  }

  return {
    read,
    ensureSeeded,
    mutate,
    missingThumbnails: adapter.missingThumbnails ? (limit) => adapter.missingThumbnails(limit) : null,
    expiredFacebookThumbnails: adapter.expiredFacebookThumbnails
      ? (thresholdHex, limit, force) => adapter.expiredFacebookThumbnails(thresholdHex, limit, force)
      : null,

    async list() {
      const lib = await ensureSeeded();
      return lib.items.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
    },

    async findById(id) {
      if (adapter.readItem) return (await adapter.readItem(id))?.item || null;
      const lib = await ensureSeeded();
      return lib.items.find(i => i.id === id) || null;
    },

    async findByCanonical(canonical) {
      const lib = await ensureSeeded();
      return lib.items.find((i) => i.canonical_url === canonical) || null;
    },

    async insert(item) {
      if (adapter.readByCanonical && adapter.appendItem) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readByCanonical(item.canonical_url);
          if (!snapshot) break; // no library row yet — seed via mutate below
          if (snapshot.item) return { item: snapshot.item, duplicate: true };
          if (await adapter.appendItem(item, snapshot.version)) return { item, duplicate: false };
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        if (await adapter.readByCanonical(item.canonical_url)) {
          throw new Error("Could not save (too many concurrent writes). Please try again.");
        }
      }
      return mutate((lib) => {
        const existing = lib.items.find((i) => i.canonical_url === item.canonical_url);
        if (existing) return { item: existing, duplicate: true };
        lib.items.push(item);
        return { item, duplicate: false };
      });
    },

    async insertMany(items) {
      return mutate((lib) => {
        const added = [], duplicates = [];
        for (const item of items) {
          const existing = lib.items.find((i) => i.canonical_url === item.canonical_url);
          if (existing) duplicates.push(existing);
          else { lib.items.push(item); added.push(item); }
        }
        return { added, duplicates };
      });
    },

    async update(id, updates) {
      // v50: favourite / watched / progress / edit-save go through the
      // item-level path too, so they cannot hit the whole-library 503.
      if (adapter.readItem && adapter.writeItem) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readItem(id);
          if (!snapshot) return null;
          const item = Object.assign(snapshot.item, updates, { updated_at: now() });
          if (await adapter.writeItem(snapshot.index, item, snapshot.version)) return item;
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        throw new Error("Could not save (too many concurrent writes). Please try again.");
      }
      return mutate((lib) => {
        const item = lib.items.find((i) => i.id === id);
        if (!item) return null;
        Object.assign(item, updates, { updated_at: now() });
        return item;
      });
    },

    // Guard recovery writes against changes made after the organizer opened.
    // The check runs on every CAS retry, not just before the database write.
    async updateOrganizeIfUnchanged(id, updates, expected) {
      const checkAndUpdate = (item) => {
        for (const key of Object.keys(updates)) {
          const normalize = v => key === "tags" ? (Array.isArray(v) ? v : []) : String(v || "");
          if (JSON.stringify(normalize(item[key])) !== JSON.stringify(normalize(expected[key]))) {
            const err = new Error("Organize fields changed"); err.code = "ORGANIZE_CONFLICT"; throw err;
          }
        }
        Object.assign(item, updates, { updated_at: now() });
        return item;
      };
      if (adapter.readItem && adapter.writeItem) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readItem(id);
          if (!snapshot) return null;
          const item = checkAndUpdate(snapshot.item);
          if (await adapter.writeItem(snapshot.index, item, snapshot.version)) return item;
          await new Promise(r => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        throw new Error("Could not save (too many concurrent writes). Please try again.");
      }
      return mutate((lib) => {
        const item = lib.items.find((i) => i.id === id);
        return item ? checkAndUpdate(item) : null;
      });
    },

    // Only fill missing preview fields; never replace custom or existing edits.
    async fillFacebookPostPreview(id, expectedUrl, preview) {
      const update = item => {
        if (item.platform !== "facebook" || (item.canonical_url || item.url) !== expectedUrl) return false;
        let changed = false;
        if (!item.post_text && preview.caption) { item.post_text = preview.caption; item.post_text_fetched = true; changed = true; }
        if (!item.thumbnail_url && !item.thumbnail_custom && preview.image) { item.thumbnail_url = preview.image; item.post_image_source = "plugin"; changed = true; }
        if (changed) { item.metadata_status = "ok"; item.updated_at = now(); }
        return changed;
      };
      if (adapter.readItem && adapter.writeItem) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readItem(id); if (!snapshot) return null;
          if (!update(snapshot.item)) return snapshot.item;
          if (await adapter.writeItem(snapshot.index, snapshot.item, snapshot.version)) return snapshot.item;
          await new Promise(r => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        throw new Error("Could not save (too many concurrent writes). Please try again.");
      }
      return mutate(lib => { const item = lib.items.find(i => i.id === id); if (!item) return null; update(item); return item; });
    },

    async updateMany(updatesById) {
      // v97: item-level writes; whole-library rewrite 503s at ~900 items
      if (adapter.readItem && adapter.writeItem) {
        let count = 0;
        for (const [id, upd] of Object.entries(updatesById)) {
          for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
            const snapshot = await adapter.readItem(id); if (!snapshot) break;
            Object.assign(snapshot.item, upd, { updated_at: now() });
            if (await adapter.writeItem(snapshot.index, snapshot.item, snapshot.version)) { count++; break; }
            await new Promise(r => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
          }
        }
        return count;
      }
      return mutate((lib) => {
        let count = 0;
        for (const item of lib.items) {
          const upd = updatesById[item.id];
          if (upd) { Object.assign(item, upd, { updated_at: now() }); count++; }
        }
        return count;
      });
    },

    // Complete a newly saved item's preview without clobbering edits made
    // during the network request, even if another request won the CAS retry.
    async applyBackgroundMetadataIfUnchanged(original, updates) {
      return mutate((lib) => {
        const current = lib.items.find(i => i.id === original.id);
        if (!current || (current.metadata_fetched_at || null) !== (original.metadata_fetched_at || null)) return false;
        for (const [key, value] of Object.entries(updates)) {
          if (key === "thumbnail_url" && current.thumbnail_custom) continue;
          if (JSON.stringify(current[key] ?? null) === JSON.stringify(original[key] ?? null)) current[key] = value;
        }
        current.updated_at = now();
        return true;
      });
    },

    // Apply thumbnail refresh only if no one changed the image while Facebook
    // was being queried. The condition runs inside the CAS retry transaction.
    async updateThumbnailIfUnchanged(id, expected, updates) {
      if (adapter.readItem && adapter.writeItem) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readItem(id);
          if (!snapshot) return false;
          const item = snapshot.item;
          if (item.thumbnail_custom || (item.thumbnail_url || null) !== (expected || null)) return false;
          Object.assign(item, updates, { updated_at: now() });
          if (await adapter.writeItem(snapshot.index, item, snapshot.version)) return true;
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        return false;
      }
      return mutate((lib) => {
        const item = lib.items.find(i => i.id === id);
        if (!item || item.thumbnail_custom || (item.thumbnail_url || null) !== (expected || null)) return false;
        Object.assign(item, updates, { updated_at: now() });
        return true;
      });
    },

    async remove(id) {
      if (adapter.readItem && adapter.removeItemAt) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
          const snapshot = await adapter.readItem(id);
          if (!snapshot) return false;
          if (await adapter.removeItemAt(snapshot.index, snapshot.version)) return true;
          await new Promise((r) => setTimeout(r, 5 + Math.random() * 25 * (attempt + 1)));
        }
        throw new Error("Could not save (too many concurrent writes). Please try again.");
      }
      return mutate((lib) => {
        const idx = lib.items.findIndex((i) => i.id === id);
        if (idx === -1) return false;
        lib.items.splice(idx, 1);
        return true;
      });
    },

    async clearDemo() {
      return mutate((lib) => {
        const before = lib.items.length;
        lib.items = lib.items.filter((i) => !i.demo);
        return before - lib.items.length;
      });
    },
  };
}
