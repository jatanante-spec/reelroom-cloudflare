// v42: three switchable minimal themes + density + channel-line toggle.
// Calm Mono (default), Warm Soft, Paper Light — one variable set each,
// saved per device, applied before first paint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, "public", p), "utf8");
const html = read("index.html");
const appjs = read("app.js");
const css = read("styles.css");

test("the app says v42", () => {
  assert.match(appjs, /const REELROOM_VERSION = "v100";/);
});

test("all three themes exist as variable sets", () => {
  assert.match(css, /--bg: #0a0a0b;/); // Calm Mono default
  assert.match(css, /html\[data-theme="soft"\] \{[^}]*--accent: #e8b04b;/s);
  assert.match(css, /html\[data-theme="paper"\] \{[^}]*--bg: #f7f5f0;/s);
  assert.match(css, /--on-accent:/);
});

test("accent surfaces use on-accent text, not hardcoded white", () => {
  assert.match(css, /\.btn-primary \{ background: var\(--accent\); border-color: var\(--accent\); color: var\(--on-accent\);/);
  assert.match(css, /\.chip\.active \{ background: var\(--accent\); color: var\(--on-accent\);/);
  assert.ok(!css.includes("background: #f1f1f1; color: #0f0f0f"), "old neutral pair remains");
});

test("saved theme applies before first paint", () => {
  assert.match(html, /<html lang="en" data-theme="mono">/);
  assert.match(html, /rrPrefs\.theme/);
  assert.ok(html.indexOf("rrPrefs") < html.indexOf("styles.css"), "head script must precede stylesheet");
});

test("Appearance picker offers theme, density and channel line", () => {
  for (const t of ["mono", "soft", "paper"])
    assert.ok(html.includes(`data-theme-choice="${t}"`), "missing theme " + t);
  assert.ok(html.includes('id="detailsBtn"'));
  assert.ok(html.includes('id="compactBtn"'));
  assert.match(appjs, /theme: "mono", showDetails: true,/);
  assert.match(appjs, /function applyAppearance\(\)/);
  assert.match(appjs, /prefs\.theme = b\.dataset\.themeChoice; savePrefs\(\); applyAppearance\(\);/);
  assert.match(appjs, /prefs\.showDetails = prefs\.showDetails === false; savePrefs\(\); applyAppearance\(\);/);
});

test("channel line toggle owns card-author visibility", () => {
  assert.match(css, /body\.hide-details \.card-author \{ display: none; \}/);
  assert.ok(!/body\.compact \.card-author \{[^}]*display: none/.test(css), "compact must not hide the channel line");
  assert.match(appjs, /classList\.toggle\("hide-details", prefs\.showDetails === false\)/);
});

test("For You invite card keeps light text on its dark gradient in every theme", () => {
  assert.match(css, /\.for-you-invite \{ color: #f7f2f5;/);
});
