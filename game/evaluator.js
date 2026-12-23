const RANK_CHARS = "23456789TJQKA";

export function cardRank(code) {
  return RANK_CHARS.indexOf(code[0]) + 2;
}

export function cardSuit(code) {
  return code[1];
}

function straightHigh(uniqueDesc) {
  const set = new Set(uniqueDesc);
  if (set.has(14) && set.has(5) && set.has(4) && set.has(3) && set.has(2)) return 5;
  for (let high = 14; high >= 6; high--) {
    let ok = true;
    for (let i = 0; i < 5; i++) {
      if (!set.has(high - i)) {
        ok = false;
        break;
      }
    }
    if (ok) return high;
  }
  return 0;
}

function encode(category, kickers) {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 15 + (kickers[i] || 0);
  return score;
}

export function evaluateFive(codes) {
  const ranks = codes.map(cardRank).sort((a, b) => b - a);
  const suits = codes.map(cardSuit);
  const flush = suits.every((suit) => suit === suits[0]);
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) || 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const unique = [...counts.keys()].sort((a, b) => b - a);
  const wheelOrStraight = unique.length === 5 ? straightHigh(unique) : 0;

  let category = 0;
  let kickers = ranks;
  let name = "高牌";

  if (flush && wheelOrStraight) {
    category = 8;
    kickers = [wheelOrStraight];
    name = wheelOrStraight === 14 ? "皇家同花顺" : "同花顺";
  } else if (groups[0][1] === 4) {
    category = 7;
    kickers = [groups[0][0], groups[1][0]];
    name = "四条";
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    kickers = [groups[0][0], groups[1][0]];
    name = "葫芦";
  } else if (flush) {
    category = 5;
    kickers = ranks;
    name = "同花";
  } else if (wheelOrStraight) {
    category = 4;
    kickers = [wheelOrStraight];
    name = "顺子";
  } else if (groups[0][1] === 3) {
    category = 3;
    kickers = [groups[0][0], ...groups.slice(1).map((g) => g[0])];
    name = "三条";
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    const highPair = Math.max(groups[0][0], groups[1][0]);
    const lowPair = Math.min(groups[0][0], groups[1][0]);
    category = 2;
    kickers = [highPair, lowPair, groups[2][0]];
    name = "两对";
  } else if (groups[0][1] === 2) {
    category = 1;
    kickers = [groups[0][0], ...groups.slice(1).map((g) => g[0]).sort((a, b) => b - a)];
    name = "一对";
  }

  return { score: encode(category, kickers), category, name, kickers, cards: codes.slice() };
}

export function evaluateBest(codes) {
  if (codes.length < 5) throw new Error("至少需要 5 张牌");
  if (codes.length === 5) return evaluateFive(codes);
  let best = null;
  const chosen = [];
  const walk = (start) => {
    if (chosen.length === 5) {
      const hand = evaluateFive(chosen.map((i) => codes[i]));
      if (!best || hand.score > best.score) best = hand;
      return;
    }
    for (let i = start; i < codes.length; i++) {
      chosen.push(i);
      walk(i + 1);
      chosen.pop();
    }
  };
  walk(0);
  return best;
}

export function compareScore(a, b) {
  return a - b;
}
