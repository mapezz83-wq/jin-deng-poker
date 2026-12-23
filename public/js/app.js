import { createVoice } from "./voice.js";

const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
const STORE = "jin-deng-poker";
const RANKS = [
  ["皇家同花顺", "同一花色的 A K Q J 10"],
  ["同花顺", "同一花色的连续五张"],
  ["四条", "四张相同点数"],
  ["葫芦", "三条加一对"],
  ["同花", "五张同一花色"],
  ["顺子", "五张点数连续，A 可作最大或最小"],
  ["三条", "三张相同点数"],
  ["两对", "两个不同的对子"],
  ["一对", "两张相同点数"],
  ["高牌", "以上都不是，比最大的单张"],
];

const els = {
  home: document.getElementById("home"),
  lobby: document.getElementById("lobby"),
  table: document.getElementById("table-screen"),
  name: document.getElementById("name-input"),
  code: document.getElementById("code-input"),
  spectate: document.getElementById("spectate-input"),
  picker: document.getElementById("avatar-picker"),
  homeError: document.getElementById("home-error"),
  lobbyCode: document.getElementById("lobby-code"),
  lobbySeats: document.getElementById("lobby-seats"),
  copyHint: document.getElementById("copy-hint"),
  settingsLine: document.getElementById("lobby-settings-line"),
  settingsForm: document.getElementById("settings-form"),
  spectatorLine: document.getElementById("spectator-line"),
  startBtn: document.getElementById("start-btn"),
  botBtn: document.getElementById("bot-btn"),
  sitBtn: document.getElementById("sit-btn"),
  rematchBtn: document.getElementById("rematch-btn"),
  tableCode: document.getElementById("table-code"),
  handLabel: document.getElementById("hand-label"),
  seats: document.getElementById("seats"),
  community: document.getElementById("community"),
  potAmount: document.getElementById("pot-amount"),
  potChips: document.getElementById("pot-chips"),
  sidePots: document.getElementById("side-pots"),
  banner: document.getElementById("banner"),
  heroCards: document.getElementById("hero-cards"),
  heroAvatar: document.getElementById("hero-avatar"),
  heroName: document.getElementById("hero-name"),
  heroChips: document.getElementById("hero-chips"),
  heroHint: document.getElementById("hero-hint"),
  timer: document.getElementById("timer"),
  timerText: document.getElementById("timer-text"),
  waitLine: document.getElementById("wait-line"),
  actionRow: document.getElementById("action-row"),
  foldBtn: document.getElementById("fold-btn"),
  checkBtn: document.getElementById("check-btn"),
  raiseBtn: document.getElementById("raise-btn"),
  allinBtn: document.getElementById("allin-btn"),
  raisePanel: document.getElementById("raise-panel"),
  raiseSlider: document.getElementById("raise-slider"),
  raiseValue: document.getElementById("raise-value"),
  rebuyBtn: document.getElementById("rebuy-btn"),
  nextBtn: document.getElementById("next-btn"),
  sitTableBtn: document.getElementById("sit-table-btn"),
  muteBtn: document.getElementById("mute-btn"),
  toast: document.getElementById("toast"),
  fly: document.getElementById("fly-layer"),
  reactLayer: document.getElementById("react-layer"),
  drawer: document.getElementById("drawer"),
  drawerTitle: document.getElementById("drawer-title"),
  drawerBody: document.getElementById("drawer-body"),
  chatForm: document.getElementById("chat-form"),
  chatInput: document.getElementById("chat-input"),
  summary: document.getElementById("summary"),
  summaryText: document.getElementById("summary-text"),
  summaryList: document.getElementById("summary-list"),
};

const saved = loadSaved();
const params = new URLSearchParams(location.search);
let avatar = Number.isFinite(saved.avatar) ? saved.avatar : Math.floor(Math.random() * 6);
let muted = Boolean(saved.muted);
if (saved.name) els.name.value = saved.name;
if (params.get("room")) els.code.value = params.get("room").toUpperCase();

let ws = null;
let state = null;
let deadline = 0;
let serverSkew = 0;
let raiseOpen = false;
let lastHand = 0;
let lastCommunity = 0;
let lastPhase = "";
let lastLayoutKey = "";
let toastTimer = 0;
let drawerMode = "";
let seenReactions = new Set();
let audioCtx = null;
const voice = createVoice({
  send: (payload) => send(payload),
  toast: (text) => toast(text),
  getSelfId: () => state?.you || loadSaved().playerId,
});

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch { return {}; }
}
function saveSaved(patch) {
  localStorage.setItem(STORE, JSON.stringify({ ...loadSaved(), ...patch }));
}

function renderPicker() {
  els.picker.innerHTML = "";
  for (let i = 0; i < 6; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = i === avatar ? "picked" : "";
    btn.dataset.avatar = String(i);
    const img = document.createElement("img");
    img.src = `./assets/avatar-${i}.jpg`;
    img.alt = `头像 ${i + 1}`;
    btn.appendChild(img);
    btn.addEventListener("click", () => {
      avatar = i;
      saveSaved({ avatar });
      renderPicker();
    });
    els.picker.appendChild(btn);
  }
}
renderPicker();
els.muteBtn.textContent = muted ? "静音" : "声音";

function wsUrl() {
  const server = params.get("server");
  if (server) return server;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const dir = location.pathname.endsWith("/") ? location.pathname : location.pathname.replace(/\/[^/]*$/, "/");
  return `${proto}://${location.host}${dir}ws`;
}

function connect() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  ws = new WebSocket(wsUrl());
  ws.addEventListener("open", () => {
    lastPong = Date.now();
    const room = (params.get("room") || loadSaved().code || "").toUpperCase();
    const name = els.name.value.trim() || loadSaved().name;
    if (room && name && loadSaved().playerId && loadSaved().code === room) {
      send({ type: "join", code: room, name, playerId: loadSaved().playerId, avatar });
    }
  });
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "pong") {
      lastPong = Date.now();
      return;
    } else if (msg.type === "joined") {
      saveSaved({ code: msg.code, playerId: msg.playerId, name: els.name.value.trim() || loadSaved().name, avatar });
      const url = new URL(location.href);
      url.searchParams.set("room", msg.code);
      history.replaceState(null, "", url);
    } else if (msg.type === "state") {
      serverSkew = msg.serverNow - Date.now();
      deadline = msg.deadline || 0;
      const prev = state;
      state = msg.state;
      render(prev);
    } else if (msg.type === "error") {
      showError(msg.error);
    } else if (msg.type === "kicked") {
      toast(msg.error);
      leaveLocal();
    } else if (msg.type === "voiceSignal") {
      voice.onSignal(msg.from, msg.data);
    } else if (msg.type === "voiceAudio") {
      voice.onAudio(msg.from, msg.data, msg.rate);
    }
  });
  ws.addEventListener("close", () => setTimeout(connect, 800));
  startHeartbeat();
}

let heartbeatTimer = 0;
let lastPong = 0;

function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    if (!ws || ws.readyState !== 1) {
      connect();
      return;
    }
    if (lastPong && Date.now() - lastPong > 55000) {
      lastPong = 0;
      ws.close();
      return;
    }
    ws.send(JSON.stringify({ type: "ping" }));
  }, 20000);
}

