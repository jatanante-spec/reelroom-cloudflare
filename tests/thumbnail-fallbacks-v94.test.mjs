import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { fileURLToPath } from "node:url"; import { dirname, join } from "node:path";
const root=join(dirname(fileURLToPath(import.meta.url)),".."); const m=readFileSync(join(root,"lib","metadata.mjs"),"utf8");
test("v94 fallbacks",()=>{assert.match(m,/v94: website thumbnails/); assert.match(m,/s2\/favicons/);});
