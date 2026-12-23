import test from "node:test";
import assert from "node:assert/strict";
import { evaluateBest, evaluateFive } from "../game/evaluator.js";
import {
  addPlayer,
  applyAction,
  applySettings,
  blindsOf,
  createRoom,
  legalActions,
  rebuy,
  startHand,
  validateSettings,
  viewFor,
  advanceRunout,
  finishShowdown,
} from "../game/engine.js";

function seeded(seed) {
  let state = seed >>> 0;
  return (max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % max;
  };
}

function roomWith(names) {
  const room = createRoom("TEST01");
  names.forEach((name, i) => addPlayer(room, { id: "p" + i, name }));
  return room;
}

test("hand rankings and wheel straight", () => {
  assert.equal(evaluateFive(["As", "Ks", "Qs", "Js", "Ts"]).name, "皇家同花顺");
  assert.equal(evaluateFive(["Ah", "2c", "3d", "4s", "5h"]).name, "顺子");
  assert.equal(evaluateFive(["Ah", "2c", "3d", "4s", "5h"]).kickers[0], 5);
  const flush = evaluateFive(["Ah", "Kh", "9h", "4h", "2h"]);
  const full = evaluateFive(["Ac", "Ad", "Ah", "Kc", "Kd"]);
  assert.ok(full.score > flush.score);
  const best = evaluateBest(["Ah", "Kh", "Qh", "2h", "3d", "9s", "Jh"]);
  assert.equal(best.name, "同花");
});

test("three handed blinds, fold, and hidden cards", () => {
  const room = roomWith(["甲", "乙", "丙"]);
  const started = startHand(room, seeded(7));
  assert.equal(started.ok, true);
  assert.equal(room.dealerSeat, 0);
  assert.equal(room.sbSeat, 1);
  assert.equal(room.bbSeat, 2);
  assert.equal(room.toActSeat, 0);
  const view = viewFor(room, "p0");
  const other = view.players.find((p) => p.id === "p1");
  assert.equal(other.holeCards, null);
  assert.equal(view.players.find((p) => p.id === "p0").holeCards.length, 2);
  assert.equal(JSON.stringify(view).includes(room.players[1].holeCards[0]) && view.players.find((p) => p.id === "p0").holeCards.includes(room.players[1].holeCards[0]), false);

  const utg = room.players.find((p) => p.seat === 0);
  assert.equal(applyAction(room, utg.id, { type: "fold" }).ok, true);
  const sb = room.players.find((p) => p.seat === 1);
  assert.equal(applyAction(room, sb.id, { type: "raise", amount: 60 }).ok, true);
  const bb = room.players.find((p) => p.seat === 2);
  assert.equal(applyAction(room, bb.id, { type: "call" }).ok, true);
  assert.equal(room.street, "flop");
  assert.equal(room.community.length, 3);

  // both check down to showdown
  for (let street = 0; street < 3; street++) {
    const first = room.players.find((p) => p.seat === room.toActSeat);
    assert.equal(applyAction(room, first.id, { type: "check" }).ok, true);
    const second = room.players.find((p) => p.seat === room.toActSeat);
    assert.equal(applyAction(room, second.id, { type: "check" }).ok, true);
  }
  assert.equal(room.phase, "showdown");
  assert.ok(room.winners.length >= 1);
  const shown = viewFor(room, "p1");
  const revealed = shown.players.filter((p) => p.revealed);
  assert.ok(revealed.length >= 2);
  const folded = shown.players.find((p) => p.id === utg.id);
  assert.equal(folded.holeCards, null);
  const outsider = viewFor(room, "p1");
  assert.equal(outsider.players.find((p) => p.id === utg.id).holeCards, null);
  finishShowdown(room);
  assert.equal(room.phase, "hand_pause");
});

