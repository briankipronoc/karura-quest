/**
 * walk-history.js — Walk history, weekly totals, group spread & turn-by-turn helpers.
 * Pure, DOM-free functions so they can be unit-tested in Node and imported in the SPA.
 */

export const WALK_HISTORY_KEY = "kq:walk_history:v1";
export const SPOT_COUNTS_KEY = "kq:spot_counts:v1";

/**
 * Load saved walks from localStorage (most recent first).
 * @param {{ getItem: (k:string)=>string|null }} [store]
 */
export function loadWalkHistory(store = globalThis.localStorage) {
  try {
    const raw = store?.getItem(WALK_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/**
 * Persist a completed walk (max 30 recent walks). Ignores empty < 30m walks.
 * @param {{ trailName: string, km: number, steps: number, minutes: number, dateIso?: string }} entry
 * @param {{ getItem: (k:string)=>string|null, setItem: (k:string, v:string)=>void }} [store]
 */
export function saveFinishedWalk(entry, store = globalThis.localStorage) {
  if (!entry || (!Number.isFinite(entry.km) && !Number.isFinite(entry.steps))) return loadWalkHistory(store);
  const km = Math.max(0, Math.round((Number(entry.km) || 0) * 100) / 100);
  const steps = Math.max(0, Math.round(Number(entry.steps) || 0));
  const minutes = Math.max(1, Math.round(Number(entry.minutes) || 1));
  if (km < 0.03 && steps < 30) return loadWalkHistory(store);

  const list = loadWalkHistory(store);
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    trailName: String(entry.trailName || "Karura Trail").slice(0, 60),
    km,
    steps,
    minutes,
    dateIso: entry.dateIso || new Date().toISOString(),
  };
  const next = [item, ...list].slice(0, 30);
  try {
    store?.setItem(WALK_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota */
  }
  return next;
}

/**
 * Compute totals for the last 7 days.
 * @param {Array<{ km?: number, steps?: number, minutes?: number, dateIso?: string }>} history
 * @param {number} [nowMs]
 */
export function getWeeklyTotals(history = [], nowMs = Date.now()) {
  const cutoff = nowMs - 7 * 24 * 60 * 60 * 1000;
  let walks = 0;
  let km = 0;
  let steps = 0;
  let minutes = 0;
  for (const w of history) {
    const t = Date.parse(w?.dateIso || "");
    if (!Number.isFinite(t) || t < cutoff) continue;
    walks += 1;
    km += Number(w.km) || 0;
    steps += Number(w.steps) || 0;
    minutes += Number(w.minutes) || 0;
  }
  return {
    walks,
    km: Math.round(km * 100) / 100,
    steps: Math.round(steps),
    minutes: Math.round(minutes),
  };
}

/**
 * Compute bounding box for you + all peers and spot anyone falling far behind (>400m).
 * @param {{ x: number, y: number }} selfPos
 * @param {Iterable<{ id?: string, name?: string, x?: number, y?: number }>} peers
 * @param {number} [metersPerTile]
 */
export function findPartySpread(selfPos, peers, metersPerTile = 95) {
  const pts = [{ x: selfPos.x, y: selfPos.y }];
  let farthest = null;
  for (const p of peers || []) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
    pts.push({ x: p.x, y: p.y });
    const distM = Math.round(Math.hypot(p.x - selfPos.x, p.y - selfPos.y) * metersPerTile);
    if (!farthest || distM > farthest.distM) {
      farthest = { id: p.id, name: p.name || "Explorer", distM };
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of pts) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    count: pts.length,
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    span: { w: Math.max(2, maxX - minX + 2), h: Math.max(2, maxY - minY + 2) },
    farthestBehind: farthest && farthest.distM >= 400 ? farthest : null,
  };
}

/**
 * Return a concise turn-by-turn prompt for the next upcoming junction or destination.
 * @param {Array<{ x: number, y: number }>} routePoints
 * @param {{ x: number, y: number }} playerPos
 * @param {Array<any>} markers
 * @param {number} [metersPerTile]
 */
export function getNextTurnPrompt(routePoints, playerPos, markers = [], metersPerTile = 95) {
  if (!Array.isArray(routePoints) || routePoints.length < 2) return "";
  const end = routePoints[routePoints.length - 1];
  const endDistM = Math.round(Math.hypot(end.x - playerPos.x, end.y - playerPos.y) * metersPerTile);
  if (endDistM <= 45) return "Arriving at destination";

  // Find the first marker along the route ahead of the player (>45m away from player, within 50m of route)
  let nextHop = null;
  let bestRouteIdx = Infinity;
  for (const m of markers) {
    if (!m?.position) continue;
    const mx = m.position.x + 0.5;
    const my = m.position.y + 0.5;
    const dPlayerM = Math.hypot(mx - playerPos.x, my - playerPos.y) * metersPerTile;
    if (dPlayerM < 55) continue;
    for (let i = 1; i < routePoints.length; i += 1) {
      const dRouteM = Math.hypot(mx - routePoints[i].x, my - routePoints[i].y) * metersPerTile;
      if (dRouteM <= 55 && i < bestRouteIdx) {
        bestRouteIdx = i;
        nextHop = { marker: m, distM: Math.round(dPlayerM / 10) * 10 };
        break;
      }
    }
  }
  if (nextHop) {
    return `Head via J${nextHop.marker.junctionNumber} (${nextHop.marker.name}) · ${nextHop.distM} m`;
  }
  return `Continue ${endDistM >= 1000 ? `${(endDistM / 1000).toFixed(2)} km` : `${Math.round(endDistM / 10) * 10} m`} along trail`;
}

/**
 * Load per-landmark visit counts ({ [poiId]: count }).
 * @param {{ getItem: (k:string)=>string|null }} [store]
 */
export function loadSpotCounts(store = globalThis.localStorage) {
  try {
    const raw = store?.getItem(SPOT_COUNTS_KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" ? obj : {};
  } catch {
    return {};
  }
}

/**
 * Increment visit count for a landmark and return the new count.
 * @param {string} poiId
 * @param {{ getItem: (k:string)=>string|null, setItem: (k:string, v:string)=>void }} [store]
 */
export function incrementSpotCount(poiId, store = globalThis.localStorage) {
  if (!poiId) return 0;
  const counts = loadSpotCounts(store);
  const next = (Number(counts[poiId]) || 0) + 1;
  counts[poiId] = next;
  try {
    store?.setItem(SPOT_COUNTS_KEY, JSON.stringify(counts));
  } catch {
    /* ignore */
  }
  return next;
}

/**
 * Aggregate how many times each trail has been completed + total stats.
 * @param {Array<{ trailName?: string, km?: number }>} history
 */
export function getTrailStats(history = []) {
  const byTrail = new Map();
  let totalKm = 0;
  for (const w of history) {
    const name = String(w?.trailName || "Karura Trail");
    totalKm += Number(w?.km) || 0;
    byTrail.set(name, (byTrail.get(name) || 0) + 1);
  }
  const trails = [...byTrail.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  return {
    totalWalks: history.length,
    totalKm: Math.round(totalKm * 100) / 100,
    trails,
  };
}

/**
 * Return a warm milestone congratulation message if the walker hit a notable number.
 * @param {{ weeklyWalks: number, totalWalks: number, trailName?: string, trailCount?: number }} stats
 * @returns {string|null}
 */
export function getMilestoneMessage({ weeklyWalks = 0, totalWalks = 0, trailName = "", trailCount = 0 } = {}) {
  if (weeklyWalks === 20) return "🎉 20 walks this week! Unstoppable Karura legend!";
  if (weeklyWalks === 10) return "🔥 10 walks this week — incredible consistency!";
  if (weeklyWalks === 5) return "🌿 5 walks this week! You're owning the forest!";
  if (totalWalks === 50) return "🏆 50 walks logged on Karura Quest!";
  if (totalWalks === 20) return "🏅 20 walks logged! True Karura regular.";
  if (totalWalks === 10) return "🌟 10th walk complete! You know these trails well.";
  if (totalWalks === 1) return "🌲 First walk in the books! Welcome to Karura Quest.";
  if (trailCount === 5 || trailCount === 10 || trailCount === 20) {
    return `✨ ${trailCount}x on ${trailName} — you know every bend!`;
  }
  return null;
}

/**
 * Build a valid GPX 1.1 XML string from walked tile points for Strava / Garmin export.
 * @param {{ trailName?: string, points?: Array<{x:number,y:number}>, bbox: {north:number,south:number,west:number,east:number}, gridW?: number, gridH?: number, dateIso?: string }} opts
 */
export function buildWalkGpx({
  trailName = "Karura Trail",
  points = [],
  bbox,
  gridW = 32,
  gridH = 22,
  dateIso = new Date().toISOString(),
} = {}) {
  const safeName = String(trailName).replace(/[<>&]/g, "");
  const trkpts = (points || [])
    .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
    .map((p) => {
      const lng = bbox.west + (p.x / gridW) * (bbox.east - bbox.west);
      const lat = bbox.north - (p.y / gridH) * (bbox.north - bbox.south);
      return `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"></trkpt>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Karura Quest" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${safeName}</name><time>${dateIso}</time></metadata>
  <trk><name>${safeName}</name><trkseg>
${trkpts}
  </trkseg></trk>
</gpx>`;
}

