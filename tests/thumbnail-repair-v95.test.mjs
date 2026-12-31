import { test } from "node:test"; import assert from "node:assert/strict"; import { needsRefresh } from "../lib/metadata.mjs";
test("v95 missing thumb refresh",()=>{assert.equal(needsRefresh({platform:"tiktok",metadata_fetched_at:new Date().toISOString()}),true); assert.equal(needsRefresh({platform:"web",metadata_fetched_at:new Date().toISOString()}),true);});
