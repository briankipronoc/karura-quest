/**
 * Karura Quest – IndexedDB Offline Sync Queue (`public/js/offline-queue.js`)
 *
 * Stores check-ins ("I Visited Today") and anonymous Trail Notes when the user
 * is inside a Karura Forest cellular dead zone. Automatically flushes in FIFO
 * order via Service Worker Background Sync (`karura-offline-sync`) or the
 * browser's `online` event when returning to the parking lot.
 */

export const DB_NAME = "karura_offline_db";
export const DB_VERSION = 1;
export const STORE_NAME = "sync_queue";
export const SYNC_TAG = "karura-offline-sync";
export const SYNC_LOCK_NAME = "karura_offline_sync_lock";
export const MAX_QUEUE_ITEMS = 100; // Hard cap to guarantee bounded storage/memory

/**
 * Generates a collision-resistant idempotency key (`clientId`) so retried
 * requests after a mid-flight network drop are never double-counted by the server.
 * @returns {string}
 */
export function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `kq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Runs an async task under an exclusive cross-realm Web Lock (`navigator.locks`)
 * when supported so the Window thread and Service Worker thread never flush the
 * same IndexedDB items concurrently when signal returns.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withSyncLock(fn) {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(SYNC_LOCK_NAME, { mode: "exclusive" }, fn);
  }
  return fn();
}

/**
 * Opens the IndexedDB database, creating the `sync_queue` store if needed.
 * Automatically closes the handle on `versionchange` so upgrades never block.
 * @returns {Promise<IDBDatabase>}
 */
export function openQueueDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB is not available in this environment."));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
        store.createIndex("by_created", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB."));
  });
}

/**
 * Enqueues an offline action (`"checkin"` or `"feedback"`) into IndexedDB and
 * schedules a Service Worker Background Sync if supported.
 *
 * @param {"checkin" | "feedback"} type
 * @param {object} payload - e.g. `{}` for checkin or `{ text, redact }` for feedback
 * @returns {Promise<{ id: number, type: string, payload: object, createdAt: string }>}
 */
export async function enqueueOfflineAction(type, payload = {}) {
  const db = await openQueueDB();
  try {
    const clientId = payload.clientId || createClientId();
    const normalizedPayload = { ...payload, clientId };
    const entry = {
      type,
      clientId,
      payload: normalizedPayload,
      createdAt: new Date().toISOString(),
    };

    const id = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);

      // Enforce MAX_QUEUE_ITEMS cap: evict oldest item if full
      const countReq = store.count();
      countReq.onsuccess = () => {
        if (countReq.result >= MAX_QUEUE_ITEMS) {
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) cursor.delete();
          };
        }
      };

      const addReq = store.add(entry);
      let newId = -1;
      addReq.onsuccess = () => { newId = addReq.result; };
      tx.oncomplete = () => resolve(newId);
      tx.onerror = () => reject(tx.error || new Error("IndexedDB write failed."));
    });

    // Request Service Worker Background Sync if available (Chromium/Android)
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => reg.sync?.register(SYNC_TAG))
        .catch(() => { /* Background Sync unsupported or denied; online listener will flush */ });
    }

    return { id, ...entry };
  } finally {
    db.close();
  }
}

/**
 * Reads all queued offline items in FIFO order.
 * @returns {Promise<Array<{ id: number, type: "checkin"|"feedback", payload: object, createdAt: string }>>}
 */
export async function getAllQueuedActions() {
  const db = await openQueueDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Removes a single processed item by its IndexedDB key.
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function removeQueuedAction(id) {
  const db = await openQueueDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

let flushingPromise = null;

/**
 * Flushes all queued actions in IndexedDB to the backend server in FIFO order.
 * - Network errors or 5xx responses stop the flush and keep remaining items queued.
 * - 2xx responses (and permanent 422 validation rejections) remove the item from the queue.
 *
 * @param {typeof fetch} [fetchImpl=fetch]
 * @returns {Promise<{ synced: number, remaining: number, lastCount: number|null, syncedNotes: Array<object> }>}
 */
export function flushOfflineQueue(fetchImpl = globalThis.fetch) {
  if (flushingPromise) return flushingPromise;

  flushingPromise = withSyncLock(async () => {
    const items = await getAllQueuedActions();
    let synced = 0;
    let lastCount = null;
    const syncedNotes = [];

    for (const item of items) {
      const endpoint = item.type === "checkin" ? "/api/checkin" : "/api/feedback";
      const bodyPayload = {
        ...(item.payload ?? {}),
        clientId: item.clientId || item.payload?.clientId || `kq-item-${item.id}`,
      };
      try {
        const res = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyPayload),
        });

        if (res.ok) {
          const body = await res.json().catch(() => ({}));
          if (item.type === "checkin" && typeof body.count === "number") {
            lastCount = body.count;
          } else if (item.type === "feedback" && body.note) {
            syncedNotes.push(body.note);
          }
          await removeQueuedAction(item.id);
          synced++;
        } else if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          // Permanent client/moderation rejection (e.g. 422 profanity): discard so queue doesn't jam
          await removeQueuedAction(item.id);
        } else {
          // 429 rate-limit or 5xx server error: keep in IndexedDB and retry later
          break;
        }
      } catch {
        // Still offline: abort loop and leave remaining entries in IndexedDB
        break;
      }
    }

    const remaining = (await getAllQueuedActions()).length;
    return { synced, remaining, lastCount, syncedNotes };
  }).finally(() => {
    flushingPromise = null;
  });

  return flushingPromise;
}

/**
 * Registers the Service Worker and wires up online/SW-message listeners so queued
 * check-ins and trail notes flush automatically on both Android and iOS.
 *
 * @param {{ signal?: AbortSignal, onFlushed?: (result: { synced: number, lastCount: number|null, syncedNotes: Array<object> }) => void }} [opts]
 */
export function initOfflineSync({ signal, onFlushed } = {}) {
  if (typeof window === "undefined") return;
  const o = signal ? { signal } : undefined;

  const triggerFlush = async () => {
    try {
      const result = await flushOfflineQueue();
      if (result.synced > 0) onFlushed?.(result);
    } catch { /* ignore when IDB unavailable */ }
  };

  window.addEventListener("online", () => {
    // Ask Service Worker to flush first; also run client-side flush as fallback (e.g. iOS Safari)
    navigator.serviceWorker?.controller?.postMessage({ type: "FLUSH_OFFLINE_QUEUE" });
    triggerFlush();
  }, o);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch(() => {});

    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "OFFLINE_SYNC_COMPLETE" && event.data.synced > 0) {
        onFlushed?.(event.data);
      }
    }, o);
  }

  // If we booted back online with leftover items from a previous forest trip, flush now
  if (navigator.onLine) triggerFlush();
}

