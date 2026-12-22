/**
 * Karura Quest v1.7 – Unified SPA Controller (`public/app.js`)
 *   - Knows when you are physically in Karura (Preview vs live); stamps and stats only count on site
 *   - Start / Pause / Finish walks with time, distance, steps, pace and estimated heart rate
 *   - Party members share live walk stats
 * Includes:
 *   - Restored, smartly-offset POI map labels + Secret 2nd Waterfall (J15) & all 5 Panya footpaths
 *   - Wildlife Sighting map emoji pins (🐒, 🦌, 🦅) from Trail Log notes
 *   - Floating Lightbulb Smart Route Recommender (3-question <dialog>)
 *   - Strict local-only Emergency Contact (ICE) on Splash + SOS/ICE HUD <dialog>
 *   - Breathable Trail Log & Warm Sand / Leaf Green Explorer's Passport UI
 */

import { getSession, rename, avatarFor, saveProfile, clearSavedProfile } from "./js/session.js";
import { GRID_W, GRID_H, TILE, T, ICONS, GPS_BBOX } from "./js/config.js";
import { FALLBACK_MAP_DATA } from "./js/fallback-map.js";
import { idx, buildGrid } from "./js/world.js";
import { METERS_PER_TILE, buildNetwork, snapToNetwork, routeBetween, createPath } from "./js/vector-nav.js";
import { createStepCounter, haversineMeters, metersToSteps } from "./js/steps.js";
import { createWalkSession } from "./js/walk-session.js";
import {
  initHoldToConfirm,
  runButtonProgress,
  updateNavIndicator,
  initSlidingNav,
  initSquash,
  initOriginAwareDialogs,
  showSkeletons,
  clearSkeletons,
} from "./js/motion.js";
import {
  extractWildlifeEmoji,
  recommendKaruraRoute,
  getLocalIcePhone,
  setLocalIcePhone,
  isNearKarura,
  formatDuration,
  formatPace,
  estimateBpm,
  ACTIVITY_META,
  searchMarkers,
  detectActivityFromSpeed,
  estimateCalories,
  computeElevationGain,
} from "./js/trail-utils.js";
import {
  loadWalkHistory,
  saveFinishedWalk,
  getWeeklyTotals,
  findPartySpread,
  getNextTurnPrompt,
  loadSpotCounts,
  incrementSpotCount,
  getTrailStats,
  getMilestoneMessage,
  buildWalkGpx,
} from "./js/walk-history.js";
import {
  startCamera,
  stopCamera,
  cameraSupported,
  CAMERA_ERRORS,
  ECO_FILTER_PHRASES,
  renderPhotoWithOverlay,
  shareOrDownloadPhoto,
} from "./js/photo.js";
import { findTagTarget, TAG_RADIUS_M } from "./js/tag.js";
import { latLngToCalibratedGrid, watchGps } from "./js/geo.js";
import {
  createClientId,
  enqueueOfflineAction,
  flushOfflineQueue,
  initOfflineSync,
} from "./js/offline-queue.js";

// ============================================================================
// 1. CONSTANTS, KFS FEE TABLE & CENTRALIZED SPA STATE
// ============================================================================
const STORAGE_PROGRESS_KEY = "kq:progress:v13";
const WALK_SPEED_KMH = 5.0;
const EXIT_GATE_IDS = ["gate-a-limuru", "gate-c-sharks", "sigiria-gate"];
const GATE_PASS_POI_IDS = new Set([
  "gate-a-limuru",
  "gate-c-sharks",
  "sigiria-gate",
  "bike-rental-repair-hub",
]);

export const KFS_RATES = {
  citizen: { adult: 100, child: 50, label: "Kenya Citizen" },
  resident: { adult: 200, child: 100, label: "Kenya Resident" },
  nonresident: { adult: 600, child: 300, label: "Non-Resident" },
  dog: 100,
  car: 200,
  bike: 500,
  paybill: "222222",
  account: "KARURA",
};

function getOrCreateTabClientId() {
  try {
    const key = "kq:clientId";
    let cid = sessionStorage.getItem(key);
    if (!cid || !/^[a-zA-Z0-9_-]{6,64}$/.test(cid)) {
      cid = createClientId().replace(/[^a-zA-Z0-9_-]/g, "");
      sessionStorage.setItem(key, cid);
    }
    return cid;
  } catch {
    return createClientId().replace(/[^a-zA-Z0-9_-]/g, "");
  }
}

const AppState = {
  currentView: "splash",
  explorationMode: "solo",
  activityMode: "hiker", // hiker | runner | cyclist
  activityAutoLocked: false,
  livePresence: { onlineNow: 1, inKaruraNow: 0 },
  partySheetOpen: false,
  poiSheetOpen: false,
  badgeModalOpen: false,
  finishModalOpen: false,
  gatePassModalOpen: false,
  soundEnabled: true,
  net: null,
  stepCounter: null,
  tag: { on: false, itId: null },
  lastUnlockedPoi: null,
  profileLocked: false,
  clientId: getOrCreateTabClientId(),
  user: {
    name: "Explorer",
    tag: "#KR-1001",
    avatarColor: "#22c55e",
    xp: 0,
    totalXp: 0,
    level: 1,
  },
  gatePass: {
    tier: "citizen",
    adults: 1,
    children: 0,
    dogs: 0,
    cars: 0,
    bikes: 0,
  },
  tilesWalked: 0,
  walkStartedAt: Date.now(),
  walkHistory: [{ x: 4.5, y: 18.5 }],
  navTarget: null,
  navRoute: null,
  roomCode: null,
  socket: null,
  socketConnected: false,
  peers: new Map(),
  pingBeacons: [],
  trailNotes: [],
  gpsFix: null,
  gpsWatchStop: null,
  mapData: null,
  grid: null,
  activeRouteFilter: "all",
  recommendedRouteId: null,
  selectedWildlifePin: "",
  selectedPoi: null,
  activeModalBadge: null,
  visitedPois: new Set(),
  presence: "checking", // checking | inside | outside | denied
  walkSession: createWalkSession(),
  estimatedBpm: null,
  elevationGainM: 0,
  _lastAltitudeM: null,
  voiceCuesEnabled: false,
  customPin: null,
  compassDeg: null,
  answeredTrivia: new Set(),
  badgeFilter: "all",
  badges: [
    {
      id: "gate-a-starter",
      title: "Gate A Trailhead",
      desc: "Started from Limuru Road (J1)",
      lore: "Entered Karura Forest at the main Limuru Road turnstiles.",
      perk: "Checkpoint JCT-01",
      xpLabel: "+100 XP",
      icon: "⛩️",
      category: "trails",
      progressText: "Visit J1 on map",
      unlocked: false,
    },
    {
      id: "lily-lake-walker",
      title: "Lily Lake Walk",
      desc: "Reach Lily Lake Promenade (J7)",
      lore: "Flat, step-free lakeside loop with four shaded benches and kingfisher sightings.",
      perk: "Checkpoint JCT-07",
      xpLabel: "+150 XP",
      icon: "🪑",
      category: "wildlife",
      progressText: "Visit J7 on map",
      unlocked: false,
    },
    {
      id: "waterfall-hiker",
      title: "50ft Waterfall",
      desc: "Reach the Karura Falls (J14)",
      lore: "Three tiers of water dropping over volcanic rock into the Karura River gorge.",
      perk: "Checkpoint JCT-14",
      xpLabel: "+200 XP",
      icon: "🌊",
      category: "trails",
      progressText: "Visit J14 on map",
      unlocked: false,
    },
    {
      id: "secret-waterfall-finder",
      title: "Secret 2nd Falls",
      desc: "Find the hidden cascade (J15)",
      lore: "Tucked off the River Gorge Secret Panya where bamboo leans over clear upper pools.",
      perk: "Checkpoint JCT-15",
      xpLabel: "+250 XP",
      icon: "🫧",
      category: "trails",
      progressText: "Explore River Gorge Panya",
      unlocked: false,
    },
    {
      id: "mau-mau-caves",
      title: "Mau Mau Caves",
      desc: "Explore the historic caves (J16)",
      lore: "Riverside limestone caves used as hideouts during the 1950s independence struggle.",
      perk: "Checkpoint JCT-16",
      xpLabel: "+250 XP",
      icon: "🦇",
      category: "trails",
      progressText: "Visit J16 on map",
      unlocked: false,
    },
    {
      id: "colobus-guard",
      title: "Monkey Corner",
      desc: "Visit the fig grove at J10",
      lore: "Home to Sykes' monkeys, black-and-white Colobus troops, and red Harvey's duikers.",
      perk: "Checkpoint JCT-10",
      xpLabel: "+150 XP",
      icon: "🐒",
      category: "wildlife",
      progressText: "Visit J10 on map",
      unlocked: false,
    },
    {
      id: "sigiria-ridge",
      title: "Sigiria Ridge",
      desc: "Reach Sigiria Gate (J32)",
      lore: "Crossed the western forest boundary overlooking Peponi Road and the Sigiria valley.",
      perk: "Checkpoint JCT-32",
      xpLabel: "+200 XP",
      icon: "🌲",
      category: "trails",
      progressText: "Visit J32 on map",
      unlocked: false,
      unlockedAt: null,
    },
    {
      id: "trail-party",
      title: "Group Walk",
      desc: "Walk with a friend in a room",
      lore: "Shared a live 4-letter group code and walked with at least one friend on the map.",
      perk: "Group Room Active",
      xpLabel: "+150 XP",
      icon: "👥",
      category: "social",
      progressText: "Needs 1+ friend in room",
      unlocked: false,
      unlockedAt: null,
    },
    {
      id: "weekly-regular",
      title: "Karura Regular",
      desc: "Walk 3 days this week",
      lore: "Returned to Karura Forest three times in a single week to build a lasting trail habit.",
      perk: "3× Weekly Explorer",
      xpLabel: "+250 XP",
      icon: "🗓️",
      category: "trails",
      progressText: "0 / 3 walks this week",
      unlocked: false,
      unlockedAt: null,
    },
  ],
  showAllStampsWhenComplete: false,
};

/** `?demo=1` lets anyone try live tracking from home (used for demos and testing). */
const DEMO_MODE = new URLSearchParams(window.location.search).get("demo") === "1";

/** True when walk stats, stamps and live tracking should count. */
const isLive = () => DEMO_MODE || AppState.presence === "inside";

const PRESENCE_LABELS = {
  checking: "Finding you…",
  inside: "In Karura",
  outside: "Preview",
  denied: "Preview · GPS off",
};

function renderPresenceChip() {
  const chip = document.getElementById("presenceChip");
  if (!chip) return;
  const state = DEMO_MODE ? "inside" : AppState.presence;
  const label = DEMO_MODE ? "Demo" : PRESENCE_LABELS[state] || "Preview";
  chip.dataset.state = state;
  const text = document.getElementById("presenceChipText");
  if (text) text.textContent = label;
}

const SVG_ICONS = {
  lock: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  lock_open: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
  check_circle: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.2 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.8-4.8 1.4 1.4Z"/></svg>`,
  radio_button_unchecked: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>`,
  play_arrow: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
  volume_up: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  volume_off: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  zoom_out_map: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`,
  center_focus_strong: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/></svg>`,
  close: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  chevron_right: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
  expand_more: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  expand_less: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`,
  format_size: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h12v2"/><path d="M10 5v14"/><path d="M14 13h6"/><path d="M17 13v6"/></svg>`,
  wb_sunny: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M6.34 17.66l-1.41 1.41"/><path d="M19.07 4.93l-1.41 1.41"/></svg>`,
  record_voice_over: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1"/><path d="M17.5 8.5a4 4 0 0 1 0 5"/><path d="M20 6a7.5 7.5 0 0 1 0 10"/></svg>`,
  person: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>`,
  share: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
  send: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  backpack: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M9 6V4a3 3 0 0 1 6 0v2"/><path d="M8 14h8"/></svg>`,
  sync: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  cloud_off: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5a8 8 0 0 0 4 15h9a5 5 0 0 0 1.7-.3"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  shuffle: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>`,
  login: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>`,
  nfc: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8.32a7.43 7.43 0 0 1 0 7.36"/><path d="M9.46 6.21a11.76 11.76 0 0 1 0 11.58"/><path d="M12.91 4.1a15.91 15.91 0 0 1 .01 15.8"/><path d="M16.37 2a20.16 20.16 0 0 1 0 20"/></svg>`,
  photo_camera: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
  navigation: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>`,
  near_me: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="currentColor"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>`,
  payments: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>`,
  download: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  link: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  task_alt: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/></svg>`,
  route: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>`,
  place: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`,
  verified: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`,
  forest: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 19v3"/></svg>`,
  trending_up: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`,
  chair: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h16"/><path d="M6 13V8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5"/><path d="M6 13v6"/><path d="M18 13v6"/></svg>`,
  content_copy: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  call: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,
  sos: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  directions_run: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="M7 21l3-6 3 2v4"/><path d="M10 15l2-5 4 2 3-2"/></svg>`,
  location_on: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`,
  play_circle: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8" fill="currentColor"/></svg>`,
  groups: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  wb_twilight: `<svg viewBox="0 0 24 24" style="width:1em;height:1em;display:block" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10V4"/><path d="m4.93 10.93 1.41 1.41"/><path d="m19.07 10.93-1.41 1.41"/><path d="M2 18h20"/><path d="M16 18a4 4 0 0 0-8 0"/></svg>`,
};
function setSvgIcon(el, name) {
  if (!el || !SVG_ICONS[name]) return;
  el.innerHTML = SVG_ICONS[name];
  el.style.display = "inline-flex";
  el.style.alignItems = "center";
  el.style.justifyContent = "center";
}
function hydrateMaterialIcons() {
  document.querySelectorAll(".material-symbols-outlined").forEach((el) => {
    const key = String(el.textContent || "").trim();
    if (SVG_ICONS[key]) setSvgIcon(el, key);
  });
}

function renderLiveCountUI() {
  const { onlineNow = 1, inKaruraNow = 0 } = AppState.livePresence || {};
  const mapEl = document.getElementById("liveUsersText");
  if (!mapEl) return;
  if (onlineNow <= 1) {
    mapEl.hidden = true;
    mapEl.textContent = "";
    return;
  }
  const label = inKaruraNow > 0 ? `🟢 ${onlineNow} online · ${inKaruraNow} in Karura` : `🟢 ${onlineNow} online`;
  mapEl.hidden = false;
  mapEl.textContent = label;
}

function setActivityMode(mode, { manual = true, silent = false } = {}) {
  const valid = mode in ACTIVITY_META ? mode : "hiker";
  AppState.activityMode = valid;
  if (manual) AppState.activityAutoLocked = true;
  const meta = ACTIVITY_META[valid];
  const lbl = document.getElementById("activityModeLabel");
  if (lbl) lbl.textContent = `${meta.emoji} ${meta.label}`;
  document.querySelectorAll("#activitySelector .activity-pill").forEach((btn) => {
    const active = btn.getAttribute("data-activity") === valid;
    btn.setAttribute("aria-pressed", String(active));
    btn.className = active
      ? "activity-pill mode-pill-active rounded-2xl py-2.5 px-2 text-center font-heading font-black text-xs"
      : "activity-pill mode-pill-inactive rounded-2xl py-2.5 px-2 text-center font-heading font-black text-xs";
  });
  const routeByActivity = {
    hiker: "all",
    runner: "route-10km-blue",
    cyclist: "route-cycling-red",
  };
  AppState.setMapRouteFilter?.(routeByActivity[valid] || "all", false);
  renderWalkDock();
  if (!silent) {
    const hint =
      valid === "cyclist"
        ? "Showing 12 km Cycling Track"
        : valid === "runner"
          ? "Showing 10 km Running Loop"
          : "Showing all walking trails & Panya shortcuts";
    showToast(`${meta.emoji} ${meta.label} mode · ${hint}`);
  }
}

function setPresence(next) {
  if (AppState.presence === next) return;
  AppState.presence = next;
  renderPresenceChip();
  renderWalkDock();
  if (AppState.socket?.connected) {
    AppState.socket.emit("presence:state", { inKarura: next === "inside" });
  }
  if (next === "inside") showToast("You're in Karura. Tap Start walk when you're ready.");
  else if (next === "outside") showToast("You're not at Karura yet. Preview mode: plan your route, stamps unlock on the trail.");
  else if (next === "denied") showToast("Location is off. Preview mode only.");
}

function loadPersistedProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_PROGRESS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (typeof saved.tilesWalked === "number") AppState.tilesWalked = saved.tilesWalked;
    if (typeof saved.xp === "number") AppState.user.xp = saved.xp;
    if (typeof saved.totalXp === "number") AppState.user.totalXp = saved.totalXp;
    if (typeof saved.level === "number") AppState.user.level = saved.level;
    if (Array.isArray(saved.visitedPois)) {
      saved.visitedPois.forEach((id) => AppState.visitedPois.add(id));
    }
    if (Array.isArray(saved.unlockedBadges)) {
      const dates = saved.badgeDates && typeof saved.badgeDates === "object" ? saved.badgeDates : {};
      saved.unlockedBadges.forEach((bid) => {
        const b = AppState.badges.find((x) => x.id === bid);
        if (b) {
          b.unlocked = true;
          b.unlockedAt = dates[bid] || b.unlockedAt || null;
          b.progressText = "Completed";
        }
      });
    }
  } catch {}
}

function savePersistedProgress() {
  try {
    localStorage.setItem(
      STORAGE_PROGRESS_KEY,
      JSON.stringify({
        tilesWalked: AppState.tilesWalked,
        xp: AppState.user.xp,
        totalXp: AppState.user.totalXp,
        level: AppState.user.level,
        visitedPois: [...AppState.visitedPois],
        unlockedBadges: AppState.badges.filter((b) => b.unlocked).map((b) => b.id),
        badgeDates: Object.fromEntries(
          AppState.badges.filter((b) => b.unlocked && b.unlockedAt).map((b) => [b.id, b.unlockedAt]),
        ),
      }),
    );
  } catch {}
}

// ============================================================================
// 2. TOAST, SOUND, DISTANCE/ETA, EAT SUNSET LOGIC & M-PESA CALCULATOR
// ============================================================================
let toastTimer = null;
let _toastActionHandler = null;
export function showToast(message, { tone = "leaf", actionLabel = "", onAction = null, durationMs } = {}) {
  const pill = document.getElementById("toastPill");
  const text = document.getElementById("toastMsg");
  const dot = document.getElementById("toastDot");
  const actionBtn = document.getElementById("toastActionBtn");
  if (!pill || !text) return;
  text.textContent = message;
  if (dot) {
    dot.style.backgroundColor = tone === "danger" ? "#ef4444" : tone === "amber" ? "#f59e0b" : "#2d9d5c";
  }
  if (actionBtn) {
    if (_toastActionHandler) {
      actionBtn.removeEventListener("click", _toastActionHandler);
      _toastActionHandler = null;
    }
    if (actionLabel && typeof onAction === "function") {
      actionBtn.textContent = actionLabel;
      actionBtn.hidden = false;
      _toastActionHandler = () => {
        actionBtn.hidden = true;
        pill.classList.remove("opacity-100");
        pill.classList.add("opacity-0");
        onAction();
      };
      actionBtn.addEventListener("click", _toastActionHandler, { once: true });
    } else {
      actionBtn.hidden = true;
    }
  }
  pill.classList.remove("opacity-0");
  pill.classList.add("opacity-100");
  clearTimeout(toastTimer);
  const ms = durationMs ?? (actionLabel ? 4500 : 2800);
  toastTimer = setTimeout(() => {
    pill.classList.remove("opacity-100");
    pill.classList.add("opacity-0");
    if (actionBtn) actionBtn.hidden = true;
  }, ms);
}

function playForestChime(freq = 587.33) {
  if (!AppState.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.2, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
    setTimeout(() => ctx.close().catch(() => {}), 300);
  } catch {}
}

function awardXp(amount) {
  AppState.user.xp += amount;
  AppState.user.totalXp += amount;
  while (AppState.user.xp >= 500) {
    AppState.user.level += 1;
    AppState.user.xp -= 500;
  }
  savePersistedProgress();
  syncUserBadgesAndProfileDOM();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const hasWalkSession = () => AppState.walkSession.state !== "idle";

/** Lifetime distance across every live walk on this phone. */
function getLifetimeKm() {
  return ((AppState.tilesWalked * METERS_PER_TILE) / 1000).toFixed(1);
}

/** Distance for the current (or just-finished) walk; lifetime when no walk was started. */
function getWalkedKm() {
  if (hasWalkSession()) return (AppState.walkSession.meters / 1000).toFixed(2);
  return getLifetimeKm();
}

function getEffectiveSteps() {
  if (hasWalkSession()) return Math.round(AppState.walkSession.steps);
  const sensorSteps = Math.round(AppState.stepCounter?.steps || 0);
  const walkedMeters = AppState.tilesWalked * METERS_PER_TILE;
  const distSteps = metersToSteps(walkedMeters);
  return Math.max(sensorSteps, distSteps);
}

function getElapsedWalkMinutes() {
  if (hasWalkSession()) return Math.max(1, Math.round(AppState.walkSession.elapsedMs() / 60000));
  const diffMin = Math.round((Date.now() - (AppState.walkStartedAt || Date.now())) / 60000);
  const estWalkMin = Math.round((Number(getLifetimeKm()) / WALK_SPEED_KMH) * 60);
  return Math.max(1, diffMin, estWalkMin);
}

function getActiveTrailName() {
  const filter = AppState.activeRouteFilter;
  const routes = AppState.mapData?.routes || FALLBACK_MAP_DATA.routes;
  const matched = routes.find((r) => r.id === filter);
  if (matched) return matched.name;
  if (AppState.visitedPois.has("mau-mau-caves")) return "10km Caves Trail";
  if (AppState.visitedPois.has("northern-single-track")) return "12km Cycling Track";
  if (AppState.visitedPois.has("sigiria-gate")) return "15km Perimeter Loop";
  return "5km Waterfall Loop";
}

export function computeRouteMetrics(stepCount) {
  const meters = Math.max(0, stepCount * METERS_PER_TILE);
  const km = meters / 1000;
  const minutes = Math.max(1, Math.round((km / getActivitySpeedKmh()) * 60));
  const distLabel = meters < 1000 ? `${Math.round(meters)} m` : `${km.toFixed(2)} km`;
  return { meters, km, minutes, distLabel };
}

/**
 * Requirement 2: East Africa Time (EAT, UTC+3) Sunset & 18:00 Gate Closing Countdown.
 * Karura Forest gates close strictly at 18:00 EAT (last entry 17:30 EAT).
 * Active warning window: 17:00 EAT – 18:30 EAT (or when `?sunset=1` is set).
 */
export function computeEatGateStatus(nowDate = new Date(), forceSimulate = false) {
  const eatMs = nowDate.getTime() + 3 * 60 * 60 * 1000;
  const eat = new Date(eatMs);
  const hours = eat.getUTCHours();
  const mins = eat.getUTCMinutes();
  const totalMinutes = hours * 60 + mins;
  const closeMinutes = 18 * 60; // 18:00 EAT = 1080
  const warningStart = 17 * 60; // 17:00 EAT = 1020

  if (forceSimulate) {
    return {
      showAlert: true,
      minutesUntilClose: 35,
      isClosed: false,
      bannerText: "Gates close at 18:00 EAT · 35 min left",
    };
  }

  if (totalMinutes >= warningStart && totalMinutes < closeMinutes) {
    const minutesUntilClose = closeMinutes - totalMinutes;
    return {
      showAlert: true,
      minutesUntilClose,
      isClosed: false,
      bannerText: `Gates close at 18:00 EAT · ${minutesUntilClose} min left`,
    };
  }

  if (totalMinutes >= closeMinutes && totalMinutes <= closeMinutes + 60) {
    return {
      showAlert: true,
      minutesUntilClose: 0,
      isClosed: true,
      bannerText: "Karura Gates closed (18:00 EAT) · Proceed to exit gate",
    };
  }

  return {
    showAlert: false,
    minutesUntilClose: Math.max(0, closeMinutes - totalMinutes),
    isClosed: totalMinutes >= closeMinutes || totalMinutes < 6 * 60,
    bannerText: "",
  };
}

/**
 * Finds the nearest exit gate (Gate A, Gate C or Sigiria) by walking distance along the trail curves.
 */
export function findNearestExitGate(net, markers, pos) {
  const exitMarkers = (markers || []).filter((m) => EXIT_GATE_IDS.includes(m.id));
  const from = snapToNetwork(net, pos.x, pos.y);
  let bestGate = exitMarkers[0] || null;
  let bestRoute = null;
  for (const gate of exitMarkers) {
    const to = snapToNetwork(net, gate.position.x + 0.5, gate.position.y + 0.5);
    const route = routeBetween(net, from, to);
    if (route && (!bestRoute || route.length < bestRoute.length)) {
      bestRoute = route;
      bestGate = gate;
    }
  }
  return { gate: bestGate, route: bestRoute };
}

/** Walking length in tiles between two tile-unit points along the trails, or null. */
export function estimateRouteTiles(from, to) {
  const net = AppState.net;
  if (!net) return null;
  const route = routeBetween(net, snapToNetwork(net, from.x, from.y), snapToNetwork(net, to.x, to.y));
  return route ? route.length : null;
}

/**
 * Requirement 3: Cashless Gate Entry & Bike Hire Calculator (Official KFS/FKF Rates).
 */
export function calculateGatePassTotal(passState = AppState.gatePass) {
  const tierRates = KFS_RATES[passState.tier] || KFS_RATES.citizen;
  const adultsTotal = Math.max(0, passState.adults) * tierRates.adult;
  const childrenTotal = Math.max(0, passState.children) * tierRates.child;
  const dogsTotal = Math.max(0, passState.dogs) * KFS_RATES.dog;
  const carsTotal = Math.max(0, passState.cars) * KFS_RATES.car;
  const bikesTotal = Math.max(0, passState.bikes) * KFS_RATES.bike;
  const totalKes = adultsTotal + childrenTotal + dogsTotal + carsTotal + bikesTotal;

  return {
    tierLabel: tierRates.label,
    adultRate: tierRates.adult,
    childRate: tierRates.child,
    totalKes,
    mpesaSummary: `Paybill: ${KFS_RATES.paybill} | Acc: ${KFS_RATES.account} | Amount: KES ${totalKes}`,
  };
}

// ============================================================================
// 3. ORGANIC POLAROID / FOREST STAMP-CARD POSTCARD GENERATOR
//    Strictly Cozy Forest Palette: Mint (#a7f3d0), Sand (#e9d8a6),
//    Leaf (#2d9d5c), Amber (#f59e0b), Deep Forest (#0a140d / #132216)
// ============================================================================
let _wakeLock = null;
let _hiddenAtMs = 0;

function updateWakeLockNotice() {
  const el = document.getElementById("wakeLockNotice");
  if (!el) return;
  const active = AppState.walkSession.state === "active";
  if (!active) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  if (_wakeLock) {
    el.textContent = "Screen kept awake · Keep app open in pocket for smooth GPS";
  } else {
    el.textContent = "Keep screen unlocked so iOS/Android doesn't pause GPS";
  }
}

async function acquireWakeLock() {
  try {
    if ("wakeLock" in navigator && !_wakeLock && AppState.walkSession.state === "active") {
      _wakeLock = await navigator.wakeLock.request("screen");
      _wakeLock.addEventListener?.("release", () => {
        _wakeLock = null;
        updateWakeLockNotice();
      });
    }
  } catch {}
  updateWakeLockNotice();
}
function releaseWakeLock() {
  try { _wakeLock?.release?.(); } catch {}
  _wakeLock = null;
  updateWakeLockNotice();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (AppState.walkSession.state === "active") _hiddenAtMs = Date.now();
    return;
  }
  if (AppState.walkSession.state === "active") {
    acquireWakeLock();
    const awayMs = _hiddenAtMs ? Date.now() - _hiddenAtMs : 0;
    _hiddenAtMs = 0;
    if (awayMs > 10000 && navigator.geolocation?.getCurrentPosition) {
      showToast("Refreshing GPS after screen lock…");
      navigator.geolocation.getCurrentPosition(() => {}, () => {}, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 8000,
      });
    }
  }
});

