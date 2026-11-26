import { START } from "./config.js";

/** Single mutable store. Mutate through game.js only; listen via `bus`. */
export const state = {
  data: null,
  grid: null,
  player: { x: START.x, y: START.y, rx: START.x, ry: START.y, dir: "down", mode: "hiker" },
  routes: new Set(["route-5km-yellow", "route-10km-blue", "route-cycling-red"]),
  panya: true,
  persona: "all",
  selected: null,
  near: null,
  self: { name: "Explorer" },
  room: null, // squad code or null
  peers: new Map(), // id -> {id,name,x,y,rx,ry,mode,dir,color}
  gps: null, // {x,y,acc} continuous tile coords, only set while inside the forest
  // Fixed pool: no per-burst allocation, nothing to collect.
  particles: Array.from({ length: 40 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, c: "" })),
};

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn, signal) => bus.addEventListener(type, (e) => fn(e.detail), { signal });

export const visibleMarkers = () =>
  state.persona === "all" ? state.data.markers : state.data.markers.filter((m) => m.personas.includes(state.persona));

