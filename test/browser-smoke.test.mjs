import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createKaruraServer } = require("../server.js");

const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function getFreePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

test("browser-smoke: local CSS loads and 390x844 phone + 1280x800 desktop views boot with zero JS errors", async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip("Google Chrome not installed on this machine");
    return;
  }

  const server = createKaruraServer({ dbPath: ":memory:" });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const cdpPort = await getFreePort();
  const chromeDir = fs.mkdtempSync(path.join(os.tmpdir(), "kq-smoke-"));

  // Verify local Tailwind CSS and manifest icons/screenshots
  const cssRes = await fetch(`${baseUrl}/tailwind.css`);
  assert.equal(cssRes.status, 200);
  const cssText = await cssRes.text();
  assert.ok(cssText.length > 5000, "Local tailwind.css should contain compiled styles");

  const htmlRes = await fetch(`${baseUrl}/`);
  const htmlText = await htmlRes.text();
  assert.ok(!htmlText.includes("cdn.tailwindcss.com"), "index.html must not rely on external Tailwind CDN");

  const manifestRes = await fetch(`${baseUrl}/manifest.json`);
  assert.equal(manifestRes.status, 200);
  const manifest = await manifestRes.json();
  assert.ok(manifest.icons.some((i) => i.src === "/icons/icon-192.png" && i.sizes === "192x192"));
  assert.ok(manifest.icons.some((i) => i.src === "/icons/icon-512.png" && i.sizes === "512x512"));
  assert.ok(Array.isArray(manifest.screenshots) && manifest.screenshots.length >= 2);

  const chrome = spawn(CHROME_PATH, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--host-resolver-rules=MAP fonts.googleapis.com 127.0.0.1, MAP fonts.gstatic.com 127.0.0.1",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${chromeDir}`,
    "about:blank",
  ]);

  t.after(async () => {
    try { chrome.kill("SIGKILL"); } catch {}
    await server.closeAll();
    try { fs.rmSync(chromeDir, { recursive: true, force: true }); } catch {}
  });

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let targets = [];
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      targets = await r.json();
      if (targets.some((x) => x.type === "page")) break;
    } catch {}
    await wait(200);
  }
  const page = targets.find((x) => x.type === "page");
  assert.ok(page?.webSocketDebuggerUrl, "Chrome CDP page target should open");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  t.after(() => { try { ws.close(); } catch {} });

  let id = 0;
  const pending = new Map();
  const runtimeErrors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params?.exceptionDetails;
      runtimeErrors.push(d?.exception?.description || d?.text || "Runtime exception");
    }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const txt = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
      if (/ReferenceError|TypeError|SyntaxError|Uncaught|Init warning/i.test(txt)) runtimeErrors.push(txt);
    }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const reqId = ++id;
      pending.set(reqId, resolve);
      ws.send(JSON.stringify({ id: reqId, method, params }));
    });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: `${baseUrl}/?demo=1` });

  // Wait for DOMContentLoaded + bootSpa
  for (let i = 0; i < 30; i++) {
    const ready = await send("Runtime.evaluate", {
      expression: "Boolean(document.getElementById('enterForestBtn') && document.querySelectorAll('.badge-card').length === 9)",
      returnByValue: true,
    });
    if (ready?.result?.result?.value === true) break;
    await wait(200);
  }

  const checkMobile = await send("Runtime.evaluate", {
    expression: `(() => {
      document.querySelector('[data-activity="cyclist"]')?.click();
      const primaryOnBike = document.getElementById('walkPrimaryLabel')?.textContent;
      document.getElementById('enterForestBtn')?.click();
      const currentMapHidden = document.querySelector('[data-view="map"]')?.hidden;
      return {
        hasSplash: Boolean(document.getElementById('introSplashOverlay')),
        hasSearch: Boolean(document.getElementById('mapSearch')),
        hasNavInd: Boolean(document.querySelector('.nav-indicator')),
        hasTerms: Boolean(document.getElementById('terms-modal')),
        hasMyNotes: Boolean(document.getElementById('myNotesToggleBtn')),
        hasWakeNotice: Boolean(document.getElementById('wakeLockNotice')),
        noSplashOnline: !document.getElementById('splashLiveBadge'),
        onlineHiddenAlone: Boolean(document.getElementById('liveUsersText')?.hidden),
        badgeCount: document.querySelectorAll('.badge-card').length,
        hasWeekly: document.body.innerText.includes('Karura Regular') || document.getElementById('badges-grid')?.innerHTML.includes('Karura Regular'),
        primaryOnBike,
        mapVisibleAfterEnter: !currentMapHidden,
      };
    })()`,
    returnByValue: true,
  });

  const m = checkMobile?.result?.result?.value;
  assert.ok(m, "Mobile evaluation should return state");
  assert.equal(m.hasSplash, true);
  assert.equal(m.hasSearch, true);
  assert.equal(m.hasNavInd, true);
  assert.equal(m.hasTerms, true);
  assert.equal(m.hasMyNotes, true);
  assert.equal(m.hasWakeNotice, true);
  assert.equal(m.noSplashOnline, true);
  assert.equal(m.onlineHiddenAlone, true);
  assert.equal(m.badgeCount, 9);
  assert.equal(m.hasWeekly, true);
  assert.equal(m.primaryOnBike, "Start bike ride");
  assert.equal(m.mapVisibleAfterEnter, true);

  // Desktop viewport check (1280x800) + interactive navigation & SVG icon hydration
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Runtime.evaluate", { expression: "window.dispatchEvent(new Event('resize'));" });
  await wait(300);

  const checkDesktop = await send("Runtime.evaluate", {
    expression: `(() => {
      document.getElementById('guideDoneBtn')?.click();
      document.querySelector('[data-nav="journal"]')?.click();
      const journalVisible = !document.querySelector('[data-view="journal"]')?.hidden;
      document.getElementById('myNotesToggleBtn')?.click();
      const myNotesLabel = document.getElementById('myNotesToggleBtn')?.textContent;
      document.querySelector('[data-nav="badges"]')?.click();
      const badgesVisible = !document.querySelector('[data-view="badges"]')?.hidden;
      const unhydratedLigatures = Array.from(document.querySelectorAll('.material-symbols-outlined'))
        .filter((el) => !el.querySelector('svg') && /^[a-z_]+$/.test((el.textContent || '').trim()))
        .map((el) => el.textContent.trim());
      return {
        wangari: Boolean(document.getElementById('wangari-medal-banner')),
        canvasW: document.getElementById('forestGladeCanvas')?.width || 0,
        journalVisible,
        myNotesLabel,
        badgesVisible,
        unhydratedLigatures,
      };
    })()`,
    returnByValue: true,
  });
  const d = checkDesktop?.result?.result?.value;
  assert.equal(d?.wangari, true);
  assert.ok((d?.canvasW || 0) >= 800, "Canvas should resize for desktop viewport");
  assert.equal(d?.journalVisible, true);
  assert.equal(d?.myNotesLabel, "All notes");
  assert.equal(d?.badgesVisible, true);
  assert.deepEqual(d?.unhydratedLigatures, [], "Every material icon should hydrate to inline SVG offline");
  assert.deepEqual(runtimeErrors, [], `Unexpected browser JS errors:\n${runtimeErrors.join("\n")}`);
});
