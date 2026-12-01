/**
 * core/storage.js
 * localStorage永続化・日別セッション管理・Gemini JSONインポート
 * 純粋関数＋ストレージDI（NodeテストでもDOM/ブラウザ不要で検証可能）
 */

import {
  DEFAULT_WEIGHT_BY_TAG,
  TICKET_TYPES,
  makeTicketId,
  normalizeComb,
} from './combinations.js';
import { allocateBudget, parseValidOdds } from './allocator.js';
import { RACE_NUMBERS, RACE_STATUSES } from './ledger.js';
import { VENUES, getVenueCode } from './venueMap.js';
import { normalizeWorkerUrl } from './apiClient.js';

export const STORAGE_KEY = 'boatrace_sessions_v1';
export const STORAGE_WORKER_URL_KEY = 'boatrace_worker_url_v3';
export const STORAGE_API_KEY = 'boatrace_api_key_v3';

export { VENUES, getVenueCode };

/**
 * 合言葉（API_SECRET）を localStorage から読み込む
 * @param {Storage|null} [storage]
 * @returns {string}
 */
export function loadApiKey(storage = globalThis?.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return '';
  try {
    return String(storage.getItem(STORAGE_API_KEY) || '').trim();
  } catch {
    return '';
  }
}

/**
 * 合言葉（API_SECRET）を localStorage へ保存する
 * @param {string} key
 * @param {Storage|null} [storage]
 * @returns {{ ok: boolean, apiKey: string }}
 */
export function saveApiKey(key, storage = globalThis?.localStorage) {
  const normalized = String(key || '').trim();
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, apiKey: normalized };
  }
  try {
    storage.setItem(STORAGE_API_KEY, normalized);
    return { ok: true, apiKey: normalized };
  } catch {
    return { ok: false, apiKey: normalized };
  }
}

/**
 * Cloudflare Workers API ベースURLを localStorage から読み込む
 * @param {Storage|null} [storage]
 * @returns {string}
 */
export function loadWorkerUrl(storage = globalThis?.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return '';
  try {
    return normalizeWorkerUrl(storage.getItem(STORAGE_WORKER_URL_KEY) || '');
  } catch {
    return '';
  }
}

/**
 * Cloudflare Workers API ベースURLを localStorage へ保存する
 * @param {string} url
 * @param {Storage|null} [storage]
 * @returns {{ ok: boolean, url: string }}
 */
export function saveWorkerUrl(url, storage = globalThis?.localStorage) {
  const normalized = normalizeWorkerUrl(url);
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, url: normalized };
  }
  try {
    storage.setItem(STORAGE_WORKER_URL_KEY, normalized);
    return { ok: true, url: normalized };
  } catch {
    return { ok: false, url: normalized };
  }
}

/**
 * analysis テキスト項目を安全に正規化する（文字列 または { title, body } オブジェクトに対応）
 * @param {unknown} value
 * @returns {string|{ title: string, body: string }}
 */
function normalizeAnalysisField(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const title = String(value.title ?? value.heading ?? '').trim();
    const body = String(value.body ?? value.text ?? value.summary ?? value.detail ?? '').trim();
    if (!title && !body) return '';
    if (!title) return body;
    return { title, body };
  }
  return '';
}

function isNonEmptyField(val) {
  if (typeof val === 'string') return val.length > 0;
  if (val && typeof val === 'object') return Boolean(val.title || val.body);
  return false;
}

/**
 * 構造化展開解説（analysis）を正規化する（空または未指定なら null）
 * @param {unknown} raw
 * @returns {object|null}
 */
export function normalizeAnalysis(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const condition = normalizeAnalysisField(raw.condition);
  const main = normalizeAnalysisField(raw.main);
  const sub = normalizeAnalysisField(raw.sub);
  const upset = normalizeAnalysisField(raw.upset);

  let checkpoints = [];
  if (Array.isArray(raw.checkpoints)) {
    checkpoints = raw.checkpoints
      .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  } else if (typeof raw.checkpoints === 'string' && raw.checkpoints.trim()) {
    checkpoints = raw.checkpoints
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.replace(/^[・\-*□☐✓]\s*/, '').trim())
      .filter(Boolean);
  }

  if (
    !isNonEmptyField(condition) &&
    !isNonEmptyField(main) &&
    !isNonEmptyField(sub) &&
    !isNonEmptyField(upset) &&
    checkpoints.length === 0
  ) {
    return null;
  }

  return {
    condition,
    main,
    sub,
    upset,
    checkpoints,
  };
}

