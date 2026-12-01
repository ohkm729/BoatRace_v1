/**
 * core/allocator.js
 * ウェイト配分・任意オッズ均等払戻（ダッチング）・トリガミ判定
 * 純粋関数のみで構成（DOM依存なし）
 */

export const STANCE_RATIOS = Object.freeze({
  balanced: Object.freeze({ primary: 0.7, upset: 0.3 }),
  solid: Object.freeze({ primary: 0.85, upset: 0.15 }),
  wind: Object.freeze({ primary: 0.45, upset: 0.55 }),
});

export const MIN_UNIT = 100;

/**
 * 有効なオッズ数値かどうかを判定して返す
 * @param {number|string|null|undefined} odds
 * @returns {number|null}
 */
export function parseValidOdds(odds) {
  if (odds === null || odds === undefined || odds === '') return null;
  const n = Number(odds);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/**
 * 100円単位への丸め（最低100円）
 * @param {number} value
 * @returns {number}
 */
function roundToUnit(value) {
  return Math.max(MIN_UNIT, Math.round(value / MIN_UNIT) * MIN_UNIT);
}

/**
 * 配列の合計が targetTotal と完全一致するよう100円単位で残差調整する
 * 全要素 >= 100円、100円単位を厳密に保証する
 * @param {number[]} amounts
 * @param {number} targetTotal
 * @param {number[]} priorityIndices 残差を優先的に加減算するインデックス順
 * @returns {number[]}
 */
function reconcileRemainder(amounts, targetTotal, priorityIndices) {
  const result = amounts.map((a) => Math.max(MIN_UNIT, Math.round(a / MIN_UNIT) * MIN_UNIT));
  let currentTotal = result.reduce((sum, v) => sum + v, 0);
  let diff = targetTotal - currentTotal;

  if (diff === 0 || result.length === 0) return result;

  if (diff > 0) {
    // 増額：最優先インデックス（最大ウェイトまたは最低オッズ）へ加算
    const idx = priorityIndices[0] ?? 0;
    result[idx] += diff;
    return result;
  }

  // 減額：100円未満にならない範囲で優先順から100円ずつ減算
  let remainingToCut = -diff;
  // まず最優先インデックスから削れるだけ削る（ただし最低100円維持）
  for (const idx of priorityIndices) {
    if (remainingToCut <= 0) break;
    const reducible = result[idx] - MIN_UNIT;
    if (reducible > 0) {
      const cut = Math.min(reducible, remainingToCut);
      result[idx] -= cut;
      remainingToCut -= cut;
    }
  }

  // 万一まだ残っていれば金額の大きい順に100円ずつ減算
  while (remainingToCut > 0) {
    let changed = false;
    const sortedByAmt = result
      .map((amt, i) => ({ amt, i }))
      .sort((a, b) => b.amt - a.amt);
    for (const item of sortedByAmt) {
      if (remainingToCut <= 0) break;
      if (result[item.i] > MIN_UNIT) {
        result[item.i] -= MIN_UNIT;
        remainingToCut -= MIN_UNIT;
        changed = true;
      }
    }
    if (!changed) break;
  }

  return result;
}

export const MARGIN_WARN_THRESHOLD = 1.15;

/**
 * 買い目の現在金額・オッズから期待払戻・安全マージン判定・トリガミ・合成オッズを算出する
 * 安全マージン判定（odds > 0 && totalBet > 0 時）:
 *  - danger: returnRate < 1.00 (赤: トリガミ)
 *  - warn:   1.00 <= returnRate < 1.15 (黄: 直前下落注意)
 *  - safe:   returnRate >= 1.15 (緑: 安全圏)
 * @param {Array<object>} tickets
 */
export function evaluateTickets(tickets) {
  const safeTickets = Array.isArray(tickets) ? tickets : [];
  const totalBet = safeTickets.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  let allHaveOdds = safeTickets.length > 0;
  let invSum = 0;

  const evaluated = safeTickets.map((t) => {
    const odds = parseValidOdds(t.odds);
    if (odds === null) {
      allHaveOdds = false;
    } else {
      invSum += 1 / odds;
    }
    const amount = Number(t.amount) || 0;
    const expectedReturn = odds !== null ? Math.round(amount * odds) : null;
    const returnRate =
      expectedReturn !== null && totalBet > 0 ? (amount * odds) / totalBet : null;
    const marginPct =
      returnRate !== null ? Math.round((returnRate - 1) * 100) : null;

    let marginLevel = 'none';
    if (returnRate !== null) {
      if (returnRate < 1.0) {
        marginLevel = 'danger';
      } else if (returnRate < MARGIN_WARN_THRESHOLD) {
        marginLevel = 'warn';
      } else {
        marginLevel = 'safe';
      }
    }

    const isTorigami = marginLevel === 'danger';

    return {
      ...t,
      odds,
      amount,
      expectedReturn,
      returnRate,
      marginPct,
      marginLevel,
      isTorigami,
    };
  });

  const compositeOdds = allHaveOdds && invSum > 0 ? 1 / invSum : null;
  const returns = evaluated
    .map((t) => t.expectedReturn)
    .filter((v) => v !== null);
  const minReturn = returns.length > 0 ? Math.min(...returns) : null;
  const maxReturn = returns.length > 0 ? Math.max(...returns) : null;
  const torigamiCount = evaluated.filter((t) => t.marginLevel === 'danger').length;
  const thinMarginCount = evaluated.filter((t) => t.marginLevel === 'warn').length;

  return {
    tickets: evaluated,
    totalBet,
    compositeOdds,
    minReturn,
    maxReturn,
    torigamiCount,
    thinMarginCount,
    allHaveOdds,
  };
}

/**
 * ウェイト配分（モードA）
 * @param {Array<object>} tickets
 * @param {number} raceBudget
 * @param {'balanced'|'solid'|'wind'} stance
 * @returns {number[]}
 */
function computeWeightAmounts(tickets, raceBudget, stance) {
  const ratio = STANCE_RATIOS[stance] || STANCE_RATIOS.balanced;

  const primaryIndices = [];
  const upsetIndices = [];

  tickets.forEach((t, idx) => {
    if (t.tag === 'upset') {
      upsetIndices.push(idx);
    } else {
      primaryIndices.push(idx);
    }
  });

  const effectiveWeights = new Array(tickets.length).fill(0);

  if (primaryIndices.length > 0 && upsetIndices.length > 0) {
    const primaryWeightSum = primaryIndices.reduce(
      (sum, i) => sum + Math.max(1, Number(tickets[i].weight) || 1),
      0
    );
    const upsetWeightSum = upsetIndices.reduce(
      (sum, i) => sum + Math.max(1, Number(tickets[i].weight) || 1),
      0
    );

    for (const i of primaryIndices) {
      const w = Math.max(1, Number(tickets[i].weight) || 1);
      effectiveWeights[i] = ratio.primary * (w / primaryWeightSum);
    }
    for (const i of upsetIndices) {
      const w = Math.max(1, Number(tickets[i].weight) || 1);
      effectiveWeights[i] = ratio.upset * (w / upsetWeightSum);
    }
  } else {
    // 片方のグループのみの場合は100%をそのグループへ
    const totalW = tickets.reduce(
      (sum, t) => sum + Math.max(1, Number(t.weight) || 1),
      0
    );
    tickets.forEach((t, i) => {
      const w = Math.max(1, Number(t.weight) || 1);
      effectiveWeights[i] = w / totalW;
    });
  }

  const rawAmounts = effectiveWeights.map((w) => roundToUnit(raceBudget * w));

  // 最大ウェイト順（同値なら実効比率降順→先頭優先）
  const priorityIndices = tickets
    .map((t, i) => ({
      i,
      weight: Math.max(1, Number(t.weight) || 1),
      eff: effectiveWeights[i],
    }))
    .sort((a, b) => b.eff - a.eff || b.weight - a.weight || a.i - b.i)
    .map((x) => x.i);

  return reconcileRemainder(rawAmounts, raceBudget, priorityIndices);
}

/**
 * 均等払戻・ダッチング配分（モードB）
 * 前提：全チケットに有効な odds > 0 が設定されていること
 * @param {Array<object>} tickets
 * @param {number} raceBudget
 * @returns {number[]}
 */
function computeDutchingAmounts(tickets, raceBudget) {
  const oddsList = tickets.map((t) => parseValidOdds(t.odds));
  const invSum = oddsList.reduce((sum, o) => sum + 1 / o, 0);
  const compositeOdds = 1 / invSum;

  const rawAmounts = oddsList.map((o) =>
    roundToUnit((raceBudget * compositeOdds) / o)
  );

  // オッズが最も低い（同率なら本命・最大ウェイト）買い目を優先して残差調整
  const priorityIndices = tickets
    .map((t, i) => ({
      i,
      odds: oddsList[i],
      isMain: t.tag === 'main' ? 1 : 0,
      weight: Number(t.weight) || 0,
    }))
    .sort(
      (a, b) =>
        a.odds - b.odds ||
        b.isMain - a.isMain ||
        b.weight - a.weight ||
        a.i - b.i
    )
    .map((x) => x.i);

  return reconcileRemainder(rawAmounts, raceBudget, priorityIndices);
}

/**
 * 資金配分メイン関数
 * @param {Array<object>} tickets
 * @param {{ raceBudget: number, allocationMode?: 'weight'|'dutching', stance?: 'balanced'|'solid'|'wind' }} options
 */
export function allocateBudget(tickets, options = {}) {
  const safeTickets = Array.isArray(tickets) ? tickets : [];
  const raceBudget = Math.floor(Number(options.raceBudget) || 0);
  const allocationMode =
    options.allocationMode === 'dutching' ? 'dutching' : 'weight';
  const stance = STANCE_RATIOS[options.stance] ? options.stance : 'balanced';

  if (safeTickets.length === 0) {
    return {
      ok: true,
      modeUsed: allocationMode,
      fallbackUsed: false,
      warning: null,
      error: null,
      minRequiredBudget: 0,
      ...evaluateTickets([]),
    };
  }

  const minRequiredBudget = safeTickets.length * MIN_UNIT;
  if (raceBudget <= 0) {
    const zeroTickets = safeTickets.map((t) => ({
      ...t,
      amount: 0,
    }));
    return {
      ok: true,
      error: null,
      message: null,
      minRequiredBudget,
      modeUsed: allocationMode,
      fallbackUsed: false,
      warning: null,
      ...evaluateTickets(zeroTickets),
    };
  }

  if (raceBudget < minRequiredBudget) {
    return {
      ok: false,
      error: 'BUDGET_INSUFFICIENT',
      message: `予算不足です（${safeTickets.length}点に対して最低 ¥${minRequiredBudget.toLocaleString()} 必要です）`,
      minRequiredBudget,
      modeUsed: allocationMode,
      fallbackUsed: false,
      warning: null,
      ...evaluateTickets(safeTickets),
    };
  }

  // 100円単位に正規化した配分可能予算
  const normalizedBudget = Math.floor(raceBudget / MIN_UNIT) * MIN_UNIT;
  const allHaveOdds = safeTickets.every((t) => parseValidOdds(t.odds) !== null);

  let amounts;
  let modeUsed = allocationMode;
  let fallbackUsed = false;
  let warning = null;

  if (allocationMode === 'dutching') {
    if (allHaveOdds) {
      amounts = computeDutchingAmounts(safeTickets, normalizedBudget);
    } else {
      // 一部または全てオッズ未入力時はウェイト配分へ安全にフォールバック
      amounts = computeWeightAmounts(safeTickets, normalizedBudget, stance);
      modeUsed = 'weight';
      fallbackUsed = true;
      warning =
        'オッズ未入力の買い目があるため、ウェイト配分へフォールバックしました（全買い目にオッズを入力すると均等払戻が有効になります）';
    }
  } else {
    amounts = computeWeightAmounts(safeTickets, normalizedBudget, stance);
  }

  const allocatedTickets = safeTickets.map((t, idx) => ({
    ...t,
    amount: amounts[idx],
  }));

  const evaluation = evaluateTickets(allocatedTickets);

  return {
    ok: true,
    error: null,
    message: null,
    minRequiredBudget,
    modeUsed,
    fallbackUsed,
    warning,
    ...evaluation,
  };
}

/**
 * 全買い目を一律100円に設定し、レース予算を点数×100円へ同期する
 * @param {Array<object>} tickets
 */
export function allocateFlatMinUnit(tickets) {
  const safeTickets = Array.isArray(tickets) ? tickets : [];
  const nextTickets = safeTickets.map((t) => ({
    ...t,
    amount: MIN_UNIT,
  }));
  const raceBudget = nextTickets.length * MIN_UNIT;
  return {
    ok: true,
    error: null,
    message: null,
    raceBudget,
    ...evaluateTickets(nextTickets),
  };
}