test("minimum raise is enforced", () => {
  const room = roomWith(["甲", "乙"]);
  startHand(room, seeded(3));
  const actor = room.players.find((p) => p.seat === room.toActSeat);
  const legal = legalActions(room, actor.id);
  assert.equal(legal.minRaiseTo, 40);
  const bad = applyAction(room, actor.id, { type: "raise", amount: 30 });
  assert.equal(bad.ok, false);
  const good = applyAction(room, actor.id, { type: "raise", amount: 40 });
  assert.equal(good.ok, true);
});

test("side pot pays the short all-in only from the main pot", () => {
  const room = roomWith(["甲", "乙", "丙"]);
  startHand(room, seeded(11));
  // Force stacks and cards for a deterministic side pot.
  const [a, b, c] = room.players;
  for (const p of room.players) {
    p.chips += p.contributed;
    p.bet = 0;
    p.contributed = 0;
    p.allIn = false;
    p.folded = false;
    p.hasActed = false;
  }
  a.chips = 50;
  b.chips = 200;
  c.chips = 200;
  a.holeCards = ["Ah", "Ad"];
  b.holeCards = ["Kh", "Kd"];
  c.holeCards = ["2c", "7d"];
  room.community = [];
  room.deck = ["3c", "9h", "Jd", "4s", "8c", "2s", "Qc", "5d", "6h", "Tc"];
  room.street = "preflop";
  room.phase = "betting";
  room.currentBet = 0;
  room.lastRaiseSize = 20;
  room.fullRaiseSerial = 0;
  room.dealerSeat = 0;
  room.sbSeat = 1;
  room.bbSeat = 2;
  // blinds already conceptually reset; post manually by acting all-in from UTG after synthetic blinds
  b.chips -= 10; b.bet = 10; b.contributed = 10;
  c.chips -= 20; c.bet = 20; c.contributed = 20;
  room.currentBet = 20;
  room.toActSeat = 0;

  assert.equal(applyAction(room, a.id, { type: "allin" }).ok, true);
  assert.equal(a.contributed, 50);
  assert.equal(applyAction(room, b.id, { type: "call" }).ok, true);
  assert.equal(applyAction(room, c.id, { type: "raise", amount: 120 }).ok, true);
  assert.equal(applyAction(room, b.id, { type: "call" }).ok, true);

  // everyone else is not all-in, so betting continues through streets unless we check
  let guard = 0;
  while (room.phase === "betting" && guard++ < 20) {
    const actor = room.players.find((p) => p.seat === room.toActSeat);
    const legal = legalActions(room, actor.id);
    applyAction(room, actor.id, { type: legal.check ? "check" : "call" });
  }
  let run = 0;
  while (room.phase === "runout" && run++ < 6) advanceRunout(room);
  assert.equal(room.phase, "showdown");
  const winnerA = room.winners.find((w) => w.id === a.id);
  assert.ok(winnerA, "short stack with aces should win the main pot");
  assert.equal(winnerA.amount, 150);
  const total = room.winners.reduce((sum, w) => sum + w.amount, 0);
  assert.equal(total, 50 + 120 + 120);
});

test("split pot divides chips and gives the odd chip left of the button", () => {
  const room = roomWith(["甲", "乙"]);
  startHand(room, seeded(5));
  const [a, b] = room.players;
  a.holeCards = ["Ah", "Kd"];
  b.holeCards = ["As", "Kc"];
  room.community = ["2c", "7d", "9h", "Js", "3c"];
  for (const p of room.players) {
    p.chips = 1000;
    p.bet = 0;
    p.contributed = 51;
    p.folded = false;
    p.inHand = true;
    p.allIn = true;
  }
  room.phase = "runout";
  room.street = "river";
  room.dealerSeat = 0;
  advanceRunout(room);
  assert.equal(room.phase, "showdown");
  const amounts = room.winners.map((w) => w.amount).sort((x, y) => x - y);
  assert.deepEqual(amounts, [51, 51]);
});

