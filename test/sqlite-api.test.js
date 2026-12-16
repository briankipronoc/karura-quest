"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createKaruraServer } = require("../server.js");

function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "karura-sqlite-test-"));
  const dbPath = path.join(dir, "test-karura.sqlite");
  return {
    dbPath,
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    },
  };
}

test("SQLite persistence across server restarts + idempotency deduplication", async (t) => {
  const { dbPath, cleanup } = createTempDbPath();
  t.after(cleanup);

  // --- Boot #1 ---
  const server1 = createKaruraServer({ dbPath, rangerPin: "1999" });

  // 1. Check in with a specific clientId
  const checkinRes1 = await server1.inject({
    method: "POST",
    url: "/api/checkin",
    headers: { "content-type": "application/json" },
    body: { clientId: "cid-checkin-restart-01" },
  });
  assert.equal(checkinRes1.status, 200);
  const checkinBody1 = await checkinRes1.json();
  assert.equal(checkinBody1.count, 1);
  assert.equal(Boolean(checkinBody1.deduplicated), false);

  // 2. Post a constructive trail hazard note
  const noteRes1 = await server1.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { "content-type": "application/json" },
    body: {
      text: "Fallen eucalyptus branch blocking the trail near Junction 12.",
      location: "Junction 12 Climb (J12)",
      junctionId: "junction-12-hill",
      clientId: "cid-note-restart-01",
    },
  });
  assert.equal(noteRes1.status, 201);
  const noteBody1 = await noteRes1.json();
  assert.equal(noteBody1.allowed, true);
  assert.equal(noteBody1.note.junctionId, "junction-12-hill");
  assert.equal(noteBody1.note.resolved, false);

  // Shut down Server #1 completely (closes SQLite connection)
  await server1.closeAll();

  // --- Boot #2 (Restarted against the same SQLite database file) ---
  const server2 = createKaruraServer({ dbPath, rangerPin: "1999" });
  t.after(() => server2.closeAll());

  // 3. Verify GET /api/stats persisted both the check-in count and the trail note
  const statsRes = await server2.inject({ method: "GET", url: "/api/stats" });
  assert.equal(statsRes.status, 200);
  const statsBody = await statsRes.json();
  assert.equal(statsBody.count, 1);
  assert.equal(statsBody.notes.length, 1);
  assert.equal(statsBody.notes[0].id, noteBody1.note.id);
  assert.equal(statsBody.notes[0].junctionId, "junction-12-hill");

  // 4. Verify idempotency key survived the restart (retrying same clientId does not double-count)
  const checkinRetry = await server2.inject({
    method: "POST",
    url: "/api/checkin",
    headers: { "content-type": "application/json" },
    body: { clientId: "cid-checkin-restart-01" },
  });
  assert.equal(checkinRetry.status, 200);
  const retryBody = await checkinRetry.json();
  assert.equal(retryBody.count, 1);
  assert.equal(retryBody.deduplicated, true);

  // 5. Verify a new check-in increments to 2
  const checkinNew = await server2.inject({
    method: "POST",
    url: "/api/checkin",
    headers: { "content-type": "application/json" },
    body: { clientId: "cid-checkin-restart-02" },
  });
  const newBody = await checkinNew.json();
  assert.equal(newBody.count, 2);
});

