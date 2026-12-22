# 🌿 Karura Quest — Trail Companion for Karura Forest

**Karura Quest** is a phone-first web app for walking, running and cycling in **Karura Forest, Nairobi**. Open it in your browser, add it to your home screen, and it keeps working under the trees when signal drops.

---

## ✨ What it does

- **Knows when you're really there.** At home the app is in **Preview**: plan routes, check fees, read notes. Once your GPS puts you inside Karura the top chip turns green (**In Karura**) and your dot follows you on the trail.
- **Honest stamps (0 / 9).** Your Explorer's Passport has **9 postage-style stamps** (including **Group Walk**, which unlocks only when a real friend joins your room, and **Karura Regular** for 3 walks in a week). Every stamp saves its collected date, and once all 9 are collected the grid tucks into the **Wangari Maathai Seal** (tap to expand anytime). You can't earn them by tapping the map from your sofa.
- **Activity tracking (Walk, Run, or Bike Ride).** Labels adapt dynamically (**Start walk**, **Start run**, **Start bike ride**) and track **time, distance (km), steps, pace (min/km)**, **estimated heart rate**, **calories (kcal)**, and **elevation climb (↑ m)**. Pause and resume any time; screen Wake Lock + auto GPS refresh keep tracking alive even when your screen locks in your pocket.
- **Turn-by-turn prompts & haptics.** When navigating to a junction, see the next landmark ahead and feel a gentle buzz when you arrive or unlock a stamp.
- **Live active explorers counter.** When other explorers are online, see how many are active (and how many are physically inside Karura right now). Stays hidden when you're solo.
- **Auto-login on your phone.** Lock your explorer name with the padlock once, and next time you open the app on the same device it welcomes you straight into the map (with the live forest map frosted behind setup).
- **Walk history, trail counts & milestones.** Finished walks save locally with weekly km, per-trail counts, and celebratory milestones right inside **Log → Your recent walks**.
- **Automatic Light / Dark Theme:** Automatically follows your phone's system theme, and you can switch manually in **Passport** along with **Big text** and **Voice cues**.
- **Rich Trail Map:** Shows the Karura & Ruaka rivers, Junction 12 contour rings, perimeter road lines (`LIMURU RD`, `SIGIRIA / PEPONI RD`, `KIAMBU RD`), all 4 gates (`J1`, `J24`, `J32` on the western trail/road), live hazard highlights, compass cone, custom pins (`📌`), and tap-any-trail highlighting.
- **GPX Route Export & Souvenir Share Card:** Download your finished trail as `.gpx` for Strava/Garmin or share a 2× resolution Karura Explorer PNG stamp card.
- **Your path drawn as you go.** A glowing trail shows the route you've actually walked this trip.
- **Trail map.** The 5 km Waterfall, 10 km Run, 15 km Loop and 12 km Bike trails, plus 5 hidden *Panya* shortcuts and the **Secret 2nd Waterfall (J15)**.
- **Pick a trail (💡).** Answer 3 quick questions (who, vibe, time) and the best route is highlighted.
- **Walk together.** Share a unique 4-letter code in **Party**. Everyone sees each other on the map with distance, steps, one-tap pings (**Regroup**, **Waterfall**, **Gate A**), and a **Find everyone** button.
- **Trail Whispers (6h live).** Tag wildlife (🐒 🦌 🦅) or hazards (⚠️), tap quick chips (Muddy, Clear, Fallen tree…), react with **❤️ 👍 😮 😂**, and toggle **My notes** to review whispers you posted. Notes expire automatically after 6 hours; offline notes wait in your pack and sync when signal returns.
- **Safety.** Save an emergency (ICE) number in **Passport** or the red **SOS** button—it never leaves your phone. The red button gives you Call ICE, Call Rangers, and nearest exit routing, plus an 18:00 EAT sunset alert.
- **Gate fees and bike hire.** Work out your KFS entry total before you get to the gate.
- **Ranger Desk (`/ranger`).** PIN-protected hazard moderation (`1999` by default or `RANGER_PIN`) plus an **On-site GPS Calibration** pin recorder for mapping real-world junctions in Karura.
- **Installable Offline PWA.** Custom home-screen icons (192px, 512px, 180px iOS, maskable) and store-ready mobile/desktop screenshots, plus offline inline SVG icons so every button renders cleanly without signal.