test("host chip and blind settings are validated and applied to every seat", () => {
  assert.equal(validateSettings({ startingChips: 5000, smallBlind: 25, bigBlind: 50 }).ok, true);
  assert.equal(validateSettings({ startingChips: 40, smallBlind: 25, bigBlind: 50 }).error, "起始筹码不能小于大盲");
  assert.equal(validateSettings({ startingChips: 5000, smallBlind: 50, bigBlind: 25 }).error, "大盲不能小于小盲");
  assert.equal(validateSettings({ startingChips: 1000001, smallBlind: 10, bigBlind: 20 }).ok, false);
  const room = createRoom("SET01");
  room.settings = validateSettings({ startingChips: 8000, smallBlind: 40, bigBlind: 80 }).settings;
  addPlayer(room, { id: "p0", name: "甲" });
  addPlayer(room, { id: "p1", name: "乙" });
  assert.equal(room.players[0].chips, 8000);
  assert.equal(room.players[1].chips, 8000);
  const changed = applySettings(room, { startingChips: 3000, smallBlind: 15, bigBlind: 30 });
  assert.equal(changed.ok, true);
  assert.equal(room.players[0].chips, 3000);
  assert.equal(room.players[1].chips, 3000);
  startHand(room, seeded(2));
  assert.equal(room.smallBlind, 15);
  assert.equal(room.bigBlind, 30);
});

test("table settings follow normal defaults and reject bad thinking time", () => {
  const defaults = validateSettings({});
  assert.equal(defaults.ok, true);
  assert.equal(defaults.settings.ante, 0);
  assert.equal(defaults.settings.turnSeconds, 25);
  assert.equal(defaults.settings.allowLateJoin, true);
  assert.equal(defaults.settings.allowRebuy, true);
  assert.equal(defaults.settings.blindUp, "off");
  assert.equal(validateSettings({ turnSeconds: 9 }).error, "思考时间请填 10 到 120 秒");
  assert.equal(validateSettings({ turnSeconds: 120 }).ok, true);
  assert.equal(validateSettings({ ante: 30, smallBlind: 10, bigBlind: 20 }).error, "前注请填 0 到大盲之间的整数");
  assert.equal(validateSettings({ startingChips: 25, smallBlind: 10, bigBlind: 20, ante: 10 }).error, "起始筹码不能小于大盲加前注");
});

test("ante is dead money and blind levels double on the hand schedule", () => {
  const room = createRoom("ANTE1");
  room.settings = validateSettings({
    startingChips: 2000,
    smallBlind: 10,
    bigBlind: 20,
    ante: 5,
    blindUp: "hands",
    blindEvery: 1,
    blindStep: "double",
  }).settings;
  addPlayer(room, { id: "p0", name: "甲" });
  addPlayer(room, { id: "p1", name: "乙" });
  startHand(room, seeded(4));
  const sb = room.players.find((p) => p.seat === room.sbSeat);
  const bb = room.players.find((p) => p.seat === room.bbSeat);
  assert.equal(sb.bet, 10);
  assert.equal(bb.bet, 20);
  assert.equal(sb.contributed, 15);
  assert.equal(bb.contributed, 25);
  assert.equal(room.currentBet, 20);
  const actor = room.players.find((p) => p.seat === room.toActSeat);
  assert.equal(applyAction(room, actor.id, { type: "fold" }).ok, true);
  assert.equal(room.phase, "hand_pause");
  startHand(room, seeded(5));
  assert.equal(room.smallBlind, 20);
  assert.equal(room.bigBlind, 40);
  assert.equal(blindsOf(room).ante, 10);
});

