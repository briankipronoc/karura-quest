/**
 * Tag mode, client side (v1.3). Distance maths + collision decision. The server is
 * authoritative for who is IT; the client only proposes a pass when IT is within range.
 */
import { METERS_PER_TILE } from "./vector-nav.js";

export const TAG_RADIUS_M = 5;
export const TAG_COOLDOWN_MS = 3000;

/** Distance in metres between two tile-unit positions. */
export function distanceMeters(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) * METERS_PER_TILE;
}

/**
 * Returns the peer id that IT should tag, or null.
 * @param {{isIt:boolean,self:{x,y},peers:Iterable<{id,x,y}>,now:number,lastPassAt:number}} s
 */
export function findTagTarget({ isIt, self, peers, now, lastPassAt = 0, radiusM = TAG_RADIUS_M }) {
  if (!isIt || !self || now - lastPassAt < TAG_COOLDOWN_MS) return null;
  let best = null;
  let bestD = Infinity;
  for (const p of peers) {
    const d = distanceMeters(self, p);
    if (d <= radiusM && d < bestD) {
      best = p.id;
      bestD = d;
    }
  }
  return best;
}

