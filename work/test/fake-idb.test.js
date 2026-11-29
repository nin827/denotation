import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeIndexedDB } from './fixtures/fake-idb.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txP = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res('complete');
  tx.onabort = () => rej(tx.error ?? new Error('aborted'));
});
function openDb(idb, name, version, upgrade) {
  return new Promise((res, rej) => {
    const r = idb.open(name, version);
    r.onupgradeneeded = (e) => upgrade?.(r.result, e, r.transaction);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const withStore = (db) => { db.createObjectStore('s'); };

test('upgrade then success flow, async events, version rules', async () => {
  const fake = createFakeIndexedDB();
  const log = [];
  const r = fake.indexedDB.open('d', 1);
  assert.throws(() => r.result, { name: 'InvalidStateError' });
  assert.equal(r.readyState, 'pending');
  r.onupgradeneeded = (e) => {
    log.push(['upgrade', e.oldVersion, e.newVersion, r.transaction.mode]);
    r.result.createObjectStore('s');
    assert.throws(() => r.result.createObjectStore('s'), { name: 'ConstraintError' });
    r.transaction.oncomplete = () => log.push('tx-complete');
  };
  const db = await new Promise((res, rej) => { r.onsuccess = () => { log.push('success'); res(r.result); }; r.onerror = () => rej(r.error); });
  assert.deepEqual(log, [['upgrade', 0, 1, 'versionchange'], 'tx-complete', 'success']);
  assert.equal(db.name, 'd');
  assert.equal(db.version, 1);
  assert.ok(db.objectStoreNames.contains('s'));
  assert.equal(db.objectStoreNames.length, 1);
  assert.deepEqual([...db.objectStoreNames], ['s']);
  assert.throws(() => db.transaction('nope'), { name: 'NotFoundError' });
  db.close();
  assert.throws(() => db.transaction('s'), { name: 'InvalidStateError' });

  // same version: no upgrade; lower version: VersionError; higher: upgrade with old=1
  let upgraded = false;
  const db2 = await openDb(fake.indexedDB, 'd', 1, () => { upgraded = true; });
  assert.equal(upgraded, false);
  db2.close();
  const db3 = await openDb(fake.indexedDB, 'd', 3, (d, e) => { assert.equal(e.oldVersion, 1); assert.equal(e.newVersion, 3); d.createObjectStore('t'); });
  assert.deepEqual([...db3.objectStoreNames], ['s', 't']);
  db3.close();
  await assert.rejects(openDb(fake.indexedDB, 'd', 2), (e) => e.name === 'VersionError');
  assert.ok(fake.databases.has('d'));
  assert.deepEqual(fake.errors, []);
});

test('put/get/getAll/getAllKeys/range/count/delete/clear, clones, key ordering', async () => {
  const { indexedDB, IDBKeyRange } = createFakeIndexedDB();
  const db = await openDb(indexedDB, 'd', 1, withStore);
  const obj = { a: 1, nested: { b: 2 } };
  let tx = db.transaction('s', 'readwrite');
  let s = tx.objectStore('s');
  s.put(obj, 'k2');
  s.put('v-one', 'k1');
  s.put('v-3', 'k3');
  s.put('num', 5);
  s.put('num2', 10);
  assert.equal(await reqP(s.add('x', 'k9')), 'k9');
  const dup = s.add('y', 'k9');
  dup.onerror = (e) => e.preventDefault();
  await txP(tx);
  obj.a = 99; // later mutation must not leak
  assert.equal(dup.error.name, 'ConstraintError');

  tx = db.transaction('s');
  s = tx.objectStore('s');
  const got = await reqP(s.get('k2'));
  assert.deepEqual(got, { a: 1, nested: { b: 2 } });
  got.a = 7; // returned copy must not leak either
  assert.deepEqual(await reqP(s.get('k2')), { a: 1, nested: { b: 2 } });
  assert.equal(await reqP(s.get('missing')), undefined);
  assert.deepEqual(await reqP(s.getAllKeys()), [5, 10, 'k1', 'k2', 'k3', 'k9']);
  assert.deepEqual(await reqP(s.getAll(IDBKeyRange.bound('k1', 'k3'))), ['v-one', { a: 1, nested: { b: 2 } }, 'v-3']);
  assert.deepEqual(await reqP(s.getAllKeys(IDBKeyRange.bound('k1', 'k3', true, true))), ['k2']);
  assert.deepEqual(await reqP(s.getAllKeys(IDBKeyRange.lowerBound('k3'))), ['k3', 'k9']);
  assert.deepEqual(await reqP(s.getAllKeys(IDBKeyRange.upperBound('k1', true))), [5, 10]);
  assert.deepEqual(await reqP(s.getAllKeys(IDBKeyRange.only('k2'))), ['k2']);
  assert.deepEqual(await reqP(s.getAllKeys(undefined, 2)), [5, 10]);
  assert.equal(await reqP(s.count()), 6);
  assert.equal(await reqP(s.count(IDBKeyRange.bound(1, 7))), 1);
  assert.throws(() => s.put('x', 'k'), { name: 'ReadOnlyError' });
  assert.throws(() => s.delete('k'), { name: 'ReadOnlyError' });
  assert.throws(() => s.clear(), { name: 'ReadOnlyError' });
  assert.ok(IDBKeyRange.bound('a', 'c').includes('b'));
  assert.ok(!IDBKeyRange.bound('a', 'c', true).includes('a'));
  await txP(tx);

  tx = db.transaction('s', 'readwrite');
  s = tx.objectStore('s');
  s.delete('k1');
  s.delete(IDBKeyRange.bound(5, 10));
  assert.deepEqual(await reqP(s.getAllKeys()), ['k2', 'k3', 'k9']);
  s.clear();
  assert.equal(await reqP(s.count()), 0);
  await txP(tx);
  tx = db.transaction('s');
  assert.equal(await reqP(tx.objectStore('s').count()), 0);
});

test('quota exceeded aborts the whole transaction atomically', async () => {
  const fake = createFakeIndexedDB({ quotaBytes: 40 });
  const db = await openDb(fake.indexedDB, 'd', 1, withStore);
  let tx = db.transaction('s', 'readwrite');
  const log = [];
  tx.onerror = (e) => log.push(['tx-error', e.target.error.name]);
  tx.onabort = () => log.push('abort');
  const s = tx.objectStore('s');
  s.put('xx', 'a'); // 2 + 4 = 6 bytes
  const big = s.put('x'.repeat(100), 'b');
  big.onerror = () => log.push(['req-error', big.error.name]);
  await sleep(30);
  assert.deepEqual(log, [['req-error', 'QuotaExceededError'], ['tx-error', 'QuotaExceededError'], 'abort']);
  assert.equal(tx.error.name, 'QuotaExceededError');
  assert.equal(fake.usedBytes(), 0);
  tx = db.transaction('s');
  assert.equal(await reqP(tx.objectStore('s').get('a')), undefined);
  assert.equal(await reqP(tx.objectStore('s').count()), 0);

  // a committed small write counts toward the quota; raising the quota lets a retry succeed
  tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put('x'.repeat(10), 'a');
  await txP(tx);
  assert.equal(fake.usedBytes(), 22);
  fake.setQuota(1000);
  tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put('x'.repeat(100), 'b');
  await txP(tx);
  assert.equal(fake.usedBytes(), 22 + 202);
});

test('TransactionInactiveError once the creating task has ended', async () => {
  const { indexedDB } = createFakeIndexedDB();
  const db = await openDb(indexedDB, 'd', 1, withStore);
  const tx = db.transaction('s', 'readwrite');
  const s = tx.objectStore('s');
  s.put(1, 'sync1'); // synchronous issuing is fine
  s.put(2, 'sync2');
  await Promise.resolve(); // microtasks are still the same task
  s.put(3, 'micro');
  await new Promise((r) => setTimeout(r, 0));
  assert.throws(() => s.put(4, 'late'), { name: 'TransactionInactiveError' });
  assert.throws(() => s.get('x'), { name: 'TransactionInactiveError' });
  await txP(tx);
  assert.throws(() => tx.objectStore('s'), { name: 'InvalidStateError' });
  const t2 = db.transaction('s');
  assert.deepEqual(await reqP(t2.objectStore('s').getAllKeys()), ['micro', 'sync1', 'sync2']);

  // commit(): no further requests
  const t3 = db.transaction('s', 'readwrite');
  const s3 = t3.objectStore('s');
  s3.put(1, 'c');
  t3.commit();
  assert.throws(() => s3.put(2, 'd'), { name: 'TransactionInactiveError' });
  await txP(t3);
});

test('requests issued inside onsuccess (and after awaiting a request) keep the transaction alive', async () => {
  const { indexedDB } = createFakeIndexedDB();
  const db = await openDb(indexedDB, 'd', 1, withStore);
  const tx = db.transaction('s', 'readwrite');
  const s = tx.objectStore('s');
  const order = [];
  s.put('one', 'a').onsuccess = () => {
    order.push('put-a');
    s.put('two', 'b').onsuccess = () => {
      order.push('put-b');
      s.get('a').onsuccess = (e) => order.push('get-a:' + e.target.result);
    };
  };
  await txP(tx);
  assert.deepEqual(order, ['put-a', 'put-b', 'get-a:one']);

  const t2 = db.transaction('s', 'readwrite');
  const s2 = t2.objectStore('s');
  const a = await reqP(s2.get('a'));
  await reqP(s2.put(a + '!', 'a')); // issued from a promise continuation of a success callback
  const b = await reqP(s2.get('b'));
  await reqP(s2.put(b + '!', 'b'));
  await txP(t2);
  const t3 = db.transaction('s');
  assert.deepEqual(await reqP(t3.objectStore('s').getAll()), ['one!', 'two!']);
});

test('readwrite transactions run strictly in creation order', async () => {
  const { indexedDB } = createFakeIndexedDB();
  const db = await openDb(indexedDB, 'd', 1, withStore);
  const log = [];
  const t1 = db.transaction('s', 'readwrite');
  const t2 = db.transaction('s', 'readwrite');
  const t3 = db.transaction('s'); // readonly, created after both: sees their effects
  t1.oncomplete = () => log.push('t1-complete');
  t2.oncomplete = () => log.push('t2-complete');
  t3.oncomplete = () => log.push('t3-complete');
  const s1 = t1.objectStore('s');
  const s2 = t2.objectStore('s');
  const s3 = t3.objectStore('s');
  s2.get('k').onsuccess = (e) => log.push('t2-get:' + e.target.result);
  s3.get('k').onsuccess = (e) => log.push('t3-get:' + e.target.result);
  s1.put(1, 'k').onsuccess = () => {
    log.push('t1-put1');
    s1.put(2, 'k').onsuccess = () => log.push('t1-put2');
  };
  s2.put(3, 'k').onsuccess = () => log.push('t2-put');
  await sleep(50);
  assert.deepEqual(log, ['t1-put1', 't1-put2', 't1-complete', 't2-get:2', 't2-put', 't2-complete', 't3-get:3', 't3-complete']);
});

test('abort() rolls back; handlers that throw abort the transaction', async () => {
  const fake = createFakeIndexedDB();
  const db = await openDb(fake.indexedDB, 'd', 1, withStore);
  let tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put(1, 'a');
  tx.abort();
  assert.throws(() => tx.abort(), { name: 'InvalidStateError' });
  await assert.rejects(txP(tx), () => true);
  tx = db.transaction('s');
  assert.equal(await reqP(tx.objectStore('s').count()), 0);

  tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put(1, 'a').onsuccess = () => { throw new Error('boom'); };
  await assert.rejects(txP(tx), (e) => e.name === 'AbortError');
  assert.equal(fake.errors.length, 1);
  tx = db.transaction('s');
  assert.equal(await reqP(tx.objectStore('s').count()), 0);
});

test('versionchange and blocked on deleteDatabase / upgrade, success after close', async () => {
  const fake = createFakeIndexedDB();
  const log = [];
  const db = await openDb(fake.indexedDB, 'd', 1, withStore);
  db.onversionchange = (e) => log.push(['vc-prop', e.oldVersion, e.newVersion]);
  db.addEventListener('versionchange', (e) => log.push(['vc-listener', e.type]));

  const del = fake.indexedDB.deleteDatabase('d');
  del.onblocked = () => log.push('blocked');
  let deleted = false;
  const delDone = new Promise((res) => { del.onsuccess = () => { deleted = true; log.push('deleted'); res(); }; });
  await sleep(30);
  assert.deepEqual(log, [['vc-prop', 1, null], ['vc-listener', 'versionchange'], 'blocked']);
  assert.equal(deleted, false);
  assert.ok(fake.databases.has('d'));
  db.close();
  await delDone;
  assert.deepEqual(log.at(-1), 'deleted');
  assert.ok(!fake.databases.has('d'));

  // a connection that closes itself in onversionchange never blocks
  log.length = 0;
  const db2 = await openDb(fake.indexedDB, 'd', 1, withStore);
  db2.onversionchange = () => db2.close();
  const del2 = fake.indexedDB.deleteDatabase('d');
  del2.onblocked = () => log.push('blocked');
  await new Promise((res) => { del2.onsuccess = res; });
  assert.deepEqual(log, []);

  // blocked upgrade proceeds once the old connection closes
  const db3 = await openDb(fake.indexedDB, 'd', 1, withStore);
  const up = fake.indexedDB.open('d', 2);
  up.onblocked = (e) => log.push(['up-blocked', e.oldVersion, e.newVersion]);
  up.onupgradeneeded = () => log.push('upgrade');
  const upDone = new Promise((res) => { up.onsuccess = () => { log.push('up-success'); res(); }; });
  await sleep(30);
  assert.deepEqual(log, [['up-blocked', 1, 2]]);
  db3.close();
  await upDone;
  assert.deepEqual(log.slice(1), ['upgrade', 'up-success']);
  assert.equal(up.result.version, 2);
});

test('failNext injects a request error (abort unless prevented), one-shot', async () => {
  const fake = createFakeIndexedDB();
  const db = await openDb(fake.indexedDB, 'd', 1, withStore);
  const seen = [];
  fake.failNext((info) => { seen.push(info); return info.op === 'put' && info.key === 'b' ? 'DataError' : null; });

  let tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put('a', 'a');
  tx.objectStore('s').put('b', 'b');
  await assert.rejects(txP(tx), (e) => e.name === 'DataError');
  assert.deepEqual(seen.map((i) => [i.op, i.storeName, i.key, i.value]), [['put', 's', 'a', 'a'], ['put', 's', 'b', 'b']]);
  tx = db.transaction('s');
  assert.equal(await reqP(tx.objectStore('s').count()), 0); // 'a' rolled back too

  // the hook was one-shot: it is gone now
  tx = db.transaction('s', 'readwrite');
  tx.objectStore('s').put('b', 'b');
  await txP(tx);

  // preventDefault on the request error keeps the transaction alive
  const boom = new Error('disk on fire');
  fake.failNext(({ op }) => (op === 'put' ? boom : null));
  tx = db.transaction('s', 'readwrite');
  const bad = tx.objectStore('s').put('c', 'c');
  bad.onerror = (e) => e.preventDefault();
  tx.objectStore('s').put('d', 'd');
  await txP(tx);
  assert.equal(bad.error, boom);
  tx = db.transaction('s');
  assert.deepEqual(await reqP(tx.objectStore('s').getAllKeys()), ['b', 'd']);
});
