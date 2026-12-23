import { randomInt } from "node:crypto";
import { evaluateBest } from "./evaluator.js";

export const STARTING_CHIPS = 2000;
export const SMALL_BLIND = 10;
export const BIG_BLIND = 20;
export const MAX_SEATS = 9;
export const REBUY_CHIPS = 2000;

export function defaultSettings() {
  return {
    startingChips: 2000,
    smallBlind: 10,
    bigBlind: 20,
    ante: 0,
    turnSeconds: 25,
    maxPlayers: 9,
    allowLateJoin: true,
    allowRebuy: true,
    blindUp: "off",
    blindEvery: 10,
    blindStep: "double",
    showdownSeconds: 8,
    nextHandSeconds: 8,
  };
}

export function blindLevel(room, now = Date.now()) {
  const settings = room.settings || defaultSettings();
  const every = settings.blindEvery || 0;
  if (settings.blindUp === "hands" && every > 0 && room.handNumber > 1) {
    return Math.floor((room.handNumber - 1) / every);
  }
  if (settings.blindUp === "minutes" && every > 0 && room.clockStartedAt) {
    return Math.max(0, Math.floor((now - room.clockStartedAt) / (every * 60 * 1000)));
  }
  return 0;
}

function scaled(base, level, step) {
  if (level <= 0 || base <= 0) return base;
  if (step === "add") return base * (level + 1);
  return base * 2 ** level;
}

export function blindsOf(room, now = Date.now()) {
  const settings = room.settings || defaultSettings();
  const level = blindLevel(room, now);
  return {
    small: scaled(settings.smallBlind, level, settings.blindStep),
    big: scaled(settings.bigBlind, level, settings.blindStep),
    ante: scaled(settings.ante || 0, level, settings.blindStep),
    level,
  };
}

export function normalizeSettings(input = {}) {
  const checked = validateSettings(input);
  if (!checked.ok) return defaultSettings();
  return checked.settings;
}

export function validateSettings(input = {}) {
  const base = defaultSettings();
  const startingChips = wholeNumber(input.startingChips, base.startingChips);
  const smallBlind = wholeNumber(input.smallBlind, base.smallBlind);
  const bigBlind = wholeNumber(input.bigBlind, base.bigBlind);
  const ante = wholeNumber(input.ante, base.ante);
  const turnSeconds = wholeNumber(input.turnSeconds, base.turnSeconds);
  const maxPlayers = wholeNumber(input.maxPlayers, base.maxPlayers);
  const showdownSeconds = wholeNumber(input.showdownSeconds, base.showdownSeconds);
  const nextHandSeconds = wholeNumber(input.nextHandSeconds, base.nextHandSeconds);
  const allowLateJoin = flag(input.allowLateJoin, base.allowLateJoin);
  const allowRebuy = flag(input.allowRebuy, base.allowRebuy);
  const blindUp = input.blindUp == null || input.blindUp === "" ? base.blindUp : String(input.blindUp);
  const blindStep = input.blindStep == null || input.blindStep === "" ? base.blindStep : String(input.blindStep);
  if (startingChips == null) return { ok: false, error: "起始筹码请填正整数" };
  if (smallBlind == null) return { ok: false, error: "小盲请填正整数" };
  if (bigBlind == null) return { ok: false, error: "大盲请填正整数" };
  if (ante == null) return { ok: false, error: "前注请填整数，没有前注就填 0" };
  if (turnSeconds == null) return { ok: false, error: "思考时间请填整数秒" };
  if (maxPlayers == null) return { ok: false, error: "人数上限请填整数" };
  if (showdownSeconds == null) return { ok: false, error: "摊牌停留请填整数秒" };
  if (nextHandSeconds == null) return { ok: false, error: "下一手间隔请填整数秒" };
  if (allowLateJoin == null) return { ok: false, error: "中途入座请选择允许或不允许" };
  if (allowRebuy == null) return { ok: false, error: "补码请选择允许或不允许" };
  if (startingChips < 1 || startingChips > 1000000) return { ok: false, error: "起始筹码请填 1 到 1000000 的整数" };
  if (smallBlind < 1 || smallBlind > 1000000) return { ok: false, error: "小盲请填 1 到 1000000 的整数" };
  if (bigBlind < 1 || bigBlind > 1000000) return { ok: false, error: "大盲请填 1 到 1000000 的整数" };
  if (bigBlind < smallBlind) return { ok: false, error: "大盲不能小于小盲" };
  if (ante < 0 || ante > bigBlind) return { ok: false, error: "前注请填 0 到大盲之间的整数" };
  if (startingChips < bigBlind + ante) {
    return { ok: false, error: ante > 0 ? "起始筹码不能小于大盲加前注" : "起始筹码不能小于大盲" };
  }
  if (turnSeconds < 10 || turnSeconds > 120) return { ok: false, error: "思考时间请填 10 到 120 秒" };
  if (maxPlayers < 2 || maxPlayers > 9) return { ok: false, error: "人数上限请填 2 到 9" };
  if (showdownSeconds < 3 || showdownSeconds > 30) return { ok: false, error: "摊牌停留请填 3 到 30 秒" };
  if (nextHandSeconds < 3 || nextHandSeconds > 30) return { ok: false, error: "下一手间隔请填 3 到 30 秒" };
  if (!["off", "hands", "minutes"].includes(blindUp)) return { ok: false, error: "盲注上涨请选择不自动上涨、按手数或按时间" };
  if (!["double", "add"].includes(blindStep)) return { ok: false, error: "盲注级别请选择翻倍或每级加上起始盲注" };
  let blindEvery = wholeNumber(input.blindEvery, base.blindEvery);
  if (blindUp === "off") blindEvery = blindEvery == null ? base.blindEvery : blindEvery;
  if (blindEvery == null) return { ok: false, error: "盲注上涨间隔请填整数" };
  if (blindUp === "hands" && (blindEvery < 1 || blindEvery > 60)) return { ok: false, error: "按手数上涨时，间隔请填 1 到 60 手" };
  if (blindUp === "minutes" && (blindEvery < 1 || blindEvery > 120)) return { ok: false, error: "按时间上涨时，间隔请填 1 到 120 分钟" };
  if (blindUp === "off" && (blindEvery < 1 || blindEvery > 120)) blindEvery = base.blindEvery;
  return {
    ok: true,
    settings: {
      startingChips,
      smallBlind,
      bigBlind,
      ante,
      turnSeconds,
      maxPlayers,
      allowLateJoin,
      allowRebuy,
      blindUp,
      blindEvery,
      blindStep,
      showdownSeconds,
      nextHandSeconds,
    },
  };
}

