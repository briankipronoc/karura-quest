import { test } from "node:test";
import assert from "node:assert/strict";

import { createWalkSession } from "../public/js/walk-session.js";
import {
  extractWildlifeEmoji,
  recommendKaruraRoute,
  getLocalIcePhone,
  setLocalIcePhone,
  isNearKarura,
  formatDuration,
  formatPace,
  estimateBpm,
} from "../public/js/trail-utils.js";

const memoryStore = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

test("walk-session: counts time, distance and steps only while active", () => {
  let t = 0;
  const s = createWalkSession({ now: () => t });
  assert.equal(s.state, "idle");

  s.addMeters(100); // ignored: not started
  s.start(1000);
  t = 60_000;
  s.addMeters(100);
  s.syncSteps(1130);
  assert.equal(s.steps, 130);
  assert.equal(s.elapsedMs(), 60_000);

  s.pause();
  t = 120_000; // a minute passes while paused
  s.addMeters(500); // ignored while paused
  s.syncSteps(1300); // 170 steps while paused
  assert.equal(s.elapsedMs(), 60_000);
  assert.equal(s.steps, 130);

  s.resume();
  t = 150_000;
  s.syncSteps(1350);
  assert.equal(s.steps, 180, "paused steps are excluded");
  assert.equal(s.elapsedMs(), 90_000);
  assert.equal(s.meters, 100);

  const sum = s.end();
  assert.equal(sum.state, "ended");
  assert.equal(sum.km, 0.1);
  t = 999_999;
  assert.equal(s.elapsedMs(), 90_000, "clock stops after end");
});

test("walk-session: pace needs 50 m of distance, then is sec per km", () => {
  let t = 0;
  const s = createWalkSession({ now: () => t });
  s.start(0);
  t = 600_000; // 10 min
  s.addMeters(40);
  assert.equal(s.paceSecPerKm(), null);
  s.addMeters(960); // 1 km total
  assert.equal(Math.round(s.paceSecPerKm()), 600);
});

test("trail-utils: formatDuration and formatPace", () => {
  assert.equal(formatDuration(83_000), "1:23");
  assert.equal(formatDuration(3_725_000), "1:02:05");
  assert.equal(formatDuration(-5), "0:00");
  assert.equal(formatPace(750), "12'30\"");
  assert.equal(formatPace(null), "--");
  assert.equal(formatPace(0), "--");
});

test("trail-utils: isNearKarura tells the forest from home", () => {
  const markers = [
    { position: { gpsLat: -1.2491, gpsLng: 36.8195 } },
    { position: { gpsLat: -1.2398, gpsLng: 36.8091 } }, // Sigiria Gate
  ];
  assert.equal(isNearKarura(-1.2491, 36.8195, markers), true, "at Gate A");
  assert.equal(isNearKarura(-1.2398, 36.8095, markers), true, "at Sigiria Gate");
  assert.equal(isNearKarura(-1.2864, 36.8172, markers), false, "Nairobi CBD");
  assert.equal(isNearKarura(NaN, 36.8, markers), false);
  assert.equal(isNearKarura(-1.2491, 36.8195, []), false);
});

test("trail-utils: estimateBpm stays in a sane range", () => {
  assert.equal(estimateBpm(0), 76);
  assert.ok(estimateBpm(110) > 120 && estimateBpm(110) < 140);
  assert.equal(estimateBpm(9999), 162);
  assert.equal(estimateBpm(NaN), null);
});

test("trail-utils: ICE phone round-trips through storage and strips junk", () => {
  const store = memoryStore();
  assert.equal(getLocalIcePhone(store), "");
  assert.equal(setLocalIcePhone("+254 712-345 678 <script>", store), "+254 712-345 678");
  assert.equal(getLocalIcePhone(store), "+254 712-345 678");
  setLocalIcePhone("", store);
  assert.equal(getLocalIcePhone(store), "");
});

test("trail-utils: wildlife emoji and recommender", () => {
  assert.equal(extractWildlifeEmoji("Colobus monkeys near the fig tree"), "🐒");
  assert.equal(extractWildlifeEmoji("saw a duiker"), "🦌");
  assert.equal(extractWildlifeEmoji("🦅 over the gorge"), "🦅");
  assert.equal(extractWildlifeEmoji("muddy steps"), null);

  const kids = recommendKaruraRoute({ who: "kids", vibe: "chill", time: "1hr" });
  assert.equal(kids.routeId, "benches");
  const secret = recommendKaruraRoute({ who: "solo", vibe: "scenic", time: "1hr" });
  assert.equal(secret.focusPoiId, "secret-second-waterfall");
  assert.ok(recommendKaruraRoute().name, "defaults still return a trail");
});