test("a bust is recorded once per wipeout and again after a rebuy", () => {
  const room = createRoom("BUST1");
  room.settings = validateSettings({ startingChips: 40, smallBlind: 10, bigBlind: 20, ante: 0 }).settings;
  addPlayer(room, { id: "p0", name: "甲" });
  addPlayer(room, { id: "p1", name: "乙" });
  startHand(room, seeded(8));
  const first = room.players.find((p) => p.seat === room.toActSeat);
  assert.equal(applyAction(room, first.id, { type: "allin" }).ok, true);
  const second = room.players.find((p) => p.seat === room.toActSeat);
  if (second && room.phase === "betting") assert.equal(applyAction(room, second.id, { type: "call" }).ok, true);
  let guard = 0;
  while (room.phase === "betting" && guard++ < 12) {
    const actor = room.players.find((p) => p.seat === room.toActSeat);
    const legal = legalActions(room, actor.id);
    applyAction(room, actor.id, { type: legal.check ? "check" : "call" });
  }
  let run = 0;
  while (room.phase === "runout" && run++ < 6) advanceRunout(room);
  if (room.phase === "showdown") finishShowdown(room);
  const busted = room.players.filter((p) => p.chips <= 0);
  assert.equal(busted.length, 1);
  assert.equal(room.busts.length, 1);
  assert.equal(room.busts[0].name, busted[0].name);
  assert.equal(room.busts[0].handNumber, 1);
  assert.ok(room.busts[0].at > 0);
  assert.equal(busted[0].bustCount, 1);
  finishShowdown(room);
  assert.equal(room.busts.length, 1);
  const view = viewFor(room, "p0");
  assert.equal(view.busts.length, 1);
  assert.equal(view.leaderboard.find((row) => row.id === busted[0].id).bustCount, 1);
  assert.equal(view.players.find((row) => row.id === busted[0].id).bustCount, 1);
  assert.equal(viewFor(room, "p1").players.find((row) => row.id === busted[0].id).bustCount, 1);
  assert.equal(rebuy(room, busted[0].id).ok, true);
  assert.equal(busted[0].chips, 40);
  startHand(room, seeded(12));
  const loser = room.players.find((p) => p.id === busted[0].id);
  const winner = room.players.find((p) => p.id !== busted[0].id);
  loser.holeCards = ["2c", "7d"];
  winner.holeCards = ["Ah", "Ad"];
  const actor = room.players.find((p) => p.seat === room.toActSeat);
  assert.equal(applyAction(room, actor.id, { type: "allin" }).ok, true);
  const other = room.players.find((p) => p.seat === room.toActSeat);
  if (other && room.phase === "betting") applyAction(room, other.id, { type: "call" });
  guard = 0;
  while (room.phase === "betting" && guard++ < 12) {
    const who = room.players.find((p) => p.seat === room.toActSeat);
    const legal = legalActions(room, who.id);
    applyAction(room, who.id, { type: legal.check ? "check" : "call" });
  }
  if (room.phase === "runout") room.community = ["Kc", "9h", "Jd", "3s", "8c"];
  run = 0;
  while (room.phase === "runout" && run++ < 6) advanceRunout(room);
  if (room.phase === "showdown") finishShowdown(room);
  assert.equal(loser.chips, 0);
  assert.equal(room.busts.length, 2);
  assert.equal(loser.bustCount, 2);
  assert.equal(room.busts[1].id, loser.id);
  assert.equal(room.busts[1].handNumber, 2);
  assert.equal(room.busts[1].count, 2);
});

test("rebuy can be closed by the host setting", () => {
  const room = createRoom("REBUY");
  room.settings = validateSettings({ allowRebuy: false }).settings;
  addPlayer(room, { id: "p0", name: "甲" });
  room.players[0].chips = 0;
  room.phase = "hand_pause";
  assert.equal(rebuy(room, "p0").error, "本桌不允许补码");
});

test("heads-up dealer posts the small blind and acts first preflop", () => {
  const room = roomWith(["甲", "乙"]);
  startHand(room, seeded(9));
  assert.equal(room.sbSeat, room.dealerSeat);
  assert.equal(room.toActSeat, room.dealerSeat);
});