---

## 🥾 How to use it

### Before you go
1. Open the link on your phone (Safari on iPhone, Chrome on Android).
2. Keep or reroll your explorer name and tap the padlock to save it.
3. Pick **Walk**, **Run**, or **Ride**, choose **Solo Walk** or **Trail Party**, then tap **Open Trail Map**.
4. *(Optional)* Save an emergency (ICE) contact in **Passport → Change Explorer Name or ICE Contact** or via the red **SOS** button—it stays strictly on your phone.
5. Allow **Location** when asked, then **Add to Home Screen** so it works offline.

### At Karura
1. Wait for the top chip to say **In Karura** (a few seconds once you're near a gate).
2. Tap **Start walk**. Allow **Motion** on iPhone for the most accurate steps.
3. Tap any junction for shade, gradient, benches and directions.
4. Walk up to landmarks to collect stamps. Post a note in **Log** if you spot something.
5. Tap **Finish** when you're done to see your summary and make a photo postcard.

### Walking with friends
1. Open **Party**, enter a code like `KARU` and tap **Join room**, or share the invite link.
2. Everyone in the room appears on the map with their distance and steps.
3. Use the one-tap pings (**Regroup**, **Waterfall**, **Gate A**) to meet up.

---

## ❓ FAQs

**I opened the app at home and nothing unlocked. Is it broken?**
No, that's on purpose. At home you're in Preview. Stamps, steps and walk stats only count when you're physically in Karura.

**How does it know I'm in Karura?**
It compares your GPS position with the surveyed junctions. Within about 900 m of the forest it switches to **In Karura**.

**Does it work without signal in the forest?**
Yes, once you've opened it (best after **Add to Home Screen**). The map, walk tracking, stamps and your ICE number all work offline. Notes are saved and sent later.

**Is the heart rate real?**
It's an **estimate** from your walking pace, not a measurement. Phones don't let websites read smartwatch sensors. Treat it as a rough guide only.

**How are steps counted?**
From your phone's motion sensor when it's allowed (iPhone asks once). If not, steps are worked out from the distance you walk.

**Why must the link be `https://`?**
Phones only give websites GPS, motion and camera access over secure links. Render, Railway and Fly.io all provide `https://` automatically.

**Is my emergency number shared?**
No. It's stored only in your browser on your phone and never sent to the server.

**Can I try live tracking without going to Karura?**
Add `?demo=1` to the link (e.g. `https://your-app.onrender.com/?demo=1`). Demo mode lets you tap-walk and see stats. Use it for testing only.

**What time do the gates close?**
6:00 PM (EAT). The app shows a warning with a **Nearest exit** button in the late afternoon.

---

## 🚀 Run locally & deploy

### On your computer
- Needs **Node.js 22.5+** (uses the built-in `node:sqlite`).
- `npm install`, then `npm start` and open http://localhost:3000
- Run full test suite (`node --test` + moderation check):
  `npm test`

### Render & Optional Firebase Firestore Persistence
The repo includes `render.yaml`. Connect the GitHub repo on [Render](https://render.com) as a Blueprint or Web Service. Every push to `main` redeploys automatically. Health check: `/healthz`.

> On Render's free plan, SQLite resets when an instance restarts. To keep daily check-ins, 6h Trail Whispers, reactions, and Ranger hazard resolutions across restarts **for free**, add a `FIREBASE_SERVICE_ACCOUNT` environment variable (your Firebase service-account JSON). Karura Quest will automatically switch `/healthz` to `sqlite+firestore` and hydrate/sync without extra setup, or you can attach a Render Persistent Disk and set `SQLITE_PATH`.
