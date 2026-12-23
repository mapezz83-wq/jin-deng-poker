import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { WebSocketServer } from "ws";
import {
  addPlayer,
  applyAction,
  validateSettings,
  applySettings,
  autoAct,
  createRoom,
  dropFromHand,
  finishShowdown,
  playerById,
  pushChat,
  pushReaction,
  rebuy,
  rematch,
  removePlayer,
  startHand,
  advanceRunout,
  transferHost,
  viewFor,
} from "./game/engine.js";
import { decideBot } from "./game/ai.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 8787);
const DISCONNECT_ACTION_MS = 10000;
const RUNOUT_MS = 1200;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_SPECTATORS = 12;

const rooms = new Map();
const sockets = new Map();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

function makeCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = "";
    const bytes = randomBytes(5);
    for (let i = 0; i < 5; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!rooms.has(code)) return code;
  }
  return randomBytes(4).toString("hex").toUpperCase();
}

function makeId() {
  return randomBytes(8).toString("hex");
}

function cleanName(name) {
  const text = String(name || "").replace(/\s+/g, " ").trim().slice(0, 12);
  return text || "玩家";
}

function cleanAvatar(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return 0;
  return Math.abs(n) % 6;
}

function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function roomOf(ws) {
  const meta = sockets.get(ws);
  if (!meta?.code) return null;
  return rooms.get(meta.code) || null;
}

function spectatorById(room, id) {
  return (room.spectators || []).find((s) => s.id === id) || null;
}

function person(room, id) {
  return playerById(room, id) || spectatorById(room, id);
}

function stateFor(room, viewerId) {
  const view = viewFor(room, viewerId);
  view.spectators = (room.spectators || []).map((s) => ({
    id: s.id,
    name: s.name,
    avatar: s.avatar,
    connected: s.connected,
    isHost: s.id === room.hostId,
  }));
  view.voice = voiceList(room);
  return view;
}

function voiceList(room) {
  return [...(room.voice || new Map()).entries()].map(([id, info]) => {
    const who = person(room, id);
    return {
      id,
      name: who?.name || "玩家",
      muted: Boolean(info.muted),
      speaking: Boolean(info.speaking) && !info.muted,
    };
  });
}

function leaveVoice(room, id) {
  if (!room?.voice?.has(id)) return;
  room.voice.delete(id);
}

function socketFor(playerId) {
  for (const [ws, meta] of sockets) {
    if (meta.playerId === playerId) return ws;
  }
  return null;
}

function broadcast(room) {
  for (const [ws, meta] of sockets) {
    if (meta.code !== room.code || !meta.playerId) continue;
    send(ws, {
      type: "state",
      state: stateFor(room, meta.playerId),
      deadline: room.deadline || 0,
      serverNow: Date.now(),
    });
  }
}

function clearTimer(room, key) {
  if (room.timers?.[key]) {
    clearTimeout(room.timers[key]);
    room.timers[key] = null;
  }
}

function readyPlayers(room) {
  return room.players.filter((p) => p.chips > 0 && !p.left);
}

function pauseForChips(room) {
  clearTimer(room, "next");
  room.deadline = 0;
  room.resultText = "不到 2 人还有筹码，牌局暂停。有人补码后会继续。";
}