function wakeConnection() {
  if (document.visibilityState === "hidden") return;
  if (!ws || ws.readyState === 2 || ws.readyState === 3) {
    connect();
    return;
  }
  if (ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" }));
}

document.addEventListener("visibilitychange", wakeConnection);
window.addEventListener("pageshow", wakeConnection);
window.addEventListener("online", wakeConnection);

function send(payload) {
  if (!ws || ws.readyState !== 1) {
    showError("还没连上牌桌，请稍后再试");
    connect();
    return;
  }
  ws.send(JSON.stringify(payload));
}

function showError(text) {
  els.homeError.textContent = text || "";
  toast(text);
}

function toast(text) {
  if (!text) return;
  els.toast.hidden = false;
  els.toast.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2200);
}

function playerName() {
  const name = els.name.value.trim();
  if (!name) {
    showError("先写下你的名字");
    return "";
  }
  saveSaved({ name, avatar });
  return name;
}

function whenOpen(fn) {
  connect();
  const wait = setInterval(() => {
    if (ws && ws.readyState === 1) {
      clearInterval(wait);
      fn();
    }
  }, 40);
}

document.getElementById("create-btn").addEventListener("click", () => {
  const name = playerName();
  if (!name) return;
  els.homeError.textContent = "";
  const settings = readCreateSettings();
  if (!settings) return;
  whenOpen(() => send({ type: "create", name, avatar, settings }));
});

document.getElementById("join-btn").addEventListener("click", () => {
  const name = playerName();
  const code = els.code.value.trim().toUpperCase();
  if (!name) return;
  if (!code) return showError("请输入房间号");
  const playerId = loadSaved().code === code ? loadSaved().playerId : undefined;
  whenOpen(() => send({ type: "join", code, name, avatar, playerId, spectate: els.spectate.checked }));
});

document.getElementById("start-btn").addEventListener("click", () => send({ type: "start" }));
document.getElementById("bot-btn").addEventListener("click", () => send({ type: "addBot" }));
document.getElementById("sit-btn").addEventListener("click", () => send({ type: "sit" }));
document.getElementById("sit-table-btn").addEventListener("click", () => send({ type: "sit" }));
document.getElementById("rematch-btn").addEventListener("click", () => send({ type: "rematch" }));
document.getElementById("leave-lobby-btn").addEventListener("click", leaveRoom);
document.getElementById("leave-table-btn").addEventListener("click", leaveRoom);
document.getElementById("copy-btn").addEventListener("click", copyInvite);
document.getElementById("copy-table-btn").addEventListener("click", copyInvite);
document.getElementById("copy-code-btn").addEventListener("click", copyCode);
document.getElementById("rebuy-btn").addEventListener("click", () => send({ type: "rebuy" }));
document.getElementById("next-btn").addEventListener("click", () => send({ type: "nextHand" }));
document.getElementById("summary-close").addEventListener("click", hideSummary);
els.summary.addEventListener("click", (event) => { if (event.target === els.summary) hideSummary(); });
document.getElementById("drawer-close").addEventListener("click", closeDrawer);
document.getElementById("rules-home-btn").addEventListener("click", () => openDrawer("rules"));
document.getElementById("rules-lobby-btn").addEventListener("click", () => openDrawer("rules"));
document.getElementById("rules-btn").addEventListener("click", () => openDrawer("rules"));
document.getElementById("board-lobby-btn").addEventListener("click", () => openDrawer("board"));
document.getElementById("board-btn").addEventListener("click", () => openDrawer("board"));
document.getElementById("chat-lobby-btn").addEventListener("click", () => openDrawer("chat"));
document.getElementById("chat-btn").addEventListener("click", () => openDrawer("chat"));
document.getElementById("log-btn").addEventListener("click", () => openDrawer("log"));
document.getElementById("log-lobby-btn").addEventListener("click", () => openDrawer("log"));

els.muteBtn.addEventListener("click", () => {
  muted = !muted;
  saveSaved({ muted });
  els.muteBtn.textContent = muted ? "静音" : "声音";
  if (!muted) beep(520, 0.05);
});

els.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (state?.you !== state?.hostId) {
    toast("只有房主可以改设置");
    return;
  }
  const settings = readFormSettings(els.settingsForm);
  const problem = settingsProblem(settings);
  if (problem) {
    toast(problem);
    return;
  }
  send({ type: "settings", settings });
});

function readFormSettings(form) {
  const data = new FormData(form);
  return {
    startingChips: Number(data.get("startingChips")),
    smallBlind: Number(data.get("smallBlind")),
    bigBlind: Number(data.get("bigBlind")),
    ante: Number(data.get("ante")),
    turnSeconds: Number(data.get("turnSeconds")),
    maxPlayers: Number(data.get("maxPlayers")),
    blindUp: String(data.get("blindUp") || "off"),
    blindEvery: Number(data.get("blindEvery")),
    blindStep: String(data.get("blindStep") || "double"),
    allowLateJoin: data.get("allowLateJoin") === "1",
    allowRebuy: data.get("allowRebuy") === "1",
    showdownSeconds: Number(data.get("showdownSeconds")),
    nextHandSeconds: Number(data.get("nextHandSeconds")),
  };
}

function readCreateSettings() {
  const settings = {
    startingChips: Number(document.getElementById("create-chips").value),
    smallBlind: Number(document.getElementById("create-sb").value),
    bigBlind: Number(document.getElementById("create-bb").value),
    ante: Number(document.getElementById("create-ante").value),
    turnSeconds: Number(document.getElementById("create-turn").value),
    maxPlayers: Number(document.getElementById("create-max").value),
    blindUp: document.getElementById("create-blind-up").value,
    blindEvery: Number(document.getElementById("create-blind-every").value),
    blindStep: document.getElementById("create-blind-step").value,
    allowLateJoin: document.getElementById("create-late").value === "1",
    allowRebuy: document.getElementById("create-rebuy").value === "1",
    showdownSeconds: Number(document.getElementById("create-show").value),
    nextHandSeconds: Number(document.getElementById("create-next").value),
  };
  const problem = settingsProblem(settings);
  if (problem) {
    showError(problem);
    return null;
  }
  return settings;
}

function settingsProblem(settings) {
  const chips = settings.startingChips;
  const small = settings.smallBlind;
  const big = settings.bigBlind;
  const ante = settings.ante;
  if (!Number.isInteger(chips) || chips < 1 || chips > 1000000) return "起始筹码请填 1 到 1000000 的整数";
  if (!Number.isInteger(small) || small < 1 || small > 1000000) return "小盲请填 1 到 1000000 的整数";
  if (!Number.isInteger(big) || big < 1 || big > 1000000) return "大盲请填 1 到 1000000 的整数";
  if (!Number.isInteger(ante) || ante < 0) return "前注请填整数，没有前注就填 0";
  if (big < small) return "大盲不能小于小盲";
  if (ante > big) return "前注请填 0 到大盲之间的整数";
  if (chips < big + ante) return ante > 0 ? "起始筹码不能小于大盲加前注" : "起始筹码不能小于大盲";
  if (!Number.isInteger(settings.turnSeconds) || settings.turnSeconds < 10 || settings.turnSeconds > 120) return "思考时间请填 10 到 120 秒";
  if (!Number.isInteger(settings.maxPlayers) || settings.maxPlayers < 2 || settings.maxPlayers > 9) return "人数上限请填 2 到 9";
  if (!Number.isInteger(settings.showdownSeconds) || settings.showdownSeconds < 3 || settings.showdownSeconds > 30) return "摊牌停留请填 3 到 30 秒";
  if (!Number.isInteger(settings.nextHandSeconds) || settings.nextHandSeconds < 3 || settings.nextHandSeconds > 30) return "下一手间隔请填 3 到 30 秒";
  if (settings.blindUp === "hands" && (!Number.isInteger(settings.blindEvery) || settings.blindEvery < 1 || settings.blindEvery > 60)) return "按手数上涨时，间隔请填 1 到 60 手";
  if (settings.blindUp === "minutes" && (!Number.isInteger(settings.blindEvery) || settings.blindEvery < 1 || settings.blindEvery > 120)) return "按时间上涨时，间隔请填 1 到 120 分钟";
  return "";
}

