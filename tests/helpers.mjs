// Shared test helpers.
// Minimal fake of the Cloudflare D1 binding API, covering exactly the four
// statements d1Adapter issues. Lets us test the real SQL path without a network.
export function fakeD1() {
  let row = null; // { data: string, version: number }
  const calls = [];
  return {
    prepare(sql) {
      const s = sql.replace(/\s+/g, " ").trim();
      let args = [];
      const api = {
        bind(...a) { args = a; return api; },
        async first() {
          calls.push(["first", s]);
          if (/canonical_url/i.test(s) && /^SELECT library\.version/i.test(s)) {
            if (!row) return null;
            const items = JSON.parse(row.data).items; const found = items.find(x => x.canonical_url === args[0]);
            return { version: row.version, item: found ? JSON.stringify(found) : null };
          }
          if (/^SELECT j\.value AS item/i.test(s)) {
            if (!row) return null;
            const items = JSON.parse(row.data).items; const index = items.findIndex(x => x.id === args[0]);
            return index < 0 ? null : { item: JSON.stringify(items[index]), item_index: index, version: row.version };
          }
          if (/^SELECT/i.test(s)) return row ? { data: row.data, version: row.version } : null;
          return null;
        },
        async run() {
          calls.push(["run", s]);
          if (/^CREATE TABLE/i.test(s)) return { meta: { changes: 0 } };
          if (/^INSERT OR IGNORE/i.test(s)) {
            if (row) return { meta: { changes: 0 } };
            row = { data: args[0], version: 1 };
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE .*SET data = json_remove/i.test(s)) {
            if (!row || row.version !== args[1]) return { meta: { changes: 0 } };
            const data = JSON.parse(row.data); data.items.splice(args[0], 1);
            row = { data: JSON.stringify(data), version: row.version + 1 };
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE .*SET data = json_insert/i.test(s)) {
            if (!row || row.version !== args[1]) return { meta: { changes: 0 } };
            const data = JSON.parse(row.data); data.items.push(JSON.parse(args[0]));
            row = { data: JSON.stringify(data), version: row.version + 1 };
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE .*SET data = json_set/i.test(s)) {
            if (!row || row.version !== args[2]) return { meta: { changes: 0 } };
            const data = JSON.parse(row.data); data.items[args[0]] = JSON.parse(args[1]);
            row = { data: JSON.stringify(data), version: row.version + 1 };
            return { meta: { changes: 1 } };
          }
          if (/^UPDATE/i.test(s)) {
            if (!row || row.version !== args[1]) return { meta: { changes: 0 } };
            row = { data: args[0], version: row.version + 1 };
            return { meta: { changes: 1 } };
          }
          throw new Error("fakeD1: unhandled SQL: " + s);
        },
      };
      return api;
    },
    _row: () => row,
    _calls: calls,
  };
}

