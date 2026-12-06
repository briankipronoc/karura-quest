/**
 * walk-session.js — one walk: a stopwatch plus distance and steps that only count
 * while the walk is running. Pure logic, no DOM, so it is easy to test.
 *
 * States: idle -> active <-> paused -> ended. `start()` always begins a fresh walk.
 */
export function createWalkSession({ now = () => Date.now() } = {}) {
  let state = "idle";
  let accMs = 0;
  let resumedAt = 0;
  let startedAt = 0;
  let meters = 0;
  let steps = 0;
  let baseline = 0;
  let lastTotal = 0;

  const elapsedMs = () => accMs + (state === "active" ? now() - resumedAt : 0);

  return {
    get state() { return state; },
    get meters() { return meters; },
    get steps() { return steps; },
    get startedAt() { return startedAt; },
    elapsedMs,

    /** Begin a fresh walk. `totalSteps` is the step counter's running total right now. */
    start(totalSteps = 0) {
      state = "active";
      startedAt = now();
      resumedAt = startedAt;
      accMs = 0;
      meters = 0;
      steps = 0;
      baseline = totalSteps;
      lastTotal = totalSteps;
    },

    pause() {
      if (state !== "active") return;
      accMs += now() - resumedAt;
      state = "paused";
    },

    resume() {
      if (state !== "paused") return;
      baseline = lastTotal - steps; // steps taken while paused are not counted
      resumedAt = now();
      state = "active";
    },

    /** Stop the walk and return its summary. Safe to call twice. */
    end() {
      if (state === "active") accMs += now() - resumedAt;
      if (state === "active" || state === "paused") state = "ended";
      return this.summary();
    },

    reset() {
      state = "idle";
      accMs = 0;
      meters = 0;
      steps = 0;
    },

    addMeters(m) {
      if (state === "active" && Number.isFinite(m) && m > 0) meters += m;
    },

    /** Feed the step counter's running total. Only counts while active. */
    syncSteps(total) {
      if (!Number.isFinite(total)) return;
      lastTotal = total;
      if (state === "active") steps = Math.max(0, total - baseline);
    },

    /** Seconds per km, or null until there is enough distance to mean something. */
    paceSecPerKm() {
      if (meters < 50) return null;
      return elapsedMs() / 1000 / (meters / 1000);
    },

    summary() {
      return {
        state,
        elapsedMs: elapsedMs(),
        meters,
        km: meters / 1000,
        steps,
        paceSecPerKm: this.paceSecPerKm(),
      };
    },
  };
}