els.chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;
  send({ type: "chat", text });
  els.chatInput.value = "";
});

document.getElementById("emoji-row").addEventListener("click", (event) => {
  const btn = event.target.closest("button");
  if (!btn) return;
  send({ type: "react", emoji: btn.dataset.emoji });
});

els.foldBtn.addEventListener("click", () => { beep(180, 0.06); send({ type: "action", action: { type: "fold" } }); });
els.checkBtn.addEventListener("click", () => {
  const legal = state?.legal;
  if (!legal) return;
  beep(420, 0.05);
  send({ type: "action", action: { type: legal.check ? "check" : "call" } });
});
els.allinBtn.addEventListener("click", () => { beep(260, 0.08); send({ type: "action", action: { type: "allin" } }); });
els.raiseBtn.addEventListener("click", () => {
  raiseOpen = true;
  syncRaise();
  renderActions();
});
document.getElementById("raise-cancel").addEventListener("click", () => {
  raiseOpen = false;
  renderActions();
});
document.getElementById("raise-ok").addEventListener("click", () => {
  beep(640, 0.06);
  send({ type: "action", action: { type: "raise", amount: Number(els.raiseSlider.value) } });
  raiseOpen = false;
});
els.raiseSlider.addEventListener("input", () => {
  els.raiseValue.textContent = els.raiseSlider.value;
});

function leaveRoom() {
  send({ type: "leave" });
  leaveLocal();
}

function leaveLocal() {
  voice.leave();
  state = null;
  saveSaved({ code: "", playerId: "" });
  const url = new URL(location.href);
  url.searchParams.delete("room");
  history.replaceState(null, "", url);
  closeDrawer();
  hideSummary();
  showScreen("home");
}

function inviteLink() {
  const url = new URL(location.href);
  url.searchParams.set("room", state.code);
  url.searchParams.delete("server");
  return url.toString();
}

async function copyText(text, ok) {
  try {
    await navigator.clipboard.writeText(text);
    els.copyHint.textContent = ok;
    toast(ok);
  } catch {
    els.copyHint.textContent = text;
    toast("请手动复制");
  }
}
function copyInvite() { if (state) copyText(inviteLink(), "邀请链接已复制"); }
function copyCode() { if (state) copyText(state.code, "房间号已复制"); }

function showScreen(name) {
  els.home.hidden = name !== "home";
  els.lobby.hidden = name !== "lobby";
  els.table.hidden = name !== "table";
}

function avatarSrc(player) {
  const index = Number.isFinite(player?.avatar) ? player.avatar : 0;
  return `./assets/avatar-${index % 6}.jpg`;
}

function cardNode(code, size, faceDown) {
  const card = document.createElement("div");
  const red = code && (code[1] === "h" || code[1] === "d");
  card.className = `card ${size || ""} ${faceDown || !code ? "facedown" : ""} ${red ? "red" : ""}`.trim();
  const rank = code ? code[0].replace("T", "10") : "";
  const suit = code ? SUIT[code[1]] : "";
  card.dataset.code = code || "";
  card.innerHTML = `<div class="card-inner"><div class="card-face"><span class="rank">${rank}</span><span class="suit-mini">${suit}</span><span class="suit-big">${suit}</span></div><div class="card-back"></div></div>`;
  return card;
}

function paintCard(node, code, faceDown) {
  const red = Boolean(code && (code[1] === "h" || code[1] === "d"));
  node.dataset.code = code || "";
  node.classList.toggle("facedown", Boolean(faceDown || !code));
  node.classList.toggle("red", red);
  const rank = code ? code[0].replace("T", "10") : "";
  const suit = code ? SUIT[code[1]] : "";
  const rankEl = node.querySelector(".rank");
  const mini = node.querySelector(".suit-mini");
  const big = node.querySelector(".suit-big");
  if (rankEl && rankEl.textContent !== rank) rankEl.textContent = rank;
  if (mini && mini.textContent !== suit) mini.textContent = suit;
  if (big && big.textContent !== suit) big.textContent = suit;
}

function chipClass(amount) {
  if (amount >= 500) return "c500";
  if (amount >= 100) return "c100";
  if (amount >= 25) return "c25";
  if (amount >= 5) return "c5";
  return "c1";
}

function renderChips(target, amount) {
  const key = String(amount || 0);
  if (target.dataset.amount === key) return;
  target.dataset.amount = key;
  target.innerHTML = "";
  if (!amount) return;
  const n = Math.min(4, Math.max(1, Math.ceil(Math.log10(amount + 1))));
  for (let i = 0; i < n; i++) {
    const chip = document.createElement("i");
    chip.className = `chip ${chipClass(amount)}`;
    target.appendChild(chip);
  }
}

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

function streetName(street) {
  return { preflop: "翻牌前", flop: "翻牌", turn: "转牌", river: "河牌", showdown: "摊牌" }[street] || "";
}

function viewportSize() {
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width || window.innerWidth),
    height: Math.round(vv?.height || window.innerHeight),
    left: Math.round(vv?.offsetLeft || 0),
    top: Math.round(vv?.offsetTop || 0),
  };
}

function opponentSeatCount() {
  if (!state) return 0;
  const order = orderedPlayers();
  return state.spectator ? order.length : Math.max(0, order.length - 1);
}

function applyTableDensity() {
  const table = els.table;
  if (!table) return;
  const { width, height } = viewportSize();
  const opponents = opponentSeatCount();
  const landscape = width > height && height <= 540;
  const stage = document.querySelector(".table-stage");
  const stageRect = stage && !table.hidden ? stage.getBoundingClientRect() : null;
  const flat = landscape || Boolean(stageRect && stageRect.height > 40 && stageRect.height < 360);
  const tight = width <= 360 || height <= 640 || opponents >= 7 || flat || Boolean(stageRect && stageRect.height > 40 && stageRect.height < 400);
  const compact = !tight && (width <= 430 || height <= 780 || opponents >= 5 || landscape);
  table.classList.toggle("is-tight", Boolean(tight));
  table.classList.toggle("is-compact", Boolean(compact));
  table.classList.toggle("is-crowded", opponents >= 6);
  table.classList.toggle("is-flat", Boolean(flat));
}

function rectOf(node) {
  const box = node.getBoundingClientRect();
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
}