function vibratePulse(pattern = [70, 40, 70]) {
  try { navigator.vibrate?.(pattern); } catch {}
}

function speakCue(text) {
  if (!AppState.voiceCuesEnabled || !text) return;
  try {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.02;
      u.volume = 0.85;
      window.speechSynthesis.speak(u);
    }
  } catch {}
}

function getActivitySpeedKmh() {
  if (AppState.activityMode === "cyclist") return 16;
  if (AppState.activityMode === "runner") return 9;
  return WALK_SPEED_KMH;
}

export function renderFinisherPostcard() {
  const canvas = document.getElementById("finisherCardCanvas");
  if (!canvas) return null;
  const W = 600;
  const H = 380;
  const scale = 2;
  if (canvas.width !== W * scale || canvas.height !== H * scale) {
    canvas.width = W * scale;
    canvas.height = H * scale;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  // Deep Forest Canvas Backdrop
  ctx.fillStyle = "#0a140d";
  ctx.fillRect(0, 0, W, H);

  // Warm Sand Organic Polaroid / Stamp-Card Frame
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = "#e9d8a6";
  ctx.beginPath();
  ctx.roundRect(14, 10, W - 28, H - 20, 22);
  ctx.fill();
  ctx.restore();

  // Inner Photo Well (Deep Forest Canopy Map)
  const wellX = 28;
  const wellY = 24;
  const wellW = W - 56;
  const wellH = 220;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(wellX, wellY, wellW, wellH, 16);
  ctx.clip();

  const wellGrad = ctx.createLinearGradient(wellX, wellY, wellX, wellY + wellH);
  wellGrad.addColorStop(0, "#132216");
  wellGrad.addColorStop(1, "#0a140d");
  ctx.fillStyle = wellGrad;
  ctx.fillRect(wellX, wellY, wellW, wellH);

  const scaleX = wellW / GRID_W;
  const scaleY = wellH / GRID_H;
  const data = AppState.mapData || FALLBACK_MAP_DATA;

  // Smooth Mint & Leaf Trail Curves inside Polaroid Well
  for (const r of data.routes || []) {
    const pts = (r.waypoints || []).map((pt) => [wellX + (pt.x + 0.5) * scaleX, wellY + (pt.y + 0.5) * scaleY]);
    if (pts.length < 2) continue;
    ctx.strokeStyle = "rgba(167, 243, 208, 0.25)";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length - 1; k++) {
      const mx = (pts[k][0] + pts[k + 1][0]) / 2;
      const my = (pts[k][1] + pts[k + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[k][0], pts[k][1], mx, my);
    }
    ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    ctx.stroke();
  }

  // Player's Walked Trail Path in Warm Amber (#f59e0b)
  if (AppState.walkHistory.length > 1) {
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    AppState.walkHistory.forEach((pt, k) => {
      const px = wellX + pt.x * scaleX;
      const py = wellY + pt.y * scaleY;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Visited & Unvisited Junction Dots
  for (const m of data.markers || []) {
    const px = wellX + (m.position.x + 0.5) * scaleX;
    const py = wellY + (m.position.y + 0.5) * scaleY;
    const visited = AppState.visitedPois.has(m.id);
    ctx.fillStyle = visited ? "#2d9d5c" : "#e9d8a6";
    ctx.beginPath();
    ctx.arc(px, py, visited ? 4.5 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Start & End markers on walked path
  if (AppState.walkHistory.length > 1) {
    const startPt = AppState.walkHistory[0];
    const endPt = AppState.walkHistory[AppState.walkHistory.length - 1];
    ctx.fillStyle = "#2d9d5c";
    ctx.beginPath();
    ctx.arc(wellX + startPt.x * scaleX, wellY + startPt.y * scaleY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(wellX + endPt.x * scaleX, wellY + endPt.y * scaleY, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Top-Left Polaroid Pill Tag: Activity + Explorer
  ctx.fillStyle = "rgba(19, 34, 22, 0.92)";
  ctx.strokeStyle = "#2d9d5c";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(wellX + 12, wellY + 12, 168, 28, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#a7f3d0";
  ctx.font = "800 12px 'Nunito', sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const aMeta = ACTIVITY_META[AppState.activityMode] || ACTIVITY_META.hiker; ctx.fillText(`${aMeta.emoji} ${aMeta.label} · Karura`, wellX + 24, wellY + 26);

  // Top-Right Trail Loop Tag
  const trailLabel = getActiveTrailName();
  ctx.font = "700 11px 'Space Mono', monospace";
  const tW = ctx.measureText(trailLabel).width + 24;
  ctx.fillStyle = "rgba(19, 34, 22, 0.92)";
  ctx.strokeStyle = "#a7f3d0";
  ctx.beginPath();
  ctx.roundRect(wellX + wellW - tW - 12, wellY + 12, tW, 28, 14);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#e9d8a6";
  ctx.fillText(trailLabel, wellX + wellW - tW, wellY + 26);

  ctx.restore();

  // Bottom Magazine Souvenir Strip on Warm Sand (#e9d8a6)
  const capY = wellY + wellH + 18;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = "#0a140d";
  ctx.font = "900 21px 'Nunito', sans-serif";
  ctx.fillText(AppState.user.name.slice(0, 22), wellX + 4, capY + 4);

  const unlockedCount = AppState.badges.filter((b) => b.unlocked).length;
  ctx.fillStyle = "#1b683b";
  ctx.font = "800 12px 'Quicksand', sans-serif";
  ctx.fillText(`Karura Forest Explorer · ${unlockedCount}/${AppState.badges.length} Stamps`, wellX + 4, capY + 22);

  // 4 Crisp Stat Pills
  const kcal = estimateCalories({ steps: getEffectiveSteps(), km: Number(getWalkedKm()), activityMode: AppState.activityMode });
  const statItems = [
    { label: "DISTANCE", val: `${getWalkedKm()} km` },
    { label: "STEPS", val: getEffectiveSteps().toLocaleString() },
    { label: "TIME", val: `${getElapsedWalkMinutes()} min` },
    { label: "ENERGY", val: `${kcal} kcal` },
  ];
  statItems.forEach((st, i) => {
    const bx = wellX + 4 + i * 112;
    const by = capY + 32;
    ctx.fillStyle = "#132216";
    ctx.beginPath();
    ctx.roundRect(bx, by, 104, 34, 10);
    ctx.fill();

    ctx.fillStyle = "#9ab8a4";
    ctx.font = "700 8px 'Space Mono', monospace";
    ctx.fillText(st.label, bx + 8, by + 12);

    ctx.fillStyle = "#a7f3d0";
    ctx.font = "900 12px 'Nunito', sans-serif";
    ctx.fillText(st.val, bx + 8, by + 27);
  });

  ctx.fillStyle = "#1b683b";
  ctx.font = "800 10px 'Space Mono', monospace";
  ctx.fillText("Free trail map → karura-quest.onrender.com", wellX + 4, capY + 80);

  // Tilted Circular Forest Postage Stamp on Right Side
  ctx.save();
  ctx.translate(W - 68, capY + 34);
  ctx.rotate(-0.14);
  ctx.fillStyle = "#132216";
  ctx.strokeStyle = "#2d9d5c";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "#a7f3d0";
  ctx.font = "900 8.5px 'Space Mono', monospace";
  ctx.textAlign = "center";
  ctx.fillText("KARURA", 0, -6);
  ctx.fillStyle = "#f59e0b";
  ctx.font = "900 9.5px 'Nunito', sans-serif";
  ctx.fillText("EXPLORER", 0, 5);
  ctx.fillStyle = "#e9d8a6";
  ctx.font = "700 7.5px 'Space Mono', monospace";
  ctx.fillText(new Date().toISOString().slice(0, 10), 0, 16);
  ctx.restore();

  return canvas;
}

export async function downloadOrShareFinisherCard() {
  const canvas = renderFinisherPostcard();
  if (!canvas) return;

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    showToast("Could not generate PNG card");
    return;
  }

  const fileName = `karura-quest-${new Date().toISOString().slice(0, 10)}.png`;
  const file = new File([blob], fileName, { type: "image/png" });
  const shareText = `${AppState.user.name} completed ${getActiveTrailName()} (${getWalkedKm()} km, ${getEffectiveSteps().toLocaleString()} steps) in Karura Forest! #KaruraQuest`;

  if (
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: "Karura Quest · Explorer Stamp Card",
        text: `${shareText} Try it free: ${window.location.origin}`,
        url: window.location.origin,
        files: [file],
      });
      showToast("Shared Explorer Stamp Card!");
      return;
    } catch {}
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  showToast("Downloaded Explorer Stamp Card PNG!");
}

// ============================================================================
// 4. SPA ROUTER, NATIVE DIALOGS (ICE & RECOMMENDER) & SHEETS
// ============================================================================
export function highlightJournalTabDot(show = true) {
  const dot = document.getElementById("nav-journal-dot");
  if (dot) dot.hidden = !show;
}

export function navigateTo(target) {
  closeBadgeModal();
  closeFinishModal();
  closeGatePassModal();
  closeSosModal();
  closeRecommenderModal();

  if (target === "party") {
    showMainView("map");
    closePoiSheet();
    openPartySheet();
    setActiveNavTab("party");
    return;
  }

  if (target === "journal") {
    highlightJournalTabDot(false);
  }

  closePartySheet();
  closePoiSheet();
  showMainView(target);
  setActiveNavTab(target === "ranger" ? "journal" : target);
}

function showMainView(viewName) {
  AppState.currentView = viewName;
  document.body?.classList.toggle("kq-splash-open", viewName === "splash");
  const views = document.querySelectorAll(".spa-view");
  const showMapBehind = viewName === "splash" || viewName === "journal" || viewName === "badges";
  views.forEach((sec) => {
    const dv = sec.getAttribute("data-view");
    const isVisible = dv === viewName || (showMapBehind && dv === "map");
    sec.hidden = !isVisible;
    sec.classList.toggle("hidden", !isVisible);
    if (dv === viewName) {
      sec.scrollTop = 0;
      const card = sec.querySelector(".kq-map-overlay-card");
      if (card) card.scrollTop = 0;
    }
  });
  window.scrollTo?.(0, 0);
  if (viewName === "splash") {
    window.dispatchEvent(new Event("resize"));
  }

  const bottomNav = document.getElementById("bottom-nav");
  if (bottomNav) {
    const hideNav = viewName === "splash";
    bottomNav.hidden = hideNav;
    bottomNav.classList.toggle("hidden", hideNav);
    if (!hideNav) requestAnimationFrame(updateNavIndicator);
  }

  if (viewName === "map") {
    window.dispatchEvent(new Event("resize"));
    AppState.kickMapRender?.();
    AppState.ensureGps?.();
    if (AppState.openGuide && !AppState.guideSeen) {
      AppState.guideSeen = true;
      setTimeout(() => AppState.openGuide(), 700);
    }
  } else if (viewName === "journal") {
    preselectNearestJunction();
  } else if (viewName === "badges") {
    syncUserBadgesAndProfileDOM();
    renderBadgesGrid();
  } else if (viewName === "ranger") {
    renderRangerHazardList();
  }
}

/** When you're really in the forest, the note form starts on the junction you're closest to. */
function preselectNearestJunction() {
  const select = document.getElementById("junction-select");
  const near = AppState.getNearestMarker?.();
  if (!select || !near || !isLive()) return;
  if (Array.from(select.options).some((opt) => opt.value === near.id)) select.value = near.id;
}

function setActiveNavTab(activeKey) {
  document.querySelectorAll("#bottom-nav .nav-tab").forEach((btn) => {
    const isMatch = btn.getAttribute("data-nav") === activeKey;
    btn.classList.toggle("nav-tab-active", isMatch);
    if (isMatch) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  requestAnimationFrame(updateNavIndicator);
}

export function openPartySheet() {
  closePoiSheet();
  closeFinishModal();
  closeGatePassModal();
  AppState.partySheetOpen = true;
  const sheet = document.getElementById("partySheet");
  if (sheet) sheet.scrollTop = 0;
  const backdrop = document.getElementById("sheetBackdrop");
  backdrop?.classList.remove("pointer-events-none", "opacity-0");
  backdrop?.classList.add("opacity-100");
  sheet?.classList.remove("translate-y-full");
  setActiveNavTab("party");
}

export function closePartySheet() {
  AppState.partySheetOpen = false;
  const sheet = document.getElementById("partySheet");
  const backdrop = document.getElementById("sheetBackdrop");
  sheet?.classList.add("translate-y-full");
  backdrop?.classList.remove("opacity-100");
  backdrop?.classList.add("opacity-0", "pointer-events-none");
  if (AppState.currentView === "map") setActiveNavTab("map");
}

export function openPoiSheet(poi, playerTile = { x: 4.5, y: 18.5 }) {
  closePartySheet();
  closeFinishModal();
  closeGatePassModal();
  AppState.selectedPoi = poi;
  AppState.poiSheetOpen = true;
  populatePoiSheetDOM(poi, playerTile);

  const sheet = document.getElementById("poiSheet");
  const backdrop = document.getElementById("poiBackdrop");
  backdrop?.classList.remove("pointer-events-none", "opacity-0");
  backdrop?.classList.add("opacity-100");
  sheet?.classList.remove("translate-y-full");
}

export function closePoiSheet() {
  AppState.poiSheetOpen = false;
  const sheet = document.getElementById("poiSheet");
  const backdrop = document.getElementById("poiBackdrop");
  sheet?.classList.add("translate-y-full");
  backdrop?.classList.remove("opacity-100");
  backdrop?.classList.add("opacity-0", "pointer-events-none");
}

export function openFinishModal() {
  closePartySheet();
  closePoiSheet();
  closeGatePassModal();
  AppState.finishModalOpen = true;
  const modal = document.getElementById("finish-modal");
  if (!modal) return;

  const unlockedBadges = AppState.badges.filter((b) => b.unlocked);
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const doneTitle =
    AppState.activityMode === "cyclist"
      ? "Ride Complete"
      : AppState.activityMode === "runner"
        ? "Run Complete"
        : "Walk Complete";
  setTxt("finishModalTitle", doneTitle);
  setTxt("finish-trail-val", getActiveTrailName());
  setTxt("finish-dist-val", `${getWalkedKm()} km`);
  setTxt("finish-time-val", `${getElapsedWalkMinutes()} min`);
  setTxt("finish-steps-val", getEffectiveSteps().toLocaleString());
  setTxt("finish-hr-val", AppState.estimatedBpm ? `${AppState.estimatedBpm} bpm` : "-- bpm");
  setTxt("finish-jct-val", `${unlockedBadges.length} / ${AppState.badges.length}`);
  setTxt("finish-xp-val", `${AppState.user.totalXp} XP`);

  const badgeStrip = document.getElementById("finish-badges-list");
  if (badgeStrip) {
    badgeStrip.replaceChildren();
    if (unlockedBadges.length === 0) {
      const hint = document.createElement("span");
      hint.className = "px-3 py-1 rounded-full bg-[#0a140d] text-[#9ab8a4] font-body text-[11px]";
      hint.textContent = "Walk past a Karura landmark to collect your first stamp.";
      badgeStrip.appendChild(hint);
    } else {
      unlockedBadges.forEach((b) => {
        const chip = document.createElement("span");
        chip.className =
          "shrink-0 px-2.5 py-1 rounded-full bg-[#0a140d] text-[#a7f3d0] font-heading font-bold text-[11px] flex items-center gap-1";
        chip.innerHTML = `<span aria-hidden="true">${b.icon}</span><span>${b.title}</span>`;
        badgeStrip.appendChild(chip);
      });
    }
  }

  renderFinisherPostcard();

  modal.hidden = false;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

export function closeFinishModal() {
  AppState.finishModalOpen = false;
  const modal = document.getElementById("finish-modal");
  if (modal) {
    modal.hidden = true;
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

export function openGatePassModal() {
  closePartySheet();
  closePoiSheet();
  closeFinishModal();
  AppState.gatePassModalOpen = true;
  const modal = document.getElementById("gate-pass-modal");
  if (!modal) return;
  syncGatePassModalDOM();
  modal.hidden = false;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

export function closeGatePassModal() {
  AppState.gatePassModalOpen = false;
  const modal = document.getElementById("gate-pass-modal");
  if (modal) {
    modal.hidden = true;
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

function attachDialogLightDismissFallback(dialog) {
  if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener("pointerup", (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}

export function syncSosModalDOM() {
  const ice = getLocalIcePhone();
  const nameEl = document.getElementById("sosExplorerName");
  const locEl = document.getElementById("sosLocationLabel");
  const statusEl = document.getElementById("map-player-status");
  const numEl = document.getElementById("sosIceNumber");
  const callLink = document.getElementById("sosCallIceLink");
  const modalInput = document.getElementById("sosModalIceInput");
  const splashInput = document.getElementById("icePhoneInput");

  if (nameEl) nameEl.textContent = AppState.user.name || "Explorer";
  if (locEl && statusEl) locEl.textContent = statusEl.textContent || "Gate A (J1)";
  if (numEl) numEl.textContent = ice || "No ICE contact saved";
  if (callLink) {
    if (ice) {
      callLink.href = `tel:${ice.replace(/\s+/g, "")}`;
      callLink.hidden = false;
    } else {
      callLink.hidden = true;
    }
  }
  if (modalInput && document.activeElement !== modalInput) modalInput.value = ice;
  if (splashInput && document.activeElement !== splashInput) splashInput.value = ice;
}

export function openSosModal() {
  closePartySheet();
  closePoiSheet();
  closeFinishModal();
  closeGatePassModal();
  closeRecommenderModal();
  syncSosModalDOM();
  const dialog = document.getElementById("sos-modal");
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

export function closeSosModal() {
  const dialog = document.getElementById("sos-modal");
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

function initSosModal(mapController) {
  const dialog = document.getElementById("sos-modal");
  attachDialogLightDismissFallback(dialog);

  document.getElementById("sosHudBtn")?.addEventListener("click", openSosModal);
  document.getElementById("close-sos-modal-btn")?.addEventListener("click", closeSosModal);

  document.getElementById("saveSosIceBtn")?.addEventListener("click", () => {
    const raw = document.getElementById("sosModalIceInput")?.value || "";
    const saved = setLocalIcePhone(raw);
    syncSosModalDOM();
    showToast(saved ? `ICE contact saved on phone: ${saved}` : "ICE contact cleared");
  });

  document.getElementById("sosRouteExitBtn")?.addEventListener("click", () => {
    closeSosModal();
    mapController?.routeToNearestExitGate();
  });
}

export function openRecommenderModal() {
  closePartySheet();
  closePoiSheet();
  closeFinishModal();
  closeGatePassModal();
  closeSosModal();
  const dialog = document.getElementById("recommender-modal");
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

export function closeRecommenderModal() {
  const dialog = document.getElementById("recommender-modal");
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) {
    dialog.close();
  } else {
    dialog.removeAttribute("open");
  }
}

function initRouteRecommenderModal(mapController) {
  const dialog = document.getElementById("recommender-modal");
  const form = document.getElementById("recommenderForm");
  if (!dialog || !form) return;

  attachDialogLightDismissFallback(dialog);

  const readAnswers = () => {
    const fd = new FormData(form);
    return {
      who: String(fd.get("recWho") || "solo"),
      vibe: String(fd.get("recVibe") || "scenic"),
      time: String(fd.get("recTime") || "1hr"),
    };
  };

  const updatePreview = () => {
    const rec = recommendKaruraRoute(readAnswers());
    const nameEl = document.getElementById("recommenderMatchName");
    const badgeEl = document.getElementById("recommenderMatchBadge");
    const reasonEl = document.getElementById("recommenderMatchReason");
    if (nameEl) nameEl.textContent = rec.name;
    if (badgeEl) badgeEl.textContent = rec.badge;
    if (reasonEl) reasonEl.textContent = rec.reason;
    return rec;
  };

  form.addEventListener("change", updatePreview);

  dialog.addEventListener("close", () => {
    const rv = dialog.returnValue;
    dialog.returnValue = "";
    if (rv !== "apply") return;
    const rec = updatePreview();
    mapController?.applyRouteRecommendation(rec);
  });

  document.getElementById("routeRecommenderFab")?.addEventListener("click", () => {
    updatePreview();
    openRecommenderModal();
  });

  updatePreview();
}

// ============================================================================
// 5. SPLASH SCREEN & PROFILE SYNC
// ============================================================================
function syncUserBadgesAndProfileDOM(nearestJunctionText) {
  const { name, xp, totalXp, level } = AppState.user;
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt("splash-player-name", name);
  setTxt("avatarEmoji", avatarFor(name));
  setTxt("map-player-name", name);
  setTxt("map-level-badge", `Lv.${level}`);
  if (nearestJunctionText) {
    setTxt("map-player-status", nearestJunctionText);
  }
  setTxt("journal-player-name", name);
  setTxt("badges-player-name", name);
  setTxt("badges-level-pill", `LVL ${level}`);
  setTxt("xp-progress-text", `${xp} / 500 XP`);
  setTxt("total-xp-text", `${totalXp} XP`);
  setTxt("badges-dist-stat", `${getLifetimeKm()} km`);

  const nameInput = document.getElementById("explorerNameInput");
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = name;
  }

  const bar = document.getElementById("xp-progress-bar");
  if (bar) bar.style.width = `${Math.min(100, Math.round((xp / 500) * 100))}%`;
}

function initSplashAndSession() {
  loadPersistedProgress();
  const session = getSession();
  AppState.user.name = session.name;
  AppState.profileLocked = !!session.locked;
  syncUserBadgesAndProfileDOM("Gate A (J1) · Tap to locate me");

  const nameInput = document.getElementById("explorerNameInput");
  nameInput?.addEventListener("input", () => {
    const clean = nameInput.value.replace(/[^\p{L}\p{N} '\-]/gu, "").slice(0, 24);
    if (clean.trim().length >= 2) {
      AppState.user.name = clean.trim();
      try { sessionStorage.setItem("kq:name", AppState.user.name); } catch {}
      if (AppState.profileLocked) saveProfile({ name: AppState.user.name });
      syncUserBadgesAndProfileDOM();
    }
  });

  // Strict Privacy: Emergency Contact (ICE) saved strictly to localStorage (never sent to backend)


  let diceAngle = 0;
  document.getElementById("rerollNameBtn")?.addEventListener("click", () => {
    if (AppState.profileLocked) {
      showToast("Tap the padlock icon to unlock and roll a new name.");
      return;
    }
    const next = rename();
    AppState.user.name = next.name;
    diceAngle += 360;
    const dice = document.getElementById("diceIcon");
    if (dice) dice.style.transform = `rotate(${diceAngle}deg)`;
    syncUserBadgesAndProfileDOM();
    playForestChime(659.25);
  });

  document.querySelectorAll("#activitySelector .activity-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      setActivityMode(btn.getAttribute("data-activity") || "hiker", { manual: true });
    });
  });
  document.getElementById("activityModeCycleBtn")?.addEventListener("click", () => {
    const order = ["hiker", "runner", "cyclist"];
    const next = order[(order.indexOf(AppState.activityMode) + 1) % order.length];
    setActivityMode(next, { manual: true });
  });
  setActivityMode(AppState.activityMode, { manual: false, silent: true });

  const modeBtns = document.querySelectorAll("#modeSelector .mode-pill");
  const enterBtnLabel = document.getElementById("enterForestBtnLabel");
  modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-mode") || "solo";
      AppState.explorationMode = mode;

      modeBtns.forEach((b) => {
        const isSelected = b === btn;
        b.setAttribute("aria-pressed", String(isSelected));
        const check = b.querySelector(".mode-check");
        if (isSelected) {
          b.className = "mode-pill mode-pill-active btn-gummy rounded-2xl p-3.5 text-left flex flex-col justify-between";
          if (check) {
            setSvgIcon(check, "check_circle");
            check.className = "mode-check w-5 h-5 flex items-center justify-center text-[#2d9d5c]";
          }
        } else {
          b.className = "mode-pill mode-pill-inactive btn-gummy rounded-2xl p-3.5 text-left flex flex-col justify-between";
          if (check) {
            setSvgIcon(check, "radio_button_unchecked");
            check.className = "mode-check w-5 h-5 flex items-center justify-center text-[#9ab8a4]";
          }
        }
      });

      if (enterBtnLabel) {
        enterBtnLabel.textContent = mode === "party" ? "Open Map & Group Code" : "Open Trail Map";
      }
    });
  });

  const enterBtn = document.getElementById("enterForestBtn");
  enterBtn?.addEventListener("click", () => {
    AppState.walkStartedAt = Date.now();
    playForestChime(523.25);
    startStepTracking(); // iOS needs the motion permission prompt inside a tap
    if (AppState.explorationMode === "party") {
      navigateTo("party");
    } else {
      navigateTo("map");
    }
  });

  document.querySelectorAll("#bottom-nav .nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-nav");
      if (target) navigateTo(target);
    });
  });
}

// ============================================================================
// 6. SOCKET.IO GROUP ROOMS, GROUP PINGS & LIVE HAZARD RESOLUTION SYNC
// ============================================================================
function initSocketAndPartyLobby(mapController) {
  function upsertPeer(peer) {
    if (!peer || !peer.id) return;
    if (peer.clientId) {
      for (const [existingId, existingPeer] of AppState.peers.entries()) {
        if (existingId !== peer.id && existingPeer.clientId === peer.clientId) {
          AppState.peers.delete(existingId);
        }
      }
    }
    const gx = Number.isFinite(peer.x) ? peer.x : 4.5;
    const gy = Number.isFinite(peer.y) ? peer.y : 18.5;
    const prev = AppState.peers.get(peer.id);
    AppState.peers.set(peer.id, {
      id: peer.id,
      clientId: peer.clientId || null,
      name: peer.name || "Walker",
      x: gx,
      y: gy,
      rx: prev ? prev.rx : gx,
      ry: prev ? prev.ry : gy,
      color: peer.avatarColor || "#ff9800",
      mode: peer.mode || (prev ? prev.mode : "hiker"),
      stats: peer.stats || (prev ? prev.stats : null) || null,
    });
    mapController.markDirty();
  }

  /* v2 Release: Tag Mode UI hidden for v1.4 launch polish
  function updateTagUi() {
    const toggle = document.getElementById("tagModeToggle");
    const knob = document.getElementById("tagModeKnob");
    const label = document.getElementById("tagStatusLabel");
    const on = AppState.tag.on;
    toggle?.setAttribute("aria-checked", String(on));
    if (toggle) toggle.style.backgroundColor = on ? "#f59e0b" : "";
    if (knob) knob.style.transform = on ? "translateX(20px)" : "";
    if (!label) return;
    const sid = AppState.socket?.id;
    if (!AppState.roomCode || !on) {
      label.textContent = "Off";
    } else if (sid && AppState.tag.itId === sid) {
      label.textContent = "You're IT!";
    } else {
      const it = AppState.peers.get(AppState.tag.itId);
      label.textContent = it ? `${it.name} is IT` : "Live";
    }
  }
  */

  function updatePartyRosterDOM() {
    const count = AppState.peers.size;
    const nearbyPill = document.getElementById("nearbyCountPill");
    const navPartyBadge = document.getElementById("nav-party-badge");
    const rosterLabel = document.getElementById("partyRosterLabel");
    const rosterList = document.getElementById("partyRosterList");
    const socketBadge = document.getElementById("partySocketBadge");
    const leaveBtn = document.getElementById("leavePartyBtn");
    const preview = document.getElementById("partyCodePreview");

    const memberRow = (name, color, line1, line2) => {
      const row = document.createElement("div");
      row.className = "flex items-center justify-between gap-3 rounded-2xl bg-[#132216] px-3.5 py-2.5";
      const left = document.createElement("div");
      left.className = "flex items-center gap-2.5 min-w-0";
      const dot = document.createElement("span");
      dot.className = "w-2.5 h-2.5 rounded-full shrink-0";
      dot.style.background = color;
      const label = document.createElement("span");
      label.className = "font-heading font-extrabold text-[13px] text-[#ecfdf5] truncate";
      label.textContent = name;
      left.append(dot, label);
      const right = document.createElement("div");
      right.className = "text-right shrink-0";
      const a = document.createElement("div");
      a.className = "font-mono text-[11px] font-bold text-[#a7f3d0]";
      a.textContent = line1;
      right.append(a);
      if (line2) {
        const b = document.createElement("div");
        b.className = "text-[10px] text-[#9ab8a4]";
        b.textContent = line2;
        right.append(b);
      }
      row.append(left, right);
      return row;
    };

    const renderMemberList = () => {
      if (!rosterList) return;
      rosterList.replaceChildren();
      const me = currentWalkStats();
      const myPos = mapController?.getPlayerTile?.() || { x: 4.5, y: 18.5 };
      rosterList.append(
        memberRow(
          `${AppState.user.name} (you)`,
          AppState.user.avatarColor || "#22c55e",
          `${me.km.toFixed(2)} km · ${me.steps.toLocaleString()} steps`,
          me.walking ? "Walking" : "Not walking",
        ),
      );
      for (const peer of AppState.peers.values()) {
        const metres = Math.round(Math.hypot((peer.x ?? myPos.x) - myPos.x, (peer.y ?? myPos.y) - myPos.y) * METERS_PER_TILE);
        const away = metres >= 1000 ? `${(metres / 1000).toFixed(1)} km away` : `${metres} m away`;
        const st = peer.stats;
        const pMeta = ACTIVITY_META[peer.mode] || ACTIVITY_META.hiker;
        rosterList.append(
          memberRow(
            `${pMeta.emoji} ${String(peer.name || "Explorer")}`,
            peer.color || "#f59e0b",
            st ? `${st.km.toFixed(2)} km · ${st.steps.toLocaleString()} steps` : "Joined",
            st && st.walking ? `Walking · ${away}` : away,
          ),
        );
      }
    };

    if (!AppState.roomCode) {
      if (nearbyPill) nearbyPill.textContent = "SOLO";
      if (navPartyBadge) navPartyBadge.hidden = true;
      if (socketBadge) socketBadge.textContent = "SOLO";
      if (leaveBtn) leaveBtn.hidden = true;
      if (rosterLabel) {
        rosterLabel.textContent = "Share code to invite";
      }
      renderMemberList();
      return;
    }

    if (preview) {
      preview.innerHTML = `Room Code: <b class="text-[#f59e0b]">${AppState.roomCode}</b>`;
    }
    if (leaveBtn) leaveBtn.hidden = false;
    if (socketBadge) socketBadge.textContent = `ROOM ${AppState.roomCode}`;
    if (navPartyBadge) {
      navPartyBadge.hidden = false;
      navPartyBadge.textContent = String(count + 1);
    }
    if (nearbyPill) {
      nearbyPill.textContent = count > 0 ? `${count + 1} IN ${AppState.roomCode}` : `ROOM ${AppState.roomCode}`;
    }
    const findBtn = document.getElementById("findEveryoneBtn");
    if (findBtn) findBtn.hidden = count === 0;
    const myPos = mapController?.getPlayerTile?.() || { x: 4.5, y: 18.5 };
    const spread = count > 0 ? findPartySpread(myPos, AppState.peers.values(), METERS_PER_TILE) : null;
    if (rosterLabel) {
      if (spread?.farthestBehind) {
        rosterLabel.textContent = `${spread.farthestBehind.name} is ${spread.farthestBehind.distM} m away`;
      } else if (count > 0) {
        const names = [...AppState.peers.values()].map((p) => p.name);
        rosterLabel.textContent = `With you: ${names.join(", ")}`;
      } else {
        rosterLabel.textContent = "Share code to invite";
      }
    }
    renderMemberList();
  }

  let lastRosterPaintAt = 0;

  fetch("/api/live-count")
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d && typeof d.onlineNow === "number") {
        AppState.livePresence = { onlineNow: d.onlineNow, inKaruraNow: d.inKaruraNow || 0 };
        renderLiveCountUI();
      }
    })
    .catch(() => {});

  // Share your walk stats with the party every few seconds, even while standing still.
  setInterval(() => {
    if (AppState.partySheetOpen) updatePartyRosterDOM();
    const sock = AppState.socket;
    if (sock?.connected && AppState.roomCode) {
      const p = mapController.getPlayerTile();
      sock.volatile.emit("pos", { x: p.x, y: p.y, mode: AppState.activityMode, stats: currentWalkStats() });
    }
  }, 3000);
  updatePartyRosterDOM();
  document.getElementById("findEveryoneBtn")?.addEventListener("click", () => {
    closePartySheet();
    mapController?.focusOnParty?.();
    showToast("Zoomed to fit your whole party");
  });

  function buildJoinPayload(cleanCode) {
    const p = mapController.getPlayerTile();
    return {
      code: cleanCode,
      clientId: AppState.clientId,
      name: AppState.user.name,
      x: p.x,
      y: p.y,
      avatarColor: AppState.user.avatarColor,
    };
  }

  if (typeof window.io === "function") {
    const socket = window.io({
      auth: { name: AppState.user.name, clientId: AppState.clientId },
      reconnectionDelayMax: 5000,
    });
    AppState.socket = socket;

    socket.on("connect", () => {
      AppState.socketConnected = true;
      socket.emit("presence:state", { inKarura: isLive() });
      if (AppState.roomCode) {
        socket.emit("join_room", buildJoinPayload(AppState.roomCode), (res) => {
          if (res?.ok) {
            AppState.peers.clear();
            (res.peers || []).forEach(upsertPeer);
            updatePartyRosterDOM();
            mapController.markDirty();
          }
        });
      }
    });

    socket.on("disconnect", () => {
      AppState.socketConnected = false;
    });

    socket.on("presence:count", (summary) => {
      if (summary && typeof summary.onlineNow === "number") {
        AppState.livePresence = summary;
        renderLiveCountUI();
      }
    });

    socket.on("peer:join", (peer) => {
      if (!AppState.roomCode) return;
      upsertPeer(peer);
      unlockPartyBadgeIfEligible();
      updatePartyRosterDOM();
      showToast(`${peer.name} joined room ${AppState.roomCode}`);
    });

    socket.on("peer:pos", (pos) => {
      if (!AppState.roomCode) return;
      const existing = AppState.peers.get(pos.id);
      if (existing) {
        existing.x = pos.x;
        existing.y = pos.y;
        existing.it = Boolean(pos.it);
        if (pos.mode) existing.mode = pos.mode;
        if (pos.stats) existing.stats = pos.stats;
        mapController.markDirty();
        const nowMs = performance.now();
        if (nowMs - lastRosterPaintAt > 1000) {
          lastRosterPaintAt = nowMs;
          updatePartyRosterDOM();
        }
      }
    });

    socket.on("peer:leave", ({ id }) => {
      AppState.peers.delete(id);
      updatePartyRosterDOM();
      mapController.markDirty();
    });

    socket.on("peer:ping", (ping) => {
      if (!AppState.roomCode || !ping) return;
      AppState.pingBeacons.push({
        x: Number.isFinite(ping.x) ? ping.x : 4.5,
        y: Number.isFinite(ping.y) ? ping.y : 18.5,
        name: ping.name || "Friend",
        label: ping.label || "Regroup here!",
        expiresAt: performance.now() + 9000,
      });
      playForestChime(783.99);
      showToast(`📣 ${ping.name}: "${ping.label}"`);
    });

    socket.on("trail:note", (note) => {
      if (!note || !note.text) return;
      AppState.trailNotes.unshift(note);
      AppState.trailNotes = AppState.trailNotes.slice(0, 30);
      mapController.markOverlayDirty();
      if (AppState.currentView === "ranger") renderRangerHazardList();
    });

    /* v2 Release: Tag Mode socket listener commented out for v1.4 launch polish
    socket.on("tag:state", (st) => {
      if (!st) return;
      const wasOn = AppState.tag.on;
      AppState.tag = { on: Boolean(st.on), itId: st.itId || null };
      if (st.passedTo) {
        try { mapController.spawnTagFx(st.passedFrom, st.passedTo); } catch {}
        showToast(
          socket.id === st.passedTo
            ? `💥 ${st.fromName || "A friend"} tagged you. You are IT!`
            : `💥 ${st.toName || "A friend"} is now IT!`,
        );
      } else if (st.on && !wasOn) {
        showToast(socket.id === st.itId ? "Tag started. You are IT!" : "Tag started! Run!");
      } else if (!st.on && wasOn) {
        showToast("Tag ended");
      }
    });
    */

    // Requirement 1: Real-time Ranger hazard resolution update on map pins
    socket.on("trail:note_resolved", ({ id, resolved, resolvedAt }) => {
      const target = AppState.trailNotes.find((n) => Number(n.id) === Number(id));
      if (target) {
        target.resolved = Boolean(resolved);
        target.resolvedAt = resolvedAt || new Date().toISOString();
      }
      mapController.markOverlayDirty();
      if (AppState.currentView === "ranger") renderRangerHazardList();
      showToast("🛡️ KFEET Rangers resolved a trail hazard");
    });

    socket.on("trail:note_reacted", ({ id, reactions }) => {
      if (!id || !reactions) return;
      const target = AppState.trailNotes.find((n) => Number(n.id) === Number(id));
      if (target) target.reactions = reactions;
      const card = document.querySelector(`[data-note-id="${id}"]`);
      if (card) {
        card.querySelectorAll(".react-pill").forEach((btn) => {
          const em = btn.getAttribute("data-emoji");
          const count = Number(reactions[em] || 0);
          const countEl = btn.querySelector(".react-count");
          if (countEl) countEl.textContent = count > 0 ? String(count) : "";
        });
      }
    });
  }

  function unlockPartyBadgeIfEligible() {
    if (!isLive() || AppState.peers.size < 1) return;
    const socialBadge = AppState.badges.find((b) => b.id === "trail-party");
    if (socialBadge && !socialBadge.unlocked) {
      socialBadge.unlocked = true;
      socialBadge.unlockedAt = new Date().toISOString();
      socialBadge.progressText = `Room ${AppState.roomCode || "KARU"}`;
      awardXp(150);
      renderBadgesGrid();
      showToast("👥 Group Walk stamp unlocked! (+150 XP)");
    }
  }

  function emitJoinRoom(rawCode) {
    const clean = String(rawCode || "KARU")
      .replace(/[^a-zA-Z]/g, "")
      .toUpperCase()
      .slice(0, 4)
      .padEnd(4, "A");

    AppState.roomCode = clean;
    AppState.peers.clear();

    const preview = document.getElementById("partyCodePreview");
    if (preview) {
      preview.innerHTML = `Room Code: <b class="text-[#ff9800]">${clean}</b>`;
    }

    const payload = buildJoinPayload(clean);

    if (AppState.socket && AppState.socket.connected) {
      AppState.socket.emit("join_room", payload, (res) => {
        if (res?.ok) {
          AppState.peers.clear();
          (res.peers || []).forEach(upsertPeer);
          unlockPartyBadgeIfEligible();
          updatePartyRosterDOM();
          mapController.markDirty();
          showToast(`Joined group room ${res.code}`);
        } else {
          updatePartyRosterDOM();
          showToast(res?.error || `Joined room ${clean}`);
        }
        setTimeout(closePartySheet, 450);
      });
    } else {
      updatePartyRosterDOM();
      showToast(`Room ${clean} set (offline)`);
      setTimeout(closePartySheet, 450);
    }
  }

  function leaveCurrentRoom() {
    if (AppState.socket?.connected && AppState.roomCode) {
      AppState.socket.emit("room:leave", {});
    }
    AppState.roomCode = null;
    AppState.peers.clear();
    AppState.tag = { on: false, itId: null };
    updatePartyRosterDOM();
    mapController.markDirty();
    showToast("Left group room · Walking solo");
  }

  document.getElementById("openPartyBtn")?.addEventListener("click", openPartySheet);
  document.getElementById("closePartyBtn")?.addEventListener("click", closePartySheet);
  document.getElementById("sheetBackdrop")?.addEventListener("click", closePartySheet);
  document.getElementById("sheetHandle")?.addEventListener("click", closePartySheet);
  document.getElementById("leavePartyBtn")?.addEventListener("click", leaveCurrentRoom);

  const tiles = Array.from(document.querySelectorAll(".code-tile"));
  const generateRandomPartyCode = () => {
    const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    let out = "";
    for (let i = 0; i < 4; i += 1) {
      out += letters[Math.floor(Math.random() * letters.length)];
    }
    return out;
  };

  const setTileCode = (code) => {
    const clean = String(code || "").toUpperCase().slice(0, 4);
    tiles.forEach((t, idx) => {
      t.value = clean[idx] || "";
    });
    const preview = document.getElementById("partyCodePreview");
    if (preview) preview.innerHTML = `Room Code: <b class="text-[#f59e0b]">${clean || "----"}</b>`;
  };

  const getTileCode = () => tiles.map((t) => t.value.trim().toUpperCase() || "A").join("");

  if (!tiles.some((t) => t.value.trim())) {
    setTileCode(generateRandomPartyCode());
  }

  document.getElementById("newPartyCodeBtn")?.addEventListener("click", () => {
    const next = generateRandomPartyCode();
    setTileCode(next);
    showToast(`New private code: ${next}`);
  });

  tiles.forEach((tile, index) => {
    tile.addEventListener("input", (e) => {
      e.target.value = e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase();
      if (e.target.value.length === 1 && index < tiles.length - 1) {
        tiles[index + 1].focus();
      }
      const preview = document.getElementById("partyCodePreview");
      if (preview) preview.innerHTML = `Room Code: <b class="text-[#ff9800]">${getTileCode()}</b>`;
    });
    tile.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !tile.value && index > 0) {
        tiles[index - 1].focus();
      }
    });
  });

  document.getElementById("jumpInBtn")?.addEventListener("click", () => {
    emitJoinRoom(getTileCode());
  });

  document.getElementById("shareRoomLinkBtn")?.addEventListener("click", async () => {
    const code = AppState.roomCode || getTileCode();
    if (!AppState.roomCode) emitJoinRoom(code);
    const inviteUrl = `${window.location.origin}/?room=${code}`;
    const shareData = {
      title: `Join my Karura Forest Group (${code})`,
      text: `Walk with ${AppState.user.name} on Karura Quest! Room code: ${code}`,
      url: inviteUrl,
    };
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(shareData);
        return;
      } catch {}
    }
    try {
      await navigator.clipboard?.writeText(inviteUrl);
      showToast(`Invite link copied: ?room=${code}`);
    } catch {
      showToast(`Share room code: ${code}`);
    }
  });

  document.querySelectorAll(".group-ping-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const label = btn.getAttribute("data-ping") || "Regroup here!";
      const code = AppState.roomCode || getTileCode();
      if (!AppState.roomCode) emitJoinRoom(code);
      const p = mapController.getPlayerTile();
      AppState.pingBeacons.push({
        x: p.x,
        y: p.y,
        name: AppState.user.name,
        label,
        expiresAt: performance.now() + 9000,
      });
      if (AppState.socket?.connected) {
        AppState.socket.emit("room:ping", { x: p.x, y: p.y, label });
      }
      closePartySheet();
      showToast(`Pinged party: "${label}"`);
    });
  });

  const nfcBtn = document.getElementById("nfcBumpBtn");
  const nfcStatus = document.getElementById("nfcStatusLabel");
  nfcBtn?.addEventListener("click", async () => {
    const code = getTileCode();
    if ("NDEFReader" in window && window.isSecureContext) {
      try {
        if (nfcStatus) nfcStatus.textContent = "SCANNING";
        const ndef = new window.NDEFReader();
        await ndef.scan();
        ndef.onreading = (event) => {
          for (const record of event.message.records) {
            const decoded = new TextDecoder().decode(record.data).trim().toUpperCase();
            const match = decoded.match(/[A-Z]{4}/);
            if (match) {
              emitJoinRoom(match[0]);
              return;
            }
          }
        };
        await ndef.write({ records: [{ recordType: "text", data: code }] }).catch(() => {});
        emitJoinRoom(code);
      } catch {
        if (nfcStatus) nfcStatus.textContent = "Retry";
        showToast("Hold phone near an NFC sticker, or use Invite above.");
      }
    } else {
      if (nfcStatus) nfcStatus.textContent = "Android";
      showToast(`NFC tags work on Chrome for Android. Use Invite for ${code}!`);
    }
  });

  /* v2 Release: Tag Mode toggle hidden for v1.4 launch polish
  document.getElementById("tagModeToggle")?.addEventListener("click", () => {
    if (!AppState.roomCode) {
      showToast("Join a group first to play Tag.");
      return;
    }
    if (!AppState.socket?.connected) {
      showToast("You're offline. Tag needs a connection.");
      return;
    }
    AppState.socket.emit("tag:toggle", { on: !AppState.tag.on }, (res) => {
      if (res && !res.ok) showToast(res.error || "Couldn't change Tag mode");
    });
  });
  */

  updatePartyRosterDOM();
}

