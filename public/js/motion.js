/**
 * motion.js — small, reusable interaction polish for Karura Quest.
 *
 *   initHoldToConfirm(btn)       press-and-hold a button to confirm a risky action
 *   runButtonProgress(btn)       turn a button into a progress bar while it works
 *   initSlidingNav()/updateNavIndicator()   the bottom-nav highlight glides between tabs
 *   initSquash()                 toggles squash and stretch when pressed
 *   initOriginAwareDialogs()     pop-ups grow out of the button you tapped
 *   showSkeletons(container, n)  grey shimmer cards while content loads
 *
 * Everything respects "reduce motion" (the CSS turns animation off) and keeps working
 * with a keyboard or screen reader: a normal Enter/Space press confirms straight away.
 */

/**
 * Press and hold to confirm. A quick tap shows a hint instead of running the action.
 * Keyboard and screen-reader activation (click with detail 0) confirms immediately.
 */
export function initHoldToConfirm(btn, { holdMs = 650, hint = "Press and hold to confirm", onHint } = {}) {
  if (!btn || btn.dataset.holdInit) return;
  btn.dataset.holdInit = "1";
  btn.classList.add("kq-fill", "kq-hold");

  let raf = 0;
  let start = 0;
  let active = false;

  const reset = () => {
    cancelAnimationFrame(raf);
    active = false;
    btn.style.setProperty("--fill", "0");
    btn.classList.remove("is-holding");
  };

  const tick = (t) => {
    if (!active) return;
    const p = Math.min(1, (t - start) / holdMs);
    btn.style.setProperty("--fill", String(p));
    if (p >= 1) {
      btn.dataset.holdSwallow = "1"; // the finger-up click that follows must not run it twice
      try { navigator.vibrate?.(35); } catch { /* unsupported */ }
      reset();
      btn.click(); // detail 0, so the guard below lets it through
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  btn.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || btn.disabled) return;
    delete btn.dataset.holdSwallow;
    active = true;
    start = performance.now();
    btn.classList.add("is-holding");
    raf = requestAnimationFrame(tick);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) =>
    btn.addEventListener(ev, () => {
      if (active) reset();
    }),
  );
  btn.addEventListener("contextmenu", (e) => e.preventDefault());

  btn.addEventListener(
    "click",
    (e) => {
      if (e.detail === 0) return; // keyboard, screen reader, or our own completed hold
      e.preventDefault();
      e.stopImmediatePropagation();
      if (btn.dataset.holdSwallow) {
        delete btn.dataset.holdSwallow;
        return;
      }
      onHint?.(hint);
    },
    true,
  );
}

/**
 * Turns a button into a progress bar while work happens, then shows the result.
 * The label is the element with [data-btn-label], or the button's last <span>.
 * @returns {{ success: (text?: string) => void, fail: (text?: string) => void }}
 */
export function runButtonProgress(btn, { busy = "Working…", done = "Done", failed = "Try again" } = {}) {
  if (!btn) return { success() {}, fail() {} };
  const label = btn.querySelector("[data-btn-label]") || btn.querySelector("span:last-child");
  const original = label ? label.textContent : "";

  btn.classList.add("kq-fill", "kq-fill-slow", "is-busy");
  btn.setAttribute("aria-busy", "true");
  btn.style.setProperty("--fill", "0.06");
  requestAnimationFrame(() => btn.style.setProperty("--fill", "0.82")); // creeps while we wait
  if (label) label.textContent = busy;

  const finish = (text, ok) => {
    btn.classList.remove("kq-fill-slow");
    btn.classList.add("kq-fill-smooth", ok ? "is-done" : "is-failed");
    btn.style.setProperty("--fill", ok ? "1" : "0");
    btn.removeAttribute("aria-busy");
    if (label) label.textContent = text;
    window.setTimeout(() => {
      btn.classList.remove("is-busy", "is-done", "is-failed", "kq-fill-smooth", "kq-fill");
      btn.style.removeProperty("--fill");
      if (label) label.textContent = original;
    }, ok ? 1100 : 1500);
  };

  return {
    success: (text = done) => finish(text, true),
    fail: (text = failed) => finish(text, false),
  };
}

/** Moves the glide highlight under the active bottom-nav tab. Safe to call any time. */
export function updateNavIndicator() {
  const nav = document.getElementById("bottom-nav");
  const ind = nav?.querySelector(".nav-indicator");
  const active = nav?.querySelector(".nav-tab-active");
  if (!nav || !ind || !active || !active.offsetWidth) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.height = `${active.offsetHeight}px`;
  ind.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  if (!ind.dataset.ready) {
    requestAnimationFrame(() => {
      ind.dataset.ready = "1"; // only animate after the first placement
    });
  }
}

export function initSlidingNav() {
  const nav = document.getElementById("bottom-nav");
  if (!nav) return;
  updateNavIndicator();
  window.addEventListener("resize", updateNavIndicator);
  document.fonts?.ready?.then(updateNavIndicator).catch(() => {});
  if (typeof ResizeObserver === "function") new ResizeObserver(updateNavIndicator).observe(nav);
}

/** Toggle buttons (anything with aria-pressed) squash and spring back when pressed. */
export function initSquash() {
  document.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target.closest("[aria-pressed]") : null;
    if (!t) return;
    t.classList.remove("kq-squash");
    void t.offsetWidth; // restart the animation
    t.classList.add("kq-squash");
    t.addEventListener("animationend", () => t.classList.remove("kq-squash"), { once: true });
  });
}

/** Pop-ups scale out from the spot you tapped instead of appearing from nowhere. */
export function initOriginAwareDialogs() {
  let last = null;
  document.addEventListener(
    "pointerdown",
    (e) => {
      last = { x: e.clientX, y: e.clientY };
    },
    true,
  );
  document.addEventListener(
    "click",
    (e) => {
      if (e.detail !== 0 || !(e.target instanceof Element)) return;
      const r = e.target.getBoundingClientRect();
      last = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    true,
  );
  document.querySelectorAll("dialog.kq-native-dialog").forEach((d) => {
    new MutationObserver(() => {
      if (!d.open || !last) return;
      const card = d.firstElementChild;
      if (!(card instanceof HTMLElement)) return;
      const r = card.getBoundingClientRect();
      const clamp = (v, max) => Math.round(Math.min(Math.max(v, 0), max));
      card.style.setProperty("--ox", `${clamp(last.x - r.left, r.width)}px`);
      card.style.setProperty("--oy", `${clamp(last.y - r.top, r.height)}px`);
    }).observe(d, { attributes: true, attributeFilter: ["open"] });
  });
}

/** Shimmering placeholder cards. Remove them with container.querySelectorAll(".kq-skeleton"). */
export function showSkeletons(container, count = 3) {
  if (!container) return;
  for (let i = 0; i < count; i += 1) {
    const card = document.createElement("div");
    card.className = "kq-skeleton flex gap-3 rounded-2xl p-3.5";
    card.setAttribute("aria-hidden", "true");
    card.innerHTML =
      '<div class="kq-skel-block w-10 h-10 rounded-xl shrink-0"></div>' +
      '<div class="flex-1 space-y-2 pt-1"><div class="kq-skel-block h-3 w-2/5 rounded-full"></div>' +
      '<div class="kq-skel-block h-3 w-full rounded-full"></div><div class="kq-skel-block h-3 w-3/4 rounded-full"></div></div>';
    container.appendChild(card);
  }
}

export function clearSkeletons(container) {
  container?.querySelectorAll(".kq-skeleton").forEach((el) => el.remove());
}

