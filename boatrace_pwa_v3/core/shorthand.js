/**
 * core/shorthand.js
 * 略記入力パーサー（例: 1-23-全, 1=2-35, 123BOX）
 * 純粋関数のみで構成（DOM依存なし）
 */

import {
  BOAT_NUMBERS,
  TICKET_TYPES,
  expand2f,
  expand2t,
  expand3f,
  expand3t,
  normalizeBoats,
} from './combinations.js';

/**
 * 全角数字・全角記号・スペースを半角へ正規化する
 * @param {string} str
 * @returns {string}
 */
export function normalizeShorthandText(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[ａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[－ー―−‐–—]/g, '-')
    .replace(/[＝]/g, '=')
    .replace(/[，、]/g, ',')
    .replace(/[：]/g, ':')
    .replace(/　/g, ' ');
}

/**
 * セグメント文字列（例: "23", "全", "9", "ALL"）を艇番配列へ変換
 * @param {string} seg
 * @returns {number[]|null}
 */
function parseBoatGroup(seg) {
  const s = seg.trim().toUpperCase();
  if (!s) return null;
  if (s === '全' || s === '9' || s === 'ALL' || s === '流し' || s === 'ナガシ') {
    return [...BOAT_NUMBERS];
  }
  // 1〜6以外の文字が混じっていればエラー
  if (!/^[1-6]+$/.test(s)) {
    return null;
  }
  const boats = normalizeBoats(s.split('').map(Number));
  return boats.length > 0 ? boats : null;
}

/**
 * 指定券種に応じた展開関数を呼び出す
 * @param {'3t'|'3f'|'2t'|'2f'} type
 * @param {{ first?: number[], second?: number[], third?: number[], box?: number[] }} selection
 * @returns {string[]}
 */
function expandByType(type, selection) {
  switch (type) {
    case '3t':
      return expand3t(selection);
    case '3f':
      return expand3f(selection);
    case '2t':
      return expand2t(selection);
    case '2f':
      return expand2f(selection);
    default:
      return [];
  }
}

/**
 * 単一トークンをパースして組み合わせ配列を返す
 * @param {string} rawToken
 * @param {'3t'|'3f'|'2t'|'2f'} defaultType
 * @returns {{ ok: boolean, type: string, combs: string[], error?: string }}
 */