function unionBoxes(boxes) {
  const live = boxes.filter((box) => box && box.width > 0 && box.height > 0);
  if (!live.length) return null;
  const left = Math.min(...live.map((box) => box.left));
  const top = Math.min(...live.map((box) => box.top));
  const right = Math.max(...live.map((box) => box.right));
  const bottom = Math.max(...live.map((box) => box.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function seatBody(seat) {
  const parts = [seat.querySelector(".avatar-wrap"), seat.querySelector(".seat-meta"), seat.querySelector(".hole"), seat.querySelector(".bust-badge")];
  return unionBoxes(parts.map((node) => (node ? rectOf(node) : null))) || rectOf(seat);
}

function seatExtent(seat) {
  const parts = [seatBody(seat), seat.querySelector(".bet-spot") ? rectOf(seat.querySelector(".bet-spot")) : null, seat.querySelector(".bust-badge") ? rectOf(seat.querySelector(".bust-badge")) : null];
  return unionBoxes(parts) || rectOf(seat);
}

function overlapArea(a, b, pad = 0) {
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left) - pad;
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) - pad;
  if (x <= 0 || y <= 0) return 0;
  return x * y;
}

function shiftSeat(seat, dx, dy, rect) {
  if (!dx && !dy) return;
  const left = Number.parseFloat(seat.style.left) || 50;
  const top = Number.parseFloat(seat.style.top) || 50;
  seat.style.left = `${left + (dx / rect.stageWidth) * 100}%`;
  seat.style.top = `${top + (dy / rect.stageHeight) * 100}%`;
}

function markSeatSide(seat, x, rect) {
  const side = x < rect.width * 0.38 ? "left" : x > rect.width * 0.62 ? "right" : "top";
  seat.classList.remove("side-left", "side-right", "side-top");
  seat.classList.add(`side-${side}`);
}

function aimSeatBets(stageRect) {
  const seats = [...(els.seats?.querySelectorAll(".seat:not(.hero)") || [])];
  const sx = stageRect.left + stageRect.width / 2;
  const sy = stageRect.top + stageRect.height / 2;
  seats.forEach((seat) => {
    const body = seatBody(seat);
    const cx = (body.left + body.right) / 2;
    const cy = (body.top + body.bottom) / 2;
    const dx = sx - cx;
    const dy = sy - cy;
    seat.classList.remove("bet-left", "bet-right", "bet-above", "bet-below");
    if (Math.abs(dx) > Math.abs(dy) + 10) seat.classList.add(dx > 0 ? "bet-right" : "bet-left");
    else seat.classList.add(dy >= 0 ? "bet-below" : "bet-above");
  });
}

function centerKeepOut(stageRect) {
  const nodes = [document.querySelector(".pot"), document.querySelector(".community"), document.querySelector(".banner")];
  const box = unionBoxes(nodes.map((node) => {
    if (!node || node.hidden || !node.getClientRects().length) return null;
    return rectOf(node);
  }));
  if (!box) {
    return {
      left: stageRect.left + stageRect.width * 0.32,
      right: stageRect.left + stageRect.width * 0.68,
      top: stageRect.top + stageRect.height * 0.34,
      bottom: stageRect.top + stageRect.height * 0.7,
    };
  }
  const pad = 6;
  return {
    left: box.left - pad,
    right: box.right + pad,
    top: box.top - pad,
    bottom: box.bottom + pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

function clampSeat(seat, rect) {
  const box = seatExtent(seat);
  const left = rect.stageLeft ?? rect.left;
  const top = rect.stageTop ?? rect.top;
  const right = left + (rect.stageWidth ?? rect.width);
  const bottom = top + (rect.stageHeight ?? rect.height);
  const width = right - left;
  const height = bottom - top;
  let dx = 0;
  let dy = 0;
  if (box.width >= width - 4) dx = left + width / 2 - (box.left + box.width / 2);
  else {
    if (box.left < left + 2) dx = left + 2 - box.left;
    else if (box.right > right - 2) dx = right - 2 - box.right;
  }
  if (box.height >= height - 4) dy = top + height / 2 - (box.top + box.height / 2);
  else {
    if (box.top < top + 2) dy = top + 2 - box.top;
    else if (box.bottom > bottom - 2) dy = bottom - 2 - box.bottom;
  }
  shiftSeat(seat, dx, dy, rect);
}

function pushSeatFromKeepOut(seat, rect, keep) {
  const box = seatExtent(seat);
  if (!overlapArea(box, keep)) return;
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  const kx = (keep.left + keep.right) / 2;
  const ky = (keep.top + keep.bottom) / 2;
  const options = [
    { dx: keep.left - box.right - 2, dy: 0, side: "left" },
    { dx: keep.right - box.left + 2, dy: 0, side: "right" },
    { dx: 0, dy: keep.top - box.bottom - 2, side: "up" },
    { dx: 0, dy: keep.bottom - box.top + 2, side: "down" },
  ];
  const prefer = Math.abs(cy - ky) >= Math.abs(cx - kx) ? (cy < ky ? "up" : "down") : (cx < kx ? "left" : "right");
  const preferred = options.find((item) => item.side === prefer);
  const fits = (item) => {
    const next = {
      left: box.left + item.dx,
      right: box.right + item.dx,
      top: box.top + item.dy,
      bottom: box.bottom + item.dy,
    };
    return next.left >= rect.left - 1 && next.right <= rect.right + 1 && next.top >= rect.top - 1 && next.bottom <= rect.bottom + 1;
  };
  const outward = (preferred && fits(preferred) ? preferred : null)
    || options.filter(fits).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))[0]
    || preferred
    || options[0];
  shiftSeat(seat, outward.dx, outward.dy, rect);
}

function separateSeats(seats, rect) {
  for (let i = 0; i < seats.length; i++) {
    for (let j = i + 1; j < seats.length; j++) {
      const a = seatExtent(seats[i]);
      const b = seatExtent(seats[j]);
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapX <= 1 || overlapY <= 1) continue;
      if (overlapX < overlapY) {
        const dir = (a.left + a.right) <= (b.left + b.right) ? -1 : 1;
        const push = overlapX / 2 + 1;
        shiftSeat(seats[i], dir * push, 0, rect);
        shiftSeat(seats[j], -dir * push, 0, rect);
      } else {
        const dir = (a.top + a.bottom) <= (b.top + b.bottom) ? -1 : 1;
        const push = overlapY / 2 + 1;
        shiftSeat(seats[i], 0, dir * push, rect);
        shiftSeat(seats[j], 0, -dir * push, rect);
      }
    }
  }
}

function layoutIsClean(seats, rect, keep) {
  const boxes = seats.map(seatExtent);
  const left = rect.stageLeft ?? rect.left;
  const top = rect.stageTop ?? rect.top;
  const right = left + (rect.stageWidth ?? rect.width);
  const bottom = top + (rect.stageHeight ?? rect.height);
  for (const box of boxes) {
    if (box.left < left - 1 || box.right > right + 1 || box.top < top - 1 || box.bottom > bottom + 1) return false;
    if (overlapArea(box, keep, -1) > 12) return false;
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlapArea(boxes[i], boxes[j], -1) > 16) return false;
    }
  }
  return true;
}

function placeSeatsOnRail(seats, rect) {
  const bodies = seats.map(seatBody);
  const sw = Math.max(...bodies.map((item) => item.width), 36);
  const sh = Math.max(...bodies.map((item) => item.height), 36);
  const pad = 4;
  const rx = Math.max(8, rect.width / 2 - sw / 2 - pad);
  const ry = Math.max(8, rect.height / 2 - sh / 2 - pad);
  const cx = (rect.left - rect.stageLeft) + rect.width / 2;
  const cy = (rect.top - rect.stageTop) + rect.height / 2;
  const n = seats.length;
  seats.forEach((seat, index) => {
    let deg = 270;
    if (n === 1) {
      const x = cx;
      const y = (rect.top - rect.stageTop) + sh / 2 + pad;
      seat.style.left = `${(x / rect.stageWidth) * 100}%`;
      seat.style.top = `${(y / rect.stageHeight) * 100}%`;
      markSeatSide(seat, x, { width: rect.stageWidth });
      return;
    }
    if (n === 2) deg = index === 0 ? 208 : 332;
    else if (n > 1) {
      const start = n >= 6 ? 148 : 168;
      const end = n >= 6 ? 392 : 372;
      deg = start + ((end - start) * index) / (n - 1);
    }
    const rad = (deg * Math.PI) / 180;
    const x = cx + Math.cos(rad) * rx;
    const y = cy + Math.sin(rad) * ry;
    seat.style.left = `${(x / rect.stageWidth) * 100}%`;
    seat.style.top = `${(y / rect.stageHeight) * 100}%`;
    markSeatSide(seat, x, { width: rect.stageWidth });
  });
}

