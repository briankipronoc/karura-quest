import { state, on, emit } from "./state.js";
import { $, h } from "./dom.js";
import { COPY } from "./config.js";
import * as lobby from "./lobby.js";
import { rename } from "./session.js";

const GPS_TEXT = {
  off: "Location is off.",
  searching: "Finding you…",
  on: "Blue dot is live.",
  weak: "Weak signal. Hang on.",
  outside: COPY.gpsOutside,
  denied: "Location is blocked. Allow it in your browser settings.",
  unsupported: "This device has no GPS.",
  unavailable: "Can't get a fix right now.",
  timeout: "Can't find you. Try a clearer patch of sky.",
};
const NET_TEXT = { online: "Online", reconnecting: "Reconnecting…", unavailable: COPY.netOff };

/** Squad + GPS panel. Pure DOM glue: all state lives in state.js, all I/O in net/locator/lobby. */
export function initSquad({ net, locator, signal }) {
  const o = { signal };
  const el = {
    name: $("squadName"), net: $("squadNet"), create: $("btnCreate"), joinForm: $("joinForm"), code: $("joinCode"),
    nfcJoin: $("btnNfcJoin"), nfcWrite: $("btnNfcWrite"), invite: $("btnInvite"), leave: $("btnLeave"),
    roomBox: $("roomBox"), roomCode: $("roomCode"), peers: $("peerList"), lobby: $("lobbyIdle"),
    gps: $("btnGps"), gpsFollow: $("gpsFollow"), gpsStatus: $("gpsStatus"), reroll: $("btnReroll"),
  };
  const emitToast = (m) => emit("toast", m);

  el.name.textContent = state.self.name;
  const nfc = lobby.nfcSupported();
  el.nfcJoin.hidden = !nfc;
  el.nfcWrite.hidden = true; // shown only while in a squad

  // Name re-roll (applies to the next connection; reload to re-announce).
  el.reroll.addEventListener("click", () => {
    state.self.name = rename().name;
    el.name.textContent = state.self.name;
    emitToast("New name. Reload to show it to your squad.");
  }, o);

  // Squad state → DOM
  const renderRoom = () => {
    const inRoom = !!state.room;
    el.lobby.hidden = inRoom;
    el.roomBox.hidden = !inRoom;
    el.nfcWrite.hidden = !(inRoom && nfc);
    el.roomCode.textContent = state.room ?? "";
  };
  const renderPeers = () => {
    const frag = document.createDocumentFragment();
    for (const p of state.peers.values()) {
      const dot = h("i", { class: "peer-dot" });
      dot.style.background = p.color;
      frag.append(h("li", {}, dot, h("span", { text: p.name })));
    }
    if (!state.peers.size && state.room) frag.append(h("li", { class: "muted", text: "Waiting for friends…" }));
    el.peers.replaceChildren(frag);
  };
  on("room", renderRoom, signal);
  on("room", renderPeers, signal);
  on("peers", renderPeers, signal);
  on("net:status", ({ state: s }) => {
    el.net.textContent = NET_TEXT[s] ?? "";
    el.net.dataset.state = s;
    if (s === "unavailable") for (const b of [el.create, el.code, el.joinForm.querySelector("button")]) b.disabled = true;
  }, signal);

  const enter = async (promise) => {
    const r = await promise;
    if (!r.ok) return emitToast(r.error);
    lobby.clearRoomFromLocation();
    emitToast(COPY.joined + r.code);
  };
  el.create.addEventListener("click", () => enter(net.createRoom()), o);
  el.joinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = lobby.parseRoom(el.code.value);
    if (!code) return emitToast("Codes are 4 letters.");
    el.code.value = "";
    enter(net.joinRoom(code));
  }, o);
  el.code.addEventListener("input", () => { el.code.value = el.code.value.replace(/[^a-z]/gi, "").toUpperCase(); }, o);
  el.leave.addEventListener("click", async () => { await net.leave(); emitToast(COPY.left); }, o);

  el.invite.addEventListener("click", async () => {
    if (!state.room) return;
    const url = lobby.inviteUrl(state.room);
    if (navigator.share) { try { await navigator.share({ title: "Join my Karura squad", text: `Squad code ${state.room}`, url }); } catch { /* dismissed */ } return; }
    try { await navigator.clipboard.writeText(url); emitToast(COPY.inviteCopied); } catch { /* blocked */ }
  }, o);

  // NFC. Each action gets its own AbortController, aborted on re-tap or teardown.
  let nfcAc = null;
  const nfcStop = () => { nfcAc?.abort(); nfcAc = null; el.nfcJoin.classList.remove("on"); };
  signal.addEventListener("abort", nfcStop, { once: true });

  el.nfcJoin.addEventListener("click", async () => {
    if (nfcAc) return nfcStop();
    nfcAc = new AbortController();
    try {
      await lobby.scanTag((code) => { nfcStop(); enter(net.joinRoom(code)); }, nfcAc.signal);
      el.nfcJoin.classList.add("on");
      emitToast("Hold your phone to the tag.");
    } catch { nfcStop(); emitToast(COPY.nfcFail); }
  }, o);

  el.nfcWrite.addEventListener("click", async () => {
    nfcStop();
    nfcAc = new AbortController();
    const ac = nfcAc;
    emitToast("Hold your phone to a blank tag.");
    try { await lobby.writeTag(state.room, ac.signal); emitToast(COPY.nfcWritten); }
    catch { if (!ac.signal.aborted) emitToast(COPY.nfcFail); }
    finally { if (nfcAc === ac) nfcAc = null; }
  }, o);

  // GPS
  on("gps:status", ({ state: s, msg }) => {
    el.gpsStatus.textContent = msg || GPS_TEXT[s] || "";
    const live = s === "searching" || s === "on" || s === "weak" || s === "outside";
    el.gps.setAttribute("aria-pressed", String(live));
    el.gps.classList.toggle("on", live);
    el.gps.textContent = live ? "📍 Hide my dot" : "📍 Show me on the map";
    el.gpsFollow.disabled = !live;
  }, signal);
  el.gps.addEventListener("click", () => (locator.active ? locator.stop() : locator.start()), o);
  el.gpsFollow.addEventListener("change", () => locator.setFollow(el.gpsFollow.checked), o);

  renderRoom();
  renderPeers();
}
