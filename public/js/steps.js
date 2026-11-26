/**
 * Step counting (v1.3).
 * Physical steps come from DeviceMotionEvent when the phone provides it. If not (denied,
 * desktop, no sensor), GPS distance is converted: steps = metres / 0.762.
 * No window access at import time, so the maths is unit-testable in Node.
 */

export const STRIDE_M = 0.762;

export const metersToSteps = (m) => Math.max(0, m) / STRIDE_M;

export function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Peak detector on acceleration magnitude (m/s^2, gravity included).
 * High-passes gravity, smooths, then triggers on an upward threshold crossing with
 * hysteresis, an adaptive threshold and a minimum interval between steps.
 */
export function createPeakDetector({ minIntervalMs = 280, minAmplitude = 1.1 } = {}) {
  let gravity = null;
  let smooth = 0;
  let env = 0;
  let armed = true;
  let lastStepAt = -Infinity;
  return {
    push(magnitude, tMs) {
      if (!Number.isFinite(magnitude) || !Number.isFinite(tMs)) return false;
      if (gravity === null) gravity = magnitude;
      gravity = gravity * 0.92 + magnitude * 0.08;
      const dyn = magnitude - gravity;
      smooth = smooth * 0.6 + dyn * 0.4;
      env = Math.max(Math.abs(smooth), env * 0.997);
      const threshold = Math.max(minAmplitude, env * 0.55);
      if (smooth < threshold * 0.3) armed = true;
      if (armed && smooth > threshold && tMs - lastStepAt >= minIntervalMs) {
        armed = false;
        lastStepAt = tMs;
        return true;
      }
      return false;
    },
  };
}

const todayKey = () => `kq:steps:${new Date().toISOString().slice(0, 10)}`;

export function createStepCounter({ onChange, storage } = {}) {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  const detector = createPeakDetector();
  let steps = 0;
  let gpsCarry = 0;
  let lastMotionAt = 0;
  let listener = null;

  try {
    const saved = Number(store?.getItem(todayKey()));
    if (Number.isFinite(saved) && saved > 0) steps = Math.floor(saved);
  } catch { /* storage blocked */ }

  const motionLive = (now = Date.now()) => now - lastMotionAt < 3000;
  const source = (now = Date.now()) => (motionLive(now) ? "motion" : steps > 0 ? "gps" : "idle");

  function emit() {
    try { store?.setItem(todayKey(), String(steps)); } catch { /* ignore */ }
    try { onChange?.(steps, source()); } catch { /* UI errors must not break counting */ }
  }

  function add(n) {
    if (n <= 0) return;
    steps += n;
    emit();
  }

  return {
    get steps() { return steps; },
    get source() { return source(); },
    motionLive,

    /** Must be called from a user gesture on iOS. Resolves to true when listening. */
    async startMotion() {
      const DME = globalThis.DeviceMotionEvent;
      if (!DME || typeof globalThis.addEventListener !== "function") return false;
      try {
        if (typeof DME.requestPermission === "function") {
          const res = await DME.requestPermission();
          if (res !== "granted") return false;
        }
      } catch { return false; }
      if (listener) return true;
      listener = (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null || a.y == null || a.z == null) return;
        const now = Date.now();
        lastMotionAt = now;
        if (detector.push(Math.hypot(a.x, a.y, a.z), now)) add(1);
      };
      globalThis.addEventListener("devicemotion", listener, { passive: true });
      return true;
    },

    stopMotion() {
      if (listener) globalThis.removeEventListener?.("devicemotion", listener);
      listener = null;
    },

    /** GPS fallback. Ignored while the motion sensor is actively delivering steps. */
    addGpsMeters(meters, now = Date.now()) {
      if (!Number.isFinite(meters) || meters <= 0 || motionLive(now)) return 0;
      gpsCarry += metersToSteps(meters);
      const whole = Math.floor(gpsCarry);
      if (whole > 0) {
        gpsCarry -= whole;
        add(whole);
      }
      return whole;
    },

    /** Test hook: feed a motion sample directly. */
    _pushSample(magnitude, tMs) {
      lastMotionAt = tMs;
      if (detector.push(magnitude, tMs)) add(1);
    },
  };
}

