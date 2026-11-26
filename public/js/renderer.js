import { state, bus, visibleMarkers } from "./state.js";
import { GRID_W, GRID_H, TILE, T, ICONS, ROUTE_COLORS } from "./config.js";
import { idx } from "./world.js";
import { metersPerTile } from "./geo.js";

const layer = () => {
  const c = document.createElement("canvas");
  c.width = GRID_W * TILE;
  c.height = GRID_H * TILE;
  return c;
};

const MODE_COLOR = { hiker: "#22c55e", runner: "#38bdf8", cyclist: "#f87171" };

/**
 * Two cached layers (terrain, overlay) blitted per frame. The loop only repaints
 * while something moves or a layer is dirty, so idle cost is one rAF callback.
 */
export class Renderer {
  constructor(canvas) {
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.ctx.imageSmoothingEnabled = false;
    this.terrain = layer();
    this.overlay = layer();
    this.dirty = true;
    this.overlayDirty = true;
    this.raf = 0;
    this.ac = new AbortController();
    const o = { signal: this.ac.signal };
    bus.addEventListener("overlay", () => (this.overlayDirty = this.dirty = true), o);
    for (const t of ["moved", "dirty", "peers", "room"]) bus.addEventListener(t, () => (this.dirty = true), o);
    this.labels = new WeakMap(); // peer -> name-tag canvas; freed with the peer
    this.frame = this.frame.bind(this);
  }

  start() {
    this.bakeTerrain();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ac.abort();
    // Zero the backing stores so the browser can reclaim the bitmaps now.
    this.terrain.width = this.terrain.height = this.overlay.width = this.overlay.height = 0;
    this.ctx = this.terrain = this.overlay = null;
  }

  frame(now) {
    this.raf = requestAnimationFrame(this.frame);
    const p = state.player;
    p.rx += (p.x - p.rx) * 0.35;
    p.ry += (p.y - p.ry) * 0.35;
    if (Math.abs(p.x - p.rx) < 0.02) p.rx = p.x;
    if (Math.abs(p.y - p.ry) < 0.02) p.ry = p.y;
    const moving0 = p.rx !== p.x || p.ry !== p.y;
    let moving = moving0;
    for (const q of state.peers.values()) {
      q.rx += (q.x - q.rx) * 0.35;
      q.ry += (q.y - q.ry) * 0.35;
      if (Math.abs(q.x - q.rx) < 0.02) q.rx = q.x;
      if (Math.abs(q.y - q.ry) < 0.02) q.ry = q.y;
      if (q.rx !== q.x || q.ry !== q.y) moving = true;
    }
    let live = false;
    for (const q of state.particles) if (q.life > 0) { live = true; break; }
    if (!this.dirty && !moving && !live) return;
    this.dirty = moving || live;

    if (this.overlayDirty) { this.bakeOverlay(); this.overlayDirty = false; }
    const ctx = this.ctx;
    ctx.drawImage(this.terrain, 0, 0);
    ctx.drawImage(this.overlay, 0, 0);
    const bob = moving ? Math.round(Math.sin(now * 0.02) * 1.5) : 0;
    if (state.gps) this.drawGps(state.gps);
    for (const q of state.peers.values()) this.drawPeer(q, bob);
    this.drawPlayer(moving0 ? bob : 0);
    if (live) this.drawParticles();
  }

