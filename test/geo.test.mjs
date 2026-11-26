import test from "node:test";
import assert from "node:assert/strict";
import { latLngToGrid, metersPerTile, createSmoother } from "../public/js/geo.js";
import { GPS_BBOX as B } from "../public/js/config.js";

test("corners map to grid corners (north-west is 0,0)", () => {
  const nw = latLngToGrid(B.north, B.west);
  assert.deepEqual([nw.x, nw.y, nw.tx, nw.ty, nw.inside], [0, 0, 0, 0, true]);
  const se = latLngToGrid(B.south, B.east);
  assert.deepEqual([se.x, se.y, se.tx, se.ty, se.inside], [32, 22, 31, 21, true]);
});

test("centre maps to the middle tile", () => {
  const c = latLngToGrid((B.north + B.south) / 2, (B.east + B.west) / 2);
  assert.ok(Math.abs(c.x - 16) < 1e-6 && Math.abs(c.y - 11) < 1e-6);
  assert.ok(c.tx >= 15 && c.tx <= 16 && c.ty >= 10 && c.ty <= 11);
});

test("moving north decreases y, moving east increases x", () => {
  const a = latLngToGrid(-1.24, 36.83), n = latLngToGrid(-1.2395, 36.83), e = latLngToGrid(-1.24, 36.8305);
  assert.ok(n.y < a.y);
  assert.ok(e.x > a.x);
});

test("outside fixes are clamped and flagged", () => {
  const far = latLngToGrid(0, 0);
  assert.equal(far.inside, false);
  assert.ok(far.tx >= 0 && far.tx <= 31 && far.ty >= 0 && far.ty <= 21);
});

test("tile is roughly 100m across", () => {
  const m = metersPerTile();
  assert.ok(m > 80 && m < 150, String(m));
});

test("smoother glides on small moves and snaps on big jumps", () => {
  const s = createSmoother(0.5, 4);
  s.push(10, 10);
  assert.deepEqual(s.push(11, 10), { x: 10.5, y: 10 });
  assert.deepEqual(s.push(30, 20), { x: 30, y: 20 });
});