function resolveSeatLayout(seats, rect) {
  const keep = centerKeepOut(rect);
  for (let pass = 0; pass < 28; pass++) {
    seats.forEach((seat) => pushSeatFromKeepOut(seat, rect, keep));
    separateSeats(seats, rect);
    seats.forEach((seat) => clampSeat(seat, rect));
    aimSeatBets(rect);
  }
  seats.forEach((seat) => {
    const x = ((Number.parseFloat(seat.style.left) || 50) / 100) * rect.stageWidth;
    markSeatSide(seat, x, { width: rect.stageWidth });
  });
  return layoutIsClean(seats, rect, centerKeepOut(rect));
}

function layoutSeats() {
  const stage = document.querySelector(".table-stage");
  const seats = [...(els.seats?.querySelectorAll(".seat:not(.hero)") || [])];
  if (!stage || !seats.length) return;
  applyTableDensity();
  const stageRect = stage.getBoundingClientRect();
  const felt = document.querySelector(".table-felt");
  const feltRect = felt?.getBoundingClientRect();
  const bounds = feltRect && feltRect.width > 40 && feltRect.height > 40 ? feltRect : stageRect;
  const rect = {
    left: bounds.left,
    top: bounds.top,
    right: bounds.right,
    bottom: bounds.bottom,
    width: bounds.width,
    height: bounds.height,
    stageLeft: stageRect.left,
    stageTop: stageRect.top,
    stageWidth: stageRect.width,
    stageHeight: stageRect.height,
  };
  if (rect.width < 40 || rect.height < 40) return;

  const scales = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52, 0.46];
  for (const scale of scales) {
    seats.forEach((seat) => {
      seat.style.transform = scale === 1 ? "translate(-50%, -50%)" : `translate(-50%, -50%) scale(${scale})`;
    });
    placeSeatsOnRail(seats, rect);
    aimSeatBets(rect);
    const clean = resolveSeatLayout(seats, rect);
    if (seats.length === 1) {
      const body = seatBody(seats[0]);
      const cx = (rect.left - rect.stageLeft) + rect.width / 2;
      const y = (rect.top - rect.stageTop) + body.height / 2 + 4;
      seats[0].style.left = `${(cx / rect.stageWidth) * 100}%`;
      seats[0].style.top = `${(y / rect.stageHeight) * 100}%`;
      seats[0].classList.remove("bet-left", "bet-right", "bet-above", "bet-below", "side-left", "side-right", "side-top");
      seats[0].classList.add("bet-below", "side-top");
      clampSeat(seats[0], rect);
      const box = seatExtent(seats[0]);
      const upper = box.top + box.height / 2 < rect.top + rect.height * 0.42;
      if (upper && layoutIsClean(seats, rect, centerKeepOut(rect))) return;
      continue;
    }
    if (clean) return;
  }
}

function orderedPlayers() {
  const you = state.players.find((p) => p.id === state.you);
  const list = state.players.slice().sort((a, b) => a.seat - b.seat);
  if (!you) return list;
  const idx = list.findIndex((p) => p.id === you.id);
  if (idx < 0) return list;
  return list.slice(idx).concat(list.slice(0, idx));
}

function render(prev) {
  if (!state) return;
  const inLobby = state.phase === "lobby";
  showScreen(inLobby ? "lobby" : "table");
  if (inLobby) renderLobby();
  else renderTable(prev);
  if (drawerMode) fillDrawer();
  voice.sync(state.voice || []);
  playStateSounds(prev);
  showReactions();
  maybeSummary(prev);
  noteBusts(prev);
}

function noteBusts(prev) {
  const busts = state.busts || [];
  const before = prev?.busts?.length || 0;
  if (!prev || busts.length <= before) return;
  const fresh = busts.slice(before);
  toast(fresh.length > 2
    ? `${fresh.slice(0, 2).map((item) => item.name).join("、")} 等 ${fresh.length} 人筹码已清空`
    : fresh.map((item) => `${item.name} 筹码已清空`).join("，"));
}

function settingsRows() {
  const s = state.settings || {};
  const rise = s.blindUp === "hands"
    ? `每 ${s.blindEvery} 手上涨，${s.blindStep === "add" ? "每级加上起始盲注" : "每级翻倍"}`
    : s.blindUp === "minutes"
      ? `每 ${s.blindEvery} 分钟上涨，${s.blindStep === "add" ? "每级加上起始盲注" : "每级翻倍"}`
      : "不自动上涨";
  return [
    ["起始筹码", String(s.startingChips ?? "")],
    ["小盲 / 大盲", `${s.smallBlind ?? ""} / ${s.bigBlind ?? ""}`],
    ["前注", s.ante ? String(s.ante) : "无"],
    ["思考时间", `${s.turnSeconds ?? ""} 秒`],
    ["人数上限", `${s.maxPlayers ?? ""} 人`],
    ["盲注上涨", rise],
    ["中途入座", s.allowLateJoin === false ? "不允许" : "允许，下一手入座"],
    ["补码", s.allowRebuy === false ? "不允许" : "允许"],
    ["摊牌停留", `${s.showdownSeconds ?? ""} 秒`],
    ["下一手间隔", `${s.nextHandSeconds ?? ""} 秒`],
  ];
}

function renderSettingsSummary() {
  els.settingsLine.innerHTML = "";
  for (const [label, value] of settingsRows()) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    els.settingsLine.append(dt, dd);
  }
}

function bustBadge(count) {
  const n = Number(count) || 0;
  if (n <= 0) return null;
  const badge = document.createElement("span");
  badge.className = "bust-badge";
  badge.textContent = `清空×${n}`;
  badge.title = `筹码被清空 ${n} 次`;
  return badge;
}

