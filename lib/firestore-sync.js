"use strict";
const crypto = require("crypto");
const fs = require("fs");

const FIRESTORE_SCOPE = "https://www.googleapis.com/auth/datastore";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function parseServiceAccount(raw) {
  if (!raw) return null;
  if (typeof raw === "object" && raw.project_id && raw.client_email && raw.private_key) {
    return raw;
  }
  const str = String(raw).trim();
  if (!str) return null;
  let jsonText = str;
  if (!str.startsWith("{")) {
    if (fs.existsSync(str)) {
      jsonText = fs.readFileSync(str, "utf8");
    } else {
      try {
        const decoded = Buffer.from(str, "base64").toString("utf8");
        if (decoded.trim().startsWith("{")) jsonText = decoded;
      } catch {}
    }
  }
  const parsed = JSON.parse(jsonText);
  if (!parsed?.project_id || !parsed?.client_email || !parsed?.private_key) {
    throw new Error("Service account JSON must contain project_id, client_email, and private_key");
  }
  return parsed;
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(v) {
  if (!v || "nullValue" in v) return null;
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  return null;
}

function encodeFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return { fields };
}

function decodeDocument(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function createSignedJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: FIRESTORE_SCOPE,
      aud: TOKEN_ENDPOINT,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${claims}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  const signature = base64Url(signer.sign(sa.private_key));
  return `${unsigned}.${signature}`;
}

/**
 * Optional Firestore mirror & startup hydrator backed by service-account REST API.
 * Remains cleanly disabled when FIREBASE_SERVICE_ACCOUNT is unset.
 */
function createFirestoreSync({
  serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT,
  fetchFn = globalThis.fetch,
} = {}) {
  let sa = null;
  try {
    sa = parseServiceAccount(serviceAccount);
  } catch (err) {
    console.warn("[Firestore] Invalid FIREBASE_SERVICE_ACCOUNT:", err.message);
  }

  if (!sa || typeof fetchFn !== "function") {
    return {
      enabled: false,
      projectId: null,
      async hydrateSqlite() { return { checkins: 0, notes: 0 }; },
      async syncCheckin() {},
      async syncNote() {},
      async syncReactions() {},
      async syncResolve() {},
    };
  }

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/databases/(default)/documents`;
  let cachedToken = null;
  let tokenExpiresAtMs = 0;

  async function getAccessToken() {
    if (cachedToken && Date.now() < tokenExpiresAtMs - 60000) return cachedToken;
    const assertion = createSignedJwt(sa);
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString();
    const res = await fetchFn(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!res.ok) throw new Error(`OAuth token error (${res.status})`);
    const data = await res.json();
    cachedToken = data.access_token;
    tokenExpiresAtMs = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return cachedToken;
  }

  async function patchDoc(collection, docId, data, updateFields = null) {
    try {
      const token = await getAccessToken();
      let url = `${baseUrl}/${encodeURIComponent(collection)}/${encodeURIComponent(String(docId))}`;
      if (Array.isArray(updateFields) && updateFields.length) {
        const mask = updateFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join("&");
        url += `?${mask}`;
      }
      const res = await fetchFn(url, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(encodeFields(data)),
      });
      if (!res.ok) {
        console.warn(`[Firestore] PATCH ${collection}/${docId} failed (${res.status})`);
      }
    } catch (err) {
      console.warn(`[Firestore] Sync warning (${collection}/${docId}):`, err.message);
    }
  }

  async function listCollection(collection, pageSize = 100) {
    const token = await getAccessToken();
    const url = `${baseUrl}/${encodeURIComponent(collection)}?pageSize=${pageSize}`;
    const res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`LIST ${collection} failed (${res.status})`);
    const data = await res.json();
    return Array.isArray(data.documents) ? data.documents : [];
  }

  async function hydrateSqlite(db) {
    let checkins = 0;
    let notes = 0;
    try {
      const dayDocs = await listCollection("karura_daily_checkins", 60);
      const upsertDay = db.prepare(`
        INSERT INTO daily_checkins (day, count) VALUES (?, ?)
        ON CONFLICT(day) DO UPDATE SET count = MAX(daily_checkins.count, excluded.count)
      `);
      for (const doc of dayDocs) {
        const docId = String(doc.name || "").split("/").pop();
        const fields = decodeDocument(doc);
        const count = Number(fields.count || 0);
        if (/^\d{4}-\d{2}-\d{2}$/.test(docId) && Number.isFinite(count) && count >= 0) {
          upsertDay.run(docId, Math.floor(count));
          checkins++;
        }
      }

      const noteDocs = await listCollection("karura_trail_notes", 200);
      const upsertNote = db.prepare(`
        INSERT INTO trail_notes (id, text, location, junction_id, categories, is_critique, resolved, resolved_at, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          resolved = MAX(trail_notes.resolved, excluded.resolved),
          resolved_at = COALESCE(excluded.resolved_at, trail_notes.resolved_at)
      `);
      const upsertReaction = db.prepare(`
        INSERT INTO note_reactions (note_id, emoji, count) VALUES (?, ?, ?)
        ON CONFLICT(note_id, emoji) DO UPDATE SET count = MAX(note_reactions.count, excluded.count)
      `);

      for (const doc of noteDocs) {
        const fields = decodeDocument(doc);
        const id = Number(fields.id || String(doc.name || "").split("/").pop());
        if (!Number.isInteger(id) || id <= 0 || !fields.text || !fields.timestamp) continue;
        const categoriesJson = JSON.stringify(Array.isArray(fields.categories) ? fields.categories : []);
        upsertNote.run(
          id,
          String(fields.text),
          String(fields.location || "Karura Trail"),
          String(fields.junctionId || "gate-a-limuru"),
          categoriesJson,
          fields.isCritique ? 1 : 0,
          fields.resolved ? 1 : 0,
          fields.resolvedAt || null,
          String(fields.timestamp),
        );
        notes++;
        if (fields.reactionsJson) {
          try {
            const reactMap = JSON.parse(fields.reactionsJson);
            for (const [emoji, cnt] of Object.entries(reactMap || {})) {
              const n = Number(cnt);
              if (n > 0) upsertReaction.run(id, emoji, Math.floor(n));
            }
          } catch {}
        }
      }
    } catch (err) {
      console.warn("[Firestore] Startup hydration skipped:", err.message);
    }
    return { checkins, notes };
  }

  return {
    enabled: true,
    projectId: sa.project_id,
    hydrateSqlite,
    syncCheckin(day, count) {
      return patchDoc("karura_daily_checkins", day, { day, count });
    },
    syncNote(note) {
      return patchDoc("karura_trail_notes", note.id, {
        id: note.id,
        text: note.text,
        location: note.location,
        junctionId: note.junctionId,
        categories: note.categories || [],
        isCritique: Boolean(note.isCritique),
        resolved: Boolean(note.resolved),
        resolvedAt: note.resolvedAt || null,
        timestamp: note.timestamp,
        reactionsJson: JSON.stringify(note.reactions || {}),
      });
    },
    syncReactions(noteId, reactions) {
      return patchDoc(
        "karura_trail_notes",
        noteId,
        { reactionsJson: JSON.stringify(reactions || {}) },
        ["reactionsJson"],
      );
    },
    syncResolve(note) {
      return patchDoc(
        "karura_trail_notes",
        note.id,
        { resolved: true, resolvedAt: note.resolvedAt },
        ["resolved", "resolvedAt"],
      );
    },
  };
}

module.exports = { createFirestoreSync, parseServiceAccount, createSignedJwt };