// ============================================================================
// 7. JUNCTION / POI SHEET & M-PESA GATE PASS MODAL
// ============================================================================
function populatePoiSheetDOM(poi, playerTile = { x: 4.5, y: 18.5 }) {
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt("poi-junction", `JCT-${String(poi.junctionNumber || 1).padStart(2, "0")}`);
  setTxt("poi-category-badge", String(poi.category || "trail").replace(/_/g, " ").toUpperCase());
  setTxt("poi-title", poi.popup?.title || poi.name);
  setTxt("poi-summary", poi.popup?.summary || "");

  if (AppState.net && poi.position) {
    const tiles = estimateRouteTiles(playerTile, { x: poi.position.x + 0.5, y: poi.position.y + 0.5 });
    if (tiles == null) {
      setTxt("poi-nav-eta", "No trail route found");
    } else if (tiles <= 0.3) {
      setTxt("poi-nav-eta", "You are here");
    } else {
      const { distLabel, minutes } = computeRouteMetrics(tiles);
      setTxt("poi-nav-eta", `${distLabel} · ~${minutes} min (5km/h)`);
    }
  }

  const gatePassBtn = document.getElementById("poi-gatepass-btn");
  if (gatePassBtn) {
    gatePassBtn.hidden = !GATE_PASS_POI_IDS.has(poi.id);
  }

  const captureBtn = document.getElementById("poi-capture-btn");
  if (captureBtn) captureBtn.hidden = !AppState.visitedPois.has(poi.id);

  const a11y = poi.accessibility || {};
  setTxt("poi-shade", `${a11y.canopyShadePercent ?? 80}%`);
  setTxt("poi-access", a11y.wheelchairAccessible ? "Step-Free" : "Steep / Steps");
  setTxt("poi-slope", `${a11y.maxGradientPercent ?? 3}% Grade`);
  setTxt("poi-benches", a11y.hasSeating ? "Yes" : "No");

  const tipsBox = document.getElementById("poi-tips-box");
  const tipsList = document.getElementById("poi-tips-list");
  const tips = poi.popup?.tips || [];
  if (tipsBox && tipsList) {
    if (tips.length > 0) {
      tipsBox.hidden = false;
      tipsList.replaceChildren();
      tips.forEach((tip) => {
        const li = document.createElement("li");
        li.textContent = tip;
        tipsList.appendChild(li);
      });
    } else {
      tipsBox.hidden = true;
    }
  }

  const triviaCard = document.getElementById("poi-trivia-card");
  const qEl = document.getElementById("poi-trivia-question");
  const optsContainer = document.getElementById("trivia-options-container");
  const factEl = document.getElementById("poi-trivia-fact");
  const tq = poi.popup?.triviaQuestion;

  if (tq && triviaCard && qEl && optsContainer && factEl) {
    triviaCard.hidden = false;
    qEl.textContent = tq.question;
    factEl.textContent = "";
    optsContainer.replaceChildren();

    tq.options.forEach((optionText, idxNum) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "btn-gummy w-full text-left px-3 py-2 rounded-xl bg-[#0a140d] border border-[#2b4d35] text-[#ecfdf5] text-xs font-bold flex items-center justify-between";
      btn.textContent = optionText;

      btn.addEventListener("click", () => {
        const isCorrect = idxNum === tq.correctIndex;
        if (isCorrect) {
          btn.className =
            "w-full text-left px-3 py-2 rounded-xl bg-[#166534] border border-[#22c55e] text-[#ecfdf5] text-xs font-extrabold flex items-center justify-between";
          factEl.textContent = tq.funFact || "Correct!";
          if (!AppState.answeredTrivia.has(poi.id)) {
            AppState.answeredTrivia.add(poi.id);
            awardXp(50);
            showToast("+50 XP · Trivia answered");
          }
        } else {
          btn.className =
            "w-full text-left px-3 py-2 rounded-xl bg-[#2e1010] border border-[#ef4444]/60 text-red-200 text-xs font-bold flex items-center justify-between";
          factEl.textContent = "Try another option.";
        }
      });
      optsContainer.appendChild(btn);
    });
  } else if (triviaCard) {
    triviaCard.hidden = true;
  }

  const markBtn = document.getElementById("mark-visited-btn");
  if (markBtn) {
    renderMarkVisitedButton(markBtn, AppState.visitedPois.has(poi.id));
  }
}

