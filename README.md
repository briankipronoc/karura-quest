# 🌿 Karura Quest — Trail Companion & Offline Forest Map

**Karura Quest** is a fast, mobile-first web app built for walking, running, and cycling in **Karura Forest (Nairobi, Kenya)**. It works right in your phone's browser—even deep under the forest canopy when mobile signal drops.

---

## ✨ What It Does

- **Smooth Vector Trail Map:** See the **15 km Walking Loop**, **5 km Waterfall Loop**, **10 km Running Track**, **12 km Cycling Trail**, and all **5 hidden *Panya* shortcuts** (including the **Secret 2nd Waterfall** at J15).
- **Live GPS Blue Dot & Tap-to-Walk:** Automatically snaps your GPS position smoothly onto the nearest trail curve, or lets you tap any landmark to preview walking distance and time.
- **Smart Trail Finder (💡):** Tap the glowing lightbulb on the map, answer 3 quick questions (*Who's walking?*, *What's the vibe?*, *How much time?*), and get an instant trail recommendation highlighted on the map.
- **Wildlife Sightings & Trail Whispers:** Drop notes for fellow explorers and tag wildlife (**🐒 Monkey**, **🦌 Duiker**, **🦅 Eagle**) or trail hazards (**⚠️**) directly onto map junctions. Works offline and syncs automatically when signal returns.
- **Trail Party (4-Letter Room Codes):** Walk with friends or family! Share a 4-letter code (like `KARU`) or invite link to see each other on the map and send one-tap regroup pings (*Regroup*, *Waterfall*, *Gate A*).
- **Explorer's Passport & Badges:** Collect all **7 Karura Passport Stamps** as you explore gates, caves, waterfalls, and KFEET.
- **Safety First (ICE & 6 PM Sunset Alert):**
  - Save an **Emergency Contact (ICE)** privately on your phone (never sent to any server).
  - Tap the red **ICE** button anytime to call your contact, call KFS emergency support, or route straight to the **nearest exit gate**.
  - Automatic **EAT Sunset Warning** before the 6:00 PM gate closing time.
- **Gate Entry & Bike Fee Calculator:** Quickly estimate Kenya Forest Service (KFS) entry, parking, and bike rental fees before arriving at the gate.
- **Eco-Themed Finish Postcard:** Capture a photo at the end of your walk with your steps, distance, and trail stamp overlaid for easy sharing.

---

## 🥾 How to Use Karura Quest

### 1. Before You Enter the Forest
1. Open the app on your phone's browser (Chrome on Android or Safari on iPhone).
2. Keep or reroll your Kenyan wildlife explorer name (e.g., *Chebet the Ndovu*), and tap the **padlock** icon to save it on your phone.
3. *(Optional)* Enter an **Emergency Contact (ICE)** phone number—this stays strictly on your phone.
4. Choose **Solo Walk** or **Trail Party**, then tap **Open Trail Map**.
5. **Allow Location (GPS)** when prompted, and tap **Share → Add to Home Screen** (iPhone) or **Install App** (Android) so it works smoothly offline.

### 2. While Walking the Trails
- **Find the Right Loop:** Tap the **💡 Lightbulb** button in the bottom-right corner to get a 3-question trail recommendation, or use the color-coded filter pills at the top (**All Trails**, **Walking 15km**, **Waterfall 5km**, **Running 10km**, **Cycling 12km**, **Panya Shortcuts**, **Benches**).
- **Check Landmarks:** Tap any junction circle on the map to see shade %, gradient, bench availability, tips, and walking ETA.
- **Log Sightings:** Switch to the **Log** tab to share a note or wildlife pin (`🐒`, `🦌`, `🦅`, `⚠️`). If you have no signal, it stays **Tucked in pack** and uploads automatically once you reconnect.
- **Collect Stamps:** Visit key landmarks (or check in near them) to stamp your **Explorer's Passport** in the **Badges** tab.

### 3. Safety & Finishing Up
- **Need Help or Running Late?** Tap the red **ICE** button at the top right to call your emergency contact or get guided to the nearest exit gate (Gate A, Gate C, or Sigiria Gate).
- **Finish Your Walk:** Tap **Finish Trail** at the bottom of the map to view your distance, steps, stamps earned, and snap a shareable **Karura Explorer Postcard**.

---

## ❓ Frequently Asked Questions (FAQs)

### Does it work without mobile internet inside the forest?
**Yes!** Once you open the app (especially if you add it to your Home Screen), the map, routes, badges, and your ICE contact all work offline. Any trail notes you write offline are safely saved on your phone ("Tucked in pack") and sync automatically when your signal comes back.

### Why do I need an `https://` link instead of `http://`?
Modern phones (iPhone and Android) block GPS location, step sensors, and camera access on unencrypted `http://` sites for security. Hosting the app on Render, Railway, or Fly.io gives you a secure `https://` link automatically.

### Is my Emergency Contact (ICE) phone number shared with anyone?
**No.** Your ICE number is stored strictly inside your own phone's browser storage (`localStorage`). It is never uploaded to the server or shared with other users.

### How does the Step Counter work?
When walking with GPS enabled, Karura Quest converts your trail distance into steps using a standard stride length and also listens to your phone's motion sensor when available.

### How do Trail Party room codes work?
Tap **Party** at the bottom, enter or share a 4-letter code (like `KARU`), and tap **Join Room**. Anyone in the same room code appears on your map in real time while you have mobile data.

### What time do Karura Forest gates close?
Gates close at **6:00 PM (18:00 EAT)**. Karura Quest displays a sunset alert banner in the late afternoon with a one-tap **Nearest Exit** button.

---

## 🚀 Running Locally & Hosting on Render

### Run on Your Computer
- Requires **Node.js 22.5+** (uses built-in `node:sqlite`).
- Install dependencies: `npm install`
- Start the server: `npm start`
- Run the core test suite:
  `node --test test/v13-features.test.mjs test/sqlite-api.test.js test/geo.test.mjs test/rooms.test.js test/offline-queue.test.mjs`

### Deploy to Render (1-Click Blueprint)
This repo includes `render.yaml` configured for Node.js:
1. Push this repo to GitHub.
2. On [Render](https://render.com), choose **New → Web Service** (or **Blueprint**), connect your `karura-quest` repo, and deploy.
3. Render uses `npm install --omit=dev` and `npm start`, with `/healthz` as the health check.
