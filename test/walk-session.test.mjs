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


import {
  loadWalkHistory,
  saveFinishedWalk,
  getWeeklyTotals,
  findPartySpread,
  getNextTurnPrompt,
} from "../public/js/walk-history.js";

test("walk-history: saves completed walks and computes weekly totals", () => {
  const store = memoryStore();
  assert.deepEqual(loadWalkHistory(store), []);

  // Tiny <30m accidental walk is ignored
  saveFinishedWalk({ trailName: "Tiny", km: 0.01, steps: 10, minutes: 1 }, store);
  assert.equal(loadWalkHistory(store).length, 0);

  const now = Date.now();
  saveFinishedWalk({ trailName: "5km Waterfall", km: 5.12, steps: 6700, minutes: 62, dateIso: new Date(now - 3600_000).toISOString() }, store);
  saveFinishedWalk({ trailName: "Old Walk", km: 10, steps: 13000, minutes: 120, dateIso: new Date(now - 10 * 86400_000).toISOString() }, store);

  const list = loadWalkHistory(store);
  assert.equal(list.length, 2);

  const weekly = getWeeklyTotals(list, now);
  assert.equal(weekly.walks, 1);
  assert.equal(weekly.km, 5.12);
  assert.equal(weekly.steps, 6700);
});

test("walk-history: findPartySpread & getNextTurnPrompt", () => {
  const spread = findPartySpread({ x: 4, y: 18 }, [{ id: "p1", name: "Kamau", x: 10, y: 18 }], 95);
  assert.equal(spread.count, 2);
  assert.equal(spread.farthestBehind?.name, "Kamau");
  assert.ok(spread.farthestBehind.distM > 500);

  const prompt = getNextTurnPrompt(
    [{ x: 4.5, y: 18.5 }, { x: 8.5, y: 14.5 }, { x: 14.5, y: 9.5 }],
    { x: 4.5, y: 18.5 },
    [{ junctionNumber: 7, name: "Lily Lake", position: { x: 8, y: 14 } }],
    95,
  );
  assert.match(prompt, /J7.*Lily Lake/);
});

import {
  loadSpotCounts,
  incrementSpotCount,
  getTrailStats,
  getMilestoneMessage,
} from "../public/js/walk-history.js";

test("walk-history: spot counts, trail stats and milestone messages", () => {
  const store = memoryStore();
  assert.deepEqual(loadSpotCounts(store), {});
  assert.equal(incrementSpotCount("waterfall-bench-deck", store), 1);
  assert.equal(incrementSpotCount("waterfall-bench-deck", store), 2);
  assert.equal(loadSpotCounts(store)["waterfall-bench-deck"], 2);

  const stats = getTrailStats([
    { trailName: "5km Waterfall Loop", km: 5 },
    { trailName: "5km Waterfall Loop", km: 5 },
    { trailName: "10km Caves Trail", km: 10 },
  ]);
  assert.equal(stats.totalWalks, 3);
  assert.equal(stats.totalKm, 20);
  assert.equal(stats.trails[0].name, "5km Waterfall Loop");
  assert.equal(stats.trails[0].count, 2);

  assert.match(getMilestoneMessage({ weeklyWalks: 20, totalWalks: 20 }), /20 walks this week/);
  assert.match(getMilestoneMessage({ weeklyWalks: 2, totalWalks: 1 }), /First walk/);
  assert.match(getMilestoneMessage({ weeklyWalks: 2, totalWalks: 6, trailName: "5km Waterfall Loop", trailCount: 5 }), /5x on 5km Waterfall Loop/);
  assert.equal(getMilestoneMessage({ weeklyWalks: 2, totalWalks: 4, trailName: "5km Waterfall Loop", trailCount: 2 }), null);
});

import { detectActivityFromSpeed } from "../public/js/trail-utils.js";

test("trail-utils: detects Walk vs Run vs Ride from speed", () => {
  assert.equal(detectActivityFromSpeed(4.5), "hiker");
  assert.equal(detectActivityFromSpeed(8.2), "runner");
  assert.equal(detectActivityFromSpeed(15.0), "cyclist");
  assert.equal(detectActivityFromSpeed(NaN), "hiker");
});

import { estimateCalories, computeElevationGain } from "../public/js/trail-utils.js";

test("trail-utils: estimates calories and filters GPS elevation jitter", () => {
  assert.ok(estimateCalories({ steps: 5000, km: 3.8, activityMode: "hiker" }) >= 200);
  assert.ok(estimateCalories({ steps: 5000, km: 5, activityMode: "runner" }) > estimateCalories({ steps: 5000, km: 3.8, activityMode: "hiker" }));
  assert.equal(estimateCalories({ steps: 0, km: 10, activityMode: "cyclist" }), 320);

  assert.deepEqual(computeElevationGain(null, 1650), { gain: 0, anchor: 1650 });
  assert.deepEqual(computeElevationGain(1650, 1651), { gain: 0, anchor: 1650 }); // <2m jitter ignored
  assert.deepEqual(computeElevationGain(1650, 1658), { gain: 8, anchor: 1658 });
  assert.deepEqual(computeElevationGain(1658, 1653), { gain: 0, anchor: 1653 });
});

import { buildWalkGpx } from "../public/js/walk-history.js";

test("walk-history: builds valid GPX XML from walked tile points", () => {
  const gpx = buildWalkGpx({
    trailName: "5km Waterfall",
    points: [{ x: 4.5, y: 18.5 }, { x: 15, y: 9 }],
    bbox: { north: -1.2303, south: -1.2528, west: 36.8093, east: 36.852 },
  });
  assert.match(gpx, /<gpx version="1\.1"/);
  assert.match(gpx, /<name>5km Waterfall<\/name>/);
  assert.match(gpx, /<trkpt lat="-1\.\d+" lon="36\.\d+"/);
});

import { searchMarkers } from "../public/js/trail-utils.js";

test("trail-utils: searchMarkers matches names, junction numbers, benches & shade", () => {
  const sample = [
    { junctionNumber: 1, name: "Gate A", category: "logistics_comfort", accessibility: { hasSeating: true, wheelchairAccessible: true, canopyShadePercent: 60 }, popup: { title: "Gate A · Limuru Road", summary: "Main gate" } },
    { junctionNumber: 14, name: "The Waterfall", category: "natural_landmark", accessibility: { hasSeating: true, wheelchairAccessible: false, canopyShadePercent: 92 }, popup: { title: "Karura 50ft Waterfall", summary: "Cascade" } },
  ];
  assert.equal(searchMarkers(sample, "j14")[0].junctionNumber, 14);
  assert.equal(searchMarkers(sample, "waterfall")[0].junctionNumber, 14);
  assert.equal(searchMarkers(sample, "shade").length, 1);
  assert.equal(searchMarkers(sample, "bench").length, 2);
  assert.equal(searchMarkers(sample, "").length, 0);
});
