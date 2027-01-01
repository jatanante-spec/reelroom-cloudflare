// v68: persistent close button, controls shown on open for every platform.
//
// Root causes fixed here:
// 1. syncFsChrome() refused to re-show controls on any render while the
//    shell was fs-idle, so a new item (swipe/next, Facebook fallback
//    re-render, source switch) opened with chrome already hidden.
// 2. swipeStep() pre-hid controls before stepping to the next item.
// 3. closePlayer() left the idle timer running, so it could fire shortly
//    into the next open and hide freshly shown controls early.
// 4. CSS idle rules set visibility:hidden on .fs-exit; the v66 override
//    restored only opacity/pointer-events, so the ✕ stayed invisible.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appjs = readFileSync(join(root, "public", "app.js"), "utf8");
const css = readFileSync(join(root, "public", "styles.css"), "utf8");

test("the app says v68", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("controls are shown on every big-view render, Facebook and Instagram alike", () => {
  // renderPlayer is the single render path for every platform/embed type,
  // and it always syncs the fullscreen chrome.
  const render = appjs.slice(appjs.indexOf("function renderPlayer(item)"), appjs.indexOf("function closePlayer"));
  assert.match(render, /syncFsChrome\(\);/);
  // syncFsChrome no longer suppresses the show while fs-idle.
  assert.doesNotMatch(appjs, /quietBigView\(\) && shell\.classList\.contains\("fs-idle"\)\)\) showFsControls/);
  assert.match(appjs, /if \(inFullscreen\(\) && state\.playerView === "big"\) \{ ensureFsChrome\(\); showFsControls\(\); syncFsMore\(\); \}/);
});

test("a fresh open clears idle/manual-hidden state before rendering", () => {
  const open = appjs.slice(appjs.indexOf("function openPlayer"), appjs.indexOf("function bestUrl"));
  assert.match(open, /state\.controlsHiddenByUser = false;/);
  assert.match(open, /shell\.classList\.remove\("details-view", "more-open", "fs-idle", "fs-manual-hidden"\);/);
  assert.match(open, /renderPlayer\(list\[idx\]\);/);
});

test("swipe/next opens the incoming item with controls shown", () => {
  assert.doesNotMatch(appjs, /if \(quietBigView\(\)\) hideFsControls\(true\); else showFsControls\(\);\s*stepPlayer/);
  assert.match(appjs, /showFsControls\(\); \/\/ v68: incoming item opens with controls shown\s*stepPlayer\(target - state\.playerIndex\);/);
});

test("no stale idle timer can hide controls early after close or a suppressed show", () => {
  const close = appjs.slice(appjs.indexOf("function closePlayer"), appjs.indexOf("function stepPlayer"));
  assert.match(close, /clearTimeout\(fsIdleTimer\); fsIdleTimer = null;/);
  assert.match(appjs, /if \(state\.controlsHiddenByUser && !force\) \{ clearTimeout\(fsIdleTimer\); fsIdleTimer = null; return; \}/);
});

test("other chrome still auto-hides on the 7s timer; manual hide still respected", () => {
  assert.match(appjs, /setTimeout\(hideFsControls, 7000\)/);
  assert.match(appjs, /shell\.classList\.add\("fs-idle"\);/);
  assert.match(css, /\.player-shell\.fs-idle:not\(\.counting\) \.fs-bar \{ opacity: 0; pointer-events: none; \}/);
});

test("close ✕ is exempt from auto-hide in every big-view state", () => {
  const block = css.slice(css.indexOf("v68 persistent close"), css.indexOf("v69"));
  assert.match(block, /\.player-shell\.pseudo-fs \.fs-exit,\s*\.player-shell:fullscreen \.fs-exit \{[^}]*visibility: visible !important;[^}]*opacity: \.92 !important;[^}]*pointer-events: auto !important;/s);
  // The exemption must come after the idle rules that hide the ✕.
  assert.ok(css.indexOf("v68 persistent close") > css.lastIndexOf("visibility: hidden"),
    "v68 close exemption must follow the visibility:hidden idle rules");
  // Display is not forced, so details view keeps its own close button.
  assert.doesNotMatch(block, /display:/);
});

test("tap-to-reveal still works after auto-hide", () => {
  // Tap on the exposed stage toggles chrome back on.
  assert.match(appjs, /if \(shellEl\.classList\.contains\("fs-idle"\)\) showFsControls\(true\); else hideFsControls\(true\);/);
  // Top/bottom edge strips reveal too.
  assert.match(appjs, /if \(\$\("#playerShell"\)\.classList\.contains\("fs-idle"\)\) showFsControls\(true\);/);
  // The ✕ itself still closes the player.
  assert.match(appjs, /on\("#fsExitBtn", closePlayer\);/);
});
