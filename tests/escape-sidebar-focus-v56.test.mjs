// v56 audit fixes: Escape closes the sort / ⋮ menus, and the closed
// mobile sidebar drawer is inert so it leaves the tab order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html");
const appjs = read("app.js");

// Slice one top-level function body out of app.js for order checks.
function fnBody(name, nextName) {
  const start = appjs.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const end = nextName ? appjs.indexOf(`function ${nextName}(`, start) : start + 2000;
  assert.ok(end > start, `missing ${nextName} after ${name}`);
  return appjs.slice(start, end);
}

test("the app says v56", () => assert.match(appjs, /const REELROOM_VERSION = "v100";/));

test("Escape closes the sort menu before anything else", () => {
  const esc = appjs.indexOf('if (e.key === "Escape" && (closeSortMenu() || closeMoreMenu())) return;');
  assert.ok(esc >= 0, "Escape handler does not close the dropdowns");
  // Innermost layer first: ahead of the drawer and the sheet/modal chain.
  assert.ok(esc < appjs.indexOf('sidebarOpen() && e.key === "Escape"'));
  assert.ok(esc < appjs.indexOf('if (!$("#cardSheet").hidden)'));
  assert.match(appjs, /function closeSortMenu\(\) \{ return closeDropdown\("#sortMenu", "#sortChip"\); \}/);
});

test("Escape closes the More menu, and its button reports expanded state", () => {
  assert.match(appjs, /function closeMoreMenu\(\) \{ return closeDropdown\("#moreMenu", "#moreBtn"\); \}/);
  assert.match(html, /id="moreBtn"[^>]*aria-haspopup="true"[^>]*aria-expanded="false"/);
  // Opening/closing via the button keeps aria-expanded in sync.
  assert.match(appjs, /menu\.hidden = !menu\.hidden;\s*e\.currentTarget\.setAttribute\("aria-expanded", String\(!menu\.hidden\)\);/);
});

test("closing a dropdown resets aria-expanded and returns focus to its button", () => {
  const body = fnBody("closeDropdown", "closeSortMenu");
  assert.match(body, /if \(!menu \|\| menu\.hidden\) return false;/);
  assert.match(body, /const focusInside = menu\.contains\(document\.activeElement\);/);
  assert.match(body, /menu\.hidden = true;/);
  assert.match(body, /btn\.setAttribute\("aria-expanded", "false"\);/);
  assert.match(body, /if \(focusInside\) btn\.focus\(\);/);
  assert.match(body, /return true;/);
});

test("closed mobile sidebar is inert and aria-hidden", () => {
  const body = fnBody("syncSidebarInert", "setSidebar");
  assert.match(body, /const hiddenDrawer = isMobileLayout\(\) && !sidebarOpen\(\);/);
  assert.match(body, /s\.inert = hiddenDrawer;/);
  assert.match(body, /s\.setAttribute\("aria-hidden", "true"\)/);
});

test("desktop sidebar and open drawer are never inert", () => {
  const body = fnBody("syncSidebarInert", "setSidebar");
  // inert only when BOTH mobile layout AND closed: desktop (not mobile)
  // and the open drawer (sidebarOpen) both leave hiddenDrawer false.
  assert.match(body, /isMobileLayout\(\) && !sidebarOpen\(\)/);
  assert.match(body, /else s\.removeAttribute\("aria-hidden"\);/);
  // setSidebar re-syncs before moving focus, so an opening drawer is
  // focusable when its first link is focused, and closing still returns
  // focus to the hamburger.
  const set = fnBody("setSidebar", "closeSidebar");
  assert.ok(set.indexOf("syncSidebarInert()") < set.indexOf("first.focus()"));
  assert.match(set, /btn\.focus\(\); \/\/ return focus to the hamburger/);
});

test("focus leaves the drawer before inert is applied", () => {
  const body = fnBody("syncSidebarInert", "setSidebar");
  assert.match(body, /hiddenDrawer && s\.contains\(document\.activeElement\)/);
  assert.ok(body.indexOf("btn.focus()") < body.indexOf("s.inert = hiddenDrawer"));
  assert.ok(body.indexOf("document.activeElement.blur()") < body.indexOf("s.inert = hiddenDrawer"));
});

test("inert state is set on load and across the 900px breakpoint", () => {
  assert.match(appjs, /syncSidebarInert\(\); \/\/ v56: correct inert state from first paint/);
  const resize = appjs.slice(appjs.indexOf("if (!isMobileLayout() && sidebarOpen()) closeSidebar();"));
  assert.match(resize.slice(0, 300), /syncSidebarInert\(\); \/\/ v56: crossing the 900px breakpoint/);
});