function renderMarkVisitedButton(markBtn, visited) {
  if (visited) {
    markBtn.className =
      "btn-gummy btn-matte-tile touch-target-44 h-12 px-4 rounded-2xl text-[#a7f3d0] font-heading font-black text-sm flex items-center justify-center gap-1.5";
    markBtn.innerHTML = `<span class="text-[19px] text-[#2d9d5c] inline-flex" aria-hidden="true">${SVG_ICONS.verified}</span><span>Checked In</span>`;
  } else {
    markBtn.className =
      "btn-gummy btn-matte-amber touch-target-44 h-12 px-4 rounded-2xl font-heading font-black text-sm flex items-center justify-center gap-1.5";
    markBtn.innerHTML = `<span class="text-[19px] inline-flex" aria-hidden="true">${SVG_ICONS.check_circle}</span><span>Check In</span>`;
  }
}

function unlockBadgeForPoi(poiId) {
  const map = {
    "gate-a-limuru": { id: "gate-a-starter", text: "JCT-01 Visited", xp: 100 },
    "lily-lake-promenade": { id: "lily-lake-walker", text: "JCT-07 Visited", xp: 150 },
    "waterfall-bench-deck": { id: "waterfall-hiker", text: "JCT-14 Visited", xp: 200 },
    "secret-second-waterfall": { id: "secret-waterfall-finder", text: "JCT-15 Discovered", xp: 250 },
    "mau-mau-caves": { id: "mau-mau-caves", text: "JCT-16 Visited", xp: 250 },
    "monkey-spotting-grove": { id: "colobus-guard", text: "JCT-10 Visited", xp: 150 },
    "sigiria-gate": { id: "sigiria-ridge", text: "JCT-32 Visited", xp: 200 },
  };
  const entry = map[poiId];
  if (!entry) return;
  const b = AppState.badges.find((x) => x.id === entry.id);
  if (b && !b.unlocked) {
    b.unlocked = true;
    b.unlockedAt = new Date().toISOString();
    b.progressText = entry.text;
    awardXp(entry.xp);
  }
  renderBadgesGrid();
  syncUserBadgesAndProfileDOM();
}

function syncGatePassModalDOM() {
  const gp = AppState.gatePass;
  const calc = calculateGatePassTotal(gp);
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt("feeAdultRateLabel", `KES ${calc.adultRate} each`);
  setTxt("feeChildRateLabel", `KES ${calc.childRate} each`);
  setTxt("feeAdultsCount", String(gp.adults));
  setTxt("feeChildrenCount", String(gp.children));
  setTxt("feeDogsCount", String(gp.dogs));
  setTxt("feeCarsCount", String(gp.cars));
  setTxt("feeBikesCount", String(gp.bikes));
  setTxt("gatePassTotalText", `KES ${calc.totalKes.toLocaleString()}`);

  document.querySelectorAll("#feeTierGroup .fee-tier-btn").forEach((btn) => {
    const active = btn.getAttribute("data-tier") === gp.tier;
    btn.className = active
      ? "fee-tier-btn btn-gummy py-2 px-2 rounded-xl bg-[#22c55e] text-[#0a140d] font-heading font-black text-xs"
      : "fee-tier-btn btn-gummy py-2 px-2 rounded-xl bg-[#0a140d] border border-[#2b4d35] text-[#e9d8a6] font-heading font-bold text-xs";
  });
}

function initGatePassCalculatorModal() {
  document.getElementById("openGatePassBtn")?.addEventListener("click", openGatePassModal);
  document.getElementById("poi-gatepass-btn")?.addEventListener("click", openGatePassModal);
  document.getElementById("close-gate-pass-btn")?.addEventListener("click", closeGatePassModal);

  const modalEl = document.getElementById("gate-pass-modal");
  const cardEl = document.getElementById("gate-pass-modal-card");
  modalEl?.addEventListener("click", (e) => {
    if (e.target === modalEl || (cardEl && !cardEl.contains(e.target))) {
      closeGatePassModal();
    }
  });

  document.querySelectorAll("#feeTierGroup .fee-tier-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      AppState.gatePass.tier = btn.getAttribute("data-tier") || "citizen";
      syncGatePassModalDOM();
    });
  });

  document.querySelectorAll("[data-fee-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [key, deltaStr] = (btn.getAttribute("data-fee-step") || "").split(":");
      const delta = Number(deltaStr) || 0;
      if (key in AppState.gatePass) {
        const minVal = key === "adults" ? 0 : 0;
        AppState.gatePass[key] = Math.max(minVal, Math.min(25, AppState.gatePass[key] + delta));
        syncGatePassModalDOM();
      }
    });
  });

  document.getElementById("copyMpesaBtn")?.addEventListener("click", async () => {
    const calc = calculateGatePassTotal(AppState.gatePass);
    try {
      await navigator.clipboard?.writeText(calc.mpesaSummary);
      showToast(`Copied: ${calc.mpesaSummary}`);
    } catch {
      showToast(calc.mpesaSummary);
    }
  });
}

function initPoiSheetEvents(mapController) {
  document.getElementById("closePoiBtn")?.addEventListener("click", closePoiSheet);
  document.getElementById("poiBackdrop")?.addEventListener("click", closePoiSheet);
  document.getElementById("poiHandle")?.addEventListener("click", closePoiSheet);

  // Requirement 5: Full-Circle Heuristic Flow
  // Map Node Tap -> POI Sheet Opens -> Tap "Check In" -> Auto-closes POI sheet
  // & shows toast -> Updates Badges -> Highlights "Journal" tab with a dot indicator.
  const markBtn = document.getElementById("mark-visited-btn");
  markBtn?.addEventListener("click", () => {
    const poi = AppState.selectedPoi;
    if (!poi) return;
    const alreadyVisited = AppState.visitedPois.has(poi.id);
    if (!alreadyVisited && !isLive()) {
      showToast("Stamps unlock when you're physically at the spot in Karura.", {
        tone: "amber",
        actionLabel: "Try Demo",
        onAction: () => {
          const url = new URL(window.location.href);
          url.searchParams.set("demo", "1");
          window.location.href = url.toString();
        },
      });
      return;
    }
    if (!alreadyVisited && !DEMO_MODE && poi.position) {
      const me = mapController.getPlayerTile();
      const away = Math.hypot(poi.position.x + 0.5 - me.x, poi.position.y + 0.5 - me.y) * METERS_PER_TILE;
      if (away > 250) {
        showToast(`Walk to ${poi.name} to check in (${Math.round(away / 10) * 10} m away).`, {
          tone: "amber",
          actionLabel: "Route",
          onAction: () => {
            closePoiSheet();
            mapController.startJunctionNavigation(poi);
          },
        });
        return;
      }
    }
    if (!alreadyVisited) {
      AppState.visitedPois.add(poi.id);
      incrementSpotCount(poi.id);
      awardXp(100);
      unlockBadgeForPoi(poi.id);
      savePersistedProgress();
      playForestChime(783.99);
      mapController.markOverlayDirty();
      notifyPoiUnlocked(poi);
    }
    syncUserBadgesAndProfileDOM();
    renderBadgesGrid();
    renderMarkVisitedButton(markBtn, true);

    // Pre-select this junction in the Journal view dropdown
    const junctionSelect = document.getElementById("junction-select");
    if (junctionSelect) {
      const hasOption = Array.from(junctionSelect.options).some((opt) => opt.value === poi.id);
      if (hasOption) junctionSelect.value = poi.id;
    }

    // Highlight the Journal ("Log") bottom nav tab with a notification dot
    highlightJournalTabDot(true);

    // Auto-close POI sheet & show toast guiding the user
    closePoiSheet();
    showToast(`✓ Checked in at ${poi.popup?.title || poi.name} · Tap Log to leave a note!`);
  });

  document.getElementById("poi-navigate-btn")?.addEventListener("click", () => {
    const poi = AppState.selectedPoi;
    closePoiSheet();
    if (poi && poi.position) {
      mapController.startJunctionNavigation(poi);
    }
  });
}

