"use strict";
const crypto = require("crypto");

const METERS_PER_TILE = 95;
const COOLDOWN_MS = 2500;
/** Server tolerance (GPS jitter + network lag). Clients propose passes at 5 m. */
const SERVER_RANGE_M = 12;

/** Per-room "Tag" game state. Lives only while the room exists. */
class TagGames {
  constructor(rooms) {
    this.rooms = rooms;
    this.games = new Map(); // code -> { itId, passedAt }
  }

  state(code) {
    const g = this.games.get(code);
    return { on: !!g, itId: g ? g.itId : null };
  }

  isIt(code, id) {
    return this.games.get(code)?.itId === id;
  }

  _pick(room) {
    const ids = [...room.keys()];
    return ids.length ? ids[crypto.randomInt(ids.length)] : null;
  }

  toggle(code, on) {
    const room = this.rooms.rooms.get(code);
    if (!room) return null;
    if (!on) {
      this.games.delete(code);
      return this.state(code);
    }
    if (room.size < 2) return { on: false, itId: null, error: "Tag needs at least 2 players." };
    this.games.set(code, { itId: this._pick(room), passedAt: 0 });
    return this.state(code);
  }

  pass(code, fromId, toId, now = Date.now()) {
    const g = this.games.get(code);
    if (!g) return { ok: false, error: "Tag is off." };
    if (g.itId !== fromId) return { ok: false, error: "You are not IT." };
    if (now - g.passedAt < COOLDOWN_MS) return { ok: false, error: "Too soon." };
    const room = this.rooms.rooms.get(code);
    const a = room?.get(fromId);
    const b = room?.get(toId);
    if (!a || !b || fromId === toId) return { ok: false, error: "Not in your squad." };
    const d = Math.hypot(a.x - b.x, a.y - b.y) * METERS_PER_TILE;
    if (d > SERVER_RANGE_M) return { ok: false, error: "Too far apart." };
    g.itId = toId;
    g.passedAt = now;
    return { ok: true, ...this.state(code), fromName: a.name, toName: b.name, distanceM: Math.round(d * 10) / 10 };
  }

  /** Call after a member left. Returns the new state if it changed, else null. */
  onLeave(code, leftId) {
    const g = this.games.get(code);
    if (!g) return null;
    const room = this.rooms.rooms.get(code);
    if (!room || room.size < 2) {
      this.games.delete(code);
      return { on: false, itId: null };
    }
    if (g.itId === leftId) {
      g.itId = this._pick(room);
      g.passedAt = Date.now();
      return this.state(code);
    }
    return null;
  }
}

module.exports = { TagGames, COOLDOWN_MS, SERVER_RANGE_M, METERS_PER_TILE };

