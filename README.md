# 🌿 Karura Quest — Trail Companion for Karura Forest

**Karura Quest** is a phone-first web app for walking, running and cycling in **Karura Forest, Nairobi**. Open it in your browser, add it to your home screen, and it keeps working under the trees when signal drops.

---

## ✨ What it does

- **Knows when you're really there.** At home the app is in **Preview**: plan routes, check fees, read notes. Once your GPS puts you inside Karura the top chip turns green (**In Karura**) and your dot follows you on the trail.
- **Honest stamps.** Your Explorer's Passport starts at **0 / 8**. A stamp unlocks only when you walk up to that landmark (with the collected date saved on every stamp). You can't earn them by tapping the map from your sofa.
- **Walk tracking.** Tap **Start walk** and the bottom card shows **time, distance (km), steps, pace (min/km)**, **estimated heart rate**, **calories (kcal)**, and **elevation climb (↑ m)**. Pause and resume any time; tap **Finish** for your summary card. Stats only count while a walk is running, and screen wake-lock keeps tracking alive while you walk.
- **Turn-by-turn prompts & haptics.** When navigating to a junction, see the next landmark ahead and feel a gentle buzz when you arrive or unlock a stamp.
- **Walk, Run, or Ride mode.** Pick what you're doing today on the welcome screen or tap the activity pill on the map—plus GPS speed automatically detects if you're running or cycling.
- **Live active explorers counter.** See the real number of people currently using the app (and how many are physically inside Karura right now).
- **Auto-login on your phone.** Lock your explorer name with the padlock once, and next time you open the app on the same device it welcomes you straight into the map.
- **Walk history, trail counts & milestones.** Finished walks are saved on your phone in **Passport → Your recent walks** with weekly km, how many times you've done each trail, and celebratory milestone messages (like hitting 5, 10, or 20 walks!).
- **Automatic Light / Dark Theme:** Automatically matches your phone's system light or dark theme, and you can switch anytime in **Passport** along with **Big text** and **Voice cues**.
- **Rich Trail Map:** Shows the Karura & Ruaka rivers, Junction 12 contour rings, perimeter road labels, live hazard highlights, a live compass heading cone, long-press custom pins (`📌`), and tap-any-trail highlighting.
- **GPX Route Export:** Download your finished walk as a `.gpx` file from **Finish → GPX** to upload to Strava or Garmin.
- **Your path drawn as you go.** A blue line shows the route you've actually walked this trip.
- **Trail map.** The 5 km Waterfall, 10 km Run, 15 km Loop and 12 km Bike trails, plus 5 hidden *Panya* shortcuts and the **Secret 2nd Waterfall (J15)**. One row of colour-coded chips filters them.
- **Pick a trail.** Answer 3 quick questions (who, vibe, time) and the best route is highlighted.
- **Walk together.** Share a 4-letter code in **Party**. Everyone sees each other on the map, plus each person's distance, steps, whether they're walking right now, a **Find everyone** zoom button, and a distance alert if someone falls >400 m behind.
- **Notes for the next walker.** Tag wildlife (🐒 🦌 🦅) or hazards (⚠️), tap quick conditions (Muddy, Clear, Fallen tree…), and post. In the forest the note is pinned to the junction you're standing at. Offline notes wait in your pack and send when signal returns.
- **Safety.** Save an emergency (ICE) number that never leaves your phone. The red button gives you Call ICE and a route to the nearest exit gate. A sunset banner warns you before the 6:00 PM closing.
- **Gate fees and bike hire.** Work out your KFS entry total before you get to the gate.
- **First-visit guide.** A short 4-step guide shows once; reopen it any time from the **?** button.

---

## 🥾 How to use it

### Before you go
1. Open the link on your phone (Safari on iPhone, Chrome on Android).
2. Keep or reroll your explorer name and tap the padlock to save it.
3. *(Optional)* Add an emergency (ICE) number. It stays on your phone.
4. Pick **Solo walk** or **Trail party**, then **Open trail map**.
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
- Tests:
  `node --test test/v13-features.test.mjs test/walk-session.test.mjs test/sqlite-api.test.js test/geo.test.mjs test/rooms.test.js test/offline-queue.test.mjs`

### Render
The repo includes `render.yaml`. Connect the GitHub repo on [Render](https://render.com) as a Blueprint or Web Service. Every push to `main` redeploys automatically. Health check: `/healthz`.

> On Render's free plan, trail notes are stored on the server's temporary disk and reset when it restarts. Attach a persistent disk and set `SQLITE_PATH` to keep them.