// ============================================================================
// 8. REAL KARURA FOREST 32x22 TILE MAP WITH NAVIGATION & EAT SUNSET ALERTS
// ============================================================================
function initForestCanvas() {
  const canvas = document.getElementById("forestGladeCanvas");
  const WorldW = GRID_W * TILE;
  const WorldH = GRID_H * TILE;
  const START = { x: 4.5, y: 18.5 };
  const TAP_WALK_SPEED = 6.5; // tiles / second (animated tap-to-walk)
  const GPS_GLIDE_SPEED = 3; // tiles / second (avatar catching up to the blue dot)
  const ARRIVE_TILES = 0.3;
  const UNLOCK_TILES = 0.6;
  const DOCK_FOLLOW_OFFSET_PX = 64; // keeps your dot clear of the bottom walk card

  const noopController = {
    getPlayerTile: () => ({ ...START }),
    startJunctionNavigation: () => {},
    routeToNearestExitGate: () => {},
    focusOnPlayer: () => {},
    resetToGateA: () => {},
    spawnTagFx: () => {},
    markDirty: () => {},
    markOverlayDirty: () => {},
  };
  if (!canvas) return noopController;

  const ctx = canvas.getContext("2d", { alpha: false });
  const terrainLayer = document.createElement("canvas");
  const overlayLayer = document.createElement("canvas");
  const canopyTile = document.createElement("canvas");
  let canopyPattern = null;

  function bakeCanopyPattern() {
    const S = 192;
    canopyTile.width = S;
    canopyTile.height = S;
    const pc = canopyTile.getContext("2d");
    const isLight = document.documentElement.classList.contains("kq-sunlight");
    pc.clearRect(0, 0, S, S);
    const dots = [
      [24, 28, 16], [76, 18, 13], [134, 34, 18], [178, 22, 12],
      [48, 82, 15], [102, 74, 17], [156, 90, 14], [14, 132, 14],
      [68, 142, 18], [126, 136, 15], [174, 154, 16], [38, 178, 13],
    ];
    pc.fillStyle = isLight ? "rgba(45, 157, 92, 0.09)" : "rgba(25, 58, 34, 0.30)";
    for (const [dx, dy, r] of dots) {
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          pc.beginPath();
          pc.arc(dx + ox, dy + oy, r, 0, Math.PI * 2);
          pc.fill();
        }
      }
    }
    canopyPattern = ctx.createPattern(canopyTile, "repeat");
  }

  AppState.mapData = FALLBACK_MAP_DATA;
  AppState.grid = buildGrid(AppState.mapData); // decoration only. Movement uses the vector network.

  function rebuildNetwork() {
    let net = buildNetwork(AppState.mapData);
    if (net.nodes.length < 10) net = buildNetwork(FALLBACK_MAP_DATA);
    AppState.net = net;
  }
  rebuildNetwork();

  const markerCentre = (m) => ({ x: m.position.x + 0.5, y: m.position.y + 0.5 });
  const getMarkers = () => AppState.mapData?.markers || FALLBACK_MAP_DATA.markers;

  const startSnap = snapToNetwork(AppState.net, START.x, START.y);
  const player = {
    x: startSnap ? startSnap.x : START.x,
    y: startSnap ? startSnap.y : START.y,
    walk: null, // { path, d, speed }
    locatePulse: 90,
  };

  const camera = {
    cx: player.x * TILE,
    cy: player.y * TILE,
    targetCx: player.x * TILE,
    targetCy: player.y * TILE,
    zoom: 1.35,
    targetZoom: 1.35,
    minZoom: 0.45,
    maxZoom: 3,
    followPlayer: true,
    fullMapMode: false,
  };

  let viewW = 390;
  let viewH = 680;
  let overlayDirty = true;
  let lastFrameAt = 0;
  let lastEmitAt = 0;
  let lastPillAt = 0;
  let lastSaveAt = 0;
  let lastNavAt = 0;
  let lastTagAt = 0;
  let lastTagPassAt = 0;
  let lastGps = null;
  let offTrailWarned = false;
  const fx = [];

  // ------------------------------------------------------------------------
  // Vector movement: everything happens on the trail curves
  // ------------------------------------------------------------------------
  function routeTo(pt) {
    const from = snapToNetwork(AppState.net, player.x, player.y);
    const to = snapToNetwork(AppState.net, pt.x, pt.y);
    return routeBetween(AppState.net, from, to);
  }

  /** `source` is "gps" (your real position) or "tap" (a preview walk). */
  function startWalk(points, speed, source = "tap") {
    if (!points || points.length < 2) {
      player.walk = null;
      return;
    }
    // In the forest the dot follows your phone's GPS. Taps only plan a route.
    if (source === "tap" && isLive() && !DEMO_MODE) return;
    player.walk = { path: createPath(points), d: 0, speed, source };
  }

  function walkToPoint(tx, ty, { keepNav = false } = {}) {
    if (isLive() && !DEMO_MODE) {
      showToast("Your dot follows your GPS. Tap a junction for directions.");
      return;
    }
    const route = routeTo({ x: tx, y: ty });
    if (!route) {
      showToast("No trail route found from here.");
      return;
    }
    if (!keepNav) {
      AppState.navTarget = null;
      AppState.navRoute = null;
      const banner = document.getElementById("navHudBanner");
      if (banner) banner.hidden = true;
    }
    startWalk(route.points, TAP_WALK_SPEED);
  }

  function nearestMarker() {
    let best = null;
    let bestD = Infinity;
    for (const m of getMarkers()) {
      const c = markerCentre(m);
      const d = Math.hypot(c.x - player.x, c.y - player.y);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return { marker: best, dist: bestD };
  }

  function updatePlayerStatusPill() {
    const { marker, dist } = nearestMarker();
    if (!marker) return;
    syncUserBadgesAndProfileDOM(`${dist <= 1 ? "At" : "Near"} ${marker.name} (J${marker.junctionNumber})`);
    if (isLive() && AppState.currentView !== "splash" && dist <= UNLOCK_TILES && !AppState.visitedPois.has(marker.id)) {
      AppState.visitedPois.add(marker.id);
      incrementSpotCount(marker.id);
      unlockBadgeForPoi(marker.id);
      savePersistedProgress();
      overlayDirty = true;
      vibratePulse([70, 40, 70]);
      speakCue(`You reached ${marker.name}`);
      showToast(`Reached ${marker.name} (J${marker.junctionNumber})`);
      notifyPoiUnlocked(marker);
    }
  }

  // ------------------------------------------------------------------------
  // Navigation HUD (junction-to-junction along the curves)
  // ------------------------------------------------------------------------
  function updateNavHud(now) {
    const banner = document.getElementById("navHudBanner");
    const target = AppState.navTarget;
    if (!target?.position) {
      if (banner) banner.hidden = true;
      return;
    }
    let remaining;
    if (player.walk) {
      remaining = player.walk.path.length - player.walk.d;
    } else {
      if (now - lastNavAt > 600 || !AppState.navRoute) {
        lastNavAt = now;
        AppState.navRoute = routeTo(markerCentre(target));
      }
      remaining = AppState.navRoute ? AppState.navRoute.length : 0;
    }

    if (remaining <= ARRIVE_TILES) {
      showToast(`🏁 Arrived at ${target.name} (J${target.junctionNumber})!`);
      playForestChime(880);
      vibratePulse([90, 50, 90]);
      speakCue(`Arrived at ${target.name}`);
      AppState.navTarget = null;
      AppState.navRoute = null;
      if (banner) banner.hidden = true;
      return;
    }
    const { distLabel, minutes } = computeRouteMetrics(remaining);
    const turnPrompt = getNextTurnPrompt(AppState.navRoute?.points, player, getMarkers(), METERS_PER_TILE);
    if (banner) banner.hidden = false;
    const t = document.getElementById("navTargetLabel");
    const e = document.getElementById("navEtaLabel");
    if (t) t.textContent = `To J${target.junctionNumber} · ${target.name}`;
    if (e) e.textContent = turnPrompt ? `${turnPrompt} · ~${minutes} min` : `${distLabel} · ~${minutes} min walk`;
  }

  function startJunctionNavigation(poi) {
    if (!poi?.position) return;
    const route = routeTo(markerCentre(poi));
    if (!route) {
      showToast("No trail route found to that junction.");
      return;
    }
    if (route.length <= ARRIVE_TILES) {
      showToast(`You are already at ${poi.name}`);
      return;
    }
    AppState.navTarget = poi;
    AppState.navRoute = route;
    startWalk(route.points, TAP_WALK_SPEED);
    const { distLabel, minutes } = computeRouteMetrics(route.length);
    playForestChime(659.25);
    showToast(`🧭 Route to ${poi.name}: ${distLabel} (~${minutes} min at 5km/h)`);
    updateNavHud(performance.now());
  }

  function routeToNearestExitGate() {
    const { gate } = findNearestExitGate(AppState.net, getMarkers(), { x: player.x, y: player.y });
    if (gate) startJunctionNavigation(gate);
    else showToast("Could not find an exit route.");
  }

  function stopJunctionNavigation() {
    AppState.navTarget = null;
    AppState.navRoute = null;
    player.walk = null;
    const banner = document.getElementById("navHudBanner");
    if (banner) banner.hidden = true;
    showToast("Navigation cleared");
  }

  // East Africa Time sunset & 18:00 gate closing banner
  function refreshEatSunsetBanner() {
    const banner = document.getElementById("sunsetAlertBanner");
    const textEl = document.getElementById("sunsetCountdownText");
    if (!banner) return;
    const forceSunset = new URLSearchParams(window.location.search).get("sunset") === "1";
    const status = computeEatGateStatus(new Date(), forceSunset);
    banner.hidden = !status.showAlert;
    if (status.showAlert && textEl) textEl.textContent = status.bannerText;
  }
  refreshEatSunsetBanner();
  setInterval(refreshEatSunsetBanner, 30000);
  document.getElementById("routeNearestGateBtn")?.addEventListener("click", routeToNearestExitGate);

  // ------------------------------------------------------------------------
  // GPS: snap the blue dot to the nearest trail curve, glide the avatar along it
  // ------------------------------------------------------------------------
  function handleGpsFix(pos) {
    try {
      const { latitude, longitude, accuracy, speed, altitude, heading } = pos.coords;
      if (Number.isFinite(heading)) AppState.compassDeg = heading;
      if (AppState.walkSession.state === "active" && Number.isFinite(altitude)) {
        const res = computeElevationGain(AppState._lastAltitudeM, altitude);
        AppState._lastAltitudeM = res.anchor;
        if (res.gain > 0) AppState.elevationGainM += res.gain;
      }
      if (!AppState.activityAutoLocked && Number.isFinite(speed) && speed > 0.5) {
        const inferred = detectActivityFromSpeed(speed * 3.6);
        if (inferred !== AppState.activityMode) setActivityMode(inferred, { manual: false });
      }
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
      // A very rough fix (cell tower, Wi-Fi guess) can't say where you are. Keep waiting.
      if (Number.isFinite(accuracy) && accuracy > 300) return;

      const markers = getMarkers();
      if (!isNearKarura(latitude, longitude, markers)) {
        AppState.gpsFix = null;
        setPresence("outside");
        return;
      }
      setPresence("inside");

      const centred = markers.map((m) => ({ ...m, position: { ...m.position, x: m.position.x + 0.5, y: m.position.y + 0.5 } }));
      const g = latLngToCalibratedGrid(latitude, longitude, centred);

      const snap = snapToNetwork(AppState.net, g.x, g.y);
      if (!snap) return;
      const offTrailM = snap.dist * METERS_PER_TILE;
      AppState.gpsFix = {
        x: snap.x,
        y: snap.y,
        rawX: g.x,
        rawY: g.y,
        accuracyTiles: Number.isFinite(accuracy) ? accuracy / METERS_PER_TILE : 0.1,
        offTrailM,
      };
      if (offTrailM > 60 && !offTrailWarned) {
        offTrailWarned = true;
        showToast("You look off the marked trails. Showing the nearest path.");
      } else if (offTrailM <= 40) {
        offTrailWarned = false;
      }

      // Glide the avatar along the curves to the snapped point. Small gaps are GPS
      // jitter, so ignore them or a phone sitting still would "walk" on its own.
      const gap = Math.hypot(snap.x - player.x, snap.y - player.y);
      const jitterM = Math.max(6, Math.min(25, (Number.isFinite(accuracy) ? accuracy : 10) * 0.4));
      if (gap * METERS_PER_TILE > jitterM) {
        const from = snapToNetwork(AppState.net, player.x, player.y);
        const route = routeBetween(AppState.net, from, snap);
        if (route) startWalk(route.points, Math.max(GPS_GLIDE_SPEED, gap * 2), "gps");
      }

      // Distance-to-steps fallback (ignored automatically while the motion sensor is live).
      const here = { lat: latitude, lng: longitude };
      if (lastGps && (!Number.isFinite(accuracy) || accuracy <= 35)) {
        const m = haversineMeters(lastGps, here);
        const minStepM = Math.max(3, (Number.isFinite(accuracy) ? accuracy : 0) * 0.3);
        if (m >= minStepM && m <= 80) AppState.stepCounter?.addGpsMeters(m);
        if (m >= minStepM) lastGps = here;
      } else if (!lastGps) {
        lastGps = here;
      }
    } catch (err) {
      console.error("[KaruraQuest] GPS fix error:", err);
    }
  }

  /** Start watching GPS once. Safe to call repeatedly. */
  function ensureGps() {
    if (AppState.gpsWatchStop) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setPresence("denied");
      return;
    }
    let announcedSearch = false;
    try {
      AppState.gpsWatchStop = watchGps({
        onFix: (pos) => {
          const first = !AppState.gpsFix;
          handleGpsFix(pos);
          if (first && AppState.gpsFix) showToast("GPS locked to the nearest trail");
        },
        onError: (err) => {
          if (err?.code === "denied" || err?.code === "unsupported") {
            AppState.gpsWatchStop?.();
            AppState.gpsWatchStop = null;
            AppState.gpsFix = null;
            setPresence("denied");
          } else if (!announcedSearch) {
            announcedSearch = true;
            showToast(err?.message || "Looking for your location…");
          }
        },
      });
    } catch {
      AppState.gpsWatchStop = null;
      setPresence("denied");
    }
  }
  AppState.ensureGps = ensureGps;
  AppState.getNearestMarker = () => nearestMarker().marker;
  AppState.rebakeMapTheme = () => {
    bakeTerrain();
    overlayDirty = true;
  };

  // ------------------------------------------------------------------------
  // Tag mode + collision effects
  // ------------------------------------------------------------------------
  function positionOf(id) {
    if (AppState.socket && id === AppState.socket.id) return { x: player.x, y: player.y };
    const peer = AppState.peers.get(id);
    return peer ? { x: peer.x, y: peer.y } : null;
  }

  function spawnTagFx(idA, idB) {
    const born = performance.now();
    for (const id of [idA, idB]) {
      const p = positionOf(id);
      if (p) fx.push({ x: p.x, y: p.y, born });
    }
    try { navigator.vibrate?.([120, 60, 160]); } catch { /* unsupported */ }
    playForestChime(987.77);
  }

  function tagTick(now) {
    if (now - lastTagAt < 250) return;
    lastTagAt = now;
    const s = AppState.socket;
    if (!AppState.tag.on || !AppState.roomCode || !s?.connected) return;
    const target = findTagTarget({
      isIt: AppState.tag.itId === s.id,
      self: { x: player.x, y: player.y },
      peers: AppState.peers.values(),
      now,
      lastPassAt: lastTagPassAt,
      radiusM: TAG_RADIUS_M,
    });
    if (target) {
      lastTagPassAt = now;
      s.emit("tag:pass", { to: target }, () => {});
    }
  }

  // ------------------------------------------------------------------------
  // Smooth vector renderer. Layers are baked at 2x so zoomed-in views stay crisp.
  // ------------------------------------------------------------------------
  const LAYER_SCALE = 2;

  function prepLayer(layer) {
    layer.width = WorldW * LAYER_SCALE;
    layer.height = WorldH * LAYER_SCALE;
    const c = layer.getContext("2d");
    c.setTransform(LAYER_SCALE, 0, 0, LAYER_SCALE, 0, 0);
    c.clearRect(0, 0, WorldW, WorldH);
    c.lineCap = "round";
    c.lineJoin = "round";
    return c;
  }

  const tileCentre = (pt) => [pt.x * TILE + TILE / 2, pt.y * TILE + TILE / 2];

  // Same curve the network samples: moveTo P0, quadratic through midpoints, line to the end.
  function strokeSmooth(c, pts) {
    if (!pts || pts.length < 2) return;
    const P = pts.map(tileCentre);
    c.beginPath();
    c.moveTo(P[0][0], P[0][1]);
    for (let i = 1; i < P.length - 1; i++) {
      c.quadraticCurveTo(P[i][0], P[i][1], (P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2);
    }
    c.lineTo(P[P.length - 1][0], P[P.length - 1][1]);
    c.stroke();
  }

  const pseudo = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  function bakeTerrain() {
    bakeCanopyPattern();
    const c = prepLayer(terrainLayer);
    const data = AppState.mapData || FALLBACK_MAP_DATA;
    const isLight = document.documentElement.classList.contains("kq-sunlight");
    // Transparent base so the infinite canopy pattern in renderFrame extends seamlessly without rectangle edges!

    // Karura & Ruaka River ribbons + Lily Lake shimmer
    c.save();
    c.strokeStyle = isLight ? "rgba(56, 189, 248, 0.42)" : "rgba(28, 122, 140, 0.36)";
    c.lineWidth = 10;
    strokeSmooth(c, [{ x: 3, y: 12 }, { x: 8, y: 11 }, { x: 13, y: 9 }, { x: 15, y: 8 }, { x: 19, y: 9 }, { x: 25, y: 10 }]);
    strokeSmooth(c, [{ x: 15, y: 3 }, { x: 16, y: 6 }, { x: 20, y: 7 }, { x: 24, y: 6 }]);
    c.restore();

    // Lily Lake gentle pond highlight at J7
    const [lx, ly] = tileCentre({ x: 8, y: 14 });
    const lakeGrad = c.createRadialGradient(lx, ly, 4, lx, ly, TILE * 1.1);
    lakeGrad.addColorStop(0, isLight ? "rgba(56, 189, 248, 0.28)" : "rgba(28, 108, 122, 0.36)");
    lakeGrad.addColorStop(1, "rgba(10, 40, 48, 0)");
    c.fillStyle = lakeGrad;
    c.beginPath();
    c.arc(lx, ly, TILE * 1.1, 0, Math.PI * 2);
    c.fill();

    // Subtle elevation contour rings around Junction 12 valley climb
    const [j12x, j12y] = tileCentre({ x: 13, y: 9 });
    c.save();
    c.strokeStyle = isLight ? "rgba(122, 92, 27, 0.16)" : "rgba(233, 216, 166, 0.08)";
    c.lineWidth = 1;
    for (const r of [28, 46, 66]) {
      c.beginPath();
      c.ellipse(j12x, j12y, r * 1.25, r * 0.85, -0.25, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();

    // Subtle perimeter roads & labels so Gate A, Sigiria Gate, and Gate C sit visibly on roads
    c.save();
    c.strokeStyle = isLight ? "rgba(15, 36, 22, 0.14)" : "rgba(233, 216, 166, 0.12)";
    c.lineWidth = 4;
    c.setLineDash([8, 8]);
    // Western road (Limuru Rd -> Sigiria / Peponi Rd)
    c.beginPath();
    c.moveTo(...tileCentre({ x: 3.1, y: 20.5 }));
    c.lineTo(...tileCentre({ x: 3.1, y: 6.2 }));
    c.stroke();
    // Eastern road (Kiambu Rd past Gate C)
    c.beginPath();
    c.moveTo(...tileCentre({ x: 28.4, y: 5.5 }));
    c.lineTo(...tileCentre({ x: 28.4, y: 17.5 }));
    c.stroke();
    c.setLineDash([]);

    c.font = "800 10px 'Space Mono', monospace";
    c.fillStyle = isLight ? "rgba(15, 36, 22, 0.42)" : "rgba(233, 216, 166, 0.32)";
    c.textAlign = "center";
    c.fillText("LIMURU RD", tileCentre({ x: 5, y: 20 })[0], tileCentre({ x: 5, y: 20 })[1] + 10);

    // Rotated road labels parallel to the dashed western & eastern roads
    c.save();
    const [sx, sy] = tileCentre({ x: 2.35, y: 12.2 });
    c.translate(sx, sy);
    c.rotate(-Math.PI / 2);
    c.fillText("SIGIRIA / PEPONI RD", 0, 0);
    c.restore();

    c.save();
    const [kx, ky] = tileCentre({ x: 29.2, y: 11.5 });
    c.translate(kx, ky);
    c.rotate(Math.PI / 2);
    c.fillText("KIAMBU RD", 0, 0);
    c.restore();

    c.restore();

    // Crisp transit bed casing underneath trail vectors
    const routes = data.routes || [];
    c.strokeStyle = isLight ? "rgba(15, 36, 22, 0.22)" : "rgba(6, 13, 9, 0.92)";
    c.lineWidth = 10;
    routes.forEach((r) => strokeSmooth(c, r.waypoints));
  }

  // extractWildlifeEmoji is defined at module level (exported); available via closure scope

  function bakeOverlay() {
    const c = prepLayer(overlayLayer);
    const data = AppState.mapData || FALLBACK_MAP_DATA;
    const filter = AppState.activeRouteFilter;
    const recRoute = AppState.recommendedRouteId;

    // Crisp Vector Transit Style Palette
    const ROUTE_PALETTE = {
      "route-15km-green": "#22c55e",   // Walking (15km Green)
      "route-5km-yellow": "#34d399",   // Walking (5km Waterfall Mint-Green)
      "route-10km-blue": "#38bdf8",    // Running (10km Sky Blue)
      "route-cycling-red": "#f97316",  // Cycling (12km Orange/Red)
    };

    const ROUTE_WIDTHS = {
      "route-15km-green": 5.2,
      "route-5km-yellow": 4.2,
      "route-10km-blue": 3.6,
      "route-cycling-red": 3.4,
    };

    const visible = (data.routes || []).filter(
      (r) => filter === "all" || filter === r.id || filter === "benches",
    );

    visible.forEach((r) => {
      const colour = ROUTE_PALETTE[r.id] || r.colorHex || "#22c55e";
      const isHighlighted = filter === r.id || recRoute === r.id;
      c.save();
      c.shadowColor = colour;
      c.shadowBlur = isHighlighted ? 8 : 0;
      c.strokeStyle = colour;
      c.lineWidth = isHighlighted ? 6.2 : ROUTE_WIDTHS[r.id] || 3.8;
      strokeSmooth(c, r.waypoints);
      c.restore();
    });

    // Hidden "Panya" Shortcut Footpaths (always visible dotted paths; bolded when isolated or recommended)
    if (filter === "all" || filter === "panya") {
      const panyaHighlight = filter === "panya" || recRoute === "panya";
      c.save();
      c.strokeStyle = panyaHighlight ? "#f59e0b" : "#e9d8a6";
      c.lineWidth = panyaHighlight ? 3.8 : 2.3;
      c.shadowColor = panyaHighlight ? "#f59e0b" : "transparent";
      c.shadowBlur = panyaHighlight ? 6 : 0;
      c.setLineDash([4, 7]);
      for (const p of data.panyaRoutes || []) strokeSmooth(c, p.pathTiles);
      c.restore();
    }

    const markers = data.markers || [];

    // Pass 0: Live Trail Conditions Layer (tint junctions with active hazards)
    const hazardJunctions = new Set(
      AppState.trailNotes
        .filter((n) => !n.resolved && (n.isCritique || String(n.text || "").includes("⚠️") || /fallen tree|muddy/i.test(n.text || "")))
        .map((n) => n.junctionId),
    );
    for (const m of markers) {
      if (!hazardJunctions.has(m.id)) continue;
      const [hx, hy] = tileCentre(m.position);
      c.save();
      c.strokeStyle = "rgba(239, 68, 68, 0.65)";
      c.fillStyle = "rgba(239, 68, 68, 0.14)";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(hx, hy, 22, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.restore();
    }

    // Pass 1: Crisp circular transit nodes with icon
    for (const m of markers) {
      const [cx, cy] = tileCentre(m.position);
      const visited = AppState.visitedPois.has(m.id);
      const hasBench = Boolean(m.accessibility?.hasSeating);
      const highlightBench = filter === "benches" && hasBench;
      const isGate = EXIT_GATE_IDS.includes(m.id);
      const isSecret = m.id === "secret-second-waterfall";
      const colour = visited ? "#22c55e" : isGate || isSecret ? "#f59e0b" : "#a7f3d0";
      const R = isGate ? 16 : 14;

      const halo = c.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.85);
      halo.addColorStop(
        0,
        visited
          ? "rgba(34,197,94,0.28)"
          : isGate || isSecret
            ? "rgba(245,158,11,0.3)"
            : "rgba(167,243,208,0.2)",
      );
      halo.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = halo;
      c.beginPath();
      c.arc(cx, cy, R * 1.85, 0, Math.PI * 2);
      c.fill();

      c.fillStyle = "#0a140d";
      c.strokeStyle = highlightBench ? "#ecfdf5" : colour;
      c.lineWidth = highlightBench ? 3.5 : 3;
      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      c.font = "15px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#ecfdf5";
      c.fillText(highlightBench ? "🪑" : isSecret ? "🫧" : ICONS[m.popup?.spriteIcon] || "📍", cx, cy + 0.5);
    }

    // Pass 2: Restored Smartly-Offset POI Labels (background pill + thin crisp stroke,
    // positioned with directional offsets so they do not clash with thick trail lines)
    const POI_LABEL_META = {
      1:  { text: "J1 · Gate A", dx: 0, dy: 25 },
      7:  { text: "J7 · Lily Lake", dx: -14, dy: 24 },
      10: { text: "J10 · Monkey Corner", dx: 0, dy: 24 },
      12: { text: "J12 · The Climb", dx: -36, dy: -24 },
      14: { text: "J14 · Waterfall", dx: 36, dy: 24 },
      15: { text: "J15 · Secret Falls", dx: -26, dy: -24 },
      16: { text: "J16 · Mau Mau Caves", dx: -8, dy: -26 },
      19: { text: "J19 · Water Stop", dx: -16, dy: -24 },
      21: { text: "J21 · KFEET Maze", dx: 18, dy: 24 },
      23: { text: "J23 · Bike Hub", dx: -26, dy: -24 },
      24: { text: "J24 · Gate C", dx: -4, dy: 26 },
      28: { text: "J28 · Ruaka Ridge", dx: 36, dy: 26 },
      32: { text: "J32 · Sigiria Gate", dx: 22, dy: -26 },
    };

    for (const m of markers) {
      const [cx, cy] = tileCentre(m.position);
      const visited = AppState.visitedPois.has(m.id);
      const layout = POI_LABEL_META[m.junctionNumber] || {
        text: `J${m.junctionNumber} · ${String(m.name || "").split("·")[0].trim().slice(0, 14)}`,
        dx: 0,
        dy: 24,
      };

      c.font = "800 10.5px 'Nunito', sans-serif";
      const tw = Math.ceil(c.measureText(layout.text).width) + 16;
      const pillH = 19;
      const px = cx + layout.dx;
      const py = cy + layout.dy;

      const isLightMap = document.documentElement.classList.contains("kq-sunlight");
      c.save();
      c.shadowColor = isLightMap ? "rgba(15, 36, 22, 0.18)" : "rgba(0, 0, 0, 0.72)";
      c.shadowBlur = 6;
      c.fillStyle = isLightMap ? "rgba(255, 253, 247, 0.94)" : "rgba(10, 20, 13, 0.92)";
      c.strokeStyle = visited ? "rgba(45, 157, 92, 0.9)" : isLightMap ? "rgba(15, 36, 22, 0.28)" : "rgba(233, 216, 166, 0.45)";
      c.lineWidth = 1.15;
      c.beginPath();
      c.roundRect(px - tw / 2, py - pillH / 2, tw, pillH, 9.5);
      c.fill();
      c.stroke();
      c.restore();

      c.fillStyle = isLightMap ? (visited ? "#1b683b" : "#0f2416") : (visited ? "#a7f3d0" : "#e9d8a6");
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(layout.text, px, py + 0.5);
    }

    // Pass 3: Animal Sightings (🐒, 🦌, 🦅) & Ranger Trail Note Pins
    const wildlifeByJunction = new Map();
    const notesByJunction = new Map();
    for (const n of AppState.trailNotes) {
      if (!n.junctionId) continue;
      const animalEmoji = extractWildlifeEmoji(n.text);
      if (animalEmoji && !wildlifeByJunction.has(n.junctionId)) {
        wildlifeByJunction.set(n.junctionId, animalEmoji);
      } else if (!notesByJunction.has(n.junctionId)) {
        notesByJunction.set(n.junctionId, n);
      }
    }

    for (const [jId, animal] of wildlifeByJunction.entries()) {
      const marker = markers.find((m) => m.id === jId);
      if (!marker) continue;
      const [mx, my] = tileCentre(marker.position);
      const ax = mx - 17;
      const ay = my - 17;
      c.save();
      c.fillStyle = "#e9d8a6";
      c.strokeStyle = "#2d9d5c";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(ax, ay, 11, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.restore();
      c.font = "13px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(animal, ax, ay + 0.5);
    }

    for (const [jId, note] of notesByJunction.entries()) {
      const marker = markers.find((m) => m.id === jId);
      if (!marker) continue;
      const [mx, my] = tileCentre(marker.position);
      const nx = mx + 18;
      const ny = my - 18;
      c.save();
      c.fillStyle = note.resolved ? "#22c55e" : note.isCritique ? "#f59e0b" : "#a7f3d0";
      c.strokeStyle = "#0a140d";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(nx, ny, 9.5, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.restore();
      c.font = "bold 11px sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#0a140d";
      c.fillText(note.resolved ? "✓" : note.isCritique ? "!" : "•", nx, ny + 0.5);
    }

    overlayDirty = false;
  }

  // "Cover" zoom: the map always fills the screen, so it can never be zoomed out
  // smaller than the physical screen bounds.
  // Contain-fit inside the safe map area (leaving room for top filter bar and bottom walk card)
  const containZoom = () => Math.max(0.42, Math.min((viewW - 24) / (WorldW * 0.86), Math.max(240, viewH - 220) / (WorldH * 0.86)));
  const computeFitZoom = () => containZoom();
  const fitCenterY = () => WorldH / 2 + 26 / Math.max(0.4, computeFitZoom());

  function clampCamera() {
    camera.targetZoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, camera.targetZoom));
    camera.zoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, camera.zoom));
    const clampAxis = (value, zoom, view, world) => {
      const half = view / 2 / zoom;
      if (half * 2 >= world) return world / 2;
      return Math.max(half, Math.min(world - half, value));
    };
    camera.targetCx = clampAxis(camera.targetCx, camera.targetZoom, viewW, WorldW);
    camera.targetCy = clampAxis(camera.targetCy, camera.targetZoom, viewH, WorldH);
    camera.cx = clampAxis(camera.cx, camera.zoom, viewW, WorldW);
    camera.cy = clampAxis(camera.cy, camera.zoom, viewH, WorldH);
  }

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    viewW = rect.width;
    viewH = rect.height;
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    camera.minZoom = Math.min(0.45, containZoom() * 0.85);
    if (camera.fullMapMode) {
      camera.targetZoom = computeFitZoom();
      camera.targetCx = WorldW / 2;
      camera.targetCy = fitCenterY();
    }
    clampCamera();
    if (AppState.currentView !== "map") {
      renderFrame(performance.now());
    }
  }

  function updateFitMapBtnUI() {
    const icon = document.getElementById("fitMapIcon");
    const lbl = document.getElementById("fitMapLabel");
    if (icon) setSvgIcon(icon, camera.fullMapMode ? "center_focus_strong" : "zoom_out_map");
    if (lbl) lbl.textContent = camera.fullMapMode ? "Me" : "Full";
  }

  function focusOnPlayer(zoomLevel = 1.45) {
    camera.fullMapMode = false;
    camera.followPlayer = true;
    camera.targetZoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, zoomLevel));
    camera.targetCx = player.x * TILE;
    camera.targetCy = player.y * TILE;
    player.locatePulse = 110;
    updateFitMapBtnUI();
  }

  function toggleFullMapOverview() {
    camera.fullMapMode = !camera.fullMapMode;
    if (camera.fullMapMode) {
      camera.followPlayer = false;
      camera.targetZoom = computeFitZoom();
      camera.targetCx = WorldW / 2;
      camera.targetCy = fitCenterY();
      showToast("Expanded full Karura Forest trail map");
    } else {
      focusOnPlayer(1.45);
      showToast("Centered on your character");
    }
    updateFitMapBtnUI();
  }

  function activeRoutePoints() {
    if (player.walk) return player.walk.path.remainingFrom(player.walk.d);
    if (AppState.navTarget && AppState.navRoute?.points?.length > 1) {
      return [{ x: player.x, y: player.y }, ...AppState.navRoute.points.slice(1)];
    }
    return null;
  }

  /** The path you have actually walked this trip, as a soft blue line behind your dot. */
  function drawWalkedTrail() {
    const h = AppState.walkHistory;
    if (!isLive() || !hasWalkSession() || h.length < 2) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(96, 165, 250, 0.85)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(h[0].x * TILE, h[0].y * TILE);
    for (let i = 1; i < h.length; i++) ctx.lineTo(h[i].x * TILE, h[i].y * TILE);
    ctx.stroke();
    ctx.restore();
  }

  function drawGlowingBreadcrumbs(now) {
    const pts = activeRoutePoints();
    if (!pts || pts.length < 2) return;

    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * TILE, pts[0].y * TILE);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * TILE, pts[i].y * TILE);
    };

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(255, 152, 0, 0.32)";
    ctx.lineWidth = 11;
    trace();
    ctx.stroke();

    ctx.strokeStyle = "#ff9800";
    ctx.lineWidth = 4.5;
    ctx.setLineDash([9, 7]);
    ctx.lineDashOffset = -(now * 0.035) % 16;
    trace();
    ctx.stroke();
    ctx.setLineDash([]);

    const end = pts[pts.length - 1];
    const ring = 16 + ((now * 0.02) % 14);
    ctx.strokeStyle = "rgba(255, 152, 0, 0.9)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(end.x * TILE, end.y * TILE, ring, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawCharacterSprite(worldX, worldY, label, color, isSelf, bob, isIt) {
    ctx.save();

    if (isSelf && player.locatePulse > 0) {
      const r1 = 18 + ((110 - player.locatePulse) % 45);
      ctx.strokeStyle = "rgba(34, 197, 94, 0.85)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(worldX, worldY, r1, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (isIt) {
      const pulse = 16 + Math.sin(performance.now() * 0.008) * 3;
      ctx.strokeStyle = "#ff9800";
      ctx.lineWidth = 3.5;
      ctx.shadowColor = "#ff9800";
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(worldX, worldY + bob, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.beginPath();
    ctx.ellipse(worldX, worldY + 11, 10, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = color;
    ctx.strokeStyle = isSelf ? "#ecfdf5" : "#e9d8a6";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(worldX, worldY + bob, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const tagText = isIt ? `IT · ${label}` : label;
    const tagY = worldY - 24 + bob;
    ctx.font = "bold 11px 'Nunito', sans-serif";
    const tagW = ctx.measureText(tagText).width + 14;
    ctx.fillStyle = isIt ? "#ff9800" : isSelf ? "#22c55e" : "rgba(19, 34, 22, 0.95)";
    ctx.strokeStyle = isSelf || isIt ? "#0a140d" : "#a7f3d0";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(worldX - tagW / 2, tagY - 9, tagW, 18, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isSelf || isIt ? "#0a140d" : "#e9d8a6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tagText, worldX, tagY + 0.5);
    ctx.restore();
  }

  function drawTagFx(now) {
    for (let i = fx.length - 1; i >= 0; i--) {
      const age = (now - fx[i].born) / 900;
      if (age >= 1) {
        fx.splice(i, 1);
        continue;
      }
      const px = fx[i].x * TILE;
      const py = fx[i].y * TILE;
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = "#ff9800";
      ctx.lineWidth = 4 * (1 - age) + 1;
      ctx.beginPath();
      ctx.arc(px, py, 12 + age * 70, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#ecfdf5";
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2;
        const r = 10 + age * 55;
        ctx.beginPath();
        ctx.arc(px + Math.cos(a) * r, py + Math.sin(a) * r, 3.2 * (1 - age) + 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function renderFrame(now) {
    if (AppState.currentView === "map" || AppState.currentView === "splash") {
      const dt = Math.min(50, lastFrameAt ? now - lastFrameAt : 16);
      lastFrameAt = now;
      if (overlayDirty) bakeOverlay();

      // Glide along the trail curve: no hidden grid, no zig-zag.
      let moving = false;
      if (player.walk) {
        const w = player.walk;
        w.d = Math.min(w.path.length, w.d + (w.speed * dt) / 1000);
        const p = w.path.pointAt(w.d);
        if (p) {
          const moved = Math.hypot(p.x - player.x, p.y - player.y);
          player.x = p.x;
          player.y = p.y;
          moving = true;
          // Only real movement in the forest counts. Preview walks never touch your stats.
          if (isLive() && (w.source === "gps" || DEMO_MODE)) {
            AppState.tilesWalked += moved;
            AppState.walkSession.addMeters(moved * METERS_PER_TILE);
            const last = AppState.walkHistory[AppState.walkHistory.length - 1];
            if (!last || Math.hypot(last.x - p.x, last.y - p.y) >= 0.12) {
              AppState.walkHistory.push({ x: p.x, y: p.y });
              if (AppState.walkHistory.length > 600) AppState.walkHistory.shift();
            }
          }
        }
        if (w.d >= w.path.length) player.walk = null;

        if (now - lastSaveAt > 2500) {
          lastSaveAt = now;
          savePersistedProgress();
        }
        if (AppState.socket?.connected && AppState.roomCode && now - lastEmitAt > 120) {
          lastEmitAt = now;
          AppState.socket.volatile.emit("pos", { x: player.x, y: player.y, mode: AppState.activityMode, stats: currentWalkStats() });
        }
      }

      if (now - lastPillAt > 200) {
        lastPillAt = now;
        updatePlayerStatusPill();
        updateNavHud(now);
      }
      tagTick(now);
      if (player.locatePulse > 0) player.locatePulse -= 1;

      if (camera.followPlayer && !camera.fullMapMode) {
        camera.targetCx = player.x * TILE;
        camera.targetCy = player.y * TILE + DOCK_FOLLOW_OFFSET_PX / camera.zoom;
      }
      clampCamera();
      camera.zoom += (camera.targetZoom - camera.zoom) * 0.22;
      camera.cx += (camera.targetCx - camera.cx) * 0.22;
      camera.cy += (camera.targetCy - camera.cy) * 0.22;

      ctx.fillStyle = document.documentElement.classList.contains("kq-sunlight") ? "#efe8d8" : "#0b170e";
      ctx.fillRect(0, 0, viewW, viewH);

      ctx.save();
      ctx.translate(viewW / 2, viewH / 2);
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-camera.cx, -camera.cy);

      if (canopyPattern) {
        ctx.fillStyle = canopyPattern;
        ctx.fillRect(-WorldW * 2, -WorldH * 2, WorldW * 5, WorldH * 5);
      }
      ctx.drawImage(terrainLayer, 0, 0, WorldW, WorldH);
      ctx.drawImage(overlayLayer, 0, 0, WorldW, WorldH);

      drawWalkedTrail();
      drawGlowingBreadcrumbs(now);

      AppState.pingBeacons = AppState.pingBeacons.filter((b) => b.expiresAt > now);
      for (const b of AppState.pingBeacons) {
        const r = 14 + ((now * 0.04) % 28);
        ctx.strokeStyle = "#ff9800";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(b.x * TILE, b.y * TILE, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Blue dot: the GPS fix snapped onto the nearest trail curve.
      if (AppState.gpsFix) {
        const gx = AppState.gpsFix.x * TILE;
        const gy = AppState.gpsFix.y * TILE;
        const acc = Math.max(14, AppState.gpsFix.accuracyTiles * TILE);
        ctx.fillStyle = "rgba(66, 153, 255, 0.18)";
        ctx.beginPath();
        ctx.arc(gx, gy, acc, 0, Math.PI * 2);
        ctx.fill();
        if (Number.isFinite(AppState.compassDeg)) {
          const rad = ((AppState.compassDeg - 90) * Math.PI) / 180;
          ctx.save();
          ctx.fillStyle = "rgba(59, 156, 255, 0.25)";
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.arc(gx, gy, 32, rad - 0.38, rad + 0.38);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = "#3b9cff";
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(gx, gy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      if (AppState.customPin) {
        const px = AppState.customPin.x * TILE;
        const py = AppState.customPin.y * TILE;
        ctx.save();
        ctx.font = "20px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText("📌", px, py);
        ctx.restore();
      }

      if (AppState.roomCode) {
        for (const peer of AppState.peers.values()) {
          peer.rx += (peer.x - peer.rx) * 0.25;
          peer.ry += (peer.y - peer.ry) * 0.25;
          const isIt = AppState.tag.on && AppState.tag.itId === peer.id;
          drawCharacterSprite(peer.rx * TILE, peer.ry * TILE, peer.name, peer.color || "#ff9800", false, 0, isIt);
        }
      }

      const bob = moving ? Math.sin(now * 0.02) * 2 : 0;
      const selfIsIt = AppState.tag.on && AppState.socket && AppState.tag.itId === AppState.socket.id;
      drawCharacterSprite(player.x * TILE, player.y * TILE, AppState.user.name.split(" ")[0], "#22c55e", true, bob, selfIsIt);

      drawTagFx(now);
      ctx.restore();

      // Cartographic scale bar & North arrow (screen-space, bottom-left clear of walk card)
      const pxPerMeter = (camera.zoom * TILE) / METERS_PER_TILE;
      const targetBarM = [1000, 500, 250, 100, 50].find((m) => m * pxPerMeter <= 96) || 50;
      const barPx = Math.round(targetBarM * pxPerMeter);
      const scaleTxt = targetBarM >= 1000 ? "1 km" : `${targetBarM} m`;
      const barX = 14;
      const barY = Math.max(132, viewH - 228);
      ctx.save();
      ctx.font = "700 10px 'Space Mono', monospace";
      const txtW = Math.ceil(ctx.measureText(scaleTxt).width);
      ctx.fillStyle = "rgba(10, 20, 13, 0.72)";
      ctx.beginPath();
      ctx.roundRect(barX - 6, barY - 18, Math.max(68, barPx + txtW + 18), 26, 8);
      ctx.fill();
      ctx.strokeStyle = "#e9d8a6";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(barX, barY);
      ctx.lineTo(barX + barPx, barY);
      ctx.moveTo(barX, barY - 4);
      ctx.lineTo(barX, barY + 2);
      ctx.moveTo(barX + barPx, barY - 4);
      ctx.lineTo(barX + barPx, barY + 2);
      ctx.stroke();
      ctx.fillStyle = "#e9d8a6";
      ctx.font = "700 10px 'Space Mono', monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(scaleTxt, barX + barPx + 6, barY - 3);
      ctx.fillStyle = "#a7f3d0";
      ctx.font = "800 9px 'Space Mono', monospace";
      ctx.fillText("N ↑", barX, barY - 10);
      ctx.restore();
    }

    if (AppState.currentView === "map") {
      requestAnimationFrame(renderFrame);
    }
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = (sx - viewW / 2) / camera.zoom + camera.cx;
    const wy = (sy - viewH / 2) / camera.zoom + camera.cy;
    return { sx, sy, wx, wy };
  }

  // ------------------------------------------------------------------------
  // Pointer input: tap-to-walk, drag to pan, pinch to zoom
  // ------------------------------------------------------------------------
  const activePointers = new Map();
  let dragStart = null;
  let didDrag = false;
  let initialPinchDist = null;
  let initialPinchZoom = 1;
  let longPressTimer = null;
  let didLongPress = false;

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      dragStart = { x: e.clientX, y: e.clientY, cx: camera.targetCx, cy: camera.targetCy };
      didDrag = false;
      didLongPress = false;
      clearTimeout(longPressTimer);
      longPressTimer = setTimeout(() => {
        if (!didDrag && activePointers.size === 1) {
          didLongPress = true;
          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          if (wx >= 0 && wy >= 0 && wx < WorldW && wy < WorldH) {
            AppState.customPin = { x: wx / TILE, y: wy / TILE };
            vibratePulse([40]);
            showToast("📌 Dropped custom pin here (tap pin to clear)");
          }
        }
      }, 550);
    } else if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      initialPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      initialPinchZoom = camera.targetZoom;
      didDrag = true;
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2 && initialPinchDist) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      camera.targetZoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, initialPinchZoom * (dist / initialPinchDist)));
      camera.followPlayer = false;
      camera.fullMapMode = false;
      updateFitMapBtnUI();
      return;
    }

    if (activePointers.size === 1 && dragStart) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      if (didDrag || Math.hypot(dx, dy) > 7) {
        didDrag = true;
        clearTimeout(longPressTimer);
        camera.followPlayer = false;
        camera.fullMapMode = false;
        camera.targetCx = dragStart.cx - dx / camera.zoom;
        camera.targetCy = dragStart.cy - dy / camera.zoom;
        updateFitMapBtnUI();
      }
    }
  });

  const endPointer = (e) => {
    clearTimeout(longPressTimer);
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) initialPinchDist = null;

    if (!didDrag && !didLongPress && dragStart && e.type === "pointerup") {
      const { sx, sy, wx, wy } = screenToWorld(e.clientX, e.clientY);

      const ripple = document.getElementById("tapRipple");
      if (ripple) {
        ripple.style.left = `${sx}px`;
        ripple.style.top = `${sy}px`;
        ripple.classList.remove("hidden", "tap-pulse");
        void ripple.offsetWidth;
        ripple.classList.add("tap-pulse");
      }

      const hitMarker = getMarkers().find((m) => {
        const c = markerCentre(m);
        return Math.hypot(c.x * TILE - wx, c.y * TILE - wy) <= 24;
      });

      if (AppState.customPin && Math.hypot(AppState.customPin.x * TILE - wx, AppState.customPin.y * TILE - wy) <= 24) {
        AppState.customPin = null;
        showToast("Cleared custom pin");
      } else if (hitMarker) {
        openPoiSheet(hitMarker, { x: player.x, y: player.y });
      } else if (wx >= 0 && wy >= 0 && wx < WorldW && wy < WorldH) {
        // Check if user tapped directly on a trail route first
        const tx = wx / TILE;
        const ty = wy / TILE;
        const routes = (AppState.mapData || FALLBACK_MAP_DATA).routes || [];
        let hitRoute = null;
        let bestDist = 0.75;
        for (const r of routes) {
          for (const wp of r.waypoints || []) {
            const d = Math.hypot(wp.x + 0.5 - tx, wp.y + 0.5 - ty);
            if (d < bestDist) {
              bestDist = d;
              hitRoute = r;
            }
          }
        }
        if (hitRoute && isLive() && !DEMO_MODE) {
          setActiveRouteFilter(hitRoute.id, false);
          showToast(`${hitRoute.name} (${hitRoute.distanceKm || ""} km) highlighted`);
        } else {
          walkToPoint(tx, ty);
        }
      }
    }
    if (activePointers.size === 0) dragStart = null;
  };

  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      camera.targetZoom = Math.max(camera.minZoom, Math.min(camera.maxZoom, camera.targetZoom * (e.deltaY < 0 ? 1.15 : 0.87)));
      camera.fullMapMode = false;
      updateFitMapBtnUI();
    },
    { passive: false },
  );

  // ------------------------------------------------------------------------
  // Buttons
  // ------------------------------------------------------------------------
  document.getElementById("mePillBtn")?.addEventListener("click", () => {
    focusOnPlayer(1.55);
    const { marker } = nearestMarker();
    showToast(`📍 You are near ${marker?.name || "Gate A"} (J${marker?.junctionNumber || 1})`);
  });
  document.getElementById("zoomInBtn")?.addEventListener("click", () => {
    camera.fullMapMode = false;
    camera.targetZoom = Math.min(camera.maxZoom, camera.targetZoom * 1.25);
    updateFitMapBtnUI();
  });
  document.getElementById("zoomOutBtn")?.addEventListener("click", () => {
    camera.fullMapMode = false;
    camera.targetZoom = Math.max(camera.minZoom, camera.targetZoom * 0.8);
    updateFitMapBtnUI();
  });
  document.getElementById("fitMapBtn")?.addEventListener("click", toggleFullMapOverview);

  document.getElementById("walkNavRouteBtn")?.addEventListener("click", () => {
    if (!AppState.navTarget) return;
    const route = routeTo(markerCentre(AppState.navTarget));
    if (route) {
      startWalk(route.points, TAP_WALK_SPEED);
      focusOnPlayer(1.45);
    }
  });
  document.getElementById("stopNavBtn")?.addEventListener("click", stopJunctionNavigation);

  const routeChips = document.querySelectorAll("#routeFilterBar .route-chip");
  function setActiveRouteFilter(routeId, recommended = false) {
    AppState.activeRouteFilter = routeId || "all";
    AppState.recommendedRouteId = recommended ? routeId : null;
    overlayDirty = true;
    routeChips.forEach((c) => {
      const active = (c.getAttribute("data-route") || "all") === AppState.activeRouteFilter;
      c.classList.toggle("route-chip-active", active);
      c.setAttribute("aria-pressed", String(active));
    });
    if (AppState.activeRouteFilter !== "all") {
      camera.targetZoom = computeFitZoom();
      camera.targetCx = WorldW / 2;
      camera.targetCy = fitCenterY();
      camera.followPlayer = false;
      camera.fullMapMode = true;
      updateFitMapBtnUI();
    }
  }

  function applyRouteRecommendation(rec) {
    if (!rec) return;
    setActiveRouteFilter(rec.routeId, true);
    const poi = getMarkers().find((m) => m.id === rec.focusPoiId);
    if (poi) {
      AppState.navTarget = poi;
      AppState.navRoute = routeTo(markerCentre(poi));
      updateNavHud(performance.now());
    }
    playForestChime(659.25);
    showToast(`💡 Picked: ${rec.name}`);
  }

  routeChips.forEach((chip) => {
    chip.addEventListener("click", () => {
      const routeId = chip.getAttribute("data-route") || "all";
      setActiveRouteFilter(routeId, false);
      if (routeId === "benches") showToast("Showing shaded rest benches & accessible junctions");
    });
  });

  document.getElementById("recenterBtn")?.addEventListener("click", () => {
    focusOnPlayer(1.5);
    if (AppState.presence === "denied") {
      showToast("Location is off. Allow it in your browser settings for live tracking.");
    }
    ensureGps();
  });

  const audioBtn = document.getElementById("audioToggleBtn");
  const audioIcon = document.getElementById("audioIcon");
  audioBtn?.addEventListener("click", () => {
    AppState.soundEnabled = !AppState.soundEnabled;
    if (audioIcon) setSvgIcon(audioIcon, AppState.soundEnabled ? "volume_up" : "volume_off");
    showToast(AppState.soundEnabled ? "Sound on" : "Sound muted");
  });

  document.getElementById("finishTrailBtn")?.addEventListener("click", openFinishModal);
  document.getElementById("close-finish-modal-btn")?.addEventListener("click", closeFinishModal);
  document.getElementById("share-finisher-card-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.classList.contains("is-busy")) return;
    const prog = runButtonProgress(btn, { busy: "Making card…", done: "Card ready", failed: "Try again" });
    try {
      await downloadOrShareFinisherCard();
      prog.success();
    } catch {
      prog.fail();
    }
  });
  document.getElementById("copyShareLinkBtn")?.addEventListener("click", async () => {
    const summary = `${AppState.user.name} just finished ${getActiveTrailName()} (${getWalkedKm()} km, ${getEffectiveSteps().toLocaleString()} steps) on Karura Quest! Try the free trail map: ${window.location.origin}`;
    try {
      await navigator.clipboard?.writeText(summary);
      showToast("Walk link & summary copied! Paste to WhatsApp or Instagram.");
    } catch {
      showToast("Share link: " + window.location.origin);
    }
  });

  const finishModalEl = document.getElementById("finish-modal");
  const finishModalCard = document.getElementById("finish-modal-card");
  finishModalEl?.addEventListener("click", (e) => {
    if (e.target === finishModalEl || (finishModalCard && !finishModalCard.contains(e.target))) closeFinishModal();
  });

  document.getElementById("confirm-finish-btn")?.addEventListener("click", () => {
    const sum = AppState.walkSession.end();
    releaseWakeLock();
    const trailName = getActiveTrailName();
    const updated = saveFinishedWalk({
      trailName,
      km: Number(getWalkedKm()),
      steps: getEffectiveSteps(),
      minutes: Math.max(1, Math.round((sum?.elapsedMs || 60000) / 60000)),
    });
    const weekly = getWeeklyTotals(updated);
    const stats = getTrailStats(updated);
    const thisTrailCount = stats.trails.find((t) => t.name === trailName)?.count || 1;
    const milestone = getMilestoneMessage({
      weeklyWalks: weekly.walks,
      totalWalks: stats.totalWalks,
      trailName,
      trailCount: thisTrailCount,
    });
    renderWalkHistoryUI();
    maybeUnlockWeeklyRegular();
    renderWalkDock();
    closeFinishModal();
    navigateTo("badges");
    if (milestone) {
      playForestChime(880);
      vibratePulse([80, 40, 120]);
      showToast(milestone);
    } else {
      showToast(`Walk saved! ${trailName} (${thisTrailCount}× completed)`);
    }
  });

  function resetToGateA() {
    stopJunctionNavigation();
    const snap = snapToNetwork(AppState.net, START.x, START.y);
    player.x = snap ? snap.x : START.x;
    player.y = snap ? snap.y : START.y;
    player.walk = null;
    AppState.walkHistory = [{ x: player.x, y: player.y }];
    focusOnPlayer(1.45);
    updatePlayerStatusPill();
  }
  document.getElementById("reset-gate-btn")?.addEventListener("click", () => {
    closeFinishModal();
    resetToGateA();
    showToast("Returned to Gate A · Limuru Road (J1)");
  });

  fetch("/karura-markers.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      if (!json || !Array.isArray(json.markers)) return;
      AppState.mapData = json;
      AppState.grid = buildGrid(json);
      rebuildNetwork();
      const snap = snapToNetwork(AppState.net, player.x, player.y);
      if (snap) {
        player.x = snap.x;
        player.y = snap.y;
      }
      bakeTerrain();
      overlayDirty = true;
      updatePlayerStatusPill();
    })
    .catch(() => {});

  window.addEventListener("resize", resizeCanvas);
  bakeTerrain();
  bakeOverlay();
  resizeCanvas();
  requestAnimationFrame(renderFrame);
  AppState.kickMapRender = () => requestAnimationFrame(renderFrame);

  AppState.setMapRouteFilter = setActiveRouteFilter;
  AppState.focusOnMarker = (m) => {
    const c = markerCentre(m);
    camera.followPlayer = false;
    camera.fullMapMode = false;
    camera.targetZoom = Math.min(camera.maxZoom, 1.7);
    camera.targetCx = c.x * TILE;
    camera.targetCy = c.y * TILE + 90 / camera.targetZoom; // keep it clear of the sheet below
    updateFitMapBtnUI();
  };
  return {
    getPlayerTile: () => ({ x: player.x, y: player.y }),
    startJunctionNavigation,
    routeToNearestExitGate,
    applyRouteRecommendation,
    focusOnPlayer,
    focusOnParty: () => {
      const spread = findPartySpread({ x: player.x, y: player.y }, AppState.peers.values(), METERS_PER_TILE);
      camera.fullMapMode = false;
      camera.followPlayer = false;
      camera.targetCx = spread.center.x * TILE;
      camera.targetCy = spread.center.y * TILE;
      const zx = (viewW * 0.72) / (spread.span.w * TILE);
      const zy = (viewH * 0.58) / (spread.span.h * TILE);
      camera.targetZoom = Math.max(camera.minZoom, Math.min(1.55, Math.min(zx, zy)));
      updateFitMapBtnUI();
    },
    resetToGateA,
    spawnTagFx,
    ensureGps,
    markDirty: () => {},
    markOverlayDirty: () => {
      overlayDirty = true;
    },
  };
}

