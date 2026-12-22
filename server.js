/**
 * Karura Quest v1.2 Backend (`server.js`)
 * Persistent SQLite storage (`node:sqlite` DatabaseSync) + KFEET Ranger Hazard Resolution.
 *   GET   /healthz                  -> { status: "ok", date, storage: "sqlite" }
 *   GET   /api/stats                -> { count, notes }
 *   POST  /api/checkin              -> { count, deduplicated? }
 *   POST  /api/feedback             -> moderated server-side, stored in SQLite
 *   PATCH /api/feedback/:id/resolve -> PIN-protected Ranger hazard resolution
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { DatabaseSync } = require("node:sqlite");
const { moderateFeedback } = require("./moderation-filter.js");
const { createFirestoreSync } = require("./lib/firestore-sync.js");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const DEFAULT_DB_PATH = process.env.SQLITE_PATH || path.join(__dirname, "karura.sqlite");
const DEFAULT_RANGER_PIN = process.env.RANGER_PIN || "1999";
const LEGACY_JSON_FILE = path.join(__dirname, "data.json");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' ws: wss:; base-uri 'none'; frame-ancestors 'none'",
};

const today = () => new Date().toISOString().slice(0, 10);

function send(res, code, obj) {
  res.writeHead(code, { ...HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 4096) {
        reject(new Error("too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function createKaruraServer({
  dbPath = DEFAULT_DB_PATH,
  rangerPin = DEFAULT_RANGER_PIN,
  rateLimitPerMin = 15,
  firestore = createFirestoreSync(),
} = {}) {
  if (dbPath && dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS daily_checkins (
      day TEXT PRIMARY KEY,
      count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS trail_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'Karura Trail',
      junction_id TEXT NOT NULL DEFAULT 'gate-a-limuru',
      categories TEXT NOT NULL DEFAULT '[]',
      is_critique INTEGER NOT NULL DEFAULT 0,
      resolved INTEGER NOT NULL DEFAULT 0,
      resolved_at TEXT,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      client_id TEXT PRIMARY KEY,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS note_reactions (
      note_id INTEGER NOT NULL,
      emoji TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (note_id, emoji)
    );
  `);

  // Ensure v1.1 databases gain `resolved` and `resolved_at` columns seamlessly
  try { db.exec("ALTER TABLE trail_notes ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE trail_notes ADD COLUMN resolved_at TEXT"); } catch {}

  // Migrate legacy `data.json` on first run if database is empty
  if (dbPath === DEFAULT_DB_PATH) {
    try {
      const row = db.prepare("SELECT COUNT(*) AS c FROM daily_checkins").get();
      if (row && row.c === 0 && fs.existsSync(LEGACY_JSON_FILE)) {
        const legacy = JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, "utf8"));
        if (legacy && typeof legacy.days === "object") {
          const insertDay = db.prepare(
            "INSERT OR IGNORE INTO daily_checkins (day, count) VALUES (?, ?)",
          );
          for (const [d, cnt] of Object.entries(legacy.days)) {
            if (typeof cnt === "number") insertDay.run(d, cnt);
          }
        }
      }
    } catch {}
  }

  const stmtGetCheckinCount = db.prepare("SELECT count FROM daily_checkins WHERE day = ?");
  const stmtIncrementCheckin = db.prepare(`
    INSERT INTO daily_checkins (day, count) VALUES (?, 1)
    ON CONFLICT(day) DO UPDATE SET count = count + 1
    RETURNING count
  `);
  const stmtListRecentNotes = db.prepare(`
    SELECT id, text, location, junction_id AS junctionId, categories,
           is_critique AS isCritique, resolved, resolved_at AS resolvedAt, timestamp
    FROM trail_notes
    ORDER BY id DESC
    LIMIT 30
  `);
  const stmtInsertNote = db.prepare(`
    INSERT INTO trail_notes (text, location, junction_id, categories, is_critique, resolved, timestamp)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `);
  const stmtResolveNote = db.prepare(`
    UPDATE trail_notes
    SET resolved = 1, resolved_at = ?
    WHERE id = ?
    RETURNING id, text, location, junction_id AS junctionId, categories,
              is_critique AS isCritique, resolved, resolved_at AS resolvedAt, timestamp
  `);
  const stmtPruneNotes = db.prepare(`
    DELETE FROM trail_notes
    WHERE id NOT IN (SELECT id FROM trail_notes ORDER BY id DESC LIMIT 500)
  `);
  const stmtGetIdempotent = db.prepare(
    "SELECT response_json FROM idempotency_keys WHERE client_id = ?",
  );
  const stmtSaveIdempotent = db.prepare(`
    INSERT OR REPLACE INTO idempotency_keys (client_id, response_json, created_at)
    VALUES (?, ?, ?)
  `);
  const stmtPruneIdempotent = db.prepare(`
    DELETE FROM idempotency_keys
    WHERE client_id NOT IN (
      SELECT client_id FROM idempotency_keys ORDER BY created_at DESC LIMIT 1000
    )
  `);

  const stmtUpsertReaction = db.prepare(`
    INSERT INTO note_reactions (note_id, emoji, count) VALUES (?, ?, 1)
    ON CONFLICT(note_id, emoji) DO UPDATE SET count = count + 1
    RETURNING note_id AS noteId, emoji, count
  `);
  const stmtListReactionsForNote = db.prepare(
    "SELECT emoji, count FROM note_reactions WHERE note_id = ?",
  );

  function getReactionsMap(noteId) {
    const out = {};
    for (const row of stmtListReactionsForNote.all(noteId)) {
      out[row.emoji] = Number(row.count) || 0;
    }
    return out;
  }

  function formatNoteRow(r) {
    return {
      id: Number(r.id),
      text: r.text,
      location: r.location,
      junctionId: r.junctionId,
      categories: (() => {
        try { return JSON.parse(r.categories); } catch { return []; }
      })(),
      isCritique: Boolean(r.isCritique),
      resolved: Boolean(r.resolved),
      resolvedAt: r.resolvedAt || null,
      timestamp: r.timestamp,
      reactions: getReactionsMap(Number(r.id)),
    };
  }

  function getIdempotentResponse(clientId) {
    if (!clientId || typeof clientId !== "string" || clientId.length > 64) return null;
    const row = stmtGetIdempotent.get(clientId);
    if (!row) return null;
    try { return JSON.parse(row.response_json); } catch { return null; }
  }

  function recordIdempotentResponse(clientId, payload) {
    if (!clientId || typeof clientId !== "string" || clientId.length > 64) return;
    stmtSaveIdempotent.run(clientId, JSON.stringify(payload), Date.now());
    stmtPruneIdempotent.run();
  }

  function getTodayCount() {
    const row = stmtGetCheckinCount.get(today());
    return row ? Number(row.count) : 0;
  }

  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  function getRecentNotes() {
    const cutoff = Date.now() - SIX_HOURS_MS;
    return stmtListRecentNotes
      .all()
      .filter((r) => {
        const t = Date.parse(r.timestamp);
        return !Number.isFinite(t) || t >= cutoff;
      })
      .map(formatNoteRow);
  }

  const hits = new Map();
  const limited = (ip) => {
    const now = Date.now();
    const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
    arr.push(now);
    hits.set(ip, arr);
    return arr.length > rateLimitPerMin;
  };
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [ip, arr] of hits) {
      if (!arr.some((t) => now - t < 60000)) hits.delete(ip);
    }
  }, 60000);
  cleanupTimer.unref();

  let realtime = null;
  const firestoreHydration = firestore?.enabled
    ? firestore.hydrateSqlite(db)
    : Promise.resolve({ checkins: 0, notes: 0 });

  const httpServer = http.createServer(async (req, res) => {
    await firestoreHydration;
    const url = new URL(req.url, "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/healthz") {
        return send(res, 200, {
          status: "ok",
          date: today(),
          storage: firestore?.enabled ? "sqlite+firestore" : "sqlite",
        });
      }

      if (req.method === "GET" && url.pathname === "/api/stats") {
        const live = realtime?.getPresenceSummary?.() || { onlineNow: 0, inKaruraNow: 0 };
        return send(res, 200, { count: getTodayCount(), notes: getRecentNotes(), ...live });
      }

      if (req.method === "GET" && url.pathname === "/api/live-count") {
        const live = realtime?.getPresenceSummary?.() || { onlineNow: 0, inKaruraNow: 0 };
        return send(res, 200, { ...live, checkedInToday: getTodayCount() });
      }

      if (req.method === "POST" && url.pathname === "/api/checkin") {
        const body = await readBody(req).catch(() => ({}));
        const cid = typeof body?.clientId === "string" ? body.clientId : null;
        const cached = getIdempotentResponse(cid);
        if (cached) return send(res, 200, { ...cached, deduplicated: true });
        if (limited(req.socket.remoteAddress)) {
          return send(res, 429, { error: "Easy there. Try again in a minute." });
        }

        const row = stmtIncrementCheckin.get(today());
        const out = { count: row ? Number(row.count) : getTodayCount() };
        recordIdempotentResponse(cid, out);
        firestore?.syncCheckin(today(), out.count);
        return send(res, 200, out);
      }

      if (req.method === "POST" && url.pathname === "/api/feedback") {
        const body = await readBody(req);
        const cid = typeof body?.clientId === "string" ? body.clientId : null;
        const cached = getIdempotentResponse(cid);
        if (cached) return send(res, 200, { ...cached, deduplicated: true });
        if (limited(req.socket.remoteAddress)) {
          return send(res, 429, { error: "Easy there. Try again in a minute." });
        }

        const result = moderateFeedback(String(body.text || ""), {
          profanityMode: body.redact ? "redact" : "reject",
        });
        if (!result.allowed) {
          return send(res, 422, { allowed: false, reason: result.reason });
        }

        const cleanLocation =
          typeof body.location === "string"
            ? body.location.replace(/[^\p{L}\p{N} ·\-()]/gu, "").slice(0, 48) || "Karura Trail"
            : "Karura Trail";
        const cleanJunctionId =
          typeof body.junctionId === "string" && /^[a-z0-9\-]{2,40}$/.test(body.junctionId)
            ? body.junctionId
            : "gate-a-limuru";

        const timestamp = new Date().toISOString();
        const categories = result.detectedCategories || [];
        const isCritique = result.severityTone === "harsh_critique";

        const info = stmtInsertNote.run(
          result.cleanText,
          cleanLocation,
          cleanJunctionId,
          JSON.stringify(categories),
          isCritique ? 1 : 0,
          timestamp,
        );
        stmtPruneNotes.run();

        const note = {
          id: Number(info.lastInsertRowid),
          text: result.cleanText,
          location: cleanLocation,
          junctionId: cleanJunctionId,
          categories,
          isCritique,
          resolved: false,
          resolvedAt: null,
          timestamp,
          reactions: {},
        };

        const out = {
          allowed: true,
          reason: result.reason,
          status: result.status,
          note,
        };
        recordIdempotentResponse(cid, out);
        firestore?.syncNote(note);

        try { realtime?.io?.emit("trail:note", note); } catch {}
        return send(res, 201, out);
      }

      if (req.method === "POST" && url.pathname === "/api/feedback/react") {
        const body = await readBody(req).catch(() => ({}));
        const noteId = Number(body?.noteId);
        const emoji = String(body?.emoji || "");
        const ALLOWED_REACTIONS = new Set(["❤️", "👍", "😮", "😂"]);
        if (!Number.isInteger(noteId) || noteId <= 0 || !ALLOWED_REACTIONS.has(emoji)) {
          return send(res, 400, { error: "Invalid note reaction." });
        }
        stmtUpsertReaction.get(noteId, emoji);
        const reactions = getReactionsMap(noteId);
        firestore?.syncReactions(noteId, reactions);
        try { realtime?.io?.emit("trail:note_reacted", { noteId, reactions }); } catch {}
        return send(res, 200, { ok: true, noteId, reactions });
      }

      // Requirement 1: KFEET Ranger Moderation & Hazard Resolution (`PATCH /api/feedback/:id/resolve`)
      const resolveMatch = url.pathname.match(/^\/api\/feedback\/(\d+)\/resolve$/);
      if (req.method === "PATCH" && resolveMatch) {
        const noteId = Number(resolveMatch[1]);
        const body = await readBody(req).catch(() => ({}));
        const suppliedPin = String(req.headers["x-ranger-pin"] || body?.pin || "").trim();

        if (!suppliedPin || suppliedPin !== String(rangerPin)) {
          return send(res, 401, { ok: false, error: "Invalid KFEET Ranger PIN." });
        }

        const resolvedAt = new Date().toISOString();
        const updatedRow = stmtResolveNote.get(resolvedAt, noteId);
        if (!updatedRow) {
          return send(res, 404, { ok: false, error: "Trail note not found." });
        }

        const note = formatNoteRow(updatedRow);
        firestore?.syncResolve(note);
        try {
          realtime?.io?.emit("trail:note_resolved", {
            id: note.id,
            junctionId: note.junctionId,
            resolved: true,
            resolvedAt: note.resolvedAt,
          });
        } catch {}

        return send(res, 200, { ok: true, note });
      }

      if (req.method === "GET") {
        const rel =
          url.pathname === "/" || url.pathname === "/ranger"
            ? "index.html"
            : decodeURIComponent(url.pathname).replace(/^\/+/, "");
        const file = path.join(PUBLIC, rel);
        if (
          file.startsWith(PUBLIC + path.sep) &&
          fs.existsSync(file) &&
          fs.statSync(file).isFile()
        ) {
          res.writeHead(200, {
            ...HEADERS,
            "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
          });
          return fs.createReadStream(file).pipe(res);
        }
      }

      send(res, 404, { error: "Nothing here." });
    } catch {
      send(res, 400, { error: "Bad request." });
    }
  });

  try {
    realtime = require("./realtime")(httpServer, {
      moderate: moderateFeedback,
      origins: (process.env.ALLOWED_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
  } catch (e) {
    if (!String(e.message).includes("socket.io")) throw e;
  }

  httpServer.realtime = realtime;

  httpServer.inject = ({ method = "GET", url = "/", headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const payload =
        body == null
          ? Buffer.alloc(0)
          : Buffer.isBuffer(body)
            ? body
            : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");

      const req = Readable.from(payload.length ? [payload] : []);
      req.method = method.toUpperCase();
      req.url = url;
      req.headers = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
      );
      req.socket = { remoteAddress: "127.0.0.1" };
      req.destroy = () => {};

      let statusCode = 200;
      let resHeaders = {};
      const chunks = [];
      const res = {
        writeHead(code, h = {}) {
          statusCode = code;
          resHeaders = { ...resHeaders, ...h };
          return this;
        },
        write(chunk) {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return true;
        },
        end(chunk) {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: statusCode,
            headers: resHeaders,
            text: async () => raw,
            json: async () => (raw ? JSON.parse(raw) : {}),
          });
        },
      };

      try {
        httpServer.emit("request", req, res);
      } catch (err) {
        reject(err);
      }
    });

  httpServer.closeAll = async () => {
    clearInterval(cleanupTimer);
    httpServer.closeAllConnections?.();
    if (realtime && httpServer.listening) {
      await realtime.close();
    } else if (realtime) {
      realtime.io?.disconnectSockets?.(true);
    } else if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    try { db.close(); } catch {}
  };

  return httpServer;
}

if (require.main === module) {
  const server = createKaruraServer();
  server.listen(PORT, () => console.log(`Karura Quest v1.2 (SQLite): http://localhost:${PORT}`));
  const shutdown = async () => {
    setTimeout(() => process.exit(1), 5000).unref();
    await server.closeAll();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { createKaruraServer };