  bakeTerrain() {
    const c = this.terrain.getContext("2d");
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) this.tile(c, x * TILE, y * TILE, state.grid[idx(x, y)], x, y);
    }
  }

  tile(c, px, py, t, x, y) {
    const S = TILE;
    switch (t) {
      case T.TREE:
        c.fillStyle = "#142919"; c.fillRect(px, py, S, S);
        c.fillStyle = "#0c1a10"; c.fillRect(px + 4, py + 6, 24, 22);
        c.fillStyle = "#1e4628"; c.fillRect(px + 4, py + 4, 24, 18);
        c.fillStyle = "#2d6a3e"; c.fillRect(px + 8, py + 6, 16, 12);
        c.fillStyle = "#409156"; c.fillRect(px + 10, py + 8, 8, 6);
        break;
      case T.GRASS:
        c.fillStyle = (x + y) & 1 ? "#214229" : "#24472c"; c.fillRect(px, py, S, S);
        c.fillStyle = "#34633f"; c.fillRect(px + 6, py + 10, 2, 4); c.fillRect(px + 22, py + 20, 2, 4);
        break;
      case T.TRAIL:
        c.fillStyle = "#7c5836"; c.fillRect(px, py, S, S);
        c.fillStyle = "#946b45"; c.fillRect(px + 3, py + 3, S - 6, S - 6);
        c.fillStyle = "#5e4126"; c.fillRect(px + 8, py + 12, 3, 3); c.fillRect(px + 20, py + 18, 2, 2);
        break;
      case T.PAVED:
        c.fillStyle = "#64748b"; c.fillRect(px, py, S, S);
        c.fillStyle = "#94a3b8"; c.fillRect(px + 2, py + 2, S - 4, S - 4);
        break;
      case T.WATER:
        c.fillStyle = "#0284c7"; c.fillRect(px, py, S, S);
        c.fillStyle = "#38bdf8"; c.fillRect(px + 4 + ((x + y) % 3) * 3, py + 8, 10, 2); c.fillRect(px + 10, py + 22, 12, 2);
        if (x === 15 && y >= 8 && y <= 10) { c.fillStyle = "#e0f2fe"; c.fillRect(px + 6, py + 6, 20, 6); c.fillRect(px + 10, py + 18, 14, 5); }
        break;
      case T.BRIDGE:
        c.fillStyle = "#0369a1"; c.fillRect(px, py, S, S);
        c.fillStyle = "#78350f"; c.fillRect(px + 2, py + 2, S - 4, S - 4);
        c.fillStyle = "#b45309";
        for (let i = 4; i < S - 4; i += 6) c.fillRect(px + 4, py + i, S - 8, 4);
        break;
      case T.PANYA:
        c.fillStyle = "#24472c"; c.fillRect(px, py, S, S);
        c.fillStyle = "#a16207"; c.fillRect(px + 6, py + 6, 8, 8); c.fillRect(px + 18, py + 16, 8, 8);
        break;
    }
  }

  bakeOverlay() {
    const c = this.overlay.getContext("2d");
    c.clearRect(0, 0, this.overlay.width, this.overlay.height);
    c.lineCap = c.lineJoin = "round";
    const half = TILE / 2;

    let i = 0;
    for (const r of state.data.routes) {
      if (!state.routes.has(r.id)) continue;
      const shift = (i++ - 1.5) * 3;
      c.strokeStyle = r.colorHex || ROUTE_COLORS[r.id];
      c.lineWidth = 3.5;
      c.beginPath();
      r.waypoints.forEach((pt, k) => c[k ? "lineTo" : "moveTo"](pt.x * TILE + half + shift, pt.y * TILE + half + shift));
      c.stroke();
    }
    if (state.panya) {
      c.strokeStyle = "#f472b6";
      c.lineWidth = 3;
      c.setLineDash([6, 6]);
      for (const p of state.data.panyaRoutes) {
        c.beginPath();
        p.pathTiles.forEach((pt, k) => c[k ? "lineTo" : "moveTo"](pt.x * TILE + half, pt.y * TILE + half));
        c.stroke();
      }
      c.setLineDash([]);
    }

    const shown = new Set(visibleMarkers().map((m) => m.id));
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const m of state.data.markers) {
      const cx = m.position.x * TILE + half, cy = m.position.y * TILE + half;
      const sel = state.selected === m;
      c.globalAlpha = shown.has(m.id) ? 1 : 0.22;
      if (sel) { c.strokeStyle = "#facc15"; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, 16, 0, 6.2832); c.stroke(); }
      c.fillStyle = sel ? "#facc15" : "#1a2f21";
      c.strokeStyle = sel ? "#000" : "#facc15";
      c.lineWidth = 2;
      c.beginPath(); c.arc(cx, cy, 12, 0, 6.2832); c.fill(); c.stroke();
      c.font = "14px sans-serif";
      c.fillStyle = "#000";
      c.fillText(ICONS[m.popup.spriteIcon] || "📍", cx, cy + 1);
      if (m.junctionNumber && shown.has(m.id)) {
        c.fillStyle = "#09120c"; c.fillRect(cx + 6, cy - 16, 20, 11);
        c.fillStyle = "#facc15"; c.font = "bold 8px monospace";
        c.fillText("J" + m.junctionNumber, cx + 16, cy - 10);
      }
    }
    c.globalAlpha = 1;
  }

  drawPlayer(bob) {
    const p = state.player;
    this.sprite(Math.round(p.rx * TILE), Math.round(p.ry * TILE), MODE_COLOR[p.mode], p.dir, p.mode === "cyclist", bob);
  }

  drawPeer(q, bob) {
    const px = Math.round(q.rx * TILE), py = Math.round(q.ry * TILE);
    this.sprite(px, py, q.color, q.dir, q.mode === "cyclist", bob);
    const tag = this.nameTag(q);
    this.ctx.drawImage(tag, px + 16 - (tag.width >> 1), py - tag.height + 2);
  }

  /** Name tag baked once per peer into a tiny canvas, then blitted. No per-frame text layout. */
  nameTag(q) {
    let c = this.labels.get(q);
    if (c) return c;
    const text = q.name.length > 18 ? q.name.slice(0, 17) + "…" : q.name;
    c = document.createElement("canvas");
    const g = c.getContext("2d");
    g.font = "bold 10px monospace";
    c.width = Math.ceil(g.measureText(text).width) + 10;
    c.height = 14;
    g.font = "bold 10px monospace"; // resizing resets the context
    g.fillStyle = "rgba(15,30,19,.88)";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = q.color;
    g.fillRect(0, 0, 2, c.height);
    g.fillStyle = "#fff";
    g.textBaseline = "middle";
    g.fillText(text, 6, 7.5);
    this.labels.set(q, c);
    return c;
  }

  drawGps(g) {
    const c = this.ctx;
    const cx = g.x * TILE, cy = g.y * TILE;
    const r = Math.min(TILE * 3, (g.acc / metersPerTile()) * TILE);
    c.fillStyle = "rgba(59,130,246,.2)";
    c.beginPath(); c.arc(cx, cy, Math.max(r, 8), 0, 6.2832); c.fill();
    c.fillStyle = "#3b82f6"; c.strokeStyle = "#fff"; c.lineWidth = 2.5;
    c.beginPath(); c.arc(cx, cy, 6, 0, 6.2832); c.fill(); c.stroke();
  }

  sprite(px, py, tunic, dir, helmet, bob) {
    const c = this.ctx;
    c.fillStyle = "rgba(0,0,0,.45)"; c.fillRect(px + 7, py + 25, 18, 4);
    c.fillStyle = "#451a03"; c.fillRect(px + 10, py + 22, 5, 5); c.fillRect(px + 17, py + 22, 5, 5);
    c.fillStyle = tunic; c.fillRect(px + 9, py + 13 + bob, 14, 10);
    c.fillStyle = "#b45309"; c.fillRect(px + 7, py + 14 + bob, 3, 7);
    c.fillStyle = "#d97706"; c.fillRect(px + 10, py + 5 + bob, 12, 9);
    c.fillStyle = helmet ? "#facc15" : "#78350f"; c.fillRect(px + 8, py + 3 + bob, 16, 4);
    c.fillStyle = "#000";
    if (dir === "left") c.fillRect(px + 11, py + 8 + bob, 2, 2);
    else if (dir === "right") c.fillRect(px + 19, py + 8 + bob, 2, 2);
    else { c.fillRect(px + 12, py + 8 + bob, 2, 2); c.fillRect(px + 18, py + 8 + bob, 2, 2); }
  }

  drawParticles() {
    const c = this.ctx;
    for (const q of state.particles) {
      if (q.life <= 0) continue;
      q.x += q.vx; q.y += q.vy; q.vy += 0.12; q.life--;
      c.fillStyle = q.c;
      c.fillRect(q.x | 0, q.y | 0, 5, 5);
    }
  }
}

