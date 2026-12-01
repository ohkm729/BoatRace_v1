/**
 * core/combinations.js
 * マークシート選択状態→4券種展開・同時点数計算・重複排除
 * 純粋関数のみで構成（DOM依存なし）
 */

export const TICKET_TYPES = Object.freeze(['3t', '3f', '2t', '2f']);
export const BOAT_NUMBERS = Object.freeze([1, 2, 3, 4, 5, 6]);

export const DEFAULT_WEIGHT_BY_TAG = Object.freeze({
  main: 20,
  sub: 12,
  upset: 8,
});

/**
 * 艇番配列を1〜6の整数のみに正規化し、重複排除＆昇順ソートする
 * @param {number[]|undefined|null} arr
 * @returns {number[]}
 */
export function normalizeBoats(arr) {
  if (!Array.isArray(arr)) return [];
  const set = new Set();
  for (const v of arr) {
    const n = Number(v);
    if (Number.isInteger(n) && n >= 1 && n <= 6) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * 全着（BOX）列を1着・2着・3着へ統合した実効選択配列を返す
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {{ eff1: number[], eff2: number[], eff3: number[] }}
 */
export function getEffectiveSelection(selection = {}) {
  const box = normalizeBoats(selection.box);
  const eff1 = normalizeBoats([...(selection.first || []), ...box]);
  const eff2 = normalizeBoats([...(selection.second || []), ...box]);
  const eff3 = normalizeBoats([...(selection.third || []), ...box]);
  return { eff1, eff2, eff3 };
}

/**
 * 3連単（"a-b-c"）を展開
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {string[]}
 */
export function expand3t(selection) {
  const { eff1, eff2, eff3 } = getEffectiveSelection(selection);
  const results = [];
  for (const a of eff1) {
    for (const b of eff2) {
      if (a === b) continue;
      for (const c of eff3) {
        if (c === a || c === b) continue;
        results.push(`${a}-${b}-${c}`);
      }
    }
  }
  return results;
}

/**
 * 3連複（"min=mid=max"）を展開・重複排除
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {string[]}
 */
export function expand3f(selection) {
  const list3t = expand3t(selection);
  const set = new Set();
  for (const comb of list3t) {
    const sorted = comb
      .split('-')
      .map(Number)
      .sort((a, b) => a - b)
      .join('=');
    set.add(sorted);
  }
  return Array.from(set).sort();
}

/**
 * 2連単（"a-b"）を展開
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {string[]}
 */
export function expand2t(selection) {
  const { eff1, eff2 } = getEffectiveSelection(selection);
  const results = [];
  for (const a of eff1) {
    for (const b of eff2) {
      if (a === b) continue;
      results.push(`${a}-${b}`);
    }
  }
  return results;
}

/**
 * 2(拡)連複（"min=max"）を展開・重複排除
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {string[]}
 */
export function expand2f(selection) {
  const list2t = expand2t(selection);
  const set = new Set();
  for (const comb of list2t) {
    const sorted = comb
      .split('-')
      .map(Number)
      .sort((a, b) => a - b)
      .join('=');
    set.add(sorted);
  }
  return Array.from(set).sort();
}

/**
 * 4券種を同時計算して点数と展開リストを返す
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 */
export function countAll(selection) {
  const list3t = expand3t(selection);
  const list3f = expand3f(selection);
  const list2t = expand2t(selection);
  const list2f = expand2f(selection);

  return {
    count3t: list3t.length,
    count3f: list3f.length,
    count2t: list2t.length,
    count2f: list2f.length,
    lists: {
      '3t': list3t,
      '3f': list3f,
      '2t': list2t,
      '2f': list2f,
    },
  };
}

/**
 * 券種に応じた組み合わせ表記を正規化する（不正なら null）
 * @param {'3t'|'3f'|'2t'|'2f'} type
 * @param {string} comb
 * @returns {string|null}
 */
export function normalizeComb(type, comb) {
  if (!TICKET_TYPES.includes(type) || typeof comb !== 'string') return null;
  const trimmed = comb.trim();
  const isBoxType = type === '3f' || type === '2f';
  const expectedLen = type === '3t' || type === '3f' ? 3 : 2;
  const parts = trimmed.split(/[-=]/).map((s) => Number(s));

  if (parts.length !== expectedLen) return null;
  if (parts.some((n) => !Number.isInteger(n) || n < 1 || n > 6)) return null;
  if (new Set(parts).size !== expectedLen) return null;

  if (isBoxType) {
    return [...parts].sort((a, b) => a - b).join('=');
  }
  return parts.join('-');
}

/**
 * 一意な買い目IDを生成
 * @param {'3t'|'3f'|'2t'|'2f'} type
 * @param {string} comb
 * @returns {string}
 */
export function makeTicketId(type, comb) {
  return `${type}:${comb}`;
}

/**
 * 既存買い目リストへ新しい組み合わせを重複排除してマージする
 * @param {Array<object>} existingTickets
 * @param {string[]} newCombs
 * @param {'3t'|'3f'|'2t'|'2f'} type
 * @param {'main'|'sub'|'upset'} [tag='main']
 * @param {number|null} [weightOverride=null]
 * @returns {{ tickets: Array<object>, addedTickets: Array<object>, addedCount: number, skippedCount: number }}
 */
export function mergeTickets(
  existingTickets,
  newCombs,
  type,
  tag = 'main',
  weightOverride = null
) {
  const safeExisting = Array.isArray(existingTickets) ? existingTickets : [];
  const validTag = tag === 'main' || tag === 'sub' || tag === 'upset' ? tag : 'main';
  const weight =
    typeof weightOverride === 'number' && weightOverride > 0
      ? weightOverride
      : DEFAULT_WEIGHT_BY_TAG[validTag];

  const existingIds = new Set(safeExisting.map((t) => t.id || makeTicketId(t.type, t.comb)));
  const addedTickets = [];
  let skippedCount = 0;

  for (const rawComb of newCombs || []) {
    const comb = normalizeComb(type, rawComb);
    if (!comb) {
      skippedCount += 1;
      continue;
    }
    const id = makeTicketId(type, comb);
    if (existingIds.has(id)) {
      skippedCount += 1;
      continue;
    }
    existingIds.add(id);
    addedTickets.push({
      id,
      type,
      comb,
      tag: validTag,
      weight,
      odds: null,
      amount: 100,
    });
  }

  return {
    tickets: [...safeExisting, ...addedTickets],
    addedTickets,
    addedCount: addedTickets.length,
    skippedCount,
  };
}
