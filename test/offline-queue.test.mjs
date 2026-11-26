import test from "node:test";
import assert from "node:assert/strict";
import {
  enqueueOfflineAction,
  getAllQueuedActions,
  flushOfflineQueue,
  MAX_QUEUE_ITEMS,
} from "../public/js/offline-queue.js";

/**
 * Minimal in-memory IndexedDB mock for verifying offline-queue.js in Node.
 */
function installMockIndexedDB() {
  let autoId = 1;
  const records = new Map();

  const makeStore = () => ({
    createIndex() {},
    count() {
      const req = { result: records.size, onsuccess: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    openCursor() {
      const firstKey = records.keys().next().value;
      const req = {
        result: firstKey !== undefined ? { delete: () => records.delete(firstKey) } : null,
        onsuccess: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    add(val) {
      const id = autoId++;
      records.set(id, { ...val, id });
      const req = { result: id, onsuccess: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    getAll() {
      const req = { result: [...records.values()], onsuccess: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
    delete(id) {
      records.delete(id);
      return {};
    },
  });

  globalThis.indexedDB = {
    open() {
      const db = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => makeStore(),
        transaction() {
          const tx = {
            objectStore: () => makeStore(),
            oncomplete: null,
            onerror: null,
          };
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
        close() {},
      };
      const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  return records;
}

test("enqueues offline check-ins and trail notes and flushes them in FIFO order", async () => {
  installMockIndexedDB();

  await enqueueOfflineAction("checkin", {});
  await enqueueOfflineAction("feedback", { text: "Junction 12 is muddy", redact: false });

  const queued = await getAllQueuedActions();
  assert.equal(queued.length, 2);
  assert.equal(queued[0].type, "checkin");
  assert.equal(queued[1].type, "feedback");

  // Simulate still being offline -> nothing should be lost
  const failFetch = async () => { throw new TypeError("Failed to fetch"); };
  const offlineRes = await flushOfflineQueue(failFetch);
  assert.equal(offlineRes.synced, 0);
  assert.equal(offlineRes.remaining, 2);

  // Simulate returning to parking lot signal -> both items flush in FIFO order
  const calls = [];
  const okFetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    if (url === "/api/checkin") {
      return { ok: true, status: 200, json: async () => ({ count: 425 }) };
    }
    return {
      ok: true,
      status: 201,
      json: async () => ({
        allowed: true,
        note: { text: "Junction 12 is muddy", timestamp: "2026-11-06T12:00:00Z", categories: ["trail_condition"] },
      }),
    };
  };

  const onlineRes = await flushOfflineQueue(okFetch);
  assert.equal(onlineRes.synced, 2);
  assert.equal(onlineRes.remaining, 0);
  assert.equal(onlineRes.lastCount, 425);
  assert.equal(onlineRes.syncedNotes.length, 1);
  assert.deepEqual(calls.map((c) => c.url), ["/api/checkin", "/api/feedback"]);
});

test("enforces MAX_QUEUE_ITEMS cap for memory safety", async () => {
  installMockIndexedDB();
  for (let i = 0; i < MAX_QUEUE_ITEMS + 5; i++) {
    await enqueueOfflineAction("checkin", { seq: i });
  }
  const all = await getAllQueuedActions();
  assert.equal(all.length, MAX_QUEUE_ITEMS);
  assert.equal(all[0].payload.seq, 5); // oldest 5 were evicted
});

test("attaches idempotency clientId and deduplicates concurrent flush calls", async () => {
  installMockIndexedDB();
  const item = await enqueueOfflineAction("feedback", { text: "Water station clean", clientId: "cid-fixed-123" });
  assert.equal(item.clientId, "cid-fixed-123");

  let fetchCalls = 0;
  const slowFetch = async (_url, opts) => {
    fetchCalls++;
    const body = JSON.parse(opts.body);
    assert.equal(body.clientId, "cid-fixed-123");
    await new Promise((r) => setTimeout(r, 20));
    return { ok: true, status: 201, json: async () => ({ allowed: true, note: { text: body.text } }) };
  };

  // Trigger two concurrent flush calls -> should share the same in-flight promise and only POST once
  const [res1, res2] = await Promise.all([flushOfflineQueue(slowFetch), flushOfflineQueue(slowFetch)]);
  assert.equal(fetchCalls, 1);
  assert.equal(res1.synced, 1);
  assert.equal(res2.synced, 1);
});