test("KFEET Ranger PIN protection and real-time hazard resolution (PATCH /api/feedback/:id/resolve)", async (t) => {
  const { dbPath, cleanup } = createTempDbPath();
  t.after(cleanup);

  const server = createKaruraServer({ dbPath, rangerPin: "2004" });
  t.after(() => server.closeAll());

  // Capture Socket.io server broadcasts (`trail:note` & `trail:note_resolved`)
  const broadcastedEvents = [];
  if (server.realtime?.io) {
    const origEmit = server.realtime.io.emit.bind(server.realtime.io);
    server.realtime.io.emit = (eventName, payload) => {
      broadcastedEvents.push({ eventName, payload });
      return origEmit(eventName, payload);
    };
  }

  // Create a hazard report at J14 Waterfall
  const createRes = await server.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { "content-type": "application/json" },
    body: {
      text: "Trash bins at the waterfall deck are overflowing and need ranger attention.",
      location: "The Waterfall (J14)",
      junctionId: "waterfall-bench-deck",
      clientId: "cid-hazard-j14",
    },
  });
  assert.equal(createRes.status, 201);
  const { note } = await createRes.json();
  assert.equal(note.resolved, false);

  // 1. Attempt resolution with wrong Ranger PIN -> 401 Unauthorized
  const badPinRes = await server.inject({
    method: "PATCH",
    url: `/api/feedback/${note.id}/resolve`,
    headers: {
      "content-type": "application/json",
      "x-ranger-pin": "0000",
    },
    body: { pin: "0000" },
  });
  assert.equal(badPinRes.status, 401);

  // 2. Resolve hazard with valid Ranger PIN -> 200 OK + Socket.io broadcast
  const goodPinRes = await server.inject({
    method: "PATCH",
    url: `/api/feedback/${note.id}/resolve`,
    headers: {
      "content-type": "application/json",
      "x-ranger-pin": "2004",
    },
    body: { pin: "2004" },
  });
  assert.equal(goodPinRes.status, 200);
  const resolvedBody = await goodPinRes.json();
  assert.equal(resolvedBody.ok, true);
  assert.equal(resolvedBody.note.resolved, true);
  assert.ok(resolvedBody.note.resolvedAt);

  const resolvedBroadcast = broadcastedEvents.find(
    (e) => e.eventName === "trail:note_resolved",
  );
  assert.ok(resolvedBroadcast, "Expected trail:note_resolved Socket.io broadcast");
  assert.equal(resolvedBroadcast.payload.id, note.id);
  assert.equal(resolvedBroadcast.payload.junctionId, "waterfall-bench-deck");
  assert.equal(resolvedBroadcast.payload.resolved, true);

  // 3. Confirm GET /api/stats reflects `resolved: true` across a server restart
  await server.closeAll();
  const restartedServer = createKaruraServer({ dbPath, rangerPin: "2004" });
  t.after(() => restartedServer.closeAll());

  const statsRes = await restartedServer.inject({ method: "GET", url: "/api/stats" });
  const stats = await statsRes.json();
  assert.equal(stats.notes[0].id, note.id);
  assert.equal(stats.notes[0].resolved, true);
});

test("POST /api/feedback/react persists emoji reactions and rejects unsupported emojis", async (t) => {
  const { dbPath, cleanup } = createTempDbPath();
  t.after(cleanup);
  const server = createKaruraServer({ dbPath });
  t.after(() => server.closeAll());

  const postRes = await server.inject({
    method: "POST",
    url: "/api/feedback",
    headers: { "content-type": "application/json" },
    body: {
      text: "Spotted Sykes monkeys near Lily Lake",
      location: "Lily Lake (J7)",
      junctionId: "lily-lake-promenade",
      clientId: "react-note-1",
    },
  });
  assert.equal(postRes.status, 201);
  const { note } = await postRes.json();

  const badReact = await server.inject({
    method: "POST",
    url: "/api/feedback/react",
    headers: { "content-type": "application/json" },
    body: { noteId: note.id, emoji: "💀" },
  });
  assert.equal(badReact.status, 400);

  const okReact = await server.inject({
    method: "POST",
    url: "/api/feedback/react",
    headers: { "content-type": "application/json" },
    body: { noteId: note.id, emoji: "❤️" },
  });
  assert.equal(okReact.status, 200);
  const reactBody = await okReact.json();
  assert.equal(reactBody.ok, true);
  assert.equal(reactBody.reactions["❤️"], 1);

  const statsRes = await server.inject({ method: "GET", url: "/api/stats" });
  const stats = await statsRes.json();
  const found = stats.notes.find((n) => n.id === note.id);
  assert.ok(found);
  assert.equal(found.reactions["❤️"], 1);
});
