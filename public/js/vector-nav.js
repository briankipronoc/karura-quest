/**
 * Vector trail network (v1.3).
 *
 * The visual map is drawn as smooth quadratic curves through route waypoints. This module
 * samples the *same* curves into a dense polyline graph so that movement, GPS snapping and
 * routing all happen on exactly what the user sees. No tile grid is involved.
 *
 * All coordinates are continuous tile units where a waypoint {x:4,y:18} sits at (4.5, 18.5)
 * (tile centre), i.e. world pixels = coordinate * TILE.
 */

export const METERS_PER_TILE = 95;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Waypoints (integer tile indices) to tile-centre coordinates. */
export function toCentre(points) {
  return (points || []).map((p) => ({ x: p.x + 0.5, y: p.y + 0.5 }));
}

/**
 * Samples the exact curve the renderer draws: moveTo P0, quadraticCurveTo(Pi, mid(Pi,Pi+1))
 * for each interior point, then a straight line to the last point.
 */
export function sampleSmoothPath(points, step = 0.1) {
  const P = (points || []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  if (P.length === 0) return [];
  const out = [{ x: P[0].x, y: P[0].y }];
  if (P.length === 1) return out;

  const push = (x, y) => {
    const last = out[out.length - 1];
    if (Math.hypot(x - last.x, y - last.y) > 1e-9) out.push({ x, y });
  };
  const quad = (from, ctrl, to) => {
    const n = Math.max(2, Math.ceil((dist(from, ctrl) + dist(ctrl, to)) / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const a = (1 - t) * (1 - t);
      const b = 2 * (1 - t) * t;
      const c = t * t;
      push(a * from.x + b * ctrl.x + c * to.x, a * from.y + b * ctrl.y + c * to.y);
    }
  };
  const line = (from, to) => {
    const n = Math.max(1, Math.ceil(dist(from, to) / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      push(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
    }
  };

  let cur = P[0];
  for (let i = 1; i < P.length - 1; i++) {
    const mid = { x: (P[i].x + P[i + 1].x) / 2, y: (P[i].y + P[i + 1].y) / 2 };
    quad(cur, P[i], mid);
    cur = mid;
  }
  line(cur, P[P.length - 1]);
  return out;
}

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a;
    a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Builds the routable graph from route + panya curves. Curves of different routes that
 * touch (within `weld` tiles) are welded so you can switch trails at junctions.
 */
export function buildNetwork(data, { step = 0.1, weld = 0.3 } = {}) {
  const nodes = [];
  const adj = [];
  const segments = [];

  const link = (i, j, d) => {
    adj[i].push({ to: j, d });
    adj[j].push({ to: i, d });
  };

  const lines = [];
  for (const r of data?.routes || []) lines.push(r.waypoints);
  for (const p of data?.panyaRoutes || []) lines.push(p.pathTiles);

  lines.forEach((wps, lineId) => {
    const samples = sampleSmoothPath(toCentre(wps), step);
    let prev = -1;
    for (const s of samples) {
      const i = nodes.push({ x: s.x, y: s.y, line: lineId }) - 1;
      adj.push([]);
      if (prev >= 0) {
        const d = dist(nodes[prev], nodes[i]);
        link(prev, i, d);
        segments.push({ a: prev, b: i, len: d });
      }
      prev = i;
    }
  });

  // Weld nearby nodes that belong to different curves.
  const cells = new Map();
  const key = (cx, cy) => `${cx},${cy}`;
  nodes.forEach((n, i) => {
    const cx = Math.floor(n.x / weld);
    const cy = Math.floor(n.y / weld);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = cells.get(key(cx + dx, cy + dy));
        if (!bucket) continue;
        for (const j of bucket) {
          if (nodes[j].line !== n.line) {
            const d = dist(n, nodes[j]);
            if (d <= weld) link(i, j, d);
          }
        }
      }
    }
    const k = key(cx, cy);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  });

  return { nodes, adj, segments };
}

/** Nearest point on any trail curve. Returns {x,y,seg,t,dist} or null for an empty network. */
export function snapToNetwork(net, x, y) {
  if (!net?.segments?.length || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best = null;
  for (let s = 0; s < net.segments.length; s++) {
    const seg = net.segments[s];
    const A = net.nodes[seg.a];
    const B = net.nodes[seg.b];
    const vx = B.x - A.x;
    const vy = B.y - A.y;
    const len2 = vx * vx + vy * vy;
    let t = len2 === 0 ? 0 : ((x - A.x) * vx + (y - A.y) * vy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = A.x + vx * t;
    const py = A.y + vy * t;
    const d = Math.hypot(x - px, y - py);
    if (!best || d < best.dist) best = { x: px, y: py, seg: s, t, dist: d };
  }
  return best;
}

/** Shortest walk along the curves between two snapped points. {points, length} or null. */
export function routeBetween(net, from, to) {
  if (!net || !from || !to) return null;
  const A = net.segments[from.seg];
  const B = net.segments[to.seg];
  if (!A || !B) return null;

  const direct = from.seg === to.seg ? Math.abs(from.t - to.t) * A.len : Infinity;

  const n = net.nodes.length;
  const best = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  const seed = (node, d) => {
    if (d < best[node]) {
      best[node] = d;
      heap.push(d, node);
    }
  };
  seed(A.a, from.t * A.len);
  seed(A.b, (1 - from.t) * A.len);

  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > best[u]) continue;
    for (const e of net.adj[u]) {
      const nd = d + e.d;
      if (nd < best[e.to]) {
        best[e.to] = nd;
        prev[e.to] = u;
        heap.push(nd, e.to);
      }
    }
  }

  const viaA = best[B.a] + to.t * B.len;
  const viaB = best[B.b] + (1 - to.t) * B.len;
  const start = { x: from.x, y: from.y };
  const end = { x: to.x, y: to.y };

  if (direct <= viaA && direct <= viaB) {
    return { points: direct < 1e-9 ? [start] : [start, end], length: direct };
  }
  const endNode = viaA <= viaB ? B.a : B.b;
  const total = Math.min(viaA, viaB);
  if (!Number.isFinite(total)) return null;

  const chain = [];
  for (let u = endNode; u !== -1; u = prev[u]) chain.push(u);
  chain.reverse();
  const points = [start, ...chain.map((i) => ({ x: net.nodes[i].x, y: net.nodes[i].y })), end];
  return { points, length: total };
}

/** Polyline with cumulative distances, for gliding an avatar along a route. */
export function createPath(points) {
  const pts = (points || []).slice();
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  const length = cum[cum.length - 1] || 0;

  function pointAt(d) {
    if (pts.length === 0) return null;
    if (d <= 0 || pts.length === 1) return { x: pts[0].x, y: pts[0].y };
    if (d >= length) return { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y };
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const seg = cum[hi] - cum[lo] || 1;
    const t = (d - cum[lo]) / seg;
    return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * t, y: pts[lo].y + (pts[hi].y - pts[lo].y) * t };
  }

  /** Points from distance d to the end (first point is the interpolated position). */
  function remainingFrom(d) {
    if (pts.length === 0) return [];
    const start = pointAt(d);
    const rest = [];
    for (let i = 0; i < pts.length; i++) if (cum[i] > d) rest.push(pts[i]);
    return [start, ...rest];
  }

  return { points: pts, cum, length, pointAt, remainingFrom };
}

export const tilesToMeters = (tiles) => tiles * METERS_PER_TILE;

