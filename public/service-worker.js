/**
 * Karura Quest – Offline-First Service Worker (`public/service-worker.js`)
 *
 * Strategy:
 *   1. Pre-caches the entire smooth-vector Canvas engine, UI, and `karura-markers.json` on install.
 *   2. Uses Cache-First for all static shell assets (HTML, CSS, JS modules, JSON map data, icons).
 *   3. Uses Network-First (with Cache fallback) for `GET /api/stats`.
 *   4. Flushes the `IndexedDB` (`karura_offline_db` -> `sync_queue`) on Background Sync
 *      (`karura-offline-sync`) or when notified via `postMessage({ type: "FLUSH_OFFLINE_QUEUE" })`.
 */

const CACHE_VERSION = "karura-quest-v36";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const API_CACHE = `${CACHE_VERSION}-api`;

const DB_NAME = "karura_offline_db";
const DB_VERSION = 1;
const STORE_NAME = "sync_queue";
const SYNC_TAG = "karura-offline-sync";
const SYNC_LOCK_NAME = "karura_offline_sync_lock";

async function withSyncLock(fn) {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(SYNC_LOCK_NAME, { mode: "exclusive" }, fn);
  }
  return fn();
}

const PRECACHE_ASSETS = [
  "/",
  "/index.html",
  "/app.js",
  "/tailwind.css",
  "/styles.css",
  "/manifest.json",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon-180.png",
  "/icons/icon-maskable-512.png",
  "/karura-markers.json",
  "/js/main.js",
  "/js/config.js",
  "/js/state.js",
  "/js/world.js",
  "/js/game.js",
  "/js/renderer.js",
  "/js/input.js",
  "/js/ui.js",
  "/js/api.js",
  "/js/dom.js",
  "/js/geo.js",
  "/js/locator.js",
  "/js/session.js",
  "/js/net.js",
  "/js/lobby.js",
  "/js/squad.js",
  "/js/offline-queue.js",
  "/js/vector-nav.js",
  "/js/steps.js",
  "/js/photo.js",
  "/js/tag.js",
  "/js/trail-utils.js",
  "/js/walk-session.js",
  "/js/walk-history.js",
  "/js/motion.js",
  "/js/fallback-map.js",
];

// 1. Install: pre-cache all static shell & map assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

// 2. Activate: prune old cache versions to keep memory/storage clean
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== API_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// 3. Fetch: Cache-First for static assets, Network-First with cache fallback for GET /api/stats
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Bypass Socket.io polling/websocket transport; client `net.js` handles offline mode gracefully
  if (url.pathname.startsWith("/socket.io/")) {
    event.respondWith(
      fetch(request).catch(
        () => new Response("// socket.io offline stub", { headers: { "Content-Type": "text/javascript" } }),
      ),
    );
    return;
  }

  // GET /api/stats -> Network-First, falling back to last cached snapshot when in forest dead zones
  if (url.pathname === "/api/stats") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(API_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return (
            cached ||
            new Response(JSON.stringify({ count: 0, notes: [], offline: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          );
        }),
    );
    return;
  }

  // Core SPA Shell (/index.html, /, /app.js) -> Network-First when online so updates
  // apply immediately, falling back to pre-cached shell in forest dead zones.
  if (
    request.mode === "navigate" ||
    url.pathname === "/" ||
    url.pathname === "/index.html" ||
    url.pathname === "/app.js" ||
    url.pathname === "/styles.css"
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        try {
          const fresh = await fetch(request);
          if (fresh.ok) cache.put(request, fresh.clone());
          return fresh;
        } catch {
          const cached = await cache.match(request, { ignoreSearch: true });
          if (cached) return cached;
          const fallback = await cache.match("/index.html");
          return fallback || new Response("Offline", { status: 503 });
        }
      })(),
    );
    return;
  }

  // Static Assets -> Cache-First Strategy
  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // Ignore query parameters (like ?room=CHUI) when matching navigation/static assets
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;

      try {
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone());
        return res;
      } catch {
        return new Response("Offline", { status: 503 });
      }
    })(),
  );
});

// 4. IndexedDB Queue Helpers inside Service Worker
function openDB() {
  return new Promise((resolve, reject) => {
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
    req.onerror = () => reject(req.error);
  });
}

async function readAllQueued() {
  const db = await openDB();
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

async function deleteQueued(id) {
  const db = await openDB();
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

let swFlushing = null;

async function flushQueueFromServiceWorker() {
  if (swFlushing) return swFlushing;

  swFlushing = withSyncLock(async () => {
    const items = await readAllQueued();
    if (!items.length) return { synced: 0, lastCount: null, syncedNotes: [] };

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
        const res = await fetch(endpoint, {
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
          await deleteQueued(item.id);
          synced++;
        } else if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          await deleteQueued(item.id);
        } else {
          throw new Error(`Transient HTTP ${res.status}`);
        }
      } catch (err) {
        // Re-throw so Background Sync knows to retry when signal stabilizes
        throw err;
      }
    }

    if (synced > 0) {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({
          type: "OFFLINE_SYNC_COMPLETE",
          synced,
          lastCount,
          syncedNotes,
        });
      }
    }

    return { synced, lastCount, syncedNotes };
  }).finally(() => {
    swFlushing = null;
  });

  return swFlushing;
}

// 5. Background Sync & Client Message Triggers
self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(flushQueueFromServiceWorker());
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "FLUSH_OFFLINE_QUEUE") {
    event.waitUntil(flushQueueFromServiceWorker().catch(() => {}));
  }
});

