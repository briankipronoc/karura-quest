import { state, emit } from "./state.js";
import { buildGrid } from "./world.js";
import { updateNear } from "./game.js";
import { Renderer } from "./renderer.js";
import { initInput } from "./input.js";
import { initUI } from "./ui.js";
import { getSession } from "./session.js";
import { createNet } from "./net.js";
import { createLocator } from "./locator.js";
import { initSquad } from "./squad.js";
import { roomFromLocation, clearRoomFromLocation } from "./lobby.js";
import { FEATURES } from "./config.js";
import { initOfflineSync } from "./offline-queue.js";

async function boot() {
  const canvas = document.getElementById("canvas");
  try {
    const res = await fetch("./karura-markers.json");
    if (!res.ok) throw new Error(res.status);
    state.data = await res.json();
  } catch {
    document.getElementById("hud").textContent = "Map failed to load. Refresh to retry.";
    return;
  }
  state.grid = buildGrid(state.data);
  state.self = getSession();
  updateNear();

  const ac = new AbortController();
  const { signal } = ac;
  const renderer = new Renderer(canvas);
  initUI(signal);
  initInput({ canvas, stick: document.getElementById("stick"), thumb: document.getElementById("thumb") }, signal);

  if (FEATURES.multiplayer) {
    const net = createNet({ name: state.self.name, signal });
    const locator = createLocator(signal);
    initSquad({ net, locator, signal });

    const code = roomFromLocation(); // arrived via invite link or NFC tag
    if (code) net.joinRoom(code).then((r) => { clearRoomFromLocation(); if (!r.ok) emit("toast", r.error); });
  } else {
    document.getElementById("squadPanel").remove();
  }

  if (FEATURES.offline) {
    initOfflineSync({
      signal,
      onFlushed: (res) => emit("sync:flushed", res),
    });
  }

  renderer.start();
  addEventListener("pagehide", () => { ac.abort(); renderer.destroy(); }, { once: true });
}
boot();