function formatDecimalMetric(val, digits = 2) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val.toFixed(digits);
  }
  return String(val).trim();
}

function parseFalseStartInfo(item) {
  const raw = item.f ?? item.fCount ?? item.fl ?? item.falseStart ?? item.fNum;
  if (raw === null || raw === undefined || raw === '') {
    return { fCount: 0, fLabel: '' };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const n = Math.max(0, Math.floor(raw));
    return { fCount: n, fLabel: n > 0 ? `F${n}` : '' };
  }
  const str = String(raw).trim();
  const fMatch = str.match(/F\s*(\d+)/i);
  if (fMatch) {
    const n = Number(fMatch[1]);
    return { fCount: n, fLabel: n > 0 ? str : '' };
  }
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    return { fCount: n, fLabel: n > 0 ? `F${n}` : '' };
  }
  return { fCount: 0, fLabel: str === 'F0' ? '' : str };
}

function formatMotorInfo(item) {
  if (typeof item.motor === 'string' && item.motor.trim()) {
    const rate = item.motorRate ?? item.motor2ren;
    if (rate !== undefined && rate !== null && rate !== '' && !item.motor.includes('%')) {
      return `${item.motor.trim()} (${rate}%)`;
    }
    return item.motor.trim();
  }
  if (item.motor && typeof item.motor === 'object') {
    const no = item.motor.no ?? item.motor.number ?? item.motor.id ?? '';
    const rate = item.motor.rate ?? item.motor.ren2 ?? item.motor.pct ?? '';
    if (no !== '' && rate !== '') return `${no}号(${rate}%)`;
    if (no !== '') return `${no}号`;
    if (rate !== '') return `${rate}%`;
  }
  const motorNo = item.motorNo ?? (typeof item.motor === 'number' ? item.motor : '');
  const motorRate = item.motorRate ?? item.motor2ren ?? '';
  if (motorNo !== '' && motorRate !== '') {
    const rateStr = String(motorRate).includes('%') ? String(motorRate) : `${motorRate}%`;
    return `${motorNo}号(${rateStr})`;
  }
  if (motorNo !== '') return `${motorNo}号`;
  if (motorRate !== '') {
    return String(motorRate).includes('%') ? String(motorRate) : `${motorRate}%`;
  }
  return '';
}

/**
 * 6艇出走表（racers）配列を正規化する（未指定時は空配列）
 * @param {unknown} raw
 * @returns {Array<object>}
 */
export function normalizeRacers(raw) {
  if (!Array.isArray(raw)) return [];
  const seenBoats = new Set();
  const list = [];

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rawBoat = Number(item.boat ?? item.lane ?? item.waku ?? item.no ?? item.number ?? i + 1);
    const boat = Number.isInteger(rawBoat) && rawBoat >= 1 && rawBoat <= 6 ? rawBoat : i + 1;
    if (boat < 1 || boat > 6 || seenBoats.has(boat)) continue;
    seenBoats.add(boat);

    const { fCount, fLabel } = parseFalseStartInfo(item);

    list.push({
      boat,
      name: String(item.name ?? item.racerName ?? item.player ?? '').trim(),
      grade: String(item.grade ?? item.class ?? item.rank ?? '').trim().toUpperCase(),
      fCount,
      fLabel,
      avgSt: formatDecimalMetric(item.avgSt ?? item.avgST ?? item.st ?? item.averageSt, 2),
      natRate: formatDecimalMetric(
        item.natRate ?? item.nationalRate ?? item.winRate ?? item.zenkoku ?? item.rate,
        2
      ),
      locRate: formatDecimalMetric(item.locRate ?? item.localRate ?? item.tochi, 2),
      motor: formatMotorInfo(item),
      note: String(
        item.note ?? item.memo ?? item.comment ?? item.condition ?? item.eval ?? ''
      ).trim(),
    });
  }

  return list.sort((a, b) => a.boat - b.boat);
}

