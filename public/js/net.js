import { state, emit, on } from "./state.js";
import { NET, PEER_COLORS, COPY } from "./config.js";

const offline = { ok: false, error: COPY.netOff };
const STUB = {
  available: false,
  createRoom: async () => offline,
  joinRoom: async () => offline,
  leave: async () => {},
  destroy() {},
};

/**
 * Socket.io client. The library is loaded by a classic <script> from /socket.io/;
 * if that 404s the game still works solo.
 *
 * Owns: the socket, state.room, state.peers, and outgoing position throttling.
 * Cleanup: destroy() (or aborting `signal`) clears timers, listeners, the socket and the peer map.
 */
export function createNet({ name, signal }) {
  if (typeof globalThis.io !== "function") {
    emit("net:status", { state: "unavailable" });
    return STUB;
  }

  const socket = globalThis.io({ auth: { name }, reconnectionDelayMax: 5000 });
  let colorIdx = 0;
  let sendTimer = 0;
  let lastSent = 0;

  const rpc = (event, payload) =>
    new Promise((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, error: COPY.netOff }), NET.RPC_TIMEOUT_MS);
      socket.emit(event, payload, (res) => { clearTimeout(t); resolve(res ?? { ok: false, error: COPY.netOff }); });
    });

  const me = () => ({ x: state.player.x, y: state.player.y, mode: state.player.mode });

  const addPeer = (p) => {
    if (state.peers.size >= NET.MAX_PEERS) return;
    state.peers.set(p.id, { ...p, rx: p.x, ry: p.y, dir: "down", color: PEER_COLORS[colorIdx++ % PEER_COLORS.length] });
  };
  const setPeers = (list) => { state.peers.clear(); list.forEach(addPeer); emit("peers"); };
  const clearRoom = () => { state.room = null; state.peers.clear(); emit("room"); emit("peers"); };

  const enterRoom = (r) => {
    state.room = r.code;
    setPeers(r.peers);
    emit("room");
    return r;
  };

  // Server events
  socket.on("connect", async () => {
    emit("net:status", { state: "online" });
    if (state.room) { // reconnect: server memory is gone, so rejoin
      const r = await rpc("room:join", { code: state.room, ...me() });
      if (r.ok) enterRoom(r); else { clearRoom(); emit("toast", r.error); }
    }
  });
  socket.on("disconnect", () => emit("net:status", { state: "reconnecting" }));
  socket.on("connect_error", () => emit("net:status", { state: "reconnecting" }));
  socket.on("peer:join", (p) => { addPeer(p); emit("peers"); });
  socket.on("peer:leave", ({ id }) => { state.peers.delete(id); emit("peers"); });
  socket.on("peer:pos", ({ id, x, y, mode }) => {
    const p = state.peers.get(id);
    if (!p) return;
    p.dir = x < p.x ? "left" : x > p.x ? "right" : y < p.y ? "up" : y > p.y ? "down" : p.dir;
    p.x = x; p.y = y; p.mode = mode;
    emit("dirty");
  });

  // Outgoing position: trailing throttle, volatile (stale packets are dropped, not queued).
  const flush = () => {
    sendTimer = 0;
    if (!state.room || !socket.connected) return;
    lastSent = performance.now();
    socket.volatile.emit("pos", me());
  };
  const schedule = () => {
    if (sendTimer || !state.room) return;
    sendTimer = setTimeout(flush, Math.max(0, NET.POS_MIN_MS - (performance.now() - lastSent)));
  };
  on("moved", schedule, signal);
  on("avatar", schedule, signal);

  const api = {
    available: true,
    async createRoom() {
      const r = await rpc("room:create", me());
      return r.ok ? enterRoom(r) : r;
    },
    async joinRoom(code) {
      const r = await rpc("room:join", { code, ...me() });
      return r.ok ? enterRoom(r) : r;
    },
    async leave() {
      if (state.room) await rpc("room:leave");
      clearRoom();
    },
    destroy() {
      clearTimeout(sendTimer);
      socket.removeAllListeners();
      socket.disconnect();
      state.peers.clear();
      state.room = null;
    },
  };
  signal?.addEventListener("abort", api.destroy, { once: true });
  return api;
}

