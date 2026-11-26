import { GRID_W, GRID_H, GPS_BBOX } from "./config.js";

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG_AT_EQ = 111_320;

/**
 * Maps WGS84 lat/lng to continuous grid coordinates (0..W, 0..H, origin top-left,
 * north up). Linear is accurate to well under a tile over a ~4km box.
 * `x`/`y` are clamped for drawing; `inside` says whether the fix was in the box.
 */
export function latLngToGrid(lat, lng, bbox = GPS_BBOX, w = GRID_W, h = GRID_H) {
  const fx = (lng - bbox.west) / (bbox.east - bbox.west);
  const fy = (bbox.north - lat) / (bbox.north - bbox.south);
  const inside = fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  const x = clamp(fx) * w;
  const y = clamp(fy) * h;
  return { x, y, tx: Math.min(w - 1, Math.floor(x)), ty: Math.min(h - 1, Math.floor(y)), inside };
}

/**
 * Calibrated multi-anchor GPS-to-grid projection using real Karura junction WGS84 coordinates.
 * Uses inverse-distance weighted (IDW) interpolation across the 3 nearest calibrated markers
 * so winding valley trails (Waterfall J14, Lily Lake J7, Caves J16) snap accurately.
 */
export function latLngToCalibratedGrid(lat, lng, markers = [], bbox = GPS_BBOX, w = GRID_W, h = GRID_H) {
  const base = latLngToGrid(lat, lng, bbox, w, h);
  const anchors = Array.isArray(markers)
    ? markers.filter(
        (m) =>
          m?.position &&
          typeof m.position.gpsLat === "number" &&
          typeof m.position.gpsLng === "number" &&
          typeof m.position.x === "number" &&
          typeof m.position.y === "number",
      )
    : [];
  if (anchors.length < 3) return base;

  const ranked = anchors
    .map((m) => {
      const dLat = (lat - m.position.gpsLat) * M_PER_DEG_LAT;
      const dLng = (lng - m.position.gpsLng) * M_PER_DEG_LNG_AT_EQ;
      const distM = Math.hypot(dLat, dLng);
      return { x: m.position.x, y: m.position.y, distM };
    })
    .sort((a, b) => a.distM - b.distM);

  if (ranked[0].distM <= 35) {
    return {
      x: ranked[0].x,
      y: ranked[0].y,
      tx: ranked[0].x,
      ty: ranked[0].y,
      inside: base.inside,
      snapped: true,
    };
  }

  const top3 = ranked.slice(0, 3);
  let wSum = 0;
  let wx = 0;
  let wy = 0;
  for (const a of top3) {
    const weight = 1 / Math.pow(Math.max(20, a.distM), 2);
    wSum += weight;
    wx += a.x * weight;
    wy += a.y * weight;
  }
  const idwX = wx / wSum;
  const idwY = wy / wSum;
  // Blend 65% calibrated anchor triangulation + 35% global bounding box
  const x = Math.max(0, Math.min(w - 1, idwX * 0.65 + base.x * 0.35));
  const y = Math.max(0, Math.min(h - 1, idwY * 0.65 + base.y * 0.35));
  return {
    x,
    y,
    tx: Math.min(w - 1, Math.round(x)),
    ty: Math.min(h - 1, Math.round(y)),
    inside: base.inside,
  };
}

/** Approx. ground size of one tile, for scaling the accuracy ring. */
export function metersPerTile(bbox = GPS_BBOX, w = GRID_W, h = GRID_H) {
  const midLat = ((bbox.north + bbox.south) / 2) * (Math.PI / 180);
  const mx = ((bbox.east - bbox.west) * M_PER_DEG_LNG_AT_EQ * Math.cos(midLat)) / w;
  const my = ((bbox.north - bbox.south) * M_PER_DEG_LAT) / h;
  return (mx + my) / 2;
}

/** Exponential smoothing. Resets on a big jump so a fresh fix doesn't glide across the map. */
export function createSmoother(alpha = 0.35, jumpTiles = 4) {
  let cur = null;
  return {
    push(x, y) {
      if (!cur || Math.hypot(x - cur.x, y - cur.y) > jumpTiles) cur = { x, y };
      else cur = { x: cur.x + (x - cur.x) * alpha, y: cur.y + (y - cur.y) * alpha };
      return cur;
    },
    reset() { cur = null; },
  };
}

/**
 * Thin watchPosition wrapper. Clears the watch when `signal` aborts or stop() is called.
 * onError receives { code: 'unsupported'|'denied'|'unavailable'|'timeout', message }.
 */
export function watchGps({ onFix, onError, signal, options }) {
  if (!("geolocation" in navigator)) {
    onError({ code: "unsupported", message: "This device has no GPS." });
    return () => {};
  }
  const CODES = { 1: "denied", 2: "unavailable", 3: "timeout" };
  const MSG = {
    denied: "Location is blocked. Allow it in your browser settings.",
    unavailable: "Can't get a fix right now.",
    timeout: "Can't find you. Try a clearer patch of sky.",
  };
  let id = navigator.geolocation.watchPosition(
    onFix,
    (e) => { const code = CODES[e.code] || "unavailable"; onError({ code, message: MSG[code] }); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000, ...options },
  );
  const stop = () => { if (id != null) { navigator.geolocation.clearWatch(id); id = null; } };
  signal?.addEventListener("abort", stop, { once: true });
  return stop;
}

