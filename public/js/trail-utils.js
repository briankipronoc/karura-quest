/**
 * trail-utils.js — pure, DOM-free helpers shared by the app and the unit tests.
 *
 *   extractWildlifeEmoji(text)      free-text note -> wildlife pin emoji
 *   recommendKaruraRoute(answers)   3-question trail recommender
 *   getLocalIcePhone / setLocalIcePhone   emergency contact, localStorage only
 *   isNearKarura(lat, lng, markers) are we physically in/near the forest?
 *   formatDuration / formatPace     stopwatch + pace text
 *   estimateBpm(cadence)            rough heart-rate estimate from walking cadence
 */

/** Wildlife emoji for a trail note, or null. */
export function extractWildlifeEmoji(text = "") {
  const raw = String(text || "");
  if (raw.includes("🐒") || /\b(monkey|monkeys|colobus|sykes|baboon)\b/i.test(raw)) return "🐒";
  if (raw.includes("🦌") || /\b(duiker|antelope|deer|bushbuck|dik-?dik)\b/i.test(raw)) return "🦌";
  if (raw.includes("🦅") || /\b(eagle|hawk|kingfisher|hornbill|bird|owl|sunbird)\b/i.test(raw)) return "🦅";
  return null;
}

/**
 * Best Karura trail for 3 answers:
 *   who  in { "kids", "dogs", "solo" }
 *   vibe in { "sweat", "chill", "scenic" }
 *   time in { "1hr", "2hr" }
 */
export function recommendKaruraRoute({ who = "solo", vibe = "scenic", time = "1hr" } = {}) {
  if (who === "kids" && vibe === "chill") {
    return {
      routeId: "benches",
      focusPoiId: "lily-lake-promenade",
      name: "Lily Lake Promenade & Benches",
      badge: "Step-Free · ~2.5 km",
      reason: "Flat, shady lakeside loop with four benches and easy access to Monkey Corner.",
    };
  }
  if (who === "kids" && time === "2hr") {
    return {
      routeId: "route-5km-yellow",
      focusPoiId: "kfeet-playground",
      name: "5km Waterfall & KFEET Loop",
      badge: "5 km · ~1.5–2 hrs",
      reason: "Family favorite passing Lily Lake, the 50ft Waterfall, and the KFEET hedge maze.",
    };
  }
  if (vibe === "chill" && time === "1hr") {
    return {
      routeId: "route-5km-yellow",
      focusPoiId: "lily-lake-promenade",
      name: "Lily Lake & 5km Waterfall",
      badge: "5 km · ~1 hr",
      reason: "Relaxed shaded murram trail with plenty of benches and river views.",
    };
  }
  if (vibe === "sweat" && time === "2hr") {
    return {
      routeId: "route-15km-green",
      focusPoiId: "junction-12-hill",
      name: "15km Perimeter Endurance Loop",
      badge: "15 km · ~2.5 hrs",
      reason: "Full forest circuit tackling Junction 12 hill climbs, Sigiria ridge, and Ruaka valley.",
    };
  }
  if (vibe === "sweat" && time === "1hr") {
    return {
      routeId: "route-10km-blue",
      focusPoiId: "runner-water-sprint",
      name: "10km Caves & Sprint Strip",
      badge: "10 km · ~1 hr brisk",
      reason: "Fast-paced murram track connecting the Sprint Strip, Junction 12 climb, and Caves.",
    };
  }
  if (who === "dogs" && vibe === "scenic") {
    return {
      routeId: "route-10km-blue",
      focusPoiId: "mau-mau-caves",
      name: time === "2hr" ? "10km Caves & River Trail" : "5km Waterfall & Panya Loop",
      badge: time === "2hr" ? "10 km · ~2 hrs" : "5 km · ~1 hr",
      reason: "Wide leafy trails with shaded water stops and quiet forest corridors.",
    };
  }
  if (who === "solo" && vibe === "scenic") {
    return time === "2hr"
      ? {
          routeId: "route-10km-blue",
          focusPoiId: "secret-second-waterfall",
          name: "10km Caves & Secret Waterfall",
          badge: "10 km · ~2 hrs",
          reason: "Follow the caves track and slip onto the River Gorge Panya to find the Secret 2nd Falls.",
        }
      : {
          routeId: "panya",
          focusPoiId: "secret-second-waterfall",
          name: "Secret 2nd Waterfall Panya",
          badge: "Hidden Shortcuts · ~1 hr",
          reason: "Take the quiet Bamboo Culvert & River Gorge Panya past both waterfalls.",
        };
  }
  return {
    routeId: "route-5km-yellow",
    focusPoiId: "waterfall-bench-deck",
    name: "5km Waterfall Loop",
    badge: "5 km · ~1 hr",
    reason: "Karura's classic scenic trail past Lily Lake, Monkey Corner, and the 50ft Falls.",
  };
}

export const ICE_STORAGE_KEY = "kq:ice_phone";

