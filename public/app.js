/* ReelRoom frontend */
(() => {
  "use strict";

  const REELROOM_VERSION = "v100";
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const facebookLoginText = item => item.platform === "facebook" && /^log in to facebook to start sharing and connecting with your friends, family and people you know\.?$/i.test(String(item.post_text || "").trim());

  const state = {
    items: [],
    view: "all",          // all | favorites | unwatched
    platform: "",
    collection: "",
    tag: "",
    search: "",
    sort: "newest",
    playerIndex: -1,
    playerQueue: null, // keep the open viewing order stable when organizing changes a filter
    playerBaseQueue: null, // original viewing order while shuffle is enabled
    forYouOpen: false, forYouMode: "mix", forYouQueue: [], forYouIndex: 0, forYouPlaying: false,
    editingId: null,
    pollTimer: null,
    fbUseAlt: false,
    useBackup: null,
    playerView: "big",   // big | details — v13 opens big by default
    moreOpen: false,
    controlsHiddenByUser: false,
    backGuardOpen: false,
    lastBackPress: 0,
    playerHistoryActive: false,
    pendingTikTokSeek: 0,
    undoId: null,
    undoTimer: null,
    orgColTouched: false,  // v36: has a collection actually been chosen?
    orgTagsClear: false,   // v36: clear the tags instead of adding to them
    orgSingle: false,      // v36: one video (exact edit) or many (add only)
    pendingShare: null,   // v35: a link shared while signed out
    authed: true,         // v35: false once the server says we are signed out
    loading: true,        // v39: true until the first library load settles
    loadError: "",        // v39: first-load failure message, shown with a retry
    swipeTouch: null,
    navAutoplayAt: 0,
    autoplayNudgeTimers: [],
    fbNativeVideo: null,
    fbStreamSeq: 0,
    fbStreamFailed: new Set(),
    // v33: the small Facebook file kept as a safety net, and the resolution of
    // the file actually being played.
    fbSmallUrl: null,
    fbResolution: 0,
    lastAddedId: null,
    lastAddedTimer: null,
    dockHidden: false,
    dockLastY: 0,
    topHidden: false,
    topLastY: 0,
    searchOpen: false,
    mediaFilter: "",
    healthOpen: false,
    homeForYouIds: null, // v93: stable For You shelf picks for this session
    monthFilter: "",
    selecting: false,
    selected: new Set(),
    orgIds: [],
    orgCol: "",
    orgTags: new Set(),
    lpSuppress: 0,
    groups: [],
    renamingCollection: "",
    modalGuard: false,
    modalGuardFromPop: false,
    modalFocusFor: null,
    modalReturnFocus: null,
    lastClipText: "",
    lastClipAt: 0,
    clipUrl: "",
  };

  const PLATFORM_LABEL = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", web: "Website" };
  const PLATFORM_ICON = { youtube: "▶", tiktok: "♪", instagram: "◉", facebook: "f", web: "🌐" };
  const TYPE_LABEL = { video: "Video", short: "Short", reel: "Reel", image: "Image", post: "Post", page: "Page" };

  // ---------- utils ----------
  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function safeUrl(u) {
    try {
      const p = new URL(u);
      return (p.protocol === "http:" || p.protocol === "https:") ? p.href : "";
    } catch { return ""; }
  }
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    // Inspect only a few known Cloudflare error signatures. Never retain or
    // display the response body, which might contain private information.
    let data = {}, platformCode = "";
    if (res.ok) data = await res.json().catch(() => ({}));
    else {
      const raw = await res.text().catch(() => "");
      try { data = JSON.parse(raw); } catch {}
      if (/\b(?:error\s*)?1102\b/i.test(raw) && /cloudflare|worker|resource limit/i.test(raw)) platformCode = "CF_1102_RESOURCE_LIMIT";
      else if (/\b(?:error\s*)?1027\b/i.test(raw) && /cloudflare|worker/i.test(raw)) platformCode = "CF_1027_REQUEST_LIMIT";
      else if (/\b(?:error\s*)?1015\b/i.test(raw) && /cloudflare|rate limit/i.test(raw)) platformCode = "CF_1015_RATE_LIMIT";
    }
    if (res.status === 401 && !path.startsWith("/api/login") && !path.startsWith("/api/me")) {
      state.authed = false; // v39: no guest mode — hide the library behind sign-in
      showLogin();
      const error = new Error("Please sign in"); error.status = 401; throw error;
    }
    if (!res.ok) {
      const error = new Error(data.error || `Request failed (${res.status})`); error.status = res.status;
      const d = data.diagnostic || {}; error.diagCode = /^[A-Z_]{3,32}$/.test(d.code || "") ? d.code : "";
      error.diagId = /^[a-f0-9-]{36}$/i.test(d.requestId || "") ? d.requestId : "";
      error.diagPlatformCode = platformCode;
      const ray = res.headers.get("cf-ray") || ""; error.diagRay = /^[a-z0-9-]{6,40}$/i.test(ray) ? ray : "";
      throw error;
    }
    return data;
  }
  let toastTimer;
  function hideToast() { const el = $("#toast"); if (el) el.hidden = true; }
  function toast(msg, action) {
    const el = $("#toast");
    const txt = $("#toastText");
    const btn = $("#toastAction");
    if (txt) txt.textContent = msg; else el.textContent = msg;
    if (btn) {
      if (action) {
        btn.hidden = false; btn.textContent = action.label;
        btn.onclick = () => { hideToast(); try { action.fn(); } catch {} };
      } else { btn.hidden = true; btn.onclick = null; }
    }
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 5200 : 3200);
  }
  function debounce(fn, ms) {
    let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  // ---------- data ----------
  // v93: background reloads (metadata/thumbnail repair) pass { silent: true }:
  // the library is already on screen, so a transient server busy (503) must
  // not toast "Request failed" at John, and callers get false so they back
  // off instead of retrying every second. User-initiated loads still report.
  async function loadItems(opts = {}) {
    const silent = !!opts.silent && state.items.length > 0;
    if (!state.items.length) { state.loading = true; state.loadError = ""; }
    try {
      const fresh = await api("/api/items");
      // v37: a background refresh must not undo a change made a moment ago
      // (marking a link as visited, for example) — keep the newer copy until
      // the server has caught up with it.
      const local = new Map(state.items.map((i) => [i.id, i]));
      state.items = fresh.map((i) => {
        const old = local.get(i.id);
        if (old && String(old.updated_at || "") > String(i.updated_at || "")) return old;
        return i;
      });
      schedulePoll();
      scheduleFacebookThumbnails();
      return true;
    } catch (e) {
      if (e.status === 401) state.authed = false;
      else if (!state.items.length) state.loadError = e.message || "Something went wrong while loading.";
      if (state.items.length && !silent) toast(e.message);
      return false;
    } finally {
      // v39: whatever happened, the library area must show something —
      // videos, loading, signed-out, empty, or an error with retry.
      state.loading = false;
      render();
    }
  }
  // Refresh only expiring Facebook CDN pictures, in small batches while open.
  let thumbnailTimer = null;
  function thumbnailDueAt(item) {
    if (!item || item.platform !== "facebook" || item.media_type === "page" || item.thumbnail_custom) return null;
    try {
      const u = new URL(item.thumbnail_url || ""), host = u.hostname.toLowerCase();
      if (u.protocol !== "https:" || !(host === "fbcdn.net" || host.endsWith(".fbcdn.net"))) return null;
      const oe = u.searchParams.get("oe");
      if (!oe || !/^[0-9a-f]{6,12}$/i.test(oe)) return null;
      const last = Date.parse(item.thumbnail_refresh_attempt_at || "") || 0;
      return Math.max(parseInt(oe, 16) * 1000 - 24 * 3600000, last + 2 * 3600000);
    } catch { return null; }
  }
  function scheduleFacebookThumbnails(delayOverride) {
    clearTimeout(thumbnailTimer);
    const times = state.items.map(thumbnailDueAt).filter(t => t !== null);
    if (!times.length) return;
    const wait = delayOverride ?? Math.max(3000, Math.min(30 * 60000, Math.min(...times) - Date.now()));
    thumbnailTimer = setTimeout(async () => {
      if (document.hidden || !state.authed) { scheduleFacebookThumbnails(60000); return; }
      if (!$("#orgModal").hidden || !$("#editModal").hidden) { scheduleFacebookThumbnails(8000); return; }
      if (!state.items.some(i => { const due = thumbnailDueAt(i); return due !== null && due <= Date.now(); })) { scheduleFacebookThumbnails(); return; }
      try {
        await api("/api/refresh-facebook-thumbnails", {method:"POST"});
        if (!(await loadItems({ silent: true }))) scheduleFacebookThumbnails(5 * 60000);
      } catch { scheduleFacebookThumbnails(5 * 60000); }
    }, wait);
  }
  const META_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
  function needsMeta(item) {
    if (item.metadata_status === "pending") return true;
    if (item.platform === "web" && isLinkedInLink(item.canonical_url || item.url) && !item.thumbnail_custom && !(item.linkedin_preview_version >= 2)) {
      let generic = !item.thumbnail_url;
      try { generic ||= new URL(item.thumbnail_url).hostname.toLowerCase() === "static.licdn.com"; } catch {}
      if (generic) return true;
    }
    if (!["youtube", "tiktok", "instagram", "facebook"].includes(item.platform)) return false;
    // v38: a post's caption is fetched once, together with the rest of its
    // details. Once it has been looked for, it is never looked for again —
    // only an old copy of the details is refreshed, weeks later.
    if (isPostItem(item)) {
      if (item.platform === "facebook" && !item.post_image_checked) return true;
      // v44: a post still missing its photo retries daily, not never.
      if (item.platform === "facebook" && !item.thumbnail_url && !item.thumbnail_custom) {
        const last = Date.parse(item.post_image_attempt_at || "");
        if (!Number.isFinite(last) || Date.now() - last > 24 * 3600000) return true;
      }
      if (!item.post_text_fetched && !item.post_text_checked) return true;
      if (!item.metadata_fetched_at) return false;
      const at = Date.parse(item.metadata_fetched_at);
      if (!Number.isFinite(at)) return false;
      return Date.now() - at > META_REFRESH_MS;
    }
    if (!item.metadata_fetched_at) return true;
    const at = Date.parse(item.metadata_fetched_at);
    if (!Number.isFinite(at)) return true;
    return Date.now() - at > META_REFRESH_MS;
  }

  let metadataInFlight = false;
  function schedulePoll(delay = 1200) {
    clearTimeout(state.pollTimer);
    if (!metadataInFlight && state.items.some(needsMeta)) state.pollTimer = setTimeout(refreshPending, delay);
  }
  async function refreshPending() {
    clearTimeout(state.pollTimer);
    if (metadataInFlight) return;
    if (!$("#orgModal").hidden || !$("#editModal").hidden) { schedulePoll(8000); return; }
    metadataInFlight = true;
    let failed = false;
    try {
      await api("/api/refresh-pending", { method: "POST" });
      if (!(await loadItems({ silent: true }))) failed = true;
    } catch { failed = true; }
    finally { metadataInFlight = false; schedulePoll(failed ? 30000 : 1200); }
  }

  // ---------- auth ----------
  function showLogin() {
    $("#loginModal").hidden = false;
    setTimeout(() => $("#loginPassword").focus(), 50);
  }
  async function checkAuth() {
    try {
      const me = await api("/api/me");
      state.authed = me.authenticated !== false;
      $("#logoutBtn").hidden = !me.required || !me.authenticated;
      if (me.required && !me.authenticated) {
        state.loading = false;
        render(); // v39: signed-out state behind the dialog, never a black shell
        showLogin();
        return false;
      }
    } catch { state.authed = true; /* offline or error; try loading anyway */ }
    return true;
  }
  async function doLogin() {
    const pw = $("#loginPassword").value;
    try {
      await api("/api/login", { method: "POST", body: { password: pw } });
      $("#loginModal").hidden = true;
      $("#loginError").textContent = "";
      $("#loginPassword").value = "";
      $("#logoutBtn").hidden = false;
      state.authed = true;
      state.loadError = "";
      await loadItems();
      // v35: the link that was shared while signed out is saved now.
      if (state.pendingShare) {
        const s = state.pendingShare;
        state.pendingShare = null;
        handleSharedUrl(s.url, s.text);
      }
    } catch (e) {
      $("#loginError").innerHTML = `<span class="bad">${esc(e.message)}</span>`;
    }
  }
  async function doLogout() {
    try { await api("/api/logout", { method: "POST" }); } catch {}
    state.items = [];
    state.authed = false;
    state.loading = false;
    state.loadError = "";
    $("#logoutBtn").hidden = true;
    render();
    showLogin();
  }

  // Conservative suggestions, never automatic deletion. Generic platform titles
  // are common across unrelated videos and must not become duplicate matches.
  function duplicateGroups(items) {
    const videos = items.filter(i => !isLinkItem(i) && !isPostItem(i));
    const parent = videos.map((_, i) => i);
    const root = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const seen = new Map();
    const generic = /^(?:(?:facebook|youtube|instagram|tiktok|fb|reelroom)\s*)?(?:video|reel|reels|post|short|shorts|watch|clip|videos|untitled|link)(?:\s+(?:video|reel|post|short|shorts|clip))?$/i;
    videos.forEach((item, index) => {
      const keys = [];
      const title = String(item.title || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
      if (title.length >= 8 && !generic.test(title)) keys.push("title:" + title);
      if (item.external_id && item.platform) keys.push("id:" + item.platform + ":" + String(item.external_id));
      try { const u = new URL(item.canonical_url || item.url); u.hash = ""; u.searchParams.delete("utm_source"); u.searchParams.delete("utm_medium"); u.searchParams.delete("utm_campaign"); keys.push("url:" + u.toString().replace(/\/$/, "")); } catch {}
      keys.forEach(k => { if (seen.has(k)) parent[root(index)] = root(seen.get(k)); else seen.set(k, index); });
    });
    const groups = new Map(); videos.forEach((v,i) => { const k = root(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(v); });
    return [...groups.values()].filter(g => g.length > 1);
  }

  function hiddenCollections() { return Array.isArray(prefs.hiddenCollections) ? prefs.hiddenCollections : []; }
  function collectionIsHidden(item) { return !!item.collection && hiddenCollections().includes(item.collection); }
  function hideFilterActive() { return !state.collection && state.view !== "history" && state.view !== "duplicates"; }
  function showAllCollections() { prefs.hiddenCollections = []; savePrefs(); render(); }

  function filtered() {
    let list = state.items.slice();
    if (hideFilterActive()) list = list.filter(i => !collectionIsHidden(i));
    if (state.view === "favorites") list = list.filter((i) => i.favorite);
    if (state.view === "unwatched") list = list.filter((i) => !i.watched && !isLinkItem(i));
    if (state.view === "duplicates") { const ids = new Set(duplicateGroups(state.items).flat().map(i => i.id)); list = list.filter(i => ids.has(i.id)); }
    if (state.view === "history") list = list.filter((i) => !isLinkItem(i) && !isPostItem(i) && Number.isFinite(Date.parse(i.last_opened_at || "")));
    if (state.platform) list = list.filter((i) => i.platform === state.platform);
    if (state.collection) list = list.filter((i) => i.collection === state.collection);
    if (state.tag) list = list.filter((i) => (i.tags || []).some((t) => t.toLowerCase() === state.tag.toLowerCase()));
    if (state.mediaFilter === "posts") list = list.filter((i) => isPostItem(i));
    if (state.monthFilter) list = list.filter((i) => String(i.created_at || "").startsWith(state.monthFilter));
    if (state.search) {
      const q = state.search.toLowerCase();
      list = list.filter((i) =>
        [i.title, i.author, i.collection, i.notes, i.url, ...(i.tags || [])]
          .filter(Boolean).join(" ").toLowerCase().includes(q)
      );
    }
    const stamp = (i) => String(i.created_at || "");
    const sorters = {
      newest: (a, b) => stamp(b).localeCompare(stamp(a)),
      oldest: (a, b) => stamp(a).localeCompare(stamp(b)),
      title: (a, b) => String(a.title || "").localeCompare(String(b.title || "")),
      platform: (a, b) => String(a.platform || "").localeCompare(String(b.platform || "")) || stamp(b).localeCompare(stamp(a)),
    };
    if (state.view === "history") list.sort((a,b) => Date.parse(b.last_opened_at) - Date.parse(a.last_opened_at));
    else list.sort(sorters[state.sort] || sorters.newest);
    return list;
  }

  // ---------- render ----------
  function render() {
    const signedOut = state.authed === false;
    const list = signedOut ? [] : filtered();
    renderCounts();
    renderCollections();
    renderTags();
    renderChips();
    renderActiveFilters();
    renderGrid(list);
    renderContinue();
    renderHome(signedOut);
    syncDockNav(signedOut);
    renderSearchHub(signedOut);
    renderHealth(signedOut);
    $("#resultCount").textContent = `${list.length} of ${state.items.length} link${state.items.length === 1 ? "" : "s"}`;
    updateTopContext(list.length);
    updateScrollUI();
    $("#demoBanner").hidden = !state.items.some((i) => i.demo);
    const hiddenEmpty = !signedOut && !state.loading && !list.length && hideFilterActive() && hiddenCollections().length > 0;
    $("#hiddenCollectionsEmpty").hidden = !hiddenEmpty;
    // v39: exactly one of loading / signed-out / load-error / empty shows
    // when there are no cards — the library area is never blank black.
    $("#loadingState").hidden = signedOut || !state.loading || state.items.length > 0;
    $("#signedOutState").hidden = !signedOut;
    $("#loadErrorState").hidden = signedOut || state.loading || !state.loadError || state.items.length > 0;
    if (state.loadError) $("#loadErrorText").textContent = state.loadError + " Check your connection and try again.";
    const clearDemo = document.querySelector('[data-action="clear-demo"]');
    if (clearDemo) clearDemo.hidden = signedOut;
    $("#emptyState").hidden = signedOut || state.loading || !!state.loadError || list.length > 0 || hiddenEmpty || state.view === "history" || state.view === "duplicates";
    if (!$("#emptyState").hidden) renderEmptyState();
    $("#hiddenCollectionsNotice").hidden = !hiddenCollections().length;
    $("#hiddenCollectionsSummary").textContent = state.collection && hiddenCollections().includes(state.collection) ? `Viewing hidden collection “${state.collection}”` : `${hiddenCollections().length} collection${hiddenCollections().length === 1 ? "" : "s"} hidden from main list`;
    $("#duplicatesEmpty").hidden = signedOut || state.loading || list.length > 0 || state.view !== "duplicates";
    $("#duplicatesIntro").hidden = state.view !== "duplicates";
    document.body.classList.toggle("duplicates-view", state.view === "duplicates");
    $("#historyEmpty").hidden = signedOut || state.loading || list.length > 0 || state.view !== "history";
    $("#historyIntro").hidden = state.view !== "history";
    document.body.classList.toggle("watch-history-view", state.view === "history");
    $("#grid").hidden = list.length === 0;
    document.body.classList.toggle("for-you-open", state.forYouOpen);
    $("#fyPanel").hidden = !state.forYouOpen;
    if (state.forYouOpen) renderForYou();
  }

  // v41: an empty result says why. A search/filter that matched nothing is
  // not an empty library, and one "Clear everything" button is the way back.
  function renderEmptyState() {
    const icon = $("#emptyIcon"), title = $("#emptyTitle"), text = $("#emptyText");
    const add = $("#emptyAddBtn"), clear = $("#emptyClearBtn");
    if (!icon || !title || !text || !add || !clear) return;
    let ico = "🔍", head, body;
    if (!state.items.length) {
      ico = "📼"; head = "No links here yet";
      body = "Paste YouTube, TikTok, Instagram or Facebook links and they'll appear as a browsable wall.";
    } else if (state.search) {
      head = `No matches for \u201c${state.search}\u201d`;
      body = "Nothing in your library matches that search. Try different words, or clear everything to see your whole library.";
    } else if (state.view === "favorites") {
      ico = "☆"; head = "No favorites yet";
      body = "Tap the star on any video and it will show up here.";
    } else if (state.view === "unwatched") {
      ico = "✓"; head = "Nothing unwatched";
      body = "You've opened everything in this view. Clear everything to browse your whole library.";
    } else if (state.collection) {
      ico = "📁"; head = `Nothing in \u201c${state.collection}\u201d`;
      body = "No videos here match the current view. Clear everything to see your whole library.";
    } else if (state.tag) {
      head = `Nothing tagged #${state.tag}`;
      body = "No videos with that tag match the current view. Clear everything to see your whole library.";
    } else if (state.platform) {
      head = `No ${PLATFORM_LABEL[state.platform] || state.platform} videos here`;
      body = "You have saved videos, just none from this platform matching the current view.";
    } else {
      head = "Nothing here";
      body = "Clear everything to see your whole library.";
    }
    icon.textContent = ico; title.textContent = head; text.textContent = body;
    add.hidden = state.items.length > 0;
    clear.hidden = state.items.length === 0;
  }
  function clearEverything() {
    state.view = "all"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = "";
    state.mediaFilter = ""; state.monthFilter = "";
    const input = $("#searchInput"); if (input) input.value = "";
    render(); scrollToTop();
  }

  function renderCounts() {
    for (const p of Object.keys(PLATFORM_LABEL)) {
      const el = document.querySelector(`[data-count="${p}"]`);
      if (el) el.textContent = state.items.filter((i) => i.platform === p).length || "";
    }
    $$(".side-link[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view && !state.platform && !state.collection && !state.tag));
    $$(".platform-link").forEach((b) => b.classList.toggle("active", b.dataset.platform === state.platform));
  }

  function renderCollections() {
    const cols = [...new Set(state.items.map((i) => i.collection).filter(Boolean))].sort();
    const wrap = $("#collectionList");
    const videoCounts = new Map();
    for (const item of state.items) {
      if (item.collection) videoCounts.set(item.collection, (videoCounts.get(item.collection) || 0) + 1); // v74 count all items so counts agree
    }
    const choices = $("#collectionHideChoices");
    choices.innerHTML = cols.length ? cols.map(c => `<label class="collection-hide-choice"><input type="checkbox" data-hide-collection="${esc(c)}" ${hiddenCollections().includes(c) ? "checked" : ""}><span>Hide ${esc(c)}</span></label>`).join("") : `<p>No collections yet.</p>`;
    choices.querySelectorAll("input").forEach(input => input.addEventListener("change", () => {
      const name = input.dataset.hideCollection;
      prefs.hiddenCollections = input.checked ? [...new Set([...hiddenCollections(), name])] : hiddenCollections().filter(c => c !== name);
      savePrefs(); render();
      const focus = [...choices.querySelectorAll("input")].find(el => el.dataset.hideCollection === name); if (focus) focus.focus({preventScroll:true});
    }));
    $("#collectionShowAll").disabled = !hiddenCollections().length;
    wrap.innerHTML = cols.length
      ? cols.map((c) => {
        const n = videoCounts.get(c) || 0, hidden = hiddenCollections().includes(c);
        const countLabel = `${n} video${n === 1 ? "" : "s"}`;
        return `<div class="collection-row"><button class="side-link ${state.collection === c ? "active" : ""}" data-collection="${esc(c)}" aria-label="${esc(c)}, ${countLabel}${hidden ? ", hidden" : ""}" title="${esc(c)} · ${countLabel}${hidden ? " · hidden" : ""}"><span class="side-ico" aria-hidden="true">📁</span><span class="collection-name">${esc(c)}</span>${hidden ? '<span class="collection-hidden-label">hidden</span>' : ""}<span class="collection-video-count" aria-hidden="true">${n}</span></button><button class="side-rename" data-rename="${esc(c)}" title="Rename collection" aria-label="Rename ${esc(c)}">✎</button></div>`;
      }).join("")
      : `<div class="side-footer" style="margin:0;padding:4px 12px;">No collections yet</div>`;
    wrap.querySelectorAll("[data-collection]").forEach((b) => b.addEventListener("click", () => {
      if (state.forYouOpen) closeForYou();
      state.collection = state.collection === b.dataset.collection ? "" : b.dataset.collection;
      render();
      closeSidebar();
    }));
    wrap.querySelectorAll("[data-rename]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      openRenameCollection(b.dataset.rename);
    }));
  }

  // ---- v30: rename a collection label across all its videos ----
  function openRenameCollection(name) {
    state.renamingCollection = name;
    const n = state.items.filter((i) => i.collection === name).length;
    const sub = $("#renameSub"); if (sub) sub.textContent = `“${name}” · ${n} video${n === 1 ? "" : "s"}`;
    const inp = $("#renameInput"); if (inp) inp.value = name;
    $("#renameModal").hidden = false;
    updateDock(); updateTopbar();
    setTimeout(() => { if (inp) { inp.focus(); inp.select(); } }, 40);
  }
  async function saveRenameCollection() {
    const old = state.renamingCollection;
    const inp = $("#renameInput");
    const next = String(inp ? inp.value : "").trim();
    if (!next) { toast("Type a new name first"); return; }
    if (next === old) { $("#renameModal").hidden = true; return; }
    const ids = state.items.filter((i) => i.collection === old).map((i) => i.id);
    const btn = $("#renameSaveBtn"); btn.disabled = true; btn.textContent = "Renaming…";
    let ok = 0; const failed = [];
    for (const id of ids) {
      try {
        const updated = await api(`/api/items/${id}`, { method: "PATCH", body: { collection: next } });
        const idx = state.items.findIndex((i) => i.id === id);
        if (idx >= 0) state.items[idx] = updated;
        ok++;
      } catch { failed.push(id); }
    }
    btn.disabled = false; btn.textContent = "Rename on all videos";
    if (state.collection === old && !failed.length) state.collection = next;
    if (ok && hiddenCollections().includes(old)) { prefs.hiddenCollections = [...new Set([...hiddenCollections(), next])]; if (!failed.length) prefs.hiddenCollections = prefs.hiddenCollections.filter(c => c !== old); savePrefs(); }
    if (!failed.length) {
      $("#renameModal").hidden = true;
      render();
      toast(`Renamed to “${next}” on ${ok} video${ok === 1 ? "" : "s"}`);
    } else {
      render();
      toast(`Renamed ${ok} of ${ids.length} — ${failed.length} failed. Try again to finish the rest.`);
    }
  }

  function renderTags() {
    const tags = [...new Set(state.items.flatMap((i) => i.tags || []))].sort();
    const wrap = $("#tagCloud");
    wrap.innerHTML = tags.length
      ? tags.map((t) => `<button class="tag-pill ${state.tag.toLowerCase() === t.toLowerCase() ? "active" : ""}" data-tag="${esc(t)}">#${esc(t)}</button>`).join("")
      : `<span class="side-footer" style="margin:0;padding:0 4px;">No tags yet</span>`;
    wrap.querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => {
      if (state.forYouOpen) closeForYou();
      state.tag = state.tag === b.dataset.tag ? "" : b.dataset.tag;
      render();
      closeSidebar();
    }));
  }

  // v40: keep the selected platform pill visible. Picking a platform from
  // the sidebar or Jump-to used to leave the highlighted pill off-screen
  // with no indication a filter was active.
  let lastSyncedPlatform = null;
  function syncChipFades() {
    const wrap = $("#platformChipsWrap");
    const row = $("#platformChips");
    if (!wrap || !row) return;
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle("can-scroll-left", row.scrollLeft > 4);
    wrap.classList.toggle("can-scroll-right", max > 4 && row.scrollLeft < max - 4);
  }
  function renderChips() {
    $$("#platformChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.platform === state.platform));
    const row = $("#platformChips");
    if (row && state.platform !== lastSyncedPlatform) {
      lastSyncedPlatform = state.platform;
      const active = row.querySelector(".chip.active");
      if (active && row.scrollWidth > row.clientWidth) {
        const left = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
        try { row.scrollTo({ left: Math.max(0, left), behavior: "smooth" }); } catch { row.scrollLeft = Math.max(0, left); }
      }
    }
    syncChipFades();
  }

  function renderActiveFilters() {
    const parts = [];
    if (state.view !== "all") parts.push({ label: state.view === "favorites" ? "Favorites" : state.view === "history" ? "Watch history" : state.view === "duplicates" ? "Possible duplicates" : "Unwatched", clear: () => { state.view = "all"; } });
    if (state.platform) parts.push({ label: PLATFORM_LABEL[state.platform] || state.platform, clear: () => { state.platform = ""; } });
    if (state.collection) parts.push({ label: `Collection: ${state.collection}`, clear: () => { state.collection = ""; } });
    if (state.tag) parts.push({ label: `#${state.tag}`, clear: () => { state.tag = ""; } });
    if (state.search) parts.push({ label: `Search: “${state.search}”`, clear: () => { state.search = ""; $("#searchInput").value = ""; } });
    if (state.mediaFilter === "posts") parts.push({ label: "Posts only", clear: () => { state.mediaFilter = ""; } });
    if (state.monthFilter) parts.push({ label: "Added this month", clear: () => { state.monthFilter = ""; } });
    const wrap = $("#activeFilters");
    wrap.innerHTML = parts.map((p, idx) => `<span class="filter-tag">${esc(p.label)} <button data-idx="${idx}" aria-label="Remove filter">✕</button></span>`).join("");
    wrap.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { parts[+b.dataset.idx].clear(); render(); }));
  }

  // Thumbnail resolution. Some platforms give us one directly; for others we can
  // build a public preview-image URL from the link itself. Nothing is downloaded.
  function thumbnailFor(item) {
    const direct = safeUrl(item.thumbnail_url);
    if (direct) return direct;
    const canonical = safeUrl(item.canonical_url || item.url);
    if (item.platform === "instagram") {
      const m = canonical.match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/);
      if (m) return `https://www.instagram.com/${m[1]}/${m[2]}/media/?size=l`;
    }
    if (item.platform === "youtube") {
      const id = item.external_id || (canonical.match(/[?&]v=([A-Za-z0-9_-]{6,})/) || [])[1];
      if (id) return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    }
    return "";
  }

  // Facebook prefixes og:title with engagement counts, e.g.
  // "1M views \u00b7 15K reactions | How to manage your time". Strip that for display.
  function displayTitle(item) {
    const raw = String(item.title || item.url || "");
    const cleaned = raw.replace(
      /^(?:[\d.,]+\s*[KMBkmb]?\s*(?:views?|reactions?|likes?|comments?|shares?)\s*(?:[\u00b7\u2022]\s*)?)+\|\s*/i,
      ""
    ).trim();
    // v75: generic titles fall back to caption first line, then author.
    if (/^(facebook|instagram|tiktok|youtube)?\s*(post|reel|video)?$/i.test(cleaned) || /^https?:\/\//.test(cleaned)) {
      const caption = String(item.post_text || item.description || "").trim().split(/\n/)[0].trim();
      if (caption) return caption.length > 90 ? caption.slice(0, 87) + "…" : caption;
      if (item.author) return `${item.author} on ${PLATFORM_LABEL[item.platform] || item.platform}`;
    }
    return cleaned || raw;
  }

  // v52: Instagram's signed CDN links expire; its /media/ address for a
  // post or reel does not. Use it whenever the stored image is dead.
  function instagramMediaUrl(item) {
    if (!item || item.platform !== "instagram") return "";
    const m = String(item.canonical_url || item.url || "").match(/instagram\.com\/(p|reel|tv)\/([A-Za-z0-9_-]+)/);
    return m ? `https://www.instagram.com/${m[1]}/${m[2]}/media/?size=l` : "";
  }
  function thumbHtml(item) {
    // v37: a saved website shows a globe, not a play button.
    if (isLinkItem(item)) {
      const linkedin = isLinkedInLink(item.canonical_url || item.url);
      const image = thumbnailFor(item);
      return `<div class="thumb thumb-web">
        <span class="web-globe" aria-hidden="true">🌐</span>
        ${image ? `<img src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
        <span class="badge ${linkedin ? "linkedin" : "web"}">${linkedin ? "LinkedIn" : "Website"}</span>
        <span class="type-badge">Page</span>
        ${item.visited ? '<span class="watched-mark">✓ visited</span>' : ""}
        <div class="play-overlay link-open"><span>↗</span></div>
      </div>`;
    }
    const thumb = thumbnailFor(item);
    const ph = `<div class="thumb-placeholder ph-${item.platform}"><span class="big">${PLATFORM_ICON[item.platform] || "▶"}</span><span>${esc(PLATFORM_LABEL[item.platform] || item.platform)}</span></div>`;
    const igFallback = instagramMediaUrl(item);
    const img = thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy"${igFallback && igFallback !== thumb ? ` data-fallback="${esc(igFallback)}" onerror="if(this.dataset.fallback){this.src=this.dataset.fallback;this.dataset.fallback='';}else{this.remove();}"` : ` onerror="this.remove()"`}>` : (igFallback ? `<img src="${esc(igFallback)}" alt="" loading="lazy" onerror="this.remove()">` : "");
    // v38: a picture post is not a video — it gets no play button and no
    // progress bar, so the card cannot be mistaken for something to play.
    const post = isPostItem(item);
    return `<div class="thumb">${ph}${img}
      <span class="badge ${item.platform}">${esc(PLATFORM_LABEL[item.platform] || item.platform)}</span>
      ${item.demo ? '<span class="demo-badge">DEMO</span>' : ""}
      <span class="type-badge">${esc(TYPE_LABEL[item.media_type] || item.media_type)}</span>
      ${!post && Number(item.progress) > 0.02 && !item.watched ? `<span class="resume-badge">${canResumePlatform(item.platform) ? "Resume" : "Reopen"}</span><span class="thumb-progress"><i style="width:${Math.round(Math.min(1, Number(item.progress)) * 100)}%"></i></span>` : ""}
      ${post ? "" : `<div class="play-overlay"><span>▶</span></div>`}
    </div>`;
  }

  function historyDate(item) {
    const date = new Date(item.last_opened_at);
    return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  }
  function renderGrid(list) {
    const grid = $("#grid");
    const cardHtml = (item) => `
      <article class="card ${state.lastAddedId === item.id ? "just-added" : ""} ${state.selected.has(item.id) ? "selected" : ""}" data-id="${item.id}" tabindex="0" role="button" ${state.selecting ? `aria-pressed="${state.selected.has(item.id)}" aria-label="Select ${esc(displayTitle(item))}"` : `aria-label="Play ${esc(displayTitle(item))}"`} >
        <span class="selbox" aria-hidden="true">✓</span>
        <button class="org-tool" data-act="org" title="Organize (collection / tags)" aria-label="Organize">🏷</button>
        <button class="sheet-tool" data-act="sheet" title="Actions" aria-label="Actions for ${esc(displayTitle(item))}">⋯</button>
        ${thumbHtml(item)}
        <div class="card-body">
          <h3 class="card-title">${esc(displayTitle(item))}</h3>
          <div class="card-author">${esc(item.author || item.web_host || PLATFORM_LABEL[item.platform] || "")} ${isLinkItem(item) ? (item.visited ? '<span class="watched-mark">✓ visited</span>' : "") : (isPostItem(item) ? "" : (item.watched ? '<span class="watched-mark">✓ watched</span>' : ""))}</div>
          ${state.view === "history" ? `<div class="history-date">Opened ${esc(historyDate(item))}</div>` : ""}
          ${state.view === "duplicates" ? `<div class="duplicate-details">Saved ${esc(item.created_at ? new Date(item.created_at).toLocaleDateString() : "date unknown")}${item.favorite ? " · ★ Favorite" : ""}${item.watched ? " · Watched" : ""}</div><button class="duplicate-remove" type="button" data-act="delete" aria-label="Remove ${esc(displayTitle(item))} from library">Remove from library</button>` : ""}
          ${item.post_text && !facebookLoginText(item) ? `<p class="card-snippet">${esc(item.post_text.slice(0, 150))}</p>` : ""}
          <div class="card-meta">
            ${(item.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">#${esc(t)}</span>`).join("")}
            ${item.collection ? `<span class="mini-tag">📁 ${esc(item.collection)}</span>` : ""}
            ${item.backup_embed_url ? `<span class="mini-tag" title="A backup link is set">▶ backup</span>` : ""}
            <span class="card-actions">
              <button data-act="fav" title="Favorite" class="${item.favorite ? "fav-on" : ""}">${item.favorite ? "★" : "☆"}</button>
              <button data-act="edit" title="Edit">✎</button>
              <button data-act="delete" title="Delete">🗑</button>
            </span>
          </div>
        </div>
      </article>`;
    // v28: group the wall so the rail / headers / jump can address sections.
    state.groups = groupList(list);
    grid.innerHTML = state.groups.map((g) => `
      <section class="vgroup" data-group="${esc(g.key)}">
        <div class="group-head"><h2>${esc(g.label)}</h2><span class="n">${g.items.length}</span></div>
        <div class="grid group-grid">${g.items.map(cardHtml).join("")}</div>
      </section>`).join("");
    buildRail();

    grid.querySelectorAll(".card").forEach((card) => {
      const id = card.dataset.id;
      card.addEventListener("click", (e) => {
        if (Date.now() - state.lpSuppress < 450) return; // long-press just fired
        const actBtn = e.target.closest("[data-act]");
        if (actBtn) {
          e.stopPropagation();
          const item = state.items.find((i) => i.id === id);
          if (actBtn.dataset.act === "fav") toggleFav(item);
          if (actBtn.dataset.act === "edit") openEdit(item);
          if (actBtn.dataset.act === "delete") deleteItem(item);
          if (actBtn.dataset.act === "org") openOrg([id]);
          if (actBtn.dataset.act === "sheet") openCardSheet(item);
          return;
        }
        if (state.selecting) { toggleSel(id); return; }
        const tapped = state.items.find((i) => i.id === id);
        if (isLinkItem(tapped)) { openLink(id); return; }   // v37
        openPlayer(id);
      });
      card.addEventListener("keydown", (e) => {
        if (e.target.closest("button")) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (state.selecting) toggleSel(id);
          else {
            const kd = state.items.find((i) => i.id === id);
            if (isLinkItem(kd)) openLink(id); else openPlayer(id);   // v37
          }
        }
      });
      // v26: long-press (~0.5s) opens Organize; right-click too on desktop.
      let lpTimer = null;
      const lpCancel = () => { clearTimeout(lpTimer); lpTimer = null; };
      card.addEventListener("touchstart", (e) => {
        if (state.selecting || !$("#playerModal").hidden) return;
        // v32: a long-press on the heart / edit / organize button is not a card long-press.
        if (e.target && e.target.closest && e.target.closest("[data-act], .card-actions, button, a, input, select, textarea")) return;
        const t = e.touches[0]; if (!t) return;
        const x = t.clientX, y = t.clientY;
        lpCancel();
        lpTimer = setTimeout(() => {
          state.lpSuppress = Date.now();
          try { window.getSelection && window.getSelection().removeAllRanges(); } catch {}
          if (navigator.vibrate) { try { navigator.vibrate(10); } catch {} }
          openOrg([id]);
        }, 500);
        const move = (ev) => { const m = ev.touches[0]; if (m && (Math.abs(m.clientX - x) > 10 || Math.abs(m.clientY - y) > 10)) lpCancel(); };
        const end = () => { lpCancel(); card.removeEventListener("touchmove", move); card.removeEventListener("touchend", end); card.removeEventListener("touchcancel", end); };
        card.addEventListener("touchmove", move, { passive: true });
        card.addEventListener("touchend", end, { passive: true });
        card.addEventListener("touchcancel", end, { passive: true });
      }, { passive: true });
      card.addEventListener("contextmenu", (e) => {
        if (e.target && e.target.closest && e.target.closest("[data-act], .card-actions, button, a, input, select, textarea")) return;
        e.preventDefault(); openOrg([id]);
      });
    });
  }

  // For You uses only the existing library on this device. No external AI or
  // media downloads: mix explicit favorites, never-opened and older saves.
  function forYouVideos() { return state.items.filter((i) => !collectionIsHidden(i) && !isLinkItem(i) && !isPostItem(i)); }
  function neverOpened(i) { return !i.watched && !i.last_opened_at && !(Number(i.watch_seconds) > 0) && !(Number(i.progress) > 0); }
  function oldSave(i) { const t = Date.parse(i.created_at || ""); return Number.isFinite(t) && Date.now() - t >= 30 * 86400000; }
  function randomOrder(items) {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function forYouReason(item, category) {
    if (category === "unwatched") return "Not watched yet";
    if (category === "forgotten") return "Saved a while ago";
    if (category === "favorites") return "One of your favorites";
    if (category === "collection" && item.collection) return `From ${item.collection}`;
    return "From your saved videos";
  }
  function buildForYou(mode) {
    const all = forYouVideos();
    if (mode !== "mix") {
      const f = mode === "unwatched" ? neverOpened : mode === "forgotten" ? oldSave : (i) => !!i.favorite;
      return randomOrder(all.filter(f)).map((item) => ({ id: item.id, reason: forYouReason(item, mode) }));
    }
    const favorites = all.filter(i => i.favorite);
    const collections = new Set(favorites.map(i => i.collection).filter(Boolean));
    const buckets = [
      ["unwatched", randomOrder(all.filter(neverOpened))],
      ["forgotten", randomOrder(all.filter(oldSave))],
      ["favorites", randomOrder(favorites)],
      ["collection", randomOrder(all.filter(i => i.collection && collections.has(i.collection)))],
      ["saved", randomOrder(all)]
    ];
    const picked = new Set(), out = [];
    let remaining = true;
    while (remaining) {
      remaining = false;
      for (const [category, bucket] of buckets) {
        while (bucket.length && picked.has(bucket[bucket.length - 1].id)) bucket.pop();
        if (!bucket.length) continue;
        const item = bucket.pop(); picked.add(item.id);
        out.push({ id: item.id, reason: forYouReason(item, category) });
        remaining = true;
      }
    }
    return out;
  }
  function resetForYou(mode) {
    state.forYouMode = mode; state.forYouQueue = buildForYou(mode); state.forYouIndex = 0; renderForYou();
  }
  function renderForYou() {
    if (!state.forYouOpen) return;
    const ids = new Set(state.items.map(i => i.id));
    state.forYouQueue = state.forYouQueue.filter(v => ids.has(v.id));
    state.forYouIndex = Math.max(0, Math.min(state.forYouIndex, state.forYouQueue.length - 1));
    $$("[data-fy-mode]").forEach(b => { const on = b.dataset.fyMode === state.forYouMode; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    const entry = state.forYouQueue[state.forYouIndex];
    const item = entry && state.items.find(i => i.id === entry.id);
    $("#fyContent").hidden = !item; $("#fyEmpty").hidden = !!item;
    if (!item) {
      $("#fyEmpty").textContent = state.forYouMode === "favorites" ? "No favorite videos yet. Star a video to see it here." : state.forYouMode === "unwatched" ? "No never-opened videos right now." : state.forYouMode === "forgotten" ? "No videos saved more than 30 days ago yet." : hiddenCollections().length ? "No videos available in this mix. Check your hidden collections or save more videos." : "Save some videos and they’ll appear here.";
      return;
    }
    $("#fyThumbnail").innerHTML = thumbHtml(item);
    let reason = entry.reason;
    if ((reason === "Not watched yet" && !neverOpened(item)) ||
        (reason === "One of your favorites" && !item.favorite) ||
        (reason.startsWith("From ") && reason !== "From your saved videos" && reason !== `From ${item.collection}`)) reason = "From your saved videos";
    $("#fyReason").textContent = "✦ " + reason;
    $("#fyItemTitle").textContent = displayTitle(item);
    $("#fyMeta").textContent = [item.author, item.collection, PLATFORM_LABEL[item.platform]].filter(Boolean).join(" · ");
    const favorite = $("#fyFavorite"); favorite.textContent = item.favorite ? "★ Favorite" : "☆ Favorite";
    favorite.classList.toggle("on", !!item.favorite); favorite.setAttribute("aria-pressed", String(!!item.favorite));
    favorite.setAttribute("aria-label", item.favorite ? "Remove from favorites" : "Add to favorites");
    $("#fyProgress").textContent = `${state.forYouIndex + 1} of ${state.forYouQueue.length}`;
    $("#fyPrev").disabled = state.forYouIndex === 0;
    $("#fyNext").disabled = state.forYouIndex === state.forYouQueue.length - 1;
  }
  function openForYou() {
    if (state.selecting) setSelecting(false);
    state.forYouOpen = true;
    try { history.pushState({ reelroom: "for-you" }, "", location.href); } catch {}
    resetForYou("mix"); render(); closeSidebar(); scrollToTop();
    $("#fyBack").focus({ preventScroll: true });
  }
  function closeForYou(fromPop = false) {
    if (!state.forYouOpen) return;
    state.forYouOpen = false; render();
    if (!fromPop && history.state?.reelroom === "for-you") { try { history.back(); } catch {} }
    $("#fyStart").focus({ preventScroll: true });
  }

  // ---------- player ----------
  function currentList() {
    if (!$("#playerModal").hidden && state.playerQueue) {
      const byId = new Map(state.items.map((item) => [item.id, item]));
      return state.playerQueue.map((id) => byId.get(id)).filter(Boolean);
    }
    return filtered();
  }

  // Keep the current item playing and randomize each other video exactly once.
  // The captured order also preserves the queue if organizing changes a filter.
  function setPlayerShuffleOrder(list, currentId) {
    state.playerBaseQueue = list.map((item) => item.id);
    const others = list.filter((item) => item.id !== currentId && !isLinkItem(item)).map((item) => item.id);
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    state.playerQueue = [currentId, ...others];
    state.playerIndex = 0;
  }
  function togglePlayerShuffle() {
    const list = currentList();
    const current = list[state.playerIndex];
    if (!current) return;
    prefs.shuffle = !prefs.shuffle;
    if (prefs.shuffle) setPlayerShuffleOrder(list, current.id);
    else {
      state.playerQueue = state.playerBaseQueue || list.map((item) => item.id);
      state.playerBaseQueue = null;
      state.playerIndex = currentList().findIndex((item) => item.id === current.id);
    }
    savePrefs();
    cancelCountdown();
    scheduleNextFacebookPreparation();
    renderUpNext({ ...current, platform: state.activePlatform || current.platform });
    $("#prevBtn").disabled = state.playerIndex <= 0;
    $("#nextBtn").disabled = state.playerIndex >= currentList().length - 1;
    syncFsMore();
    toast(prefs.shuffle ? "Shuffle on" : "Shuffle off");
  }

  function openPlayer(id, fromRail, forYouIds = null) {
    const byId = new Map(state.items.map(item => [item.id, item]));
    let list = forYouIds ? forYouIds.map(id => byId.get(id)).filter(Boolean) : currentList();
    let idx = list.findIndex((i) => i.id === id);
    if (idx === -1 && fromRail) {
      // the item may be outside the current filter — clear filters so prev/next still work
      state.view = "all"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = "";
      const si = $("#searchInput"); if (si) si.value = "";
      render();
      list = currentList();
      idx = list.findIndex((i) => i.id === id);
    }
    if (idx === -1) return;
    state.returnFocusId = id;
    state.captionItemId = null;
    state.playerIndex = idx;
    state.fbUseAlt = false;
    state.useBackup = null;
    $("#playerModal").hidden = false;
    state.forYouPlaying = !!forYouIds;
    if (forYouIds) state.playerQueue = list.map(item => item.id);
    else if (prefs.shuffle) setPlayerShuffleOrder(list, id);
    else if (state.view === "history") state.playerQueue = list.map(item => item.id);
    document.body.style.overflow = "hidden";
    hideUndo();
    if (!state.playerHistoryActive) armPlayerHistory();
    // v13: open the big view immediately. This is the CSS-based big layout
    // (pseudo-fs), not the browser Fullscreen API, so it behaves the same on
    // phones, Silk and desktop. F can still request true fullscreen on top.
    state.playerView = "big";
    state.moreOpen = false;
    // v68: a fresh open always shows the controls first, whatever idle or
    // manually-hidden state a previous item left on the shell.
    state.controlsHiddenByUser = false;
    const shell = $("#playerShell");
    if (shell) {
      shell.classList.add("pseudo-fs");
      shell.classList.remove("details-view", "more-open", "fs-idle", "fs-manual-hidden");
    }
    $("#playerModal").classList.remove("theatre");
    renderPlayer(list[idx]);
    setTimeout(refitStage, 60);
    focusBigDefault();
    if (prefs.fsHintVersion !== 13) {
      prefs.fsHintVersion = 13; savePrefs();
      toast(tvEnabled() ? "Big view: ← → change video · More ⋯ for actions" : "Big view: tap for controls · More ⋯ for actions");
    }
  }

  // v37: a Facebook share link can resolve to the login page when it is opened
  // without a session. The post itself may still be public, so the original
  // share link is the better one to use — the browser can resolve it.
  function bestUrl(item) {
    const canonical = safeUrl(item.canonical_url || item.url);
    if (item && item.platform === "facebook" && canonical && /facebook\.com\/login/i.test(canonical)) {
      return safeUrl(item.url) || canonical;
    }
    return canonical;
  }
  const fbPostResolved = new Map();
  async function resolveFacebookShareInPlayer(item, frame, useBackup) {
    const link = String(item.canonical_url || item.url || "");
    if (useBackup || item.platform !== "facebook" || !isPostItem(item) || !/^https:\/\/(?:www\.)?facebook\.com\/share\/p\//i.test(link)) return;
    let href = fbPostResolved.get(item.id);
    if (href === undefined) {
      try { const result = await api(`/api/items/${item.id}/facebook-post-href`); href = result?.href || null; }
      catch { href = null; }
      if (href) fbPostResolved.set(item.id, href);
    }
    if (!href || $("#playerModal").hidden || currentList()[state.playerIndex]?.id !== item.id || $("#playerStage iframe") !== frame) return;
    let u; try { u = new URL(href); } catch { return; }
    if (u.protocol !== "https:" || u.hostname !== "www.facebook.com" || !/^\/[A-Za-z0-9._-]+\/posts\/\d+\/$/.test(u.pathname)) return;
    frame.src = "https://www.facebook.com/plugins/post.php?" + new URLSearchParams({ href: u.href, show_text: "true" });
    const caption = $("#playerPostTextBody");
    if (caption && (!item.post_text || facebookLoginText(item))) caption.textContent = "Facebook controls what appears in this embedded post. If it doesn’t load, open it in Facebook.";
    if ((!item.post_text || facebookLoginText(item)) || (!item.thumbnail_url && !item.thumbnail_custom)) {
      try {
        const result = await api(`/api/items/${item.id}/facebook-post-preview`, { method: "POST" });
        const fresh = result?.item, local = state.items.find(i => i.id === item.id);
        if (!fresh || !local) return;
        // Merge only previously empty preview fields; never clobber edits.
        if (!local.post_text && fresh.post_text) local.post_text = fresh.post_text;
        if (!local.thumbnail_url && !local.thumbnail_custom && fresh.thumbnail_url) { local.thumbnail_url = fresh.thumbnail_url; local.post_image_source = fresh.post_image_source; }
        render();
        if (!$("#playerModal").hidden && currentList()[state.playerIndex]?.id === item.id && $("#playerStage iframe") === frame && local.post_text) {
          const body = $("#playerPostTextBody"), head = $("#postTextToggle span"), panel = $("#playerPostText");
          if (body) body.textContent = local.post_text;
          if (head) head.textContent = "Caption";
          if (panel) panel.hidden = false;
          syncCaptionLayout();
        }
      } catch {} // Keep the embed and Open in Facebook fallback if withheld.
    }
  }

  function facebookEmbeds(item) {
    const canonical = bestUrl(item);
    if (!canonical) return { primary: safeUrl(item.embed_url), alt: "" };
    const post = "https://www.facebook.com/plugins/post.php?" + new URLSearchParams({ href: canonical, show_text: "true" });
    const video = "https://www.facebook.com/plugins/video.php?" + new URLSearchParams({ href: canonical, show_text: "false", autoplay: "true", mute: "0" });
    // Verified: Facebook's post.php plugin returns an error page for /reel/ links,
    // so Reels must use the video player. Only plain video/post links get a fallback.
    if (item.media_type === "reel") return { primary: video, alt: "" };
    if (item.media_type === "video") return { primary: video, alt: post };
    // v37: the stored embed may point at Facebook's login page (a share link
    // resolved without a session) — rebuild it from the share link instead.
    const stored = safeUrl(item.embed_url);
    const storedIsLogin = stored && /facebook\.com\/login/i.test(decodeURIComponent(stored));
    return { primary: storedIsLogin ? post : (stored || post), alt: "" };
  }

  function stampVersion() {
    const footer = document.querySelector(".side-footer");
    if (footer) footer.textContent = "Embed-only \u00b7 nothing is downloaded \u00b7 " + REELROOM_VERSION;
    // v34: the badge is no longer a button in the bar — it sits in the ⋮ menu
    const menu = document.querySelector("#moreMenu");
    if (menu && !$("#versionBadge")) {
      const badge = document.createElement("span");
      badge.id = "versionBadge";
      badge.className = "menu-ver";
      badge.textContent = "ReelRoom " + REELROOM_VERSION;
      badge.title = "ReelRoom build version";
      menu.appendChild(badge);
    }
    try { console.log("ReelRoom " + REELROOM_VERSION + " (installable app, Instagram crop, own fullscreen controls)"); } catch {}
  }

  function ensurePlayerActionButtons() {
    const actions = document.querySelector(".player-actions");
    if (!actions) return;
    const fav = $("#favBtn");
    const oldToggle = $("#fbEmbedToggleBtn");
    if (oldToggle) oldToggle.hidden = true;

    let postBtn = $("#fbPostPlayerBtn");
    if (!postBtn) {
      postBtn = document.createElement("button");
      postBtn.id = "fbPostPlayerBtn";
      postBtn.type = "button";
      postBtn.className = "btn btn-small";
      actions.insertBefore(postBtn, fav || null);
    }
    let videoBtn = $("#fbVideoPlayerBtn");
    if (!videoBtn) {
      videoBtn = document.createElement("button");
      videoBtn.id = "fbVideoPlayerBtn";
      videoBtn.type = "button";
      videoBtn.className = "btn btn-small";
      actions.insertBefore(videoBtn, fav || null);
    }
    let copyBtn = $("#copyLinkBtn");
    if (!copyBtn) {
      copyBtn = document.createElement("button");
      copyBtn.id = "copyLinkBtn";
      copyBtn.type = "button";
      copyBtn.className = "btn btn-small";
      copyBtn.textContent = "Copy link";
      actions.insertBefore(copyBtn, fav || null);
    }
    for (const [id, text] of [["sourceOriginalBtn", "Original"], ["sourceBackupBtn", "Backup"], ["addBackupBtn", "Add backup link"]]) {
      let btn = $("#" + id);
      if (!btn) {
        btn = document.createElement("button");
        btn.id = id;
        btn.type = "button";
        btn.className = "btn btn-small";
        btn.textContent = text;
        actions.insertBefore(btn, fav || null);
      }
      btn.hidden = true;
    }
  }

  function ensureBackupField() {
    if ($("#editBackupUrl")) return;
    const modal = $("#editModal");
    if (!modal) return;
    const actionsRow = modal.querySelector(".modal-actions");
    const label = document.createElement("label");
    label.innerHTML = 'Backup link (optional)' +
      '<input type="url" id="editBackupUrl" placeholder="Paste the same clip on YouTube / TikTok / Instagram">' +
      '<span style="display:block;font-size:12px;color:#9a9a9a;margin-top:4px;">If the original site blocks embedding, ReelRoom plays this link instead.</span>';
    if (actionsRow) actionsRow.parentNode.insertBefore(label, actionsRow);
    else modal.appendChild(label);
  }

  function activeSources(item) {
    let originalEmbed = safeUrl(item.embed_url);
    if (item.platform === "facebook") {
      const { primary, alt } = facebookEmbeds(item);
      originalEmbed = state.fbUseAlt && alt ? alt : primary;
    }
    const sources = [{
      key: "original",
      label: PLATFORM_LABEL[item.platform] || "Original",
      embed: originalEmbed,
      platform: item.platform,
      media_type: item.media_type,
      url: bestUrl(item),
    }];
    const backupEmbed = safeUrl(item.backup_embed_url);
    if (backupEmbed) {
      sources.push({
        key: "backup",
        label: PLATFORM_LABEL[item.backup_platform] || "Backup",
        embed: backupEmbed,
        platform: item.backup_platform,
        media_type: item.backup_media_type,
        url: safeUrl(item.backup_canonical_url || item.backup_url),
      });
    }
    return sources;
  }

  // Facebook's player renders at the iframe's width and clips anything taller,
  // so the frame must match the video's real shape. The preview image has the
  // same proportions as the video, so we measure it once and cache the result.
  const aspectCache = new Map();

  function measureAspect(item) {
    return new Promise((resolve) => {
      if (aspectCache.has(item.id)) return resolve(aspectCache.get(item.id));
      const src = thumbnailFor(item);
      if (!src) return resolve(null);
      const img = new Image();
      const done = (val) => { if (val) aspectCache.set(item.id, val); resolve(val); };
      img.onload = () => {
        const a = img.naturalWidth / img.naturalHeight;
        done(Number.isFinite(a) && a > 0.1 && a < 10 ? a : null);
      };
      img.onerror = () => done(null);
      img.src = src;
    });
  }

  // ===== v10: Instagram crop geometry =====
  // Instagram changes its embed layout over time. At a 480px frame the
  // current reel picture is 480x600 below a 54px header. These are fallback
  // estimates; Instagram controls the cross-origin content and may change it.
  const IG_RENDER_W = 480;
  const IG_GEOM = {
    reel: { top: 0.1125, w: 1.0000, h: 1.2500 },  // 54px header, 480x600 picture
    post: { top: 0.1125, w: 1.0000, h: 1.7500 }, // safe fallback when cover size is unavailable
  };
  function igKind(item) { return item && item.media_type === "reel" ? "reel" : "post"; }
  function igCropActive() { return inFullscreen() && state.igActive && !prefs.igFullPost; }

  function layoutInstagram() {
    const win = document.getElementById("igWindow");
    const frame = win && win.querySelector("iframe");
    const stage = $("#playerStage");
    if (!win || !frame || !stage) return;
    const crop = igCropActive();
    win.classList.toggle("cropping", crop);
    win.classList.toggle("fullpost", inFullscreen() && state.igActive && !!prefs.igFullPost);
    const item = currentList()[state.playerIndex];
    const kind = igKind(item);
    win.classList.toggle("ig-reel-crop", crop && kind === "reel");
    win.classList.toggle("ig-post-crop", crop && kind === "post");
    if (!crop) {
      frame.style.width = "100%";
      frame.style.height = "100%";
      frame.style.transform = "none";
      return;
    }
    const base = IG_GEOM[kind];
    // The embed's 4:5 media box letterboxes different reel shapes. Measure
    // the saved cover when available, otherwise show the whole box safely.
    const aspect = aspectCache.get(item?.id);
    const pictureW = aspect ? Math.min(1, 1.25 * aspect) : 1;
    const pictureH = aspect ? Math.min(1.25, 1 / aspect) : 1.25;
    // Instagram may provide a square *cropped preview* of a portrait carousel.
    // Never use those explicitly cropped covers to trim the real embed.
    let croppedCover = false;
    try { const t = new URL(item?.thumbnail_url || ""); croppedCover = /(?:^|[_,])c\d+\.\d+\.\d+\.\d+/i.test(t.searchParams.get("stp") || ""); } catch {}
    const G = kind === "reel" ? { top: base.top + (1.25 - pictureH) / 2, w: pictureW, h: pictureH }
      : { top: base.top, w: 1, h: croppedCover ? 1.25 : aspect ? Math.min(1.75, Math.max(0.5, 1 / aspect)) : base.h };
    const adj = (prefs.igAdjust && prefs.igAdjust[kind]) || { zoom: 1, dy: 0 };
    const Wi = IG_RENDER_W, Hi = Wi * 2;   // 2:1 reproduces the measured page proportions
    const Vw = G.w * Wi, Vh = G.h * Wi;
    const Vx = (Wi - Vw) / 2, Vy = G.top * Wi;
    const Wc = stage.clientWidth || window.innerWidth;
    const Hc = stage.clientHeight || window.innerHeight;
    const k = Math.min(Wc / Vw, Hc / Vh) * (adj.zoom || 1);
    const tx = (Wc - Vw * k) / 2 - Vx * k;
    const ty = (Hc - Vh * k) / 2 - Vy * k + (adj.dy || 0) * Hc;
    frame.style.width = Wi + "px";
    frame.style.height = Hi + "px";
    if (kind === "reel" || kind === "post") {
      // Clip to the picture itself, not the whole screen: otherwise Instagram's
      // header and footer leak into the black space above and below the reel.
      win.style.setProperty("--ig-left", ((Wc - Vw*k) / 2).toFixed(1) + "px");
      win.style.setProperty("--ig-top", ((Hc - Vh*k) / 2 + (adj.dy || 0)*Hc).toFixed(1) + "px");
      win.style.setProperty("--ig-width", (Vw*k).toFixed(1) + "px");
      win.style.setProperty("--ig-height", (Vh*k).toFixed(1) + "px");
      frame.style.transform = "translate(" + (-Vx*k).toFixed(1) + "px," + (-Vy*k).toFixed(1) + "px) scale(" + k.toFixed(4) + ")";
    } else frame.style.transform = "translate(" + tx.toFixed(1) + "px," + ty.toFixed(1) + "px) scale(" + k.toFixed(4) + ")";
  }

  function nudgeInstagram(what, dir) {
    const item = currentList()[state.playerIndex];
    const kind = igKind(item);
    const a = prefs.igAdjust[kind] || (prefs.igAdjust[kind] = { zoom: 1, dy: 0 });
    if (what === "zoom") a.zoom = Math.min(2.5, Math.max(0.5, (a.zoom || 1) * (dir > 0 ? 1.06 : 1 / 1.06)));
    if (what === "dy") a.dy = Math.min(0.4, Math.max(-0.4, (a.dy || 0) + dir * 0.02));
    if (what === "reset") { a.zoom = 1; a.dy = 0; }
    savePrefs(); layoutInstagram(); layoutSwipeZones();
  }

  function syncIgButtons() {
    const on = state.igActive;
    for (const id of ["#fsFullPostBtn", "#fsAdjustBtn"]) {
      const b = $(id); if (b) b.style.display = on ? "" : "none";
    }
    const fp = $("#fsFullPostBtn");
    if (fp) { fp.textContent = prefs.igFullPost ? "Crop to video" : "Show full post"; fp.setAttribute("aria-pressed", String(!!prefs.igFullPost)); }
    const row = $("#fsMoreIgRow"); if (row) row.hidden = !on;
    const mfp = $("#fsMoreFullPostBtn");
    if (mfp) { mfp.textContent = prefs.igFullPost ? "Crop to video" : "Show full post"; mfp.setAttribute("aria-pressed", String(!!prefs.igFullPost)); }
    if (!on) { const p = $("#cropAdjust"); if (p) { p.hidden = true; p.classList.remove("open"); } }
  }

  let lastFitKey = "", stageRO = null, fitRaf = 0;

  // Size the Facebook box to fit INSIDE the stage. The stage now has a definite
  // height in every mode, so its size does not depend on the box -> no feedback
  // loop, and the box can never end up taller than the space and get clipped.
  function fitFacebook(item) {
    const box = document.getElementById("stageBox");
    const stage = $("#playerStage");
    if (!box || !stage || !item) return;
    const a = aspectCache.get(item.id) || (item.media_type === "reel" ? 9 / 16 : 16 / 9);
    const big = inFullscreen() || !!prefs.theatre;
    const availW = stage.clientWidth || Math.min(1100, window.innerWidth - 48);
    const availH = stage.clientHeight || Math.round(big ? window.innerHeight : Math.min(window.innerHeight * 0.70, 620));
    let w = availH * a;
    let h = availH;
    if (w > availW) { w = availW; h = w / a; }
    w = Math.max(60, Math.floor(w));
    h = Math.max(60, Math.floor(h));
    const key = w + "x" + h;
    if (key === lastFitKey) return;
    lastFitKey = key;
    box.style.width = w + "px";
    box.style.height = h + "px";
  }

  function sizeFacebookStage(item) {
    if (!item) return;
    fitFacebook(item);
    measureAspect(item).then((a) => {
      const current = currentList()[state.playerIndex];
      if (current && current.id === item.id) { lastFitKey = ""; fitFacebook(item); }
    });
  }

  // Re-fit whenever the stage actually changes size — title wrapping, buttons
  // wrapping, rotation, entering/leaving fullscreen. This is the crop fix.
  function observeStage() {
    const stage = $("#playerStage");
    if (!stage || typeof window.ResizeObserver !== "function") return;
    if (stageRO) stageRO.disconnect();
    let burst = 0, burstAt = 0;
    stageRO = new window.ResizeObserver(() => {
      cancelAnimationFrame(fitRaf);
      fitRaf = requestAnimationFrame(() => {
        const now = Date.now();
        if (now - burstAt > 400) { burst = 0; burstAt = now; }
        if (++burst > 10) return; // belt and braces: never spin on a pathological layout
        const it = currentList()[state.playerIndex];
        if (it && state.fbAutoFit) fitFacebook(it);
        if (state.igActive) layoutInstagram();
        layoutSwipeZones();
      });
    });
    stageRO.observe(stage);
  }

  // ---- fullscreen chrome: tap an edge to reveal, auto-hide when idle ----
  let fsIdleTimer = null;
  function focusFullscreen() { return document.fullscreenElement === $("#playerShell"); }
  // Phone/tablet big view should be just as quiet as true fullscreen.
  function quietBigView() { return focusFullscreen() || (pseudoFs() && !tvEnabled()); }
  function ensureFsChrome() {
    const shell = $("#playerShell");
    if (!shell || shell.querySelector(".fs-hit-top")) return;
    for (const pos of ["top", "bottom"]) {
      const z = document.createElement("div");
      z.className = "fs-hit fs-hit-" + pos;
      z.setAttribute("aria-hidden", "true");
      z.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !quietBigView()) showFsControls(); });
      z.addEventListener("click", (e) => {
        e.stopPropagation();
        if (Date.now() - (state.lastSwipeAt || 0) < 500) return;
        if ($("#playerShell").classList.contains("fs-idle")) showFsControls(true);
        else hideFsControls(true);
      });
      shell.appendChild(z);
    }
  }
  function syncControlsToggle() {
    const b = $("#fsControlsToggle"); if (!b) return;
    const hidden = state.controlsHiddenByUser || !!$("#playerShell")?.classList.contains("fs-idle");
    b.textContent = hidden ? "Show controls" : "Hide controls";
    b.setAttribute("aria-label", hidden ? "Show ReelRoom controls" : "Hide ReelRoom controls");
    b.setAttribute("aria-pressed", String(hidden));
  }
  function showFsControls(force = false) {
    const shell = $("#playerShell");
    if (!shell) return;
    if (state.controlsHiddenByUser && !force) { clearTimeout(fsIdleTimer); fsIdleTimer = null; return; } // v68: no stale timer
    if (force) state.controlsHiddenByUser = false;
    shell.classList.remove("fs-idle", "fs-manual-hidden");
    syncControlsToggle();
    clearTimeout(fsIdleTimer);
    // In true ReelRoom fullscreen, even TV chrome can fade; remote keys reveal it.
    // Keep the established TV behaviour in the ordinary big view.
    if (inFullscreen() && (!tvEnabled() || focusFullscreen()) && !state.moreOpen && $("#orgModal").hidden) fsIdleTimer = setTimeout(hideFsControls, 7000); // v67 slower auto-hide
    layoutSwipeZones();
  }
  function hideFsControls(force = false) {
    clearTimeout(fsIdleTimer); fsIdleTimer = null;
    const shell = $("#playerShell");
    if (shell && inFullscreen() && (force || !tvEnabled() || focusFullscreen()) && !state.moreOpen && $("#orgModal").hidden) {
      if (quietBigView() && shell.contains(document.activeElement) && document.activeElement !== shell && document.activeElement.tagName !== "IFRAME" && document.activeElement.tagName !== "VIDEO") shell.focus({ preventScroll: true });
      shell.classList.add("fs-idle");
    }
    syncControlsToggle();
    layoutSwipeZones();
  }
  function toggleFsControls() {
    if (state.controlsHiddenByUser || $("#playerShell")?.classList.contains("fs-idle")) {
      showFsControls(true);
    } else {
      state.controlsHiddenByUser = true;
      const shell = $("#playerShell"); if (shell) shell.classList.add("fs-manual-hidden");
      hideFsControls(true);
      syncControlsToggle();
    }
    layoutSwipeZones();
  }
  function syncFsChrome() {
    const shell = $("#playerShell");
    if (!shell) return;
    if (inFullscreen() && state.playerView === "big") { ensureFsChrome(); showFsControls(); syncFsMore(); } // v68: shown on open/render, every platform
    else {
      clearTimeout(fsIdleTimer); fsIdleTimer = null;
      shell.classList.remove("fs-idle", "counting", "more-open");
      closeFsMore();
      const p = $("#cropAdjust"); if (p) { p.hidden = true; p.classList.remove("open"); }
      const ab = $("#fsAdjustBtn"); if (ab) ab.setAttribute("aria-pressed", "false");
    }
    updateSoundUI(); updateSwipeLayer();
    syncCaptionLayout();
  }

  // ---- v13 More panel: occasional actions without cluttering the big view ----
  function openFsMore() {
    if (!inFullscreen() || state.playerView !== "big") return;
    const p = $("#fsMorePanel"); if (!p) return;
    state.moreOpen = true;
    p.hidden = false; p.classList.add("open");
    const shell = $("#playerShell"); if (shell) shell.classList.add("more-open");
    const b = $("#fsMoreBtn"); if (b) b.setAttribute("aria-pressed", "true");
    clearTimeout(fsIdleTimer);
    syncFsMore();
    const first = $("#fsMoreFavBtn"); if (first) first.focus();
    updateSwipeLayer();
  }
  function closeFsMore() {
    const wasOpen = state.moreOpen;
    state.moreOpen = false;
    const p = $("#fsMorePanel"); if (p) { p.hidden = true; p.classList.remove("open"); }
    const shell = $("#playerShell"); if (shell) shell.classList.remove("more-open");
    const b = $("#fsMoreBtn"); if (b) b.setAttribute("aria-pressed", "false");
    updateSwipeLayer();
    if (wasOpen && quietBigView() && !$("#playerModal").hidden) showFsControls();
  }
  function toggleFsMore() { if (state.moreOpen) closeFsMore(); else openFsMore(); }
  function syncFsMore() {
    const shell = $("#playerShell");
    if (shell) shell.classList.toggle("swipe-nav-off", prefs.swipeNav === "off");
    const item = currentList()[state.playerIndex];
    if (!item) return;
    const sources = activeSources(item);
    const hasBackup = sources.length > 1;
    const useBackup = hasBackup && state.useBackup !== false;
    const active = useBackup ? sources[1] : sources[0];
    const fav = $("#fsFavBtn"); if (fav) { fav.textContent = item.favorite ? "★" : "☆"; fav.title = item.favorite ? "Remove from favorites" : "Add to favorites"; fav.setAttribute("aria-label", fav.title); fav.setAttribute("aria-pressed", String(!!item.favorite)); }
    const mf = $("#fsMoreFavBtn"); if (mf) mf.textContent = item.favorite ? "★ Favorited" : "☆ Favorite";
    const mw = $("#fsMoreWatchedBtn"); if (mw) mw.textContent = item.watched ? "✓ Watched" : "Mark watched";
    const mo = $("#fsMoreOriginalBtn"); if (mo) { mo.href = active.url || safeUrl(item.canonical_url || item.url); mo.target = "_blank"; mo.rel = "noopener noreferrer"; }
    const mb = $("#fsMoreBackupBtn"); if (mb) mb.textContent = hasBackup ? "Change backup link" : "Add backup link";
    const ap = $("#fsAutoplayBtn"); if (ap) { ap.textContent = prefs.autoplay ? "On" : "Off"; ap.setAttribute("aria-pressed", String(!!prefs.autoplay)); }
    const sh = $("#fsShuffleBtn"); if (sh) { sh.textContent = prefs.shuffle ? "On" : "Off"; sh.setAttribute("aria-pressed", String(!!prefs.shuffle)); }
    const rem = $("#fsSoundRememberBtn"); if (rem) { rem.textContent = soundRememberOn() ? "On" : "Off"; rem.setAttribute("aria-pressed", String(soundRememberOn())); }
    const ar = $("#fsAutoResumeBtn"); if (ar) { ar.textContent = prefs.autoResume ? "On" : "Off"; ar.setAttribute("aria-pressed", String(!!prefs.autoResume)); }
    const bg = $("#fsBackGuardSelect"); if (bg) bg.value = prefs.backGuard || "smart";
    const sw = $("#fsSwipeNavSelect"); if (sw) sw.value = prefs.swipeNav || "edges";
    const rm = $("#fsReelsModeBtn"); if (rm) { rm.textContent = prefs.reelsMode ? "On" : "Off"; rm.setAttribute("aria-pressed", String(!!prefs.reelsMode)); }
    updateSoundUI(); updateSwipeLayer();
    const adv = $("#fsAdvanceSelect"); if (adv) adv.value = String(prefs.advanceSecs);
    const igRow = $("#fsMoreIgRow"); if (igRow) igRow.hidden = !state.igActive;
    const fp = $("#fsMoreFullPostBtn"); if (fp) { fp.textContent = prefs.igFullPost ? "Crop to video" : "Show full post"; fp.setAttribute("aria-pressed", String(!!prefs.igFullPost)); }
    const adj = $("#fsMoreAdjustBtn"); if (adj) { const open = !$("#cropAdjust").hidden; adj.setAttribute("aria-pressed", String(open)); }
    const note = $("#fsMoreNote"); const mainNote = document.querySelector(".embed-note");
    if (note && mainNote) note.textContent = mainNote.textContent;
  }
  function fsFocusables() {
    if (state.backGuardOpen) {
      return ["#backGuardContinueBtn", "#backGuardExitBtn"].map((s) => $(s)).filter(isVisible);
    }
    if (state.moreOpen) {
      const p = $("#fsMorePanel");
      return p ? Array.from(p.querySelectorAll("button, select, a")).filter(isVisible) : [];
    }
    if (state.playerView === "big" && inFullscreen()) {
      if (state.controlsHiddenByUser) return [$("#fsControlsToggle"), $("#fsShellFullscreenBtn")].filter(isVisible);
      return ["#fsExitBtn", "#fsControlsToggle", "#fsShellFullscreenBtn", "#fsPrevBtn", "#fsNextBtn", "#fsSoundBtn", "#soundHelperBtn", "#playerOrgBtn", "#fsFavBtn", "#fsMoreBtn", "#fsFullPostBtn", "#fsAdjustBtn", "#fsCancelBtn"]
        .map((s) => $(s)).filter(isVisible);
    }
    return [];
  }
  function moveFsFocus(dir) {
    const list = fsFocusables();
    if (!list.length) return;
    let i = list.indexOf(document.activeElement);
    i = (i + dir + list.length) % list.length;
    list[i].focus();
  }

  function stageClass(src, embed) {
    if (src.platform === "facebook") {
      if (embed.includes("/plugins/post.php")) return "stage-post";
      // Shape varies per video; sizeFacebookStage() measures and fits it.
      return "stage-fb-auto";
    }
    if (["tiktok", "instagram"].includes(src.platform) && ["reel", "short", "video"].includes(src.media_type)) return "stage-vertical";
    if (src.platform === "youtube" && src.media_type === "short") return "stage-vertical";
    if (src.platform === "instagram" && ["post", "image"].includes(src.media_type)) return "stage-post";
    return "stage-video";
  }

  function setFacebookPlayer(mode) {
    const item = currentList()[state.playerIndex];
    if (!item || item.platform !== "facebook") return;
    const { primary } = facebookEmbeds(item);
    const primaryIsPost = primary.includes("/plugins/post.php");
    state.fbUseAlt = mode === "post" ? !primaryIsPost : primaryIsPost;
    renderPlayer(item);
  }

  // ================= v15: sound helper =================
  // Browsers/platforms often start embeds muted so autoplay is reliable. ReelRoom
  // makes that state obvious, offers one-tap unmute where the platform allows it,
  // and remembers the choice for this browser session.
  const SOUND_SESSION_KEY = "reelroom.sound.session.v1";
  const sound = { status: "muted", fallback: false, platform: "", sessionOn: false, confirmTimer: null, seq: 0, restoreTried: false };
  function loadSoundSession() { try { return sessionStorage.getItem(SOUND_SESSION_KEY) === "on"; } catch { return false; } }
  function saveSoundSession(on) { try { if (on) sessionStorage.setItem(SOUND_SESSION_KEY, "on"); else sessionStorage.removeItem(SOUND_SESSION_KEY); } catch {} }
  sound.sessionOn = loadSoundSession();
  function soundRememberOn() { return prefs.soundRemember !== false; }
  function canHostUnmute(platform) { return platform === "youtube" || platform === "tiktok" || (platform === "facebook" && !!state.fbNativeVideo); }
  function shouldStartMuted(platform) {
    if (!soundRememberOn() || !sound.sessionOn) return true;
    return !canHostUnmute(platform);
  }
  function rememberSound() {
    if (!soundRememberOn()) return;
    sound.sessionOn = true; saveSoundSession(true);
  }
  function applySoundParams(platform, url, forceMuted) {
    if (!url) return url;
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, "");
      // v19: after swipe/Next/Prev, start muted even if sound is remembered on.
      // Muted autoplay is the reliable path; sound is restored afterwards where
      // the platform allows it.
      const muted = !!forceMuted || shouldStartMuted(platform);
      if (/youtube(-nocookie)?\.com$/.test(host)) u.searchParams.set("mute", muted ? "1" : "0");
      else if (host === "tiktok.com" && u.pathname.indexOf("/player/") === 0) u.searchParams.set("muted", muted ? "1" : "0");
      else if (host === "facebook.com" && u.pathname.indexOf("/plugins/video.php") === 0) u.searchParams.set("mute", muted ? "1" : "0");
      return u.href;
    } catch { return url; }
  }
  function playerFrame() { return $("#playerStage iframe"); }
  function ytCommand(func, args) {
    const f = playerFrame(); if (!f || !f.contentWindow) return;
    const msg = JSON.stringify({ event: "command", func: func, args: args || [], id: "reelroom", channel: "widget" });
    for (const origin of ["https://www.youtube-nocookie.com", "https://www.youtube.com"]) {
      try { f.contentWindow.postMessage(msg, origin); } catch {}
    }
  }
  function tiktokCommand(type, value) {
    const f = playerFrame(); if (!f || !f.contentWindow) return;
    try { f.contentWindow.postMessage({ "x-tiktok-player": true, type: type, value: value }, "https://www.tiktok.com"); } catch {}
  }
  function sendUnmute(platform) {
    if (platform === "youtube") { ytCommand("unMute"); ytCommand("playVideo"); }
    else if (platform === "tiktok") { tiktokCommand("unMute"); }
    else if (platform === "facebook" && state.fbNativeVideo) {
      const v = state.fbNativeVideo;
      v.muted = false;
      const p = v.play(); if (p && p.catch) p.catch(() => {});
    }
  }
  function setSoundConfirmed(on) {
    // A muted report during an unmute attempt is not proof that the attempt
    // has finished. Wait for confirmation or the fallback timer.
    if (!on && sound.status === "trying") return;
    clearTimeout(sound.confirmTimer);
    sound.fallback = false;
    sound.status = on ? "on" : "muted";
    if (on) rememberSound();
    updateSoundUI();
  }
  function sendMute(platform) {
    if (platform === "youtube") ytCommand("mute");
    else if (platform === "tiktok") tiktokCommand("mute");
    else if (platform === "facebook" && state.fbNativeVideo) state.fbNativeVideo.muted = true;
  }
  // Only attempt once playback has actually started. Muted autoplay remains
  // the fallback when a browser will not permit automatic sound.
  function restoreSoundAfterPlayback(platform) {
    if (!soundRememberOn() || !sound.sessionOn || sound.restoreTried || !canHostUnmute(platform)) return;
    if (sound.platform !== platform || $("#playerModal").hidden || state.backGuardOpen) return;
    sound.restoreTried = true;
    if (sound.status === "on") return;
    const seq = sound.seq;
    clearAutoplayNudges();
    sound.status = "trying"; sound.fallback = false; updateSoundUI();
    if (platform === "facebook" && state.fbNativeVideo) {
      const video = state.fbNativeVideo;
      video.muted = false;
      const play = video.play();
      if (play && play.catch) play.catch(() => {
        if (sound.seq !== seq || state.fbNativeVideo !== video) return;
        video.muted = true;
        sound.status = "fallback"; sound.fallback = true; updateSoundUI();
        const retry = video.play(); if (retry && retry.catch) retry.catch(() => {});
      });
    } else sendUnmute(platform);
    clearTimeout(sound.confirmTimer);
    sound.confirmTimer = setTimeout(() => {
      if (sound.seq !== seq || sound.status !== "trying") return;
      sound.status = "fallback"; sound.fallback = true;
      // If unmuting stopped an iframe, keep playback going muted.
      if (bridge.playerState === 2) {
        sendMute(platform);
        if (platform === "youtube") ytCommand("playVideo");
        else if (platform === "tiktok") tiktokCommand("play");
      }
      updateSoundUI();
    }, 2200);
  }
  function initSoundFor(platform, opts = {}) {
    clearTimeout(sound.confirmTimer);
    ++sound.seq;
    sound.platform = platform || "";
    sound.fallback = false;
    sound.restoreTried = false;
    // Start navigation muted for reliable playback; restore the remembered
    // choice only after the new video actually starts playing.
    const mutedStart = !!opts.mutedStart || shouldStartMuted(platform);
    if (platform === "instagram") sound.status = "unknown";
    else sound.status = mutedStart ? "muted" : "trying";
    updateSoundUI();
  }
  function requestSound() {
    const platform = state.activePlatform || sound.platform;
    if (!platform) return;
    clearAutoplayNudges();
    state.navAutoplayAt = 0;
    showFsControls();
    if (sound.status === "on" && canHostUnmute(platform)) {
      clearTimeout(sound.confirmTimer);
      sound.sessionOn = false; saveSoundSession(false);
      sound.restoreTried = true;
      sound.status = "muted"; sound.fallback = false;
      sendMute(platform); updateSoundUI();
      return;
    }
    if (canHostUnmute(platform)) {
      sound.status = "trying"; sound.fallback = false;
      sendUnmute(platform);
      rememberSound();
      updateSoundUI();
      clearTimeout(sound.confirmTimer);
      sound.confirmTimer = setTimeout(() => {
        if (sound.status === "trying") { sound.status = "fallback"; sound.fallback = true; updateSoundUI(); }
      }, 1800);
    } else {
      sound.status = "fallback"; sound.fallback = true;
      updateSoundUI();
      toast(platform === "instagram"
        ? "Tap the speaker inside the Instagram video. If it is hidden, use Show full post."
        : "Tap the speaker inside the Facebook video to enable sound.");
    }
  }
  function toggleSoundRemember() {
    prefs.soundRemember = !soundRememberOn(); savePrefs();
    if (!prefs.soundRemember) { sound.sessionOn = false; saveSoundSession(false); }
    updateSoundUI(); syncFsMore();
    toast(prefs.soundRemember ? "Will remember sound for this session" : "Sound memory off");
  }
  function updateSoundUI() {
    const modal = $("#playerModal");
    const open = modal && !modal.hidden;
    const big = open && inFullscreen() && state.playerView === "big";
    const helper = $("#soundHelperBtn"), helperText = $("#soundHelperText"), helperIcon = $("#soundHelperIcon");
    const hint = $("#soundHint");
    const fsBtn = $("#fsSoundBtn"), actionBtn = $("#soundActionBtn");
    const on = sound.status === "on";
    const hostable = canHostUnmute(sound.platform);
    const label = on ? "Sound on" : (sound.status === "trying" ? "Checking sound" : (sound.fallback && hostable ? "Sound?" : (hostable ? "Sound off" : "Sound")));
    const icon = on ? "🔊" : ((sound.status === "trying" || sound.fallback || !hostable) ? "🔈" : "🔇");
    if (helper) {
      const current = currentList()[state.playerIndex];
      helper.hidden = !(big && !state.moreOpen && current && !isPostItem(current) && !isLinkItem(current));
      if (helperText) helperText.textContent = label;
      if (helperIcon) helperIcon.textContent = icon;
      helper.setAttribute("aria-pressed", String(on));
      const helpLabel = on ? "Mute sound" : (sound.status === "trying" ? "Checking sound" : (sound.fallback ? "Sound unconfirmed; try sound" : (hostable ? "Turn sound on" : "Sound options")));
      helper.setAttribute("aria-label", helpLabel);
      helper.title = helpLabel;
    }
    if (hint) {
      // Do not cover the picture with a persistent fallback message.
      hint.hidden = true;
      hint.textContent = sound.fallback
        ? (hostable
            ? "ReelRoom asked the player to unmute. If it is still silent, tap the speaker inside the video."
            : (sound.platform === "instagram"
                ? "Instagram controls its own sound. Tap the speaker inside the video, or use Show full post."
                : "Facebook controls its own sound. Tap the speaker inside the video."))
        : "";
    }
    if (fsBtn) {
      fsBtn.textContent = icon;
      fsBtn.setAttribute("aria-pressed", String(on));
      fsBtn.title = on ? "Mute sound (S)" : (hostable ? "Enable sound (S)" : "Sound options (S)");
      fsBtn.setAttribute("aria-label", fsBtn.title);
    }
    if (actionBtn) {
      actionBtn.textContent = icon + (on ? " Sound on" : " Enable sound");
      actionBtn.setAttribute("aria-pressed", String(on));
    }
    const rem = $("#fsSoundRememberBtn");
    if (rem) { rem.textContent = soundRememberOn() ? "On" : "Off"; rem.setAttribute("aria-pressed", String(soundRememberOn())); }
  }

  // ================= v16: reliable resume + phone-back guard =================
  function fmtClock(s) {
    s = Math.max(0, Math.floor(Number(s) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h > 0 ? h + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0")
      : m + ":" + String(sec).padStart(2, "0");
  }
  function resumePosition(item, platform) {
    if (!prefs.autoResume || !item || item.watched) return 0;
    if (platform !== "youtube" && platform !== "tiktok") return 0;
    const pos = Number(item.watch_seconds) || 0;
    const prog = Number(item.progress) || 0;
    if (pos <= 5 || prog >= 0.92) return 0;
    return Math.floor(pos);
  }
  function armPlayerHistory() {
    try {
      history.pushState({ reelroom: "player-guard" }, "", location.href);
      state.playerHistoryActive = true;
    } catch {}
  }
  function showBackGuard() {
    state.backGuardOpen = true;
    const shell = $("#playerShell"); if (shell) shell.classList.add("guard-open");
    const g = $("#backGuard"); if (g) { g.hidden = false; g.classList.add("open"); }
    const it = currentList()[state.playerIndex];
    const pos = bridge.duration > 0 ? bridge.currentTime : (it ? Number(it.watch_seconds) || 0 : 0);
    const txt = $("#backGuardText");
    const platform = state.activePlatform || (it && it.platform);
    if (txt) {
      txt.textContent = canResumePlatform(platform)
        ? "Your place will be saved at " + fmtClock(pos) + ". You can resume from Continue watching."
        : "This platform cannot resume the exact place. ReelRoom will remember the video, and you can Undo if this was accidental.";
    }
    clearAutoplayNudges();
    if (state.activePlatform === "youtube") ytCommand("pauseVideo");
    else if (state.activePlatform === "tiktok") tiktokCommand("pause");
    else if (state.activePlatform === "facebook" && state.fbNativeVideo) { try { state.fbNativeVideo.pause(); } catch {} }
    const b = $("#backGuardContinueBtn"); if (b) b.focus();
    updateSwipeLayer();
  }
  function hideBackGuard() {
    state.backGuardOpen = false;
    const shell = $("#playerShell"); if (shell) shell.classList.remove("guard-open");
    const g = $("#backGuard"); if (g) { g.hidden = true; g.classList.remove("open"); }
    updateSwipeLayer();
  }
  function canResumePlatform(platform) { return platform === "youtube" || platform === "tiktok"; }
  function handlePlayerBack(fromPopstate) {
    if ($("#playerModal").hidden) return;
    if (state.moreOpen) { closeFsMore(); if (fromPopstate) armPlayerHistory(); return; }
    if (state.backGuardOpen) { hideBackGuard(); if (fromPopstate) armPlayerHistory(); return; }
    const mode = prefs.backGuard || "smart";
    const it = currentList()[state.playerIndex];
    const platform = state.activePlatform || (it && it.platform);
    const pos = bridge.duration > 0 ? bridge.currentTime : (it ? Number(it.watch_seconds) || 0 : 0);
    const usefulResume = canResumePlatform(platform) && pos > 5 && Number((it && it.progress) || 0) < 0.92 && !(it && it.watched);
    // Smart: protect resume where it actually works; otherwise exit cleanly + Undo.
    if (mode === "off" || (mode === "smart" && !usefulResume)) {
      closePlayer({ fromPopstate: !!fromPopstate, undo: true });
      return;
    }
    if (mode === "double") {
      const now = Date.now();
      if (now - state.lastBackPress < 2000) { state.lastBackPress = 0; closePlayer({ fromPopstate: !!fromPopstate, undo: true }); }
      else { state.lastBackPress = now; toast("Press Back again to exit."); if (fromPopstate) armPlayerHistory(); }
      return;
    }
    showBackGuard();
    if (fromPopstate) armPlayerHistory();
  }
  let lastProgressFlush = 0;
  function flushProgress() {
    const it = currentList()[state.playerIndex];
    if (!it || $("#playerModal").hidden) return;
    const now = Date.now();
    if (now - lastProgressFlush < 1000) return;
    lastProgressFlush = now;
    saveProgress(it, true, { keepalive: true });
  }
  function toggleAutoResume() {
    prefs.autoResume = !prefs.autoResume; savePrefs(); syncFsMore();
    toast(prefs.autoResume ? "Auto-resume on" : "Auto-resume off");
  }
  function applyBackGuard(value) {
    prefs.backGuard = ["smart", "ask", "double", "off"].includes(value) ? value : "smart";
    savePrefs(); syncFsMore();
    toast(prefs.backGuard === "smart" ? "Smart Back: protects resume, Undo elsewhere"
      : prefs.backGuard === "ask" ? "Back will ask before leaving"
      : prefs.backGuard === "double" ? "Press Back twice to exit"
      : "Back exits immediately");
  }
  function applySwipeNav(value) {
    prefs.swipeNav = ["edges", "anywhere", "off"].includes(value) ? value : "edges";
    savePrefs(); syncFsMore(); updateSwipeLayer();
    toast(prefs.swipeNav === "edges" ? "Swipe on edges / controls" : prefs.swipeNav === "anywhere" ? "Swipe anywhere; centre Play stays tappable" : "Swipe navigation off");
  }
  function toggleReelsMode() {
    prefs.reelsMode = !prefs.reelsMode; savePrefs(); syncFsMore();
    toast(prefs.reelsMode ? "Reels mode: swipes move through short/vertical videos" : "Reels mode off");
  }
  function isVerticalItem(item) {
    return !!item && (item.media_type === "reel" || item.media_type === "short" || item.platform === "tiktok");
  }
  function hideUndo() {
    state.undoId = null; clearTimeout(state.undoTimer);
    const bar = $("#undoBar"); if (bar) bar.hidden = true;
  }
  function showUndo(item) {
    if (!item) return;
    state.undoId = item.id;
    const bar = $("#undoBar"), txt = $("#undoText");
    if (txt) txt.textContent = canResumePlatform(item.platform)
      ? "Video closed. Resume is saved."
      : "Video closed. Exact resume is not supported.";
    if (bar) bar.hidden = false;
    clearTimeout(state.undoTimer);
    state.undoTimer = setTimeout(hideUndo, 6000);
  }
  function updateSwipeLayer() {
    const layer = $("#swipeLayer"); if (!layer) return;
    const crop = $("#cropAdjust");
    const cur = currentList()[state.playerIndex];
    const igPost = state.igActive && isPostItem(cur);
    const fbPost = cur && cur.platform === "facebook" && isPostItem(cur);
    const on = prefs.swipeNav === "anywhere" && !$("#playerModal").hidden &&
      state.playerView === "big" && !state.moreOpen && !state.backGuardOpen && $("#orgModal").hidden && (!crop || crop.hidden) &&
      !igPost && !fbPost; // v57 carousel / v60 reading mode: post owns the scroll
    layer.hidden = !on;
    if (on) layoutSwipeZones();
  }
  // v22: keep the embedded player's own control bar tappable in Anywhere mode.
  // We measure the real video box and leave two tap-through holes: the centre
  // Play button and the strip along the video's bottom edge (speaker/pause/seek).
  function swipeControlBarHeight() {
    // When the app controls are tucked away, leave a generous strip for the
    // underlying player's controls, including its fullscreen button.
    if ($("#playerShell")?.classList.contains("fs-idle")) return state.fbNativeVideo ? 120 : 100;
    if (state.fbNativeVideo) return 56;
    const p = state.activePlatform;
    if (p === "facebook") return 64;
    if (p === "instagram") return 0;
    return 48;
  }
  function layoutSwipeZones() {
    const layer = $("#swipeLayer"); if (!layer || layer.hidden) return;
    const shell = $("#playerShell"); if (!shell) return;
    const W = shell.clientWidth, H = shell.clientHeight;
    if (!W || !H) return;
    const sr = shell.getBoundingClientRect();
    const box = document.getElementById("stageBox") || document.getElementById("igWindow");
    let V = { left: 0, top: 0, width: W, height: H, bottom: H };
    if (box) {
      const r = box.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) V = { left: r.left - sr.left, top: r.top - sr.top, width: r.width, height: r.height, bottom: r.bottom - sr.top };
    }
    const hole = parseFloat(getComputedStyle(layer).getPropertyValue("--swipe-hole")) || 132;
    const cx = V.left + V.width / 2, cy = V.top + V.height / 2;
    const holeTop = Math.max(0, cy - hole / 2), holeBottom = Math.min(H, cy + hole / 2);
    const controlTop = Math.max(holeBottom, V.bottom - swipeControlBarHeight());
    const it = currentList()[state.playerIndex];
    const instagramPost = state.igActive && isPostItem(it);
    const set = (sel, x, y, w, h) => {
      const el = layer.querySelector(sel); if (!el) return;
      el.style.left = Math.max(0, x) + "px"; el.style.top = Math.max(0, y) + "px";
      el.style.width = Math.max(0, w) + "px"; el.style.height = Math.max(0, h) + "px";
    };
    if (instagramPost) {
      // Leave both sides of an Instagram post uncovered so its carousel
      // arrows and horizontal swipes reach Instagram; centre Play stays open.
      const inset = Math.min(64, V.width * 0.22);
      const left = Math.max(0, V.left + inset), right = Math.min(W, V.left + V.width - inset);
      set(".swipe-zone-top", left, 0, Math.max(0, right-left), holeTop);
      set(".swipe-zone-left", left, holeTop, Math.max(0, cx-hole/2-left), holeBottom-holeTop);
      set(".swipe-zone-right", cx+hole/2, holeTop, Math.max(0, right-cx-hole/2), holeBottom-holeTop);
      set(".swipe-zone-bottom", left, holeBottom, Math.max(0, right-left), Math.max(0, controlTop-holeBottom));
      set(".swipe-zone-letter", 0, Math.min(H, V.bottom), W, Math.max(0, H-V.bottom));
      return;
    }
    set(".swipe-zone-top", 0, 0, W, holeTop);
    set(".swipe-zone-left", 0, holeTop, Math.max(0, cx - hole / 2), holeBottom - holeTop);
    set(".swipe-zone-right", cx + hole / 2, holeTop, Math.max(0, W - (cx + hole / 2)), holeBottom - holeTop);
    set(".swipe-zone-bottom", 0, holeBottom, W, Math.max(0, controlTop - holeBottom));
    set(".swipe-zone-letter", 0, Math.min(H, V.bottom), W, Math.max(0, H - V.bottom));
  }
  function flashSwipeHint(text) {
    const hint = $("#swipeHint"); if (!hint) return;
    hint.textContent = text; hint.classList.add("show");
    clearTimeout(flashSwipeHint._t);
    flashSwipeHint._t = setTimeout(() => hint.classList.remove("show"), 750);
  }
  function swipeStep(dir) {
    if ($("#playerModal").hidden || state.playerView !== "big") return;
    if (state.moreOpen || state.backGuardOpen) return;
    const crop = $("#cropAdjust"); if (crop && !crop.hidden) return;
    if (prefs.swipeNav === "off") return;
    const list = currentList();
    if (!list.length || state.playerIndex < 0) return;
    let target = state.playerIndex + dir;
    if (prefs.reelsMode) {
      while (target >= 0 && target < list.length && !isVerticalItem(list[target])) target += dir;
    }
    if (target < 0) { flashSwipeHint("Start of list"); return; }
    if (target >= list.length) { flashSwipeHint("End of list"); return; }
    showFsControls(); // v68: incoming item opens with controls shown
    stepPlayer(target - state.playerIndex);
  }

  function embedWithApi(platform, item, url) {
    if (!url) return url;
    const navBoost = Date.now() - (state.navAutoplayAt || 0) < 2500;
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, "");
      if (/youtube(-nocookie)?\.com$/.test(host)) {
        u.searchParams.set("autoplay", "1");
        u.searchParams.set("playsinline", "1");
        u.searchParams.set("rel", "0");
        u.searchParams.set("enablejsapi", "1");
        if (/^https?:/.test(location.origin)) u.searchParams.set("origin", location.origin);
        const pos = resumePosition(item, "youtube");
        if (pos > 0) u.searchParams.set("start", String(pos));
      } else if (host === "tiktok.com" && u.pathname.indexOf("/player/") === 0) {
        u.searchParams.set("autoplay", "1");
      } else if (host === "facebook.com" && u.pathname.indexOf("/plugins/video.php") === 0) {
        u.searchParams.set("autoplay", "true");
      }
      return applySoundParams(platform, u.href, navBoost);
    } catch { return applySoundParams(platform, url, navBoost); }
  }

  async function markOpened(item) {
    try {
      const updated = await api(`/api/items/${item.id}`, { method: "PATCH", body: { last_opened_at: new Date().toISOString() } });
      const idx = state.items.findIndex((i) => i.id === updated.id);
      if (idx >= 0) state.items[idx] = updated;
    } catch {}
  }

  // v38: in the big view the caption floats over the picture. It must sit
  // above the control bar, and the sound button above the caption. Both
  // heights are measured, so the layout is right on any screen.
  function syncCaptionLayout() {
    const shell = $("#playerShell");
    if (!shell) return;
    const modal = $("#playerModal");
    const open = !!modal && !modal.hidden;
    const bar = $("#fsBar");
    const panel = $("#playerPostText");
    const barH = open && bar && !document.body.classList.contains("tv-mode") ? Math.round(bar.getBoundingClientRect().height) + 16 : 0;
    const panelH = open && panel && !panel.hidden ? Math.round(panel.getBoundingClientRect().height) : 0;
    const org = $("#playerOrganize");
    const orgH = open && org ? Math.round(org.getBoundingClientRect().height) : 0;
    // Set on the page so the caption, sound and toast can stay apart.
    document.body.style.setProperty("--fs-bottom", barH + "px");
    document.body.style.setProperty("--caption-h", panelH + "px");
    document.body.style.setProperty("--organize-h", orgH + "px");
  }

  function renderPlayerOrg(item) {
    const wrap = $("#playerOrgSummary");
    if (!wrap || !item) return;
    const collection = item.collection ? `<span class="player-org-chip collection">📁 ${esc(item.collection)}</span>` : "";
    const tags = (item.tags || []).map((tag) => `<span class="player-org-chip">#${esc(tag)}</span>`).join("");
    wrap.innerHTML = collection + tags || '<span class="player-org-empty">No collection or tags yet</span>';
    wrap.title = [item.collection ? `Collection: ${item.collection}` : "No collection", ...(item.tags || []).map((t) => `#${t}`)].join(" · ");
  }


  // v80: open in the platform app on Android via intent, browser fallback.
  function openExternal(url) {
    const u = appUrl(url);
    if (u.startsWith("intent://") || u.startsWith("vnd.youtube://")) { window.location.href = u; return; }
    window.open(u, "_blank", "noopener");
  }
  function appUrl(url) {
    try {
      if (!/Android/i.test(navigator.userAgent || "")) return url;
      const u = new URL(url);
      const pkgs = { "youtube.com": "com.google.android.youtube", "youtu.be": "com.google.android.youtube",
        "instagram.com": "com.instagram.android", "facebook.com": "com.facebook.katana",
        "fb.watch": "com.facebook.katana", "tiktok.com": "com.zhiliaoapp.musically" };
      const host = u.hostname.replace(/^www\.|^m\./, "");
      const pkg = pkgs[host];
      if (!pkg) return url;
      return "intent://" + u.host + u.pathname + u.search +
        "#Intent;action=android.intent.action.VIEW;scheme=https;package=" + pkg +
        ";S.browser_fallback_url=" + encodeURIComponent(url) + ";end";
    } catch { return url; }
  }

  function renderPlayer(item) {
    $("#playerShell").classList.toggle("player-has-video", !isPostItem(item));
    renderPlayerOrg(item);
    $("#playerTitle").textContent = displayTitle(item);
    // v38: Facebook's post embed leaves the caption outside the picture —
    // show it here instead.
    const postText = $("#playerPostText");
    if (postText) {
      const raw = String(item.post_text || "").trim();
      const fbFallback = item.platform === "facebook" && isPostItem(item) && (!raw || facebookLoginText(item));
      const txt = fbFallback ? "Caption unavailable in ReelRoom. Facebook may require sign-in or restrict this post. Open it in Facebook to view it." : raw;
      postText.hidden = !txt;
      const heading = $("#postTextToggle span"); if (heading) heading.textContent = fbFallback ? "Facebook post" : "Caption";
      // Reuse the trusted native Open original link: Android opens the Facebook app.
      const original = $("#openOriginalBtn"), actions = $("#playerActions");
      if (original && actions) {
        if (fbFallback) { postText.appendChild(original); original.textContent = "Open in Facebook ↗"; }
        else { actions.prepend(original); original.textContent = "Open original ↗"; }
        original.classList.toggle("post-original", fbFallback);
      }
      if (state.captionItemId !== item.id) {
        state.captionItemId = item.id;
        // Keep Instagram captions available but folded until requested. Other
        // providers' picture-post captions stay open as before.
        const folded = item.platform === "instagram";
        postText.classList.toggle("folded", folded);
        $("#postTextToggle").setAttribute("aria-expanded", String(!folded));
      }
      const body = $("#playerPostTextBody");
      if (body) body.textContent = txt;
    }
    syncCaptionLayout();
    $("#playerSub").textContent = [item.author, PLATFORM_LABEL[item.platform], TYPE_LABEL[item.media_type], item.collection].filter(Boolean).join(" · ");
    { const b=$("#openOriginalBtn"); b.href = safeUrl(item.canonical_url || item.url); b.target = "_blank"; b.rel = "noopener noreferrer"; }
    $("#favBtn").textContent = item.favorite ? "★ Favorited" : "☆ Favorite";
    $("#watchedBtn").textContent = item.watched ? "✓ Watched" : "Mark watched";

    const stage = $("#playerStage");
    state.fbNativeVideo = null;
    state.fbStreamSeq++;
    state.fbSmallUrl = null;
    state.fbResolution = 0;
    ensurePlayerActionButtons();

    const sources = activeSources(item);
    const hasBackup = sources.length > 1;
    const useBackup = hasBackup && state.useBackup !== false;
    const active = useBackup ? sources[1] : sources[0];
    const embed = active.embed;

    const origBtn = $("#sourceOriginalBtn");
    const backBtn = $("#sourceBackupBtn");
    const addBackupBtn = $("#addBackupBtn");
    if (origBtn && backBtn) {
      origBtn.hidden = !hasBackup;
      backBtn.hidden = !hasBackup;
      if (hasBackup) {
        origBtn.textContent = (useBackup ? "" : "✓ ") + "Original · " + sources[0].label;
        backBtn.textContent = (useBackup ? "✓ " : "") + "Backup · " + sources[1].label;
        origBtn.disabled = !useBackup;
        backBtn.disabled = useBackup;
      }
    }
    if (addBackupBtn) {
      addBackupBtn.hidden = false;
      addBackupBtn.textContent = hasBackup ? "Change backup link" : "Add backup link";
    }
    { const b=$("#openOriginalBtn"); b.href = active.url || safeUrl(item.canonical_url || item.url); b.target = "_blank"; b.rel = "noopener noreferrer"; }

    const fbPostBtn = $("#fbPostPlayerBtn");
    const fbVideoBtn = $("#fbVideoPlayerBtn");
    if (fbPostBtn) fbPostBtn.hidden = true;
    if (fbVideoBtn) fbVideoBtn.hidden = true;
    if (!useBackup && item.platform === "facebook") {
      const { alt } = facebookEmbeds(item);
      if (alt && fbPostBtn && fbVideoBtn) {
        const usingPost = embed.includes("/plugins/post.php");
        fbPostBtn.hidden = false;
        fbVideoBtn.hidden = false;
        fbPostBtn.textContent = usingPost ? "Post player ✓" : "Try post player";
        fbVideoBtn.textContent = usingPost ? "Try video player" : "Video player ✓";
        fbPostBtn.disabled = usingPost;
        fbVideoBtn.disabled = !usingPost;
      }
    }

    cancelCountdown();
    const cls = stageClass(active, embed);
    const embedSrc = embedWithApi(active.platform, item, embed);
    const prepared = !useBackup && active.platform === "facebook" && !embed.includes("/plugins/post.php") ? takePreparedFacebook(item) : null;
    const navBoost = Date.now() - (state.navAutoplayAt || 0) < 2500;
    state.igActive = active.platform === "instagram" && !!embedSrc;
    const frameHtml = `<iframe src="${esc(embedSrc)}" title="${esc(item.title)}" allow="accelerometer; autoplay *; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen *" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
    // A prepared native video can be mounted without briefly displaying the
    // fallback iframe first. An unprepared or still-pending item keeps it.
    const readyPrepared = prepared && prepared.data && safeUrl(prepared.data.stream_url);
    const nativeFbPost = !useBackup && item.platform === "facebook" && isPostItem(item) &&
      embed.includes("/plugins/post.php") && item.thumbnail_url &&
      String(item.post_text || "").trim() && !facebookLoginText(item);
    if (nativeFbPost) {
      const pt = $("#playerPostText"); if (pt) pt.hidden = true; // caption lives in the article now
      stage.innerHTML = `<article class="fb-native-post" id="stageBox">
        <header><span class="fb-native-ava">${esc((item.author || "f").trim().charAt(0).toUpperCase())}</span>
        <span><b>${esc(item.author || "Facebook post")}</b><small>Facebook post</small></span></header>
        <img src="${esc(item.thumbnail_url)}" alt="${esc(displayTitle(item))}">
        <div class="fb-native-caption">${esc(String(item.post_text).trim())}</div>
      </article>`;
    } else stage.innerHTML = readyPrepared
      ? `<div class="${cls}" id="stageBox"></div>`
      : embedSrc
      ? (state.igActive
          ? `<div class="${cls} ig-window" id="igWindow">${frameHtml}</div>`
          : `<div class="${cls}" id="stageBox">${frameHtml}</div>`)
      : `<div style="padding:40px;color:#aaa;">No embed available. Use “Open original”.</div>`;
    if (state.igActive) {
      layoutInstagram();
      measureAspect(item).then(aspect => {
        const current = currentList()[state.playerIndex];
        if (aspect && state.igActive && current?.id === item.id && !$("#playerModal").hidden) { layoutInstagram(); layoutSwipeZones(); }
      });
    }
    syncIgButtons();
    if (state.igActive && isPostItem(item)) flashSwipeHint("Swipe sideways for more photos");
    if (item.platform === "facebook" && isPostItem(item)) flashSwipeHint("Scroll to read · swipe up at end for next");

    state.fbAutoFit = item.platform === "facebook" && !useBackup && !embed.includes("/plugins/post.php");
    lastFitKey = "";
    if (state.fbAutoFit) sizeFacebookStage(item);
    observeStage();
    updateSwipeLayer(); // v61: re-decide per item (reading/carousel/video)
    layoutSwipeZones();
    syncFsChrome();

    // playback reporting + continue-watching tracking
    resetBridge(active.platform);
    state.activePlatform = active.platform;
    initSoundFor(active.platform, { mutedStart: navBoost });
    if (navBoost) scheduleAutoplayNudges(active.platform);
    const rp = resumePosition(item, active.platform);
    state.pendingTikTokSeek = active.platform === "tiktok" ? rp : 0;
    if (rp > 0) {
      // Let the first-open control hint finish before announcing the resume point.
      clearTimeout(state.resumeToastTimer);
      state.resumeToastTimer = setTimeout(() => {
        if (!$("#playerModal").hidden) toast("Resuming from " + fmtClock(rp));
      }, 3300);
    }
    const frame = stage.querySelector("iframe");
    if (frame) resolveFacebookShareInPlayer(item, frame, useBackup);
    if (frame && active.platform === "youtube") {
      frame.addEventListener("load", () => {
        ytHandshake(frame);
        setTimeout(() => ytHandshake(frame), 900);
        setTimeout(() => ytHandshake(frame), 2600);
        if (navBoost) {
          // Best-effort play kick after swipe/Next/Prev. The URL already asks for
          // muted autoplay; this helps players that load paused.
          setTimeout(() => { if (!$("#playerModal").hidden && state.activePlatform === "youtube") ytCommand("playVideo"); }, 700);
          setTimeout(() => { if (!$("#playerModal").hidden && state.activePlatform === "youtube") ytCommand("playVideo"); }, 1800);
        }
      });
    }
    startTracking(item);
    markOpened(item);
    renderUpNext({ ...item, platform: active.platform });
    if (prefs.autoplay && !reportsProgress(active.platform) && prefs.advanceSecs > 0) {
      startCountdown(prefs.advanceSecs);
    }
    clearTimeout(state.reportWatchdog);
    if (reportsProgress(active.platform)) {
      state.reportWatchdog = setTimeout(() => {
        if ($("#playerModal").hidden || bridge.duration > 0) return;
        if (prefs.autoplay && prefs.advanceSecs > 0) {
          setUpnextStatus("This player isn't reporting playback — falling back to the " + prefs.advanceSecs + "s timer.");
          startCountdown(prefs.advanceSecs);
        } else {
          setUpnextStatus("This player isn't reporting playback. Set a timer above, or press › for the next one.");
        }
      }, 12000);
    }
    $("#playerModal").classList.toggle("theatre", state.playerView === "details" && !!prefs.theatre);
    const titleEl = $("#playerTitle");
    if (titleEl) titleEl.title = displayTitle(item);
    updateFsBtn();
    syncFsMore();
    updateSoundUI();

    const note = document.querySelector(".embed-note");
    if (note) {
      if (useBackup) {
        note.textContent = "Playing your backup link (" + sources[1].label + "). Switch to “Original” to see the source post.";
      } else if (item.platform === "facebook") {
        note.textContent = "If Facebook says “content owned by someone else”, Facebook is refusing to let this video play on other websites. Add a backup link to the same clip on YouTube, TikTok or Instagram and ReelRoom will play that here instead.";
      } else {
        note.textContent = "Playback blocked? Use “Open original”, or add a backup link to the same clip on another site.";
      }
    }

    // v21: Facebook-hosted stream upgrade. The regular iframe is already in the
    // stage as the fallback; if the stream endpoint succeeds, replace it with a
    // native <video> that can autoplay muted after swipe. If anything fails, the
    // iframe remains and the user can tap Facebook's Play button once.
    if (!useBackup && active.platform === "facebook" &&
        (item.media_type === "video" || item.media_type === "reel") &&
        !embed.includes("/plugins/post.php") && !state.fbStreamFailed.has(item.id)) {
      tryFacebookStreamUpgrade(item, state.fbStreamSeq, prepared);
    }
    // v70: Instagram direct-video attempt in the player render path (v69 put
    // this in the shuffle toggle by mistake, so it never ran on open).
    if (!useBackup && active.platform === "instagram" && !isPostItem(item)) { // v71 IG reels stored as video
      tryInstagramStreamUpgrade(item, state.fbStreamSeq);
    }

    scheduleNextFacebookPreparation();
    const list = currentList();
    $("#prevBtn").disabled = state.playerIndex <= 0;
    $("#nextBtn").disabled = state.playerIndex >= list.length - 1;
  }

  function closePlayer(opts = {}) {
    const item = currentList()[state.playerIndex];
    if (state.forYouPlaying && item && state.forYouOpen) {
      const index = state.forYouQueue.findIndex(v => v.id === item.id);
      if (index >= 0) state.forYouIndex = index;
    }
    state.forYouPlaying = false;
    cancelCountdown();
    stopTracking();
    clearAutoplayNudges();
    clearNextFacebookPreparation();
    if (state.fbNativeVideo) { try { state.fbNativeVideo.pause(); } catch {} }
    state.fbNativeVideo = null;
    state.fbStreamSeq++;
    clearTimeout(state.reportWatchdog);
    if (item) saveProgress(item, true, { keepalive: true }).then(() => { if (state.view === "history" && $("#playerModal").hidden) render(); else renderContinue(); });
    if (opts.undo && item) showUndo(item); else hideUndo();
    closeFsMore();
    hideBackGuard();
    clearTimeout(fsIdleTimer); fsIdleTimer = null; // v68: no stale timer into next open
    if (inFullscreen()) exitFullscreen();
    const shell = $("#playerShell");
    if (shell) shell.classList.remove("pseudo-fs", "details-view", "more-open", "fs-idle", "fs-manual-hidden", "player-has-video", "guard-open");
    state.controlsHiddenByUser = false;
    syncControlsToggle();
    state.playerView = "big";
    $("#playerModal").hidden = true;
    $("#playerStage").innerHTML = "";
    document.body.style.overflow = "";
    syncCaptionLayout();
    state.playerIndex = -1;
    state.playerQueue = null;
    state.playerBaseQueue = null;
    if (state.forYouOpen) renderForYou();
    state.igActive = false;
    resetBridge("");
    clearTimeout(sound.confirmTimer);
    sound.seq++; // invalidate pending sound attempts after the player closes
    sound.status = "muted"; sound.fallback = false; sound.platform = "";
    updateSoundUI();
    // If we pushed a history guard entry, remove it when closing from the UI.
    // When closing because the user already pressed Back (popstate), do not go back again.
    if (state.playerHistoryActive && !opts.fromPopstate) {
      state.playerHistoryActive = false;
      try { history.back(); } catch {}
    } else {
      state.playerHistoryActive = false;
    }
    const back = state.returnFocusId && document.querySelector(`#grid .card[data-id="${state.returnFocusId}"]`);
    if (state.forYouOpen) $("#fyPlay").focus({ preventScroll: true });
    else if (back) back.focus();
  }

  function stepPlayer(delta) {
    if (!$("#orgModal").hidden) return;
    const list = currentList();
    // v37: links are not videos — the player steps over them
    let next = state.playerIndex + delta;
    while (next >= 0 && next < list.length && isLinkItem(list[next])) next += delta;
    if (next < 0 || next >= list.length) return;
    const prevItem = list[state.playerIndex];
    cancelCountdown();
    stopTracking();
    clearTimeout(state.reportWatchdog);
    if (prevItem) saveProgress(prevItem, true);
    state.playerIndex = next;
    state.fbUseAlt = false;
    state.useBackup = null;
    // v19: navigation by swipe/Next/Prev should start the next embed automatically.
    state.navAutoplayAt = Date.now();
    renderPlayer(list[next]);
  }

  async function copyCurrentLink() {
    const item = currentList()[state.playerIndex];
    const url = item?.canonical_url || item?.url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      prompt("Copy this link:", url);
    }
  }

  // Updating a flag must not rebuild the player or restart its video.
  // Freeze the queue first: removing a favorite (or marking watched) can make
  // the current item disappear from the active filter while it is playing.
  function preservePlayerQueue() {
    if (!$("#playerModal").hidden && !state.playerQueue) {
      state.playerQueue = currentList().map((i) => i.id);
    }
  }
  function syncPlayerFlags(id) {
    if ($("#playerModal").hidden || state.playerIndex < 0) return;
    const current = currentList()[state.playerIndex];
    if (!current || current.id !== id) return; // the user may have swiped meanwhile
    $("#favBtn").textContent = current.favorite ? "★ Favorited" : "☆ Favorite";
    $("#watchedBtn").textContent = current.watched ? "✓ Watched" : "Mark watched";
    syncFsMore();
  }
  async function toggleFav(item) {
    preservePlayerQueue();
    try {
      const updated = await api(`/api/items/${item.id}`, { method: "PATCH", body: { favorite: !item.favorite } });
      const stored = state.items.find((i) => i.id === item.id);
      if (stored) stored.favorite = updated.favorite;
      item.favorite = updated.favorite;
      render();
      syncPlayerFlags(item.id);
    } catch (e) { toast(e.message); }
  }

  async function toggleWatched(item) {
    preservePlayerQueue();
    try {
      const updated = await api(`/api/items/${item.id}`, { method: "PATCH", body: { watched: !item.watched } });
      const stored = state.items.find((i) => i.id === item.id);
      if (stored) stored.watched = updated.watched;
      item.watched = updated.watched;
      render();
      syncPlayerFlags(item.id);
    } catch (e) { toast(e.message); }
  }

  async function deleteItem(item) {
    if (!confirm(`Delete “${item.title || item.url}” from your library?`)) return;
    try {
      try { await api(`/api/items/${item.id}`, { method: "DELETE" }); }
      catch (e) {
        if (e.status !== 503) throw e;
        await new Promise((r) => setTimeout(r, 900));
        await api(`/api/items/${item.id}`, { method: "DELETE" });
      }
      state.items = state.items.filter((i) => i.id !== item.id);
      closePlayer();
      render();
      toast("Deleted");
    } catch (e) { toast(e.message); }
  }

  // ---------- add ----------
  function detectPlatform(url) {
    const u = url.toLowerCase();
    if (u.includes("youtube.com") || u.includes("youtu.be")) return "youtube";
    if (u.includes("tiktok.com")) return "tiktok";
    if (u.includes("instagram.com")) return "instagram";
    if (u.includes("facebook.com") || u.includes("fb.watch")) return "facebook";
    // v37: any other web address is saved as a link, not as a video
    if (/^https?:\/\//i.test(String(url || ""))) return "web";
    return null;
  }
  // v37: a saved website is a link — the video player must never open it.
  function isLinkItem(item) { return !!item && item.platform === "web"; }
  // v38: a post is a picture (or a photo album), not a video. It has no play
  // button, no progress bar and no watched state.
  function isPostItem(item) {
    return !!item && item.platform !== "web" && (item.media_type === "post" || item.media_type === "image");
  }

  // v23: highlight + scroll to a newly added card so it is easy to find.
  function highlightAdded(id) {
    state.lastAddedId = id;
    clearTimeout(state.lastAddedTimer);
    state.lastAddedTimer = setTimeout(() => {
      state.lastAddedId = null;
      const c = document.querySelector(`.card[data-id="${id}"]`);
      if (c) c.classList.remove("just-added");
    }, 2600);
  }
  function scrollToCard(id) {
    requestAnimationFrame(() => {
      const c = document.querySelector(`.card[data-id="${id}"]`);
      if (c) c.scrollIntoView({ behavior: "smooth", block: "center" });
      else scrollToTop();
    });
  }
  async function undoAdd(item) {
    try {
      await api(`/api/items/${item.id}`, { method: "DELETE" });
      state.items = state.items.filter((i) => i.id !== item.id);
      render();
      toast("Removed");
    } catch (e) { toast(e.message); }
  }
  async function addSingle() {
    const url = $("#singleUrl").value.trim();
    if (!url) { toast("Paste a link first"); return; }
    const btn = $("#singleAddBtn");
    btn.disabled = true; btn.textContent = "Adding…";
    try {
      const data = await api("/api/items", {
        method: "POST",
        body: {
          url,
          title: $("#singleTitle").value.trim() || undefined,
          collection: $("#singleCollection").value.trim() || undefined,
          tags: $("#singleTags").value.trim() || undefined,
          notes: $("#singleNotes").value.trim() || undefined,
        },
      });
      const keep = $("#keepOpenAdd") && $("#keepOpenAdd").checked;
      if (data.duplicate) {
        toast("Already in your library");
        if (!keep) $("#addModal").hidden = true;
        render();
        highlightAdded(data.item.id);
        scrollToCard(data.item.id);
      } else {
        state.items.unshift(data.item);
        render();
        schedulePoll();
        highlightAdded(data.item.id);
        if (!keep) { $("#addModal").hidden = true; scrollToCard(data.item.id); }
        toast("Added to library", { label: "Undo", fn: () => undoAdd(data.item) });
      }
      hideClip();
      $("#singleUrl").value = ""; $("#singleTitle").value = ""; $("#singleNotes").value = "";
      $("#detectedPlatform").textContent = "";
      if (!keep) {
        $("#singleCollection").value = ""; $("#singleTags").value = "";
        const d = $("#addDetails"); if (d) d.open = false;
        const ab = $("#addBtn"); if (ab) ab.focus();
      } else {
        $("#singleUrl").focus();
      }
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; btn.textContent = "Add to library"; }
  }

  // v41: "Add all links" dims until the box has text.
  function syncBulkAddBtn() {
    const btn = $("#bulkAddBtn"); if (!btn) return;
    btn.disabled = !$("#bulkUrls").value.trim();
  }
  async function addBulk() {
    const text = $("#bulkUrls").value.trim();
    if (!text) { toast("Paste at least one link"); return; }
    const btn = $("#bulkAddBtn");
    btn.disabled = true; btn.textContent = "Adding…";
    try {
      const data = await api("/api/items/bulk", {
        method: "POST",
        body: { urls: text, collection: $("#bulkCollection").value.trim() || undefined, tags: $("#bulkTags").value.trim() || undefined },
      });
      const lines = [`Added: ${data.added.length}`, `Duplicates skipped: ${data.duplicates.length}`];
      if (data.errors.length) lines.push(`Errors: ${data.errors.length}`, ...data.errors.slice(0, 8).map((e) => `• ${e.url} — ${e.error}`));
      if (data.warnings && data.warnings.length) lines.push(...data.warnings.map((w) => `⚠ ${w}`));
      $("#bulkResult").textContent = lines.join("\n");
      const ba = $("#bulkActions"); if (ba) ba.hidden = false;
      toast(`Added ${data.added.length} link${data.added.length === 1 ? "" : "s"}`);
      $("#bulkUrls").value = "";
      await loadItems();
    } catch (e) { toast(e.message); }
    finally { btn.textContent = "Add all links"; syncBulkAddBtn(); }
  }

  // ---------- edit ----------
  function openEdit(item) {
    state.editingId = item.id;
    $("#editTitle").value = item.title || "";
    $("#editAuthor").value = item.author || "";
    $("#editCollection").value = item.collection || "";
    $("#editTags").value = (item.tags || []).join(", ");
    $("#editThumb").value = item.thumbnail_url || "";
    $("#editNotes").value = item.notes || "";
    $("#editType").value = item.media_type || "video";
    $("#editFavorite").checked = !!item.favorite;
    ensureBackupField();
    $("#editBackupUrl").value = item.backup_url || "";
    $("#editModal").hidden = false;
  }

  async function saveEdit() {
    if (!state.editingId) return;
    try {
      const updated = await api(`/api/items/${state.editingId}`, {
        method: "PATCH",
        body: {
          title: $("#editTitle").value.trim(),
          author: $("#editAuthor").value.trim(),
          collection: $("#editCollection").value.trim(),
          tags: $("#editTags").value,
          thumbnail_url: $("#editThumb").value.trim() || null,
          notes: $("#editNotes").value.trim(),
          media_type: $("#editType").value,
          favorite: $("#editFavorite").checked,
          backup_url: $("#editBackupUrl") ? $("#editBackupUrl").value.trim() : "",
        },
      });
      const idx = state.items.findIndex((i) => i.id === updated.id);
      if (idx >= 0) state.items[idx] = updated;
      $("#editModal").hidden = true;
      render();
      if (!$("#playerModal").hidden && state.playerIndex >= 0) renderPlayer(currentList()[state.playerIndex]);
      toast("Saved");
    } catch (e) { toast(e.message); }
  }

  // ---- v37: a saved website ----
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return String(url || "").slice(0, 60); }
  }
  async function markVisited(item) {
    if (!isLinkItem(item) || item.visited) return;
    try {
      const updated = await api(`/api/items/${item.id}`, { method: "PATCH", body: { visited: true } });
      const idx = state.items.findIndex((i) => i.id === item.id);
      if (idx >= 0) state.items[idx] = { ...state.items[idx], ...updated };
      render();
    } catch { /* a missed tick is not worth interrupting the user */ }
  }
  function isLinkedInLink(raw) {
    try { const u = new URL(raw), h = u.hostname.toLowerCase(); return u.protocol === "https:" && (h === "linkedin.com" || h.endsWith(".linkedin.com") || h === "lnkd.in" || h === "www.lnkd.in"); } catch { return false; }
  }
  let linkOpenSequence = 0, linkControlsTimer = null;
  function setLinkedInControls(show) {
    const modal = $("#linkModal"), toggle = $("#linkControlsToggle");
    if (!modal || !modal.classList.contains("linkedin-view")) return;
    modal.classList.toggle("link-controls-hidden", !show);
    if (toggle) { toggle.setAttribute("aria-expanded", String(show)); toggle.setAttribute("aria-label", show ? "Hide post controls" : "Show post controls"); }
  }
  async function openLink(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    const url = safeUrl(item.canonical_url || item.url);
    if (!url) return;
    const isLinkedIn = isLinkedInLink(url), sequence = ++linkOpenSequence;
    const frameable = item.web_frameable === true;
    const title = $("#linkTitle"), sub = $("#linkSub"), note = $("#linkNote");
    const wrap = $("#linkFrameWrap"), frame = $("#linkFrame"), openBtn = $("#linkOpenBtn");
    const modal = $("#linkModal");
    if (title) title.textContent = displayTitle(item);
    if (sub) sub.textContent = [isLinkedIn ? "LinkedIn" : (item.web_host || hostOf(url)), item.collection].filter(Boolean).join(" · ");
    if (openBtn) { openBtn.href = url; openBtn.setAttribute("href", url); openBtn.textContent = isLinkedIn ? "Open original" : "Open in browser"; }
    clearTimeout(linkControlsTimer);
    modal.classList.toggle("linkedin-view", isLinkedIn);
    modal.classList.remove("link-controls-hidden");
    const controlsToggle = $("#linkControlsToggle");
    if (controlsToggle) { controlsToggle.hidden = !isLinkedIn; controlsToggle.setAttribute("aria-expanded", "true"); controlsToggle.setAttribute("aria-label", "Hide post controls"); }
    modal.querySelector(".link-modal").classList.toggle("linkedin-post", isLinkedIn);
    if (wrap) wrap.hidden = isLinkedIn || !frameable;
    if (frame) frame.src = !isLinkedIn && frameable ? url : "about:blank";
    if (note) note.textContent = isLinkedIn ? "Loading the LinkedIn post…" : frameable ? "Showing the page inside ReelRoom. Use the button below to open it in your browser instead." : "This site does not allow pages to be shown inside apps, so it opens in your browser.";
    state.linkId = id;
    modal.hidden = false;
    updateDock();
    markVisited(item);
    if (isLinkedIn) {
      try {
        const result = await api(`/api/items/${id}/linkedin-embed`);
        if (sequence !== linkOpenSequence || state.linkId !== id || modal.hidden) return;
        const embed = safeUrl(result?.embed_url);
        // Only our fixed LinkedIn embed path can ever reach the frame.
        if (embed && /^https:\/\/www\.linkedin\.com\/embed\/feed\/update\/urn:li:(?:activity|share|ugcPost):\d{13,25}$/.test(embed)) {
          wrap.hidden = false; frame.src = embed; frame.title = "LinkedIn post";
          note.textContent = "LinkedIn may require sign-in or restrict some posts. If it doesn’t appear, use Open original.";
          linkControlsTimer = setTimeout(() => {
            if (sequence === linkOpenSequence && !modal.hidden && !document.activeElement?.closest?.(".link-modal .modal-head, .link-modal .link-actions")) setLinkedInControls(false);
          }, 2500);
          return;
        }
      } catch { if (sequence !== linkOpenSequence || state.linkId !== id || modal.hidden) return; }
      note.textContent = "This LinkedIn post couldn’t be displayed here. Use Open original to view it.";
      return;
    }
    if (!frameable) {
      // Existing website behavior: fall back to the browser immediately.
      try { window.open(url, "_blank", "noopener"); } catch {}
      toast("Opened in your browser");
    }
  }

  // ---- v26: quick organize (collections / tags) ----
  function allCollections() { return [...new Set(state.items.map((i) => i.collection).filter(Boolean))].sort(); }
  function allTags() { return [...new Set(state.items.flatMap((i) => i.tags || []))].sort(); }

  // v36: tap-chips of the collections and tags you already have, so the bulk
  // paste never invents a second "Cooking".
  function renderBulkChips() {
    const colWrap = $("#bulkColChips"), tagWrap = $("#bulkTagChips");
    if (colWrap) {
      colWrap.innerHTML = allCollections().map((c) => `<button type="button" class="org-pick" data-bcol="${esc(c)}"${colStyle(c)}>📁 ${esc(c)}</button>`).join("");
      colWrap.querySelectorAll("[data-bcol]").forEach((b) => b.addEventListener("click", () => {
        const f = $("#bulkCollection"); if (!f) return;
        f.value = b.dataset.bcol; f.dispatchEvent(new Event("input"));
      }));
    }
    if (tagWrap) {
      tagWrap.innerHTML = allTags().map((t) => `<button type="button" class="org-pick" data-btag="${esc(t)}">#${esc(t)}</button>`).join("");
      tagWrap.querySelectorAll("[data-btag]").forEach((b) => b.addEventListener("click", () => {
        const f = $("#bulkTags"); if (!f) return;
        const t = b.dataset.btag;
        const parts = f.value.split(",").map((x) => x.trim()).filter(Boolean);
        if (!parts.some((p) => p.toLowerCase() === t.toLowerCase())) parts.push(t);
        f.value = parts.join(", ");
        f.dispatchEvent(new Event("input"));
      }));
    }
  }

  function setSelecting(on) {
    state.selecting = on;
    if (!on) state.selected.clear();
    document.body.classList.toggle("selecting", on);
    const sb = $("#selectBtn"); if (sb) { sb.textContent = on ? "Cancel" : "Select"; sb.setAttribute("aria-pressed", String(on)); }
    const bb = $("#bulkBar"); if (bb) bb.hidden = !on;
    render(); updateBulkCount();
  }
  function toggleSel(id) {
    if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    render(); updateBulkCount();
  }
  function updateBulkCount() {
    const el = $("#bulkCount"); if (el) el.textContent = `${state.selected.size} selected`;
    // v41: Organize/★ dim until something is selected — no dead taps,
    // no "Added 0 to favorites".
    const none = state.selected.size === 0;
    const org = $("#bulkOrganizeBtn"); if (org) org.disabled = none;
    const fav = $("#bulkFavBtn"); if (fav) fav.disabled = none;
    // v36: the button says what it will do — take everything shown, or let go.
    const all = $("#bulkSelectAllBtn");
    if (all) {
      const list = filtered();
      const every = list.length > 0 && list.every((i) => state.selected.has(i.id));
      all.disabled = list.length === 0;
      all.textContent = every ? "Clear" : "Select all";
      all.setAttribute("aria-label", every ? "Clear the selection" : `Select all ${list.length} videos`);
    }
  }
  // v36: one tap takes every video that matches the current filter/search.
  function selectAllVisible() {
    const list = filtered();
    const every = list.length > 0 && list.every((i) => state.selected.has(i.id));
    for (const i of list) { if (every) state.selected.delete(i.id); else state.selected.add(i.id); }
    render(); updateBulkCount();
    toast(every ? "Selection cleared" : `Selected ${list.length} video${list.length === 1 ? "" : "s"}`);
  }

  const orgModalHome = $("#orgModal").parentNode;
  function openOrg(ids) {
    const diag = $("#orgDiagnostics"); if (diag) { diag.hidden = true; diag.textContent = ""; }
    if (!ids || !ids.length) return;
    const orgModal = $("#orgModal");
    const playerOpen = !$("#playerModal").hidden;
    if (playerOpen) {
      // Keep this viewing queue stable if editing removes the video from the
      // active collection/tag filter. Keep the player running behind the sheet.
      if (!state.playerQueue) state.playerQueue = currentList().map((item) => item.id);
      cancelCountdown();
      $("#playerShell").appendChild(orgModal); // works in true fullscreen too
    } else if (orgModal.parentNode !== orgModalHome) orgModalHome.appendChild(orgModal);
    state.orgIds = ids;
    const first = state.items.find((i) => i.id === ids[0]);
    // v36: several videos → only what you tap gets changed. One video → the
    // exact same edit as before (its own tags show as chosen).
    state.orgSingle = ids.length === 1;
    state.orgCol = ids.length === 1 ? (first?.collection || "") : "";
    state.orgColTouched = ids.length === 1;
    state.orgTagsClear = false;
    state.orgTags = new Set(ids.length === 1 ? (first?.tags || []) : []);
    const sub = $("#orgSub");
    if (sub) sub.textContent = ids.length === 1 ? displayTitle(first) : `${ids.length} videos selected`;
    renderOrg();
    try { window.getSelection && window.getSelection().removeAllRanges(); } catch {}
    $("#orgModal").hidden = false;
    clearTimeout(fsIdleTimer);
    updateSwipeLayer();
    updateDock(); updateTopbar();
  }
  const COL_COLORS = ["#f5c518","#22c55e","#3b82f6","#ef4444","#a855f7","#f97316","#ec4899","#14b8a6"];
  function colColor(c) { return (prefs.collectionColors || {})[c] || ""; }
  function colStyle(c) { const col = colColor(c); return col ? ` style="background:${col}33;border-color:${col};color:inherit"` : ""; }

  // v90 auto-sorter: fingerprint each collection from its videos.
  function suggestCollection(item) {
    if (!item) return null;
    const STOP = new Set("the and for with your you this that from home routine strength".split(" "));
    const words = (t) => new Set((String(t || "").toLowerCase().match(/[a-z]{3,}/g) || []).filter(w => !STOP.has(w)));
    const mine = words([item.title, item.post_text, (item.tags || []).join(" ")].join(" "));
    const author = String(item.author || item.channel || "").toLowerCase();
    const scores = {}, sizes = {};
    for (const other of state.items) {
      if (!other.collection || other.id === item.id) continue;
      sizes[other.collection] = (sizes[other.collection] || 0) + 1;
      let pts = 0;
      const oa = String(other.author || other.channel || "").toLowerCase();
      if (author && oa && author === oa) pts += 50;
      const ow = words([other.title, (other.tags || []).join(" ")].join(" "));
      for (const w of mine) if (ow.has(w)) pts += 3;
      if (pts) scores[other.collection] = (scores[other.collection] || 0) + pts;
    }
    // v100: folder-name match + size normalisation
    for (const name of Object.keys(sizes)) {
      const nw = words(name);
      for (const w of nw) if (mine.has(w)) scores[name] = (scores[name] || 0) + 60;
      if (scores[name]) scores[name] = scores[name] / Math.sqrt(sizes[name]);
    }
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    if (!ranked.length) return null;
    const total = ranked.reduce((n, [, v]) => n + v, 0);
    return { name: ranked[0][0], pct: Math.round(100 * ranked[0][1] / total),
             second: ranked[1] ? { name: ranked[1][0], pct: Math.round(100 * ranked[1][1] / total) } : null };
  }

  function renderOrg() {
    const active = document.activeElement;
    const focusCol = active && active.hasAttribute("data-col") ? active.dataset.col : null;
    const focusTag = active && active.hasAttribute("data-tag") ? active.dataset.tag : null;
    const sugItem = state.orgSingle ? state.items.find((i) => i.id === state.orgIds[0]) : null;
    const suggestion = sugItem && !sugItem.collection ? suggestCollection(sugItem) : null;
    if (suggestion && suggestion.pct >= 55 && !state.orgCol) { state.orgCol = suggestion.name; state.orgColTouched = true; }
    const colWrap = $("#orgColChips"), tagWrap = $("#orgTagChips");
    if (colWrap) {
      // v27: include the draft collection so a newly created name shows as a selected chip.
      const cols = [...new Set([...allCollections(), ...(state.orgCol ? [state.orgCol] : [])])].sort();
      colWrap.innerHTML = cols.map((c) => `<button class="org-pick ${state.orgCol === c && state.orgColTouched ? "on" : ""}" data-col="${esc(c)}"${colStyle(c)}>${state.orgCol === c && state.orgColTouched ? "✓ " : ""}📁 ${esc(c)}</button>`).join("") +
        `<button class="org-pick ${state.orgCol === "" && state.orgColTouched ? "on" : ""}" data-col="">None</button>`;
      colWrap.querySelectorAll("[data-col]").forEach((b) => b.addEventListener("click", () => { state.orgCol = b.dataset.col; state.orgColTouched = true; renderOrg(); }));
    }
    const colColors = $("#orgColColors");
    if (colColors) {
      colColors.innerHTML = state.orgCol ? `<span class="org-sub">Colour for “${esc(state.orgCol)}”:</span> ` + COL_COLORS.map((col) => `<button type="button" class="col-swatch ${colColor(state.orgCol) === col ? "on" : ""}" data-colcolor="${col}" style="background:${col}" aria-label="Colour ${col}"></button>`).join("") : "";
      colColors.querySelectorAll("[data-colcolor]").forEach((b) => b.addEventListener("click", () => {
        prefs.collectionColors = prefs.collectionColors || {};
        if (prefs.collectionColors[state.orgCol] === b.dataset.colcolor) delete prefs.collectionColors[state.orgCol];
        else prefs.collectionColors[state.orgCol] = b.dataset.colcolor;
        savePrefs(); renderOrg(); render();
      }));
    }
    if (tagWrap) {
      // v27: include draft tags so newly added tags show as selected chips.
      const tags = [...new Set([...allTags(), ...state.orgTags])].sort();
      // v36: a tag every selected video already has is marked, so it is obvious
      // that tapping it will not change anything for those videos.
      const common = new Set(tags.filter((t) => state.orgIds.every((id) => {
        const it = state.items.find((x) => x.id === id);
        return it && (it.tags || []).includes(t);
      })));
      tagWrap.innerHTML = tags.map((t) => {
        const on = state.orgTags.has(t);
        const already = common.has(t) && !on;
        return `<button class="org-pick ${on ? "on" : ""} ${already ? "has" : ""}" data-tag="${esc(t)}">#${esc(t)}${already ? " ✓" : ""}</button>`;
      }).join("");
      tagWrap.querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => {
        const t = b.dataset.tag;
        if (state.orgTags.has(t)) state.orgTags.delete(t); else state.orgTags.add(t);
        renderOrg();
      }));
    }
    // Keep remote focus on the same chip when the choices are redrawn.
    if (colWrap) colWrap.querySelectorAll("[data-col]").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains("on"))));
    if (tagWrap) tagWrap.querySelectorAll("[data-tag]").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains("on"))));
    const restored = focusCol !== null ? [...colWrap.querySelectorAll("[data-col]")].find((b) => b.dataset.col === focusCol)
      : focusTag !== null ? [...tagWrap.querySelectorAll("[data-tag]")].find((b) => b.dataset.tag === focusTag) : null;
    if (restored) restored.focus({ preventScroll: true });
    // v36: say plainly what Save is about to do.
    const what = $("#orgWhat");
    if (what) {
      const n = state.orgIds.length;
      const bits = [];
      if (state.orgSingle) {
        bits.push("Changes this one video");
      } else {
        if (state.orgColTouched) bits.push("collection → “" + (state.orgCol || "None") + "”");
        else bits.push("collections stay as they are");
        if (state.orgTagsClear) bits.push("tags are cleared");
        else if (state.orgTags.size) bits.push("adds " + [...state.orgTags].map((t) => "#" + t).join(" ") + " (keeps the rest)");
        else bits.push("tags stay as they are");
      }
      what.textContent = n + (n === 1 ? " video · " : " videos · ") + bits.join(" · ") + (suggestion ? ` · Suggested: ${suggestion.name} ${suggestion.pct}%` : "");
    }
    const clearBtn = $("#orgClearTagsBtn");
    if (clearBtn) {
      clearBtn.hidden = state.orgSingle;
      clearBtn.textContent = state.orgTagsClear ? "Keep tags instead" : "Clear all tags";
    }
    const sug = $("#orgSuggest");
    if (sug) {
      const first = state.items.find((i) => i.id === state.orgIds[0]);
      const words = String(first?.title || "").toLowerCase().match(/[a-z]{4,}/g) || [];
      const list = [...new Set(words)].filter((w) => !state.orgTags.has(w) && !allTags().includes(w)).slice(0, 4);
      sug.innerHTML = list.length ? "Suggested: " + list.map((w) => `<button class="tag-pill" data-sug="${esc(w)}">#${esc(w)}</button>`).join(" ") : "";
      sug.querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => { state.orgTags.add(b.dataset.sug); renderOrg(); }));
    }
  }
  async function saveOrganizeChange(id, body, original) {
    // First attempt once. If its response is lost, inspect the server before
    // retrying: the write may already have succeeded or changed elsewhere.
    const initialExpected = Object.fromEntries(Object.keys(body).map(key => [key, key === "tags" ? (original?.tags || []) : String(original?.[key] || "")]));
    try { return await api(`/api/items/${id}`, { method: "PATCH", body: { ...body, organize_expected: initialExpected } }); }
    catch (err) {
      const temporary = !err.status || err.status === 408 || err.status === 429 || err.status >= 500;
      if (!temporary) throw err;
      let fresh;
      try {
        await new Promise(resolve => setTimeout(resolve, 500));
        fresh = await api(`/api/items/${id}`);
        if (!fresh || fresh.id !== id) throw new Error("Invalid status check");
      } catch { err.diagRecovery = "Automatic status check failed"; throw err; }
      if (!fresh) { err.diagRecovery = "Item not found during status check"; throw err; }
      const value = (item, key) => key === "tags" ? (Array.isArray(item[key]) ? item[key] : []) : String(item[key] || "");
      const same = (a, b, key) => JSON.stringify(value(a, key)) === JSON.stringify(value(b, key));
      const keys = Object.keys(body);
      if (keys.every(key => same(fresh, body, key))) return fresh;
      if (!keys.every(key => same(fresh, original, key))) {
        const conflict = new Error("Collection or tags changed elsewhere. Review before saving again."); conflict.status = 409; throw conflict;
      }
      // The server checks these fields inside its atomic compare-and-swap.
      const expected = Object.fromEntries(keys.map(key => [key, value(fresh, key)]));
      try { return await api(`/api/items/${id}`, { method: "PATCH", body: { ...body, organize_expected: expected } }); }
      catch (retryErr) {
        // One final read recognises a successful write whose response was lost.
        if (!retryErr.status || retryErr.status === 408 || retryErr.status === 429 || retryErr.status >= 500) {
          try { const latest = await api(`/api/items/${id}`); if (latest?.id === id && keys.every(key => same(latest, body, key))) return latest; } catch {}
        }
        retryErr.diagRecovery = "Automatic retry failed";
        throw retryErr;
      }
    }
  }
  async function saveOrg() {
    const ids = state.orgIds.slice();
    const snapshot = ids.map((id) => { const i = state.items.find((x) => x.id === id); return { id, collection: i?.collection || "", tags: [...(i?.tags || [])] }; });
    const diag = $("#orgDiagnostics"); if (diag) { diag.hidden = true; diag.textContent = ""; }
    const btn = $("#orgSaveBtn"); btn.disabled = true; btn.textContent = "Saving…";
    const saved = [], failed = []; let lastFailure = null;
    for (const id of ids) {
      // v36: work out the new values, but leave anything you did not touch
      // exactly as it was — no more wiping collections and tags by accident.
      const item = state.items.find((x) => x.id === id);
      const body = {};
      if (state.orgSingle) {
        if (item && (item.collection || "") !== state.orgCol) body.collection = state.orgCol;
        const cur = [...(item?.tags || [])].sort().join("|");
        const want = [...state.orgTags].sort().join("|");
        if (cur !== want) body.tags = [...state.orgTags];
      } else {
        if (state.orgColTouched && item && (item.collection || "") !== state.orgCol) body.collection = state.orgCol;
        const own = [...(item?.tags || [])];
        if (state.orgTagsClear) {
          if (own.length) body.tags = [];
        } else if (state.orgTags.size) {
          const merged = [...new Set([...own, ...state.orgTags])];
          if (merged.length !== own.length) body.tags = merged;
        }
      }
      if (!Object.keys(body).length) { saved.push(id); continue; } // nothing to change
      try {
        const updated = await saveOrganizeChange(id, body, item);
        const idx = state.items.findIndex((i) => i.id === id);
        if (idx >= 0) state.items[idx] = updated;
        saved.push(id);
      } catch (e) { lastFailure = e; failed.push(id); }
    }
    btn.disabled = false; btn.textContent = "Save";
    const undoSaved = {
      label: "Undo",
      fn: async () => {
        for (const s of snapshot.filter((x) => saved.includes(x.id))) {
          try {
            const updated = await api(`/api/items/${s.id}`, { method: "PATCH", body: { collection: s.collection, tags: s.tags } });
            const idx = state.items.findIndex((i) => i.id === s.id);
            if (idx >= 0) state.items[idx] = updated;
          } catch {}
        }
        render();
        if (!$("#playerModal").hidden) renderPlayerOrg(currentList()[state.playerIndex]);
        toast("Reverted");
      },
    };
    if (!failed.length) {
      $("#orgModal").hidden = true;
      if (state.selecting) setSelecting(false); else render();
      if (!$("#playerModal").hidden) renderPlayerOrg(currentList()[state.playerIndex]);
      toast(`Saved ${ids.length} video${ids.length === 1 ? "" : "s"}`, ids.length ? undoSaved : undefined);
      return;
    }
    // v32: keep the failed videos selected so they can be retried; report exactly what happened.
    state.orgIds = failed;
    const sub = $("#orgSub"); if (sub) sub.textContent = `${failed.length} video${failed.length === 1 ? "" : "s"} still need${failed.length === 1 ? "s" : ""} saving`;
    renderOrg();
    if (state.selecting) { state.selected = new Set(failed); updateBulkCount(); }
    const why = lastFailure?.status === 401 ? "Please sign in again." : lastFailure?.status === 409 ? "Collection or tags changed elsewhere. Review before saving again." : lastFailure?.status === 429 ? "Too many requests; try again shortly." : !lastFailure?.status ? "Connection problem; check your internet and try again." : lastFailure.status >= 500 ? "The service had a problem; try again shortly." : (lastFailure?.message || "Please try again.");
    if (diag) {
      const status = lastFailure?.status ? `HTTP ${lastFailure.status}` : "NETWORK_ERROR";
      const parts = [`Save failed · ${status}`, `Time: ${new Date().toISOString()}`];
      if (lastFailure?.diagCode) parts.push(`Code: ${lastFailure.diagCode}`);
      if (lastFailure?.diagPlatformCode) parts.push(`Platform: ${lastFailure.diagPlatformCode}`);
      if (lastFailure?.diagRecovery) parts.push(`Recovery: ${lastFailure.diagRecovery}`);
      if (lastFailure?.diagId) parts.push(`Reference: ${lastFailure.diagId}`);
      if (lastFailure?.diagRay) parts.push(`Cloudflare: ${lastFailure.diagRay}`);
      diag.textContent = parts.join("\n") + "\nPlease send a screenshot of these details. Your selection is kept.";
      diag.hidden = false;
    }
    toast(`Saved ${saved.length} of ${ids.length} — ${failed.length} failed. ${why} Your selection is kept.`, saved.length ? undoSaved : undefined);
  }
  async function bulkFav() {
    const ids = [...state.selected];
    if (!ids.length) return;
    const saved = [], failed = [];
    for (const id of ids) {
      try {
        const updated = await api(`/api/items/${id}`, { method: "PATCH", body: { favorite: true } });
        const idx = state.items.findIndex((i) => i.id === id);
        if (idx >= 0) state.items[idx] = updated;
        saved.push(id);
      } catch { failed.push(id); }
    }
    if (!failed.length) {
      toast(`Added ${ids.length} to favorites`);
      setSelecting(false);
    } else {
      state.selected = new Set(failed); updateBulkCount(); render();
      toast(`Favorited ${saved.length} of ${ids.length} — ${failed.length} failed. Failed videos stay selected.`);
    }
  }

  async function refreshMeta() {
    if (!state.editingId) return;
    try {
      const updated = await api(`/api/items/${state.editingId}/refresh`, { method: "POST" });
      const idx = state.items.findIndex((i) => i.id === updated.id);
      if (idx >= 0) state.items[idx] = updated;
      $("#editTitle").value = updated.title || "";
      $("#editAuthor").value = updated.author || "";
      $("#editThumb").value = updated.thumbnail_url || "";
      render();
      toast(updated.metadata_status === "ok" ? "Metadata refreshed" : "Metadata unavailable — you can edit it manually");
    } catch (e) { toast(e.message); }
  }

  // ---------- import/export/demo ----------
  async function clearDemo() {
    if (!confirm("Remove all demo items? Your own links will stay.")) return;
    try {
      const data = await api("/api/demo", { method: "DELETE" });
      state.items = state.items.filter((i) => !i.demo);
      render();
      toast(`Removed ${data.deleted} demo item${data.deleted === 1 ? "" : "s"}`);
    } catch (e) { toast(e.message); }
  }

  async function importFile(file) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const data = await api("/api/import", { method: "POST", body: json });
      let msg = `Imported ${data.added} link${data.added === 1 ? "" : "s"} (${data.duplicates} duplicates skipped)`;
      if (data.warnings && data.warnings.length) msg += " — " + data.warnings.join(" ");
      toast(msg);
      await loadItems();
    } catch (e) { toast("Import failed: " + e.message); }
  }

  // ---------- events ----------
  // ================= v8: prefs, fullscreen, theatre, TV, up-next =================
  const PREFS_KEY = "reelroom.prefs.v1";
  function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } }
  const prefs = Object.assign({ tvMode: null, theatre: false, autoplay: true, advanceSecs: 0, continueClearedAt: null,
    shuffle: false, soundRemember: true, autoResume: true, backGuard: "smart", swipeNav: "edges", reelsMode: false,
    igFullPost: false, compact: false, theme: "mono", showDetails: true, viewMode: "grid", recentSearches: [], igAdjust: { reel: { zoom: 1, dy: 0 }, post: { zoom: 1, dy: 0 } } }, loadPrefs());
  if (!prefs.igAdjust || !prefs.igAdjust.reel) prefs.igAdjust = { reel: { zoom: 1, dy: 0 }, post: { zoom: 1, dy: 0 } };
  // v17: the old v16 default was "ask" for every platform. Move that default to
  // Smart once; explicit user choices made after this migration are preserved.
  if (prefs.backGuard === "ask" && prefs.smartBackMigrated !== 17) {
    prefs.backGuard = "smart"; prefs.smartBackMigrated = 17;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} }

  function looksLikeTV() {
    return /AFT[MTS]?|AmazonWebAppPlatform|Silk\/|SMART-TV|SmartTV|HbbTV|BRAVIA|Roku|GoogleTV|Android TV|AppleTV/i.test(navigator.userAgent || "");
  }
  function tvEnabled() { return prefs.tvMode === null ? looksLikeTV() : !!prefs.tvMode; }
  function applyTvMode() {
    document.body.classList.toggle("tv-mode", tvEnabled());
    const b = $("#tvModeBtn");
    if (b) { b.setAttribute("aria-pressed", String(tvEnabled())); b.title = tvEnabled() ? "TV mode is on" : "TV / remote mode"; }
    if (tvEnabled()) closeSidebar(); // TV mode hides the drawer; do not leave it locked open
    if (!$("#playerModal").hidden) {
      syncFsChrome();
      setTimeout(refitStage, 60);
      if (state.playerView === "big") focusBigDefault();
    }
  }
  function toggleTvMode() {
    prefs.tvMode = !tvEnabled(); savePrefs(); applyTvMode(); render();
    toast(tvEnabled() ? "TV mode on — use the arrow keys" : "TV mode off");
    if (tvEnabled()) setTimeout(() => { const c = $("#grid .card"); if (c) c.focus(); }, 40);
  }

  // ---- fullscreen / theatre ----
  function pseudoFs() { const s = $("#playerShell"); return !!s && s.classList.contains("pseudo-fs"); }
  function trueFullscreen() { return !!document.fullscreenElement; }
  function inFullscreen() { return trueFullscreen() || pseudoFs(); }
  function isVisible(el) {
    return !!el && !el.hidden && el.style.display !== "none" &&
      (el.offsetParent !== null || (el.getClientRects && el.getClientRects().length > 0));
  }
  function focusBigDefault() {
    if ($("#playerModal").hidden || state.playerView !== "big") return;
    const target = [$("#fsNextBtn"), $("#fsMoreBtn")].find(isVisible);
    if (target) target.focus();
  }
  function updateFsBtn() {
    const b = $("#fullscreenBtn");
    if (b) {
      const on = trueFullscreen();
      b.title = on ? "Exit true fullscreen (F)" : "Fullscreen (F)";
      b.setAttribute("aria-label", on ? "Exit true fullscreen" : "Fullscreen");
      b.setAttribute("aria-pressed", String(on));
    }
    const fb = $("#fsShellFullscreenBtn");
    if (fb) {
      const on = document.fullscreenElement === $("#playerShell");
      const text = on ? "Exit ReelRoom fullscreen" : "Enter ReelRoom fullscreen";
      fb.title = text; fb.setAttribute("aria-label", text); fb.setAttribute("aria-pressed", String(on));
    }
    const t = $("#theatreBtn");
    if (t) {
      const details = state.playerView === "details";
      t.setAttribute("aria-pressed", String(details));
      t.title = details ? "Big view (T)" : "Details view (T)";
    }
  }
  function refitStage() {
    const it = currentList()[state.playerIndex];
    if (it && state.fbAutoFit) { lastFitKey = ""; fitFacebook(it); }
    if (state.igActive) { layoutInstagram(); syncIgButtons(); }
  }
  // v13: big view is the default. Details is the old popup, kept on T.
  function enterBigView() {
    const shell = $("#playerShell"); if (!shell) return;
    state.playerView = "big";
    closeFsMore();
    shell.classList.add("pseudo-fs");
    shell.classList.remove("details-view");
    $("#playerModal").classList.remove("theatre");
    updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60);
    focusBigDefault();
  }
  function enterDetailsView() {
    const shell = $("#playerShell"); if (!shell) return;
    state.playerView = "details";
    closeFsMore();
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    shell.classList.remove("pseudo-fs", "more-open", "fs-idle", "fs-manual-hidden");
    state.controlsHiddenByUser = false; syncControlsToggle();
    shell.classList.add("details-view");
    $("#playerModal").classList.toggle("theatre", !!prefs.theatre);
    updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60);
    const c = $("#closePlayerBtn"); if (c) c.focus();
  }
  function toggleDetailsView() {
    if (state.playerView === "details") enterBigView(); else enterDetailsView();
  }
  function showFullscreenStatus(message) {
    const el = $("#fsFullscreenStatus"); if (!el) return;
    clearTimeout(showFullscreenStatus.timer);
    el.textContent = message; el.hidden = false;
    showFullscreenStatus.timer = setTimeout(() => { el.hidden = true; }, 4500);
  }
  async function toggleFullscreen() {
    const shell = $("#playerShell");
    if (!shell) return;
    if (state.playerView === "details") enterBigView();
    if (trueFullscreen()) {
      // Leave true browser fullscreen but stay in the big default view.
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      shell.classList.add("pseudo-fs");
      state.playerView = "big";
      updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60);
      return;
    }
    try {
      if (!shell.requestFullscreen) throw new Error("unsupported");
      await shell.requestFullscreen();
    } catch {
      shell.classList.add("pseudo-fs");
      showFullscreenStatus("Your browser did not allow fullscreen. Big view is still available.");
    }
    state.playerView = "big";
    shell.classList.add("pseudo-fs");
    updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60);
    if (prefs.fsHintVersion !== 13) {
      prefs.fsHintVersion = 13; prefs.fsHintShown = true; savePrefs();
      toast("Tap the video for controls · ✕ top-left to close");
    }
  }
  function exitFullscreen() {
    const shell = $("#playerShell");
    if (shell) shell.classList.remove("pseudo-fs");
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60);
  }

  // ---- remote / keyboard grid navigation ----
  function gridNav(e, container) {
    const cards = Array.from(container.querySelectorAll(".card"));
    if (!cards.length) return;
    const i = cards.indexOf(document.activeElement.closest ? document.activeElement.closest(".card") : null);
    if (i < 0) { if (["ArrowRight", "ArrowDown"].includes(e.key)) { e.preventDefault(); cards[0].focus(); } return; }
    const gap = 14;
    let cols = 0;
    if (container.classList.contains("rail")) cols = cards.length;
    else {
      const tpl = (window.getComputedStyle(container).gridTemplateColumns || "").trim();
      if (tpl && tpl !== "none") cols = tpl.split(/\s+/).filter(Boolean).length;
      if (!cols) {
        const first = cards[0].getBoundingClientRect();
        cols = Math.max(1, Math.round((container.clientWidth + gap) / ((first.width || 240) + gap)));
      }
    }
    cols = Math.max(1, cols);
    let n = null;
    if (e.key === "ArrowRight") n = i + 1;
    if (e.key === "ArrowLeft") n = i - 1;
    if (e.key === "ArrowDown") n = i + cols;
    if (e.key === "ArrowUp") n = i - cols;
    if (n === null) return;
    e.preventDefault();
    if (n >= 0 && n < cards.length) { cards[n].focus(); cards[n].scrollIntoView({ block: "nearest", inline: "nearest" }); }
  }

  // ---- v20: autoplay nudges after swipe/Next/Prev ----
  function clearAutoplayNudges() {
    (state.autoplayNudgeTimers || []).forEach(clearTimeout);
    state.autoplayNudgeTimers = [];
  }
  function scheduleAutoplayNudges(platform) {
    clearAutoplayNudges();
    if (platform !== "youtube" && platform !== "tiktok") return;
    const token = state.navAutoplayAt;
    const attempt = () => {
      if ($("#playerModal").hidden || state.activePlatform !== platform) return;
      if (state.backGuardOpen) return;
      // If it is already playing, or has clearly advanced, stop nudging.
      if (bridge.playerState === 1 || bridge.currentTime > 0.75) { clearAutoplayNudges(); return; }
      if (platform === "youtube") { ytCommand("mute"); ytCommand("playVideo"); }
      else { tiktokCommand("mute"); tiktokCommand("play"); }
    };
    [350, 950, 1800, 3000, 4500].forEach((ms) => {
      const t = setTimeout(() => { if (state.navAutoplayAt === token) attempt(); }, ms);
      state.autoplayNudgeTimers.push(t);
    });
  }

  // Prepare at most one next Facebook video in memory. This never stores a
  // media file on ReelRoom; the browser decides how much to buffer. Avoid
  // speculative traffic when the device reports data-saving or a 2G network.
  let nextFacebookPreparation = null, nextFacebookTimer = null;
  function releasePreparedVideo(entry) {
    if (!entry || !entry.video) return;
    const v = entry.video; entry.video = null;
    try { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); } catch {}
  }
  function clearNextFacebookPreparation() {
    clearTimeout(nextFacebookTimer); nextFacebookTimer = null;
    const old = nextFacebookPreparation; nextFacebookPreparation = null;
    if (old) { clearTimeout(old.expiry); old.controller.abort(); releasePreparedVideo(old); }
  }
  function scheduleNextFacebookPreparation() {
    clearNextFacebookPreparation();
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ""))) return;
    const list = currentList(); let i = state.playerIndex + 1;
    while (i < list.length && (isLinkItem(list[i]) || (prefs.reelsMode && !isVerticalItem(list[i])))) i++;
    const item = list[i];
    if (!item || item.platform !== "facebook" || !["video", "reel"].includes(item.media_type) ||
        item.backup_embed_url || state.fbStreamFailed.has(item.id)) return;
    const entry = { id: item.id, created: Date.now(), controller: new AbortController(), data: null, video: null, claimed: false, promise: null, expiry: null };
    nextFacebookPreparation = entry;
    entry.expiry = setTimeout(() => { if (nextFacebookPreparation === entry) clearNextFacebookPreparation(); }, 60000);
    nextFacebookTimer = setTimeout(() => {
      nextFacebookTimer = null;
      if (nextFacebookPreparation !== entry || $("#playerModal").hidden) return;
      entry.promise = api(`/api/items/${item.id}/stream`, { signal: entry.controller.signal }).then((data) => {
        if ((!entry.claimed && nextFacebookPreparation !== entry) || $("#playerModal").hidden) return null;
        const url = data && data.ok ? safeUrl(data.stream_url) : "";
        if (!url) return null;
        entry.data = data;
        if (!entry.claimed) {
          const video = document.createElement("video");
          video.muted = true; video.defaultMuted = true; video.playsInline = true;
          video.preload = "metadata"; video.src = url;
          video.style.cssText = "position:fixed;width:1px;height:1px;left:-9999px;top:0;pointer-events:none;";
          video.addEventListener("error", () => { if (entry.video === video) releasePreparedVideo(entry); }, { once: true });
          entry.video = video; $("#playerShell").appendChild(video);
          try { video.load(); } catch {}
        }
        return data;
      }).catch(() => null);
    }, 1500);
  }
  function takePreparedFacebook(item) {
    const entry = nextFacebookPreparation;
    if (!entry || entry.id !== item.id || Date.now() - entry.created > 60000 || !entry.promise) return null;
    clearTimeout(nextFacebookTimer); nextFacebookTimer = null; clearTimeout(entry.expiry);
    nextFacebookPreparation = null; entry.claimed = true;
    return entry;
  }

  // ---- Facebook-hosted stream with iframe fallback ----
  function tryFacebookStreamUpgrade(item, seq, prepared = null) {
    const request = prepared ? prepared.promise : api(`/api/items/${item.id}/stream`);
    request.then((data) => {
      if (seq !== state.fbStreamSeq || $("#playerModal").hidden) { releasePreparedVideo(prepared); return; }
      const cur = currentList()[state.playerIndex];
      if (!cur || cur.id !== item.id || state.activePlatform !== "facebook") { releasePreparedVideo(prepared); return; }
      const url = data && data.ok ? safeUrl(data.stream_url) : "";
      if (!url) { releasePreparedVideo(prepared); return; }
      state.fbSmallUrl = data && data.fallback_url ? safeUrl(data.fallback_url) : "";
      state.fbResolution = data && data.resolution ? Number(data.resolution) : 0;
      const video = prepared && prepared.video; if (prepared) prepared.video = null;
      mountFacebookNativeVideo(item, url, seq, video);
    }).catch(() => { releasePreparedVideo(prepared); /* regular Facebook iframe remains as fallback */ });
  }

  function tryInstagramStreamUpgrade(item, seq) {
    api(`/api/items/${item.id}/stream`).then((data) => {
      if (seq !== state.fbStreamSeq || $("#playerModal").hidden) return;
      const cur = currentList()[state.playerIndex];
      if (!cur || cur.id !== item.id || state.activePlatform !== "instagram") return;
      const url = data && data.ok ? safeUrl(data.stream_url) : "";
      if (url) { mountFacebookNativeVideo(item, url, seq); return; }
      showInstagramOpenButton(item);
    }).catch(() => showInstagramOpenButton(item));
  }
  function showInstagramOpenButton(item) {
    const box = document.getElementById("stageBox") || document.getElementById("igWindow");
    if (!box || box.querySelector(".ig-open-btn")) return;
    const a = document.createElement("a");
    a.className = "ig-open-btn";
    a.href = item.canonical_url || item.url || "#";
    a.target = "_blank"; a.rel = "noopener";
    a.textContent = "▶ Open in Instagram";
    box.appendChild(a);
  }

  function mountFacebookNativeVideo(item, url, seq, preparedVideo = null) {
    const box = document.getElementById("stageBox") || document.getElementById("igWindow");
    if (!box || seq !== state.fbStreamSeq) return;
    const fallbackUrl = state.fbSmallUrl || "";
    const resolution = state.fbResolution || 0;
    const video = preparedVideo || document.createElement("video");
    video.className = "fb-native-video";
    if (!preparedVideo) video.src = url;
    video.muted = true;
    video.defaultMuted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.controls = true;
    video.preload = "metadata";
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.style.cssText = "width:100%;height:100%;object-fit:contain;background:#000;display:block;";
    box.innerHTML = "";
    box.appendChild(video);
    state.fbNativeVideo = video;
    state.fbAutoFit = true;
    lastFitKey = "";
    resetBridge("facebook");
    const sync = () => {
      if (state.fbNativeVideo !== video) return;
      bridge.currentTime = video.currentTime || 0;
      if (video.duration > 0) bridge.duration = video.duration;
    };
    // v33: if the sharp file has not started playing after 12 seconds, use the
    // small file instead of leaving the viewer staring at a black screen.
    let started = false;
    const startWatch = setTimeout(() => {
      if (started || state.fbNativeVideo !== video) return;
      if (video.readyState >= 3) return;
      if (!fallbackUrl || video.dataset.fbSmallTried) return;
      video.dataset.fbSmallTried = "1";
      video.src = fallbackUrl;
      video.load();
      scheduleFacebookNativePlay(video);
    }, 12000);
    video.addEventListener("loadedmetadata", () => {
      sync();
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        aspectCache.set(item.id, video.videoWidth / video.videoHeight);
        lastFitKey = "";
        fitFacebook(item);
        layoutSwipeZones();
      }
    });
    // Metadata may already have arrived before this prepared element was mounted.
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      aspectCache.set(item.id, video.videoWidth / video.videoHeight);
      lastFitKey = ""; fitFacebook(item); layoutSwipeZones(); sync();
    }
    video.addEventListener("timeupdate", sync);
    video.addEventListener("durationchange", sync);
    video.addEventListener("play", () => { bridge.playerState = 1; clearAutoplayNudges(); });
    video.addEventListener("playing", () => { bridge.playerState = 1; clearAutoplayNudges(); started = true; clearTimeout(startWatch); restoreSoundAfterPlayback("facebook"); });
    video.addEventListener("pause", () => { bridge.playerState = 2; });
    video.addEventListener("ended", () => { bridge.playerState = 0; sync(); handleEnded(); });
    video.addEventListener("volumechange", () => {
      if (state.fbNativeVideo === video) setSoundConfirmed(!video.muted && video.volume > 0);
    });
    video.addEventListener("error", () => {
      // v33: try the small file before giving up on the native player.
      if (fallbackUrl && !video.dataset.fbSmallTried) {
        video.dataset.fbSmallTried = "1";
        clearTimeout(startWatch);
        video.src = fallbackUrl;
        video.load();
        scheduleFacebookNativePlay(video);
        return;
      }
      fallbackFacebookIframe(item, seq);
    });
    initSoundFor("facebook", { mutedStart: true });
    cancelCountdown();
    renderUpNext({ ...item, platform: "facebook" });
    const note = document.querySelector(".embed-note");
    if (note) {
      const q = resolution >= 480 ? resolution + "p" : "";
      note.textContent = "Playing Facebook's own video file" + (q ? " (" + q + ")" : "") +
        ". If it stops working, ReelRoom will switch back to the regular Facebook player.";
    }
    scheduleFacebookNativePlay(video);
    updateSoundUI();
  }

  function fallbackFacebookIframe(item, seq) {
    if (seq !== state.fbStreamSeq) return;
    state.fbStreamFailed.add(item.id);
    state.fbNativeVideo = null;
    clearAutoplayNudges();
    renderPlayer(item);
    toast("Facebook stream unavailable — using the regular Facebook player.");
  }

  function scheduleFacebookNativePlay(video) {
    clearAutoplayNudges();
    const token = state.navAutoplayAt;
    const attempt = () => {
      if (state.fbNativeVideo !== video || $("#playerModal").hidden || state.backGuardOpen) return;
      if (!video.paused && video.currentTime > 0.75) { clearAutoplayNudges(); return; }
      video.muted = true;
      const p = video.play(); if (p && p.catch) p.catch(() => {});
    };
    attempt();
    [350, 950, 1800, 3000, 4500].forEach((ms) => {
      const t = setTimeout(() => { if (state.navAutoplayAt === token || token === 0) attempt(); }, ms);
      state.autoplayNudgeTimers.push(t);
    });
  }

  // ---- playback bridge: YouTube + TikTok report position and ending ----
  const bridge = { win: null, platform: "", currentTime: 0, duration: 0, ended: false, openSeconds: 0, playerState: -1 };
  function resetBridge(platform) {
    bridge.win = null; bridge.platform = platform || "";
    bridge.currentTime = 0; bridge.duration = 0; bridge.ended = false; bridge.openSeconds = 0; bridge.playerState = -1;
  }
  function ytHandshake(iframe) {
    if (!iframe || !iframe.contentWindow) return;
    const msg = JSON.stringify({ event: "listening", id: "reelroom", channel: "widget" });
    for (const origin of ["https://www.youtube-nocookie.com", "https://www.youtube.com"]) {
      try { iframe.contentWindow.postMessage(msg, origin); } catch {}
    }
  }
  function onPlayerMessage(ev) {
    const iframe = $("#playerStage iframe");
    if (!iframe || ev.source !== iframe.contentWindow) return;
    const origin = String(ev.origin || "");
    if (bridge.platform === "youtube" && /youtube(-nocookie)?\.com$/.test(origin.replace(/^https?:\/\//, ""))) {
      let data = ev.data;
      if (typeof data === "string") { try { data = JSON.parse(data); } catch { return; } }
      if (!data || typeof data !== "object") return;
      if (data.event === "onReady") {
        ytHandshake(iframe);
        if (Date.now() - (state.navAutoplayAt || 0) < 4000) setTimeout(() => ytCommand("playVideo"), 250);
      }
      const info = data.info || {};
      if (typeof info.currentTime === "number") bridge.currentTime = info.currentTime;
      if (typeof info.duration === "number" && info.duration > 0) bridge.duration = info.duration;
      // A positive volume does not imply the player is unmuted.
      if (typeof info.muted === "boolean") setSoundConfirmed(!info.muted);
      const st = data.event === "onStateChange" ? data.info : info.playerState;
      if (typeof st === "number") {
        bridge.playerState = st;
        if (st === 1) { clearAutoplayNudges(); restoreSoundAfterPlayback(bridge.platform); }
        if (st === 0) handleEnded();
      }
      return;
    }
    if (bridge.platform === "tiktok" && /tiktok\.com$/.test(origin.replace(/^https?:\/\//, ""))) {
      const d = ev.data;
      if (!d || d["x-tiktok-player"] !== true) return;
      if (d.type === "onCurrentTime" && d.value) {
        if (typeof d.value.currentTime === "number") bridge.currentTime = d.value.currentTime;
        if (typeof d.value.duration === "number" && d.value.duration > 0) bridge.duration = d.value.duration;
      }
      if (d.type === "onMute") setSoundConfirmed(d.value === false);
      if (d.type === "onPlayerReady") {
        if (state.pendingTikTokSeek > 0) {
          const s = state.pendingTikTokSeek; state.pendingTikTokSeek = 0;
          // TikTok builds its player lazily; retry once shortly after ready.
          setTimeout(() => tiktokCommand("seekTo", s), 300);
          setTimeout(() => tiktokCommand("seekTo", s), 1500);
        }
        if (Date.now() - (state.navAutoplayAt || 0) < 4000) {
          setTimeout(() => { if (state.activePlatform === "tiktok") tiktokCommand("play"); }, 250);
          setTimeout(() => { if (state.activePlatform === "tiktok") tiktokCommand("play"); }, 1200);
        }
      }
      if (d.type === "onStateChange") {
        const st = Number(d.value);
        bridge.playerState = st;
        if (st === 1) { clearAutoplayNudges(); restoreSoundAfterPlayback(bridge.platform); }
        if (st === 0) handleEnded();
      }
    }
  }
  function reportsProgress(platform) { return platform === "youtube" || platform === "tiktok" || (platform === "facebook" && !!state.fbNativeVideo); }
  function liveProgress() {
    if (bridge.duration > 0) return Math.min(1, Math.max(0, bridge.currentTime / bridge.duration));
    return 0;
  }

  // ---- progress persistence ----
  let saveTimer = null, tickTimer = null;
  function startTracking(item) {
    stopTracking();
    tickTimer = setInterval(() => { bridge.openSeconds += 5; }, 5000);
    // v16: save often enough that an accidental phone Back loses very little.
    saveTimer = setInterval(() => saveProgress(item, false), 5000);
  }
  function stopTracking() { clearInterval(tickTimer); clearInterval(saveTimer); tickTimer = saveTimer = null; }
  async function saveProgress(item, final, opts = {}) {
    if (!item) return;
    const p = liveProgress();
    let pos = bridge.duration > 0 ? Math.round(bridge.currentTime) : Math.round(bridge.openSeconds);
    // Without real player timing (duration 0), never downgrade a known saved place
    // just because the embed was opened/closed quickly or Back was pressed early.
    const known = Number(item.watch_seconds) || 0;
    if (bridge.duration <= 0 && pos < known) pos = known;
    const payload = { last_opened_at: new Date().toISOString(), watch_seconds: pos };
    if (p > 0) payload.progress = p;
    if (p >= 0.92 && !item.watched) payload.watched = true;
    // don't overwrite a known position with a blank one
    if (!p && !pos && !final) return;
    try {
      const updated = await api(`/api/items/${item.id}`, { method: "PATCH", body: payload, keepalive: !!opts.keepalive });
      const idx = state.items.findIndex((i) => i.id === updated.id);
      if (idx >= 0) state.items[idx] = updated;
      if (payload.watched) render();
    } catch {}
  }

  // ---- up next + autoplay ----
  let countdownTimer = null;
  function cancelCountdown() {
    clearInterval(countdownTimer); countdownTimer = null;
    const c = $("#autoplayCountdown"); if (c) c.hidden = true;
    const fb2 = $("#fsCountdown"); if (fb2) fb2.hidden = true;
    const shell = $("#playerShell"); if (shell) shell.classList.remove("counting");
  }
  function startCountdown(seconds) {
    cancelCountdown();
    if (!$("#orgModal").hidden) return; // never move away while organizing
    const list = currentList();
    if (state.playerIndex >= list.length - 1) { setUpnextStatus("End of this list."); return; }
    let n = seconds;
    const box = $("#autoplayCountdown"), num = $("#countdownNum");
    box.hidden = false; num.textContent = n;
    const fb = $("#fsCountdown"), fn = $("#fsCountNum");
    if (fb) fb.hidden = false; if (fn) fn.textContent = n;
    const shell = $("#playerShell"); if (shell) shell.classList.add("counting");
    countdownTimer = setInterval(() => {
      n--; num.textContent = n;
      const fn2 = $("#fsCountNum"); if (fn2) fn2.textContent = n;
      if (n <= 0) { cancelCountdown(); stepPlayer(1); }
    }, 1000);
  }
  function handleEnded() {
    if (bridge.ended) return;
    bridge.ended = true;
    const item = currentList()[state.playerIndex];
    if (item) saveProgress(item, true);
    if (prefs.autoplay) startCountdown(5);
  }
  function setUpnextStatus(text) { const el = $("#upnextStatus"); if (el) el.textContent = text; }
  function renderUpNext(item) {
    const bar = $("#upnextBar"), listBox = $("#upnextList");
    if (!bar || !listBox) return;
    const list = currentList();
    const upcoming = list.slice(state.playerIndex + 1, state.playerIndex + 8).filter((i) => !isLinkItem(i)).slice(0, 4);
    listBox.innerHTML = upcoming.length
      ? upcoming.map((u, k) => {
          const th = thumbnailFor(u);
          return `<button class="upnext-item" data-jump="${state.playerIndex + 1 + k}">
            ${th ? `<img src="${esc(th)}" alt="" loading="lazy" onerror="this.remove()">` : `<img alt="">`}
            <span><span class="un-t">${esc(displayTitle(u))}</span><span class="un-m">${esc(PLATFORM_LABEL[u.platform] || u.platform)}</span></span>
          </button>`;
        }).join("")
      : `<span class="upnext-empty">Nothing after this in the current list.</span>`;
    listBox.querySelectorAll("[data-jump]").forEach((b) => b.addEventListener("click", () => {
      cancelCountdown();
      const target = Number(b.dataset.jump);
      stepPlayer(target - state.playerIndex);
    }));

    const ab = $("#autoplayBtn");
    if (ab) { ab.textContent = "Autoplay: " + (prefs.autoplay ? "on" : "off"); ab.setAttribute("aria-pressed", String(prefs.autoplay)); ab.classList.toggle("btn-primary", prefs.autoplay); }
    const sel = $("#advanceSelect"); if (sel) sel.value = String(prefs.advanceSecs);
    const fab = $("#fsAutoplayBtn");
    if (fab) { fab.textContent = prefs.autoplay ? "On" : "Off"; fab.setAttribute("aria-pressed", String(!!prefs.autoplay)); }
    const fsel = $("#fsAdvanceSelect"); if (fsel) fsel.value = String(prefs.advanceSecs);

    if (!prefs.autoplay) setUpnextStatus("Autoplay is off — press › for the next one.");
    else if (reportsProgress(item.platform)) setUpnextStatus("Advances when the video actually ends.");
    else if (prefs.advanceSecs > 0) setUpnextStatus(`${PLATFORM_LABEL[item.platform]} doesn't report endings — using the ${prefs.advanceSecs}s timer.`);
    else setUpnextStatus(`${PLATFORM_LABEL[item.platform]} doesn't report endings — set a timer above, or press ›.`);
  }

  // ---- v45 Cinematic Phase 1: Home shelves, card sheet, labelled nav ----
  function homeVisible(signedOut) {
    return !signedOut && !state.loading && !state.loadError && state.items.length > 0 &&
      state.view === "all" && !state.platform && !state.collection && !state.tag && !state.search &&
      !state.mediaFilter && !state.monthFilter &&
      !state.forYouOpen && !state.selecting && !state.healthOpen;
  }
  function shelfCard(item) {
    return `<article class="card shelf-card" data-id="${item.id}" tabindex="0" role="button" aria-label="Play ${esc(displayTitle(item))}">
      ${thumbHtml(item)}
      <div class="card-body"><h3 class="card-title">${esc(displayTitle(item))}</h3>
      <div class="card-author">${esc(PLATFORM_LABEL[item.platform] || item.platform)}${item.collection ? " · 📁 " + esc(item.collection) : ""}</div></div>
    </article>`;
  }
  function renderHome(signedOut) {
    const sec = $("#homeShelves"); if (!sec) return;
    const show = homeVisible(signedOut);
    sec.hidden = !show;
    const invite = $("#fyInvite"); if (invite) invite.hidden = show || signedOut || state.forYouOpen || !state.items.length;
    if (!show) return;
    const heroItem = continueItems()[0] || state.items.find((i) => neverOpened(i) && !isLinkItem(i)) || state.items[0];
    const hero = $("#homeHero");
    if (hero && heroItem) {
      const thumb = thumbnailFor(heroItem);
      const pct = Math.round(Math.min(1, Number(heroItem.progress) || 0) * 100);
      hero.style.backgroundImage = thumb ? `linear-gradient(180deg, rgba(0,0,0,.08), rgba(0,0,0,.78)), url("${thumb.replace(/"/g, "%22")}")` : "";
      hero.innerHTML = `<span class="hero-k">${continueItems().length ? "Continue watching" : "Start watching"}</span>
        <h2>${esc(displayTitle(heroItem))}</h2>
        <p>${esc(PLATFORM_LABEL[heroItem.platform] || heroItem.platform)}${pct > 2 && !heroItem.watched ? " · " + pct + "% watched" : ""}${heroItem.collection ? " · 📁 " + esc(heroItem.collection) : ""}</p>
        <div class="hero-actions"><button type="button" class="hero-play" data-hero="play">▶ ${pct > 2 && !heroItem.watched ? "Resume" : "Play"}</button>
        <button type="button" class="hero-ghost" data-hero="details">Details</button></div>`;
      hero.querySelectorAll("[data-hero]").forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.hero === "play") { if (isLinkItem(heroItem)) openLink(heroItem.id); else openPlayer(heroItem.id, true); }
        else openCardSheet(heroItem);
      }));
    }
    const byId = new Map(state.items.map((i) => [i.id, i]));
    // v93: pick the For You shelf once per session. Rebuilding it on every
    // render meant background metadata refreshes reshuffled the cards under
    // John's finger. Keep surviving picks in place, top up to 10 only when
    // some have gone (deleted/hidden); a fresh mix comes with a fresh open.
    let shelfIds = (state.homeForYouIds || []).filter((id) => { const it = byId.get(id); return it && !collectionIsHidden(it) && !isLinkItem(it) && !isPostItem(it); });
    if (shelfIds.length < 10) {
      for (const e of buildForYou("mix")) {
        if (shelfIds.length >= 10) break;
        if (!shelfIds.includes(e.id)) shelfIds.push(e.id);
      }
    }
    state.homeForYouIds = shelfIds;
    const forYou = shelfIds.map((id) => byId.get(id)).filter(Boolean);
    const unwatched = state.items.filter((i) => neverOpened(i) && !collectionIsHidden(i)).slice(0, 10);
    const fill = (sel, items) => {
      const rail = $(sel); if (!rail) return;
      rail.innerHTML = items.map(shelfCard).join("");
      rail.querySelectorAll(".card").forEach((card) => {
        const open = () => { const it = byId.get(card.dataset.id); if (it && isLinkItem(it)) openLink(it.id); else openPlayer(card.dataset.id, true); };
        card.addEventListener("click", open);
        card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
      });
      const shelf = rail.closest(".shelf"); if (shelf) shelf.hidden = items.length === 0;
    };
    fill("#homeForYouRail", forYou);
    fill("#homeUnwatchedRail", unwatched);
  }
  let sheetItemId = null;
  function openCardSheet(item) {
    if (!item) return;
    sheetItemId = item.id;
    $("#cardSheetTitle").textContent = displayTitle(item);
    const bits = [PLATFORM_LABEL[item.platform] || item.platform, TYPE_LABEL[item.media_type] || item.media_type];
    if (item.collection) bits.push("📁 " + item.collection);
    (item.tags || []).slice(0, 4).forEach((t) => bits.push("#" + t));
    $("#cardSheetMeta").textContent = bits.join(" · ");
    $("#cardSheetActions").innerHTML = `
      <button type="button" data-sheet="play">▶ ${isLinkItem(item) ? "Open" : "Play"}</button>
      <button type="button" data-sheet="fav">${item.favorite ? "★ Favorited" : "☆ Favorite"}</button>
      <button type="button" data-sheet="org">🏷 Organize</button>
      <button type="button" data-sheet="edit">✎ Edit</button>
      <button type="button" data-sheet="original">↗ Original</button>
      <button type="button" data-sheet="delete" class="sheet-danger">🗑 Delete</button>`;
    $("#cardSheetBackdrop").hidden = false;
    $("#cardSheet").hidden = false;
    $("#cardSheetClose").focus({ preventScroll: true });
  }
  function closeCardSheet() {
    sheetItemId = null;
    const s = $("#cardSheet"), b = $("#cardSheetBackdrop");
    if (s) s.hidden = true; if (b) b.hidden = true;
  }
  // ---- v46 Cinematic Phase 2: search hub + grid/list ----
  function applyViewMode() {
    const list = prefs.viewMode === "list";
    document.body.classList.toggle("list-view", list);
    const b = $("#viewModeBtn");
    if (b) { b.textContent = list ? "▦ Grid" : "☰ List"; b.setAttribute("aria-pressed", String(list)); }
  }
  function rememberSearch(q) {
    q = String(q || "").trim(); if (q.length < 2) return;
    const recent = (Array.isArray(prefs.recentSearches) ? prefs.recentSearches : []).filter((r) => r.toLowerCase() !== q.toLowerCase());
    recent.unshift(q);
    prefs.recentSearches = recent.slice(0, 8);
    savePrefs();
  }
  function renderSearchHub(signedOut) {
    const hub = $("#searchHub"); if (!hub) return;
    const show = !signedOut && state.searchOpen && !state.search && state.items.length > 0;
    hub.hidden = !show;
    if (!show) return;
    const recent = Array.isArray(prefs.recentSearches) ? prefs.recentSearches : [];
    $("#hubRecentBlock").hidden = recent.length === 0;
    $("#hubRecent").innerHTML = recent.map((r) => `<button type="button" class="chip" data-recent="${esc(r)}">⌕ ${esc(r)}</button>`).join("");
    const counts = {};
    state.items.forEach((i) => { if (i.collection) counts[i.collection] = (counts[i.collection] || 0) + 1; });
    $("#hubCollections").innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([c, n]) => `<button type="button" class="chip" data-hub-col="${esc(c)}">📁 ${esc(c)} <span class="n">${n}</span></button>`).join("") ||
      `<span class="hub-empty">No collections yet</span>`;
  }
  // ---- v47 Cinematic Phase 3: library health + shuffle ----
  function libraryStats() {
    const items = state.items;
    const monthKey = (() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); })();
    const collections = new Set(items.map((i) => i.collection).filter(Boolean));
    return {
      total: items.length,
      facebook: items.filter((i) => i.platform === "facebook").length,
      watchedPct: items.length ? Math.round(100 * items.filter((i) => i.watched || i.last_opened_at).length / items.length) : 0,
      thisMonth: items.filter((i) => String(i.created_at || "").startsWith(monthKey)).length,
      collections: collections.size,
      missingThumbs: items.filter((i) => !i.thumbnail_custom && !isLinkItem(i) && (!i.thumbnail_url || (() => { const due = thumbnailDueAt(i); return due !== null && due <= Date.now(); })())).length,
      duplicates: duplicateGroups(items).reduce((n, g) => n + g.length, 0),
    };
  }
  function renderHealth(signedOut) {
    const panel = $("#healthPanel"); if (!panel) return;
    const show = !signedOut && state.healthOpen && state.items.length > 0;
    panel.hidden = !show;
    if (show) { const g = $("#grid"); if (g) g.hidden = true; const c = $("#continueSection"); if (c) c.hidden = true; }
    const healthBtn = $("#dockHealth");
    if (healthBtn) { healthBtn.classList.toggle("dk-on", show); healthBtn.setAttribute("aria-current", show ? "page" : "false"); }
    if (!show) return;
    const s = libraryStats();
    const stat = (value, label, pct) => `<div class="health-stat"><b>${value}</b><span>${label}</span>${pct !== undefined ? `<div class="health-bar"><i style="width:${pct}%"></i></div>` : ""}</div>`;
    $("#healthStats").innerHTML =
      stat(s.total, "saved links") +
      stat(s.watchedPct + "%", "opened or watched", s.watchedPct) +
      stat(s.thisMonth, "added this month") +
      stat(s.collections, "collections") +
      stat(s.missingThumbs, "missing thumbnails") +
      stat(s.duplicates, "possible duplicates");
    const fix = $("#healthFixThumbsBtn");
    if (fix) { fix.disabled = s.missingThumbs === 0; fix.textContent = s.missingThumbs ? `Fix ${s.missingThumbs} missing thumbnail${s.missingThumbs === 1 ? "" : "s"}` : "All thumbnails present ✓"; }
    // v91: mirror the thumbnail button — at 0 duplicates the review
    // button must not invite a tap into an empty list.
    const dup = $("#healthDuplicatesBtn");
    if (dup) { dup.disabled = s.duplicates === 0; dup.textContent = s.duplicates ? `Review possible duplicates (${s.duplicates})` : "No possible duplicates ✓"; }
  }
  function openHealth() { state.healthOpen = true; if (state.forYouOpen) closeForYou(); render(); scrollToTop(); }
  function closeHealth() { state.healthOpen = false; render(); }
  function shufflePlay() {
    const pool = state.items.filter((i) => !isLinkItem(i) && !collectionIsHidden(i));
    if (!pool.length) { toast("Nothing to shuffle yet"); return; }
    const fresh = pool.filter((i) => neverOpened(i));
    const pickFrom = fresh.length ? fresh : pool;
    const pick = pickFrom[Math.floor(Math.random() * pickFrom.length)];
    toast("⇄ Shuffle: " + displayTitle(pick).slice(0, 60));
    openPlayer(pick.id, true);
  }
  function syncDockNav(signedOut) {
    const home = $("#dockHome"), lib = $("#dockLibrary");
    if (!home || !lib) return;
    const onHome = homeVisible(signedOut);
    home.classList.toggle("dk-on", onHome);
    lib.classList.toggle("dk-on", !onHome && !signedOut);
    home.setAttribute("aria-current", onHome ? "page" : "false");
    lib.setAttribute("aria-current", !onHome && !signedOut ? "page" : "false");
  }

  // ---- continue watching ----
  function continueItems() {
    const cut = prefs.continueClearedAt ? Date.parse(prefs.continueClearedAt) : 0;
    return state.items
      .filter((i) => !collectionIsHidden(i) && i.last_opened_at && !i.watched && Date.parse(i.last_opened_at) > cut)
      .sort((a, b) => String(b.last_opened_at).localeCompare(String(a.last_opened_at)))
      .slice(0, 12);
  }
  function renderContinue() {
    const sec = $("#continueSection"), rail = $("#continueRail");
    if (!sec || !rail) return;
    const items = continueItems();
    // v73: shelves respect filters/search (home shelves already did;
    // Continue Watching did not, contradicting "No matches").
    const filtering = state.view !== "all" || state.platform || state.collection ||
      state.tag || state.search || state.mediaFilter || state.monthFilter ||
      state.forYouOpen || state.selecting || state.healthOpen;
    sec.hidden = items.length === 0 || !!filtering;
    if (!items.length) { rail.innerHTML = ""; return; }
    rail.innerHTML = items.map((item) => {
      const canResume = canResumePlatform(item.platform) && Number(item.watch_seconds) > 5;
      const label = canResume ? "Resume" : "Reopen";
      const detail = canResume
        ? "Resume from " + fmtClock(item.watch_seconds)
        : "Last watched · exact resume not supported";
      return `
      <article class="card" data-id="${item.id}" tabindex="0" role="button" aria-label="${label} ${esc(displayTitle(item))}">
        ${thumbHtml(item)}
        <div class="card-body"><h3 class="card-title">${esc(displayTitle(item))}</h3>
        <div class="card-author">${esc(item.author || PLATFORM_LABEL[item.platform] || "")}</div>
        <div class="continue-label ${canResume ? "resume" : "reopen"}">${esc(detail)}</div></div>
      </article>`;
    }).join("");
    rail.querySelectorAll(".card").forEach((card) => {
      card.addEventListener("click", () => openPlayer(card.dataset.id, true));
      card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPlayer(card.dataset.id, true); } });
    });
  }

  // ---------- v12: installable app ----------
  // Deliberately NO service worker in this version: caching the app shell would
  // risk serving stale builds, and updates ship often. Modern Chrome installs
  // from the manifest alone. Offline support can be added later if wanted.
  let installPrompt = null;

  function isStandalone() {
    try {
      return window.matchMedia("(display-mode: standalone)").matches ||
             window.matchMedia("(display-mode: fullscreen)").matches ||
             window.matchMedia("(display-mode: minimal-ui)").matches ||
             window.navigator.standalone === true;
    } catch { return false; }
  }

  function isIos() {
    const ua = navigator.userAgent || "";
    // iPadOS 13+ reports as Macintosh, so check touch points too.
    return /iPad|iPhone|iPod/.test(ua) ||
           (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  }

  function setupInstall() {
    const standalone = isStandalone();
    document.body.classList.toggle("standalone", standalone);
    const btn = $("#installAppBtn");
    if (!btn) return;
    if (standalone) { btn.hidden = true; return; }

    // Chromium tells us when a real install is available.
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      installPrompt = e;
      btn.textContent = "Install ReelRoom";
      btn.hidden = false;
    });
    window.addEventListener("appinstalled", () => {
      installPrompt = null;
      btn.hidden = true;
      document.body.classList.add("standalone");
      toast("ReelRoom installed \u2014 find it on your home screen");
    });

    // iOS has no install event; offer the manual steps instead.
    if (isIos()) {
      btn.textContent = "Add to Home Screen";
      btn.hidden = false;
    }
    // Other browsers: stay hidden rather than offer a button that cannot work.
  }

  function openInstallHelp() {
    const ios = isIos();
    // Fire TV / Silk identifies as Android but cannot install web apps, so it
    // must not be shown the Android steps. Route TVs to the generic panel.
    let tv = false;
    try { tv = looksLikeTV(); } catch {}
    const android = /Android/i.test(navigator.userAgent || "") && !tv;
    $("#installIos").hidden = !ios;
    $("#installAndroid").hidden = ios || !android;
    $("#installOther").hidden = ios || android;
    $("#installModal").hidden = false;
  }

  async function doInstall() {
    if (installPrompt) {
      const evt = installPrompt;
      installPrompt = null;
      try {
        evt.prompt();
        const choice = await evt.userChoice;
        if (choice && choice.outcome === "accepted") {
          $("#installAppBtn").hidden = true;
        } else {
          // Dismissed: keep the menu entry so it can be retried from the menu.
          openInstallHelp();
        }
      } catch { openInstallHelp(); }
      return;
    }
    openInstallHelp();
  }

  // Home-screen long-press shortcuts (manifest "shortcuts").
  function applyLaunchShortcut() {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const add = params.get("add");
    const view = params.get("view");
    const sharedUrl = extractUrl(params.get("url") || params.get("text") || params.get("title") || "");
    if (!add && !view && !sharedUrl) return;
    if (view === "favorites" || view === "unwatched" || view === "all") {
      state.view = view;
      $$(".side-link[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
      render();
    }
    if (add === "1") { $("#addModal").hidden = false; }
    // v35: a shared video link is saved straight away (Undo if it was wrong).
    if (sharedUrl) handleSharedUrl(sharedUrl, params.get("text") || params.get("title") || "");
    // Clean the URL so a refresh does not re-trigger the shortcut.
    try { window.history.replaceState({}, "", window.location.pathname); } catch {}
  }

  // ---- v14 mobile sidebar drawer ----
  function sidebarOpen() { const s = $("#sidebar"); return !!s && s.classList.contains("open"); }
  function isMobileLayout() {
    try { return window.matchMedia("(max-width: 900px)").matches; }
    catch { return window.innerWidth <= 900; }
  }
  // v56: on mobile the closed drawer sits off-screen via transform, so
  // without this its links stay in the tab order. inert (plus aria-hidden)
  // takes it out of keyboard/AT reach while closed; the permanent desktop
  // sidebar and the open drawer are never inert.
  function syncSidebarInert() {
    const s = $("#sidebar");
    if (!s) return;
    const hiddenDrawer = isMobileLayout() && !sidebarOpen();
    if (hiddenDrawer && s.contains(document.activeElement)) {
      // Move focus out first: applying inert/aria-hidden around the
      // focused element strands it and warns in the console.
      const btn = $("#menuBtn");
      if (btn && isVisible(btn)) btn.focus();
      else if (document.activeElement) document.activeElement.blur();
    }
    s.inert = hiddenDrawer;
    if (hiddenDrawer) s.setAttribute("aria-hidden", "true");
    else s.removeAttribute("aria-hidden");
  }
  function setSidebar(open) {
    const s = $("#sidebar"), scrim = $("#sidebarScrim"), btn = $("#menuBtn");
    if (!s) return;
    if (open && !isMobileLayout()) open = false; // desktop sidebar is permanent
    s.classList.toggle("open", open);
    document.body.classList.toggle("sidebar-open", open);
    if (btn) btn.setAttribute("aria-expanded", String(open));
    if (scrim) scrim.setAttribute("aria-hidden", String(!open));
    syncSidebarInert(); // before the focus moves below, so an opening drawer is focusable
    if (open) {
      const first = s.querySelector(".side-link, .tag-pill, button");
      if (first) first.focus();
    } else if (isMobileLayout() && btn && isVisible(btn)) {
      btn.focus(); // return focus to the hamburger after any dismissal
    }
  }
  function closeSidebar() { setSidebar(false); }
  // v56: one way to close the small dropdowns (sort list, ⋮ menu) so
  // Escape, an outside tap and picking an item all reset aria-expanded
  // and hand focus back to the button that opened the menu.
  function closeDropdown(menuSel, btnSel) {
    const menu = $(menuSel), btn = $(btnSel);
    if (!menu || menu.hidden) return false;
    const focusInside = menu.contains(document.activeElement);
    menu.hidden = true;
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      if (focusInside) btn.focus();
    }
    return true;
  }
  function closeSortMenu() { return closeDropdown("#sortMenu", "#sortChip"); }
  function closeMoreMenu() { return closeDropdown("#moreMenu", "#moreBtn"); }
  function sidebarFocusables() {
    const s = $("#sidebar");
    return s ? Array.from(s.querySelectorAll("button:not([disabled]), a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])")).filter(isVisible) : [];
  }
  function trapSidebarTab(e) {
    if (!sidebarOpen() || e.key !== "Tab") return;
    const list = sidebarFocusables();
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  function sidebarArrowNav(e) {
    if (!sidebarOpen()) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].indexOf(e.key) < 0) return;
    const list = sidebarFocusables().filter((el) => el.tagName === "BUTTON" || el.tagName === "A");
    if (!list.length) return;
    let i = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown") i = (i + 1) % list.length;
    else if (e.key === "ArrowUp") i = (i - 1 + list.length) % list.length;
    else if (e.key === "Home") i = 0;
    else i = list.length - 1;
    e.preventDefault(); list[i].focus();
  }

  // ---- v28: scroll navigation ----
  function groupList(list) {
    if (state.view === "duplicates") {
      const visible = new Set(list.map(i => i.id));
      return duplicateGroups(state.items).map((items, n) => ({key: "duplicate-" + n, label: "Possible match " + (n + 1), short: String(n + 1), items: items.filter(i => visible.has(i.id))})).filter(g => g.items.length);
    }
    const map = new Map();
    const keyOf = (it) => {
      if (state.view === "history") { const d = new Date(it.last_opened_at); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
      if (state.sort === "title") { const c = (displayTitle(it).trim()[0] || "#").toUpperCase(); return /[A-Z]/.test(c) ? c : "#"; }
      if (state.sort === "platform") return it.platform || "other";
      const d = new Date(it.created_at || 0);
      if (!Number.isFinite(d.getTime())) return "unknown";
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    };
    const labelOf = (k) => {
      if (state.view !== "history" && state.sort === "title") return k;
      if (state.view !== "history" && state.sort === "platform") return PLATFORM_LABEL[k] || k;
      if (k === "unknown") return "Unknown date";
      const [y, m] = k.split("-");
      return new Date(Number(y), Number(m) - 1, 1).toLocaleString("en", { month: "short", year: "numeric" });
    };
    const shortOf = (k) => {
      if (state.view !== "history" && state.sort === "title") return k;
      if (state.view !== "history" && state.sort === "platform") return (PLATFORM_LABEL[k] || k).slice(0, 2);
      if (k === "unknown") return "?";
      return labelOf(k).split(" ")[0];
    };
    list.forEach((it) => {
      const k = keyOf(it);
      if (!map.has(k)) map.set(k, { key: k, label: labelOf(k), short: shortOf(k), items: [] });
      map.get(k).items.push(it);
    });
    return [...map.values()];
  }
  function buildRail() {
    const rail = $("#jumpRail"); if (!rail) return;
    // v29: only show the rail (and reserve its column) when there is somewhere to jump.
    document.body.classList.toggle("has-rail", state.groups.length > 1);
    if (state.groups.length < 2) { rail.innerHTML = ""; return; }
    rail.innerHTML = state.groups.map((g, i) => `<button class="tick" data-idx="${i}" title="${esc(g.label)}">${esc(g.short)}</button>`).join("") + `<div class="rail-thumb" id="railThumb"></div>`;
    rail.querySelectorAll(".tick").forEach((t) => t.addEventListener("click", (e) => { e.stopPropagation(); jumpToGroup(Number(t.dataset.idx)); }));
    updateRail();
  }
  let railFadeTimer = null;
  function showRail() {
    const rail = $("#jumpRail"); if (!rail) return;
    rail.classList.add("rail-visible");
    clearTimeout(railFadeTimer);
    railFadeTimer = setTimeout(() => rail.classList.remove("rail-visible"), 1400);
  }
  function updateRail() {
    const rail = $("#jumpRail"); if (!rail || !state.groups.length) return;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const frac = Math.min(1, (window.scrollY || 0) / max);
    const th = $("#railThumb"); const r = rail.getBoundingClientRect();
    if (th) { const h = Math.max(24, r.height * 0.12); th.style.height = h + "px"; th.style.top = (frac * (r.height - h)) + "px"; }
    const secs = [...document.querySelectorAll(".vgroup")];
    let cur = 0;
    secs.forEach((sec, i) => { if (sec.offsetTop - 100 <= (window.scrollY || 0)) cur = i; });
    rail.querySelectorAll(".tick").forEach((t, i) => t.classList.toggle("on", i === cur));
  }
  function jumpToGroup(idx) {
    const sec = document.querySelectorAll(".vgroup")[idx];
    if (sec) { try { window.scrollTo({ top: sec.offsetTop - 70, behavior: "smooth" }); } catch { window.scrollTo(0, sec.offsetTop - 70); } }
  }
  function scrubRail(clientY) {
    const rail = $("#jumpRail"); if (!rail) return;
    const r = rail.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, frac * max);
    const idx = Math.min(state.groups.length - 1, Math.floor(frac * state.groups.length));
    const b = $("#railBubble");
    if (b && state.groups[idx]) { b.style.display = "block"; b.textContent = state.groups[idx].label; b.style.top = (r.top + frac * r.height) + "px"; }
  }
  function openJump() {
    renderJump();
    $("#jumpModal").hidden = false;
    updateDock(); updateTopbar();
  }
  function renderJump() {
    const gl = $("#jumpGroupsLabel"); if (gl) gl.textContent = state.sort === "title" ? "Letter" : state.sort === "platform" ? "Platform" : "Month added";
    const gw = $("#jumpGroups");
    if (gw) {
      gw.innerHTML = state.groups.map((g, i) => `<button class="org-pick" data-gidx="${i}" aria-label="${esc(g.label)}, ${g.items.length} videos">${esc(g.label)} <span class="n">${g.items.length}</span></button>`).join("");
      gw.querySelectorAll("[data-gidx]").forEach((b) => b.addEventListener("click", () => { $("#jumpModal").hidden = true; jumpToGroup(Number(b.dataset.gidx)); }));
    }
    const cc = {}; state.items.forEach((i) => { if (i.collection) cc[i.collection] = (cc[i.collection] || 0) + 1; });
    const cw = $("#jumpCols");
    if (cw) {
      cw.innerHTML = Object.entries(cc).sort().map(([c, n]) => `<button class="org-pick" data-jcol="${esc(c)}"${colStyle(c)} aria-label="${esc(c)}, ${n} videos">📁 ${esc(c)} <span class="n">${n}</span></button>`).join("") || `<span class="org-sub">No collections yet</span>`;
      cw.querySelectorAll("[data-jcol]").forEach((b) => b.addEventListener("click", () => { state.collection = b.dataset.jcol; state.view = "all"; $("#jumpModal").hidden = true; render(); scrollToTop(); }));
    }
    const tc = {}; state.items.forEach((i) => (i.tags || []).forEach((t) => { tc[t] = (tc[t] || 0) + 1; }));
    const tw = $("#jumpTags");
    if (tw) {
      tw.innerHTML = Object.entries(tc).sort().map(([t, n]) => `<button class="org-pick" data-jtag="${esc(t)}" aria-label="Tag ${esc(t)}, ${n} videos">#${esc(t)} <span class="n">${n}</span></button>`).join("") || `<span class="org-sub">No tags yet</span>`;
      tw.querySelectorAll("[data-jtag]").forEach((b) => b.addEventListener("click", () => { state.tag = b.dataset.jtag; state.view = "all"; $("#jumpModal").hidden = true; render(); scrollToTop(); }));
    }
    const pw = $("#jumpPlats");
    if (pw) {
      const pc = {}; state.items.forEach((i) => { pc[i.platform] = (pc[i.platform] || 0) + 1; });
      pw.innerHTML = Object.keys(PLATFORM_LABEL).map((p) => `<button class="org-pick" data-jplat="${p}" aria-label="${PLATFORM_LABEL[p]}, ${pc[p] || 0} videos">${PLATFORM_LABEL[p]} <span class="n">${pc[p] || 0}</span></button>`).join("");
      pw.querySelectorAll("[data-jplat]").forEach((b) => b.addEventListener("click", () => { state.platform = b.dataset.jplat; state.view = "all"; $("#jumpModal").hidden = true; render(); scrollToTop(); }));
    }
  }
  function applyCompact() {
    document.body.classList.toggle("compact", !!prefs.compact);
    const b = $("#compactBtn"); if (b) { b.setAttribute("aria-pressed", String(!!prefs.compact)); b.textContent = "Density: " + (prefs.compact ? "Compact" : "Comfortable"); }
  }
  // v42: three switchable minimal themes + channel-line toggle.
  // Saved per device in prefs; applied before paint by the head script.
  const THEME_COLORS = { mono: "#0a0a0b", soft: "#171512", paper: "#f7f5f0" };
  function applyAppearance() {
    const theme = THEME_COLORS[prefs.theme] ? prefs.theme : "mono";
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
    $$("[data-theme-choice]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme)));
    document.body.classList.toggle("hide-details", prefs.showDetails === false);
    const d = $("#detailsBtn");
    if (d) { d.setAttribute("aria-pressed", String(prefs.showDetails !== false)); d.textContent = "Channel line: " + (prefs.showDetails === false ? "Off" : "On"); }
  }
  function syncFlip() {
    const b = $("#flipBtn"); if (b) b.textContent = state.sort === "oldest" ? "Oldest ↑" : "Newest ↓";
    syncSortChip();
  }
  // v34: the slim sort chip shows which order is on
  function syncSortChip() {
    const chip = $("#sortChip"); if (!chip) return;
    const label = { newest: "Newest", oldest: "Oldest", title: "Title", platform: "Platform" }[state.sort] || "Sort";
    chip.textContent = label + " ▾";
    chip.title = "Sort: " + label;
  }
  function flipOrder() {
    state.sort = state.sort === "oldest" ? "newest" : "oldest";
    const sel = $("#sortSelect"); if (sel) sel.value = state.sort;
    syncFlip(); render(); scrollToTop();
    toast(state.sort === "oldest" ? "Oldest first" : "Newest first");
  }

  // ---- v23: back to top + scroll progress ----
  function scrollToTop() {
    try { window.scrollTo({ top: 0, behavior: "smooth" }); }
    catch { window.scrollTo(0, 0); }
  }
  function updateScrollUI() {
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const playerOpen = !$("#playerModal").hidden;
    const head = $("#headTopBtn"); if (head) head.hidden = playerOpen || y <= 80;
    const fab = $("#toTopBtn"); if (fab) fab.hidden = playerOpen || y <= window.innerHeight * 0.9;
    const p = $("#scrollProgress"); if (p) p.style.width = (Math.min(1, y / max) * 100) + "%";
    updateDock();
    updateTopbar();
    updateRail();
    if (state.groups.length > 1) showRail();
  }

  // ---- v24 B: ultra-minimal auto-hide dock ----
  function updateDock() {
    const dock = $("#dock"); if (!dock) return;
    const blocked = $$(".modal-backdrop").some((m) => !m.hidden) || sidebarOpen() || state.selecting;
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    let hide = state.dockHidden;
    if (tvEnabled()) hide = false; // TV remote: never auto-hide
    else if (y > state.dockLastY + 6 && y > 90) hide = true;
    else if (y < state.dockLastY - 6 || y < 40) hide = false;
    state.dockLastY = y; state.dockHidden = hide;
    dock.hidden = blocked;
    dock.classList.toggle("dock-hidden", hide && !blocked);
  }

  // ---- v25: Smart top bar ----
  function updateTopContext(count) {
    const el = $("#topContext"); if (!el) return;
    const label = state.platform ? PLATFORM_LABEL[state.platform]
      : state.collection ? state.collection
      : state.view === "favorites" ? "Favorites"
      : state.view === "unwatched" ? "Unwatched" : state.view === "history" ? "Watch history" : state.view === "duplicates" ? "Possible duplicates" : "All platforms";
    const n = typeof count === "number" ? count : filtered().length;
    el.innerHTML = `<b>${esc(label)}</b> · ${n} link${n === 1 ? "" : "s"}${state.search ? ` · “${esc(state.search)}”` : ""}`;
  }
  function updateTopbar() {
    const y = window.scrollY || document.documentElement.scrollTop || 0;
    const tv = tvEnabled();
    const blocked = state.searchOpen || $$(".modal-backdrop").some((m) => !m.hidden) || sidebarOpen();
    let hide = state.topHidden;
    if (tv || blocked) hide = false;
    else if (y > state.topLastY + 6 && y > 90) hide = true;
    else if (y < state.topLastY - 6 || y < 40) hide = false;
    state.topLastY = y; state.topHidden = hide;
    document.body.classList.toggle("top-hidden", hide);
    document.body.classList.toggle("top-condensed", !tv && y > 60 && !state.searchOpen);
  }
  function openTopSearch() {
    state.searchOpen = true;
    renderSearchHub(state.authed === false);
    document.body.classList.add("search-open");
    document.body.classList.remove("top-hidden");
    setTimeout(() => { const si = $("#searchInput"); if (si) si.focus(); }, 30);
  }
  function closeTopSearch() {
    rememberSearch(state.search);
    state.searchOpen = false;
    const hub = $("#searchHub"); if (hub) hub.hidden = true;
    document.body.classList.remove("search-open");
    updateTopbar();
  }

  // ---- v24 C: copied-link chip ----
  function extractUrl(text) {
    const m = String(text || "").match(/https?:\/\/[^\s"'<>]+/);
    if (!m) return "";
    let u = m[0];
    // v32: shared links often arrive wrapped in punctuation, e.g. "https://youtu.be/abc)."
    u = u.replace(/[.,;!?]+$/, "");
    while (/[)\]]$/.test(u)) {
      const open = (u.match(/[(\[]/g) || []).length;
      const close = (u.match(/[)\]]/g) || []).length;
      if (close > open) u = u.slice(0, -1); else break;
    }
    u = u.replace(/[.,;!?]+$/, "");
    return safeUrl(u);
  }
  function hideClip() { const c = $("#clipChip"); if (c) c.hidden = true; }
  async function checkClipboard() {
    if (!navigator.clipboard || !navigator.clipboard.readText) return;
    if (document.hidden) return;
    if ($$(".modal-backdrop").some((m) => !m.hidden)) return;
    const now = Date.now(); if (now - state.lastClipAt < 4000) return;
    state.lastClipAt = now;
    let text = ""; try { text = await navigator.clipboard.readText(); } catch { return; }
    text = String(text || "").trim();
    if (!text || text.length > 2000 || text === state.lastClipText) return;
    const url = extractUrl(text); if (!url || !detectPlatform(url)) return;
    state.lastClipText = text;
    if (state.items.some((i) => i.url === url)) return; // already saved
    state.clipUrl = url;
    const p = detectPlatform(url);
    const t = $("#clipText"); if (t) t.textContent = (p ? PLATFORM_LABEL[p] : "Video") + " link copied";
    const c = $("#clipChip"); if (c) c.hidden = false;
  }

  // ---- v35: share → saved, and a clipboard that actually works ----

  // Read the clipboard NOW, inside the tap that opened the Add sheet. Android
  // only lets a page read the clipboard during a real tap, so the read has to
  // start in the click handler itself.
  function readClipNow() {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) return null;
      return navigator.clipboard.readText().catch(() => "");
    } catch { return null; }
  }

  // Every video link inside a piece of text — Facebook sometimes copies a
  // caption that carries more than one link.
  function extractAllUrls(text) {
    const out = [];
    const re = /https?:\/\/[^\s"'<>]+/g;
    let m;
    while ((m = re.exec(String(text || ""))) !== null) {
      const u = extractUrl(m[0]);
      if (u && !out.includes(u)) out.push(u);
    }
    return out;
  }

  // Put what is on the clipboard into the Add sheet: one link goes into the
  // single field, several links go into the bulk box.
  function fillFromClipboard(text) {
    const t = String(text || "").trim();
    if (!t) return false;
    const urls = extractAllUrls(t).filter((u) => detectPlatform(u));
    if (!urls.length) return false;
    const note = $("#clipNote");
    if (urls.length === 1) {
      const f = $("#singleUrl");
      if (!f || f.value.trim()) return false;
      f.value = urls[0];
      f.dispatchEvent(new Event("input"));
      if (note) { note.textContent = "Pasted from your clipboard ✓"; note.hidden = false; }
    } else {
      const ta = $("#bulkUrls");
      if (!ta) return false;
      ta.value = urls.join("\n");
      $$(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "bulk"));
      $("#tab-single").hidden = true;
      $("#tab-bulk").hidden = false;
      if (note) {
        note.textContent = urls.length + " links found in your clipboard — tap “Add all links”";
        note.hidden = false;
      }
    }
    return true;
  }

  // Open the Add sheet from a tap and look at the clipboard during that tap.
  function openAddFromTap() {
    const clip = readClipNow();
    openAddWith("", false);
    if (clip) clip.then((t) => fillFromClipboard(t));
  }

  // A link shared from Facebook / YouTube / TikTok / Instagram is saved
  // straight away — with an Undo button if it was the wrong one.
  async function handleSharedUrl(url, sharedText) {
    if (!url) return;
    if (state.authed === false) {
      state.pendingShare = { url, text: sharedText || "" };
      showLogin();
      return;
    }
    if (!detectPlatform(url)) { openAddWith(url, true); return; } // not a video link
    try {
      const data = await api("/api/items", { method: "POST", body: { url } });
      if (!data || !data.item) { openAddWith(url, true); return; } // no item back → show the sheet
      if (data.duplicate) {
        toast("Already in your library");
        if (!state.items.some((i) => i.id === data.item.id)) { state.items.unshift(data.item); render(); }
        highlightAdded(data.item.id);
        scrollToCard(data.item.id);
        return;
      }
      state.pendingShare = null;
      state.items.unshift(data.item);
      render();
      schedulePoll();
      highlightAdded(data.item.id);
      const name = String(data.item.title || "the video").slice(0, 42);
      toast("Added: " + name, { label: "Undo", fn: () => undoAdd(data.item) });
    } catch (e) {
      toast(e.message);
      openAddWith(url, true); // never lose the link — show the sheet instead
    }
  }

  // ---- v24 D: open add sheet pre-filled (share target / chip) ----
  function openAddWith(url, shared) {
    $$(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "single"));
    $("#tab-single").hidden = false; $("#tab-bulk").hidden = true;
    $("#addModal").hidden = false;
    $("#singleUrl").value = url || "";
    $("#singleUrl").dispatchEvent(new Event("input"));
    const sn = $("#sharedNote"); if (sn) sn.hidden = !shared;
    $("#singleUrl").focus();
    renderBulkChips(); // v36: the collection/tag chips are always up to date
    updateDock();
  }

  function applyAutoplayToggle() {
    prefs.autoplay = !prefs.autoplay; savePrefs();
    if (!prefs.autoplay) cancelCountdown();
    const it = currentList()[state.playerIndex];
    if (it) renderUpNext({ ...it, platform: state.activePlatform || it.platform });
    syncFsMore();
  }
  function applyAdvanceSecs(value) {
    prefs.advanceSecs = Number(value) || 0; savePrefs();
    cancelCountdown();
    const it = currentList()[state.playerIndex];
    if (it) {
      const plat = state.activePlatform || it.platform;
      renderUpNext({ ...it, platform: plat });
      cancelCountdown();
      if (prefs.autoplay && prefs.advanceSecs > 0 && !reportsProgress(plat)) startCountdown(prefs.advanceSecs);
    }
    syncFsMore();
  }

  function bind() {
    // v35: "+ Add" looks at the clipboard during the tap, so a link copied in
    // Facebook is already in the box when the sheet opens.
    $("#addBtn").addEventListener("click", openAddFromTap);
    $("#emptyAddBtn").addEventListener("click", openAddFromTap);
    const emptyClear = $("#emptyClearBtn"); if (emptyClear) emptyClear.addEventListener("click", clearEverything);
    $$("[data-close]").forEach((b) => b.addEventListener("click", () => { $("#" + b.dataset.close).hidden = true; }));
    // v39: no guest mode — the sign-in dialog cannot be dismissed by
    // tapping outside it; every other popup still can.
    $$(".modal-backdrop").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m && m.id !== "loginModal") { m.hidden = true; if (m.id === "playerModal") closePlayer(); } }));

    syncSidebarInert(); // v56: correct inert state from first paint (closed mobile drawer)
    $("#menuBtn").addEventListener("click", (e) => { e.stopPropagation(); setSidebar(!sidebarOpen()); });
    const sidebarScrim = $("#sidebarScrim");
    if (sidebarScrim) sidebarScrim.addEventListener("click", closeSidebar);
    const sidebarCloseBtn = $("#sidebarCloseBtn");
    if (sidebarCloseBtn) sidebarCloseBtn.addEventListener("click", closeSidebar);
    document.addEventListener("click", (e) => {
      if (sidebarOpen() && !$("#sidebar").contains(e.target) && !$("#menuBtn").contains(e.target)) closeSidebar();
    });
    const sidebarEl = $("#sidebar");
    if (sidebarEl) {
      sidebarEl.addEventListener("keydown", sidebarArrowNav);
      let swipeX = null;
      sidebarEl.addEventListener("touchstart", (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
      sidebarEl.addEventListener("touchend", (e) => {
        if (swipeX === null) return;
        const dx = e.changedTouches[0].clientX - swipeX;
        swipeX = null;
        if (dx < -60) closeSidebar(); // swipe left to dismiss
      }, { passive: true });
    }
    let lastBrandTap = 0;
    $("#brandLink").addEventListener("click", (e) => {
      e.preventDefault();
      const now = Date.now();
      if (now - lastBrandTap < 350) scrollToTop();
      lastBrandTap = now;
      if (state.forYouOpen) closeForYou();
      state.view = "all"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = ""; $("#searchInput").value = ""; render(); closeSidebar();
    });

    function openWatchHistory() {
      if (state.forYouOpen) closeForYou();
      state.view = "history"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = "";
      $("#searchInput").value = ""; render(); closeSidebar(); scrollToTop();
    }
    $("#collectionHideToggle").addEventListener("click", () => { const panel = $("#collectionHidePanel"); panel.hidden = !panel.hidden; $("#collectionHideToggle").setAttribute("aria-expanded", String(!panel.hidden)); });
    $("#collectionShowAll").addEventListener("click", showAllCollections);
    $("#showAllHiddenCollections").addEventListener("click", showAllCollections);
    $("#emptyShowAllCollections").addEventListener("click", showAllCollections);
    $("#manageHiddenCollections").addEventListener("click", (e) => { $("#collectionHidePanel").hidden = false; $("#collectionHideToggle").setAttribute("aria-expanded", "true"); $("#collectionHideToggle").focus(); });
    $("#watchHistoryBtn").addEventListener("click", openWatchHistory);
    $("#fyStart").addEventListener("click", openForYou);
    $("#fyBack").addEventListener("click", () => closeForYou());
    $$("[data-fy-mode]").forEach(b => b.addEventListener("click", () => resetForYou(b.dataset.fyMode)));
    $("#fyNext").addEventListener("click", () => { if (state.forYouIndex < state.forYouQueue.length - 1) { state.forYouIndex++; renderForYou(); } });
    $("#fyPrev").addEventListener("click", () => { if (state.forYouIndex > 0) { state.forYouIndex--; renderForYou(); } });
    $("#fyRemix").addEventListener("click", () => resetForYou(state.forYouMode));
    $("#fyFavorite").addEventListener("click", async () => { const v = state.forYouQueue[state.forYouIndex], item = v && state.items.find(i => i.id === v.id); if (item) await toggleFav(item); });
    $("#fyPlay").addEventListener("click", () => { if (Date.now() - (state.fySwipeAt || 0) < 500) return; const v = state.forYouQueue[state.forYouIndex]; if (v) openPlayer(v.id, false, state.forYouQueue.map(x => x.id)); });
    let fyTouch = null;
    $("#fyPoster").addEventListener("touchstart", e => { if (e.touches.length === 1) fyTouch = {x:e.touches[0].clientX, y:e.touches[0].clientY}; }, {passive:true});
    $("#fyPoster").addEventListener("touchend", e => { const t = e.changedTouches[0], start = fyTouch; fyTouch = null; if (!start || !t) return; const dy=t.clientY-start.y, dx=t.clientX-start.x; if (Math.abs(dy)>45 && Math.abs(dy)>Math.abs(dx)*1.4) { state.fySwipeAt=Date.now(); state.forYouIndex=Math.max(0, Math.min(state.forYouQueue.length-1, state.forYouIndex+(dy<0?1:-1))); renderForYou(); } }, {passive:true});
    $("#fyPoster").addEventListener("touchcancel", () => { fyTouch = null; }, {passive:true});
    window.addEventListener("popstate", e => { if (state.forYouOpen && $("#playerModal").hidden && e.state?.reelroom !== "for-you") closeForYou(true); });
    $("#searchInput").addEventListener("focus", () => { if (state.forYouOpen) closeForYou(); });

    $("#searchInput").addEventListener("input", debounce((e) => { state.search = e.target.value.trim(); render(); }, 180));
    $("#sortSelect").addEventListener("change", (e) => { state.sort = e.target.value; syncFlip(); render(); });

    $$(".side-link[data-view]").forEach((b) => b.addEventListener("click", () => { if (b.dataset.view === "history") { openWatchHistory(); return; } if (b.dataset.view === "duplicates") { if (state.forYouOpen) closeForYou(); state.view = "duplicates"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = ""; $("#searchInput").value = ""; render(); closeSidebar(); scrollToTop(); return; } if (state.forYouOpen) closeForYou(); state.view = b.dataset.view; state.platform = ""; state.collection = ""; state.tag = ""; render(); closeSidebar(); }));
    $$(".platform-link").forEach((b) => b.addEventListener("click", () => { if (state.forYouOpen) closeForYou(); state.platform = state.platform === b.dataset.platform ? "" : b.dataset.platform; state.view = "all"; render(); closeSidebar(); }));
    $$("#platformChips .chip").forEach((c) => c.addEventListener("click", () => { state.platform = c.dataset.platform; render(); }));
    const chipRow = $("#platformChips");
    if (chipRow) chipRow.addEventListener("scroll", syncChipFades, { passive: true });
    window.addEventListener("resize", syncChipFades);

    $("#moreBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const menu = $("#moreMenu");
      menu.hidden = !menu.hidden;
      e.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
    });
    document.addEventListener("click", () => { closeMoreMenu(); });

    // v34: the slim sort chip and its small list of orders
    const sortChip = $("#sortChip"), sortMenu = $("#sortMenu");
    if (sortChip && sortMenu) {
      sortChip.addEventListener("click", (e) => {
        e.stopPropagation();
        sortMenu.hidden = !sortMenu.hidden;
        sortChip.setAttribute("aria-expanded", String(!sortMenu.hidden));
      });
      sortMenu.addEventListener("click", (e) => {
        const v = e.target.dataset.sort; if (!v) return;
        state.sort = v;
        const sel = $("#sortSelect"); if (sel) sel.value = v;
        syncFlip(); render();
        closeSortMenu();
      });
      document.addEventListener("click", () => { closeSortMenu(); });
      syncSortChip();
    }
    $("#moreMenu").addEventListener("click", (e) => {
      const act = e.target.dataset.action;
      if (act === "export") window.location.href = "/api/export";
      if (act === "import") $("#importFile").click();
      if (act === "clear-demo") clearDemo();
      if (act === "logout") doLogout();
      if (act === "install") doInstall();
    });
    $("#clearDemoBtn").addEventListener("click", clearDemo);
    $("#importFile").addEventListener("change", (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ""; });

    $$(".tab").forEach((t) => t.addEventListener("click", () => {
      $$(".tab").forEach((x) => x.classList.toggle("active", x === t));
      $("#tab-single").hidden = t.dataset.tab !== "single";
      $("#tab-bulk").hidden = t.dataset.tab !== "bulk";
      if (t.dataset.tab === "bulk") renderBulkChips();
    }));
    $("#singleUrl").addEventListener("input", (e) => {
      const p = detectPlatform(e.target.value.trim());
      $("#detectedPlatform").innerHTML = e.target.value.trim()
        ? (p ? `<span class="ok">Detected: ${PLATFORM_LABEL[p]}</span>` : `<span class="bad">Unsupported platform</span>`)
        : "";
    });
    $("#singleAddBtn").addEventListener("click", addSingle);
    $("#bulkAddBtn").addEventListener("click", addBulk);
    const bulkUrls = $("#bulkUrls"); if (bulkUrls) bulkUrls.addEventListener("input", syncBulkAddBtn);
    syncBulkAddBtn();
    const bulkDone = $("#bulkDoneBtn");
    if (bulkDone) bulkDone.addEventListener("click", () => {
      $("#addModal").hidden = true;
      const ba = $("#bulkActions"); if (ba) ba.hidden = true;
      $("#bulkResult").textContent = "";
      scrollToTop();
      const ab = $("#addBtn"); if (ab) ab.focus();
    });
    const bulkMore = $("#bulkMoreBtn");
    if (bulkMore) bulkMore.addEventListener("click", () => {
      const ba = $("#bulkActions"); if (ba) ba.hidden = true;
      $("#bulkResult").textContent = "";
      $("#bulkUrls").focus();
    });
    const toTop = $("#toTopBtn"); if (toTop) toTop.addEventListener("click", scrollToTop);
    const headTop = $("#headTopBtn"); if (headTop) headTop.addEventListener("click", scrollToTop);
    window.addEventListener("scroll", updateScrollUI, { passive: true });
    window.addEventListener("resize", updateScrollUI);

    // v30: rename collection
    const renameSave = $("#renameSaveBtn"); if (renameSave) renameSave.addEventListener("click", saveRenameCollection);
    const renameInput = $("#renameInput"); if (renameInput) renameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveRenameCollection(); } });
    // v28: compact / flip / jump / rail
    const compactBtn = $("#compactBtn");
    if (compactBtn) compactBtn.addEventListener("click", () => { prefs.compact = !prefs.compact; savePrefs(); applyCompact(); });
    $$("[data-theme-choice]").forEach((b) => b.addEventListener("click", () => { prefs.theme = b.dataset.themeChoice; savePrefs(); applyAppearance(); }));
    const detailsBtn = $("#detailsBtn");
    if (detailsBtn) detailsBtn.addEventListener("click", () => { prefs.showDetails = prefs.showDetails === false; savePrefs(); applyAppearance(); });
    const flipBtn = $("#flipBtn"); if (flipBtn) flipBtn.addEventListener("click", flipOrder);
    const dockJump = $("#dockJump"); if (dockJump) dockJump.addEventListener("click", () => { if (state.forYouOpen) closeForYou(); openJump(); });
    const rail = $("#jumpRail");
    if (rail) {
      let dragging = false;
      rail.addEventListener("pointerdown", (e) => { dragging = true; showRail(); try { rail.setPointerCapture(e.pointerId); } catch {} scrubRail(e.clientY); });
      rail.addEventListener("pointermove", (e) => { if (dragging) scrubRail(e.clientY); });
      const stop = () => { dragging = false; const b = $("#railBubble"); if (b) b.style.display = "none"; };
      rail.addEventListener("pointerup", stop);
      rail.addEventListener("pointercancel", stop);
    }
    // v26: select + bulk + organize + edge swipe
    const selectBtn = $("#selectBtn");
    if (selectBtn) selectBtn.addEventListener("click", () => setSelecting(!state.selecting));
    const bulkCancel = $("#bulkCancelBtn"); if (bulkCancel) bulkCancel.addEventListener("click", () => setSelecting(false));
    const bulkOrg = $("#bulkOrganizeBtn"); if (bulkOrg) bulkOrg.addEventListener("click", () => { if (state.selected.size) openOrg([...state.selected]); });
    const bulkAll = $("#bulkSelectAllBtn"); if (bulkAll) bulkAll.addEventListener("click", selectAllVisible);
    // v38: the caption panel can be folded away so it does not cover the picture
    const postToggle = $("#postTextToggle");
    if (postToggle) postToggle.addEventListener("click", () => {
      const panel = $("#playerPostText");
      if (!panel) return;
      const folded = panel.classList.toggle("folded");
      postToggle.setAttribute("aria-expanded", String(!folded));
      syncCaptionLayout();
    });
    // v37: the saved-link sheet
    const closeLink = () => {
      const f = $("#linkFrame"); if (f) f.src = "about:blank";
      state.linkId = null; linkOpenSequence++; clearTimeout(linkControlsTimer);
    };
    const linkSheet = $("#linkModal");
    if (linkSheet) linkSheet.addEventListener("click", (e) => {
      if (e.target === linkSheet || e.target.closest("[data-close='linkModal']")) closeLink();
    });
    const linkControlsToggle = $("#linkControlsToggle");
    if (linkControlsToggle) linkControlsToggle.addEventListener("click", () => {
      clearTimeout(linkControlsTimer);
      setLinkedInControls(linkSheet.classList.contains("link-controls-hidden"));
    });
    const linkCopy = $("#linkCopyBtn");
    if (linkCopy) linkCopy.addEventListener("click", async () => {
      const url = $("#linkOpenBtn")?.getAttribute("href") || "";
      try { await navigator.clipboard.writeText(url); toast("Link copied"); }
      catch { toast("Could not copy the link"); }
    });
    const linkOpen = $("#linkOpenBtn");
    if (linkOpen) linkOpen.addEventListener("click", () => {
      const cur = state.items.find((i) => i.id === state.linkId);
      if (cur) markVisited(cur);
    });
    const orgClearTags = $("#orgClearTagsBtn");
    if (orgClearTags) orgClearTags.addEventListener("click", () => { state.orgTagsClear = !state.orgTagsClear; state.orgTags.clear(); renderOrg(); });
    const bulkFavBtn = $("#bulkFavBtn"); if (bulkFavBtn) bulkFavBtn.addEventListener("click", bulkFav);
    const orgSave = $("#orgSaveBtn"); if (orgSave) orgSave.addEventListener("click", saveOrg);
    const createCol = () => {
      const inp = $("#orgNewCol"); const v = inp.value.trim(); if (!v) { toast("Type a collection name first"); return; }
      state.orgCol = v; inp.value = ""; renderOrg();
      toast(`Collection “${v}” selected — tap Save`);
    };
    const createTag = () => {
      const inp = $("#orgNewTag"); const v = inp.value.trim().replace(/^#/, ""); if (!v) { toast("Type a tag first"); return; }
      state.orgTags.add(v); inp.value = ""; renderOrg();
      toast(`Tag #${v} added — tap Save`);
    };
    const orgAddCol = $("#orgAddColBtn"); if (orgAddCol) orgAddCol.addEventListener("click", createCol);
    const orgAddTag = $("#orgAddTagBtn"); if (orgAddTag) orgAddTag.addEventListener("click", createTag);
    const orgNewCol = $("#orgNewCol"); if (orgNewCol) orgNewCol.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); createCol(); } });
    const orgNewTag = $("#orgNewTag"); if (orgNewTag) orgNewTag.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); createTag(); } });
    const edgeHandle = $("#edgeHandle"); if (edgeHandle) edgeHandle.addEventListener("click", () => setSidebar(true));
    // swipe in from the left edge opens the sidebar (player closed, no modal)
    let edgeX = null, edgeY = null;
    document.addEventListener("touchstart", (e) => {
      if (!$("#playerModal").hidden || sidebarOpen() || $$(".modal-backdrop").some((m) => !m.hidden)) { edgeX = null; return; }
      const t = e.touches[0]; if (!t) return;
      edgeX = t.clientX <= 28 ? t.clientX : null; edgeY = t.clientY;
    }, { passive: true });
    document.addEventListener("touchend", (e) => {
      if (edgeX === null) return;
      const t = e.changedTouches[0]; if (!t) { edgeX = null; return; }
      const dx = t.clientX - edgeX, dy = t.clientY - edgeY;
      if (dx > 60 && Math.abs(dx) > Math.abs(dy) * 1.3) setSidebar(true);
      edgeX = null;
    }, { passive: true });

    // v25: Smart top bar
    const topbar = document.querySelector(".topbar");
    if (topbar) topbar.addEventListener("focusin", () => { state.topHidden = false; document.body.classList.remove("top-hidden"); });
    const tsb = $("#topSearchBtn"); if (tsb) tsb.addEventListener("click", openTopSearch);
    const si = $("#searchInput");
    if (si) si.addEventListener("blur", () => setTimeout(() => { if (state.searchOpen && document.activeElement !== si) closeTopSearch(); }, 120));
    // v24 B: dock actions
    const dock = $("#dock");
    if (dock) {
      dock.addEventListener("focusin", () => { state.dockHidden = false; dock.classList.remove("dock-hidden"); });
      $("#dockHome").addEventListener("click", () => { state.healthOpen = false; if (state.forYouOpen) closeForYou(); state.view = "all"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = ""; $("#searchInput").value = ""; render(); closeSidebar(); scrollToTop(); });
      $("#dockSearch").addEventListener("click", () => { scrollToTop(); openTopSearch(); });
      $("#dockAdd").addEventListener("click", openAddFromTap);
      const dockLibrary = $("#dockLibrary");
      if (dockLibrary) dockLibrary.addEventListener("click", () => {
        if (state.forYouOpen) closeForYou();
        state.view = "all"; render(); closeSidebar();
        const grid = $("#grid"); if (grid) grid.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      const viewModeBtn = $("#viewModeBtn");
      if (viewModeBtn) viewModeBtn.addEventListener("click", () => { prefs.viewMode = prefs.viewMode === "list" ? "grid" : "list"; savePrefs(); applyViewMode(); });
      applyViewMode();
      const searchHub = $("#searchHub");
      if (searchHub) searchHub.addEventListener("click", (e) => {
        const recent = e.target.closest("[data-recent]");
        const col = e.target.closest("[data-hub-col]");
        const filter = e.target.closest("[data-hub]");
        if (recent) {
          state.search = recent.dataset.recent;
          const si = $("#searchInput"); if (si) si.value = state.search;
          render(); return;
        }
        if (col) { state.collection = col.dataset.hubCol; state.view = "all"; closeTopSearch(); render(); scrollToTop(); return; }
        if (filter) {
          const kind = filter.dataset.hub;
          if (kind === "unwatched") state.view = "unwatched";
          else if (kind === "favorites") state.view = "favorites";
          else if (kind === "posts") state.mediaFilter = state.mediaFilter === "posts" ? "" : "posts";
          else if (kind === "month") { const d = new Date(); const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); state.monthFilter = state.monthFilter === key ? "" : key; }
          closeTopSearch(); render(); scrollToTop();
        }
      });
      const searchInputEl = $("#searchInput");
      if (searchInputEl) searchInputEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { rememberSearch(searchInputEl.value); renderSearchHub(state.authed === false); } });
      const dockHealth = $("#dockHealth");
      if (dockHealth) dockHealth.addEventListener("click", () => { if (state.healthOpen) closeHealth(); else openHealth(); });
      const healthClose = $("#healthCloseBtn");
      if (healthClose) healthClose.addEventListener("click", closeHealth);
      const healthDup = $("#healthDuplicatesBtn");
      if (healthDup) healthDup.addEventListener("click", () => { state.healthOpen = false; state.view = "duplicates"; state.platform = ""; state.collection = ""; state.tag = ""; state.search = ""; const si = $("#searchInput"); if (si) si.value = ""; render(); scrollToTop(); });
      const healthFix = $("#healthFixThumbsBtn");
      if (healthFix) healthFix.addEventListener("click", async () => {
        healthFix.disabled = true;
        const note = $("#healthNote");
        try {
          const dedicated = await api("/api/repair-missing-thumbnails", { method: "POST" }).catch(() => null); if (note && dedicated) note.textContent = `Repaired ${dedicated.repaired} of ${dedicated.attempted} TikTok/website thumbnails…`;
          let remaining = 1, rounds = 0, stuck = 0, repaired = 0;
          while (remaining > 0 && rounds < 60 && stuck < 3) {
            rounds++;
            const fb = await api("/api/refresh-facebook-thumbnails", { method: "POST", body: { force: true } }).catch(() => null);
            if (!fb) { stuck++; await new Promise((r) => setTimeout(r, 2000)); continue; }
            repaired += Number(fb.updated) || 0;
            remaining = Number(fb.remaining) || 0;
            if (note) note.textContent = `Repairing thumbnails… ${repaired} fixed so far, ${remaining} to go`;
            if (!fb.attempted) break;
            if (!fb.updated) stuck++; else stuck = 0;
            await new Promise((r) => setTimeout(r, 600));
          }
          await loadItems();
          const s = libraryStats();
          if (note) note.textContent = s.missingThumbs ? `${s.missingThumbs} still missing — Facebook may not show those publicly. They retry daily on their own.` : "All thumbnails recovered ✓";
        } catch { if (note) note.textContent = "That didn't finish — try again in a moment."; }
        renderHealth(state.authed === false);
      });
      const shuffleBtn = $("#shuffleBtn");
      if (shuffleBtn) shuffleBtn.addEventListener("click", shufflePlay);
      const jumpBtn = $("#jumpBtn");
      if (jumpBtn) jumpBtn.addEventListener("click", () => { if (state.forYouOpen) closeForYou(); state.healthOpen = false; openJump(); });
      const homeForYouBtn = $("#homeForYouBtn");
      if (homeForYouBtn) homeForYouBtn.addEventListener("click", () => { const b = $("#fyStart"); if (b) b.click(); });
      // v45: card action sheet
      const sheetClose = $("#cardSheetClose"), sheetBackdrop = $("#cardSheetBackdrop"), sheetActions = $("#cardSheetActions");
      if (sheetClose) sheetClose.addEventListener("click", closeCardSheet);
      if (sheetBackdrop) sheetBackdrop.addEventListener("click", closeCardSheet);
      if (sheetActions) sheetActions.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-sheet]"); if (!btn) return;
        const item = state.items.find((i) => i.id === sheetItemId); if (!item) { closeCardSheet(); return; }
        const act = btn.dataset.sheet;
        closeCardSheet();
        if (act === "play") { if (isLinkItem(item)) openLink(item.id); else openPlayer(item.id, true); }
        else if (act === "fav") toggleFav(item);
        else if (act === "org") openOrg([item.id]);
        else if (act === "edit") openEdit(item);
        else if (act === "delete") deleteItem(item);
        else if (act === "original") { const u = bestUrl(item); if (u) openExternal(u); }
      });
    }
    // v24 C: chip + clipboard watch
    const clipAdd = $("#clipAddBtn");
    if (clipAdd) clipAdd.addEventListener("click", async () => { const u = state.clipUrl; hideClip(); if (u) { $("#singleUrl").value = u; await addSingle(); } });
    const clipX = $("#clipDismissBtn"); if (clipX) clipX.addEventListener("click", hideClip);
    const bulkPasteBtn = $("#bulkPasteBtn");
    if (bulkPasteBtn) bulkPasteBtn.addEventListener("click", async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (!t || !t.trim()) { toast("Clipboard is empty"); return; }
        const ta = $("#bulkUrls");
        ta.value = ta.value.trim() ? ta.value.trim() + "\n" + t.trim() : t.trim();
        ta.dispatchEvent(new Event("input"));
        toast("Pasted from clipboard");
      } catch { toast("Clipboard unavailable — paste manually"); }
    });
    const pasteBtn = $("#pasteBtn");
    if (pasteBtn) pasteBtn.addEventListener("click", async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (t) { $("#singleUrl").value = t.trim(); $("#singleUrl").dispatchEvent(new Event("input")); }
      } catch { toast("Clipboard unavailable — paste manually"); }
    });
    window.addEventListener("focus", () => { checkClipboard(); updateDock(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkClipboard(); updateDock(); } });
    try {
      const mo = new MutationObserver(updateDock);
      ["playerModal","addModal","editModal","orgModal","jumpModal","renameModal","installModal","loginModal","linkModal","sidebar"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ["hidden", "class"] });
      });
    } catch {}

    stampVersion();
    ensurePlayerActionButtons();
    $("#closePlayerBtn").addEventListener("click", closePlayer);
    $("#fsControlsToggle").addEventListener("click", (e) => { e.stopPropagation(); toggleFsControls(); });
    $("#fsShellFullscreenBtn").addEventListener("click", (e) => { e.stopPropagation(); toggleFullscreen(); });
    $("#playerOrgBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const item = currentList()[state.playerIndex];
      if (item) openOrg([item.id]);
    });
    $("#prevBtn").addEventListener("click", () => stepPlayer(-1));
    $("#nextBtn").addEventListener("click", () => stepPlayer(1));
    const playerActions = document.querySelector(".player-actions");
    if (playerActions) {
      playerActions.addEventListener("click", (e) => {
        const id = e.target && e.target.id;
        if (id === "fbPostPlayerBtn") setFacebookPlayer("post");
        if (id === "fbVideoPlayerBtn") setFacebookPlayer("video");
        if (id === "sourceOriginalBtn" || id === "sourceBackupBtn") {
          state.useBackup = id === "sourceBackupBtn";
          const it = currentList()[state.playerIndex];
          if (it) renderPlayer(it);
        }
        if (id === "addBackupBtn") {
          const it = currentList()[state.playerIndex];
          if (it) {
            openEdit(it);
            const f = $("#editBackupUrl");
            if (f) f.focus();
          }
        }
      });
    }
    $("#copyLinkBtn").addEventListener("click", copyCurrentLink);
    $("#favBtn").addEventListener("click", () => { const it = currentList()[state.playerIndex]; if (it) toggleFav(it); });
    $("#watchedBtn").addEventListener("click", () => { const it = currentList()[state.playerIndex]; if (it) toggleWatched(it); });
    $("#editBtn").addEventListener("click", () => { const it = currentList()[state.playerIndex]; if (it) openEdit(it); });
    $("#deleteBtn").addEventListener("click", () => { const it = currentList()[state.playerIndex]; if (it) deleteItem(it); });

    $("#signedOutBtn").addEventListener("click", showLogin);
    $("#retryLoadBtn").addEventListener("click", () => loadItems());
    $("#loginBtn").addEventListener("click", doLogin);
    $("#loginPassword").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

    $("#saveEditBtn").addEventListener("click", saveEdit);
    $("#refreshMetaBtn").addEventListener("click", refreshMeta);

    // ---- v8 controls ----
    const tvBtn = $("#tvModeBtn");
    if (tvBtn) tvBtn.addEventListener("click", toggleTvMode);
    const fsBtn = $("#fullscreenBtn");
    if (fsBtn) fsBtn.addEventListener("click", toggleFullscreen);
    const thBtn = $("#theatreBtn");
    if (thBtn) thBtn.addEventListener("click", toggleDetailsView);
    const apBtn = $("#autoplayBtn");
    if (apBtn) apBtn.addEventListener("click", applyAutoplayToggle);
    const fsApBtn = $("#fsAutoplayBtn");
    if (fsApBtn) fsApBtn.addEventListener("click", (e) => { e.stopPropagation(); applyAutoplayToggle(); });
    const fsSoundBtn = $("#fsSoundBtn");
    if (fsSoundBtn) fsSoundBtn.addEventListener("click", (e) => { e.stopPropagation(); showFsControls(); requestSound(); });
    const soundHelperBtn = $("#soundHelperBtn");
    if (soundHelperBtn) soundHelperBtn.addEventListener("click", (e) => { e.stopPropagation(); requestSound(); });
    const soundActionBtn = $("#soundActionBtn");
    if (soundActionBtn) soundActionBtn.addEventListener("click", (e) => { e.stopPropagation(); requestSound(); });
    const fsSoundRememberBtn = $("#fsSoundRememberBtn");
    if (fsSoundRememberBtn) fsSoundRememberBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleSoundRemember(); });
    const fsAutoResumeBtn = $("#fsAutoResumeBtn");
    if (fsAutoResumeBtn) fsAutoResumeBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleAutoResume(); });
    const fsBackGuardSelect = $("#fsBackGuardSelect");
    if (fsBackGuardSelect) fsBackGuardSelect.addEventListener("change", (e) => { e.stopPropagation(); applyBackGuard(e.target.value); });
    const backGuardContinueBtn = $("#backGuardContinueBtn");
    if (backGuardContinueBtn) backGuardContinueBtn.addEventListener("click", (e) => {
      e.stopPropagation(); hideBackGuard();
      if (state.activePlatform === "youtube") ytCommand("playVideo");
      else if (state.activePlatform === "tiktok") tiktokCommand("play");
      focusBigDefault();
    });
    const backGuardExitBtn = $("#backGuardExitBtn");
    if (backGuardExitBtn) backGuardExitBtn.addEventListener("click", (e) => { e.stopPropagation(); closePlayer({ undo: true }); });
    const undoBtn = $("#undoBtn");
    if (undoBtn) undoBtn.addEventListener("click", (e) => {
      e.stopPropagation(); const id = state.undoId; hideUndo();
      if (id) openPlayer(id, true);
    });
    const fsSwipeNavSelect = $("#fsSwipeNavSelect");
    if (fsSwipeNavSelect) fsSwipeNavSelect.addEventListener("change", (e) => { e.stopPropagation(); applySwipeNav(e.target.value); });
    const fsReelsModeBtn = $("#fsReelsModeBtn");
    if (fsReelsModeBtn) fsReelsModeBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleReelsMode(); });
    const advSel = $("#advanceSelect");
    if (advSel) advSel.addEventListener("change", (e) => applyAdvanceSecs(e.target.value));
    const fsAdvSel = $("#fsAdvanceSelect");
    if (fsAdvSel) fsAdvSel.addEventListener("change", (e) => { e.stopPropagation(); applyAdvanceSecs(e.target.value); });
    const cancelAp = $("#cancelAutoplayBtn");
    if (cancelAp) cancelAp.addEventListener("click", () => { cancelCountdown(); setUpnextStatus("Auto-advance cancelled."); });
    const clearCont = $("#clearContinueBtn");
    if (clearCont) clearCont.addEventListener("click", () => {
      prefs.continueClearedAt = new Date().toISOString(); savePrefs(); renderContinue();
      toast("Continue watching cleared");
    });

    // ---- v10 fullscreen bar + Instagram crop controls ----
    const on = (id, fn) => { const b = $(id); if (b) b.addEventListener("click", (e) => { e.stopPropagation(); showFsControls(); fn(); }); };
    on("#fsExitBtn", closePlayer);
    on("#fsPrevBtn", () => stepPlayer(-1));
    on("#fsNextBtn", () => stepPlayer(1));
    on("#fsCancelBtn", () => { cancelCountdown(); setUpnextStatus("Auto-advance cancelled."); });
    on("#fsFullPostBtn", () => {
      prefs.igFullPost = !prefs.igFullPost; savePrefs();
      layoutInstagram(); syncIgButtons(); syncFsMore();
      toast(prefs.igFullPost ? "Showing the full Instagram post" : "Cropped to the video");
    });
    on("#fsAdjustBtn", () => {
      const p = $("#cropAdjust"), b = $("#fsAdjustBtn");
      const open = p.hidden;
      p.hidden = !open; p.classList.toggle("open", open);
      b.setAttribute("aria-pressed", String(open));
      if (open) { clearTimeout(fsIdleTimer); }
      syncFsMore();
    });

    // ---- v13 More panel ----
    on("#fsMoreBtn", toggleFsMore);
    on("#fsShuffleBtn", togglePlayerShuffle);
    on("#fsFavBtn", () => { const it = currentList()[state.playerIndex]; if (it) toggleFav(it); });
    on("#fsMoreCloseBtn", closeFsMore);
    on("#fsMoreOrganizeBtn", () => { const it = currentList()[state.playerIndex]; if (it) { closeFsMore(); openOrg([it.id]); } });
    on("#fsMoreFavBtn", () => { const it = currentList()[state.playerIndex]; if (it) toggleFav(it); });
    on("#fsMoreWatchedBtn", () => { const it = currentList()[state.playerIndex]; if (it) toggleWatched(it); });
    on("#fsMoreCopyBtn", copyCurrentLink);
    on("#fsMoreBackupBtn", () => {
      const it = currentList()[state.playerIndex];
      if (it) { closeFsMore(); openEdit(it); const f = $("#editBackupUrl"); if (f) f.focus(); }
    });
    on("#fsMoreEditBtn", () => { const it = currentList()[state.playerIndex]; if (it) { closeFsMore(); openEdit(it); } });
    on("#fsMoreDetailsBtn", () => { closeFsMore(); enterDetailsView(); });
    on("#fsMoreDeleteBtn", () => { const it = currentList()[state.playerIndex]; if (it) { closeFsMore(); deleteItem(it); } });
    on("#fsMoreFullPostBtn", () => {
      prefs.igFullPost = !prefs.igFullPost; savePrefs();
      layoutInstagram(); syncIgButtons(); syncFsMore();
      toast(prefs.igFullPost ? "Showing the full Instagram post" : "Cropped to the video");
    });
    on("#fsMoreAdjustBtn", () => {
      closeFsMore();
      const p = $("#cropAdjust"), b = $("#fsAdjustBtn");
      const open = p.hidden;
      p.hidden = !open; p.classList.toggle("open", open);
      if (b) b.setAttribute("aria-pressed", String(open));
      if (open) { clearTimeout(fsIdleTimer); const z = $("#caZoomIn"); if (z) z.focus(); }
    });
    const fsShare = $("#fsMoreShareBtn");
    if (fsShare) fsShare.addEventListener("click", async () => {
      const item = currentList()[state.playerIndex]; if (!item) return;
      const url = safeUrl(item.canonical_url || item.url);
      if (!url) { toast("This item has no valid link to share."); return; }
      if (typeof navigator.share === "function") {
        try { await navigator.share({ title: displayTitle(item), url }); return; }
        catch (err) { if (err?.name === "AbortError") return; }
      }
      try { if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable"); await navigator.clipboard.writeText(url); toast("Link copied — paste it in the app"); }
      catch { window.prompt("Copy this link to share it:", url); }
    });
    const fsOrig = $("#fsMoreOriginalBtn");
    if (fsOrig) fsOrig.addEventListener("click", () => { closeFsMore(); });
    on("#caZoomIn", () => nudgeInstagram("zoom", 1));
    on("#caZoomOut", () => nudgeInstagram("zoom", -1));
    on("#caUp", () => nudgeInstagram("dy", -1));
    on("#caDown", () => nudgeInstagram("dy", 1));
    on("#caReset", () => { nudgeInstagram("reset", 0); toast("Picture adjustment reset"); });

    document.addEventListener("fullscreenchange", () => {
      const shell = $("#playerShell");
      if (shell) shell.classList.toggle("fs-focus-mode", focusFullscreen());
      if (focusFullscreen()) {
        state.controlsHiddenByUser = false;
        showFullscreenStatus("Tap the picture or top edge to show controls. On TV, press an arrow.");
      }
      updateFsBtn(); syncFsChrome(); setTimeout(refitStage, 60); setTimeout(layoutSwipeZones, 80);
    });

    // reveal the fullscreen controls on movement / tap, and when the video steals focus
    const shellEl = $("#playerShell");
    if (shellEl) {
      const shouldReveal = (e) => {
        if (e.target && e.target.closest && e.target.closest("#fsControlsToggle, #fsShellFullscreenBtn")) return false;
        // Do not bring app buttons back on top of the video's own bottom
        // controls while the viewer is trying to tap them.
        if (focusFullscreen() || shellEl.classList.contains("fs-idle")) {
          const box = document.getElementById("stageBox") || document.getElementById("igWindow");
          const r = box && box.getBoundingClientRect();
          if (r && e.clientX >= r.left && e.clientX <= r.right && e.clientY <= r.bottom && e.clientY >= r.bottom - swipeControlBarHeight()) return false;
        }
        return true;
      };
      shellEl.addEventListener("pointermove", (e) => { if (inFullscreen() && !quietBigView() && shouldReveal(e)) showFsControls(); });
      shellEl.addEventListener("pointerdown", (e) => { if (inFullscreen() && !quietBigView() && shouldReveal(e)) showFsControls(); });
      // A tap on the exposed stage toggles app chrome without blocking the
      // video's own controls. Cross-site iframe taps cannot bubble to us;
      // the top edge and remote remain available as fallbacks.
      shellEl.addEventListener("click", (e) => {
        if (!quietBigView() || state.moreOpen || state.backGuardOpen || !$("#orgModal").hidden || Date.now() - (state.lastSwipeAt || 0) < 500) return;
        if (e.target.closest && e.target.closest("button, a, input, select, .player-post-text, .player-organize, .fs-bar, .fs-more, .crop-adjust, .fs-hit")) return;
        if (!shouldReveal(e)) return;
        if (shellEl.classList.contains("fs-idle")) showFsControls(true); else hideFsControls(true);
      });
      // v17: vertical swipe navigation. Embedded iframes swallow touches, so the
      // default listens on the shell/edge strips; "anywhere" adds a gesture layer.
      shellEl.addEventListener("touchstart", (e) => {
        if ($("#playerModal").hidden || state.playerView !== "big" || prefs.swipeNav === "off") return;
        if (state.moreOpen || state.backGuardOpen || !$("#orgModal").hidden) { state.swipeTouch = null; return; }
        if (e.target && e.target.closest && e.target.closest(".player-organize")) { state.swipeTouch = null; return; }
        if (e.touches.length !== 1) { state.swipeTouch = null; return; }
        const t = e.touches[0]; if (!t) return;
        const rect = shellEl.getBoundingClientRect();
        const x = t.clientX - rect.left, y = t.clientY - rect.top;
        const edge = x < 44 || x > rect.width - 44 || y < 80 || y > rect.height - 110;
        const targetOk = prefs.swipeNav === "anywhere" ||
          (e.target && e.target.closest && e.target.closest(".fs-hit, .fs-bar, .player-top, .fs-exit, .sound-helper, .swipe-layer"));
        // Caption gestures always belong to the caption, including at its ends.
        state.swipeTouch = null;
        if (e.target && e.target.closest && e.target.closest(".player-post-text")) return;
        // v62/v63: posts own their gestures; smart swipe at the ends moves on
        const curItem = currentList()[state.playerIndex];
        if (curItem && isPostItem(curItem) && curItem.platform === "instagram") return;
        if (curItem && isPostItem(curItem) && curItem.platform === "facebook") {
          const art = document.querySelector(".fb-native-post");
          const t0 = e.touches[0];
          state.swipeTouch = t0 ? { x: t0.clientX, y: t0.clientY, t: Date.now(), post: true,
            atTop: !art || art.scrollTop <= 2,
            atEnd: !art || art.scrollTop + art.clientHeight >= art.scrollHeight - 2 } : null;
          return;
        }
        if (prefs.swipeNav === "edges" && !edge && !targetOk) return;
        state.swipeTouch = { x: t.clientX, y: t.clientY, t: Date.now() };
      }, { passive: true });
      shellEl.addEventListener("touchend", (e) => {
        const s = state.swipeTouch; state.swipeTouch = null;
        if (!s) return;
        const t = e.changedTouches[0]; if (!t) return;
        const dy = t.clientY - s.y, dx = t.clientX - s.x;
        // Accept a natural shorter/slower swipe, but keep taps, diagonal
        // motions and caption scrolling from becoming navigation.
        if (Date.now() - s.t > 1500) return;
        if (s.post) { // v63 smart swipe: at caption end/top, reel gesture moves on
          if (dy < -60 && s.atEnd) { state.lastSwipeAt = Date.now(); swipeStep(1); }
          else if (dy > 60 && s.atTop) { state.lastSwipeAt = Date.now(); swipeStep(-1); }
          return;
        }
        if (Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx) * 1.4) { state.lastSwipeAt = Date.now(); swipeStep(dy < 0 ? 1 : -1); }
      }, { passive: true });
      shellEl.addEventListener("touchcancel", () => { state.swipeTouch = null; }, { passive: true });
      // v64: mouse wheel at caption ends moves on, like smart swipe
      shellEl.addEventListener("wheel", (e) => {
        const curItem = currentList()[state.playerIndex];
        if (!curItem || !isPostItem(curItem) || curItem.platform !== "facebook") return;
        const art = document.querySelector(".fb-native-post"); if (!art) return;
        const now = Date.now();
        if (now - (state.lastWheelStepAt || 0) < 900) return;
        const atEnd = art.scrollTop + art.clientHeight >= art.scrollHeight - 2;
        const atTop = art.scrollTop <= 2;
        if (e.deltaY > 24 && atEnd) {
          if (now - (state.wheelEndSince || 0) > 350) { state.lastWheelStepAt = now; state.wheelEndSince = 0; swipeStep(1); }
          else if (!state.wheelEndSince) state.wheelEndSince = now;
        } else if (e.deltaY < -24 && atTop) {
          if (now - (state.wheelTopSince || 0) > 350) { state.lastWheelStepAt = now; state.wheelTopSince = 0; swipeStep(-1); }
          else if (!state.wheelTopSince) state.wheelTopSince = now;
        } else { state.wheelEndSince = 0; state.wheelTopSince = 0; }
      }, { passive: true });
    }
    window.addEventListener("blur", () => {
      if (inFullscreen() && !$("#playerShell")?.classList.contains("fs-idle")) showFsControls();
    });

    // the Facebook explanation is clamped on phones — tap it to read the rest
    const noteEl = document.querySelector(".embed-note");
    if (noteEl) {
      noteEl.title = "Tap to show the full note";
      noteEl.addEventListener("click", () => noteEl.classList.toggle("expanded"));
    }
    window.addEventListener("message", onPlayerMessage);
    // v31: phone Back closes an open popup instead of leaving the app.
    const GUARD_MODALS = ["renameModal", "jumpModal", "orgModal", "editModal", "addModal", "installModal", "loginModal", "linkModal"];
    const anyGuardModal = () => GUARD_MODALS.some((id) => { const el = document.getElementById(id); return el && !el.hidden; });
    const topGuardModal = () => GUARD_MODALS.find((id) => { const el = document.getElementById(id); return el && !el.hidden; });
    // v32: keep Tab / D-pad focus inside the open popup, and restore it on close.
    function focusablesIn(el) {
      return [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(isVisible);
    }
    function trapModalTab(e) {
      if (e.key !== "Tab") return;
      const id = topGuardModal(); if (!id) return;
      const el = document.getElementById(id);
      const f = focusablesIn(el); if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !el.contains(active)) { e.preventDefault(); last.focus(); }
      } else if (active === last || !el.contains(active)) { e.preventDefault(); first.focus(); }
    }
    window.addEventListener("popstate", () => {
      if (!state.modalGuard) return;
      state.modalGuard = false;
      state.modalGuardFromPop = true;
      const m = topGuardModal();
      if (m === "loginModal") {
        // v39: Back must not dismiss sign-in either — stay and re-arm.
        state.modalGuard = true;
        try { history.pushState({ reelroom: "modal-guard" }, "", location.href); } catch {}
        return;
      }
      if (m) document.getElementById(m).hidden = true;
      state.modalGuardFromPop = false;
      updateDock(); updateTopbar();
    });
    try {
      const moGuard = new MutationObserver(() => {
        const org = $("#orgModal");
        if (org && org.hidden && org.parentNode !== orgModalHome) {
          orgModalHome.appendChild(org);
          if (!$("#playerModal").hidden) showFsControls();
        }
        updateSwipeLayer();
        const open = anyGuardModal();
        // v32: move focus into a newly opened popup; restore it when the last one closes.
        const openId = topGuardModal();
        if (openId && state.modalFocusFor !== openId) {
          state.modalFocusFor = openId;
          const el = document.getElementById(openId);
          const ae = document.activeElement;
          if (ae && el && !el.contains(ae)) state.modalReturnFocus = ae;
          setTimeout(() => {
            const m = document.getElementById(openId);
            if (m && !m.hidden) { const f = focusablesIn(m); if (f.length && !m.contains(document.activeElement)) f[0].focus(); }
          }, 40);
        } else if (!openId && state.modalFocusFor) {
          state.modalFocusFor = null;
          const r = state.modalReturnFocus; state.modalReturnFocus = null;
          if (r && r.focus && document.contains(r)) setTimeout(() => { try { r.focus(); } catch {} }, 20);
        }
        if (open && !state.modalGuard && $("#playerModal").hidden) {
          state.modalGuard = true;
          try { history.pushState({ reelroom: "modal-guard" }, "", location.href); } catch {}
        } else if (!open && state.modalGuard) {
          state.modalGuard = false;
          if (!state.modalGuardFromPop) { try { history.back(); } catch {} }
        }
      });
      GUARD_MODALS.forEach((id) => { const el = document.getElementById(id); if (el) moGuard.observe(el, { attributes: true, attributeFilter: ["hidden"] }); });
    } catch {}

    // v16: phone Back / history guard. The player pushes one history entry so the
    // hardware Back button can be intercepted instead of instantly leaving the page.
    window.addEventListener("popstate", () => {
      if (!state.playerHistoryActive) return;
      if ($("#playerModal").hidden) { state.playerHistoryActive = false; return; }
      // v32: if Edit (or another popup) is open on top of the player, Back closes
      // that popup first and keeps the video playing.
      const gm = topGuardModal();
      if (gm === "loginModal") return; // v39: sign-in stays until it succeeds
      if (gm) {
        document.getElementById(gm).hidden = true;
        updateDock(); updateTopbar();
        armPlayerHistory();
        return;
      }
      state.playerHistoryActive = false; // the guard entry was just popped
      handlePlayerBack(true);
    });
    // Save on the ways mobile browsers actually leave: tab hidden, pagehide, unload.
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushProgress(); });
    window.addEventListener("pagehide", () => flushProgress());
    window.addEventListener("beforeunload", () => flushProgress());

    window.addEventListener("resize", () => {
      if (!isMobileLayout() && sidebarOpen()) closeSidebar();
      syncSidebarInert(); // v56: crossing the 900px breakpoint flips inert either way
      if ($("#playerModal").hidden) return;
      const it = currentList()[state.playerIndex];
      if (it && it.platform === "facebook") sizeFacebookStage(it);
      syncCaptionLayout();
    });

    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      trapModalTab(e);
      trapSidebarTab(e);
      // v56: an open dropdown is the innermost layer — Escape closes it
      // before the drawer, sheets or player behind it.
      if (e.key === "Escape" && (closeSortMenu() || closeMoreMenu())) return;
      if (sidebarOpen() && e.key === "Escape") { closeSidebar(); return; }
      if (e.key === "Escape") {
        if (!$("#cardSheet").hidden) { closeCardSheet(); return; }
        if (state.backGuardOpen) { hideBackGuard(); return; }
        if (state.moreOpen) { closeFsMore(); return; }
        if (!$("#installModal").hidden) $("#installModal").hidden = true;
        else if (!$("#renameModal").hidden) $("#renameModal").hidden = true;
        else if (!$("#jumpModal").hidden) $("#jumpModal").hidden = true;
        else if (!$("#orgModal").hidden) $("#orgModal").hidden = true;
        else if (!$("#editModal").hidden) $("#editModal").hidden = true;
        else if (state.searchOpen) closeTopSearch();
        else if (!$("#addModal").hidden) $("#addModal").hidden = true;
        else if (!$("#playerModal").hidden) closePlayer();
        else if (tvEnabled() && document.activeElement && document.activeElement.closest(".card")) document.activeElement.blur();
        return;
      }
      // Modal controls own D-pad and Back while a sheet is open; never let
      // those keys change the video behind the organizer.
      const guarded = topGuardModal();
      if (guarded) {
        if (!typing && e.key === "Backspace") { e.preventDefault(); if (guarded !== "loginModal") document.getElementById(guarded).hidden = true; return; }
        if (!typing && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
          const choices = focusablesIn(document.getElementById(guarded));
          if (choices.length) {
            e.preventDefault();
            const delta = (e.key === "ArrowUp" || e.key === "ArrowLeft") ? -1 : 1;
            const i = choices.indexOf(document.activeElement);
            choices[(i + delta + choices.length) % choices.length].focus();
          }
        }
        return;
      }
      if (typing) return;
      if (sidebarOpen() && e.key === "Backspace") { e.preventDefault(); closeSidebar(); return; }
      if (e.key === "Home" && $("#playerModal").hidden && !sidebarOpen()) { e.preventDefault(); scrollToTop(); return; }
      if (quietBigView() && $("#playerShell")?.classList.contains("fs-idle") && !state.moreOpen && !state.backGuardOpen && ["ArrowUp", "ArrowDown", "Enter", " ", "Tab"].includes(e.key)) {
        e.preventDefault(); showFsControls(true); if (e.key !== "Tab") focusBigDefault(); else moveFsFocus(1); return;
      }
      if (inFullscreen()) showFsControls();
      if (e.key === "/") { e.preventDefault(); closeSidebar(); openTopSearch(); return; }
      if (!$("#playerModal").hidden) {
        if (state.moreOpen) {
          if (e.key === "ArrowUp") { e.preventDefault(); moveFsFocus(-1); }
          if (e.key === "ArrowDown") { e.preventDefault(); moveFsFocus(1); }
          if (e.key === "Backspace") { e.preventDefault(); closeFsMore(); }
          if (e.key === "m" || e.key === "M") { e.preventDefault(); closeFsMore(); }
          return;
        }
        if (state.backGuardOpen) {
          if (e.key === "ArrowUp") { e.preventDefault(); moveFsFocus(-1); }
          if (e.key === "ArrowDown") { e.preventDefault(); moveFsFocus(1); }
          if (e.key === "Backspace") { e.preventDefault(); hideBackGuard(); }
          return;
        }
        if (e.key === "ArrowLeft") { e.preventDefault(); stepPlayer(-1); }
        if (e.key === "ArrowRight") { e.preventDefault(); stepPlayer(1); }
        if (state.playerView === "big" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          e.preventDefault(); moveFsFocus(e.key === "ArrowDown" ? 1 : -1);
        }
        if (e.key === "f" || e.key === "F") { e.preventDefault(); toggleFullscreen(); }
        if (e.key === "t" || e.key === "T") { e.preventDefault(); toggleDetailsView(); }
        if (e.key === "s" || e.key === "S") { e.preventDefault(); requestSound(); }
        if ((e.key === "m" || e.key === "M") && state.playerView === "big") { e.preventDefault(); toggleFsMore(); }
        if (e.key === "Backspace") { e.preventDefault(); handlePlayerBack(false); }
        return;
      }
      // grid shortcuts when the player is closed
      const active = document.activeElement;
      const arrows = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
      if (active && active.classList && active.classList.contains("card")) {
        if (arrows.includes(e.key)) {
          const box = active.closest("#grid") || active.closest("#continueRail");
          if (box) gridNav(e, box);
        }
        if (e.key === "Backspace") { e.preventDefault(); active.blur(); }
      } else if (tvEnabled() && arrows.includes(e.key)) {
        const first = $("#grid .card");
        if (first) { e.preventDefault(); first.focus(); }
      }
    });
  }

  bind();
  setupInstall();
  applyTvMode();
  applyCompact();
  applyAppearance();
  syncFlip();
  if (prefs.theatre) $("#playerModal").classList.add("theatre");
  updateFsBtn();
  // v35: a share is handled in every case — if we are signed out it waits for
  // the password and is saved the moment the login succeeds.
  render(); // v39: loading state from the first paint, never a black shell
  checkAuth().then(async (ok) => {
    if (ok) { await loadItems(); }
    applyLaunchShortcut();
  });
})();
