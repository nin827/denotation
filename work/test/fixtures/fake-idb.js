// Minimal in-memory IndexedDB shim for node:test. Spec-accurate subset, built to FAIL where real IndexedDB fails:
// transactions auto-commit once their creating task ends (TransactionInactiveError afterwards), writes are atomic
// (rollback on abort / quota), transactions on one database run strictly in creation order, events are async.
// Indexes: createIndex(name, keyPath) on out-of-line-key stores, index(name).getAll / getAllKeys / count over plain-object values
// (an entry whose value has no valid key at keyPath is not in the index). Not supported: cursors, store keyPath / autoIncrement, array/date keys.

export function domError(name, message = name) {
  if (typeof DOMException === 'function') return new DOMException(message, name);
  const e = new Error(message);
  e.name = name;
  return e;
}

const isKey = (k) => typeof k === 'string' || (typeof k === 'number' && !Number.isNaN(k));
function assertKey(k) {
  if (!isKey(k)) throw domError('DataError', 'The parameter is not a valid key.');
  return k;
}
const cmp = (a, b) => {
  const ta = typeof a, tb = typeof b;
  if (ta !== tb) return ta === 'number' ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

class FakeKeyRange {
  constructor(lower, upper, lowerOpen, upperOpen) {
    this.lower = lower; this.upper = upper; this.lowerOpen = lowerOpen; this.upperOpen = upperOpen;
  }
  static bound(lower, upper, lowerOpen = false, upperOpen = false) {
    assertKey(lower); assertKey(upper);
    const c = cmp(lower, upper);
    if (c > 0 || (c === 0 && (lowerOpen || upperOpen))) throw domError('DataError', 'The lower key is greater than the upper key.');
    return new FakeKeyRange(lower, upper, !!lowerOpen, !!upperOpen);
  }
  static lowerBound(lower, open = false) { return new FakeKeyRange(assertKey(lower), undefined, !!open, true); }
  static upperBound(upper, open = false) { return new FakeKeyRange(undefined, assertKey(upper), true, !!open); }
  static only(key) { assertKey(key); return new FakeKeyRange(key, key, false, false); }
  includes(key) {
    assertKey(key);
    if (this.lower !== undefined) { const c = cmp(key, this.lower); if (c < 0 || (c === 0 && this.lowerOpen)) return false; }
    if (this.upper !== undefined) { const c = cmp(key, this.upper); if (c > 0 || (c === 0 && this.upperOpen)) return false; }
    return true;
  }
}

function valueBytes(v) {
  if (typeof v === 'string') return v.length * 2;
  try { return (JSON.stringify(v) ?? '').length * 2; } catch { return 0; }
}
const entryBytes = (k, v) => String(k).length * 2 + valueBytes(v);
const mapBytes = (m) => { let n = 0; for (const [k, v] of m) n += entryBytes(k, v); return n; };
const mapsBytes = (stores) => { let n = 0; for (const m of stores.values()) n += mapBytes(m); return n; };
const stringList = (arr) => Object.assign([...arr].sort(cmp), {
  contains(n) { return this.includes(n); },
  item(i) { return this[i] ?? null; },
});

class FakeEvent {
  constructor(type, target, extra) {
    this.type = type; this.target = target; this.currentTarget = null;
    this.defaultPrevented = false; this.cancelBubble = false;
    if (extra) Object.assign(this, extra);
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.cancelBubble = true; }
}

class Target {
  constructor() { this._listeners = new Map(); }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const l = this._listeners.get(type);
    if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
  }
  _fireHere(ev) {
    ev.currentTarget = this;
    const h = this['on' + ev.type];
    if (typeof h === 'function') h.call(this, ev);
    for (const fn of [...(this._listeners.get(ev.type) || [])]) {
      if (typeof fn === 'function') fn.call(this, ev); else fn.handleEvent(ev);
    }
  }
}

