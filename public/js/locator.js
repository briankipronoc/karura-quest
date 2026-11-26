import { state, emit } from "./state.js";
import { latLngToGrid, createSmoother, watchGps } from "./geo.js";
import { nearestWalkable } from "./world.js";
import { placePlayer } from "./game.js";

const MAX_ACCURACY_M = 100;

/**
 * GPS controller: start/stop the watch, publish the blue dot to state.gps, and (optionally)
 * move the avatar to the walkable tile nearest to the user. Follow mode needs two
 * consecutive fixes on the same tile before moving, which stops edge flicker.
 */
export function createLocator(signal) {
  const smoother = createSmoother();
  let stopWatch = null;
  let follow = false;
  let candidate = "";

  const status = (s, msg = "") => emit("gps:status", { state: s, msg });

  const onFix = ({ coords }) => {
    if (coords.accuracy > MAX_ACCURACY_M) return status("weak", "Weak signal. Hang on.");
    const g = latLngToGrid(coords.latitude, coords.longitude);
    if (!g.inside) {
      state.gps = null;
      emit("dirty");
      return status("outside");
    }
    const s = smoother.push(g.x, g.y);
    state.gps = { x: s.x, y: s.y, acc: coords.accuracy };
    emit("dirty");
    status("on");
    if (!follow) return;
    const tile = nearestWalkable(state.grid, Math.floor(s.x), Math.floor(s.y));
    if (!tile) return;
    const key = tile.x + "," + tile.y;
    if (key === candidate) placePlayer(tile.x, tile.y);
    candidate = key;
  };

  const stop = () => {
    stopWatch?.();
    stopWatch = null;
    smoother.reset();
    candidate = "";
    state.gps = null;
    emit("dirty");
    status("off");
  };

  signal?.addEventListener("abort", () => { stopWatch?.(); stopWatch = null; }, { once: true });

  return {
    start() {
      if (stopWatch) return;
      status("searching");
      stopWatch = watchGps({
        onFix,
        signal,
        onError: ({ code, message }) => {
          if (code === "denied" || code === "unsupported") { stopWatch = null; state.gps = null; emit("dirty"); }
          status(code, message);
        },
      });
    },
    stop,
    setFollow(on) { follow = on; candidate = ""; },
    get active() { return stopWatch !== null; },
  };
}

