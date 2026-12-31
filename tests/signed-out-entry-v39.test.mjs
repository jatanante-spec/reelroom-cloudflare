// v39: no guest mode, and the library area is never a blank black shell.
// Signed out used to reveal a never-rendered black area: startup only
// rendered after a successful auth check, the empty state started hidden,
// and tapping the backdrop dismissed even the sign-in dialog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html");
const appjs = read("app.js");

test("the app says v39", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("loading, signed-out and load-error states exist in the page", () => {
  assert.match(html, /id="loadingState" role="status"/);
  assert.match(html, /Loading your library/);
  assert.match(html, /id="signedOutState" hidden/);
  assert.match(html, /Sign in to see your saved videos/);
  assert.match(html, /id="signedOutBtn"/);
  assert.match(html, /id="loadErrorState" hidden/);
  assert.match(html, /id="retryLoadBtn"/);
});

test("startup renders before the auth check settles", () => {
  const boot = appjs.slice(appjs.lastIndexOf("render(); // v39"));
  assert.match(boot.slice(0, 300), /checkAuth\(\)\.then/);
});

test("signed-out startup renders the signed-out state, not black", () => {
  const fn = appjs.slice(appjs.indexOf("async function checkAuth()"));
  assert.match(fn.slice(0, 900), /state\.loading = false;\s+render\(\);/);
  assert.match(fn.slice(0, 900), /showLogin\(\);\s+return false;/);
});

test("render shows exactly one placeholder state and hides the library signed out", () => {
  const fn = appjs.slice(appjs.indexOf("function render() {"));
  assert.match(fn.slice(0, 2600), /const list = signedOut \? \[\] : filtered\(\);/);
  assert.match(fn.slice(0, 2600), /\$\("#loadingState"\)\.hidden =/);
  assert.match(fn.slice(0, 2600), /\$\("#signedOutState"\)\.hidden = !signedOut;/);
  assert.match(fn.slice(0, 2600), /\$\("#loadErrorState"\)\.hidden =/);
  assert.match(fn.slice(0, 2600), /\$\("#emptyState"\)\.hidden = signedOut \|\| state\.loading/);
});

test("a failed first load renders an error state instead of staying blank", () => {
  const fn = appjs.slice(appjs.indexOf("async function loadItems(opts = {})"));
  assert.match(fn.slice(0, 1900), /state\.loadError = e\.message/);
  assert.match(fn.slice(0, 1900), /finally \{[\s\S]*state\.loading = false;\s+render\(\);/);
});

test("sign-in cannot be dismissed by backdrop, Back or Backspace", () => {
  assert.match(appjs, /e\.target === m && m\.id !== "loginModal"/);
  assert.match(appjs, /if \(m === "loginModal"\) \{/);
  assert.match(appjs, /if \(gm === "loginModal"\) return;/);
  assert.match(appjs, /if \(guarded !== "loginModal"\) document\.getElementById\(guarded\)\.hidden = true;/);
});

test("signed-out menu hides Sign out and Clear demo collection", () => {
  assert.match(appjs, /\$\("#logoutBtn"\)\.hidden = !me\.required \|\| !me\.authenticated;/);
  assert.match(appjs, /clearDemo\.hidden = signedOut;/);
});

test("signed-out and retry buttons are wired", () => {
  assert.match(appjs, /\$\("#signedOutBtn"\)\.addEventListener\("click", showLogin\);/);
  assert.match(appjs, /\$\("#retryLoadBtn"\)\.addEventListener\("click", \(\) => loadItems\(\)\);/);
});
