# Karura Quest: Architecture & Roadmap (v3.4)

## Layout
```
server.js                 HTTP + SQLite (node:sqlite) API: check-ins, 6h trail whispers, emoji reactions, ranger resolution, /healthz
lib/firestore-sync.js     Zero-dependency Firebase Firestore REST hydrator & mirror (activates when FIREBASE_SERVICE_ACCOUNT is set)
realtime/rooms.js         Pure Trail Party logic: 4-letter codes, rooms, validation, rate limit
realtime/tag.js           Tag game state machine
realtime/index.js         Socket.io wiring + wire protocol
moderation-filter.js      Trail note moderation filter
public/
  index.html              SPA shell: Frosted Splash over map, Map HUD, Trail Party, Trail Log, Explorer's Passport, Ranger Desk
  styles.css              Deep Forest & Warm Sand palette, automatic Light/Dark mode, postage-stamp cards, reduced-motion support
  tailwind.css            Local pre-compiled Tailwind CSS (zero CDN dependency)
  app.js                  Smooth vector Canvas map, route recommender, ICE/SOS dialog, offline sync, inline SVG icon hydration, postcard capture
  karura-markers.json     13 POIs (incl. Secret 2nd Waterfall J15 & Sigiria Gate J32), 4 main loops, 5 Panya shortcuts
  service-worker.js       Offline PWA cache (karura-quest-v37) + PNG icon precache
  icons/ & screenshots/   Custom PNG home-screen icons (192, 512, maskable, 180 iOS) & narrow/wide PWA screenshots
  js/                     Modular helpers (vector-nav.js, steps.js, geo.js, photo.js, walk-history.js, motion.js, etc.)
test/                     Unit, SQLite, Firestore, Realtime & headless Chrome CDP smoke tests (`npm test`)
```

## Completed (v1.0 – v3.4)
- **Smooth Vector Trail Map & Surveyed Perimeter:** Continuous bezier curves, GPS snapping, Sigiria Gate (`J32`) anchored on western perimeter trail & `SIGIRIA / PEPONI RD`, Secret 2nd Waterfall (`J15`), 5 *Panya* shortcuts, smartly offset POI labels.
- **Zero-CDN Offline PWA:** Local `tailwind.css`, inline SVG icon hydration (`hydrateMaterialIcons()`), custom PNG icons & store-ready PWA screenshots, offline IndexedDB queue.
- **Explorer's Passport (9 Stamps) & Wangari Maathai Seal:** 3×3 postage-stamp layout including `Karura Regular` (3 walks/week) and peer-gated `Group Walk`; collapses behind the Wangari Seal once 9/9 complete.
- **Trail Log (6h Live Whispers):** 6-hour note window, ❤️/👍/😮/😂 reactions (`POST /api/feedback/react`), `My notes` filter, wildlife pins (`🐒`, `🦌`, `🦅`, `⚠️`), recent walks & weekly stats.
- **Activity & Pocket GPS Polish:** Activity-aware `Walk / Run / Bike Ride` dock controls, Wake Lock screen notice & auto GPS refresh after screen unlock, conditional online explorer counter (`> 1` online), and optional zero-dependency Firebase Firestore sync (`lib/firestore-sync.js`).