// ============================================================================
// 9. KFEET RANGER MODERATION & HAZARD RESOLUTION VIEW (`#view-ranger`)
// ============================================================================
function renderRangerHazardList(mapController) {
  const container = document.getElementById("ranger-notes-container");
  if (!container) return;

  container.replaceChildren();
  if (AppState.trailNotes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "text-xs text-[#a6c2af] bg-[#132216] border border-white/10 rounded-2xl p-4 text-center";
    empty.textContent = "No active trail notes or hazards in the queue.";
    container.appendChild(empty);
    return;
  }

  AppState.trailNotes.forEach((note) => {
    const card = document.createElement("div");
    card.className =
      "rounded-2xl bg-[#132216] border border-[#a7f3d0]/25 p-3.5 flex flex-col gap-2";

    const topRow = document.createElement("div");
    topRow.className = "flex items-center justify-between gap-2";

    const locSpan = document.createElement("span");
    locSpan.className = "font-heading text-xs font-extrabold text-[#e9d8a6]";
    locSpan.textContent = note.location || note.junctionId || "Karura Trail";

    const badgeSpan = document.createElement("span");
    badgeSpan.className = note.resolved
      ? "font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#22c55e]/20 text-[#a7f3d0]"
      : "font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#ff9800]/20 text-[#ff9800]";
    badgeSpan.textContent = note.resolved ? "RESOLVED BY RANGERS" : "OPEN REPORT";

    topRow.append(locSpan, badgeSpan);

    const textP = document.createElement("p");
    textP.className = "font-body text-xs text-[#ecfdf5] bg-[#0a140d] p-2.5 rounded-xl";
    textP.textContent = note.text;

    card.append(topRow, textP);

    if (!note.resolved && note.id != null) {
      const resolveBtn = document.createElement("button");
      resolveBtn.type = "button";
      resolveBtn.className =
        "btn-gummy self-end px-3 py-1.5 rounded-xl bg-[#22c55e] text-[#0a140d] font-heading font-black text-xs";
      resolveBtn.textContent = "✓ Mark Resolved by Rangers";
      resolveBtn.addEventListener("click", async () => {
        const pin = document.getElementById("rangerPinInput")?.value.trim() || "";
        resolveBtn.disabled = true;
        try {
          const res = await fetchWithTimeout(`/api/feedback/${note.id}/resolve`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "x-ranger-pin": pin,
            },
            body: JSON.stringify({ pin }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            showToast(body.error || "Invalid Ranger PIN");
            resolveBtn.disabled = false;
            return;
          }
          note.resolved = true;
          note.resolvedAt = body.note?.resolvedAt || new Date().toISOString();
          mapController?.markOverlayDirty();
          renderRangerHazardList(mapController);
          showToast("Hazard marked Resolved by Rangers!");
        } catch {
          showToast("Network error resolving note");
          resolveBtn.disabled = false;
        }
      });
      card.appendChild(resolveBtn);
    }

    container.appendChild(card);
  });
}

function initRangerDeskView(mapController) {
  document.getElementById("openRangerViewBtn")?.addEventListener("click", () => {
    navigateTo("ranger");
  });
  document.getElementById("backFromRangerBtn")?.addEventListener("click", () => {
    navigateTo("journal");
  });
  document.getElementById("refreshRangerListBtn")?.addEventListener("click", () => {
    fetchWithTimeout("/api/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.notes)) {
          AppState.trailNotes = data.notes;
          mapController?.markOverlayDirty();
          renderRangerHazardList(mapController);
          showToast("Refreshed Ranger queue");
        }
      })
      .catch(() => {});
  });
}

// ============================================================================
// 10. TRAIL JOURNAL, SQLITE SYNC & INDEXEDDB OFFLINE QUEUE
// ============================================================================
function initJournalAndOfflineSync(mapController) {
  const checkinBtn = document.getElementById("checkin-btn");
  const checkinText = document.getElementById("checkin-text");
  const checkinBadge = document.getElementById("checkin-badge");
  const visitorCountEl = document.getElementById("visitor-count");
  const noteInput = document.getElementById("note-input");
  const charCount = document.getElementById("char-count");
  const junctionSelect = document.getElementById("junction-select");
  const publishBtn = document.getElementById("publish-note-btn");
  const statusMsg = document.getElementById("journal-status-msg");
  const dispatchesContainer = document.getElementById("dispatches-container");

  const todayKey = `kq:checkin:${new Date().toISOString().slice(0, 10)}`;
  const MY_NOTES_KEY = "kq:my_notes:v1";
  const MY_REACTIONS_KEY = "kq:my_reactions:v1";
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  const REACTION_EMOJIS = ["❤️", "👍", "😮", "😂"];
  let showOnlyMyNotes = false;
  const myNotesBtn = document.getElementById("myNotesToggleBtn");

  function loadJsonArray(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function rememberMyNote(item) {
    if (!item || !item.text) return;
    const list = loadJsonArray(MY_NOTES_KEY);
    list.unshift({
      id: item.id || null,
      text: item.text,
      location: item.location || "Karura Trail",
      timestamp: item.timestamp || new Date().toISOString(),
      resolved: Boolean(item.resolved),
      reactions: item.reactions || {},
    });
    try {
      localStorage.setItem(MY_NOTES_KEY, JSON.stringify(list.slice(0, 40)));
    } catch {}
  }

  function isFreshNote(n) {
    if (!n?.timestamp) return true;
    const age = Date.now() - new Date(n.timestamp).getTime();
    return Number.isNaN(age) || age <= SIX_HOURS_MS;
  }

  function getMyReactionsMap() {
    try {
      const parsed = JSON.parse(localStorage.getItem(MY_REACTIONS_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveMyReaction(noteId, emoji) {
    try {
      const map = getMyReactionsMap();
      map[String(noteId)] = emoji;
      localStorage.setItem(MY_REACTIONS_KEY, JSON.stringify(map));
    } catch {}
  }

  /** One note in the feed: what was seen, where, and when. Built with textContent only. */
  function createDispatchCard(item) {
    const text = String(item.text || "");
    const isHazard = text.includes("⚠️") || item.isCritique;
    const icon = isHazard ? "⚠️" : extractWildlifeEmoji(text) || "📝";

    const card = document.createElement("article");
    card.className = "note-card flex gap-3 rounded-2xl bg-[#132216] p-3.5";
    if (item.id) card.setAttribute("data-note-id", String(item.id));

    const badge = document.createElement("div");
    badge.className = `shrink-0 w-10 h-10 rounded-xl flex items-center justify-center text-lg ${
      isHazard ? "bg-[#3a2a0f]" : "bg-[#0a140d]"
    }`;
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = icon;

    const body = document.createElement("div");
    body.className = "min-w-0 flex-1";
    const meta = document.createElement("div");
    meta.className = "flex items-center justify-between gap-2";
    const loc = document.createElement("span");
    loc.className = "font-heading text-[13px] font-extrabold text-[#e9d8a6] truncate";
    loc.textContent = item.location || "Karura trail";
    const time = document.createElement("span");
    time.className = `shrink-0 text-[11px] ${item.resolved ? "text-[#6ee7a8] font-bold" : "text-[#9ab8a4]"}`;
    time.textContent = item.resolved ? "Cleared by rangers" : item.time || "Earlier today";
    meta.append(loc, time);

    const p = document.createElement("p");
    p.className = "mt-1 font-body text-[14px] text-[#ecfdf5] leading-snug break-words";
    p.textContent = text;

    body.append(meta, p);

    if (item.id) {
      const reactBar = document.createElement("div");
      reactBar.className = "mt-2 flex flex-wrap items-center gap-1.5";
      const reactions = item.reactions || {};
      const myPicked = getMyReactionsMap()[String(item.id)];
      REACTION_EMOJIS.forEach((em) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `react-pill ${myPicked === em ? "is-active" : ""}`;
        btn.setAttribute("data-emoji", em);
        btn.setAttribute("aria-label", `React ${em}`);
        const count = Number(reactions[em] || 0);
        btn.innerHTML = `<span aria-hidden="true">${em}</span><span class="react-count">${count > 0 ? count : ""}</span>`;
        btn.addEventListener("click", async () => {
          reactBar.querySelectorAll(".react-pill").forEach((b) => b.classList.remove("is-active"));
          btn.classList.add("is-active");
          saveMyReaction(item.id, em);
          try {
            const res = await fetchWithTimeout("/api/feedback/react", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ noteId: item.id, emoji: em }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.reactions) {
              reactBar.querySelectorAll(".react-pill").forEach((b) => {
                const key = b.getAttribute("data-emoji");
                const c = Number(data.reactions[key] || 0);
                const cEl = b.querySelector(".react-count");
                if (cEl) cEl.textContent = c > 0 ? String(c) : "";
              });
            }
          } catch {}
        });
        reactBar.appendChild(btn);
      });
      body.appendChild(reactBar);
    }

    card.append(badge, body);
    return card;
  }

  function renderNotesFeed() {
    if (!dispatchesContainer) return;
    dispatchesContainer.replaceChildren();
    const list = showOnlyMyNotes
      ? loadJsonArray(MY_NOTES_KEY)
      : (AppState.trailNotes || []).filter(isFreshNote);

    if (list.length === 0) {
      const empty = document.createElement("p");
      empty.id = "empty-notes-placeholder";
      empty.className = "text-xs text-[#9ab8a4] bg-[#132216] rounded-2xl p-5 text-center shadow-[0_10px_28px_rgba(0,0,0,0.35)]";
      empty.textContent = showOnlyMyNotes
        ? "You haven't posted any trail whispers from this phone yet."
        : "No trail whispers in the last 6 hours. Leave a note above for the next walker.";
      dispatchesContainer.appendChild(empty);
      return;
    }

    list.slice(0, 20).forEach((n) => {
      dispatchesContainer.appendChild(
        createDispatchCard({
          id: n.id,
          location: n.location || "Karura Trail",
          time: n.timestamp
            ? new Date(n.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            : "Just now",
          text: n.text,
          resolved: n.resolved,
          reactions: n.reactions || {},
        }),
      );
    });
  }

  myNotesBtn?.addEventListener("click", () => {
    showOnlyMyNotes = !showOnlyMyNotes;
    myNotesBtn.setAttribute("aria-pressed", String(showOnlyMyNotes));
    myNotesBtn.textContent = showOnlyMyNotes ? "All notes" : "My notes";
    renderNotesFeed();
  });

  function renderEmptyNotesState() {
    if (!dispatchesContainer || dispatchesContainer.children.length > 0) return;
    renderNotesFeed();
  }

  showSkeletons(dispatchesContainer, 3);

  // Wildlife sighting emoji pin selector (🐒, 🦌, 🦅, ⚠️)
  const pinTypeBtns = Array.from(document.querySelectorAll("#wildlifePinBar .pin-type-btn"));
  pinTypeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const emoji = btn.getAttribute("data-pin-emoji") || "";
      AppState.selectedWildlifePin = emoji;
      pinTypeBtns.forEach((b) => {
        const active = b === btn;
        const bEmoji = b.getAttribute("data-pin-emoji") || "";
        b.setAttribute("aria-pressed", String(active));
        b.className = active
          ? "pin-type-btn btn-gummy shrink-0 px-3 py-1.5 rounded-2xl bg-[#2d9d5c] text-[#0a140d] font-heading font-extrabold text-xs flex items-center gap-1"
          : `pin-type-btn btn-gummy shrink-0 px-3 py-1.5 rounded-2xl bg-[#0a140d] ${bEmoji === "⚠️" ? "text-[#f59e0b]" : "text-[#e9d8a6]"} font-heading font-bold text-xs flex items-center gap-1`;
      });
    });
  });

  fetchWithTimeout("/api/stats")
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return;
      if (typeof data.count === "number" && visitorCountEl) {
        visitorCountEl.textContent = data.count.toLocaleString();
      }
      if (Array.isArray(data.notes) && data.notes.length > 0 && dispatchesContainer) {
        AppState.trailNotes = data.notes.filter(isFreshNote);
        mapController?.markOverlayDirty();
        renderNotesFeed();
      }
    })
    .catch(() => {})
    .finally(() => {
      clearSkeletons(dispatchesContainer);
      renderEmptyNotesState();
    });

  function markCheckedInUI(queuedOffline = false) {
    if (!checkinBtn) return;
    checkinBtn.disabled = true;
    checkinBtn.className =
      "btn-gummy touch-target-44 shrink-0 px-3.5 py-2 rounded-xl bg-[#132216] text-[#a7f3d0] font-heading text-xs font-black flex items-center gap-1.5 cursor-default";
    if (checkinText) {
      checkinText.textContent = queuedOffline ? "Queued" : "Done";
    }
    if (checkinBadge) {
      checkinBadge.textContent = queuedOffline ? "Queued" : "Done ✓";
    }
  }

  if (localStorage.getItem(todayKey)) {
    markCheckedInUI(false);
  }

  checkinBtn?.addEventListener("click", async () => {
    if (checkinBtn.disabled) return;
    if (!isLive()) {
      showToast("You can sign the trail book once you're in Karura.");
      return;
    }
    checkinBtn.disabled = true;

    const clientId = createClientId();
    awardXp(50);
    playForestChime(783.99);
    localStorage.setItem(todayKey, "1");

    if (!navigator.onLine) {
      await enqueueOfflineAction("checkin", { clientId }).catch(() => {});
      markCheckedInUI(true);
      showToast("Saved check-in offline");
      return;
    }

    try {
      const res = await fetchWithTimeout("/api/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId }),
      });
      if (!res.ok) throw new Error("checkin failed");
      const body = await res.json().catch(() => ({}));
      if (typeof body.count === "number" && visitorCountEl) {
        visitorCountEl.textContent = body.count.toLocaleString();
      }
      markCheckedInUI(false);
      showToast("Checked in for today (+50 XP)");
    } catch {
      await enqueueOfflineAction("checkin", { clientId }).catch(() => {});
      markCheckedInUI(true);
      showToast("Saved check-in offline");
    }
  });

  noteInput?.addEventListener("input", () => {
    if (charCount) charCount.textContent = `${noteInput.value.length}/240`;
  });

  publishBtn?.addEventListener("click", async () => {
    const rawInput = noteInput?.value.trim() || "";
    if (rawInput.length < 4) {
      showToast("Write at least 4 characters.");
      return;
    }
    const pinPrefix = AppState.selectedWildlifePin;
    const rawText =
      pinPrefix && !rawInput.includes(pinPrefix)
        ? `${pinPrefix} ${rawInput}`.slice(0, 240)
        : rawInput;

    const junctionId = junctionSelect?.value || "gate-a-limuru";
    const selectedOptionText =
      junctionSelect?.options?.[junctionSelect.selectedIndex]?.text || "Karura Trail";
    const clientId = createClientId();
    publishBtn.disabled = true;
    const prog = runButtonProgress(publishBtn, { busy: "Posting…", done: "Posted", failed: "Not posted" });

    const prependNoteToUI = (cleanText, timeLabel, noteObj = null) => {
      rememberMyNote(noteObj || { text: cleanText, location: selectedOptionText, timestamp: new Date().toISOString() });
      if (showOnlyMyNotes) {
        renderNotesFeed();
      } else {
        document.getElementById("empty-notes-placeholder")?.remove();
        dispatchesContainer?.prepend(
          createDispatchCard({
            id: noteObj?.id,
            location: selectedOptionText,
            time: timeLabel,
            text: cleanText,
            reactions: noteObj?.reactions || {},
          }),
        );
      }
      if (noteInput) noteInput.value = "";
      if (charCount) charCount.textContent = "0/240";
    };

    const payload = {
      text: rawText,
      location: selectedOptionText,
      junctionId,
      redact: false,
      clientId,
    };

    if (!navigator.onLine) {
      await enqueueOfflineAction("feedback", payload).catch(() => {});
      AppState.trailNotes.unshift({
        text: rawText,
        location: selectedOptionText,
        junctionId,
        timestamp: new Date().toISOString(),
        resolved: false,
      });
      mapController?.markOverlayDirty();
      prependNoteToUI(rawText, "Tucked in pack");
      showToast("Tucked into your pack for later");
      prog.success("Saved to pack");
      publishBtn.disabled = false;
      return;
    }

    try {
      const res = await fetchWithTimeout("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (statusMsg) {
          statusMsg.hidden = false;
          statusMsg.className = "font-heading text-xs font-bold text-center text-[#ef4444]";
          statusMsg.textContent = body.reason || body.error || "Could not post note.";
        }
        showToast(body.reason || "Please keep notes clean.");
        prog.fail("Not posted");
      } else {
        prependNoteToUI(body.note?.text || rawText, "Just now", body.note);
        if (body.note) {
          AppState.trailNotes.unshift(body.note);
          mapController?.markOverlayDirty();
        }
        awardXp(25);
        if (statusMsg) {
          statusMsg.hidden = false;
          statusMsg.className = "font-heading text-xs font-bold text-center text-[#a7f3d0]";
          statusMsg.textContent = body.reason || "Shared with fellow walkers.";
        }
        showToast("Note pinned to map (+25 XP)");
        prog.success("Posted");
      }
    } catch {
      await enqueueOfflineAction("feedback", payload).catch(() => {});
      prependNoteToUI(rawText, "Tucked in pack");
      showToast("Tucked into your pack for later");
      prog.success("Saved to pack");
    } finally {
      publishBtn.disabled = false;
    }
  });

  const navSyncSpinner = document.getElementById("nav-journal-sync-spinner");
  const feedSyncIcon = document.getElementById("feed-sync-icon");
  const feedBadge = document.getElementById("feed-sync-badge");

  function setSyncVisualState(state, detailText) {
    if (state === "syncing") {
      if (navSyncSpinner) navSyncSpinner.hidden = false;
      if (feedSyncIcon) {
        setSvgIcon(feedSyncIcon, "sync");
        feedSyncIcon.classList.add("animate-spin");
      }
      if (feedBadge) feedBadge.textContent = detailText || "Packing notes...";
    } else if (state === "queued") {
      if (navSyncSpinner) navSyncSpinner.hidden = false;
      if (feedSyncIcon) {
        setSvgIcon(feedSyncIcon, "cloud_off");
        feedSyncIcon.classList.remove("animate-spin");
      }
      if (feedBadge) feedBadge.textContent = detailText || "Tucked in pack";
    } else {
      if (navSyncSpinner) navSyncSpinner.hidden = true;
      if (feedSyncIcon) {
        setSvgIcon(feedSyncIcon, "backpack");
        feedSyncIcon.classList.remove("animate-spin");
      }
      if (feedBadge) feedBadge.textContent = navigator.onLine ? "Saved to pack" : "Tucked in pack";
    }
  }

  initOfflineSync({
    onFlushed: ({ synced, lastCount }) => {
      setSyncVisualState("idle");
      if (typeof lastCount === "number" && visitorCountEl) {
        visitorCountEl.textContent = lastCount.toLocaleString();
      }
      if (checkinText && localStorage.getItem(todayKey)) {
        checkinText.textContent = "Done";
      }
      showToast(`Unpacked ${synced} trail note${synced === 1 ? "" : "s"}`);
    },
  });

  const updateNetBadges = () => {
    const online = navigator.onLine;
    if (online) {
      setSyncVisualState("syncing", "Packing notes...");
      flushOfflineQueue()
        .then(() => setSyncVisualState("idle"))
        .catch(() => setSyncVisualState("idle"));
    } else {
      setSyncVisualState("queued", "Tucked in pack");
    }
  };
  window.addEventListener("online", updateNetBadges);
  window.addEventListener("offline", updateNetBadges);
  updateNetBadges();
}

