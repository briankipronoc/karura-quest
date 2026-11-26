import { state, emit } from "./state.js";
import { idx, inBounds, walkable } from "./world.js";
import { COPY, T } from "./config.js";

export function tryMove(dx, dy) {
  const p = state.player;
  p.dir = dx < 0 ? "left" : dx > 0 ? "right" : dy < 0 ? "up" : "down";
  const nx = p.x + dx, ny = p.y + dy;
  if (walkable(state.grid, nx, ny)) {
    p.x = nx;
    p.y = ny;
    updateNear();
    emit("moved");
    return true;
  }
  const tile = inBounds(nx, ny) ? state.grid[idx(nx, ny)] : T.TREE;
  emit("bump", tile === T.WATER ? COPY.bumpWater : COPY.bumpTree);
  navigator.vibrate?.(12);
  return false;
}

export function updateNear() {
  const { x, y } = state.player;
  let best = null, bestD = 2;
  for (const m of state.data.markers) {
    const d = Math.abs(m.position.x - x) + Math.abs(m.position.y - y);
    if (d < bestD) { best = m; bestD = d; }
  }
  if (best !== state.near) {
    state.near = best;
    emit("near", best);
  }
}

export function teleport(id) {
  const m = state.data.markers.find((k) => k.id === id);
  if (!m) return;
  const p = state.player;
  p.x = p.rx = m.position.x;
  p.y = p.ry = m.position.y;
  updateNear();
  emit("moved");
}

export function toggleRoute(id, on) {
  state.routes[on ? "add" : "delete"](id);
  emit("overlay");
}
export function setPanya(on) { state.panya = on; emit("overlay"); }
export function setPersona(p) { state.persona = p; emit("persona"); emit("overlay"); }
export function setMode(m) { state.player.mode = m; emit("dirty"); emit("avatar"); }

/** Used by GPS follow. Walks the avatar to a tile without collision checks (caller snaps). */
export function placePlayer(x, y) {
  const p = state.player;
  if (p.x === x && p.y === y) return;
  p.x = x;
  p.y = y;
  updateNear();
  emit("moved");
}
export function select(m) { state.selected = m; emit("overlay"); }

const CONFETTI = ["#facc15", "#4ade80", "#38bdf8", "#f472b6"];
export function burst() {
  const ox = state.player.x * 32 + 16, oy = state.player.y * 32 + 16;
  state.particles.forEach((q, i) => {
    q.x = ox; q.y = oy;
    q.vx = (Math.random() - 0.5) * 6;
    q.vy = -Math.random() * 5 - 1;
    q.life = 40 + ((Math.random() * 20) | 0);
    q.c = CONFETTI[i & 3];
  });
  emit("dirty");
}

