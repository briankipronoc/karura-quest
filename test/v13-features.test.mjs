import { test } from "node:test";
import assert from "node:assert/strict";

import { buildNetwork, snapToNetwork, routeBetween, createPath } from "../public/js/vector-nav.js";
import { metersToSteps, haversineMeters, createPeakDetector, createStepCounter, STRIDE_M } from "../public/js/steps.js";
import { distanceMeters, findTagTarget, TAG_RADIUS_M } from "../public/js/tag.js";
import { avatarFor } from "../public/js/session.js";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { TagGames } = require("../realtime/tag.js");
const { Rooms } = require("../realtime/rooms.js");

test("vector-nav: snaps points onto smooth quadratic bezier trail network & routes smoothly", () => {
  const data = {
    routes: [
      {
        id: "waterfall-5km",
        name: "5km Waterfall",
        color: "#69f0ae",
        waypoints: [
          { x: 3, y: 17 },
          { x: 6, y: 17 },
          { x: 6, y: 14 },
          { x: 14, y: 9 },
        ],
      },
    ],
    panyaRoutes: [],
  };

  const net = buildNetwork(data);
  assert.ok(net.nodes.length > 4, "Should sample bezier curve into dense polyline nodes");

  // Snap off-trail point (5.2, 18.8) onto the nearest curve segment
  const snapped = snapToNetwork(net, 5.2, 18.8);
  assert.ok(snapped, "Should return snapped point");
  assert.ok(Math.abs(snapped.y - 17.5) < 1.2, "Should snap near horizontal segment y≈17.5");

  // Route from J1 (3.5, 17.5) to J14 (14.5, 9.5)
  const fromSnap = snapToNetwork(net, 3.5, 17.5);
  const toSnap = snapToNetwork(net, 14.5, 9.5);
  const route = routeBetween(net, fromSnap, toSnap);
  assert.ok(route && route.points.length >= 3, "Should find continuous multi-point vector path");

  const path = createPath(route.points);
  assert.ok(path.length > 10, "Path length should reflect continuous curve distance");
  const mid = path.pointAt(path.length * 0.5);
  assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y));
});

test("steps: converts GPS meters (0.762m stride) and detects accelerometer peaks", () => {
  assert.equal(STRIDE_M, 0.762);
  assert.equal(metersToSteps(76.2), 100);

  const dist = haversineMeters({ lat: -1.2505, lng: 36.826 }, { lat: -1.2515, lng: 36.826 });
  assert.ok(dist > 100 && dist < 120, `Expected ~111m for 0.001 deg lat, got ${dist}`);

  const detector = createPeakDetector();
  let t = 1000;
  for (let i = 0; i < 15; i += 1) {
    detector.push(9.8, (t += 50));
  }
  // Sharp step impulse above threshold
  const hit = detector.push(13.5, (t += 400));
  assert.equal(hit, true, "Should detect physical step impulse");

  // Counter GPS fallback
  const counter = createStepCounter();
  counter.addGpsMeters(15.24); // 20 steps
  assert.equal(counter.steps, 20);
});

test("tag: detects 5-meter peer collision and enforces cooldown", () => {
  const self = { x: 10.0, y: 10.0 };
  const closePeer = { id: "peer-b", name: "Wanjiku", x: 10.03, y: 10.02 }; // ~3.4m at 95m/tile
  const farPeer = { id: "peer-c", name: "Amani", x: 12.0, y: 12.0 };

  const dClose = distanceMeters(self, closePeer);
  assert.ok(dClose <= TAG_RADIUS_M, `Expected <= 5m, got ${dClose}`);

  const hitId = findTagTarget({
    isIt: true,
    self,
    peers: [farPeer, closePeer],
    now: 10_000,
    lastPassAt: 0,
  });
  assert.equal(hitId, "peer-b");

  // Cooldown check
  const blocked = findTagTarget({
    isIt: true,
    self,
    peers: [closePeer],
    now: 11_000,
    lastPassAt: 10_000,
  });
  assert.equal(blocked, null, "Should respect cooldown window");
});

test("realtime/tag: server room Tag state machine assigns and passes IT", () => {
  const rooms = new Rooms();
  const created = rooms.create({ id: "p1", name: "Chebet", x: 10, y: 10 });
  const code = created.code;
  rooms.join(code, { id: "p2", name: "Kipchoge", x: 10.02, y: 10.02 });

  const tag = new TagGames(rooms);
  const s1 = tag.toggle(code, true);
  assert.equal(s1.on, true);
  assert.ok(s1.itId === "p1" || s1.itId === "p2");

  const fromId = s1.itId;
  const toId = fromId === "p1" ? "p2" : "p1";
  const pass = tag.pass(code, fromId, toId, Date.now() + 5000);
  assert.equal(pass.ok, true);
  assert.equal(pass.itId, toId);

  rooms.leave(toId);
  const afterLeave = tag.onLeave(code, toId);
  assert.equal(afterLeave.on, false, "Tag turns off when <2 players remain");
});

test("session: avatarFor maps Kenyan animal names to localized emojis", () => {
  assert.equal(avatarFor("Chebet the Ndovu"), "🐘");
  assert.equal(avatarFor("Kipchoge the Chui"), "🐆");
  assert.equal(avatarFor("Otieno the Simba"), "🦁");
});
