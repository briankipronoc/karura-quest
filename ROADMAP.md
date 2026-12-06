# Karura Quest: Architecture & Roadmap (v1.7)

## Layout
```
server.js                 HTTP + SQLite (node:sqlite) API: check-ins, trail whispers, ranger resolution, /healthz
realtime/rooms.js         Pure Trail Party logic: 4-letter codes, rooms, validation, rate limit
realtime/tag.js           Tag game state machine
realtime/index.js         Socket.io wiring + wire protocol
moderation-filter.js      Trail note moderation filter
public/
  index.html              SPA shell: Splash, Map HUD, Trail Party, Trail Log, Explorer's Passport, <dialog> modals
  styles.css              Deep Forest & Warm Sand palette, safe-area layout, passport stamps, reduced-motion support
  app.js                  Smooth vector Canvas map, route recommender, ICE/SOS dialog, offline sync, postcard capture
  karura-markers.json     13 POIs (including Secret 2nd Waterfall J15), 4 main loops, 5 Panya shortcuts
  service-worker.js       Offline PWA cache (karura-quest-v16)
  js/                     Modular helpers (vector-nav.js, steps.js, geo.js, photo.js, session.js, etc.)
  js/trail-utils.js       Pure helpers: presence check, recommender, ICE storage, pace/duration, BPM estimate
  js/walk-session.js      Walk stopwatch: start/pause/resume/end, distance, steps, pace
test/                     Unit & SQLite API tests (node --test)
```

## Completed (v1.0 – v1.6)
- **Smooth Vector Trail Map & Snap-to-Line GPS:** Continuous quadratic bezier trail network with GPS snapping, color-coded routes, 5 *Panya* shortcuts, smartly offset POI labels, and Secret 2nd Waterfall (J15).
- **Offline-First PWA & SQLite Persistence:** Service worker caching, offline trail note queue ("Tucked in pack"), and `node:sqlite` storage for check-ins and trail whispers.
- **Wildlife Pins & Trail Whispers:** One-tap animal sighting pins (`🐒`, `🦌`, `🦅`, `⚠️`) rendered directly onto junction markers.
- **Smart Trail Recommender (💡):** 3-question modal that recommends and highlights the best loop or Panya path.
- **Local-Only ICE Safety & 6 PM EAT Sunset Alert:** Privacy-first emergency contact stored strictly in `localStorage`, plus quick Call/Nearest Exit dialog.
- **Explorer's Passport & Eco Postcards:** 7 collectible Karura Passport stamps and camera filter finisher postcards.
- **Trail Party & KFS Gate Calculator:** Real-time 4-letter room codes, regroup pings, and gate/bike fee estimator.

## v1.7 (this release)
- **Presence:** GPS decides Preview vs In Karura. Stamps, check-ins, steps and walk stats only count on site (`?demo=1` overrides for testing).
- **Walk card:** Start / Pause / Finish with time, km, steps, pace and estimated BPM; walked path drawn on the map.
- **Party stats:** members share `{km, steps, bpm, walking}` through `pos`, validated server-side by `cleanStats`.
- **Map:** GPS box refitted to the surveyed junctions; GPS jitter filter; dot no longer moves on taps while live; camera keeps your dot above the walk card.
- **UI:** calmer field-guide style (no glows or button lips), one top bar, one walk card, quick note chips, redesigned note cards, first-visit guide.

## Upcoming / Post-Launch
- **On-site GPS Calibration:** Fine-tune `GPS_BBOX` and marker coordinates against real-world walks in Karura Forest.
- **Persistent Disk on Cloud Host:** Attach a mounted volume for `SQLITE_PATH` in production so trail whispers survive server restarts.
- **KFS Ranger Dashboard & M-Pesa Gate Pass:** Token-protected trail health summary and optional Daraja STK Push integration.

## Deployment Notes
- **Node.js 22.5+** is required (`node:sqlite`).
- **HTTPS is required** in production for `navigator.geolocation`, camera capture, and service worker offline caching.
- **WebSockets:** Reverse proxy must forward `Upgrade` / `Connection` headers for Socket.io Trail Party rooms.
