(function (root) {
  'use strict';

  const DEFAULT_FODDER_PRICES = {
    75: 350, 76: 350, 77: 400, 78: 400, 79: 450,
    80: 500, 81: 600, 82: 750, 83: 1100, 84: 2200,
    85: 4800, 86: 8200, 87: 13500, 88: 21000,
    89: 32000, 90: 46000, 91: 65000
  };

  const SPECIAL_TYPES = new Set([
    'promo', 'special', 'hero', 'icon', 'holographic', 'totw', 'hall_of_fut', 'future_stars'
  ]);

  function getFodderPrice(rating, priceTable) {
    const table = priceTable || DEFAULT_FODDER_PRICES;
    if (table[rating] != null) return table[rating];
    if (rating < 75) return 250;
    return 75000;
  }

  // Official EA FC Squad Rating Formula
  function calculateSquadRating(ratings) {
    if (!Array.isArray(ratings) || ratings.length === 0) return 0;
    const n = 11;
    const sum = ratings.reduce((acc, r) => acc + Number(r || 0), 0);
    const avg = sum / n;
    let excess = 0;
    for (let i = 0; i < ratings.length; i++) {
      const r = Number(ratings[i] || 0);
      if (r > avg) excess += (r - avg);
    }
    return Math.floor(Math.round(sum + excess) / n);
  }

  // FC 27 Item Score (used by Streamlined SBCs and FUT Gallery)
  function calculateItemScore(card) {
    const ovr = Number(card.rating || 0);
    const base = Math.round(Math.pow(Math.max(1, ovr - 45), 2.15));
    let rarityMult = 1.0;
    const type = String(card.cardType || 'gold').toLowerCase();
    if (type === 'icon' || type === 'hall_of_fut') rarityMult = 1.45;
    else if (type === 'hero') rarityMult = 1.32;
    else if (type === 'promo' || type === 'special' || type === 'totw') rarityMult = 1.22;
    else if (type === 'silver') rarityMult = 0.85;
    else if (type === 'bronze') rarityMult = 0.70;

    const holoMult = card.isHolographic ? 1.25 : 1.0;
    return Math.round(base * rarityMult * holoMult);
  }

  function isCardProtected(card, guard) {
    const g = guard || {};
    if (card.isLoan) return true;
    if (g.lockedIds && g.lockedIds.includes(card.id)) return true;
    if (g.excludeActiveSquad && card.inActiveSquad) return true;
    if (g.untradeableOnly && !card.untradeable) return true;
    if (g.excludeSpecials && SPECIAL_TYPES.has(String(card.cardType || '').toLowerCase())) return true;
    if (g.maxRatingCap && Number(card.rating) > Number(g.maxRatingCap)) return true;
    return false;
  }

  function estimateCheapestMarketComboCost(req, priceTable) {
    const count = Number(req.playerCount || 11);
    const target = Number(req.minRating || 0);
    if (target <= 0) {
      return count * getFodderPrice(req.minCardRating || 75, priceTable);
    }
    // Classic optimal mix: 9x target + 2x (target - 1) hits exact target rating in FC formula
    if (count === 11) {
      const highCount = 9;
      const lowCount = 2;
      const combo1 = highCount * getFodderPrice(target, priceTable) +
        lowCount * getFodderPrice(Math.max(75, target - 1), priceTable);
      // Alternative: 2x (target + 1) + 4x target + 5x (target - 1)
      const combo2 = 2 * getFodderPrice(target + 1, priceTable) +
        4 * getFodderPrice(target, priceTable) +
        5 * getFodderPrice(Math.max(75, target - 1), priceTable);
      return Math.min(combo1, combo2);
    }
    return count * getFodderPrice(target, priceTable);
  }

  function solveCheapestSBC(clubCards, req, priceTable, guardConfig) {
    const prices = priceTable || DEFAULT_FODDER_PRICES;
    const guard = guardConfig || {};
    const needed = Number(req.playerCount || 11);
    const targetRating = Number(req.minRating || 0);
    const targetItemScore = Number(req.minItemScore || 0);
    const minCardRating = Number(req.minCardRating || 0);
    const wasteThresholdPct = Number(guard.wasteThresholdPct != null ? guard.wasteThresholdPct : 25);

    const eligible = (clubCards || []).filter((c) => {
      if (isCardProtected(c, guard)) return false;
      if (Number(c.rating || 0) < minCardRating) return false;
      return true;
    });

    if (eligible.length < needed) {
      return {
        status: 'INSUFFICIENT_FODDER',
        selected: [],
        missingCount: needed - eligible.length,
        clubCost: 0,
        marketCost: estimateCheapestMarketComboCost(req, prices)
      };
    }

    // Sort: SBC Storage / Duplicates first, then lowest market price, then lowest rating
    const sorted = eligible.slice().sort((a, b) => {
      const storageDiff = (b.inSbcStorage ? 1 : 0) - (a.inSbcStorage ? 1 : 0);
      if (guard.prioritizeStorage !== false && storageDiff !== 0) return storageDiff;
      const pDiff = getFodderPrice(a.rating, prices) - getFodderPrice(b.rating, prices);
      if (pDiff !== 0) return pDiff;
      return Number(a.rating) - Number(b.rating);
    });

    // Start with the cheapest `needed` cards, then greedily upgrade lowest-cost delta until target is met
    const selected = sorted.slice(0, needed);
    const pool = sorted.slice(needed);

    const meetsTarget = (arr) => {
      const ratingOk = targetRating <= 0 || calculateSquadRating(arr.map((c) => c.rating)) >= targetRating;
      const scoreOk = targetItemScore <= 0 ||
        arr.reduce((s, c) => s + calculateItemScore(c), 0) >= targetItemScore;
      return ratingOk && scoreOk;
    };

    while (!meetsTarget(selected) && pool.length > 0) {
      // Replace the lowest-rated card in `selected` with the cheapest higher-rated card in `pool`
      let minIdx = 0;
      for (let i = 1; i < selected.length; i++) {
        if (selected[i].rating < selected[minIdx].rating) minIdx = i;
      }
      const nextIdx = pool.findIndex((c) => c.rating > selected[minIdx].rating);
      if (nextIdx === -1) break;
      const replacement = pool.splice(nextIdx, 1)[0];
      selected[minIdx] = replacement;
    }

    if (!meetsTarget(selected)) {
      return {
        status: 'TARGET_UNREACHABLE',
        selected,
        achievedRating: calculateSquadRating(selected.map((c) => c.rating)),
        clubCost: selected.reduce((s, c) => s + getFodderPrice(c.rating, prices), 0),
        marketCost: estimateCheapestMarketComboCost(req, prices)
      };
    }

    // Trim pass: try downgrading any over-rated card back to a cheaper unused card while keeping target
    for (let i = 0; i < selected.length; i++) {
      for (let j = 0; j < pool.length; j++) {
        if (getFodderPrice(pool[j].rating, prices) < getFodderPrice(selected[i].rating, prices)) {
          const prev = selected[i];
          selected[i] = pool[j];
          if (meetsTarget(selected)) {
            pool[j] = prev;
          } else {
            selected[i] = prev;
          }
        }
      }
    }

    const clubCost = selected.reduce((s, c) => s + getFodderPrice(c.rating, prices), 0);
    const marketCost = estimateCheapestMarketComboCost(req, prices);
    const wastePct = marketCost > 0 ? Math.round(((clubCost - marketCost) / marketCost) * 100) : 0;

    if (guard.costWasteGuard !== false && marketCost > 0 && wastePct > wasteThresholdPct) {
      return {
        status: 'COST_WASTE_WARNING',
        selected,
        achievedRating: calculateSquadRating(selected.map((c) => c.rating)),
        clubCost,
        marketCost,
        wastePct,
        message: 'الكروت المتاحة في النادي أغلى من أرخص حل في السوق بنسبة ' + wastePct + '%'
      };
    }

    return {
      status: 'OK',
      selected,
      achievedRating: calculateSquadRating(selected.map((c) => c.rating)),
      achievedItemScore: selected.reduce((s, c) => s + calculateItemScore(c), 0),
      clubCost,
      marketCost,
      wastePct: Math.max(0, wastePct)
    };
  }

  function recommendBestSBCs(clubCards, availableSbcs, priceTable, guardConfig) {
    return (availableSbcs || []).map((sbc) => {
      const res = solveCheapestSBC(clubCards, sbc, priceTable, guardConfig);
      const craftable = res.status === 'OK' || res.status === 'COST_WASTE_WARNING';
      const maxRepeats = craftable
        ? Math.max(1, Math.floor((clubCards.length || 0) / Math.max(1, sbc.playerCount || 11)))
        : 0;
      return {
        id: sbc.id,
        name: sbc.name,
        rewardLabel: sbc.rewardLabel || 'Pack',
        status: res.status,
        clubCost: res.clubCost,
        marketCost: res.marketCost,
        wastePct: res.wastePct || 0,
        craftable,
        estimatedRepeats: Math.min(maxRepeats, sbc.repeatLimit || 50)
      };
    }).sort((a, b) => {
      if (a.craftable !== b.craftable) return a.craftable ? -1 : 1;
      return a.wastePct - b.wastePct;
    });
  }

  function isSpecialPull(card, stopConfig) {
    const cfg = stopConfig || {};
    const type = String(card.cardType || 'gold').toLowerCase();
    if (cfg.stopOnSpecial !== false && SPECIAL_TYPES.has(type)) return true;
    if (card.isHolographic && cfg.stopOnSpecial !== false) return true;
    if (cfg.stopMinRating && Number(card.rating || 0) >= Number(cfg.stopMinRating)) return true;
    return false;
  }

  // FUT Gallery Set Score & Grade Optimizer (Base Grade + Bonus Tags)
  function calculateGallerySetScore(cards, thresholds) {
    const list = cards || [];
    const baseGrade = list.reduce((sum, c) => sum + calculateItemScore(c), 0);

    let firstOwnerCount = 0;
    let holoCount = 0;
    let iconCount = 0;
    let heroCount = 0;
    let bronzeCount = 0;
    let silverCount = 0;

    for (const c of list) {
      if (c.firstOwner) firstOwnerCount++;
      if (c.isHolographic) holoCount++;
      const t = String(c.cardType || '').toLowerCase();
      if (t === 'icon') iconCount++;
      if (t === 'hero') heroCount++;
      if (t === 'bronze') bronzeCount++;
      if (t === 'silver') silverCount++;
    }

    let bonusPct = 0;
    const activeTags = [];

    if (firstOwnerCount >= 20) { bonusPct += 500; activeTags.push('First Owner +500%'); }
    else if (firstOwnerCount >= 10) { bonusPct += 300; activeTags.push('First Owner +300%'); }
    else if (firstOwnerCount >= 5) { bonusPct += 150; activeTags.push('First Owner +150%'); }

    if (holoCount >= 6) { bonusPct += 20; activeTags.push('Holographic +20%'); }
    else if (holoCount >= 4) { bonusPct += 12; activeTags.push('Holographic +12%'); }
    else if (holoCount >= 2) { bonusPct += 8; activeTags.push('Holographic +8%'); }

    if (iconCount >= 6) { bonusPct += 25; activeTags.push('Iconic +25%'); }
    else if (iconCount >= 4) { bonusPct += 15; activeTags.push('Iconic +15%'); }
    else if (iconCount >= 2) { bonusPct += 10; activeTags.push('Iconic +10%'); }

    if (heroCount >= 6) { bonusPct += 20; activeTags.push('Heroic +20%'); }
    else if (heroCount >= 4) { bonusPct += 12; activeTags.push('Heroic +12%'); }
    else if (heroCount >= 2) { bonusPct += 8; activeTags.push('Heroic +8%'); }

    if (bronzeCount >= 20) { bonusPct += 80; activeTags.push('Bronze +80%'); }
    else if (silverCount >= 20) { bonusPct += 60; activeTags.push('Silver +60%'); }

    const totalScore = Math.round(baseGrade * (1 + bonusPct / 100));
    const th = thresholds || { D: 1000, C: 2500, B: 5000, A: 9000, S: 15000 };
    let grade = 'NONE';
    if (totalScore >= th.S) grade = 'S';
    else if (totalScore >= th.A) grade = 'A';
    else if (totalScore >= th.B) grade = 'B';
    else if (totalScore >= th.C) grade = 'C';
    else if (totalScore >= th.D) grade = 'D';

    return { baseGrade, bonusPct, totalScore, grade, activeTags };
  }

  function optimizeGallerySet(collectedCards, setMeta) {
    const slots = Number((setMeta && setMeta.slots) || 15);
    const eligible = (collectedCards || []).filter((c) => !c.isLoan);
    // Weight First Owner + Holographic + ItemScore so Bonus Tags maximize Total Score
    const ranked = eligible.slice().sort((a, b) => {
      const scoreA = calculateItemScore(a) * (a.firstOwner ? 2.5 : 1.0) * (a.isHolographic ? 1.3 : 1.0);
      const scoreB = calculateItemScore(b) * (b.firstOwner ? 2.5 : 1.0) * (b.isHolographic ? 1.3 : 1.0);
      return scoreB - scoreA;
    });
    const picked = ranked.slice(0, slots);
    const evalRes = calculateGallerySetScore(picked, setMeta && setMeta.thresholds);
    return {
      ready: picked.length >= slots,
      filled: picked.length,
      slots,
      picked,
      ...evalRes
    };
  }

  // Coins Lab: 5% EA Tax & Smart Budget Planner
  function calculateEaTax(buyPrice, sellPrice, qty) {
    const q = Math.max(1, Number(qty || 1));
    const buy = Math.max(0, Number(buyPrice || 0));
    const sell = Math.max(0, Number(sellPrice || 0));
    const breakEven = Math.ceil(buy / 0.95);
    const taxPerCard = Math.round(sell * 0.05);
    const netPerCard = Math.round(sell * 0.95) - buy;
    return {
      qty: q,
      breakEven,
      taxTotal: taxPerCard * q,
      netProfitTotal: netPerCard * q,
      roiPct: buy > 0 ? Number(((netPerCard / buy) * 100).toFixed(1)) : 0
    };
  }

  function buildCoinsPlan(coinBalance, riskLevel) {
    const coins = Math.max(0, Number(coinBalance || 0));
    const risk = String(riskLevel || 'balanced').toLowerCase();
    const split = risk === 'safe'
      ? { reserve: 0.55, fodder: 0.35, flips: 0.10 }
      : risk === 'aggressive'
        ? { reserve: 0.25, fodder: 0.40, flips: 0.35 }
        : { reserve: 0.40, fodder: 0.40, flips: 0.20 };

    return {
      coinBalance: coins,
      risk,
      reserveCoins: Math.round(coins * split.reserve),
      fodderCoins: Math.round(coins * split.fodder),
      flipsCoins: Math.round(coins * split.flips),
      reservePct: Math.round(split.reserve * 100),
      fodderPct: Math.round(split.fodder * 100),
      flipsPct: Math.round(split.flips * 100)
    };
  }

  const api = {
    DEFAULT_FODDER_PRICES,
    getFodderPrice,
    calculateSquadRating,
    calculateItemScore,
    isCardProtected,
    solveCheapestSBC,
    recommendBestSBCs,
    isSpecialPull,
    calculateGallerySetScore,
    optimizeGallerySet,
    calculateEaTax,
    buildCoinsPlan
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.O7FCSolver = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