/**
 * 空のレースデータを生成する
 * @param {number} raceNo 1〜12
 */
export function createEmptyRace(raceNo) {
  return {
    raceNo,
    status: 'planned',
    title: `${raceNo}R`,
    memo: '',
    analysis: null,
    racers: [],
    beforeinfo: null,
    oddsFetchedAt: null,
    allocationMode: 'weight',
    stance: 'balanced',
    raceBudget: 3000,
    tickets: [],
    result: {
      isSettled: false,
      winningCombs: { '3t': '', '3f': '', '2t': '', '2f': '' },
      payout: 0,
    },
  };
}

/**
 * 取得したライブオッズマップをレース買い目へ反映する
 * - 既存の有効オッズを prevOdds へ退避してから新 odds を反映する
 * - 未発売・欠損時は既存値を維持
 * @param {object} race
 * @param {Record<string, Record<string, number|null>>} oddsByType
 * @param {string|null} fetchedAt
 */
export function applyLiveOddsToRace(race, oddsByType, fetchedAt = null) {
  const tickets = Array.isArray(race?.tickets) ? race.tickets : [];
  let updatedCount = 0;

  const nextTickets = tickets.map((t) => {
    const map = oddsByType?.[t.type];
    if (!map || typeof map !== 'object' || Object.keys(map).length === 0) {
      return t;
    }
    if (Object.prototype.hasOwnProperty.call(map, t.comb)) {
      const prevOdds = parseValidOdds(t.odds);
      const nextOdds = parseValidOdds(map[t.comb]);
      if (nextOdds !== null) {
        updatedCount += 1;
        return {
          ...t,
          prevOdds,
          odds: nextOdds,
        };
      }
      return {
        ...t,
        prevOdds,
        odds: null,
      };
    }
    return t;
  });

  return {
    race: {
      ...race,
      oddsFetchedAt:
        updatedCount > 0 ? fetchedAt || race.oddsFetchedAt || null : race.oddsFetchedAt || null,
      tickets: nextTickets,
    },
    updatedCount,
  };
}

/**
 * 取得した直前展示情報（beforeinfo）をレースへ保存する（既存analysis/memoは保持）
 * @param {object} race
 * @param {object} beforeinfo
 */
export function applyBeforeinfoToRace(race, beforeinfo) {
  if (!beforeinfo || typeof beforeinfo !== 'object') return race;
  return {
    ...race,
    beforeinfo: {
      fetchedAt: beforeinfo.fetchedAt || null,
      stabilizer: Boolean(beforeinfo.stabilizer),
      weather: beforeinfo.weather || null,
      boats: Array.isArray(beforeinfo.boats) ? beforeinfo.boats : [],
    },
  };
}

/**
 * 指定レースの収支のみを未購入（planned）・払戻0円にリセットする
 * （解説・出走表・買い目はそのまま維持）
 * @param {object} race
 */
export function resetRaceLedgerOnly(race) {
  return {
    ...race,
    status: 'planned',
    result: {
      isSettled: false,
      winningCombs: { '3t': '', '3f': '', '2t': '', '2f': '' },
      payout: 0,
    },
  };
}

/**
 * セッション全12Rの収支だけをリセットする（解説・出走表・買い目は残す）
 * @param {object} session
 */
export function resetSessionLedgerOnly(session) {
  const next = normalizeSession(structuredClone(session));
  for (const no of RACE_NUMBERS) {
    const key = String(no);
    next.races[key] = resetRaceLedgerOnly(next.races[key]);
  }
  return next;
}

/**
 * 当日セッションの全データを初期状態へクリアする（日付・場・軍資金設定のみ維持）
 * @param {object} session
 */
export function clearSessionAllData(session) {
  return createDaySession({
    sessionId: session?.sessionId,
    date: session?.date,
    venue: session?.venue,
    dailyBudget: session?.dailyBudget,
    activeRaceNo: 1,
  });
}

/**
 * 新しい開催日セッション（DaySession）を生成する
 * @param {{ date?: string, venue?: string, dailyBudget?: number, activeRaceNo?: number }} params
 */