function schedule(room) {
  room.timers ||= {};
  const now = Date.now();

  if (room.phase !== "betting") {
    clearTimer(room, "act");
    room.actSeat = -1;
  }
  if (room.phase !== "runout") clearTimer(room, "run");
  if (room.phase !== "showdown") clearTimer(room, "show");
  if (room.phase !== "hand_pause") clearTimer(room, "next");

  if (room.phase === "betting") {
    const actor = room.players.find((p) => p.seat === room.toActSeat);
    if (!actor) {
      clearTimer(room, "act");
      room.deadline = 0;
      return;
    }
    if (room.timers.act && room.actSeat === actor.seat && (actor.isBot || room.deadline > now)) return;
    clearTimer(room, "act");
    room.actSeat = actor.seat;
    if (actor.isBot) {
      room.deadline = 0;
      room.timers.act = setTimeout(() => {
        room.timers.act = null;
        const choice = decideBot(room, actor) || { type: "fold" };
        const result = applyAction(room, actor.id, choice);
        if (!result.ok) autoAct(room, actor.id);
        afterChange(room);
      }, 850 + Math.floor(Math.random() * 700));
      return;
    }
    const turnMs = (room.settings?.turnSeconds || 25) * 1000;
    const wait = actor.connected ? turnMs : Math.min(DISCONNECT_ACTION_MS, turnMs);
    room.deadline = now + wait;
    room.timers.act = setTimeout(() => {
      room.timers.act = null;
      autoAct(room, actor.id);
      afterChange(room);
    }, wait);
    return;
  }

  if (room.phase === "runout") {
    room.deadline = 0;
    if (room.timers.run) return;
    room.timers.run = setTimeout(() => {
      room.timers.run = null;
      advanceRunout(room);
      afterChange(room);
    }, RUNOUT_MS);
    return;
  }

  if (room.phase === "showdown") {
    if (room.timers.show && room.showEndsAt > now) {
      room.deadline = readyPlayers(room).length >= 2
        ? room.showEndsAt + (room.settings?.nextHandSeconds || 8) * 1000
        : 0;
      return;
    }
    const showMs = (room.settings?.showdownSeconds || 8) * 1000;
    const pauseMs = (room.settings?.nextHandSeconds || 8) * 1000;
    room.showEndsAt = now + showMs;
    room.deadline = readyPlayers(room).length >= 2 ? room.showEndsAt + pauseMs : 0;
    room.timers.show = setTimeout(() => {
      finishShowdown(room);
      afterChange(room);
    }, showMs);
    return;
  }

  if (room.phase === "hand_pause" && room.started) {
    if (readyPlayers(room).length < 2) {
      pauseForChips(room);
      return;
    }
    if (room.timers.next && room.deadline > now) return;
    const pauseMs = (room.settings?.nextHandSeconds || 8) * 1000;
    room.deadline = now + pauseMs;
    if (room.resultText?.includes("牌局暂停")) room.resultText = "";
    room.timers.next = setTimeout(() => beginNextHand(room), pauseMs);
    return;
  }

  room.deadline = 0;
}

function beginNextHand(room) {
  const result = startHand(room);
  if (!result.ok) {
    room.started = true;
    room.phase = "hand_pause";
    pauseForChips(room);
    if (result.error) room.resultText = `${result.error}。有人补码后会继续。`;
  }
  afterChange(room);
}

function afterChange(room) {
  purgeLeft(room);
  transferHost(room);
  schedule(room);
  broadcast(room);
  const humans = room.players.length + (room.spectators || []).length;
  if (humans === 0) {
    clearTimer(room, "act");
    clearTimer(room, "run");
    clearTimer(room, "show");
    clearTimer(room, "next");
    rooms.delete(room.code);
  }
}

function purgeLeft(room) {
  room.spectators = (room.spectators || []).filter((s) => s.connected || !s.left);
  if (room.phase === "betting" || room.phase === "runout" || room.phase === "showdown") return;
  const leaving = room.players.filter((p) => p.left);
  for (const player of leaving) removePlayer(room, player.id);
}

function attach(ws, room, id) {
  const meta = sockets.get(ws);
  meta.code = room.code;
  meta.playerId = id;
  const seated = playerById(room, id);
  const watcher = spectatorById(room, id);
  if (seated) {
    seated.connected = true;
    seated.left = false;
  }
  if (watcher) {
    watcher.connected = true;
    watcher.left = false;
  }
  send(ws, { type: "joined", code: room.code, playerId: id, spectator: Boolean(watcher) });
  afterChange(room);
}

