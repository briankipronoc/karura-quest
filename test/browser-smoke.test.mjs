import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const { createKaruraServer } = require("../server.js");

const CHROME_PATH = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("browser-smoke: local CSS loads and 390x844 phone view boots with zero JS errors", async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip("Google Chrome not installed on this machine");
    return;
  }

  const server = createKaruraServer({ dbPath: ":memory:" });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const chromeDir = fs.mkdtempSync(path.join(os.tmpdir(), "kq-smoke-"));
  t.after(async () => {
    await server.closeAll();
    try { fs.rmSync(chromeDir, { recursive: true, force: true }); } catch {}
  });

  // Verify local Tailwind CSS is served directly (no CDN needed)
  const cssRes = await fetch(`${baseUrl}/tailwind.css`);
  assert.equal(cssRes.status, 200);
  const cssText = await cssRes.text();
  assert.ok(cssText.length > 5000, "Local tailwind.css should contain compiled styles");

  const htmlRes = await fetch(`${baseUrl}/`);
  const htmlText = await htmlRes.text();
  assert.ok(!htmlText.includes("cdn.tailwindcss.com"), "index.html must not rely on external Tailwind CDN");

  const { stdout, stderr } = await execFileAsync(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      `--user-data-dir=${chromeDir}`,
      "--window-size=390,844",
      "--virtual-time-budget=5000",
      "--enable-logging=stderr",
      "--v=0",
      "--dump-dom",
      `${baseUrl}/?demo=1`,
    ],
    { timeout: 35000 },
  );

  // Check for any JS runtime errors in console
  const jsErrors = stderr
    .split("\n")
    .filter((line) => /ReferenceError|TypeError|SyntaxError|Uncaught|Init warning/i.test(line));
  assert.deepEqual(jsErrors, [], `Unexpected browser JS errors:\n${jsErrors.join("\n")}`);

  // Confirm key UI elements rendered
  assert.ok(stdout.includes('id="introSplashOverlay"'));
  assert.ok(stdout.includes('id="mapSearch"'));
  assert.ok(stdout.includes('class="nav-indicator"'));
  assert.ok(stdout.includes('id="terms-modal"'));
  assert.ok(stdout.includes('id="myNotesToggleBtn"'));
  assert.ok(stdout.includes("Karura Regular"));
  assert.ok(stdout.includes("0 / 9"));

  // Desktop viewport check (1280x800) with zero JS errors
  const desktop = await execFileAsync(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      `--user-data-dir=${chromeDir}-desktop`,
      "--window-size=1280,800",
      "--virtual-time-budget=4000",
      "--enable-logging=stderr",
      "--v=0",
      "--dump-dom",
      `${baseUrl}/?demo=1`,
    ],
    { timeout: 35000 },
  );
  const desktopErrors = desktop.stderr
    .split("\n")
    .filter((line) => /ReferenceError|TypeError|SyntaxError|Uncaught|Init warning/i.test(line));
  assert.deepEqual(desktopErrors, [], `Unexpected desktop JS errors:\n${desktopErrors.join("\n")}`);
  assert.ok(desktop.stdout.includes('id="wangari-medal-banner"'));
  try { fs.rmSync(`${chromeDir}-desktop`, { recursive: true, force: true }); } catch {}
});