function renderLobby() {
  els.lobbyCode.textContent = state.code;
  renderSettingsSummary();
  const host = state.you === state.hostId;
  els.startBtn.hidden = !host;
  els.botBtn.hidden = !host;
  els.rematchBtn.hidden = !host || !state.handNumber;
  const canSit = state.spectator && (state.handNumber === 0 || state.settings?.allowLateJoin !== false);
  els.sitBtn.hidden = !canSit;
  els.startBtn.disabled = state.players.filter((p) => p.chips > 0).length < 2;
  const canEdit = host && state.handNumber === 0 && state.phase === "lobby";
  els.settingsForm.hidden = !canEdit;
  const readonly = document.getElementById("settings-readonly");
  readonly.textContent = canEdit
    ? "房主设置，保存后全员使用同一套牌桌规则。"
    : host
      ? "开局后不能再改。当前设置全员相同。"
      : "牌桌设置由房主决定，全员相同。你只能查看。";
  if (canEdit && state.settings && document.activeElement?.form !== els.settingsForm) {
    const form = els.settingsForm;
    const s = state.settings;
    form.startingChips.value = s.startingChips;
    form.smallBlind.value = s.smallBlind;
    form.bigBlind.value = s.bigBlind;
    form.ante.value = s.ante;
    form.turnSeconds.value = s.turnSeconds;
    form.maxPlayers.value = s.maxPlayers;
    form.blindUp.value = s.blindUp || "off";
    form.blindEvery.value = s.blindEvery;
    form.blindStep.value = s.blindStep || "double";
    form.allowLateJoin.value = s.allowLateJoin === false ? "0" : "1";
    form.allowRebuy.value = s.allowRebuy === false ? "0" : "1";
    form.showdownSeconds.value = s.showdownSeconds;
    form.nextHandSeconds.value = s.nextHandSeconds;
  }
  els.lobbySeats.innerHTML = "";
  for (const player of state.players) {
    const li = document.createElement("li");
    const face = document.createElement("div");
    face.className = "lobby-avatar";
    const img = document.createElement("img");
    img.src = avatarSrc(player);
    img.alt = "";
    face.appendChild(img);
    const bust = bustBadge(player.bustCount);
    if (bust) li.classList.add("has-bust");
    const name = document.createElement("div");
    name.textContent = `${player.name}${player.id === state.you ? "（你）" : ""} · ${player.chips}`;
    const tag = document.createElement("span");
    if (host && player.id !== state.you) {
      const kick = document.createElement("button");
      kick.type = "button";
      kick.className = "kick";
      kick.textContent = "请离";
      kick.addEventListener("click", () => send({ type: "kick", targetId: player.id }));
      tag.replaceWith(kick);
      li.append(face, ...(bust ? [bust] : []), name, kick);
    } else {
      const voiceInfo = (state.voice || []).find((item) => item.id === player.id);
      tag.textContent = voiceInfo
        ? (voiceInfo.speaking ? "说话中" : voiceInfo.muted ? "语音闭麦" : "语音中")
        : (player.isHost ? "房主" : player.isBot ? "电脑" : player.connected ? "已入座" : "离线");
      li.append(face, ...(bust ? [bust] : []), name, tag);
    }
    els.lobbySeats.appendChild(li);
  }
  const watchers = state.spectators || [];
  els.spectatorLine.textContent = watchers.length
    ? `旁观：${watchers.map((s) => s.name).join("、")}`
    : "暂无旁观";
}

function cardIsWinner(code) {
  return Boolean(code && state.winners?.some((w) => w.cards?.includes(code)));
}

function syncCardRow(container, codes, size, faceDown, animateNew) {
  const reduce = prefersReducedMotion();
  while (container.children.length > codes.length) container.lastElementChild.remove();
  codes.forEach((code, index) => {
    let node = container.children[index];
    const down = Boolean(faceDown || !code);
    if (!node) {
      node = cardNode(code, size, down);
      if (animateNew && !reduce) node.classList.add(down ? "deal" : "flip-in", "deal");
      container.appendChild(node);
    } else if ((node.dataset.code || "") !== (code || "") || node.classList.contains("facedown") !== down) {
      paintCard(node, code, down);
      if (animateNew && !reduce) {
        node.classList.remove("deal", "flip-in");
        void node.offsetWidth;
        node.classList.add(down ? "deal" : "flip-in", "deal");
      }
    }
    node.classList.toggle("win", cardIsWinner(code) && !down);
  });
}

function syncSeat(player, animateDeal) {
  let seat = els.seats.querySelector(`.seat[data-player="${CSS.escape(player.id)}"]`);
  if (!seat) {
    seat = document.createElement("div");
    seat.className = "seat side-top";
    seat.style.left = "50%";
    seat.style.top = "28%";
    seat.dataset.player = player.id;
    seat.innerHTML = `<div class="avatar-wrap"><img class="avatar" alt=""></div><div class="seat-meta"><div class="seat-name"></div><div class="seat-chips"></div><div class="seat-action"></div></div><div class="hole"></div>`;
    els.seats.appendChild(seat);
  }
  seat.dataset.seat = String(player.seat);
  seat.classList.toggle("acting", player.seat === state.toActSeat);
  seat.classList.toggle("folded", Boolean(player.folded));
  seat.classList.toggle("winner", Boolean(state.winners?.some((w) => w.id === player.id)));

  const wrap = seat.querySelector(".avatar-wrap");
  const img = wrap.querySelector(".avatar");
  const src = avatarSrc(player);
  if (img.getAttribute("src") !== src) img.src = src;
  const bustCount = Number(player.bustCount) || 0;
  let badge = wrap.querySelector(".bust-badge");
  if (bustCount <= 0) badge?.remove();
  else {
    if (!badge) {
      badge = bustBadge(bustCount);
      wrap.appendChild(badge);
    } else if (badge.textContent !== `清空×${bustCount}`) {
      badge.textContent = `清空×${bustCount}`;
      badge.title = `筹码被清空 ${bustCount} 次`;
    }
  }
  const dealer = player.seat === state.dealerSeat && state.handNumber;
  let dealerBtn = wrap.querySelector(".dealer-btn");
  if (dealer && !dealerBtn) {
    dealerBtn = document.createElement("span");
    dealerBtn.className = "dealer-btn";
    dealerBtn.textContent = "D";
    wrap.appendChild(dealerBtn);
  } else if (!dealer) dealerBtn?.remove();

  seat.querySelector(".seat-name").textContent = player.name;
  seat.querySelector(".seat-chips").textContent = `${player.chips}${player.waiting ? " · 下一手" : ""}`;
  seat.querySelector(".seat-action").textContent = player.connected ? (player.lastAction || "") : "离线";

  const hole = seat.querySelector(".hole");
  const codes = [];
  if (player.cardCount) {
    for (let i = 0; i < player.cardCount; i++) codes.push(player.holeCards ? player.holeCards[i] : null);
  }
  syncCardRow(hole, codes, "small", false, animateDeal);
  hole.querySelectorAll(".card").forEach((node, index) => {
    const code = codes[index];
    node.classList.toggle("win", Boolean(player.revealed && cardIsWinner(code)));
  });

  let bet = seat.querySelector(".bet-spot");
  if (player.bet > 0) {
    if (!bet) {
      bet = document.createElement("div");
      bet.className = "bet-spot";
      bet.innerHTML = `<span class="chip-stack"></span><span class="bet-amount"></span>`;
      seat.appendChild(bet);
    }
    renderChips(bet.querySelector(".chip-stack"), player.bet);
    bet.querySelector(".bet-amount").textContent = String(player.bet);
  } else bet?.remove();
}

