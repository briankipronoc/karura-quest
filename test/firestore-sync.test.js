"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createFirestoreSync } = require("../lib/firestore-sync.js");
const { createKaruraServer } = require("../server.js");

function makeFakeServiceAccount() {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return {
    project_id: "karura-quest-test",
    client_email: "runner@karura-quest-test.iam.gserviceaccount.com",
    private_key: privateKey,
  };
}

test("firestore-sync stays safely disabled when FIREBASE_SERVICE_ACCOUNT is absent", async () => {
  const sync = createFirestoreSync({ serviceAccount: "" });
  assert.equal(sync.enabled, false);
  assert.equal(sync.projectId, null);
  const res = await sync.hydrateSqlite({});
  assert.deepEqual(res, { checkins: 0, notes: 0 });
});

test("firestore-sync signs JWT, hydrates SQLite on boot, and mirrors writes/reactions/resolves", async (t) => {
  const sa = makeFakeServiceAccount();
  const storedCheckins = new Map();
  const storedNotes = new Map();
  const today = new Date().toISOString().slice(0, 10);

  // Seed cloud data from an earlier Render instance before restart
  storedCheckins.set(today, {
    name: `projects/${sa.project_id}/databases/(default)/documents/karura_daily_checkins/${today}`,
    fields: { day: { stringValue: today }, count: { integerValue: "14" } },
  });
  storedNotes.set("42", {
    name: `projects/${sa.project_id}/databases/(default)/documents/karura_trail_notes/42`,
    fields: {
      id: { integerValue: "42" },
      text: { stringValue: "Fallen branch near J12" },
      location: { stringValue: "The Climb (J12)" },
      junctionId: { stringValue: "junction-12-hill" },
      categories: { arrayValue: { values: [] } },
      isCritique: { booleanValue: false },
      resolved: { booleanValue: false },
      resolvedAt: { nullValue: null },
      timestamp: { stringValue: new Date().toISOString() },
      reactionsJson: { stringValue: JSON.stringify({ "❤️": 2 }) },
    },
  });

  const mockFetch = async (url, init = {}) => {
    if (url === "https://oauth2.googleapis.com/token") {
      assert.equal(init.method, "POST");
      assert.ok(String(init.body).includes("assertion="));
      return new Response(JSON.stringify({ access_token: "tok_test_123", expires_in: 3600 }), { status: 200 });
    }
    assert.equal(init.headers?.Authorization, "Bearer tok_test_123");

    if (init.method === "PATCH") {
      const payload = JSON.parse(init.body);
      const parts = url.split("?")[0].split("/");
      const docId = decodeURIComponent(parts.pop());
      const col = decodeURIComponent(parts.pop());
      if (col === "karura_daily_checkins") storedCheckins.set(docId, { name: url, fields: payload.fields });
      if (col === "karura_trail_notes") {
        const prev = storedNotes.get(docId)?.fields || {};
        storedNotes.set(docId, { name: url, fields: { ...prev, ...payload.fields } });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    if (url.includes("/karura_daily_checkins")) {
      return new Response(JSON.stringify({ documents: Array.from(storedCheckins.values()) }), { status: 200 });
    }
    if (url.includes("/karura_trail_notes")) {
      return new Response(JSON.stringify({ documents: Array.from(storedNotes.values()) }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  const firestore = createFirestoreSync({ serviceAccount: JSON.stringify(sa), fetchFn: mockFetch });
  assert.equal(firestore.enabled, true);

  const server = createKaruraServer({ dbPath: ":memory:", rangerPin: "1999", firestore });
  t.after(() => server.closeAll());

  // 1. Healthz reports sqlite+firestore
  const hz = await (await server.inject({ method: "GET", url: "/healthz" })).json();
  assert.equal(hz.storage, "sqlite+firestore");

  // 2. Boot hydration restored count (14) and cloud note (id 42 + 2 hearts)
  const stats = await (await server.inject({ method: "GET", url: "/api/stats" })).json();
  assert.equal(stats.count, 14);
  const restored = stats.notes.find((n) => n.id === 42);
  assert.ok(restored);
  assert.equal(restored.text, "Fallen branch near J12");
  assert.equal(restored.reactions["❤️"], 2);

  // 3. New note + reaction + check-in mirror back to Firestore cleanly
  const ci = await (await server.inject({ method: "POST", url: "/api/checkin", body: { clientId: "fs-1" } })).json();
  assert.equal(ci.count, 15);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(storedCheckins.get(today).fields.count.integerValue, "15");

  const rRes = await (await server.inject({
    method: "POST",
    url: "/api/feedback/react",
    body: { noteId: 42, emoji: "👍" },
  })).json();
  assert.equal(rRes.reactions["👍"], 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(JSON.parse(storedNotes.get("42").fields.reactionsJson.stringValue), { "❤️": 2, "👍": 1 });

  // 4. Ranger resolution mirrors to Firestore
  const resOut = await (await server.inject({
    method: "PATCH",
    url: "/api/feedback/42/resolve",
    headers: { "x-ranger-pin": "1999" },
  })).json();
  assert.equal(resOut.ok, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(storedNotes.get("42").fields.resolved.booleanValue, true);
});