export function createDaySession(params = {}) {
  const date = params.date || formatTodayDate();
  const venue = params.venue || '常滑';
  const venueCode = getVenueCode(venue);
  const sessionId = params.sessionId || `${date}_${venueCode}`;
  const dailyBudget = Number(params.dailyBudget) > 0 ? Number(params.dailyBudget) : 20000;
  const activeRaceNo =
    params.activeRaceNo >= 1 && params.activeRaceNo <= 12 ? params.activeRaceNo : 1;

  const races = {};
  for (const no of RACE_NUMBERS) {
    races[String(no)] = createEmptyRace(no);
  }

  return {
    sessionId,
    date,
    venue,
    dailyBudget,
    activeRaceNo,
    races,
  };
}

/**
 * 今日の日付を YYYY-MM-DD 形式で返す
 */
export function formatTodayDate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * localStorage からセッション一覧を読み込む
 * @param {Storage|null} [storage]
 * @returns {Array<object>}
 */
export function loadSessions(storage = globalThis?.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeSession);
  } catch {
    return [];
  }
}

/**
 * localStorage へセッション一覧を保存する
 * @param {Array<object>} sessions
 * @param {Storage|null} [storage]
 * @returns {{ ok: boolean, error?: string }}
 */
export function saveSessions(sessions, storage = globalThis?.localStorage) {
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, error: 'STORAGE_UNAVAILABLE' };
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'STORAGE_WRITE_ERROR' };
  }
}

/**
 * セッション構造を1R〜12R欠落なく正規化する
 * @param {object} session
 */
export function normalizeSession(session) {
  const base = createDaySession({
    sessionId: session?.sessionId,
    date: session?.date,
    venue: session?.venue,
    dailyBudget: session?.dailyBudget,
    activeRaceNo: session?.activeRaceNo,
  });

  if (session?.races && typeof session.races === 'object') {
    for (const no of RACE_NUMBERS) {
      const key = String(no);
      const src = session.races[key] || session.races[no];
      if (src) {
        const isSettled = Boolean(src.result?.isSettled);
        const normalizedStatus = isSettled
          ? 'settled'
          : RACE_STATUSES.includes(src.status)
            ? src.status
            : 'planned';

        base.races[key] = {
          ...createEmptyRace(no),
          ...src,
          raceNo: no,
          status: normalizedStatus,
          analysis: normalizeAnalysis(src.analysis),
          racers: normalizeRacers(src.racers),
          beforeinfo:
            src.beforeinfo && typeof src.beforeinfo === 'object' ? src.beforeinfo : null,
          oddsFetchedAt:
            typeof src.oddsFetchedAt === 'string' && src.oddsFetchedAt ? src.oddsFetchedAt : null,
          tickets: Array.isArray(src.tickets) ? src.tickets : [],
          result: {
            isSettled,
            winningCombs: {
              '3t': src.result?.winningCombs?.['3t'] || '',
              '3f': src.result?.winningCombs?.['3f'] || '',
              '2t': src.result?.winningCombs?.['2t'] || '',
              '2f': src.result?.winningCombs?.['2f'] || '',
            },
            payout: Math.max(0, Number(src.result?.payout) || 0),
          },
        };
      }
    }
  }
  return base;
}

/**
 * セッション一覧に指定セッションを upsert する
 * @param {Array<object>} sessions
 * @param {object} targetSession
 * @returns {Array<object>}
 */
export function upsertSession(sessions, targetSession) {
  const list = Array.isArray(sessions) ? [...sessions] : [];
  const idx = list.findIndex((s) => s.sessionId === targetSession.sessionId);
  if (idx >= 0) {
    list[idx] = targetSession;
  } else {
    list.unshift(targetSession);
  }
  return list;
}

/**
 * コードフェンス（```json ... ```）を取り除く
 * @param {string} rawText
 * @returns {string}
 */
