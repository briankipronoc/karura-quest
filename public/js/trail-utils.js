/**
 * trail-utils.js — Pure, DOM-free utility functions for Karura Quest.
 *
 * Extracted so they can be imported both from app.js (browser) and from
 * Node.js unit-test files without triggering DOM/localStorage errors.
 *
 * Functions:
 *   extractWildlifeEmoji(text)   – classify free-text trail note → emoji
 *   recommendKaruraRoute(opts)   – 3-question trail recommender (pure)
 *   getLocalIcePhone(store)      – read ICE phone from storage adapter
 *   setLocalIcePhone(raw, store) – write ICE phone to storage adapter
 */

/** @typedef {"🐒"|"🦌"|"🦅"|null} WildlifeEmoji */

/**
 * Detects a wildlife emoji from free-text trail note content.
 * @param {string} text
 * @returns {WildlifeEmoji}
 */
export function extractWildlifeEmoji(text = "") {
  const raw = String(text || "");
  if (raw.includes("🐒") || /\b(monkey|monkeys|colobus|sykes|baboon)\b/i.test(raw)) return "🐒";
  if (raw.includes("🦌") || /\b(duiker|antelope|deer|bushbuck|dik-?dik)\b/i.test(raw)) return "🦌";
  if (raw.includes("🦅") || /\b(eagle|hawk|kingfisher|hornbill|bird|owl|sunbird)\b/i.test(raw)) return "🦅";
  return null;
}

/**
 * Computes the best Karura trail based on 3 cozy recommender answers.
 * @param {{ who?: string, vibe?: string, time?: string }} opts
 *   who  ∈ { "kids", "dogs", "solo" }
 *   vibe ∈ { "sweat", "chill", "scenic" }
 *   time ∈ { "1hr", "2hr" }
 * @returns {{ routeId: string, focusPoiId: string|null, name: string, badge: string|null, reason: string }}
 */
export function recommendKaruraRoute({ who = "solo", vibe = "scenic", time = "1hr" } = {}) {
  if (who === "kids" && vibe === "chill") {
    return {
      routeId: "route-5km-yellow",
      focusPoiId: "kfeet-playground-maze",
      name: "5km Waterfall & KFEET Loop",
      badge: "kfeet-master",
      reason: "Family favorite passing Lily Lake, the 50ft Waterfall, and the KFEET hedge maze.",
    };
  }
  if (who === "kids" && vibe === "scenic") {
    return {
      routeId: "route-5km-yellow",
      focusPoiId: "lily-lake-promenade",
      name: "Lily Lake & 5km Waterfall",
      badge: null,
      reason: "Calm shaded path along the Lily Lake promenade ideal for small explorers.",
    };
  }
  if (who === "kids" && vibe === "sweat") {
    return {
      routeId: "route-10km-blue",
      focusPoiId: "water-stop-sprint-strip",
      name: "10km Sprint & Water Stop",
      badge: "speed-demon",
      reason: "Energetic kids' running loop with a sprint strip and cool water stop mid-way.",
    };
  }
  if (who === "dogs") {
    return {
      routeId: time === "2hr" ? "route-15km-green" : "route-10km-blue",
      focusPoiId: "monkey-corner",
      name: time === "2hr" ? "10km Caves & River Trail" : "5km Waterfall & Panya Loop",
      badge: null,
      reason:
        "Shaded murram trails with river crossings and plenty of sniff stops — dogs love the Monkey Corner junction.",
    };
  }
  // solo / couple
  if (vibe === "sweat") {
    return {
      routeId: "route-15km-green",
      focusPoiId: "sigiria-gate",
      name: "15km Full Forest Circuit",
      badge: "trail-blazer",
      reason: "Full forest circuit tackling Junction 12 hill climbs, Sigiria ridge, and Ruaka valley.",
    };
  }
  if (vibe === "sweat" && time === "1hr") {
    return {
      routeId: "route-10km-blue",
      focusPoiId: "mau-mau-caves",
      name: "10km Caves Run",
      badge: null,
      reason: "Fast-paced murram track connecting the Sprint Strip, Junction 12 climb, and Caves.",
    };
  }
  if (vibe === "scenic" && time === "2hr") {
    if (who === "solo") {
      return {
        routeId: "panya-secret-waterfall",
        focusPoiId: "secret-second-waterfall",
        name: "Secret 2nd Waterfall Panya",
        badge: "secret-waterfall-finder",
        reason: "Hidden upper cascade accessible only via the River Gorge Panya footpath.",
      };
    }
    return {
      routeId: "route-15km-green",
      focusPoiId: "waterfall-bench-deck",
      name: "10km Caves & Secret Waterfall",
      badge: "explorer-supreme",
      reason: "Unhurried 15 km loop catching both waterfalls, the bamboo bend, and the Ruaka viewpoint.",
    };
  }
  // default: solo scenic 1hr
  return {
    routeId: "route-5km-yellow",
    focusPoiId: "waterfall-bench-deck",
    name: "5km Waterfall Loop",
    badge: "waterfall-watcher",
    reason: "Classic first-visit loop — Lily Lake, the 50ft waterfall, and a bench with a view.",
  };
}

const ICE_STORAGE_KEY = "kq:ice_phone";

/**
 * Read the emergency ICE phone number from a storage adapter.
 * @param {{ getItem: (k:string)=>string|null }} [store] defaults to globalThis.localStorage
 * @returns {string}
 */
export function getLocalIcePhone(store = globalThis.localStorage) {
  try {
    return (store?.getItem(ICE_STORAGE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

/**
 * Write the emergency ICE phone number to a storage adapter (localStorage only).
 * Returns the sanitised string that was stored (digits + + only).
 * @param {string} raw
 * @param {{ setItem: (k:string, v:string)=>void, getItem: (k:string)=>string|null }} [store]
 * @returns {string}
 */
export function setLocalIcePhone(raw = "", store = globalThis.localStorage) {
  const sanitised = String(raw || "").replace(/[^\d+\s\-()]/g, "").trim();
  try {
    if (store) store.setItem(ICE_STORAGE_KEY, sanitised);
  } catch {
    /* quota / private-mode — silent */
  }
  return sanitised;
}

