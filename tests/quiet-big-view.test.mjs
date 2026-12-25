import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
test('ordinary big view hides top chrome and lets taps and keyboard reveal it',()=>{
 assert.match(app,/function quietBigView\(\) \{ return focusFullscreen\(\) \|\| \(pseudoFs\(\) && !tvEnabled\(\)\); \}/);
 assert.match(css,/body:not\(\.tv-mode\) \.player-shell\.pseudo-fs\.fs-idle:not\(\.counting\) \.fs-controls-toggle/);
 assert.match(css,/body:not\(\.tv-mode\) \.player-shell\.pseudo-fs\.fs-idle:not\(\.counting\) \.fs-shell-fullscreen/);
 // v68: swipe/next opens the incoming item with controls shown (they still
 // auto-hide when idle); it no longer pre-hides them in the quiet big view.
 assert.match(app,/showFsControls\(\); \/\/ v68: incoming item opens with controls shown\s*stepPlayer/);
 assert.match(app,/if \(!quietBigView\(\) \|\| state\.moreOpen/);
 assert.match(app,/quietBigView\(\) && \$\("#playerShell"\)\?\.classList\.contains\("fs-idle"\)/);
});