/** Emergency contact. Lives in localStorage only and is never sent to the server. */
export function getLocalIcePhone(store = globalThis.localStorage) {
  try {
    return (store?.getItem(ICE_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setLocalIcePhone(raw, store = globalThis.localStorage) {
  const clean = String(raw || "")
    .replace(/[^\d+\s()-]/g, "")
    .trim()
    .slice(0, 24);
  try {
    if (clean) store?.setItem(ICE_STORAGE_KEY, clean);
    else store?.removeItem(ICE_STORAGE_KEY);
  } catch {
    /* private mode / quota: ignore */
  }
  return clean;
}

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG = 111_320 * Math.cos((1.24 * Math.PI) / 180);

/** Straight-line metres between two lat/lng points (fine at forest scale). */
export function approxMeters(aLat, aLng, bLat, bLng) {
  return Math.hypot((aLat - bLat) * M_PER_DEG_LAT, (aLng - bLng) * M_PER_DEG_LNG);
}

/**
 * True when a GPS fix is within `maxMeters` of any known junction. Used to tell
 * "standing in Karura" from "browsing from home". The default of 900 m covers the
 * whole forest edge (Sigiria Gate to Gate C) without counting nearby estates.
 */
export function isNearKarura(lat, lng, markers = [], maxMeters = 900) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  for (const m of markers) {
    const p = m?.position;
    if (!p || !Number.isFinite(p.gpsLat) || !Number.isFinite(p.gpsLng)) continue;
    if (approxMeters(lat, lng, p.gpsLat, p.gpsLng) <= maxMeters) return true;
  }
  return false;
}

/** 83000 -> "1:23", 3725000 -> "1:02:05". */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Seconds per km -> `12'30"`, or "--" when unknown. */
export function formatPace(secPerKm) {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0 || secPerKm > 3600) return "--";
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return s === 60 ? `${m + 1}'00"` : `${m}'${String(s).padStart(2, "0")}"`;
}

/** Rough BPM from steps per minute. An estimate, not a medical reading. */
export function estimateBpm(stepsPerMin) {
  if (!Number.isFinite(stepsPerMin)) return null;
  if (stepsPerMin < 5) return 76;
  return Math.min(162, Math.round(76 + stepsPerMin * 0.48));
}

export const ACTIVITY_META = {
  hiker: { label: "Walk", emoji: "🥾" },
  runner: { label: "Run", emoji: "🏃" },
  cyclist: { label: "Ride", emoji: "🚲" },
};

/**
 * Infer activity mode from GPS ground speed (km/h).
 * @param {number} speedKmh
 * @returns {"hiker"|"runner"|"cyclist"}
 */
export function detectActivityFromSpeed(speedKmh) {
  if (!Number.isFinite(speedKmh) || speedKmh < 0) return "hiker";
  if (speedKmh >= 11) return "cyclist";
  if (speedKmh >= 6.5) return "runner";
  return "hiker";
}

/**
 * Estimate calories burned based on activity mode, steps and km.
 * @param {{ steps?: number, km?: number, activityMode?: string }} opts
 * @returns {number}
 */
export function estimateCalories({ steps = 0, km = 0, activityMode = "hiker" } = {}) {
  const s = Math.max(0, Number(steps) || 0);
  const d = Math.max(0, Number(km) || 0);
  if (activityMode === "cyclist") return Math.round(d * 32);
  if (activityMode === "runner") return Math.round(Math.max(s * 0.062, d * 68));
  return Math.round(Math.max(s * 0.042, d * 52));
}

/**
 * Return positive elevation gain in meters between two GPS altitude readings,
 * filtering out <2m GPS vertical jitter.
 * @param {number|null} prevAlt
 * @param {number|null} nextAlt
 * @returns {{ gain: number, anchor: number|null }}
 */
export function computeElevationGain(prevAlt, nextAlt) {
  if (!Number.isFinite(nextAlt)) return { gain: 0, anchor: Number.isFinite(prevAlt) ? prevAlt : null };
  if (!Number.isFinite(prevAlt)) return { gain: 0, anchor: nextAlt };
  const diff = nextAlt - prevAlt;
  if (diff >= 2 && diff <= 40) return { gain: Math.round(diff), anchor: nextAlt };
  if (diff <= -2 && diff >= -40) return { gain: 0, anchor: nextAlt };
  return { gain: 0, anchor: prevAlt };
}

/**
 * Find junctions by name, number ("J14" or "14"), category, or what they offer
 * ("bench", "shade", "step-free"). Best matches first. Empty query returns [].
 * @param {Array<any>} markers
 * @param {string} query
 */
export function searchMarkers(markers = [], query = "") {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const jm = q.match(/^j?\s*(\d{1,2})$/);
  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const m of markers) {
    const title = String(m?.popup?.title || m?.name || "").toLowerCase();
    const alt = String(m?.name || "").toLowerCase();
    const summary = String(m?.popup?.summary || "").toLowerCase();
    const cat = String(m?.category || "").replace(/_/g, " ");
    const flags = [];
    if (m?.accessibility?.hasSeating) flags.push("bench seat seating rest");
    if (m?.accessibility?.wheelchairAccessible) flags.push("step-free accessible wheelchair stroller");
    if ((m?.accessibility?.canopyShadePercent || 0) >= 85) flags.push("shade shaded");
    const hay = `${title} ${alt} ${cat} ${flags.join(" ")}`;
    let score = 0;
    if (jm && Number(m?.junctionNumber) === Number(jm[1])) score += 100;
    if (title.startsWith(q) || alt.startsWith(q)) score += 60;
    if (terms.every((t) => hay.includes(t))) score += 30 + terms.length * 2;
    else if (terms.every((t) => hay.includes(t) || summary.includes(t))) score += 10;
    if (score > 0) scored.push({ m, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || (a.m.junctionNumber || 0) - (b.m.junctionNumber || 0))
    .map((s) => s.m);
}
