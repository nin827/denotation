// Case-insensitive variant of fake-fs.js (as macOS, Windows, Google Drive and OneDrive treat names): "Notes" and "notes" are one entry.
// A stand-in for a File System Access directory handle (FileSystemDirectoryHandle) that also holds bytes, for the
// layout-2 tests. Files are stored as Uint8Array; text is UTF-8. Hooks let a test break things on purpose:
//   dir.hooks.beforeWrite(path, data) -> may throw (a failing disk) or return replacement data (a silent corruption)
//   dir.hooks.beforeRemove(path)      -> may throw
// Counters: dir.stats = { writes, bytesWritten, removes, reads }.
const err = (name) => Object.assign(new Error(name), { name });
const enc = new TextEncoder();
const dec = new TextDecoder();

export function fakeFs(name = "Vault") {
  const hooks = { beforeWrite: null, beforeRemove: null };
  const stats = { writes: 0, bytesWritten: 0, removes: 0, reads: 0, textWrites: 0 };
  const fileAt = (parent, n) => {
    const f = {
      kind: "file", name: n, data: new Uint8Array(0), parent,
      async getFile() {
        stats.reads++;
        const d = f.data;
        return { size: d.length, text: async () => dec.decode(d), arrayBuffer: async () => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) };
      },
      async createWritable() {
        const chunks = [];
        return {
          write: async (x) => void chunks.push(typeof x === "string" ? enc.encode(x) : new Uint8Array(x)),
          close: async () => {
            const total = chunks.reduce((n2, c) => n2 + c.length, 0);
            let data = new Uint8Array(total);
            let o = 0;
            for (const c of chunks) {
              data.set(c, o);
              o += c.length;
            }
            const path = pathOf(f);
            const r = hooks.beforeWrite?.(path, data);
            if (r instanceof Uint8Array) data = r;
            f.data = data;
            stats.writes++;
            stats.bytesWritten += data.length;
          }
        };
      }
    };
    return f;
  };
  const dirAt = (parent, n) => {
    const tree = new CIMap();
    const d = {
      kind: "directory", name: n, tree, parent,
      async getDirectoryHandle(nm, { create } = {}) {
        let e = tree.get(nm);
        if (!e) {
          if (!create) throw err("NotFoundError");
          tree.set(nm, (e = dirAt(d, nm)));
        }
        if (e.kind !== "directory") throw err("TypeMismatchError");
        return e;
      },
      async getFileHandle(nm, { create } = {}) {
        let e = tree.get(nm);
        if (!e) {
          if (!create) throw err("NotFoundError");
          tree.set(nm, (e = fileAt(d, nm)));
        }
        if (e.kind !== "file") throw err("TypeMismatchError");
        return e;
      },
      async removeEntry(nm) {
        const e = tree.get(nm);
        if (!e) throw err("NotFoundError");
        if (e.kind === "directory" && e.tree.size) throw err("InvalidModificationError");
        hooks.beforeRemove?.(`${pathOf(d)}${pathOf(d) ? "/" : ""}${nm}`);
        stats.removes++;
        tree.delete(nm);
      },
      async *entries() {
        for (const [k, v] of [...tree]) yield [k, v];
      },
      isSameEntry: async (o) => o === d
    };
    return d;
  };
  const pathOf = (node) => {
    const parts = [];
    for (let x = node; x?.parent; x = x.parent) parts.unshift(x.name);
    return parts.join("/");
  };
  const root = dirAt(null, name);
  const walk = (path, create) => {
    const parts = path.split("/");
    let at = root;
    for (const p of parts.slice(0, -1)) {
      let nx = at.tree.get(p);
      if (!nx) {
        if (!create) return [null, null];
        at.tree.set(p, (nx = dirAt(at, p)));
      }
      at = nx;
    }
    return [at, parts.at(-1)];
  };
  Object.assign(root, {
    hooks, stats,
    /** Put a text (or bytes) file at a path, creating folders. */
    put(path, data) {
      const [at, n] = walk(path, true);
      const f = fileAt(at, n);
      f.data = typeof data === "string" ? enc.encode(data) : new Uint8Array(data);
      at.tree.set(n, f);
    },
    read(path) {
      const [at, n] = walk(path, false);
      const f = at?.tree.get(n);
      return f?.kind === "file" ? dec.decode(f.data) : undefined;
    },
    readBytes(path) {
      const [at, n] = walk(path, false);
      const f = at?.tree.get(n);
      return f?.kind === "file" ? f.data : undefined;
    },
    exists(path) {
      const [at, n] = walk(path, false);
      return !!at?.tree.has(n);
    },
    /** Every file path (not folders), sorted. */
    files() {
      const out = [];
      const rec = (d, prefix) => {
        for (const [k, v] of d.tree) (v.kind === "directory" ? rec(v, `${prefix}${k}/`) : out.push(`${prefix}${k}`));
      };
      rec(root, "");
      return out.sort();
    },
    /** Folder paths, sorted. */
    dirs() {
      const out = [];
      const rec = (d, prefix) => {
        for (const [k, v] of d.tree) if (v.kind === "directory") {
          out.push(`${prefix}${k}`);
          rec(v, `${prefix}${k}/`);
        }
      };
      rec(root, "");
      return out.sort();
    },
    remove(path) {
      const [at, n] = walk(path, false);
      at?.tree.delete(n);
    }
  });
  return root;
}
class CIMap {
  constructor(){ this.m = new Map(); }
  get(k){ return this.m.get(k.toLowerCase())?.[1]; }
  has(k){ return this.m.has(k.toLowerCase()); }
  set(k,v){ const cur=this.m.get(k.toLowerCase()); this.m.set(k.toLowerCase(), [cur?cur[0]:k, v]); return this; }
  delete(k){ return this.m.delete(k.toLowerCase()); }
  get size(){ return this.m.size; }
  *[Symbol.iterator](){ for (const [n,v] of this.m.values()) yield [n,v]; }
}