function addSpectator(room, { id, name, avatar }) {
  room.spectators ||= [];
  if (room.spectators.length >= MAX_SPECTATORS) return { ok: false, error: "旁观席已满" };
  if (person(room, id)) return { ok: false, error: "你已经在房间里" };
  const spectator = { id, name, avatar, connected: true, left: false };
  room.spectators.push(spectator);
  if (!room.hostId) room.hostId = id;
  return { ok: true, spectator };
}

function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch {
    send(ws, { type: "error", error: "消息格式不对" });
    return;
  }
  const meta = sockets.get(ws);
  const type = msg?.type;

  if (type === "ping") {
    send(ws, { type: "pong" });
    return;
  }

  if (type === "create") {
    if (meta.code) return send(ws, { type: "error", error: "你已经在房间里" });
    const code = makeCode();
    const room = createRoom(code);
    const checked = validateSettings(msg.settings || {});
    if (!checked.ok) return send(ws, { type: "error", error: checked.error });
    room.settings = checked.settings;
    room.started = false;
    room.timers = {};
    room.spectators = [];
    room.voice = new Map();
    rooms.set(code, room);
    const playerId = typeof msg.playerId === "string" && msg.playerId.length >= 8 ? msg.playerId : makeId();
    const added = addPlayer(room, { id: playerId, name: cleanName(msg.name), avatar: cleanAvatar(msg.avatar) });
    if (!added.ok) return send(ws, { type: "error", error: added.error });
    attach(ws, room, added.player.id);
    return;
  }

  if (type === "join") {
    const code = String(msg.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return send(ws, { type: "error", error: "找不到这个房间" });
    const playerId = typeof msg.playerId === "string" ? msg.playerId : "";
    const existingPlayer = playerId ? playerById(room, playerId) : null;
    const existingSpectator = playerId ? spectatorById(room, playerId) : null;
    if (existingPlayer || existingSpectator) {
      if (existingPlayer && msg.name) existingPlayer.name = cleanName(msg.name);
      if (existingSpectator && msg.name) existingSpectator.name = cleanName(msg.name);
      if (existingPlayer && msg.avatar != null) existingPlayer.avatar = cleanAvatar(msg.avatar);
      if (existingSpectator && msg.avatar != null) existingSpectator.avatar = cleanAvatar(msg.avatar);
      attach(ws, room, playerId);
      return;
    }
    if (meta.code) return send(ws, { type: "error", error: "你已经在房间里" });
    const id = playerId && playerId.length >= 8 ? playerId : makeId();
    const wantWatch = Boolean(msg.spectate);
    const full = room.players.length >= (room.settings?.maxPlayers || 9);
    const lateClosed = room.handNumber > 0 && room.settings?.allowLateJoin === false;
    if (wantWatch || full || lateClosed) {
      const added = addSpectator(room, { id, name: cleanName(msg.name), avatar: cleanAvatar(msg.avatar) });
      if (!added.ok) return send(ws, { type: "error", error: added.error });
      attach(ws, room, id);
      if (lateClosed && !wantWatch) send(ws, { type: "error", error: "本桌不允许中途入座，已改为旁观" });
      else if (full && !wantWatch) send(ws, { type: "error", error: "座位已满，已改为旁观" });
      return;
    }
    const added = addPlayer(room, { id, name: cleanName(msg.name), avatar: cleanAvatar(msg.avatar) });
    if (!added.ok) return send(ws, { type: "error", error: added.error });
    attach(ws, room, added.player.id);
    return;
  }

  const room = roomOf(ws);
  const actor = room ? person(room, meta.playerId) : null;
  if (!room || !actor) return send(ws, { type: "error", error: "请先进入房间" });
  const seated = playerById(room, actor.id);

  if (type === "start") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以开始" });
    if (room.phase !== "lobby" && room.phase !== "hand_pause") {
      return send(ws, { type: "error", error: "牌局已经开始" });
    }
    const result = startHand(room);
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    room.started = true;
    afterChange(room);
    return;
  }

  if (type === "nextHand") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以开始下一手" });
    if (room.phase !== "hand_pause" && room.phase !== "showdown") {
      return send(ws, { type: "error", error: "现在还不能发下一手" });
    }
    if (readyPlayers(room).length < 2) {
      pauseForChips(room);
      afterChange(room);
      return send(ws, { type: "error", error: room.resultText });
    }
    if (room.phase === "showdown") finishShowdown(room);
    room.started = true;
    beginNextHand(room);
    return;
  }

  if (type === "rematch") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以再来一局" });
    const result = rematch(room);
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    afterChange(room);
    return;
  }

  if (type === "settings") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以改设置" });
    const result = applySettings(room, msg.settings || {});
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    afterChange(room);
    return;
  }

  if (type === "addBot") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以添加电脑" });
    const n = room.players.filter((p) => p.isBot).length + 1;
    const added = addPlayer(room, { id: "bot-" + makeId(), name: "电脑" + n, isBot: true, avatar: n % 6 });
    if (!added.ok) return send(ws, { type: "error", error: added.error });
    added.player.connected = true;
    afterChange(room);
    return;
  }

  if (type === "kick") {
    if (actor.id !== room.hostId) return send(ws, { type: "error", error: "只有房主可以请人离席" });
    const targetId = String(msg.targetId || "");
    if (!targetId || targetId === actor.id) return send(ws, { type: "error", error: "不能请自己离席" });
    const target = person(room, targetId);
    if (!target) return send(ws, { type: "error", error: "找不到这位玩家" });
    for (const [other, info] of sockets) {
      if (info.playerId === targetId) {
        send(other, { type: "kicked", error: "你被房主请出了房间" });
        info.code = null;
        info.playerId = null;
      }
    }
    leaveVoice(room, targetId);
    if (playerById(room, targetId)) {
      dropFromHand(room, targetId);
      if (room.phase !== "betting" && room.phase !== "runout" && room.phase !== "showdown") {
        removePlayer(room, targetId);
      }
    } else {
      room.spectators = (room.spectators || []).filter((s) => s.id !== targetId);
    }
    afterChange(room);
    return;
  }

  if (type === "sit") {
    const watcher = spectatorById(room, actor.id);
    if (!watcher) return send(ws, { type: "error", error: "你已经在座位上" });
    if (room.handNumber > 0 && room.settings?.allowLateJoin === false) {
      return send(ws, { type: "error", error: "本桌不允许中途入座" });
    }
    const added = addPlayer(room, { id: watcher.id, name: watcher.name, avatar: watcher.avatar });
    if (!added.ok) return send(ws, { type: "error", error: added.error });
    room.spectators = room.spectators.filter((s) => s.id !== watcher.id);
    afterChange(room);
    return;
  }

  if (type === "voiceJoin") {
    room.voice ||= new Map();
    if (room.voice.size >= 12 && !room.voice.has(actor.id)) {
      return send(ws, { type: "error", error: "语音人数已满" });
    }
    room.voice.set(actor.id, { muted: false, speaking: false });
    afterChange(room);
    return;
  }

  if (type === "voiceLeave") {
    leaveVoice(room, actor.id);
    afterChange(room);
    return;
  }

  if (type === "voiceMute") {
    const info = room.voice?.get(actor.id);
    if (!info) return send(ws, { type: "error", error: "请先加入语音" });
    info.muted = Boolean(msg.muted);
    if (info.muted) info.speaking = false;
    broadcast(room);
    return;
  }

  if (type === "voiceSpeaking") {
    const info = room.voice?.get(actor.id);
    if (!info || info.muted) return;
    const speaking = Boolean(msg.speaking);
    if (info.speaking === speaking) return;
    info.speaking = speaking;
    broadcast(room);
    return;
  }

  if (type === "voiceAudio") {
    if (!room.voice?.has(actor.id)) return;
    const info = room.voice.get(actor.id);
    if (info?.muted) return;
    const data = msg.data;
    if (typeof data !== "string" || data.length < 4 || data.length > 16000) return;
    const rate = Number(msg.rate) || 16000;
    if (!Number.isFinite(rate) || rate < 8000 || rate > 48000) return;
    for (const id of room.voice.keys()) {
      if (id === actor.id) continue;
      const target = socketFor(id);
      if (target && target.readyState === 1) send(target, { type: "voiceAudio", from: actor.id, data, rate });
    }
    return;
  }

  if (type === "voiceSignal") {
    if (!room.voice?.has(actor.id)) return;
    const to = String(msg.to || "");
    if (!room.voice.has(to) || to === actor.id) return;
    const target = socketFor(to);
    if (!target) return;
    const data = msg.data;
    if (!data || typeof data !== "object") return;
    const kind = data.kind;
    if (kind !== "offer" && kind !== "answer" && kind !== "ice") return;
    send(target, { type: "voiceSignal", from: actor.id, data });
    return;
  }

  if (type === "chat") {
    const now = Date.now();
    if (actor.lastChat && now - actor.lastChat < 600) return;
    actor.lastChat = now;
    const result = pushChat(room, actor, msg.text);
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    broadcast(room);
    return;
  }

  if (type === "react") {
    const result = pushReaction(room, seated || { id: actor.id, seat: -1 }, msg.emoji);
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    broadcast(room);
    return;
  }

  if (type === "action") {
    if (!seated) return send(ws, { type: "error", error: "旁观时不能行动" });
    const result = applyAction(room, seated.id, msg.action || {});
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    afterChange(room);
    return;
  }

  if (type === "rebuy") {
    if (!seated) return send(ws, { type: "error", error: "旁观时不能补码" });
    const result = rebuy(room, seated.id);
    if (!result.ok) return send(ws, { type: "error", error: result.error });
    afterChange(room);
    return;
  }

  if (type === "leave") dropPlayer(ws, true);
}

