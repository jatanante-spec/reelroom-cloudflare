import { test } from "node:test"; import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { fileURLToPath } from "node:url"; import { dirname, join } from "node:path";
const root=join(dirname(fileURLToPath(import.meta.url)),".."); const css=readFileSync(join(root,"public","styles.css"),"utf8");
test("v92 shelf fade",()=>{assert.match(css,/v92 shelf edge fade/);});
