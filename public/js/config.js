export const GRID_W = 32;
export const GRID_H = 22;
export const TILE = 32;
export const STEP_MS = 130;
export const START = { x: 4, y: 18 };

export const T = { TREE: 0, GRASS: 1, TRAIL: 2, PAVED: 3, WATER: 4, BRIDGE: 5, PANYA: 6 };
export const TERRAIN = ["Thick forest", "Clearing", "Trail", "Paved path", "Water", "Footbridge", "Panya path"];

export const ICONS = {
  gate: "🚪", parking: "🅿️", bench: "🪑", waterfall: "🌊", cave: "🦇", monkey: "🐒",
  playground: "🎠", runner: "⛰️", water: "💧", bike: "🚲", singletrack: "🚵",
};

export const CATEGORY = {
  logistics_comfort: "Facilities", elderly_accessible: "Easy walk", kids_fun: "Kids",
  runners: "Runners", bike_riders: "Cyclists", natural_landmark: "Landmark", panya_junction: "Panya",
};

export const ROUTE_COLORS = {
  "route-5km-yellow": "#facc15", "route-10km-blue": "#38bdf8",
  "route-15km-green": "#4ade80", "route-cycling-red": "#f87171",
};

/**
 * Approximate WGS84 bounding box of the playable map (north-west to south-east).
 *
 * HOW TO CALIBRATE WITH GOOGLE MAPS (Desktop or Mobile):
 * 1. Open https://maps.google.com and switch to "Satellite" view over Karura Forest, Nairobi.
 * 2. Find your TOP-LEFT (North-West) map corner (north of Sigiria / Peponi Rd border):
 *    - Desktop: Right-click the exact top-left corner spot -> click the first item
 *      (e.g. "-1.22914, 36.81308") to copy it to your clipboard.
 *    - Mobile: Press and hold to drop a red pin -> swipe up on the card to copy the coordinates.
 *    - The 1st number (negative, around -1.22) is `north` (Top Latitude).
 *    - The 2nd number (positive, around 36.81) is `west`  (Left Longitude).
 * 3. Find your BOTTOM-RIGHT (South-East) map corner (south-east of Sharks Gate / Kiambu Rd & Muthaiga):
 *    - Right-click (or long-press) the exact bottom-right corner spot and copy the pair.
 *    - The 1st number (more negative, around -1.25) is `south` (Bottom Latitude).
 *    - The 2nd number (larger positive, around 36.84) is `east`  (Right Longitude).
 * 4. Sanity check before saving:
 *    - `north > south` (e.g. -1.229 is greater than -1.253 because Karura is south of the Equator).
 *    - `east > west`   (e.g. 36.847 is greater than 36.813).
 */
// Fitted to the 13 surveyed junction coordinates in karura-markers.json (least squares),
// so Sigiria Gate (36.8091) on the west edge is inside the box. Re-check on site.
export const GPS_BBOX = { north: -1.2303, south: -1.2528, west: 36.8093, east: 36.852 };

export const NET = { POS_MIN_MS: 120, RPC_TIMEOUT_MS: 5000, MAX_PEERS: 8 };
export const PEER_COLORS = ["#a78bfa", "#f472b6", "#fb923c", "#2dd4bf", "#e879f9", "#a3e635", "#fb7185", "#60a5fa"];

/** Roadmap seams. Flip when the module lands (see ROADMAP.md). */
export const FEATURES = { multiplayer: true, gps: true, nfc: true, offline: true, payments: false, ar: false, cosmetics: false };

export const COPY = {
  gpsOutside: "You're outside Karura. The blue dot is hiding.",
  roomFull: "That squad is full.",
  joined: "You're in! Squad code: ",
  left: "You left the squad.",
  netOff: "Squads are offline right now.",
  nfcWritten: "Tag ready. Friends tap it to join.",
  nfcFail: "NFC didn't work. Share the code instead.",
  inviteCopied: "Invite link copied.",
  bumpWater: "Deep water. Find a bridge.",
  bumpTree: "Too many trees. Stick to the trail.",
  checkedIn: "You're on today's board. Enjoy the trails!",
  checkinFail: "Couldn't log that. Try again.",
  offline: "Couldn't reach the ranger station. Try again.",
  quizWin: "Nailed it! ",
  quizMiss: "Not quite. Try another.",
  shareText: "I just hit the trails at Karura Forest 🌲 Find your way on Karura Quest:",
  copied: "Link copied.",
};

