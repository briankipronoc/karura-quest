"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Rooms, TokenBucket, cleanPos, cleanName, normalizeCode, randomCode } = require("../realtime/rooms");

const m = (id) => ({ id, name: id, x: 4, y: 18, mode: "hiker" });

test("create → join → leave deletes empty rooms (no leak)", () => {
  const r = new Rooms();
  const a = r.create(m("a"));
  assert.ok(a.ok && /^[A-Z]{4}$/.test(a.code));
  const b = r.join(a.code.toLowerCase(), m("b"));
  assert.ok(b.ok);
  assert.deepEqual(b.peers.map((p) => p.id), ["a"]);
  assert.deepEqual(r.leave("a"), { code: a.code, empty: false });
  assert.deepEqual(r.leave("b"), { code: a.code, empty: true });
  assert.equal(r.size, 0);
  assert.equal(r.byMember.size, 0);
  assert.equal(r.leave("b"), null);
});

test("full rooms and unknown codes are refused", () => {
  const r = new Rooms({ maxPerRoom: 2 });
  const { code } = r.create(m("a"));
  assert.ok(r.join(code, m("b")).ok);
  assert.equal(r.join(code, m("c")).ok, false);
  assert.equal(r.join("ZZZZ", m("c")).ok, false);
  assert.equal(r.join("12", m("c")).ok, false);
});

test("room cap protects memory", () => {
  const r = new Rooms({ maxRooms: 3 });
  for (let i = 0; i < 3; i++) assert.ok(r.create(m("u" + i)).ok);
  assert.equal(r.create(m("x")).ok, false);
});

test("unsafe generated codes are re-rolled", () => {
  let calls = 0;
  const r = new Rooms({ isSafeCode: () => ++calls > 3 });
  assert.ok(r.create(m("a")).ok);
  assert.ok(calls > 3);
});

test("move updates only members of a room", () => {
  const r = new Rooms();
  const { code } = r.create(m("a"));
  assert.equal(r.move("a", { x: 9, y: 9, mode: "runner" }), code);
  assert.equal(r.peers(code, "zzz")[0].x, 9);
  assert.equal(r.move("ghost", { x: 1, y: 1, mode: "hiker" }), null);
});

test("position payloads are validated", () => {
  assert.deepEqual(cleanPos({ x: 3, y: 4, mode: "runner" }), { x: 3, y: 4, mode: "runner" });
  assert.equal(cleanPos({ x: 3, y: 4, mode: "jetpack" }).mode, "hiker");
  for (const bad of [null, {}, { x: 1.5, y: 2 }, { x: -1, y: 0 }, { x: 32, y: 0 }, { x: 0, y: 22 }, { x: "1", y: 1 }, { x: NaN, y: 1 }]) {
    assert.equal(cleanPos(bad), null, JSON.stringify(bad));
  }
});

test("names are sanitized and moderated", () => {
  assert.equal(cleanName("Kevo the Ndovu"), "Kevo the Ndovu");
  assert.equal(cleanName("<script>alert(1)</script>"), "scriptalert1script");
  assert.equal(cleanName("a"), "Explorer");
  assert.equal(cleanName(null), "Explorer");
  assert.equal(cleanName("x".repeat(100)).length, 24);
  assert.equal(cleanName("Badword", () => false), "Explorer");
});

test("codes", () => {
  assert.equal(normalizeCode(" chui "), "CHUI");
  assert.equal(normalizeCode("CH1I"), null);
  for (let i = 0; i < 200; i++) assert.match(randomCode(), /^[A-Z]{4}$/);
});

test("token bucket throttles bursts and refills", () => {
  const b = new TokenBucket(3, 1);
  const t = 1_000_000;
  b.at = t;
  assert.ok(b.take(t) && b.take(t) && b.take(t));
  assert.equal(b.take(t), false);
  assert.ok(b.take(t + 1100));
});

test("evicts stale ghost socket when same clientId reconnects in forest dead zone", () => {
  const r = new Rooms({ maxPerRoom: 2 });
  const join1 = r.joinOrCreate("SIMB", { id: "sock-old", clientId: "client-kevo", name: "Kevo", x: 5, y: 5, mode: "hiker" });
  assert.equal(join1.ok, true);
  const joinFriend = r.joinOrCreate("SIMB", { id: "sock-friend", clientId: "client-wanjiku", name: "Wanjiku", x: 6, y: 6, mode: "hiker" });
  assert.equal(joinFriend.ok, true);

  // Room is at maxPerRoom (2), and Kevo's phone reconnects with a new socket ID before sock-old times out:
  const rejoin = r.joinOrCreate("SIMB", { id: "sock-new", clientId: "client-kevo", name: "Kevo", x: 7, y: 7, mode: "hiker" });
  assert.equal(rejoin.ok, true);
  assert.deepEqual(rejoin.evictedIds, ["sock-old"]);
  assert.equal(r.codeOf("sock-old"), null);
  assert.equal(r.codeOf("sock-new"), "SIMB");
  assert.equal(r.peers("SIMB", "sock-friend").length, 1);
  assert.equal(r.peers("SIMB", "sock-friend")[0].id, "sock-new");
});



test("rooms: party stats are validated, bounded and shared with peers", () => {
  const { Rooms, cleanPosPrecise, cleanStats } = require("../realtime/rooms");

  assert.equal(cleanStats(null), null);
  assert.equal(cleanStats({ km: "9", steps: -1 }), null, "junk is rejected");
  assert.deepEqual(cleanStats({ km: 1.2345, steps: 1500.7, bpm: 300, walking: true }), {
    km: 1.23,
    steps: 1501,
    bpm: 220,
    walking: true,
  });

  const pos = cleanPosPrecise({ x: 4.5, y: 10.25, mode: "hiker", stats: { km: 2, steps: 100, walking: false } });
  assert.deepEqual(pos.stats, { km: 2, steps: 100, walking: false });
  assert.equal(cleanPosPrecise({ x: 4.5, y: 10.25 }).stats, undefined);

  const rooms = new Rooms();
  const { code } = rooms.create({ id: "a", name: "Chebet", x: 4, y: 4 });
  rooms.join(code, { id: "b", name: "Kamau", x: 5, y: 5 });
  rooms.move("b", pos);
  const seenByA = rooms.peers(code, "a").find((p) => p.id === "b");
  assert.deepEqual(seenByA.stats, { km: 2, steps: 100, walking: false });
});