// ============================================================================
// 11. CHECKPOINTS & BADGES VIEW
// ============================================================================
export function openBadgeModal(badge) {
  AppState.activeModalBadge = badge;
  AppState.badgeModalOpen = true;
  const modal = document.getElementById("badge-modal");
  if (!modal) return;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setTxt("modal-icon", badge.icon || "🏅");
  setTxt("modal-title", badge.title);
  setTxt("modal-category", String(badge.category || "trail").toUpperCase());
  setTxt("modal-xp", badge.xpLabel || "+100 XP");
  setTxt("modal-description", badge.lore || badge.desc);
  setTxt("modal-perk", badge.perk || "Karura Checkpoint");

  const statusBadge = document.getElementById("modal-status-badge");
  if (statusBadge) {
    statusBadge.textContent = badge.unlocked ? "UNLOCKED" : "LOCKED";
    statusBadge.className = badge.unlocked
      ? "bg-[#22c55e]/20 text-[#a7f3d0] text-[10px] font-mono px-2 py-0.5 rounded-full font-bold uppercase"
      : "bg-[#0a140d] text-[#a6c2af] text-[10px] font-mono px-2 py-0.5 rounded-full font-bold uppercase";
  }

  modal.hidden = false;
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

export function closeBadgeModal() {
  AppState.badgeModalOpen = false;
  const modal = document.getElementById("badge-modal");
  if (modal) {
    modal.hidden = true;
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

async function shareAchievement(title, text) {
  const shareData = {
    title: title || "Karura Quest",
    text: text || `${AppState.user.name} walked ${getWalkedKm()} km in Karura Forest!`,
    url: window.location.origin,
  };
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share(shareData);
      return;
    } catch {}
  }
  try {
    await navigator.clipboard?.writeText(`${shareData.text} ${shareData.url}`);
    showToast("Summary copied to clipboard");
  } catch {
    showToast("Ready to share");
  }
}

function maybeUnlockWeeklyRegular() {
  const badge = AppState.badges.find((b) => b.id === "weekly-regular");
  if (!badge) return;
  const weekly = typeof loadWalkHistory === "function" ? getWeeklyTotals(loadWalkHistory()) : { walks: 0 };
  const count = Math.min(3, Number(weekly.walks || 0));
  if (!badge.unlocked) {
    badge.progressText = `${count} / 3 walks this week`;
  }
  if (count >= 3 && !badge.unlocked && isLive()) {
    badge.unlocked = true;
    badge.unlockedAt = new Date().toISOString();
    badge.progressText = "3 walks this week";
    awardXp(250);
    renderBadgesGrid();
    showToast("🗓️ Karura Regular stamp unlocked! (+250 XP)");
  }
}

function renderBadgesGrid() {
  const grid = document.getElementById("badges-grid");
  if (!grid) return;

  const unlockedTotal = AppState.badges.filter((b) => b.unlocked).length;
  const remainingTotal = AppState.badges.length - unlockedTotal;
  const allComplete = AppState.badges.length > 0 && unlockedTotal === AppState.badges.length;
  const uEl = document.getElementById("unlocked-count-text");
  const rEl = document.getElementById("remaining-count-text");
  const ratioEl = document.getElementById("badges-synced-ratio");
  if (uEl) uEl.textContent = `${unlockedTotal} Collected`;
  if (rEl) rEl.textContent = `${remainingTotal} To Go`;
  if (ratioEl) ratioEl.textContent = `${unlockedTotal} / ${AppState.badges.length}`;

  const filterRow = document.getElementById("badgeFilterRow");
  const sealTitle = document.getElementById("wangariSealTitle");
  const sealSub = document.getElementById("wangariSealSub");
  const sealChevron = document.getElementById("wangariSealChevron");
  const moreNote = document.getElementById("passportMoreComingNote");

  if (allComplete) {
    if (sealTitle) sealTitle.textContent = "Wangari Maathai Seal · Unlocked!";
    if (sealSub) {
      sealSub.textContent = AppState.showAllStampsWhenComplete
        ? "Showing all 9 stamps · Tap to collapse"
        : "All 9 stamps collected · Tap to view all stamps";
    }
    if (sealChevron) setSvgIcon(sealChevron, AppState.showAllStampsWhenComplete ? "expand_less" : "expand_more");
    const showExpanded = Boolean(AppState.showAllStampsWhenComplete);
    grid.hidden = !showExpanded;
    if (filterRow) filterRow.hidden = !showExpanded;
    if (moreNote) moreNote.hidden = !showExpanded;
  } else {
    if (sealTitle) sealTitle.textContent = "Wangari Maathai Seal";
    if (sealSub) sealSub.textContent = `Collect all ${AppState.badges.length} stamps to unlock`;
    if (sealChevron) setSvgIcon(sealChevron, "chevron_right");
    grid.hidden = false;
    if (filterRow) filterRow.hidden = false;
    if (moreNote) moreNote.hidden = true;
  }

  const filtered = AppState.badges.filter(
    (b) => AppState.badgeFilter === "all" || b.category === AppState.badgeFilter,
  );

  grid.replaceChildren();
  filtered.forEach((b) => {
    const card = document.createElement("div");
    if (b.unlocked) {
      card.className =
        "badge-card passport-stamp-card passport-stamp-unlocked btn-gummy rounded-2xl p-2.5 flex flex-col items-center text-center cursor-pointer";
      card.innerHTML = `
        <div class="w-full flex items-center justify-between gap-1 mb-1">
          <span class="text-[9px] font-mono font-bold text-[#1b683b]">${b.xpLabel}</span>
          <span class="passport-ink-seal text-[8px] font-mono px-1.5 py-0.5 rounded-full font-bold">STAMPED</span>
        </div>
        <div class="w-9 h-9 rounded-xl bg-[#132216] text-[#e9d8a6] flex items-center justify-center text-lg my-0.5">
          <span>${b.icon}</span>
        </div>
        <h3 class="font-heading text-[11px] font-black text-[#0a140d] mt-1 leading-tight w-full">${b.title}</h3>
        <p class="text-[9.5px] text-[#132216]/80 font-semibold leading-tight mt-0.5 w-full">${b.desc}</p>
        <div class="mt-1.5 px-1.5 py-0.5 rounded-lg bg-[#2d9d5c] w-full text-[#06140b] text-[8.5px] font-mono font-bold">
          ✓ ${b.unlockedAt ? new Date(b.unlockedAt).toLocaleDateString("en-KE", { month: "short", day: "numeric" }) : b.progressText}
        </div>
      `;
    } else {
      card.className =
        "badge-card passport-stamp-card passport-stamp-locked btn-gummy rounded-2xl p-2.5 flex flex-col items-center text-center cursor-pointer";
      card.innerHTML = `
        <div class="w-full flex items-center justify-between gap-1 mb-1">
          <span class="text-[9px] font-mono text-[#e9d8a6]/70">${b.xpLabel}</span>
          <span class="bg-[#0a140d] text-[#9ab8a4] text-[8px] font-mono px-1.5 py-0.5 rounded-full">LOCKED</span>
        </div>
        <div class="w-9 h-9 rounded-xl bg-[#0a140d] flex items-center justify-center text-lg my-0.5 grayscale opacity-55">
          <span>${b.icon}</span>
        </div>
        <h3 class="font-heading text-[11px] font-bold text-[#e9d8a6] mt-1 leading-tight w-full">${b.title}</h3>
        <p class="text-[9.5px] text-[#9ab8a4] leading-tight mt-0.5 w-full">${b.desc}</p>
        <div class="mt-1.5 px-1.5 py-0.5 rounded-lg bg-[#0a140d] w-full text-[#e9d8a6]/85 text-[8.5px] font-mono">
          ${b.progressText}
        </div>
      `;
    }
    card.addEventListener("click", () => openBadgeModal(b));
    grid.appendChild(card);
  });
}

function initBadgesView() {
  const filterBtns = document.querySelectorAll(".badge-filter-btn");
  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      AppState.badgeFilter = btn.getAttribute("data-category") || "all";
      filterBtns.forEach((b) => {
        b.classList.toggle("badge-filter-active", b === btn);
      });
      renderBadgesGrid();
    });
  });

  document.getElementById("wangari-medal-banner")?.addEventListener("click", () => {
    const allComplete = AppState.badges.length > 0 && AppState.badges.every((b) => b.unlocked);
    if (allComplete) {
      AppState.showAllStampsWhenComplete = !AppState.showAllStampsWhenComplete;
      renderBadgesGrid();
      return;
    }
    openBadgeModal({
      id: "wangari-medal",
      title: "Wangari Maathai Seal",
      icon: "🎖️",
      category: "Conservation",
      xpLabel: "+500 XP",
      unlocked: false,
      lore: "Honors Nobel Peace Prize Laureate Prof. Wangari Maathai, whose Green Belt Movement saved Karura Forest.",
      perk: `Collect all ${AppState.badges.length} passport stamps across Karura to unlock`,
    });
  });

  document.getElementById("close-badge-modal-btn")?.addEventListener("click", closeBadgeModal);
  document.getElementById("done-badge-modal-btn")?.addEventListener("click", closeBadgeModal);
  const badgeModalEl = document.getElementById("badge-modal");
  const badgeModalCard = document.getElementById("badge-modal-card");
  badgeModalEl?.addEventListener("click", (e) => {
    if (e.target === badgeModalEl || (badgeModalCard && !badgeModalCard.contains(e.target))) {
      closeBadgeModal();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePartySheet();
      closePoiSheet();
      closeBadgeModal();
      closeFinishModal();
      closeGatePassModal();
    }
  });

  document.getElementById("share-badge-btn")?.addEventListener("click", () => {
    const b = AppState.activeModalBadge;
    shareAchievement(
      `Karura Quest · ${b?.title || "Checkpoint"}`,
      `${AppState.user.name} reached "${b?.title || "Karura Trail"}" in Karura Forest!`,
    );
  });

  document.getElementById("bragToFriendsBtn")?.addEventListener("click", () => {
    openFinishModal();
  });

  renderBadgesGrid();
}

// ============================================================================
// 11b. v1.3: LIVE STEPS, EXPLORER PROFILE & "CAPTURE THE MOMENT"
// ============================================================================
// ----------------------------------------------------------------------------
// Walk dock: timer, distance, steps and estimated heart rate for the current walk
// ----------------------------------------------------------------------------
const cadenceWindow = []; // [{ t, steps }] over the last ~20 s of an active walk

function sampleBpm() {
  const session = AppState.walkSession;
  if (session.state !== "active") {
    cadenceWindow.length = 0;
    return session.state === "paused" ? AppState.estimatedBpm : null;
  }
  const now = Date.now();
  cadenceWindow.push({ t: now, steps: session.steps });
  while (cadenceWindow.length > 2 && now - cadenceWindow[0].t > 20_000) cadenceWindow.shift();
  if (cadenceWindow.length < 4) return null;
  const first = cadenceWindow[0];
  const mins = Math.max(0.05, (now - first.t) / 60_000);
  return estimateBpm(Math.max(0, session.steps - first.steps) / mins);
}

/** What this walker shares with their party. */
function currentWalkStats() {
  const s = AppState.walkSession;
  return {
    km: Math.round((s.meters / 1000) * 100) / 100,
    steps: Math.round(s.steps),
    bpm: AppState.estimatedBpm || 0,
    walking: s.state === "active",
  };
}

function renderWalkDock() {
  const s = AppState.walkSession;
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  const running = s.state === "active" || s.state === "paused";

  set("walkTimeText", formatDuration(s.elapsedMs()));
  set("kmCountText", (s.meters / 1000).toFixed(2));
  set("stepCountText", Math.round(s.steps).toLocaleString());
  set("paceText", formatPace(s.paceSecPerKm()));
  set("hrBpmText", AppState.estimatedBpm ? String(AppState.estimatedBpm) : "--");
  const heart = document.getElementById("liquidHeart");
  if (heart) {
    const bpm = AppState.estimatedBpm;
    heart.classList.toggle("is-live", Boolean(bpm) && s.state === "active");
    if (bpm) heart.style.setProperty("--beat", `${(60 / bpm).toFixed(2)}s`);
  }

  const kmVal = s.meters / 1000;
  const kcal = estimateCalories({ steps: s.steps, km: kmVal, activityMode: AppState.activityMode });
  set("kcalText", `${kcal} kcal`);
  set("elevText", `↑ ${Math.round(AppState.elevationGainM || 0)} m climb`);
  const grid = document.getElementById("walkStatsGrid");
  if (grid) grid.hidden = !running;
  const sub = document.getElementById("walkSubStats");
  if (sub) sub.hidden = !running;
  const endBtn = document.getElementById("finishTrailBtn");
  if (endBtn) endBtn.hidden = !running;

  const activityCopy = {
    hiker: { start: "Start walk", next: "New walk", active: "Walking", saved: "Walk saved", noun: "walk" },
    runner: { start: "Start run", next: "New run", active: "Running", saved: "Run saved", noun: "run" },
    cyclist: { start: "Start bike ride", next: "New bike ride", active: "Riding", saved: "Ride saved", noun: "bike ride" },
  }[AppState.activityMode] || { start: "Start walk", next: "New walk", active: "Walking", saved: "Walk saved", noun: "walk" };

  const labels = {
    idle: ["play_arrow", activityCopy.start],
    active: ["pause", "Pause"],
    paused: ["play_arrow", "Resume"],
    ended: ["play_arrow", activityCopy.next],
  };
  const [icon, text] = labels[s.state] || labels.idle;
  setSvgIcon(document.getElementById("walkPrimaryIcon"), icon);
  set("walkPrimaryLabel", text);
  set("finishTrailLabel", `Finish ${activityCopy.noun === "bike ride" ? "ride" : activityCopy.noun}`);

  let hint;
  if (s.state === "active") hint = AppState.roomCode ? `${activityCopy.active} with room ${AppState.roomCode}` : activityCopy.active;
  else if (s.state === "paused") hint = "Paused";
  else if (s.state === "ended") hint = activityCopy.saved;
  else if (isLive()) hint = "You're in Karura";
  else if (AppState.presence === "checking") hint = "Finding you…";
  else hint = "Preview · starts once you're in Karura";
  set("walkDockHint", hint);
  updateWakeLockNotice();
}

function updateStepHud(total, source) {
  AppState.walkSession.syncSteps(Math.round(total));
  const srcEl = document.getElementById("stepSourceBadge");
  if (srcEl) srcEl.textContent = source === "motion" ? "sensor" : source === "gps" ? "gps" : "idle";
  renderWalkDock();
}

function initWalkDock(mapController) {
  const session = AppState.walkSession;

  document.getElementById("walkPrimaryBtn")?.addEventListener("click", () => {
    const noun =
      AppState.activityMode === "cyclist"
        ? "Bike ride"
        : AppState.activityMode === "runner"
          ? "Run"
          : "Walk";
    if (session.state === "active") {
      session.pause();
      releaseWakeLock();
      showToast(`${noun} paused`);
    } else if (session.state === "paused") {
      session.resume();
      acquireWakeLock();
      showToast(`${noun} resumed`);
    } else {
      if (!isLive()) {
        AppState.ensureGps?.();
        const msg =
          AppState.presence === "denied"
            ? "Location is off. Allow it in settings to track a walk."
            : "You're in Preview — walks start when you're inside Karura.";
        showToast(msg, {
          tone: AppState.presence === "denied" ? "danger" : "amber",
          actionLabel: "Try Demo",
          onAction: () => {
            const url = new URL(window.location.href);
            url.searchParams.set("demo", "1");
            window.location.href = url.toString();
          },
        });
        return;
      }
      startStepTracking().then((ok) => {
        if (!ok) showToast("No motion sensor. Counting steps from GPS distance.");
      });
      session.start(Math.round(AppState.stepCounter?.steps || 0));
      acquireWakeLock();
      const me = mapController.getPlayerTile();
      AppState.walkHistory = [{ x: me.x, y: me.y }];
      AppState.estimatedBpm = null;
      AppState.elevationGainM = 0;
      AppState._lastAltitudeM = null;
      cadenceWindow.length = 0;
      showToast("Walk started. Enjoy the forest!");
    }
    renderWalkDock();
  });

  setInterval(() => {
    AppState.estimatedBpm = sampleBpm();
    renderWalkDock();
  }, 1000);
  renderWalkDock();
}

async function startStepTracking() {
  try {
    return Boolean(await AppState.stepCounter?.startMotion());
  } catch (err) {
    console.warn("[KaruraQuest] Motion sensor unavailable:", err);
    return false;
  }
}

function initStepCounter() {
  AppState.stepCounter = createStepCounter({ onChange: updateStepHud });
  updateStepHud(AppState.stepCounter.steps, AppState.stepCounter.source);
  document.getElementById("stepHud")?.addEventListener("click", async () => {
    const ok = await startStepTracking();
    showToast(ok ? "Step sensor on. Walk and watch it count!" : "No motion sensor. Counting steps from GPS distance.");
  });
}

function initProfileSave() {
  const btn = document.getElementById("saveProfileBtn");
  if (!btn) return;
  const icon = document.getElementById("saveProfileIcon");
  const reroll = document.getElementById("rerollNameBtn");

  const render = () => {
    const locked = AppState.profileLocked;
    btn.setAttribute("aria-pressed", String(locked));
    btn.setAttribute("aria-label", locked ? "Unlock explorer profile" : "Lock and save explorer profile");
    btn.title = locked ? "Name locked on this phone (tap to unlock)" : "Lock explorer name on this phone";
    btn.className = locked
      ? "btn-gummy touch-target-44 shrink-0 w-10 h-10 rounded-xl bg-[#2d9d5c] text-[#0a140d] flex items-center justify-center transition-colors"
      : "btn-gummy touch-target-44 shrink-0 w-10 h-10 rounded-xl bg-[#192d1e] text-[#e9d8a6] flex items-center justify-center transition-colors";
    if (icon) setSvgIcon(icon, locked ? "lock" : "lock_open");
    if (reroll) {
      reroll.disabled = locked;
      reroll.classList.toggle("opacity-45", locked);
    }
  };

  btn.addEventListener("click", () => {
    if (AppState.profileLocked) {
      clearSavedProfile();
      AppState.profileLocked = false;
      showToast("Name unlocked · Tap Roll to change");
    } else {
      const saved = saveProfile({ name: AppState.user.name });
      if (!saved) {
        showToast("Couldn't save on this device.");
        return;
      }
      AppState.profileLocked = true;
      playForestChime(659.25);
      showToast(`Locked & saved: ${AppState.user.name}`);
    }
    render();
  });
  render();
}

