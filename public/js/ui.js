import { state, on, visibleMarkers } from "./state.js";
import { TERRAIN, CATEGORY, COPY } from "./config.js";
import { idx } from "./world.js";
import { toggleRoute, setPanya, setPersona, setMode, teleport, select, burst } from "./game.js";
import * as api from "./api.js";

import { $, h } from "./dom.js";

const MAX_NOTES = 30;
const CHECKIN_KEY = "kq:checkin:" + new Date().toISOString().slice(0, 10);

export function initUI(signal) {
  const o = { signal };
  const el = {
    hud: $("hud"), toast: $("toast"), prompt: $("prompt"), spot: $("spot"), spotBody: $("spotBody"),
    share: $("share"), spots: $("spots"), feed: $("feed"), count: $("count"), checkin: $("btnCheckin"),
    form: $("form"), msg: $("msg"), status: $("status"), redact: $("redact"),
  };
  let toastTimer = 0;
  signal.addEventListener("abort", () => clearTimeout(toastTimer));

  const toast = (msg) => {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 1800);
  };

  const hud = () => {
    const { x, y } = state.player;
    el.hud.textContent = `${x},${y} · ${TERRAIN[state.grid[idx(x, y)]]}`;
  };
  on("moved", hud, signal);
  on("bump", toast, signal);
  on("toast", toast, signal);
  hud();

  on("near", (m) => {
    el.prompt.hidden = !m;
    if (m) el.prompt.textContent = `👀 ${m.popup.title}`;
  }, signal);
  el.prompt.addEventListener("click", () => state.near && openSpot(state.near), o);
  on("open", openSpot, signal);

  // Layers, filters, gates, avatars: one delegated listener each.
  $("layers").addEventListener("change", (e) => {
    if (e.target.dataset.route) toggleRoute(e.target.dataset.route, e.target.checked);
    else if (e.target.id === "panya") setPanya(e.target.checked);
  }, o);
  const pick = (id, attr, fn, active) => $(id).addEventListener("click", (e) => {
    const b = e.target.closest(`[${attr}]`);
    if (!b) return;
    fn(b.getAttribute(attr));
    if (active) {
      $(id).querySelectorAll(".on").forEach((n) => { n.classList.remove("on"); n.setAttribute("aria-pressed", "false"); });
      b.classList.add("on");
      b.setAttribute("aria-pressed", "true");
    }
  }, o);
  pick("personas", "data-persona", setPersona, true);
  pick("avatars", "data-avatar", setMode, true);
  pick("gates", "data-gate", (id) => { teleport(id); toast("Zoom!"); });

  const renderSpots = () => {
    const frag = document.createDocumentFragment();
    for (const m of visibleMarkers()) {
      frag.append(h("li", {}, h("button", { type: "button", class: "spot-btn", "data-id": m.id, text: m.popup.title })));
    }
    el.spots.replaceChildren(frag);
  };
  on("persona", renderSpots, signal);
  el.spots.addEventListener("click", (e) => {
    const m = state.data.markers.find((k) => k.id === e.target.dataset.id);
    if (m) openSpot(m);
  }, o);
  renderSpots();

  // Spot dialog
  function openSpot(m) {
    const a = m.accessibility || {};
    const chips = [
      a.wheelchairAccessible ? "♿ Step-free" : "🥾 Sturdy shoes",
      a.canopyShadePercent != null && `🌿 ${a.canopyShadePercent}% shade`,
      a.maxGradientPercent != null && `📐 ${a.maxGradientPercent}% max slope`,
      a.hasSeating && "🪑 Bench",
    ].filter(Boolean);
    const q = m.popup.triviaQuestion;
    el.spotBody.replaceChildren(
      h("p", { class: "eyebrow", text: CATEGORY[m.category] + (m.junctionNumber ? ` · J${m.junctionNumber}` : "") }),
      h("h2", { id: "spotTitle", text: m.popup.title }),
      h("p", { text: m.popup.summary }),
      h("div", { class: "chips" }, ...chips.map((c) => h("span", { class: "chip", text: c }))),
      h("ul", { class: "tips" }, ...(m.popup.tips || []).map((t) => h("li", { text: t }))),
      ...(q ? [h("section", { class: "quiz" },
        h("h3", { text: "Quick quiz" }),
        h("p", { text: q.question }),
        h("div", { class: "opts" }, ...q.options.map((t, i) => h("button", { type: "button", class: "opt", "data-i": i, text: t }))),
        h("p", { class: "quiz-result", role: "status" }),
      )] : []),
    );
    select(m);
    if (!el.spot.open) el.spot.showModal();
  }
  el.spot.addEventListener("click", (e) => {
    if (e.target === el.spot || e.target.closest("[data-close]")) return el.spot.close();
    const b = e.target.closest(".opt");
    if (!b) return;
    const q = state.selected.popup.triviaQuestion;
    const win = Number(b.dataset.i) === q.correctIndex;
    el.spotBody.querySelectorAll(".opt").forEach((n) => n.classList.remove("win", "miss"));
    b.classList.add(win ? "win" : "miss");
    el.spotBody.querySelector(".quiz-result").textContent = win ? COPY.quizWin + q.funFact : COPY.quizMiss;
    if (win) navigator.vibrate?.([10, 40, 10]);
  }, o);
  el.spot.addEventListener("close", () => { el.spotBody.replaceChildren(); select(null); }, o);

  // Share
  const shareUrl = location.origin + location.pathname;
  async function openShare() {
    if (navigator.share) {
      try { await navigator.share({ title: "Karura Quest", text: COPY.shareText, url: shareUrl }); } catch { /* dismissed */ }
      return;
    }
    const t = encodeURIComponent(COPY.shareText), u = encodeURIComponent(shareUrl);
    $("shWa").href = `https://wa.me/?text=${t}%20${u}`;
    $("shX").href = `https://twitter.com/intent/tweet?text=${t}&url=${u}`;
    $("shFb").href = `https://www.facebook.com/sharer/sharer.php?u=${u}`;
    el.share.showModal();
  }
  $("btnShare").addEventListener("click", openShare, o);
  el.share.addEventListener("click", async (e) => {
    if (e.target === el.share || e.target.closest("[data-close]")) return el.share.close();
    if (e.target.id === "shCopy") {
      try { await navigator.clipboard.writeText(shareUrl); toast(COPY.copied); } catch { /* blocked */ }
      el.share.close();
    }
  }, o);

  // Check-in
  const markDone = () => { el.checkin.classList.add("done"); el.checkin.textContent = "✅ You're on the board"; el.checkin.disabled = true; };
  if (localStorage.getItem(CHECKIN_KEY)) markDone();
  el.checkin.addEventListener("click", async () => {
    el.checkin.disabled = true;
    try {
      const { count, queued } = await api.checkin();
      if (typeof count === "number") {
        el.count.textContent = count.toLocaleString();
      } else {
        const cur = parseInt(el.count.textContent.replace(/,/g, ""), 10);
        if (!Number.isNaN(cur)) el.count.textContent = (cur + 1).toLocaleString();
      }
      localStorage.setItem(CHECKIN_KEY, "1");
      markDone();
      burst();
      toast(queued ? "Saved offline! We'll sync your check-in at the gate." : COPY.checkedIn);
    } catch {
      el.checkin.disabled = false;
      toast(COPY.checkinFail);
    }
  }, o);

  // Feed
  const fmt = new Intl.DateTimeFormat([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const addNote = (n, top) => {
    const item = h("article", { class: "note" + (n.isCritique ? " crit" : "") },
      h("header", {}, h("span", { text: "🕵️ Anonymous" }), h("time", { datetime: n.timestamp, text: fmt.format(new Date(n.timestamp)) })),
      h("p", { text: n.text }),
      h("div", { class: "tags" }, ...(n.categories || []).map((c) => h("span", { text: "#" + c }))),
    );
    el.feed[top ? "prepend" : "append"](item);
    while (el.feed.children.length > MAX_NOTES) el.feed.lastElementChild.remove();
  };
  el.form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = el.msg.value.trim();
    if (!text) return;
    const btn = el.form.querySelector("button[type=submit]");
    btn.disabled = true;
    el.status.hidden = false;
    try {
      const r = await api.feedback(text, el.redact.checked);
      el.status.className = "status " + (r.ok ? (r.status === "SANITIZED_AND_APPROVED" ? "warn" : "ok") : "bad");
      el.status.textContent = r.reason;
      if (r.ok) { addNote(r.note, true); el.msg.value = ""; }
    } catch {
      el.status.className = "status bad";
      el.status.textContent = COPY.offline;
    } finally { btn.disabled = false; }
  }, o);

  on("sync:flushed", ({ synced, lastCount }) => {
    if (typeof lastCount === "number") el.count.textContent = lastCount.toLocaleString();
    toast(`Synced ${synced} offline item${synced === 1 ? "" : "s"}!`);
  }, signal);

  api.stats().then(({ count, notes }) => {
    el.count.textContent = count.toLocaleString();
    notes.forEach((n) => addNote(n, false));
  }).catch(() => { el.count.textContent = "–"; });
}