function renderTable(prev) {
  els.tableCode.textContent = `房间 ${state.code} · ${state.smallBlind}/${state.bigBlind}`;
  els.handLabel.textContent = state.handNumber
    ? `第 ${state.handNumber} 手 · ${streetName(state.street)}`
    : "等待开局";
  els.potAmount.textContent = String(state.pot || 0);
  renderChips(els.potChips, state.pot);
  const pots = state.sidePots || [];
  els.sidePots.textContent = pots.length > 1 ? pots.map((p) => `${p.label} ${p.amount}`).join(" · ") : "";

  const dealtNewHand = state.handNumber !== lastHand;
  const newCommunity = state.community.length > lastCommunity || dealtNewHand;
  if (dealtNewHand && state.community.length === 0) els.community.replaceChildren();
  syncCardRow(els.community, state.community, "", false, newCommunity && !dealtNewHand ? true : dealtNewHand);

  if (state.resultText && (state.phase === "showdown" || state.phase === "hand_pause" || state.phase === "lobby")) {
    els.banner.hidden = false;
    els.banner.textContent = state.resultText;
  } else {
    els.banner.hidden = true;
  }

  applyTableDensity();
  const visible = orderedPlayers().filter((player, index) => state.spectator || index !== 0);
  const keep = new Set(visible.map((player) => player.id));
  [...els.seats.querySelectorAll(".seat")].forEach((seat) => {
    if (!keep.has(seat.dataset.player)) seat.remove();
  });
  visible.forEach((player) => syncSeat(player, dealtNewHand));

  const stage = document.querySelector(".table-stage");
  const layoutKey = `${visible.map((player) => player.id).join(",")}|${Math.round(stage?.clientWidth || 0)}x${Math.round(stage?.clientHeight || 0)}|${els.table.className}`;
  if (layoutKey !== lastLayoutKey) {
    lastLayoutKey = layoutKey;
    layoutSeats();
    requestAnimationFrame(() => {
      if (!els.table.hidden) layoutSeats();
    });
  }

  const you = state.players.find((p) => p.id === state.you);
  const heroSrc = you ? avatarSrc(you) : `./assets/avatar-${avatar}.jpg`;
  if (els.heroAvatar.getAttribute("src") !== heroSrc) els.heroAvatar.src = heroSrc;
  const heroWrap = els.heroAvatar.parentElement;
  const heroCount = Number(you?.bustCount) || 0;
  let heroBadge = heroWrap.querySelector(".bust-badge");
  if (heroCount <= 0) heroBadge?.remove();
  else if (!heroBadge) heroWrap.appendChild(bustBadge(heroCount));
  else if (heroBadge.textContent !== `清空×${heroCount}`) {
    heroBadge.textContent = `清空×${heroCount}`;
    heroBadge.title = `筹码被清空 ${heroCount} 次`;
  }
  const heroCodes = you?.holeCards || [];
  syncCardRow(els.heroCards, heroCodes, "hero-size", false, dealtNewHand);
  els.heroName.textContent = you ? you.name : "旁观";
  els.heroChips.textContent = you ? `筹码 ${you.chips}` : "你在旁观，看不到未公开的底牌";
  els.heroHint.textContent = state.spectator ? "" : (state.hint || (you?.folded ? "已弃牌" : you?.lastAction || ""));

  maybeFlyChips(prev);
  lastHand = state.handNumber;
  lastCommunity = state.community.length;
  lastPhase = state.phase;
  renderActions();
  tickTimer();
}

function maybeFlyChips(prev) {
  if (!prev || prev.handNumber !== state.handNumber) return;
  const prevBets = prev.players.reduce((sum, p) => sum + p.bet, 0);
  const nowBets = state.players.reduce((sum, p) => sum + p.bet, 0);
  if (prevBets > 0 && nowBets === 0) flyToPot();
}

function flyToPot() {
  const stage = document.querySelector(".table-stage").getBoundingClientRect();
  const chip = document.createElement("i");
  chip.className = "fly-chip";
  chip.style.left = `${stage.width / 2 - 8}px`;
  chip.style.top = `${stage.height * 0.72}px`;
  els.fly.appendChild(chip);
  if (prefersReducedMotion()) {
    chip.remove();
    return;
  }
  requestAnimationFrame(() => {
    chip.style.transform = `translate(0, ${-stage.height * 0.28}px)`;
    chip.style.opacity = "0.2";
  });
  setTimeout(() => chip.remove(), 600);
  beep(300, 0.04);
}

function syncRaise() {
  const legal = state?.legal;
  if (!legal) return;
  els.raiseSlider.min = String(legal.minRaiseTo);
  els.raiseSlider.max = String(legal.maxRaiseTo);
  els.raiseSlider.step = "10";
  const next = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, Number(els.raiseSlider.value) || legal.minRaiseTo));
  els.raiseSlider.value = String(next);
  els.raiseValue.textContent = String(next);
}

function renderActions() {
  const legal = state?.legal;
  const you = state?.players.find((p) => p.id === state.you);
  const host = state.you === state.hostId;
  const rebuyOpen = state.settings?.allowRebuy !== false;
  els.rebuyBtn.hidden = !(rebuyOpen && you && you.chips <= 0 && state.phase !== "betting" && state.phase !== "runout");
  const ready = state.players.filter((p) => p.chips > 0).length;
  els.nextBtn.hidden = !(host && ready >= 2 && (state.phase === "hand_pause" || state.phase === "showdown"));
  const canSit = state.spectator && (state.handNumber === 0 || state.settings?.allowLateJoin !== false);
  els.sitTableBtn.hidden = !canSit;
  if (!legal) {
    raiseOpen = false;
    els.actionRow.hidden = true;
    els.raisePanel.hidden = true;
    els.waitLine.hidden = false;
    els.waitLine.textContent = waitLineText(you);
    return;
  }
  els.waitLine.hidden = true;
  if (raiseOpen && legal.raise) {
    els.actionRow.hidden = true;
    els.raisePanel.hidden = false;
    syncRaise();
    return;
  }
  raiseOpen = false;
  els.raisePanel.hidden = true;
  els.actionRow.hidden = false;
  els.checkBtn.textContent = legal.check ? "过牌" : `跟注 ${legal.callAmount}`;
  els.raiseBtn.disabled = !legal.raise;
}

function secondsLeft() {
  if (!deadline) return 0;
  return Math.max(0, Math.ceil((deadline - (Date.now() + serverSkew)) / 1000));
}

function waitLineText(you) {
  const ready = state.players.filter((p) => p.chips > 0).length;
  if (state.phase === "showdown" || state.phase === "hand_pause") {
    if (ready < 2) return state.resultText || "不到 2 人还有筹码，牌局暂停。有人补码后会继续。";
    const left = secondsLeft();
    return left > 0 ? `下一手将在 ${left} 秒后开始` : "下一手即将开始";
  }
  if (state.spectator) return "旁观中";
  if (you?.waiting) return "已入座，下一手发牌";
  if (state.phase === "runout") return "正在发公共牌";
  return "等待其他玩家";
}

function tickTimer() {
  if (!state) {
    els.timer.hidden = true;
    return;
  }
  if (state.phase === "showdown" || state.phase === "hand_pause") {
    const you = state.players.find((p) => p.id === state.you);
    if (!state.legal) els.waitLine.textContent = waitLineText(you);
  }
  if (!deadline || state.phase !== "betting") {
    els.timer.hidden = true;
    return;
  }
  const left = secondsLeft();
  const you = state.players.find((p) => p.id === state.you);
  const mine = you && you.seat === state.toActSeat;
  els.timer.hidden = !mine;
  els.timerText.textContent = String(left);
  els.timer.classList.toggle("urgent", left <= 5);
}