let captureFabTimer = null;

/** Called whenever a junction unlocks: offers the "Capture the Moment" camera button. */
function notifyPoiUnlocked(poi) {
  if (!poi) return;
  AppState.lastUnlockedPoi = poi;
  const fab = document.getElementById("captureMomentFab");
  const label = document.getElementById("captureMomentLabel");
  const shortName = String(poi.popup?.title || poi.name || "").split("·")[0].trim();
  if (fab) {
    if (label) label.textContent = poi.junctionNumber ? `Photo · J${poi.junctionNumber}` : shortName ? `Photo · ${shortName}`.slice(0, 14) : "Photo";
    fab.hidden = false;
    clearTimeout(captureFabTimer);
    captureFabTimer = setTimeout(() => { fab.hidden = true; }, 20000);
  }
  if (AppState.selectedPoi?.id === poi.id) document.getElementById("poi-capture-btn")?.removeAttribute("hidden");
}

function initCaptureMoment() {
  const modal = document.getElementById("photo-modal");
  const video = document.getElementById("cameraVideo");
  if (!modal || !video) return;
  const $ = (id) => document.getElementById(id);
  const preview = $("photoPreview");
  const errorEl = $("photoError");
  const shutter = $("shutterBtn");
  const shareBtn = $("sharePhotoBtn");
  const retakeBtn = $("retakePhotoBtn");
  const pickLabel = $("photoPickLabel");
  const fileInput = $("photoFileInput");
  const ecoBadgeEl = $("photoEcoPhraseBadge");
  const ecoChips = Array.from(document.querySelectorAll("#ecoFilterBar .eco-filter-chip"));

  let stream = null;
  let target = null;
  let blob = null;
  let previewUrl = null;
  let lastSource = null;
  let busy = false;
  let currentEcoPhrase = ECO_FILTER_PHRASES[0];

  function selectEcoPhrase(phrase) {
    currentEcoPhrase = ECO_FILTER_PHRASES.includes(phrase) ? phrase : ECO_FILTER_PHRASES[0];
    if (ecoBadgeEl) ecoBadgeEl.textContent = `🌿 ${currentEcoPhrase}`;
    ecoChips.forEach((chip) => {
      const active = chip.getAttribute("data-eco-phrase") === currentEcoPhrase;
      chip.className = active
        ? "eco-filter-chip btn-gummy shrink-0 px-3 py-1 rounded-full bg-[#2d9d5c] text-[#0a140d] font-heading font-black text-[11px]"
        : "eco-filter-chip btn-gummy shrink-0 px-3 py-1 rounded-full bg-[#132216] text-[#a7f3d0] font-heading font-bold text-[11px]";
    });
  }

  function randomizeEcoPhrase() {
    const pick = ECO_FILTER_PHRASES[Math.floor(Math.random() * ECO_FILTER_PHRASES.length)];
    selectEcoPhrase(pick);
  }

  ecoChips.forEach((chip) => {
    chip.addEventListener("click", async () => {
      selectEcoPhrase(chip.getAttribute("data-eco-phrase"));
      if (lastSource && !video.hidden === false && blob) {
        try {
          showResult(await renderPhotoWithOverlay(lastSource, meta()));
        } catch {}
      }
    });
  });

  const junctionName = () => String(target?.popup?.title || target?.name || "Karura Forest");
  const meta = () => ({
    junctionName: junctionName(),
    steps: getEffectiveSteps(),
    timestamp: new Date(),
    ecoPhrase: currentEcoPhrase,
    coords:
      Number.isFinite(target?.position?.gpsLat) && Number.isFinite(target?.position?.gpsLng)
        ? { lat: target.position.gpsLat, lng: target.position.gpsLng }
        : null,
  });

  function setError(message) {
    if (!errorEl) return;
    errorEl.hidden = !message;
    errorEl.textContent = message || "";
  }

  function showLive() {
    blob = null;
    lastSource = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    if (preview) {
      preview.hidden = true;
      preview.removeAttribute("src");
    }
    video.hidden = false;
    if (shutter) shutter.hidden = false;
    if (shareBtn) shareBtn.hidden = true;
    if (retakeBtn) retakeBtn.hidden = true;
  }

  function showResult(result) {
    blob = result;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(result);
    if (preview) {
      preview.src = previewUrl;
      preview.hidden = false;
    }
    if (shutter) shutter.hidden = true;
    if (shareBtn) shareBtn.hidden = false;
    if (retakeBtn) retakeBtn.hidden = false;
    stopCamera(stream, video);
    stream = null;
  }

  async function openCamera() {
    setError("");
    if (!cameraSupported() || (typeof window !== "undefined" && window.isSecureContext === false)) {
      setError("Live camera needs a secure (https) connection. You can pick a photo instead.");
      if (pickLabel) pickLabel.hidden = false;
      return;
    }
    try {
      stream = await startCamera(video, "environment");
      if (pickLabel) pickLabel.hidden = true;
    } catch (err) {
      console.warn("[KaruraQuest] Camera error:", err);
      setError(CAMERA_ERRORS[err?.name] || "Couldn't open the camera. You can pick a photo instead.");
      if (pickLabel) pickLabel.hidden = false;
    }
  }

  async function open(poi) {
    const defaultMarker = (AppState.mapData?.markers || FALLBACK_MAP_DATA.markers)[0];
    target = poi || AppState.lastUnlockedPoi || AppState.selectedPoi || defaultMarker;
    if (!target) {
      showToast("Reach a junction first to capture the moment.");
      return;
    }
    closePoiSheet();
    closePartySheet();
    closeBadgeModal();
    closeFinishModal();
    randomizeEcoPhrase();
    $("photoJunctionLabel").textContent = junctionName();
    $("photoStepsLabel").textContent = `${getEffectiveSteps().toLocaleString()} steps`;
    modal.hidden = false;
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    showLive();
    await openCamera();
  }

  function close() {
    stopCamera(stream, video);
    stream = null;
    showLive();
    setError("");
    modal.hidden = true;
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }

  async function capture() {
    if (busy) return;
    busy = true;
    try {
      const result = await renderPhotoWithOverlay(video, meta());
      showResult(result);
      playForestChime(880);
    } catch (err) {
      console.warn("[KaruraQuest] Capture failed:", err);
      showToast("Camera isn't ready yet. Try again in a second.");
    } finally {
      busy = false;
    }
  }

  async function fromFile(file) {
    if (!file || busy) return;
    busy = true;
    try {
      let source;
      try {
        source = await createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = URL.createObjectURL(file);
        });
      }
      lastSource = source;
      setError("");
      showResult(await renderPhotoWithOverlay(source, meta()));
    } catch (err) {
      console.warn("[KaruraQuest] Photo import failed:", err);
      showToast("Couldn't read that photo. Try another one.");
    } finally {
      busy = false;
      if (fileInput) fileInput.value = "";
    }
  }

  async function share() {
    if (!blob) return;
    try {
      const outcome = await shareOrDownloadPhoto(blob, {
        title: `${junctionName()} · Karura Quest`,
        text: `${AppState.user.name} at ${junctionName()}, Karura Forest (${currentEcoPhrase}). #KaruraQuest`,
        fileName: `karura-quest-${Date.now()}.jpg`,
      });
      if (outcome === "shared") showToast("Shared!");
      else if (outcome === "downloaded") showToast("Saved to your photos. Share it from there!");
    } catch (err) {
      console.warn("[KaruraQuest] Share failed:", err);
      showToast("Couldn't share. Try again.");
    }
  }

  $("captureMomentFab")?.addEventListener("click", () => open(AppState.lastUnlockedPoi));
  $("poi-capture-btn")?.addEventListener("click", () => open(AppState.selectedPoi));
  $("badge-capture-btn")?.addEventListener("click", () => open(AppState.lastUnlockedPoi));
  $("finish-capture-btn")?.addEventListener("click", () => open(AppState.lastUnlockedPoi));
  $("closePhotoBtn")?.addEventListener("click", close);
  shutter?.addEventListener("click", capture);
  retakeBtn?.addEventListener("click", async () => {
    randomizeEcoPhrase();
    showLive();
    await openCamera();
  });
  shareBtn?.addEventListener("click", share);
  fileInput?.addEventListener("change", () => fromFile(fileInput.files?.[0]));
  window.addEventListener("pagehide", () => stopCamera(stream, video));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && stream && !blob) {
      stopCamera(stream, video);
      stream = null;
    }
  });
}

// ============================================================================
// 12. BOOTSTRAP SPA
// ============================================================================
function initIntroSplash() {
  const overlay = document.getElementById("introSplashOverlay");
  if (!overlay) return;
  let dismissed = false;
  let startY = null;
  let deltaY = 0;

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    overlay.classList.remove("is-dragging");
    overlay.style.transform = "";
    overlay.style.opacity = "";
    overlay.classList.add("is-fading");
    window.setTimeout(() => {
      overlay.hidden = true;
    }, 460);
  };

  overlay.addEventListener("pointerdown", (e) => {
    if (dismissed) return;
    startY = e.clientY;
    deltaY = 0;
    overlay.classList.add("is-dragging");
  });

  overlay.addEventListener("pointermove", (e) => {
    if (dismissed || startY === null) return;
    deltaY = Math.min(0, e.clientY - startY);
    overlay.style.transform = `translateY(${deltaY}px)`;
    overlay.style.opacity = String(Math.max(0.35, 1 + deltaY / 380));
    if (deltaY <= -55) {
      startY = null;
      dismiss();
    }
  });

  const endSwipe = () => {
    if (dismissed || startY === null) return;
    const dy = deltaY;
    startY = null;
    overlay.classList.remove("is-dragging");
    if (dy <= -40 || Math.abs(dy) < 8) {
      dismiss();
    } else {
      overlay.style.transform = "";
      overlay.style.opacity = "";
    }
  };

  overlay.addEventListener("pointerup", endSwipe);
  overlay.addEventListener("pointercancel", endSwipe);
  window.setTimeout(dismiss, 2400);
}

// ----------------------------------------------------------------------------
// First-visit guide + quick note chips
// ----------------------------------------------------------------------------
const GUIDE_SEEN_KEY = "kq:guide_seen";

function initTermsModal() {
  const dialog = document.getElementById("terms-modal");
  if (!dialog) return;
  const open = () => {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  };
  const close = () => {
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  };
  document.getElementById("openTermsBtn")?.addEventListener("click", open);
  document.getElementById("closeTermsBtn")?.addEventListener("click", close);
  document.getElementById("termsAcceptBtn")?.addEventListener("click", close);
  attachDialogLightDismissFallback(dialog);
}

function initGuide() {
  const dialog = document.getElementById("guide-modal");
  if (!dialog) return;
  const open = () => {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  };
  const close = () => {
    try {
      localStorage.setItem(GUIDE_SEEN_KEY, "1");
    } catch {}
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  };
  document.getElementById("openGuideBtn")?.addEventListener("click", open);
  document.getElementById("closeGuideBtn")?.addEventListener("click", close);
  document.getElementById("guideDoneBtn")?.addEventListener("click", close);
  attachDialogLightDismissFallback(dialog);
  AppState.openGuide = open;
  AppState.guideSeen = (() => {
    try {
      return localStorage.getItem(GUIDE_SEEN_KEY) === "1";
    } catch {
      return true;
    }
  })();
}

/** One tap adds a common trail condition to the note instead of typing it. */
function renderWalkHistoryUI() {
  const listEl = document.getElementById("walkHistoryList");
  const jListEl = document.getElementById("journalWalkHistoryList");
  const weekEl = document.getElementById("weeklyTotalsBar");
  const jWeekEl = document.getElementById("journalWeeklyTotals");
  const countsEl = document.getElementById("trailCountsList");
  const history = loadWalkHistory();
  const weekly = getWeeklyTotals(history);
  const stats = getTrailStats(history);
  const weekLabel = `This week: ${weekly.km.toFixed(1)} km · ${weekly.walks} walks`;
  if (weekEl) weekEl.textContent = weekLabel;
  if (jWeekEl) jWeekEl.textContent = weekLabel;
  if (countsEl) {
    countsEl.replaceChildren();
    stats.trails.slice(0, 5).forEach((t) => {
      const chip = document.createElement("span");
      chip.className = "shrink-0 px-2.5 py-1 rounded-full bg-[#0a140d] text-[#e9d8a6] font-mono text-[10px] font-bold";
      chip.textContent = `${t.name} · ${t.count}×`;
      countsEl.appendChild(chip);
    });
  }
  const fillHistoryTarget = (target, limit) => {
    if (!target) return;
    target.replaceChildren();
    if (history.length === 0) {
      const p = document.createElement("p");
      p.className = "text-[#9ab8a4] text-center py-2";
      p.textContent = "No finished walks yet. Tap Start walk when you hit the trail!";
      target.appendChild(p);
      return;
    }
    history.slice(0, limit).forEach((w) => {
      const row = document.createElement("div");
      row.className = "flex items-center justify-between gap-2 bg-[#132216] rounded-xl px-3 py-2";
      const left = document.createElement("div");
      left.className = "min-w-0";
      const title = document.createElement("div");
      title.className = "font-heading font-extrabold text-[#ecfdf5] truncate";
      title.textContent = w.trailName || "Karura Trail";
      const dt = document.createElement("div");
      dt.className = "text-[10px] text-[#9ab8a4]";
      dt.textContent = new Date(w.dateIso).toLocaleDateString("en-KE", { weekday: "short", month: "short", day: "numeric" });
      left.append(title, dt);
      const right = document.createElement("div");
      right.className = "text-right font-mono text-[11px] font-bold text-[#a7f3d0] shrink-0";
      right.textContent = `${Number(w.km).toFixed(2)} km · ${w.minutes}m`;
      row.append(left, right);
      target.appendChild(row);
    });
  };
  fillHistoryTarget(listEl, 8);
  fillHistoryTarget(jListEl, 4);
}

function initDisplayPreferences() {
  const root = document.documentElement;

  // Big text toggle
  let bigOn = false;
  try { bigOn = localStorage.getItem("kq:large_text") === "1"; } catch {}
  root.classList.toggle("kq-large-text", bigOn);
  const bigBtn = document.getElementById("toggleBigTextBtn");
  if (bigBtn) bigBtn.setAttribute("aria-pressed", String(bigOn));
  bigBtn?.addEventListener("click", () => {
    const next = !root.classList.contains("kq-large-text");
    root.classList.toggle("kq-large-text", next);
    bigBtn.setAttribute("aria-pressed", String(next));
    try { localStorage.setItem("kq:large_text", next ? "1" : "0"); } catch {}
  });

  // Theme: automatically follow system light/dark unless the user picks manually
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  const lightBtn = document.getElementById("toggleSunlightBtn");
  const lightLbl = document.getElementById("themeToggleLabel");
  const applyTheme = () => {
    let pref = "auto";
    try { pref = localStorage.getItem("kq:theme") || "auto"; } catch {}
    const isLight = pref === "light" || (pref === "auto" && Boolean(mq?.matches));
    root.classList.toggle("kq-sunlight", isLight);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", isLight ? "#f4efe2" : "#0a140d");
    if (lightBtn) lightBtn.setAttribute("aria-pressed", String(isLight));
    if (lightLbl) lightLbl.textContent = pref === "auto" ? "Auto" : isLight ? "Light" : "Dark";
    AppState.rebakeMapTheme?.();
  };
  applyTheme();
  mq?.addEventListener?.("change", applyTheme);
  lightBtn?.addEventListener("click", () => {
    const currentlyLight = root.classList.contains("kq-sunlight");
    const nextPref = currentlyLight ? "dark" : "light";
    try { localStorage.setItem("kq:theme", nextPref); } catch {}
    applyTheme();
  });

  // Voice cues toggle
  const voiceBtn = document.getElementById("toggleVoiceBtn");
  try { AppState.voiceCuesEnabled = localStorage.getItem("kq:voice_cues") === "1"; } catch {}
  if (voiceBtn) voiceBtn.setAttribute("aria-pressed", String(AppState.voiceCuesEnabled));
  voiceBtn?.addEventListener("click", () => {
    AppState.voiceCuesEnabled = !AppState.voiceCuesEnabled;
    voiceBtn.setAttribute("aria-pressed", String(AppState.voiceCuesEnabled));
    try { localStorage.setItem("kq:voice_cues", AppState.voiceCuesEnabled ? "1" : "0"); } catch {}
    if (AppState.voiceCuesEnabled) speakCue("Voice trail cues enabled");
    showToast(AppState.voiceCuesEnabled ? "Voice cues on" : "Voice cues off");
  });

  // Compass orientation listener (best-effort)
  window.addEventListener("deviceorientation", (e) => {
    const h = typeof e.webkitCompassHeading === "number" ? e.webkitCompassHeading : typeof e.alpha === "number" ? 360 - e.alpha : null;
    if (Number.isFinite(h)) AppState.compassDeg = h;
  }, { passive: true });

  // GPX export
  document.getElementById("exportGpxBtn")?.addEventListener("click", () => {
    const gpx = buildWalkGpx({
      trailName: getActiveTrailName(),
      points: AppState.walkHistory,
      bbox: GPS_BBOX,
      gridW: GRID_W,
      gridH: GRID_H,
    });
    const blob = new Blob([gpx], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `karura-walk-${new Date().toISOString().slice(0, 10)}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
    showToast("Downloaded GPX route file!");
  });

  document.getElementById("switchProfileBtn")?.addEventListener("click", () => {
    navigateTo("splash");
  });
}

function initGpsCalibrator() {
  const CAL_KEY = "kq:gps_calibration";
  const countEl = document.getElementById("calCountLabel");
  const load = () => { try { return JSON.parse(localStorage.getItem(CAL_KEY) || "[]"); } catch { return []; } };
  const updateCount = () => {
    if (countEl) countEl.textContent = `${load().length} pins saved`;
  };
  updateCount();
  document.getElementById("calibrateGpsBtn")?.addEventListener("click", () => {
    if (!navigator.geolocation) return showToast("GPS unavailable on this device.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const near = AppState.getNearestMarker?.();
        const pins = load();
        pins.push({
          junction: near ? `J${near.junctionNumber} ${near.name}` : "Unknown",
          gpsLat: Number(pos.coords.latitude.toFixed(6)),
          gpsLng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy || 0),
          at: new Date().toISOString(),
        });
        try { localStorage.setItem(CAL_KEY, JSON.stringify(pins)); } catch {}
        updateCount();
        showToast(`Saved GPS pin (±${Math.round(pos.coords.accuracy || 0)} m)`);
      },
      () => showToast("Could not get GPS fix right now."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  });
  document.getElementById("copyCalibrationBtn")?.addEventListener("click", async () => {
    const txt = JSON.stringify(load(), null, 2);
    try {
      await navigator.clipboard?.writeText(txt);
      showToast("Calibration JSON copied!");
      return;
    } catch {}
    const blob = new Blob([txt], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `karura-gps-pins-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast("Downloaded GPS calibration JSON!");
  });
}

function initMapSearch(mapController) {
  const wrap = document.getElementById("mapSearch");
  const btn = document.getElementById("mapSearchBtn");
  const input = document.getElementById("mapSearchInput");
  const closeBtn = document.getElementById("mapSearchClose");
  const results = document.getElementById("mapSearchResults");
  if (!wrap || !btn || !input || !closeBtn || !results) return;

  const isOpen = () => wrap.dataset.open === "true";

  const open = () => {
    wrap.dataset.open = "true";
    btn.setAttribute("aria-expanded", "true");
    input.tabIndex = 0;
    closeBtn.tabIndex = 0;
    window.setTimeout(() => input.focus(), 140);
    render();
  };
  const close = () => {
    wrap.dataset.open = "false";
    btn.setAttribute("aria-expanded", "false");
    input.tabIndex = -1;
    closeBtn.tabIndex = -1;
    input.value = "";
    input.blur();
    results.hidden = true;
    results.replaceChildren();
  };

  const emptyNote = (text) => {
    const p = document.createElement("p");
    p.className = "map-search-empty";
    p.textContent = text;
    return p;
  };

  function render() {
    const q = input.value.trim();
    results.replaceChildren();
    results.hidden = false;
    if (!q) {
      results.append(emptyNote("Try waterfall, bench, shade, gate or a junction like J14."));
      return;
    }
    const markers = (AppState.mapData || FALLBACK_MAP_DATA).markers || [];
    const hits = searchMarkers(markers, q).slice(0, 6);
    if (!hits.length) {
      results.append(emptyNote(`Nothing found for “${q}”.`));
      return;
    }
    const me = mapController.getPlayerTile();
    hits.forEach((m) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "map-search-row";
      row.setAttribute("role", "option");
      const icon = document.createElement("span");
      icon.className = "text-xl shrink-0";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = ICONS[m.popup?.spriteIcon] || "📍";
      const text = document.createElement("span");
      text.className = "min-w-0";
      const title = document.createElement("b");
      title.className = "truncate";
      title.textContent = m.popup?.title || m.name;
      const sub = document.createElement("small");
      const metres = Math.round(Math.hypot(m.position.x + 0.5 - me.x, m.position.y + 0.5 - me.y) * METERS_PER_TILE);
      const away = metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres / 10) * 10} m`;
      sub.textContent = `J${m.junctionNumber} · ${away} from you`;
      text.append(title, sub);
      row.append(icon, text);
      row.addEventListener("click", () => {
        close();
        AppState.focusOnMarker?.(m);
        openPoiSheet(m, mapController.getPlayerTile());
      });
      results.append(row);
    });
  }

  btn.addEventListener("click", () => (isOpen() ? input.focus() : open()));
  closeBtn.addEventListener("click", close);
  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Enter") results.querySelector(".map-search-row")?.click();
  });
}

function initMotionPolish() {
  initSquash();
  initOriginAwareDialogs();
  initSlidingNav();
  initHoldToConfirm(document.getElementById("leavePartyBtn"), {
    hint: "Press and hold to leave the party",
    onHint: (m) => showToast(m, { tone: "amber" }),
  });
  initHoldToConfirm(document.getElementById("confirm-finish-btn"), {
    hint: "Press and hold to save your walk",
    onHint: (m) => showToast(m, { tone: "amber" }),
  });
}

function initConditionChips() {
  const input = document.getElementById("note-input");
  if (!input) return;
  document.querySelectorAll("[data-note-phrase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const phrase = btn.getAttribute("data-note-phrase") || "";
      if (!phrase || input.value.includes(phrase)) return;
      const base = input.value.trim();
      input.value = (base ? `${base}. ${phrase}` : phrase).slice(0, input.maxLength > 0 ? input.maxLength : 240);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
  });
}

function bootSpa() {
  hydrateMaterialIcons();
  initIntroSplash();
  closePartySheet();
  closePoiSheet();
  closeBadgeModal();
  closeFinishModal();
  closeGatePassModal();
  showMainView("splash");

  const safeRun = (fn) => {
    try {
      fn();
    } catch (err) {
      console.error("[KaruraQuest] Init warning:", err);
    }
  };

  // Hold-to-confirm must attach first so its guard runs before the buttons' own click handlers.
  safeRun(() => initMotionPolish());
  safeRun(() => initSplashAndSession());
  safeRun(() => initProfileSave());
  safeRun(() => initStepCounter());
  safeRun(() => initCaptureMoment());
  let mapController = null;
  safeRun(() => {
    mapController = initForestCanvas();
  });
  safeRun(() => initPoiSheetEvents(mapController));
  safeRun(() => initGatePassCalculatorModal());
  safeRun(() => initSosModal(mapController));
  safeRun(() => initRouteRecommenderModal(mapController));
  safeRun(() => initWalkDock(mapController));
  safeRun(() => renderPresenceChip());
  safeRun(() => initTermsModal());
  safeRun(() => initGuide());
  safeRun(() => initMapSearch(mapController));
  safeRun(() => initConditionChips());
  safeRun(() => initDisplayPreferences());
  safeRun(() => initGpsCalibrator());
  safeRun(() => renderWalkHistoryUI());
  safeRun(() => maybeUnlockWeeklyRegular());
  safeRun(() => AppState.rebakeMapTheme?.());
  safeRun(() => initSocketAndPartyLobby(mapController));
  safeRun(() => initJournalAndOfflineSync(mapController));
  safeRun(() => initRangerDeskView(mapController));
  safeRun(() => initBadgesView());

  const params = new URLSearchParams(window.location.search);
  if (window.location.pathname === "/ranger" || params.get("view") === "ranger") {
    navigateTo("ranger");
    return;
  }

  // Returning explorer with a saved locked profile: go straight to the map automatically!
  if (AppState.profileLocked && params.get("splash") !== "1" && !params.get("room")) {
    navigateTo("map");
    showToast(`Welcome back, ${AppState.user.name}!`);
  }

  const urlRoom = new URLSearchParams(window.location.search).get("room");
  if (urlRoom && /^[a-zA-Z]{4}$/.test(urlRoom)) {
    navigateTo("map");
    const tiles = document.querySelectorAll(".code-tile");
    urlRoom
      .toUpperCase()
      .split("")
      .forEach((ch, idxNum) => {
        if (tiles[idxNum]) tiles[idxNum].value = ch;
      });
    document.getElementById("jumpInBtn")?.click();
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootSpa);
} else {
  bootSpa();
}
