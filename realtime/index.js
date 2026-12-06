"use strict";
const { Server } = require("socket.io");
const { Rooms, TokenBucket, cleanPosPrecise: cleanPos, cleanName, publicOf } = require("./rooms");
const { TagGames } = require("./tag");

/**
 * Wire protocol (client -> server, all acked where noted)
 *   room:create {x,y,mode}        ack {ok, code, peers}
 *   room:join   {code,x,y,mode}   ack {ok, code, peers} | {ok:false, error}
 *   room:leave                    ack {ok}
 *   pos         {x,y,mode}        no ack, volatile
 * server -> room
 *   peer:join {id,name,x,y,mode} · peer:leave {id} · peer:pos {id,x,y,mode}
 *
 * Privacy: only a sanitized display name and a grid tile are held, in memory, for
 * the life of the connection. No IPs, no persistence.
 */
function attachRealtime(httpServer, { moderate, origins } = {}) {
  const isClean = (s) => !moderate || moderate(s + " okay").allowed;
  const io = new Server(httpServer, {
    maxHttpBufferSize: 1024,
    pingInterval: 25000,
    pingTimeout: 20000,
    // Same-origin only unless ALLOWED_ORIGINS lists others.
    cors: origins?.length ? { origin: origins } : undefined,
  });
  const rooms = new Rooms({ isSafeCode: isClean });
  const tag = new TagGames(rooms);

  const getPresenceSummary = () => {
    let onlineNow = 0;
    let inKaruraNow = 0;
    for (const s of io.sockets.sockets.values()) {
      onlineNow += 1;
      if (s.data.inKarura) inKaruraNow += 1;
    }
    return { onlineNow, inKaruraNow };
  };
  const broadcastPresence = () => {
    io.emit("presence:count", getPresenceSummary());
  };

  io.use((socket, next) => {
    const rawClientId = socket.handshake.auth?.clientId;
    const clientId = typeof rawClientId === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(rawClientId) ? rawClientId : null;
    socket.data.member = {
      id: socket.id,
      ...(clientId ? { clientId } : {}),
      name: cleanName(socket.handshake.auth?.name, isClean),
      x: 4,
      y: 18,
      mode: "hiker",
    };
    socket.data.bucket = new TokenBucket(20, 15);
    next();
  });

  io.on("connection", (socket) => {
    const me = socket.data.member;
    socket.data.inKarura = false;
    broadcastPresence();
    const reply = (cb) => (typeof cb === "function" ? cb : () => {});

    const leaveRoom = () => {
      const left = rooms.leave(me.id);
      if (!left) return;
      socket.leave(left.code);
      socket.to(left.code).emit("peer:leave", { id: me.id });
      const tagChange = tag.onLeave(left.code, me.id);
      if (tagChange) io.to(left.code).emit("tag:state", tagChange);
    };
    const applyPos = (p) => {
      const pos = cleanPos(p);
      if (pos) Object.assign(me, pos);
      return pos;
    };

    socket.on("room:create", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      applyPos(p);
      leaveRoom();
      const r = rooms.create(me);
      if (r.ok) socket.join(r.code);
      ack(r);
    });

    socket.on("room:join", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      applyPos(p);
      leaveRoom();
      const r = rooms.join(p?.code, me);
      if (!r.ok) return ack(r);
      socket.join(r.code);
      for (const staleId of r.evictedIds || []) {
        socket.to(r.code).emit("peer:leave", { id: staleId });
      }
      socket.to(r.code).emit("peer:join", publicOf(me));
      ack(r);
    });

    // Sprint 3 unified lobby event: joins or creates a 4-letter party room (e.g. "SIMB")
    socket.on("join_room", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      if (p?.name) me.name = cleanName(p.name, isClean);
      if (typeof p?.clientId === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(p.clientId)) {
        me.clientId = p.clientId;
      }
      if (typeof p?.avatarColor === "string" && /^#[0-9a-fA-F]{6}$/.test(p.avatarColor)) {
        me.avatarColor = p.avatarColor;
      }
      applyPos(p);
      leaveRoom();
      const r = rooms.joinOrCreate(p?.code || p?.room, me);
      if (!r.ok) return ack(r);
      socket.join(r.code);
      for (const staleId of r.evictedIds || []) {
        socket.to(r.code).emit("peer:leave", { id: staleId });
      }
      socket.to(r.code).emit("peer:join", publicOf(me));
      const tagState = tag.state(r.code);
      socket.emit("tag:state", tagState);
      ack({ ...r, tag: tagState });
    });

    socket.on("tag:toggle", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      const code = rooms.codeOf(me.id);
      if (!code) return ack({ ok: false, error: "Join a group first." });
      const st = tag.toggle(code, !!p?.on);
      if (!st) return ack({ ok: false, error: "Not in a room." });
      if (st.error) return ack({ ok: false, error: st.error });
      io.to(code).emit("tag:state", { ...st, by: me.name });
      ack({ ok: true, ...st });
    });

    socket.on("tag:pass", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      const code = rooms.codeOf(me.id);
      if (!code || typeof p?.to !== "string") return ack({ ok: false, error: "Not in a room." });
      const res = tag.pass(code, me.id, p.to);
      if (!res.ok) return ack(res);
      io.to(code).emit("tag:state", {
        on: res.on,
        itId: res.itId,
        passedFrom: me.id,
        passedTo: p.to,
        fromName: res.fromName,
        toName: res.toName,
      });
      ack({ ok: true });
    });

    socket.on("room:leave", (_p, cb) => { leaveRoom(); reply(cb)({ ok: true }); });

    socket.on("room:ping", (p, cb) => {
      const ack = reply(cb);
      if (!socket.data.bucket.take()) return ack({ ok: false, error: "Easy there." });
      applyPos(p);
      const code = rooms.codeOf(me.id);
      if (!code) return ack({ ok: false, error: "Not in a room." });
      const rawLabel = typeof p?.label === "string" ? p.label.replace(/[^\p{L}\p{N} ·!\-']/gu, "").slice(0, 48) : "Regroup here!";
      const payload = {
        id: me.id,
        name: me.name,
        x: me.x,
        y: me.y,
        label: rawLabel || "Regroup here!",
      };
      socket.to(code).emit("peer:ping", payload);
      ack({ ok: true, ...payload });
    });

    socket.on("pos", (p) => {
      if (!socket.data.bucket.take()) return;
      const pos = cleanPos(p);
      const code = pos && rooms.move(me.id, pos);
      if (code) socket.to(code).volatile.emit("peer:pos", { id: me.id, ...pos, it: tag.isIt(code, me.id) });
    });

    socket.on("presence:state", (p) => {
      const next = Boolean(p?.inKarura);
      if (socket.data.inKarura !== next) {
        socket.data.inKarura = next;
        broadcastPresence();
      }
    });

    socket.on("disconnect", () => {
      leaveRoom();
      broadcastPresence();
    });
  });

  return { io, rooms, getPresenceSummary, close: () => new Promise((res) => io.close(res)) };
}

module.exports = attachRealtime;

