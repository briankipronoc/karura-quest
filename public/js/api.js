import { enqueueOfflineAction } from "./offline-queue.js";

async function call(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  return { res, body };
}
const post = (url, data) => call(url, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data ?? {}),
});

export async function stats() {
  const { res, body } = await call("/api/stats");
  if (!res.ok) throw new Error("stats");
  return body;
}

/**
 * Posts a daily check-in. If the user is in a cellular dead zone, queues the
 * check-in in IndexedDB (`sync_queue`) for automatic background sync.
 */
export async function checkin() {
  try {
    const { res, body } = await post("/api/checkin");
    if (!res.ok) throw new Error(body.error || "checkin");
    return { queued: false, ...body };
  } catch (err) {
    // Only queue on network/fetch failures, not HTTP 429 rate-limits
    if (err instanceof TypeError || !navigator.onLine) {
      await enqueueOfflineAction("checkin", {});
      return { queued: true, count: null };
    }
    throw err;
  }
}

/**
 * Posts a trail note. If offline in the forest, stores the note in IndexedDB
 * so it flushes when the user returns to signal at the parking lot.
 */
export async function feedback(text, redact) {
  try {
    const { res, body } = await post("/api/feedback", { text, redact });
    if (res.ok) return { ok: true, queued: false, ...body };
    return { ok: false, queued: false, reason: body.reason || body.error || "Something went wrong." };
  } catch {
    await enqueueOfflineAction("feedback", { text, redact });
    return {
      ok: true,
      queued: true,
      status: "QUEUED_OFFLINE",
      reason: "Saved offline. We'll post it as soon as your signal is back.",
      note: {
        text,
        timestamp: new Date().toISOString(),
        categories: ["queued_offline"],
        isCritique: false,
      },
    };
  }
}
