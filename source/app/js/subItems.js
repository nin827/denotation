// Sub-items (like Notion): a database can nest rows under other rows. `db.subItems = { colId }` names a relation column
// of the same database (limit 1) that holds each row's parent; the sub-items of a row are the rows that point at it.
// Pure: the table view (ui/dbView.js) draws the tree, the database menu (ui/dbPageMenu.js) turns it on or off.
import { newId } from "./ids.js";
import { uniqueName } from "./columnNames.js";

/** A column that can hold the parent: a relation to this same database. */
export const isParentColumn = (db, c) => !!c && c.type === "relation" && c.config?.target === db.id;

/** The parent column when sub-items are on (and its column still fits), else null. */
export function subItemsColumn(db) {
  const id = db?.subItems?.colId;
  const c = id ? db.columns?.find((x) => x.id === id) : null;
  return isParentColumn(db, c) ? c : null;
}

/**
 * Turn sub-items on: reuse a relation-to-self column named parent_item (or the one given), else add one
 * ("Parent item", limit 1). Returns { col, added }. Changes `db` in place; the caller saves it.
 */
export function enableSubItems(db, colId = null) {
  let col = colId ? db.columns.find((c) => c.id === colId && isParentColumn(db, c)) : null;
  col ??= db.columns.find((c) => isParentColumn(db, c) && /^parent_item$/i.test(c.name ?? ""));
  let added = false;
  if (!col) {
    const taken = new Set(db.columns.map((c) => String(c.name ?? "").toLowerCase()));
    col = { id: newId(), name: uniqueName("parent_item", taken), label: "Parent item", type: "relation", config: { target: db.id, limit: 1 } };
    db.columns.push(col);
    added = true;
  }
  db.subItems = { colId: col.id };
  return { col, added };
}
/** Turn sub-items off. The parent column and its values stay (nothing is dropped). */
export function disableSubItems(db) {
  delete db.subItems;
}

const parentOf = (row, colId) => {
  const v = row?.values?.[colId];
  const id = Array.isArray(v) ? v[0] : typeof v === "string" ? v : null;
  return typeof id === "string" && id ? id : null;
};
export { parentOf };

/**
 * Rows in tree order: each row, then its sub-items (in the order they come in `rows`), depth first. A row whose parent is
 * not in `rows` (filtered out, deleted, or none) starts at the top. Loops (A under B under A) are broken: such a row is
 * shown once, at the top. Rows under a folded row (`folded` holds row ids) are left out.
 * Returns [{ row, depth, kids }] where kids = how many sub-items the row has in `rows`.
 */
export function nestRows(rows, colId, folded = new Set()) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kids = new Map();
  const parentInSet = (r) => {
    const p = parentOf(r, colId);
    return !!p && byId.has(p);
  };
  // a row in a loop: the loop's first row (in `rows` order) becomes its root
  const loopRoot = new Set();
  for (const r of rows) {
    const seen = [];
    let cur = r;
    while (cur && !seen.includes(cur.id)) {
      seen.push(cur.id);
      const p = parentOf(cur, colId);
      cur = p ? byId.get(p) : null;
    }
    if (cur) {
      const ring = seen.slice(seen.indexOf(cur.id));
      const first = rows.find((x) => ring.includes(x.id));
      loopRoot.add(first.id);
    }
  }
  const roots = rows.filter((r) => loopRoot.has(r.id) || !parentInSet(r));
  for (const r of rows) {
    if (loopRoot.has(r.id)) continue;
    const p = parentOf(r, colId);
    if (p && byId.has(p)) (kids.get(p) ?? kids.set(p, []).get(p)).push(r);
  }
  const out = [];
  const done = new Set();
  const visit = (r, depth) => {
    if (done.has(r.id)) return;
    done.add(r.id);
    const k = kids.get(r.id) ?? [];
    out.push({ row: r, depth, kids: k.length });
    if (folded.has(r.id)) {
      // still mark the hidden ones as placed
      const stack = [...k];
      while (stack.length) {
        const x = stack.pop();
        if (done.has(x.id)) continue;
        done.add(x.id);
        stack.push(...(kids.get(x.id) ?? []));
      }
      return;
    }
    for (const c of k) visit(c, depth + 1);
  };
  for (const r of roots) visit(r, 0);
  for (const r of rows) if (!done.has(r.id)) visit(r, 0); // anything left over (should not happen) still shows
  return out;
}

/** Would making `parentId` the parent of `childId` create a loop? (`rows` = every row of the database.) */
export function wouldLoop(rows, colId, childId, parentId) {
  if (!parentId) return false;
  if (parentId === childId) return true;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set();
  let p = parentId;
  while (p && !seen.has(p)) {
    if (p === childId) return true;
    seen.add(p);
    p = parentOf(byId.get(p), colId);
  }
  return false;
}
