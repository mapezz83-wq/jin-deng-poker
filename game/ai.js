import { evaluateBest, cardRank } from "./evaluator.js";
import { legalActions } from "./engine.js";

function preflopScore(cards) {
  const [a, b] = cards.map(cardRank).sort((x, y) => y - x);
  const suited = cards[0][1] === cards[1][1];
  const pair = a === b;
  let score = a + b;
  if (pair) score += 12 + a;
  if (suited) score += 2;
  if (a - b === 1) score += 2;
  if (a >= 13 && b >= 10) score += 4;
  return score;
}

function madeScore(player, community) {
  if (community.length < 3) return preflopScore(player.holeCards);
  const hand = evaluateBest(player.holeCards.concat(community));
  return 20 + hand.category * 8 + (hand.kickers[0] || 0);
}

export function decideBot(room, player) {
  const legal = legalActions(room, player.id);
  if (!legal) return null;
  const strength = madeScore(player, room.community);
  const pot = room.players.reduce((sum, p) => sum + p.contributed, 0) || 1;
  const toCall = legal.toCall;
  const potOdds = toCall / (pot + toCall);
  const roll = Math.random();

  if (legal.check) {
    if (strength >= 36 && legal.raise && roll > 0.35) {
      const target = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, room.currentBet + Math.max(20, Math.floor(pot * 0.6))));
      return { type: "raise", amount: target };
    }
    return { type: "check" };
  }

  if (strength >= 42 && legal.raise && roll > 0.4) {
    const target = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, room.currentBet * 2));
    return { type: "raise", amount: target };
  }
  if (strength >= 28 || (strength >= 22 && potOdds < 0.28) || toCall <= 20) {
    if (toCall >= player.chips) return { type: "call" };
    return { type: "call" };
  }
  if (toCall <= 0) return { type: "check" };
  if (strength < 18 && toCall > player.chips * 0.25) return { type: "fold" };
  if (roll > 0.72 && toCall < 40) return { type: "call" };
  return { type: "fold" };
}