function parseSingleToken(rawToken, defaultType) {
  let token = rawToken.trim();
  let type = defaultType;

  // 先頭に券種プレフィックスがあれば解釈（例: 3f:123BOX）
  const prefixMatch = token.match(/^(3t|3f|2t|2f):(.+)$/i);
  if (prefixMatch) {
    type = prefixMatch[1].toLowerCase();
    token = prefixMatch[2].trim();
  }

  // スペース除去（トークン内部の軽微なスペース吸収）
  token = token.replace(/\s+/g, '');
  if (!token) {
    return { ok: true, type, combs: [] };
  }

  // 1. BOX表記: "123BOX", "123B", "123ボックス", "全BOX"
  const boxMatch = token.match(/^([1-6全9]+)(?:BOX|B|ボックス)$/i);
  if (boxMatch) {
    const boats = parseBoatGroup(boxMatch[1]);
    if (!boats) {
      return { ok: false, type, combs: [], error: `不正なBOX指定: ${rawToken}` };
    }
    const minNeeded = type === '3t' || type === '3f' ? 3 : 2;
    if (boats.length < minNeeded) {
      return {
        ok: false,
        type,
        combs: [],
        error: `BOX指定の艇数が不足しています（${minNeeded}艇以上必要）: ${rawToken}`,
      };
    }
    return { ok: true, type, combs: expandByType(type, { box: boats }) };
  }

  // 2. 区切り文字（- または =）で分解
  const separators = [];
  const parts = [];
  let buf = '';
  for (const ch of token) {
    if (ch === '-' || ch === '=') {
      parts.push(buf);
      separators.push(ch);
      buf = '';
    } else {
      buf += ch;
    }
  }
  parts.push(buf);

  const isThree = type === '3t' || type === '3f';

  // 3連系（3パーツ）
  if (isThree) {
    if (parts.length !== 3) {
      return { ok: false, type, combs: [], error: `3連系の書式が不正です: ${rawToken}` };
    }
    const g1 = parseBoatGroup(parts[0]);
    const g2 = parseBoatGroup(parts[1]);
    const g3 = parseBoatGroup(parts[2]);
    if (!g1 || !g2 || !g3) {
      return { ok: false, type, combs: [], error: `艇番の指定が不正です: ${rawToken}` };
    }

    const [sep1, sep2] = separators;
    const set = new Set();

    const addExpanded = (f, s, t) => {
      for (const c of expandByType(type, { first: f, second: s, third: t })) {
        set.add(c);
      }
    };

    if (sep1 === '-' && sep2 === '-') {
      addExpanded(g1, g2, g3);
    } else if (sep1 === '=' && sep2 === '-') {
      // 1着・2着の折り返し（例: 1=2-35 -> 1-2-35 + 2-1-35）
      addExpanded(g1, g2, g3);
      addExpanded(g2, g1, g3);
    } else if (sep1 === '-' && sep2 === '=') {
      // 2着・3着の折り返し（例: 1-2=35 -> 1-2-35 + 1-35-2）
      addExpanded(g1, g2, g3);
      addExpanded(g1, g3, g2);
    } else if (sep1 === '=' && sep2 === '=') {
      // 全順列折り返し（3連複ならそのまま正規化）
      if (type === '3f') {
        addExpanded(g1, g2, g3);
      } else {
        addExpanded(g1, g2, g3);
        addExpanded(g1, g3, g2);
        addExpanded(g2, g1, g3);
        addExpanded(g2, g3, g1);
        addExpanded(g3, g1, g2);
        addExpanded(g3, g2, g1);
      }
    }

    const combs = Array.from(set);
    if (combs.length === 0) {
      return { ok: false, type, combs: [], error: `有効な組み合わせが0点です: ${rawToken}` };
    }
    return { ok: true, type, combs };
  }

  // 2連系（2パーツ）
  if (parts.length !== 2) {
    return { ok: false, type, combs: [], error: `2連系の書式が不正です: ${rawToken}` };
  }
  const g1 = parseBoatGroup(parts[0]);
  const g2 = parseBoatGroup(parts[1]);
  if (!g1 || !g2) {
    return { ok: false, type, combs: [], error: `艇番の指定が不正です: ${rawToken}` };
  }

  const sep = separators[0];
  const set = new Set();
  const addExpanded2 = (f, s) => {
    for (const c of expandByType(type, { first: f, second: s })) {
      set.add(c);
    }
  };

  if (sep === '-') {
    addExpanded2(g1, g2);
  } else if (sep === '=') {
    if (type === '2f') {
      addExpanded2(g1, g2);
    } else {
      // 2連単の折り返し
      addExpanded2(g1, g2);
      addExpanded2(g2, g1);
    }
  }

  const combs = Array.from(set);
  if (combs.length === 0) {
    return { ok: false, type, combs: [], error: `有効な組み合わせが0点です: ${rawToken}` };
  }
  return { ok: true, type, combs };
}

/**
 * 複数行・カンマ区切りの略記テキストをパースして重複排除した結果を返す
 * @param {string} input
 * @param {'3t'|'3f'|'2t'|'2f'} [defaultType='3t']
 * @returns {{ combs: string[], items: Array<{ type: string, comb: string }>, type: string, errors: string[] }}
 */
export function parseShorthand(input, defaultType = '3t') {
  const safeType = TICKET_TYPES.includes(defaultType) ? defaultType : '3t';
  const normalized = normalizeShorthandText(input);

  // 改行・カンマ・セミコロンで分割（行内のスペース区切りもトークンとして扱う）
  const rawTokens = normalized
    .split(/[\r\n,;]+/)
    .flatMap((line) => line.trim().split(/\s+/))
    .map((t) => t.trim())
    .filter(Boolean);

  const seenIds = new Set();
  const items = [];
  const combs = [];
  const errors = [];

  for (const token of rawTokens) {
    const res = parseSingleToken(token, safeType);
    if (!res.ok) {
      errors.push(res.error || `解析エラー: ${token}`);
      continue;
    }
    for (const comb of res.combs) {
      const id = `${res.type}:${comb}`;
      if (!seenIds.has(id)) {
        seenIds.add(id);
        items.push({ type: res.type, comb });
        combs.push(comb);
      }
    }
  }

  return {
    combs,
    items,
    type: safeType,
    errors,
  };
}