function wholeNumber(value, fallback) {
  if (value == null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) return null;
  return n;
}

function flag(value, fallback) {
  if (value == null || value === "") return fallback;
  if (value === true || value === "true" || value === 1 || value === "1") return true;
  if (value === false || value === "false" || value === 0 || value === "0") return false;
  return null;
}

const SUITS = ["c", "d", "h", "s"];
const RANKS = "23456789TJQKA";

export function makeDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) deck.push(rank + suit);
  }
  return deck;
}

export function cryptoRng(max) {
  return randomInt(max);
}

export function shuffle(deck, rng = cryptoRng) {
  const cards = deck.slice();
  for (let i = cards.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function createRoom(code) {
  return {
    code,
    hostId: null,
    phase: "lobby",
    handNumber: 0,
    players: [],
    dealerSeat: -1,
    sbSeat: -1,
    bbSeat: -1,
    deck: [],
    community: [],
    street: null,
    currentBet: 0,
    lastRaiseSize: BIG_BLIND,
    fullRaiseSerial: 0,
    toActSeat: -1,
    winners: [],
    log: [],
    resultText: "",
    showdown: false,
    settings: defaultSettings(),
    clockStartedAt: 0,
    chat: [],
    reactions: [],
    summary: null,
    busts: [],
  };
}

function recordBusts(room) {
  room.busts ||= [];
  const fresh = [];
  for (const player of room.players) {
    if (player.chips > 0) {
      player.bustOpen = false;
      continue;
    }
    if (player.bustOpen) continue;
    player.bustOpen = true;
    player.bustCount = (player.bustCount || 0) + 1;
    const entry = {
      id: player.id,
      name: player.name,
      handNumber: room.handNumber,
      at: Date.now(),
      count: player.bustCount,
    };
    room.busts.push(entry);
    fresh.push(entry);
    log(room, `${player.name} 筹码清空，第 ${player.bustCount} 次出局（第 ${room.handNumber} 手）`);
  }
  if (fresh.length) room.bustNotice = fresh.map((item) => `${item.name} 筹码已清空（第 ${item.handNumber} 手，第 ${item.count} 次）`).join("；");
  else room.bustNotice = "";
}

function log(room, text) {
  room.log.push(text);
  if (room.log.length > 60) room.log.shift();
}

export function seatedPlayers(room) {
  return room.players.slice().sort((a, b) => a.seat - b.seat);
}

export function playerById(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

export function playerBySeat(room, seat) {
  return room.players.find((p) => p.seat === seat) || null;
}

function seatCap(room) {
  return room.settings?.maxPlayers || MAX_SEATS;
}

function nextFreeSeat(room) {
  const used = new Set(room.players.map((p) => p.seat));
  for (let seat = 0; seat < seatCap(room); seat++) {
    if (!used.has(seat)) return seat;
  }
  return -1;
}

export function addPlayer(room, { id, name, isBot = false, avatar = 0 }) {
  if (room.players.length >= seatCap(room)) return { ok: false, error: `房间已满（最多 ${seatCap(room)} 人）` };
  if (room.players.some((p) => p.id === id)) return { ok: false, error: "你已经在房间里" };
  const seat = nextFreeSeat(room);
  if (seat < 0) return { ok: false, error: "没有空位" };
  const handLive = room.phase === "betting" || room.phase === "runout" || room.phase === "showdown";
  const chips = room.settings?.startingChips || STARTING_CHIPS;
  const player = {
    id,
    name,
    avatar: Math.abs(Number(avatar) || 0) % 6,
    seat,
    chips,
    buyIn: chips,
    handsWon: 0,
    handsPlayed: 0,
    bet: 0,
    contributed: 0,
    holeCards: [],
    folded: false,
    allIn: false,
    inHand: false,
    waiting: handLive || room.phase === "hand_pause",
    connected: true,
    isBot,
    lastAction: "",
    revealed: false,
    hasActed: false,
    actedSerial: 0,
    busted: false,
    bustCount: 0,
    bustOpen: false,
  };
  room.players.push(player);
  if (!room.hostId) room.hostId = id;
  log(room, `${name} 入座`);
  return { ok: true, player };
}

export function removePlayer(room, id) {
  const player = playerById(room, id);
  if (!player) return;
  if (player.inHand && (room.phase === "betting" || room.phase === "runout")) {
    player.connected = false;
    player.left = true;
    return;
  }
  room.players = room.players.filter((p) => p.id !== id);
  if (room.hostId === id) {
    const next = room.players.find((p) => p.connected && !p.isBot) || room.players[0];
    room.hostId = next ? next.id : null;
  }
  log(room, `${player.name} 离开`);
}

function contestants(room) {
  return seatedPlayers(room).filter((p) => p.inHand && !p.folded);
}

function canAct(player) {
  return player.inHand && !player.folded && !player.allIn && player.chips > 0;
}

function actors(room) {
  return contestants(room).filter(canAct);
}

function nextSeat(fromSeat, pool) {
  const seats = pool.map((p) => p.seat).sort((a, b) => a - b);
  if (!seats.length) return -1;
  for (const seat of seats) {
    if (seat > fromSeat) return seat;
  }
  return seats[0];
}

function eligibleForHand(room) {
  return seatedPlayers(room).filter((p) => p.chips > 0 && !p.waiting && !p.left);
}

function postBlind(room, seat, amount, label) {
  const player = playerBySeat(room, seat);
  const paid = Math.min(player.chips, amount);
  player.chips -= paid;
  player.bet += paid;
  player.contributed += paid;
  if (player.chips === 0) player.allIn = true;
  player.lastAction = label;
  log(room, `${player.name} ${label} ${paid}`);
}

function postAnte(room, player, amount) {
  if (amount <= 0 || player.chips <= 0) return;
  const paid = Math.min(player.chips, amount);
  player.chips -= paid;
  player.contributed += paid;
  if (player.chips === 0) player.allIn = true;
  player.lastAction = "前注";
  log(room, `${player.name} 前注 ${paid}`);
}

function draw(room) {
  return room.deck.pop();
}

export function startHand(room, rng = cryptoRng) {
  for (const player of room.players) {
    if (player.left) continue;
    player.waiting = false;
  }
  room.players = room.players.filter((p) => !p.left);

  const ready = eligibleForHand(room);
  if (ready.length < 2) return { ok: false, error: "至少需要两位有筹码的玩家" };

  for (const player of room.players) {
    player.bet = 0;
    player.contributed = 0;
    player.holeCards = [];
    player.folded = false;
    player.allIn = false;
    player.inHand = false;
    player.lastAction = "";
    player.revealed = false;
    player.hasActed = false;
    player.actedSerial = 0;
    player.busted = player.chips <= 0;
  }

  if (room.dealerSeat < 0 || !ready.some((p) => p.seat === room.dealerSeat)) {
    room.dealerSeat = ready[0].seat;
  } else {
    room.dealerSeat = nextSeat(room.dealerSeat, ready);
  }

  room.handNumber += 1;
  if (!room.clockStartedAt) room.clockStartedAt = Date.now();
  room.deck = shuffle(makeDeck(), rng);
  room.community = [];
  room.winners = [];
  room.resultText = "";
  room.showdown = false;
  room.street = "preflop";
  room.phase = "betting";
  const blinds = blindsOf(room);
  room.smallBlind = blinds.small;
  room.bigBlind = blinds.big;
  room.summary = null;
  room.currentBet = 0;
  room.lastRaiseSize = blinds.big;
  room.fullRaiseSerial = 0;

  for (const player of ready) {
    player.inHand = true;
    player.handsPlayed = (player.handsPlayed || 0) + 1;
    player.holeCards = [draw(room), draw(room)];
  }

  const headsUp = ready.length === 2;
  if (headsUp) {
    room.sbSeat = room.dealerSeat;
    room.bbSeat = nextSeat(room.dealerSeat, ready);
  } else {
    room.sbSeat = nextSeat(room.dealerSeat, ready);
    room.bbSeat = nextSeat(room.sbSeat, ready);
  }

  if (blinds.ante > 0) {
    for (const player of ready) postAnte(room, player, blinds.ante);
  }
  postBlind(room, room.sbSeat, blinds.small, "小盲");
  postBlind(room, room.bbSeat, blinds.big, "大盲");
  if (blinds.level > 0) {
    log(room, `当前级别 ${blinds.level + 1}，盲注 ${blinds.small}/${blinds.big}${blinds.ante ? `，前注 ${blinds.ante}` : ""}`);
  }
  room.currentBet = Math.max(0, ...ready.map((p) => p.bet));

  const firstPool = ready.filter((p) => canAct(p));
  room.toActSeat = headsUp
    ? nextSeat(room.bbSeat, firstPool.length ? firstPool : ready)
    : nextSeat(room.bbSeat, firstPool.length ? firstPool : ready);

  log(room, `第 ${room.handNumber} 手开始`);
  settleIfRoundOver(room);
  return { ok: true };
}

export function legalActions(room, playerId) {
  const player = playerById(room, playerId);
  if (!player || room.phase !== "betting" || player.seat !== room.toActSeat || !canAct(player)) {
    return null;
  }
  const toCall = Math.max(0, room.currentBet - player.bet);
  const maxTo = player.bet + player.chips;
  const minRaiseTo = room.currentBet + room.lastRaiseSize;
  const reopened = !player.hasActed || player.actedSerial < room.fullRaiseSerial;
  const canRaise = reopened && maxTo > room.currentBet;
  return {
    fold: true,
    check: toCall === 0,
    call: toCall > 0,
    callAmount: Math.min(toCall, player.chips),
    raise: canRaise,
    minRaiseTo: Math.min(Math.max(minRaiseTo, room.currentBet + 1), maxTo),
    maxRaiseTo: maxTo,
    allin: player.chips > 0,
    toCall,
  };
}

function putChips(player, amount) {
  const paid = Math.min(player.chips, amount);
  player.chips -= paid;
  player.bet += paid;
  player.contributed += paid;
  if (player.chips === 0) player.allIn = true;
  return paid;
}

function applyBetIncrease(room, player, newBet) {
  const raiseSize = newBet - room.currentBet;
  const opening = room.currentBet === 0;
  const big = room.bigBlind || room.settings?.bigBlind || BIG_BLIND;
  const full = opening ? newBet >= big : raiseSize >= room.lastRaiseSize;
  room.currentBet = newBet;
  if (full) {
    room.lastRaiseSize = opening ? newBet : raiseSize;
    room.fullRaiseSerial += 1;
    for (const other of room.players) {
      if (other.id !== player.id && canAct(other)) other.hasActed = false;
    }
  }
}

export function applyAction(room, playerId, action) {
  const player = playerById(room, playerId);
  const legal = legalActions(room, playerId);
  if (!player || !legal) return { ok: false, error: "现在不能行动" };

  const type = action?.type;
  if (type === "fold") {
    player.folded = true;
    player.lastAction = "弃牌";
  } else if (type === "check") {
    if (!legal.check) return { ok: false, error: "现在不能过牌" };
    player.lastAction = "过牌";
  } else if (type === "call") {
    if (!legal.call) return { ok: false, error: "现在不用跟注" };
    const paid = putChips(player, legal.toCall);
    player.lastAction = player.allIn ? `全下 ${player.bet}` : `跟注 ${paid}`;
  } else if (type === "raise" || type === "allin") {
    let target = type === "allin" ? player.bet + player.chips : Math.floor(Number(action.amount));
    if (!Number.isFinite(target)) return { ok: false, error: "加注金额无效" };
    if (type === "allin" && target <= room.currentBet) {
      const paid = putChips(player, player.chips);
      player.lastAction = `全下 ${paid}`;
    } else {
      if (target > player.bet + player.chips) target = player.bet + player.chips;
      if (target <= room.currentBet) return { ok: false, error: "加注必须高于当前注额" };
      const goingAllIn = target === player.bet + player.chips;
      if (!goingAllIn && target < room.currentBet + room.lastRaiseSize) {
        return { ok: false, error: `最小加注到 ${room.currentBet + room.lastRaiseSize}` };
      }
      if (!legal.raise) {
        const fullRaise = target - room.currentBet >= room.lastRaiseSize;
        if (!goingAllIn || fullRaise || (player.hasActed && player.actedSerial >= room.fullRaiseSerial)) {
          return { ok: false, error: "面对不足额加注时，已行动的玩家只能跟注或弃牌" };
        }
      }
      const need = target - player.bet;
      putChips(player, need);
      applyBetIncrease(room, player, player.bet);
      player.lastAction = player.allIn ? `全下到 ${player.bet}` : `加注到 ${player.bet}`;
    }
  } else {
    return { ok: false, error: "未知操作" };
  }

  player.hasActed = true;
  player.actedSerial = room.fullRaiseSerial;
  log(room, `${player.name} ${player.lastAction}`);
  advanceAfterAction(room);
  return { ok: true };
}

function returnUncalled(room) {
  const live = room.players.filter((p) => p.inHand);
  if (!live.length) return;
  const ordered = live.map((p) => p.bet).sort((a, b) => b - a);
  const highest = ordered[0] || 0;
  const second = ordered[1] || 0;
  if (highest <= second) return;
  const leader = live.find((p) => p.bet === highest);
  if (!leader) return;
  const refund = highest - second;
  leader.bet -= refund;
  leader.contributed -= refund;
  leader.chips += refund;
  if (leader.chips > 0) leader.allIn = false;
  log(room, `${leader.name} 收回未跟注的 ${refund}`);
}

function collectStreet(room) {
  for (const player of room.players) player.bet = 0;
  room.currentBet = 0;
  room.lastRaiseSize = room.bigBlind || room.settings?.bigBlind || BIG_BLIND;
  room.fullRaiseSerial = 0;
  for (const player of room.players) {
    player.hasActed = false;
    player.actedSerial = 0;
  }
}

function potTotal(room) {
  return room.players.reduce((sum, p) => sum + p.contributed, 0);
}

function burnAndDeal(room, count) {
  draw(room);
  for (let i = 0; i < count; i++) room.community.push(draw(room));
}

function awardFoldWin(room) {
  returnUncalled(room);
  const winner = contestants(room)[0];
  const amount = potTotal(room);
  if (winner) {
    winner.chips += amount;
    winner.handsWon = (winner.handsWon || 0) + 1;
    room.winners = [{ id: winner.id, seat: winner.seat, name: winner.name, amount, handName: "", cards: [] }];
    room.resultText = `${winner.name} 赢得 ${amount}`;
    room.summary = { text: room.resultText, winners: room.winners, pots: [{ amount, label: "底池" }] };
    log(room, room.resultText);
  }
  for (const player of room.players) {
    player.contributed = 0;
    player.bet = 0;
    player.inHand = false;
  }
  room.phase = "hand_pause";
  room.toActSeat = -1;
  room.street = "showdown";
  room.showdown = false;
  recordBusts(room);
}

function buildPots(room) {
  const contributors = room.players.filter((p) => p.contributed > 0);
  const levels = [...new Set(contributors.map((p) => p.contributed))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const level of levels) {
    const involved = contributors.filter((p) => p.contributed >= level);
    const amount = (level - prev) * involved.length;
    const eligible = involved.filter((p) => p.inHand && !p.folded).map((p) => p.id);
    if (amount > 0) pots.push({ amount, eligible });
    prev = level;
  }
  const merged = [];
  for (const pot of pots) {
    const last = merged[merged.length - 1];
    if (last && last.eligible.join() === pot.eligible.join()) last.amount += pot.amount;
    else merged.push({ amount: pot.amount, eligible: pot.eligible.slice() });
  }
  return merged;
}

function winnersForPot(room, eligibleIds) {
  const ranked = eligibleIds
    .map((id) => playerById(room, id))
    .filter(Boolean)
    .map((player) => ({
      player,
      hand: evaluateBest(player.holeCards.concat(room.community)),
    }));
  ranked.sort((a, b) => b.hand.score - a.hand.score);
  if (!ranked.length) return [];
  const best = ranked[0].hand.score;
  return ranked.filter((row) => row.hand.score === best);
}

function seatOrderFromButton(room) {
  const seats = seatedPlayers(room).map((p) => p.seat);
  const start = room.dealerSeat;
  const ordered = [];
  let cursor = start;
  for (let i = 0; i < seats.length + 1; i++) {
    cursor = nextSeat(cursor, seatedPlayers(room));
    if (!ordered.includes(cursor)) ordered.push(cursor);
    if (ordered.length === seats.length) break;
  }
  return ordered;
}

function awardShowdown(room) {
  returnUncalled(room);
  room.showdown = true;
  for (const player of contestants(room)) player.revealed = true;

  const pots = buildPots(room);
  const payouts = new Map();
  const summaries = [];

  for (const pot of pots) {
    let eligible = pot.eligible;
    if (!eligible.length) {
      const fallback = contestants(room);
      eligible = fallback.map((p) => p.id);
    }
    const winners = winnersForPot(room, eligible);
    if (!winners.length) continue;
    const share = Math.floor(pot.amount / winners.length);
    let remainder = pot.amount - share * winners.length;
    const order = seatOrderFromButton(room);
    const winnerIds = new Set(winners.map((w) => w.player.id));
    const orderedWinners = order
      .map((seat) => winners.find((w) => w.player.seat === seat))
      .filter(Boolean);
    for (const row of orderedWinners) {
      let gain = share;
      if (remainder > 0) {
        gain += 1;
        remainder -= 1;
      }
      row.player.chips += gain;
      payouts.set(row.player.id, (payouts.get(row.player.id) || 0) + gain);
    }
    summaries.push({
      amount: pot.amount,
      handName: winners[0].hand.name,
      names: orderedWinners.map((w) => w.player.name),
    });
    void winnerIds;
  }

  room.winners = [...payouts.entries()].map(([id, amount]) => {
    const player = playerById(room, id);
    const hand = evaluateBest(player.holeCards.concat(room.community));
    return {
      id,
      seat: player.seat,
      name: player.name,
      amount,
      handName: hand.name,
      cards: hand.cards,
    };
  });

  if (room.winners.length === 1) {
    const win = room.winners[0];
    room.resultText = `${win.name} 以${win.handName}赢得 ${win.amount}`;
  } else {
    room.resultText = room.winners.map((w) => `${w.name} 分得 ${w.amount}`).join("，");
  }
  for (const win of room.winners) {
    const player = playerById(room, win.id);
    if (player) player.handsWon = (player.handsWon || 0) + 1;
  }
  room.summary = {
    text: room.resultText,
    winners: room.winners,
    pots: pots.map((pot, index) => ({ amount: pot.amount, label: index === 0 ? "主池" : `边池 ${index}` })),
  };
  log(room, room.resultText);

  for (const player of room.players) {
    player.contributed = 0;
    player.bet = 0;
    player.inHand = player.inHand && !player.folded;
  }
  room.phase = "showdown";
  room.street = "showdown";
  room.toActSeat = -1;
  recordBusts(room);
  void summaries;
}

function beginRunout(room) {
  returnUncalled(room);
  collectStreet(room);
  room.showdown = true;
  for (const player of contestants(room)) player.revealed = true;
  room.phase = "runout";
  room.toActSeat = -1;
}

export function advanceRunout(room) {
  if (room.phase !== "runout") return false;
  if (room.community.length === 0) {
    room.street = "flop";
    burnAndDeal(room, 3);
    return true;
  }
  if (room.community.length === 3) {
    room.street = "turn";
    burnAndDeal(room, 1);
    return true;
  }
  if (room.community.length === 4) {
    room.street = "river";
    burnAndDeal(room, 1);
    return true;
  }
  awardShowdown(room);
  return true;
}

function dealNextStreet(room) {
  collectStreet(room);
  if (room.street === "preflop") {
    room.street = "flop";
    burnAndDeal(room, 3);
  } else if (room.street === "flop") {
    room.street = "turn";
    burnAndDeal(room, 1);
  } else if (room.street === "turn") {
    room.street = "river";
    burnAndDeal(room, 1);
  } else if (room.street === "river") {
    awardShowdown(room);
    return;
  }

  const live = contestants(room);
  const able = live.filter(canAct);
  if (live.length >= 2 && able.length <= 1) {
    const only = able[0];
    if (!only || only.bet >= room.currentBet) {
      beginRunout(room);
      return;
    }
  }

  const pool = able;
  room.toActSeat = nextSeat(room.dealerSeat, pool);
  room.phase = "betting";
  log(room, streetLabel(room.street));
}

function streetLabel(street) {
  return { flop: "翻牌", turn: "转牌", river: "河牌" }[street] || street;
}

function bettingRoundOver(room) {
  const live = contestants(room);
  if (live.length <= 1) return true;
  const able = live.filter(canAct);
  if (able.length === 0) return true;
  if (able.length === 1 && live.some((p) => p.allIn || p.folded)) {
    const only = able[0];
    if (only.bet >= room.currentBet && only.hasActed) return true;
  }
  return able.every((p) => p.hasActed && p.bet === room.currentBet);
}

function settleIfRoundOver(room) {
  if (room.phase !== "betting") return;
  if (contestants(room).length <= 1) {
    awardFoldWin(room);
    return;
  }
  if (!bettingRoundOver(room)) {
    if (room.toActSeat < 0 || !canAct(playerBySeat(room, room.toActSeat) || {})) {
      const pool = actors(room);
      room.toActSeat = pool.length ? pool[0].seat : -1;
    }
    return;
  }
  const able = contestants(room).filter(canAct);
  if (able.length <= 1) {
    beginRunout(room);
    return;
  }
  dealNextStreet(room);
}

function advanceAfterAction(room) {
  if (contestants(room).length <= 1) {
    awardFoldWin(room);
    return;
  }
  if (bettingRoundOver(room)) {
    settleIfRoundOver(room);
    return;
  }
  const pool = actors(room);
  const current = playerBySeat(room, room.toActSeat);
  const from = current ? current.seat : room.toActSeat;
  room.toActSeat = nextSeat(from, pool);
}

export function finishShowdown(room) {
  if (room.phase !== "showdown") return;
  for (const player of room.players) {
    player.inHand = false;
    player.holeCards = player.holeCards;
    player.busted = player.chips <= 0;
    if (player.chips <= 0) player.lastAction = "出局";
  }
  recordBusts(room);
  room.phase = "hand_pause";
}

export function rebuy(room, playerId) {
  const player = playerById(room, playerId);
  if (!player) return { ok: false, error: "你不在房间里" };
  if (room.phase === "betting" || room.phase === "runout") return { ok: false, error: "这手牌结束后才能补码" };
  if (room.settings?.allowRebuy === false) return { ok: false, error: "本桌不允许补码" };
  if (player.chips > 0) return { ok: false, error: "还有筹码，不用补码" };
  const amount = room.settings?.startingChips || REBUY_CHIPS;
  player.chips = amount;
  player.buyIn = (player.buyIn || 0) + amount;
  player.busted = false;
  player.bustOpen = false;
  player.lastAction = "补码";
  log(room, `${player.name} 补码 ${amount}`);
  return { ok: true };
}

export function dropFromHand(room, playerId) {
  const player = playerById(room, playerId);
  if (!player) return;
  player.connected = false;
  player.left = true;
  if (player.inHand && !player.folded && (room.phase === "betting" || room.phase === "runout")) {
    player.folded = true;
    player.lastAction = "离开";
    log(room, `${player.name} 离开，按弃牌处理`);
    if (room.phase === "betting") {
      if (contestants(room).length <= 1) awardFoldWin(room);
      else if (room.toActSeat === player.seat) advanceAfterAction(room);
      else settleIfRoundOver(room);
    }
  }
}

export function transferHost(room) {
  const hostPlayer = playerById(room, room.hostId);
  const hostSpectator = (room.spectators || []).find((s) => s.id === room.hostId);
  const hostOk = (hostPlayer && hostPlayer.connected && !hostPlayer.left) || (hostSpectator && hostSpectator.connected);
  if (hostOk) return;
  const nextPlayer = room.players.find((p) => p.connected && !p.isBot && !p.left);
  const nextSpectator = (room.spectators || []).find((s) => s.connected);
  const next = nextPlayer || nextSpectator;
  if (next && next.id !== room.hostId) {
    room.hostId = next.id;
    log(room, `${next.name} 成为新房主`);
  }
}

export function autoAct(room, playerId) {
  const legal = legalActions(room, playerId);
  if (!legal) return { ok: false };
  if (legal.check) return applyAction(room, playerId, { type: "check" });
  return applyAction(room, playerId, { type: "fold" });
}

function visibleCards(room, player, viewerId) {
  if (!player.holeCards.length) return null;
  if (player.id === viewerId) return player.holeCards.slice();
  if (player.revealed && !player.folded) return player.holeCards.slice();
  return null;
}

function handHint(room, viewerId) {
  const player = playerById(room, viewerId);
  if (!player || player.holeCards.length < 2) return "";
  if (room.community.length < 3) {
    const [a, b] = player.holeCards;
    const pair = a[0] === b[0];
    const suited = a[1] === b[1];
    if (pair) return "你的牌：口袋对子";
    if (suited) return "你的牌：同花起手";
    return "你的牌：高牌起手";
  }
  const made = evaluateBest(player.holeCards.concat(room.community));
  return `你的牌：${made.name}`;
}

function sidePotView(room) {
  const pots = buildPots(room);
  const contested = room.players.some((player) => player.allIn && player.contributed > 0);
  if (!contested || pots.length <= 1) return [{ amount: potTotal(room), label: "底池" }];
  return pots.map((pot, index) => ({
    amount: pot.amount,
    label: index === 0 ? "主池" : `边池${index}`,
  }));
}

export function applySettings(room, input) {
  if (room.handNumber > 0 || room.phase !== "lobby") {
    return { ok: false, error: "开局后不能改房间设置" };
  }
  const checked = validateSettings({ ...room.settings, ...input });
  if (!checked.ok) return checked;
  const next = checked.settings;
  if (room.players.length > next.maxPlayers) {
    return { ok: false, error: "当前人数已超过新的人数上限" };
  }
  room.settings = next;
  for (const player of room.players) {
    player.chips = next.startingChips;
    player.buyIn = next.startingChips;
  }
  log(room, `房间设置已更新：盲注 ${next.smallBlind}/${next.bigBlind}，前注 ${next.ante}，筹码 ${next.startingChips}，思考 ${next.turnSeconds} 秒`);
  return { ok: true };
}

export function pushChat(room, from, text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return { ok: false, error: "消息是空的" };
  room.chat.push({ id: `${Date.now()}-${room.chat.length}`, name: from.name, text: clean, at: Date.now() });
  if (room.chat.length > 40) room.chat.shift();
  return { ok: true };
}

export function pushReaction(room, player, emoji) {
  const allowed = ["👍", "😂", "😮", "🔥", "👏", "😎"];
  if (!allowed.includes(emoji)) return { ok: false, error: "不支持这个表情" };
  room.reactions.push({ playerId: player.id, seat: player.seat ?? -1, emoji, at: Date.now() });
  if (room.reactions.length > 12) room.reactions.shift();
  return { ok: true };
}

export function rematch(room) {
  if (room.phase === "betting" || room.phase === "runout") {
    return { ok: false, error: "这手牌还没结束" };
  }
  const chips = room.settings?.startingChips || STARTING_CHIPS;
  for (const player of room.players) {
    player.chips = chips;
    player.buyIn = chips;
    player.handsWon = 0;
    player.handsPlayed = 0;
    player.busted = false;
    player.bustOpen = false;
    player.waiting = false;
    player.folded = false;
    player.inHand = false;
    player.holeCards = [];
    player.lastAction = "";
  }
  room.handNumber = 0;
  room.clockStartedAt = 0;
  room.dealerSeat = -1;
  room.community = [];
  room.winners = [];
  room.summary = null;
  room.resultText = "";
  room.phase = "lobby";
  room.started = false;
  log(room, "再来一局，筹码已重置");
  return { ok: true };
}

export function viewFor(room, viewerId) {
  const viewer = playerById(room, viewerId);
  const legal = viewer ? legalActions(room, viewerId) : null;
  const blinds = blindsOf({ ...room, handNumber: Math.max(room.handNumber, 1) });
  const leaderboard = seatedPlayers(room)
    .map((player) => ({
      id: player.id,
      name: player.name,
      chips: player.chips,
      profit: player.chips - (player.buyIn || player.chips),
      handsWon: player.handsWon || 0,
      handsPlayed: player.handsPlayed || 0,
      bustCount: player.bustCount || 0,
    }))
    .sort((a, b) => b.chips - a.chips || b.handsWon - a.handsWon);
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    handNumber: room.handNumber,
    street: room.street,
    community: room.community.slice(),
    pot: potTotal(room),
    sidePots: sidePotView(room),
    currentBet: room.currentBet,
    dealerSeat: room.dealerSeat,
    sbSeat: room.sbSeat,
    bbSeat: room.bbSeat,
    toActSeat: room.toActSeat,
    minRaiseTo: room.currentBet + room.lastRaiseSize,
    smallBlind: room.smallBlind || blinds.small,
    bigBlind: room.bigBlind || blinds.big,
    ante: room.phase === "lobby" ? (room.settings?.ante || 0) : blinds.ante,
    settings: { ...(room.settings || defaultSettings()) },
    winners: room.winners.map((w) => ({ ...w, cards: w.cards ? w.cards.slice() : [] })),
    summary: room.summary,
    resultText: room.resultText,
    showdown: room.showdown,
    log: room.log.slice(-16),
    busts: (room.busts || []).map((item) => ({ ...item })),
    bustNotice: room.bustNotice || "",
    chat: (room.chat || []).slice(-30),
    reactions: (room.reactions || []).filter((item) => Date.now() - item.at < 4000),
    hint: handHint(room, viewerId),
    leaderboard,
    spectator: !viewer,
    you: viewerId,
    legal,
    players: seatedPlayers(room).map((player) => ({
      id: player.id,
      name: player.name,
      avatar: player.avatar || 0,
      seat: player.seat,
      chips: player.chips,
      bet: player.bet,
      folded: player.folded,
      allIn: player.allIn,
      inHand: player.inHand,
      waiting: player.waiting,
      connected: player.connected,
      isBot: player.isBot,
      isHost: player.id === room.hostId,
      lastAction: player.lastAction,
      busted: player.chips <= 0,
      bustCount: player.bustCount || 0,
      handsWon: player.handsWon || 0,
      revealed: Boolean(player.revealed && !player.folded),
      holeCards: visibleCards(room, player, viewerId),
      cardCount: player.holeCards.length,
    })),
  };
}

export function publicLeakCheck(view) {
  const blob = JSON.stringify(view);
  return blob;
}
