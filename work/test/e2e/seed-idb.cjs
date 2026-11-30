// Helpers to seed / read the app's browser copy directly in IndexedDB (db "denotation-data", store "records",
// key "<collection>:<id>", value = the JSON string). Runs inside the page (same origin as the app).
// seedIdb(page, { pages: [...], rows: [...] }): replaces every pages / rows / tombstones record. Call after the first
// load (the app has then created the db and set its migration marker); reload the page afterwards.
// readRecord(page, "pages", id) -> parsed record or null.
const DB = "denotation-data";

async function seedIdb(page, { pages = [], rows = [] }) {
  await page.evaluate(async ({ DB, pages, rows }) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(DB); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    await new Promise((res, rej) => {
      const t = db.transaction("records", "readwrite");
      const s = t.objectStore("records");
      // delete the old records first, then put the new ones (requests of one transaction run in order)
      s.getAllKeys().onsuccess = (e) => {
        for (const k of e.target.result) if (/^(pages|rows|tombstones):/.test(String(k))) s.delete(k);
        for (const p of pages) s.put(JSON.stringify(p), `pages:${p.id}`);
        for (const x of rows) s.put(JSON.stringify(x), `rows:${x.id}`);
      };
      t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
    db.close();
  }, { DB, pages, rows });
}

async function readRecord(page, col, id) {
  return page.evaluate(async ({ DB, key }) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(DB); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const raw = await new Promise((res, rej) => { const q = db.transaction("records").objectStore("records").get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    db.close();
    return raw == null ? null : JSON.parse(raw);
  }, { DB, key: `${col}:${id}` });
}

module.exports = { seedIdb, readRecord };