function stripCodeFence(rawText) {
  const trimmed = String(rawText || '').trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

/**
 * Gemini朝まとめ予想JSONをパース・バリデーションする
 * @param {string} rawText
 * @returns {{ ok: boolean, data?: object, error?: string, message?: string }}
 */
export function parseGeminiImport(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      error: 'EMPTY_INPUT',
      message: 'JSONテキストが入力されていません',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(stripCodeFence(rawText));
  } catch (err) {
    return {
      ok: false,
      error: 'INVALID_JSON',
      message: `JSONの構文エラーです: ${err.message}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'INVALID_SCHEMA',
      message: 'JSONのルートはオブジェクトである必要があります',
    };
  }

  if (!Array.isArray(parsed.races) || parsed.races.length === 0) {
    return {
      ok: false,
      error: 'INVALID_SCHEMA',
      message: 'races 配列（1レース以上）が必要です',
    };
  }

  const normalizedRaces = [];
  for (let i = 0; i < parsed.races.length; i += 1) {
    const r = parsed.races[i];
    if (!r || typeof r !== 'object') {
      return {
        ok: false,
        error: 'INVALID_SCHEMA',
        message: `races[${i}] がオブジェクトではありません`,
      };
    }

    const raceNo = Number(r.raceNo);
    if (!Number.isInteger(raceNo) || raceNo < 1 || raceNo > 12) {
      return {
        ok: false,
        error: 'INVALID_RACE_NO',
        message: `races[${i}].raceNo は 1〜12 の整数で指定してください（指定値: ${r.raceNo}）`,
      };
    }

    if (!Array.isArray(r.tickets)) {
      return {
        ok: false,
        error: 'INVALID_SCHEMA',
        message: `${raceNo}R の tickets が配列ではありません`,
      };
    }

    const seenIds = new Set();
    const normalizedTickets = [];
    for (let j = 0; j < r.tickets.length; j += 1) {
      const t = r.tickets[j];
      if (!t || typeof t !== 'object') {
        return {
          ok: false,
          error: 'INVALID_TICKET',
          message: `${raceNo}R tickets[${j}] が不正です`,
        };
      }
      const type = String(t.type || '').toLowerCase();
      if (!TICKET_TYPES.includes(type)) {
        return {
          ok: false,
          error: 'INVALID_TICKET_TYPE',
          message: `${raceNo}R tickets[${j}] の券種 "${t.type}" は無効です（3t/3f/2t/2f）`,
        };
      }
      const comb = normalizeComb(type, String(t.comb || ''));
      if (!comb) {
        return {
          ok: false,
          error: 'INVALID_TICKET_COMB',
          message: `${raceNo}R tickets[${j}] の買い目 "${t.comb}" は無効です`,
        };
      }
      const id = makeTicketId(type, comb);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const tag =
        t.tag === 'main' || t.tag === 'sub' || t.tag === 'upset' ? t.tag : 'main';
      const weight =
        typeof t.weight === 'number' && t.weight > 0
          ? t.weight
          : DEFAULT_WEIGHT_BY_TAG[tag];
      const odds = parseValidOdds(t.odds);
      const amount =
        typeof t.amount === 'number' && t.amount >= 100
          ? Math.round(t.amount / 100) * 100
          : 100;

      normalizedTickets.push({
        id,
        type,
        comb,
        tag,
        weight,
        odds,
        amount,
      });
    }

    normalizedRaces.push({
      raceNo,
      title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : `${raceNo}R`,
      memo: typeof r.memo === 'string' ? r.memo.trim() : '',
      analysis: normalizeAnalysis(r.analysis),
      racers: normalizeRacers(r.racers),
      raceBudget:
        typeof r.raceBudget === 'number' && r.raceBudget >= 0
          ? Math.round(r.raceBudget / 100) * 100
          : Math.max(1000, normalizedTickets.length * 100),
      allocationMode: r.allocationMode === 'dutching' ? 'dutching' : 'weight',
      stance:
        r.stance === 'solid' || r.stance === 'wind' || r.stance === 'balanced'
          ? r.stance
          : 'balanced',
      tickets: normalizedTickets,
    });
  }

  return {
    ok: true,
    data: {
      date: typeof parsed.date === 'string' && parsed.date.trim() ? parsed.date.trim() : null,
      venue: typeof parsed.venue === 'string' && parsed.venue.trim() ? parsed.venue.trim() : null,
      dailyBudget:
        typeof parsed.dailyBudget === 'number' && parsed.dailyBudget > 0
          ? Math.round(parsed.dailyBudget / 100) * 100
          : null,
      races: normalizedRaces,
    },
  };
}

/**
 * パース済みGemini予想データを既存DaySessionへマージする
 * @param {object} session
 * @param {object} importData parseGeminiImport().data
 * @param {'replace'|'append'} [mode='replace']
 * @returns {{ session: object, importedRaceNos: number[], addedTicketsTotal: number, skippedTicketsTotal: number }}
 */
export function mergeGeminiImportIntoSession(session, importData, mode = 'replace') {
  const next = normalizeSession(structuredClone(session));

  if (importData.date) next.date = importData.date;
  if (importData.venue) next.venue = importData.venue;
  if (importData.dailyBudget) next.dailyBudget = importData.dailyBudget;
  if (importData.date || importData.venue) {
    next.sessionId = `${next.date}_${getVenueCode(next.venue)}`;
  }

  const importedRaceNos = [];
  let addedTicketsTotal = 0;
  let skippedTicketsTotal = 0;

  for (const r of importData.races) {
    const key = String(r.raceNo);
    const prevRace = next.races[key] || createEmptyRace(r.raceNo);

    let mergedTickets;
    if (mode === 'append') {
      const existingIds = new Set(prevRace.tickets.map((t) => t.id));
      mergedTickets = [...prevRace.tickets];
      for (const t of r.tickets) {
        if (existingIds.has(t.id)) {
          skippedTicketsTotal += 1;
        } else {
          existingIds.add(t.id);
          mergedTickets.push(t);
          addedTicketsTotal += 1;
        }
      }
    } else {
      mergedTickets = [...r.tickets];
      addedTicketsTotal += r.tickets.length;
    }

    const raceBudget =
      r.raceBudget === 0 ? 0 : Math.max(r.raceBudget, mergedTickets.length * 100);
    const alloc = allocateBudget(mergedTickets, {
      raceBudget,
      allocationMode: r.allocationMode,
      stance: r.stance,
    });

    next.races[key] = {
      ...prevRace,
      raceNo: r.raceNo,
      status: 'planned',
      title: r.title || prevRace.title,
      memo: r.memo || prevRace.memo,
      analysis: mode === 'append' ? (r.analysis ?? prevRace.analysis ?? null) : (r.analysis ?? null),
      racers:
        mode === 'append'
          ? (r.racers?.length > 0 ? r.racers : prevRace.racers || [])
          : (r.racers || []),
      raceBudget,
      allocationMode: r.allocationMode,
      stance: r.stance,
      tickets: alloc.ok ? alloc.tickets : mergedTickets,
      result:
        mode === 'append'
          ? prevRace.result
          : {
              isSettled: false,
              winningCombs: { '3t': '', '3f': '', '2t': '', '2f': '' },
              payout: 0,
            },
    };

    importedRaceNos.push(r.raceNo);
  }

  if (importedRaceNos.length > 0) {
    next.activeRaceNo = importedRaceNos[0];
  }

  return {
    session: next,
    importedRaceNos,
    addedTicketsTotal,
    skippedTicketsTotal,
  };
}

/**
 * 全セッションのバックアップJSON文字列を出力する
 * @param {Array<object>} sessions
 * @returns {string}
 */
export function exportBackupJson(sessions) {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      sessions: Array.isArray(sessions) ? sessions : [],
    },
    null,
    2
  );
}

/**
 * バックアップJSON文字列をパース・検証してセッション配列を返す
 * @param {string} rawText
 * @returns {{ ok: boolean, sessions?: Array<object>, error?: string, message?: string }}
 */
export function parseBackupJson(rawText) {
  try {
    const parsed = JSON.parse(stripCodeFence(rawText));
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.sessions)
        ? parsed.sessions
        : null;
    if (!list) {
      return {
        ok: false,
        error: 'INVALID_BACKUP',
        message: 'バックアップ形式が不正です（sessions配列が見つかりません）',
      };
    }
    return { ok: true, sessions: list.map(normalizeSession) };
  } catch (err) {
    return {
      ok: false,
      error: 'INVALID_JSON',
      message: `バックアップJSONの読み込みに失敗しました: ${err.message}`,
    };
  }
}