function dropPlayer(ws, explicit) {
  const meta = sockets.get(ws);
  if (!meta?.code || !meta.playerId) return;
  const room = rooms.get(meta.code);
  meta.code = null;
  const playerId = meta.playerId;
  meta.playerId = null;
  if (!room) return;
  const seated = playerById(room, playerId);
  const watcher = spectatorById(room, playerId);
  if (seated) {
    seated.connected = false;
    if (explicit) leaveVoice(room, playerId);
    if (explicit) {
      dropFromHand(room, playerId);
      if (room.phase !== "betting" && room.phase !== "runout" && room.phase !== "showdown") {
        removePlayer(room, playerId);
      }
    }
  }
  if (watcher) {
    watcher.connected = false;
    if (explicit) {
      leaveVoice(room, playerId);
      room.spectators = room.spectators.filter((s) => s.id !== playerId);
    }
  }
  if (!explicit) leaveVoice(room, playerId);
  afterChange(room);
}

function safePublicPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const relative = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.normalize(path.join(PUBLIC, relative));
  if (!resolved.startsWith(PUBLIC)) return null;
  return resolved;
}

const server = http.createServer((req, res) => {
  const url = req.url || "/";
  if (url.startsWith("/health")) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  const filePath = safePublicPath(url);
  if (!filePath) {
    res.writeHead(403);
    res.end("forbidden");
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("未找到");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": MIME[ext] || "application/octet-stream",
      "cache-control": ext === ".html" || ext === ".css" || ext === ".js" ? "no-cache" : "public, max-age=3600",
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = req.url || "";
  if (!url.split("?")[0].endsWith("/ws")) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  sockets.set(ws, { code: null, playerId: null });
  ws.on("message", (raw) => {
    if (String(raw).length > 24000) return;
    handleMessage(ws, raw);
  });
  ws.on("close", () => {
    dropPlayer(ws, false);
    sockets.delete(ws);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`德州扑克已启动 http://127.0.0.1:${PORT}`);
});