class FakeRequest extends Target {
  constructor(source = null, transaction = null) {
    super();
    this._state = 'pending'; this._result = undefined; this._error = null;
    this.source = source; this.transaction = transaction;
    this.onsuccess = null; this.onerror = null;
  }
  get readyState() { return this._state; }
  get result() {
    if (this._state !== 'done') throw domError('InvalidStateError', 'The request has not finished.');
    return this._result;
  }
  get error() {
    if (this._state !== 'done') throw domError('InvalidStateError', 'The request has not finished.');
    return this._error;
  }
}
class OpenRequest extends FakeRequest {
  constructor() { super(null, null); this.onupgradeneeded = null; this.onblocked = null; }
}

export function createFakeIndexedDB({ quotaBytes = Infinity } = {}) {
  let quota = quotaBytes;
  let committed = 0;
  const databases = new Map();
  const hooks = [];
  const errors = []; // exceptions thrown by user handlers (a real browser reports them to the console)
  const chains = new Map();
  const later = (fn) => setImmediate(fn);
  const tick = () => new Promise((r) => setImmediate(r));

  const safeFire = (target, ev) => { try { target._fireHere(ev); } catch (e) { errors.push(e); } };
  const dispatchPath = (ev, path) => { for (const t of path) { if (ev.cancelBubble) break; t._fireHere(ev); } };
  const safeDispatchPath = (ev, path) => { try { dispatchPath(ev, path); } catch (e) { errors.push(e); } };
  const chain = (name, fn) => {
    const prev = chains.get(name) ?? Promise.resolve();
    const p = prev.then(fn).catch((e) => { errors.push(e); });
    chains.set(name, p);
    return p;
  };
  const newState = (name) => ({ name, version: 0, stores: new Map(), indexes: new Map(), connections: new Set(), queue: [], waiters: [] });
  const flushWaiters = (state) => { if (state.connections.size === 0) state.waiters.splice(0).forEach((f) => f()); };

  // ---- transaction queue (one transaction at a time per database, in creation order) ----
  function enqueue(tx) { tx.state.queue.push(tx); startNext(tx.state); }
  function startNext(state) {
    const head = state.queue[0];
    if (head && !head.started && !head.finished) start(head);
  }
  function dequeue(tx) {
    const q = tx.state.queue;
    const i = q.indexOf(tx);
    if (i >= 0) q.splice(i, 1);
    startNext(tx.state);
  }
  function start(tx) {
    tx.started = true;
    const state = tx.state;
    if (tx.mode === 'versionchange') {
      tx.work = new Map([...state.stores].map(([n, m]) => [n, new Map(m)]));
      tx.oldVersion = state.version;
      state.version = tx.newVersion;
      if (!databases.has(state.name)) databases.set(state.name, state);
      tx.taskEnded = false;
      setTimeout(() => { tx.taskEnded = true; pump(tx); }, 0);
      tx.cbDepth++;
      try {
        tx.openRequest._fireHere(new FakeEvent('upgradeneeded', tx.openRequest, { oldVersion: tx.oldVersion, newVersion: tx.newVersion }));
      } catch (e) {
        errors.push(e);
        abortTx(tx, domError('AbortError', 'The upgrade handler threw.'));
      } finally { tx.cbDepth--; }
    } else {
      tx.work = new Map();
      for (const n of tx.scope) tx.work.set(n, new Map(state.stores.get(n) ?? []));
    }
    pump(tx);
  }
  function pump(tx) {
    if (!tx.started || tx.finished || tx.busy || tx.commitScheduled) return;
    if (tx.pending.length) { tx.busy = true; later(() => runRequest(tx)); return; }
    if (tx.cbDepth === 0 && (tx.taskEnded || tx.committing)) {
      tx.commitScheduled = true;
      later(() => finishCommit(tx));
    }
  }
  function finishCommit(tx) {
    if (tx.finished) return;
    if (tx.pending.length || tx.cbDepth) { tx.commitScheduled = false; pump(tx); return; }
    tx.finished = true;
    const state = tx.state;
    if (tx.mode === 'versionchange') { state.stores = tx.work; tx.db.vc = null; }
    else for (const [n, m] of tx.work) state.stores.set(n, m);
    committed += tx.delta;
    safeFire(tx, new FakeEvent('complete', tx));
    dequeue(tx);
    tx.settle?.('complete');
  }
  function abortTx(tx, error) {
    if (tx.finished) return;
    tx.finished = true;
    tx._error = error ?? null;
    later(() => {
      for (const r of tx.pending.splice(0)) {
        r._state = 'done'; r._error = domError('AbortError', 'The transaction was aborted.');
        safeDispatchPath(new FakeEvent('error', r), [r, tx, tx.db]);
      }
      if (tx.mode === 'versionchange') {
        const state = tx.state;
        if (tx.started) {
          state.version = tx.oldVersion;
          if (tx.oldVersion === 0) databases.delete(state.name);
        }
        tx.db.vc = null;
        tx.db.closed = true;
        state.connections.delete(tx.db);
        flushWaiters(state);
      }
      safeDispatchPath(new FakeEvent('abort', tx), [tx, tx.db]);
      dequeue(tx);
      tx.settle?.('abort');
    });
  }

  function runRequest(tx) {
    if (tx.finished) return;
    const req = tx.pending.shift();
    let result; let err = null;
    try { result = execOp(tx, req.op); } catch (e) { err = e; }
    req._state = 'done';
    if (err) { req._error = err; req._result = undefined; } else req._result = result;
    const ev = new FakeEvent(err ? 'error' : 'success', req);
    let threw = null;
    tx.cbDepth++;
    try { if (err) dispatchPath(ev, [req, tx, tx.db]); else req._fireHere(ev); }
    catch (e) { threw = e; errors.push(e); }
    if (threw) { tx.cbDepth--; tx.busy = false; abortTx(tx, domError('AbortError', 'A request handler threw.')); return; }
    if (err && !ev.defaultPrevented) { tx.cbDepth--; tx.busy = false; abortTx(tx, err); return; }
    // Microtasks queued by the handler (promise continuations) still count as inside the callback, as in browsers.
    setImmediate(() => { tx.cbDepth--; tx.busy = false; pump(tx); });
  }

  function keysIn(map, range) {
    const ks = [...map.keys()].sort(cmp);
    return range ? ks.filter((k) => range.includes(k)) : ks;
  }
  function execOp(tx, op) {
    for (let i = 0; i < hooks.length; i++) {
      const r = hooks[i]({ op: op.type, storeName: op.store, key: op.rawKey, value: op.value });
      if (r instanceof Error || typeof r === 'string') {
        hooks.splice(i, 1);
        throw typeof r === 'string' ? domError(r) : r;
      }
    }
    const map = tx.work.get(op.store);
    switch (op.type) {
      case 'get': {
        const ks = keysIn(map, op.range);
        return ks.length ? structuredClone(map.get(ks[0])) : undefined;
      }
      case 'put': case 'add': {
        const exists = map.has(op.key);
        if (op.type === 'add' && exists) throw domError('ConstraintError', 'Key already exists in the object store.');
        const d = entryBytes(op.key, op.value) - (exists ? entryBytes(op.key, map.get(op.key)) : 0);
        if (committed + tx.delta + d > quota) throw domError('QuotaExceededError', 'The quota has been exceeded.');
        tx.delta += d;
        map.set(op.key, op.value);
        return op.key;
      }
      case 'delete': {
        for (const k of keysIn(map, op.range)) { tx.delta -= entryBytes(k, map.get(k)); map.delete(k); }
        return undefined;
      }
      case 'clear': tx.delta -= mapBytes(map); map.clear(); return undefined;
      case 'count': return keysIn(map, op.range).length;
      case 'getAll': return keysIn(map, op.range).slice(0, op.count || undefined).map((k) => structuredClone(map.get(k)));
      case 'getAllKeys': return keysIn(map, op.range).slice(0, op.count || undefined);
      case 'idx': {
        const kp = tx.state.indexes.get(op.store)?.get(op.index);
        if (kp === undefined) throw domError('NotFoundError', `Index "${op.index}" does not exist.`);
        const hits = [];
        for (const [pk, v] of map) {
          const ik = v && typeof v === 'object' ? v[kp] : undefined;
          if (!isKey(ik) || (op.range && !op.range.includes(ik))) continue;
          hits.push([ik, pk, v]);
        }
        hits.sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));
        const list = hits.slice(0, op.count || undefined);
        if (op.what === 'count') return hits.length;
        return list.map((h) => (op.what === 'keys' ? h[1] : structuredClone(h[2])));
      }
      default: throw domError('NotSupportedError', op.type);
    }
  }
  function issue(tx, store, op) {
    const req = new FakeRequest(store, tx);
    req.op = op;
    tx.pending.push(req);
    pump(tx);
    return req;
  }
  function toRange(arg, required) {
    if (arg === undefined || arg === null) {
      if (required) throw domError('DataError', 'A key or key range is required.');
      return null;
    }
    return arg instanceof FakeKeyRange ? arg : FakeKeyRange.only(arg);
  }

  // ---- classes needing the shared closure ----
  class FakeObjectStore {
    constructor(tx, name) {
      this.transaction = tx; this.name = name;
      this.keyPath = null; this.autoIncrement = false; this.indexNames = stringList([]);
    }
    _pre(write) {
      const tx = this.transaction;
      if (tx.mode === 'versionchange' && !tx.work?.has(this.name)) throw domError('InvalidStateError', 'The object store has been deleted.');
      if (!tx.isActive) throw domError('TransactionInactiveError', 'The transaction is not active.');
      if (write && tx.mode === 'readonly') throw domError('ReadOnlyError', 'The transaction is read-only.');
      return tx;
    }
    _op(type, extra) { return issue(this.transaction, this, { type, store: this.name, ...extra }); }
    _write(type, value, key) {
      this._pre(true);
      if (key === undefined) throw domError('DataError', 'An out-of-line key is required.');
      assertKey(key);
      return this._op(type, { key, rawKey: key, value: structuredClone(value) });
    }
    get(key) { this._pre(false); return this._op('get', { rawKey: key, range: toRange(key, true) }); }
    put(value, key) { return this._write('put', value, key); }
    add(value, key) { return this._write('add', value, key); }
    delete(key) { this._pre(true); return this._op('delete', { rawKey: key, range: toRange(key, true) }); }
    clear() { this._pre(true); return this._op('clear', {}); }
    count(range) { this._pre(false); return this._op('count', { rawKey: range, range: toRange(range, false) }); }
    getAll(range, count) { this._pre(false); return this._op('getAll', { rawKey: range, range: toRange(range, false), count }); }
    getAllKeys(range, count) { this._pre(false); return this._op('getAllKeys', { rawKey: range, range: toRange(range, false), count }); }
    createIndex(name, keyPath) {
      const tx = this.transaction;
      if (tx.mode !== 'versionchange') throw domError('InvalidStateError', 'Indexes can only be created in a version change transaction.');
      if (typeof keyPath !== 'string') throw domError('NotSupportedError', 'Only string key paths are supported by the fake.');
      const defs = tx.state.indexes.get(this.name) ?? tx.state.indexes.set(this.name, new Map()).get(this.name);
      if (defs.has(name)) throw domError('ConstraintError', `Index "${name}" already exists.`);
      defs.set(name, keyPath);
      this.indexNames = stringList([...defs.keys()]);
      return this.index(name);
    }
    index(name) {
      const store = this;
      if (!store.transaction.state.indexes.get(store.name)?.has(name)) throw domError('NotFoundError', `Index "${name}" does not exist.`);
      const q = (what, range, count) => { store._pre(false); return store._op('idx', { index: name, what, rawKey: range, range: toRange(range, false), count }); };
      return { name, objectStore: store, getAll: (r, c) => q('values', r, c), getAllKeys: (r, c) => q('keys', r, c), count: (r) => q('count', r) };
    }
  }

  class Tx extends Target {
    constructor(conn, scope, mode) {
      super();
      this.db = conn; this.mode = mode;
      this.oncomplete = null; this.onerror = null; this.onabort = null;
      this._error = null;
      this.state = conn._state; this.scope = scope;
      this.pending = []; this.work = null; this.delta = 0; this.stores = new Map();
      this.started = false; this.finished = false; this.committing = false; this.commitScheduled = false;
      this.busy = false; this.cbDepth = 0; this.taskEnded = false; this.settle = null;
      // The creating task is over once this timer fires (the creator's own microtasks still count as the same task).
      if (mode !== 'versionchange') setTimeout(() => { this.taskEnded = true; pump(this); }, 0);
    }
    get error() { return this._error; }
    get objectStoreNames() { return stringList(this.mode === 'versionchange' && this.work ? this.work.keys() : this.scope); }
    get isActive() { return !this.finished && !this.committing && (this.cbDepth > 0 || !this.taskEnded); }
    objectStore(name) {
      if (this.finished) throw domError('InvalidStateError', 'The transaction has finished.');
      const inScope = this.mode === 'versionchange' ? !!this.work?.has(name) : this.scope.has(name);
      if (!inScope) throw domError('NotFoundError', `Object store "${name}" is not in the transaction scope.`);
      if (!this.stores.has(name)) this.stores.set(name, new FakeObjectStore(this, name));
      return this.stores.get(name);
    }
    abort() {
      if (this.finished || this.committing) throw domError('InvalidStateError', 'The transaction is already committing or finished.');
      abortTx(this, null);
    }
    commit() {
      if (!this.isActive) throw domError('InvalidStateError', 'The transaction is not active.');
      this.committing = true;
      pump(this);
    }
  }

  class Connection extends Target {
    constructor(state, version) {
      super();
      this.name = state.name; this.version = version;
      this._state = state; this.closed = false; this.vc = null;
      this.onversionchange = null; this.onclose = null; this.onabort = null; this.onerror = null;
    }
    get objectStoreNames() {
      const vc = this.vc;
      return stringList(vc && !vc.finished && vc.work ? vc.work.keys() : this._state.stores.keys());
    }
    transaction(storeNames, mode = 'readonly') {
      if (this.closed) throw domError('InvalidStateError', 'The database connection is closing.');
      if (this.vc && !this.vc.finished) throw domError('InvalidStateError', 'A version change transaction is running.');
      if (mode !== 'readonly' && mode !== 'readwrite') throw new TypeError(`Invalid transaction mode: ${mode}`);
      const names = typeof storeNames === 'string' ? [storeNames] : [...storeNames];
      if (!names.length) throw domError('InvalidAccessError', 'The storeNames parameter is empty.');
      const have = this.objectStoreNames;
      for (const n of names) if (!have.contains(n)) throw domError('NotFoundError', `Object store "${n}" does not exist.`);
      const tx = new Tx(this, new Set(names), mode);
      enqueue(tx);
      return tx;
    }
    createObjectStore(name, opts) {
      const vc = this.vc;
      if (!vc || vc.finished || !vc.started) throw domError('InvalidStateError', 'Not inside a version change transaction.');
      if (!vc.isActive) throw domError('TransactionInactiveError', 'The transaction is not active.');
      if (vc.work.has(name)) throw domError('ConstraintError', `Object store "${name}" already exists.`);
      if (opts && (opts.keyPath != null || opts.autoIncrement)) throw domError('NotSupportedError', 'keyPath / autoIncrement are not supported by the fake.');
      vc.work.set(name, new Map());
      return vc.objectStore(name);
    }
    deleteObjectStore(name) {
      const vc = this.vc;
      if (!vc || vc.finished || !vc.started) throw domError('InvalidStateError', 'Not inside a version change transaction.');
      if (!vc.isActive) throw domError('TransactionInactiveError', 'The transaction is not active.');
      if (!vc.work.has(name)) throw domError('NotFoundError', `Object store "${name}" does not exist.`);
      vc.delta -= mapBytes(vc.work.get(name));
      vc.work.delete(name);
      vc.stores.delete(name);
    }
    close() {
      this.closed = true;
      this._state.connections.delete(this);
      flushWaiters(this._state);
    }
    _versionChange(oldVersion, newVersion) {
      if (this.closed) return;
      safeFire(this, new FakeEvent('versionchange', this, { oldVersion, newVersion }));
    }
  }

  // ---- open / delete ----
  function failRequest(req, err) {
    req._state = 'done'; req._result = undefined; req._error = err;
    safeFire(req, new FakeEvent('error', req));
  }
  async function closeOthers(state, req, oldVersion, newVersion) {
    for (const c of [...state.connections]) c._versionChange(oldVersion, newVersion);
    if (state.connections.size) {
      safeFire(req, new FakeEvent('blocked', req, { oldVersion, newVersion }));
      if (state.connections.size) await new Promise((res) => state.waiters.push(res));
    }
  }
  async function openFlow(req, name, version) {
    await tick();
    let state = databases.get(name);
    const cur = state ? state.version : 0;
    const want = version === undefined ? (state ? cur : 1) : version;
    if (want < cur) return failRequest(req, domError('VersionError', `The requested version (${want}) is less than the existing version (${cur}).`));
    if (!state) state = newState(name);
    const upgrade = want > cur;
    if (upgrade) await closeOthers(state, req, cur, want);
    const conn = new Connection(state, want);
    state.connections.add(conn);
    req._result = conn; req._state = 'done';
    if (!upgrade) { safeFire(req, new FakeEvent('success', req)); return undefined; }
    const vc = new Tx(conn, new Set(), 'versionchange');
    vc.newVersion = want; vc.openRequest = req; conn.vc = vc; req.transaction = vc;
    const outcome = new Promise((res) => { vc.settle = res; });
    enqueue(vc);
    const r = await outcome;
    await tick();
    if (r === 'abort' || conn.closed) {
      conn.close();
      failRequest(req, vc._error ?? domError('AbortError', 'The connection was closed during the upgrade.'));
    } else safeFire(req, new FakeEvent('success', req));
    return undefined;
  }
  async function deleteFlow(req, name) {
    await tick();
    const state = databases.get(name);
    const oldVersion = state ? state.version : 0;
    if (state) {
      await closeOthers(state, req, oldVersion, null);
      while (state.queue.length) await tick();
      databases.delete(name);
      committed -= mapsBytes(state.stores);
    }
    req._state = 'done'; req._result = undefined;
    safeFire(req, new FakeEvent('success', req, { oldVersion, newVersion: null }));
  }

  const indexedDB = {
    open(name, version) {
      name = String(name);
      if (version !== undefined && (!Number.isInteger(version) || version < 1)) throw new TypeError('The version must be a positive integer.');
      const req = new OpenRequest();
      chain(name, () => openFlow(req, name, version));
      return req;
    },
    deleteDatabase(name) {
      name = String(name);
      const req = new OpenRequest();
      chain(name, () => deleteFlow(req, name));
      return req;
    },
    databases() { return Promise.resolve([...databases.values()].map((s) => ({ name: s.name, version: s.version }))); },
    cmp(a, b) { return cmp(assertKey(a), assertKey(b)); },
  };

  return {
    indexedDB,
    IDBKeyRange: FakeKeyRange,
    databases,
    errors,
    failNext(fn) { hooks.push(fn); },
    setQuota(bytes) { quota = bytes; },
    usedBytes() { return committed; },
  };
}
