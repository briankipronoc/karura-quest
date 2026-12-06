"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { io: connect } = require("socket.io-client");
const attachRealtime = require("../realtime");
const { moderateFeedback } = require("../moderation-filter");

const once = (s, ev) => new Promise((r) => s.once(ev, r));
const ask = (s, ev, p) => new Promise((r) => s.emit(ev, p, r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function harness(t) {
  const server = http.createServer();
  const rt = attachRealtime(server, { moderate: moderateFeedback });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const clients = [];
  const client = async (name) => {
    const c = connect(url, { auth: { name }, transports: ["websocket"], reconnection: false });
    clients.push(c);
    await once(c, "connect");
    return c;
  };
  t.after(async () => {
    clients.forEach((c) => {
      try { c.disconnect(); c.close(); } catch {}
    });
    server.closeAllConnections?.();
    await Promise.race([rt.close(), wait(400)]);
  });
  return { rt, client };
}

test("two players: create, join by code, move, leave", async (t) => {
  const { rt, client } = await harness(t);
  const a = await client("Kevo the Ndovu");
  const b = await client("Chebet Explorer");

  const made = await ask(a, "room:create", { x: 5, y: 18, mode: "hiker" });
  assert.ok(made.ok && /^[A-Z]{4}$/.test(made.code));

  const joined = once(a, "peer:join");
  const res = await ask(b, "room:join", { code: made.code.toLowerCase(), x: 6, y: 18, mode: "runner" });
  assert.ok(res.ok);
  assert.deepEqual(res.peers.map((p) => [p.name, p.x, p.y]), [["Kevo the Ndovu", 5, 18]]);
  const peer = await joined;
  assert.equal(peer.name, "Chebet Explorer");
  assert.equal(peer.mode, "runner");

  const moved = once(a, "peer:pos");
  b.emit("pos", { x: 7, y: 17, mode: "cyclist" });
  assert.deepEqual(await moved, { id: b.id, x: 7, y: 17, mode: "cyclist", it: false });

  // Garbage is dropped, not relayed.
  let bad = 0;
  a.on("peer:pos", () => bad++);
  b.emit("pos", { x: 999, y: 1 });
  b.emit("pos", { x: "1", y: 1 });
  b.emit("pos", null);
  await wait(100);
  assert.equal(bad, 0);

  const bid = b.id;
  const left = once(a, "peer:leave");
  b.close();
  assert.equal((await left).id, bid);
  a.close();
  await wait(100);
  assert.equal(rt.rooms.size, 0, "empty room must be deleted");
});

test("bad codes, names, and flooding", async (t) => {
  const { rt, client } = await harness(t);
  const a = await client("<img src=x onerror=alert(1)>");
  const made = await ask(a, "room:create", { x: 1, y: 1, mode: "hiker" });
  const b = await client("Wanjiru Trekker");
  assert.equal((await ask(b, "room:join", { code: "ZZZZ" })).ok, false);
  assert.equal((await ask(b, "room:join", { code: "no" })).ok, false);
  const j = await ask(b, "room:join", { code: made.code });
  assert.match(j.peers[0].name, /^[\p{L}\p{N} '\-]+$/u); // markup stripped

  // Burst far past the bucket: server must keep up and not relay everything.
  let got = 0;
  a.on("peer:pos", () => got++);
  for (let i = 0; i < 200; i++) b.emit("pos", { x: i % 32, y: 1, mode: "hiker" });
  await wait(300);
  assert.ok(got <= 25, `relayed ${got}`);
  assert.equal(rt.rooms.size, 1);
});
