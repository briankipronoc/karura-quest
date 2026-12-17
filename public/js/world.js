import { GRID_W as W, GRID_H as H, T } from "./config.js";

export const idx = (x, y) => y * W + x;
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const walkable = (g, x, y) => {
  if (!inBounds(x, y)) return false;
  const t = g[idx(x, y)];
  return t !== T.TREE && t !== T.WATER;
};

const RIVER = [
  [2, 9], [3, 9], [4, 9], [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9], [11, 9], [12, 9], [13, 9],
  [14, 9], [15, 8], [15, 9], [15, 10], [16, 8], [17, 7], [18, 7], [19, 7], [20, 7], [21, 7], [22, 7],
  [23, 7], [24, 8], [25, 8], [26, 8], [27, 8], [28, 8], [29, 8],
];
const BRIDGES = [[4, 9], [8, 9], [13, 9], [18, 9], [22, 7], [27, 8]];
const NEIGHBOURS = [[0, 1], [0, -1], [1, 0], [-1, 0]];

/** Flat Uint8Array tilemap (row-major). */
export function buildGrid(data) {
  const g = new Uint8Array(W * H).fill(T.GRASS);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const edge = x <= 1 || x >= W - 2 || y <= 1 || y >= H - 2;
      if (edge || ((x * 37 + y * 59) ^ (x * y)) % 11 < 4) g[idx(x, y)] = T.TREE;
    }
  }
  for (const [x, y] of RIVER) g[idx(x, y)] = T.WATER;
  for (let y = 13; y <= 15; y++) for (let x = 6; x <= 7; x++) g[idx(x, y)] = T.WATER;

  const carve = (rx0, ry0, rx1, ry1, tile) => {
    let x = Math.round(rx0), y = Math.round(ry0);
    const x1 = Math.round(rx1), y1 = Math.round(ry1);
    let guard = W + H + 10;
    g[idx(x, y)] = tile;
    while ((x !== x1 || y !== y1) && guard-- > 0) {
      if (x < x1) x++; else if (x > x1) x--; else if (y < y1) y++; else y--;
      g[idx(x, y)] = g[idx(x, y)] === T.WATER ? T.BRIDGE : tile;
    }
  };
  const carvePath = (pts, tile) => {
    for (let i = 0; i < pts.length - 1; i++) carve(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, tile);
  };

  data.routes.forEach((r) => carvePath(r.waypoints, T.TRAIL));
  data.panyaRoutes.forEach((p) => carvePath(p.pathTiles, T.PANYA));
  carve(4, 18, 8, 18, T.PAVED);
  carve(8, 18, 8, 14, T.PAVED);

  for (const m of data.markers) {
    const x = Math.round(m.position.x);
    const y = Math.round(m.position.y);
    g[idx(x, y)] = m.category === "elderly_accessible" ? T.PAVED : T.TRAIL;
    for (const [dx, dy] of NEIGHBOURS) {
      if (inBounds(x + dx, y + dy) && g[idx(x + dx, y + dy)] === T.TREE) g[idx(x + dx, y + dy)] = T.GRASS;
    }
  }
  for (const [x, y] of BRIDGES) g[idx(x, y)] = T.BRIDGE;
  return g;
}

/** Nearest walkable tile within `radius` (square rings, so ties are stable). */
export function nearestWalkable(g, x, y, radius = 4) {
  if (walkable(g, x, y)) return { x, y };
  for (let r = 1; r <= radius; r++) {
    let best = null, bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !walkable(g, x + dx, y + dy)) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) { best = { x: x + dx, y: y + dy }; bestD = d; }
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * Weighted A* / Dijkstra pathfinder on the 32x22 Karura Forest grid.
 * Prefers carved trail tiles (`T.TRAIL`, `T.PAVED`, `T.BRIDGE`, `T.PANYA`, cost = 1)
 * over off-trail grass (`T.GRASS`, cost = 4). Returns `[x, y]` steps excluding `from`, or `null`.
 */
export function findPath(g, from, to) {
  if (!walkable(g, to.x, to.y)) return null;
  const start = idx(from.x, from.y);
  const goal = idx(to.x, to.y);
  if (start === goal) return [];

  const dist = new Float32Array(W * H).fill(Infinity);
  const prev = new Int16Array(W * H).fill(-1);
  const visited = new Uint8Array(W * H);

  dist[start] = 0;
  prev[start] = start;
  const open = [start];

  const tileCost = (tileType) => (tileType === T.GRASS ? 4 : 1);
  const heuristic = (x, y) => (Math.abs(x - to.x) + Math.abs(y - to.y)) * 0.95;

  while (open.length > 0) {
    let bestIdx = 0;
    let bestF = Infinity;
    for (let i = 0; i < open.length; i++) {
      const node = open[i];
      const f = dist[node] + heuristic(node % W, (node / W) | 0);
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }

    const cur = open[bestIdx];
    open.splice(bestIdx, 1);
    if (cur === goal) break;
    if (visited[cur]) continue;
    visited[cur] = 1;

    const cx = cur % W;
    const cy = (cur / W) | 0;
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!walkable(g, nx, ny)) continue;
      const ni = idx(nx, ny);
      if (visited[ni]) continue;
      const nd = dist[cur] + tileCost(g[ni]);
      if (nd < dist[ni]) {
        dist[ni] = nd;
        prev[ni] = cur;
        if (!open.includes(ni)) open.push(ni);
      }
    }
  }

  if (prev[goal] === -1) return null;
  const path = [];
  for (let c = goal; c !== start; c = prev[c]) {
    path.push([c % W, (c / W) | 0]);
  }
  return path.reverse();
}

