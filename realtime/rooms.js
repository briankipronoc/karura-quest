"use strict";
const crypto = require("crypto");

const GRID_W = 32;
const GRID_H = 22;
const MODES = new Set(["hiker", "runner", "cyclist"]);
const CONSONANTS = "BCDFGHJKLMNPRSTVWZ";
const VOWELS = "AEIOU";
const pick = (s) => s[crypto.randomInt(s.length)];

/** Pronounceable CVCV code (e.g. "KIDO") so squads can shout it across a car park. */
const randomCode = () => pick(CONSONANTS) + pick(VOWELS) + pick(CONSONANTS) + pick(VOWELS);

/** Any 4 letters are valid on join (CHUI, DUMA...). Returns null if malformed. */
function normalizeCode(raw) {
  const s = String(raw ?? "").trim().toUpperCase();
  return /^[A-Z]{4}$/.test(s) ? s : null;
}

/** Validates an untrusted position payload. Returns a clean {x,y,mode} or null. */
function cleanPos(p) {
  if (!p || typeof p !== "object") return null;
  const { x, y, mode } = p;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return null;
  return { x, y, mode: MODES.has(mode) ? mode : "hiker" };
}

/**
 * v1.3 vector map: positions are continuous tile units (a point on a trail curve),
 * so floats are valid. Still bounded to the map and rounded to 3 decimals.
 */
function cleanPosPrecise(p) {
  if (!p || typeof p !== "object") return null;
  const { x, y, mode } = p;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return null;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, mode: MODES.has(mode) ? mode : "hiker" };
}

/** Letters, numbers, space, apostrophe, hyphen only. Falls back to "Explorer". */
function cleanName(raw, isClean = () => true) {
  const s = String(raw ?? "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} '\-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  return s.length >= 2 && isClean(s) ? s : "Explorer";
}

/** Token bucket. One per socket, garbage-collected with it. */
class TokenBucket {
  constructor(capacity, perSecond) {
    this.capacity = capacity;
    this.rate = perSecond / 1000;
    this.tokens = capacity;
    this.at = Date.now();
  }
  take(now = Date.now()) {
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.at) * this.rate);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

const publicOf = (m) => ({
  id: m.id,
  name: m.name,
  x: m.x,
  y: m.y,
  mode: m.mode,
  ...(m.avatarColor ? { avatarColor: m.avatarColor } : {}),
  ...(m.clientId ? { clientId: m.clientId } : {}),
});

/**
 * In-memory squads. A room exists only while it has members, so there is nothing
 * to expire: the last leave() deletes it.
 */
class Rooms {
  constructor({ maxPerRoom = 8, maxRooms = 500, isSafeCode = () => true } = {}) {
    this.maxPerRoom = maxPerRoom;
    this.maxRooms = maxRooms;
    this.isSafeCode = isSafeCode;
    this.rooms = new Map(); // code -> Map<id, member>
    this.byMember = new Map(); // id -> code
  }

  get size() { return this.rooms.size; }
  get bySocket() { return this.byMember; }
  codeOf(id) { return this.byMember.get(id) ?? null; }

  /**
   * Evicts any stale ghost sockets in `room` belonging to the same `clientId`
   * (e.g. when a user's connection drops in a forest dead zone and reconnects
   * with a new socket.id before pingTimeout expires).
   */
  _evictStaleClient(room, member) {
    const evictedIds = [];
    if (!member.clientId) return evictedIds;
    for (const [existingId, existingMember] of room.entries()) {
      if (existingId !== member.id && existingMember.clientId === member.clientId) {
        room.delete(existingId);
        this.byMember.delete(existingId);
        evictedIds.push(existingId);
      }
    }
    return evictedIds;
  }

  create(member) {
    if (this.rooms.size >= this.maxRooms) return { ok: false, error: "The forest is busy. Try again in a minute." };
    let code = null;
    for (let i = 0; i < 25 && !code; i++) {
      const c = randomCode();
      if (!this.rooms.has(c) && this.isSafeCode(c)) code = c;
    }
    if (!code) return { ok: false, error: "Couldn't make a code. Try again." };
    this.rooms.set(code, new Map([[member.id, member]]));
    this.byMember.set(member.id, code);
    return { ok: true, code, peers: [], evictedIds: [] };
  }

  join(rawCode, member) {
    const code = normalizeCode(rawCode);
    if (!code) return { ok: false, error: "Codes are 4 letters." };
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: "No squad with that code." };
    const evictedIds = this._evictStaleClient(room, member);
    if (!room.has(member.id) && room.size >= this.maxPerRoom) return { ok: false, error: "That squad is full." };
    room.set(member.id, member);
    this.byMember.set(member.id, code);
    return { ok: true, code, peers: this.peers(code, member.id), evictedIds };
  }

  /** Joins `rawCode` if it exists, or creates it on the spot (used by `join_room`). */
  joinOrCreate(rawCode, member) {
    const code = normalizeCode(rawCode);
    if (!code) return { ok: false, error: "Codes are 4 letters." };
    let room = this.rooms.get(code);
    if (!room) {
      if (this.rooms.size >= this.maxRooms) return { ok: false, error: "The forest is busy. Try again in a minute." };
      room = new Map();
      this.rooms.set(code, room);
    }
    const evictedIds = this._evictStaleClient(room, member);
    if (!room.has(member.id) && room.size >= this.maxPerRoom) return { ok: false, error: "That squad is full." };
    room.set(member.id, member);
    this.byMember.set(member.id, code);
    return { ok: true, code, peers: this.peers(code, member.id), evictedIds };
  }

  leave(id) {
    const code = this.byMember.get(id);
    if (!code) return null;
    this.byMember.delete(id);
    const room = this.rooms.get(code);
    room.delete(id);
    const empty = room.size === 0;
    if (empty) this.rooms.delete(code);
    return { code, empty };
  }

  peers(code, exceptId) {
    const room = this.rooms.get(code);
    return room ? [...room.values()].filter((m) => m.id !== exceptId).map(publicOf) : [];
  }

  /** Mutates the member in place. Returns the room code, or null if not in a room. */
  move(id, pos) {
    const code = this.byMember.get(id);
    const m = code && this.rooms.get(code)?.get(id);
    if (!m) return null;
    m.x = pos.x; m.y = pos.y; m.mode = pos.mode;
    return code;
  }
}

module.exports = { Rooms, TokenBucket, cleanPos, cleanPosPrecise, cleanName, normalizeCode, randomCode, publicOf, GRID_W, GRID_H };
