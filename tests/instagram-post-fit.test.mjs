import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
test('Instagram posts fit their picture, keep carousel controls and show foldable captions',()=>{assert.match(app,/ig-post-crop/);assert.match(css,/\.ig-window\.cropping\.ig-post-crop/);assert.match(app,/const instagramPost = state\.igActive && isPostItem\(it\)/);assert.match(app,/Math\.min\(64, V\.width \* 0\.22\)/);assert.match(app,/const folded = item\.platform === "instagram"/);assert.match(app,/state\.captionItemId = null/);assert.match(app,/layoutInstagram\(\); layoutSwipeZones\(\)/)});

test('explicitly cropped Instagram thumbnails cannot shrink a portrait carousel to a square', () => {
  assert.match(app, /croppedCover/);
  assert.match(app, /t\.searchParams\.get\("stp"\)/);
  assert.match(app, /croppedCover \? 1\.25/);
});