function openDrawer(mode) {
  drawerMode = mode;
  els.drawer.hidden = false;
  els.chatForm.hidden = mode !== "chat";
  fillDrawer();
}
function closeDrawer() {
  drawerMode = "";
  els.drawer.hidden = true;
}
function fillDrawer() {
  els.drawerBody.innerHTML = "";
  if (drawerMode === "rules") {
    els.drawerTitle.textContent = "牌型说明";
    RANKS.forEach(([name, desc], i) => {
      const p = document.createElement("p");
      p.textContent = `${i + 1}. ${name}：${desc}`;
      els.drawerBody.appendChild(p);
    });
    return;
  }
  if (!state) return;
  if (drawerMode === "log") {
    els.drawerTitle.textContent = "牌局记录";
    const bustTitle = document.createElement("p");
    bustTitle.textContent = "出局记录";
    els.drawerBody.appendChild(bustTitle);
    const busts = state.busts || [];
    if (!busts.length) {
      const empty = document.createElement("p");
      empty.textContent = "还没有人筹码清空";
      els.drawerBody.appendChild(empty);
    } else {
      busts.forEach((item) => {
        const p = document.createElement("p");
        const time = new Date(item.at).toLocaleTimeString("zh-CN", { hour12: false });
        p.textContent = `${item.name} · 第 ${item.handNumber} 手 · ${time} · 第 ${item.count} 次`;
        els.drawerBody.appendChild(p);
      });
    }
    const handTitle = document.createElement("p");
    handTitle.textContent = "最近牌局";
    els.drawerBody.appendChild(handTitle);
    (state.log || []).forEach((line) => {
      const p = document.createElement("p");
      p.textContent = line;
      els.drawerBody.appendChild(p);
    });
  } else if (drawerMode === "chat") {
    els.drawerTitle.textContent = "聊天";
    (state.chat || []).forEach((item) => {
      const p = document.createElement("p");
      p.textContent = `${item.name}：${item.text}`;
      els.drawerBody.appendChild(p);
    });
  } else if (drawerMode === "board") {
    els.drawerTitle.textContent = "积分榜";
    (state.leaderboard || []).forEach((row, i) => {
      const p = document.createElement("p");
      const profit = row.profit > 0 ? `+${row.profit}` : String(row.profit);
      p.textContent = `${i + 1}. ${row.name}  筹码 ${row.chips}  盈亏 ${profit}  胜 ${row.handsWon}/${row.handsPlayed}  出局 ${row.bustCount || 0} 次`;
      els.drawerBody.appendChild(p);
    });
  }
}

let summaryTimer = 0;
let summaryHand = 0;

function hideSummary() {
  clearTimeout(summaryTimer);
  summaryTimer = 0;
  els.summary.hidden = true;
}

function maybeSummary(prev) {
  // 新一手开始后，上一手的结果弹窗不能再挡住操作按钮
  if (!els.summary.hidden && state && (state.handNumber !== summaryHand || (state.phase !== "showdown" && state.phase !== "hand_pause" && state.phase !== "lobby"))) {
    hideSummary();
  }
  if (!state?.summary) return;
  if (prev && prev.handNumber === state.handNumber && prev.summary) return;
  if (state.phase !== "showdown" && state.phase !== "hand_pause" && state.phase !== "lobby") return;
  els.summary.hidden = false;
  summaryHand = state.handNumber;
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(hideSummary, 6000);
  els.summaryText.textContent = state.summary.text || state.resultText;
  els.summaryList.innerHTML = "";
  (state.summary.winners || []).forEach((win) => {
    const li = document.createElement("li");
    li.textContent = `${win.name} +${win.amount}${win.handName ? " · " + win.handName : ""}`;
    els.summaryList.appendChild(li);
  });
  (state.summary.pots || []).forEach((pot) => {
    const li = document.createElement("li");
    li.textContent = `${pot.label} ${pot.amount}`;
    els.summaryList.appendChild(li);
  });
}

function showReactions() {
  for (const item of state.reactions || []) {
    const key = `${item.playerId}-${item.at}`;
    if (seenReactions.has(key)) continue;
    seenReactions.add(key);
    const seat = item.seat >= 0 ? document.querySelector(`.seat[data-seat="${item.seat}"]`) : null;
    const node = document.createElement("div");
    node.className = "float-emoji";
    node.textContent = item.emoji;
    if (seat) {
      node.style.left = seat.style.left;
      node.style.top = seat.style.top;
    } else {
      node.style.left = "50%";
      node.style.top = "70%";
    }
    els.reactLayer.appendChild(node);
    setTimeout(() => node.remove(), 1600);
  }
}

function beep(freq, dur) {
  if (muted) return;
  try {
    audioCtx ||= new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = freq;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch { /* 浏览器可能拦截未交互的音频 */ }
}

function playStateSounds(prev) {
  if (!prev || !state) return;
  if (state.handNumber !== prev.handNumber && state.handNumber) beep(480, 0.05);
  if (state.community.length > prev.community.length) beep(560, 0.05);
  const you = state.players.find((p) => p.id === state.you);
  const was = prev.players.find((p) => p.id === state.you);
  if (you && was && you.seat === state.toActSeat && was.seat !== prev.toActSeat) beep(720, 0.07);
  if (state.phase === "showdown" && prev.phase !== "showdown") beep(660, 0.1);
}

function syncViewport() {
  const { width, height, left, top } = viewportSize();
  const root = document.documentElement;
  root.style.setProperty("--app-width", `${width}px`);
  root.style.setProperty("--app-height", `${height}px`);
  root.classList.toggle("ui-landscape", width > height && height <= 540);
  root.classList.toggle("ui-short", height < 700);
  root.classList.toggle("ui-narrow", width < 380);
  root.classList.toggle("ui-tiny", width < 340);
  const app = document.getElementById("app");
  if (app) app.style.transform = left || top ? `translate(${left}px, ${top}px)` : "";
}

function fullscreenActive() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement || document.body.classList.contains("is-immersive"));
}

function paintFullscreen() {
  const on = fullscreenActive();
  document.querySelectorAll(".fullscreen-btn").forEach((btn) => {
    btn.textContent = on ? "退出全屏" : "全屏";
  });
}

function fullscreenHintText() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) return "这台苹果设备不能由按钮直接全屏。请用 Safari 打开分享，选「添加到主屏幕」，再从主屏幕打开，页面会铺满屏幕。";
  return "这个浏览器不能直接全屏，已改为铺满当前窗口。";
}

async function toggleFullscreen() {
  const hints = document.querySelectorAll(".fullscreen-hint");
  if (fullscreenActive()) {
    document.body.classList.remove("is-immersive");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
    } catch { /* 退出失败时仍恢复按钮文字 */ }
    hints.forEach((hint) => { hint.hidden = true; });
    paintFullscreen();
    syncViewport();
    return;
  }
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (request && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
    try {
      await request.call(root);
      hints.forEach((hint) => { hint.hidden = true; });
      paintFullscreen();
      syncViewport();
      return;
    } catch { /* 改用铺满窗口 */ }
  }
  document.body.classList.add("is-immersive");
  hints.forEach((hint) => {
    hint.hidden = false;
    hint.textContent = fullscreenHintText();
  });
  paintFullscreen();
  syncViewport();
}

document.querySelectorAll(".fullscreen-btn").forEach((btn) => {
  btn.addEventListener("click", () => { toggleFullscreen(); });
});
document.addEventListener("fullscreenchange", () => { paintFullscreen(); syncViewport(); });
document.addEventListener("webkitfullscreenchange", () => { paintFullscreen(); syncViewport(); });
function refreshLayout() {
  syncViewport();
  if (state) render(state);
  else applyTableDensity();
}
window.addEventListener("resize", refreshLayout);
window.addEventListener("orientationchange", refreshLayout);
window.visualViewport?.addEventListener("resize", refreshLayout);
window.visualViewport?.addEventListener("scroll", () => {
  syncViewport();
});
syncViewport();

setInterval(tickTimer, 250);
connect();
if ((params.get("room") || saved.code) && (saved.playerId || els.name.value)) {
  els.homeError.textContent = saved.playerId ? "正在回到原来的座位…" : "已填入房间号，确认名字后点加入房间";
}
