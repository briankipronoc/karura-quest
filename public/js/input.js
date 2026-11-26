import { state, emit } from "./state.js";
import { tryMove } from "./game.js";
import { findPath } from "./world.js";
import { STEP_MS, TILE } from "./config.js";

const KEYS = {
  arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
};

/** Keyboard, virtual joystick and tap-to-walk share one stepper. Everything unbinds via `signal`. */
export function initInput({ canvas, stick, thumb }, signal) {
  const o = { signal };
  let dir = null, path = null, timer = 0;

  const stop = () => { clearInterval(timer); timer = 0; };
  const tick = () => {
    if (dir) tryMove(dir[0], dir[1]);
    else if (path?.length) {
      const [x, y] = path.shift();
      if (!tryMove(x - state.player.x, y - state.player.y)) path = null;
    } else stop();
  };
  const run = () => { tick(); if (!timer) timer = setInterval(tick, STEP_MS); };
  const setDir = (d) => { path = null; dir = d; if (d) run(); };
  signal.addEventListener("abort", stop);

  // Keyboard
  const held = [];
  const typing = (e) => e.target.matches?.("input,textarea,select") || document.querySelector("dialog[open]");
  addEventListener("keydown", (e) => {
    if (typing(e) || e.repeat || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (KEYS[k]) {
      e.preventDefault();
      if (!held.includes(k)) held.push(k);
      setDir(KEYS[held.at(-1)]);
    } else if (k === "e" && state.near) emit("open", state.near);
  }, o);
  addEventListener("keyup", (e) => {
    const i = held.indexOf(e.key.toLowerCase());
    if (i < 0) return;
    held.splice(i, 1);
    setDir(held.length ? KEYS[held.at(-1)] : null);
  }, o);
  addEventListener("blur", () => { held.length = 0; setDir(null); }, o);

  // Joystick: dominant-axis, 25% deadzone, thumb clamped to the ring.
  let pid = null;
  const drive = (e) => {
    const r = stick.getBoundingClientRect(), R = r.width / 2;
    const dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
    const d = Math.hypot(dx, dy), lim = R * 0.55, k = d > lim ? lim / d : 1;
    thumb.style.transform = `translate(${dx * k}px,${dy * k}px)`;
    if (d < R * 0.25) return setDir(null);
    const next = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
    if (!dir || dir[0] !== next[0] || dir[1] !== next[1]) setDir(next);
  };
  const release = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    stick.classList.remove("active");
    thumb.style.transform = "";
    setDir(null);
  };
  stick.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    pid = e.pointerId;
    stick.setPointerCapture(pid);
    stick.classList.add("active");
    navigator.vibrate?.(6);
    drive(e);
  }, o);
  stick.addEventListener("pointermove", (e) => e.pointerId === pid && drive(e), o);
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) stick.addEventListener(t, release, o);

  // Tap a marker to open it, tap ground to auto-walk there.
  canvas.addEventListener("click", (e) => {
    const r = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * (canvas.width / TILE));
    const y = Math.floor(((e.clientY - r.top) / r.height) * (canvas.height / TILE));
    const m = state.data.markers.find((k) => k.position.x === x && k.position.y === y);
    if (m) return emit("open", m);
    const p = findPath(state.grid, state.player, { x, y });
    if (p?.length) { dir = null; path = p; run(); }
  }, o);
}

