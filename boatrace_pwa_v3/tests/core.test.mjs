import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  countAll,
  expand2f,
  expand2t,
  expand3f,
  expand3t,
  mergeTickets,
} from '../core/combinations.js';
import { parseShorthand } from '../core/shorthand.js';
import { allocateBudget, allocateFlatMinUnit, evaluateTickets } from '../core/allocator.js';
import { calculateDayLedger, calculateRaceSummary } from '../core/ledger.js';
import {
  STORAGE_API_KEY,
  STORAGE_KEY,
  STORAGE_WORKER_URL_KEY,
  applyBeforeinfoToRace,
  applyLiveOddsToRace,
  clearSessionAllData,
  createDaySession,
  exportBackupJson,
  loadApiKey,
  loadSessions,
  loadWorkerUrl,
  mergeGeminiImportIntoSession,
  parseBackupJson,
  parseGeminiImport,
  resetRaceLedgerOnly,
  resetSessionLedgerOnly,
  saveApiKey,
  saveSessions,
  saveWorkerUrl,
} from '../core/storage.js';
import { formatHd, getVenueCode, getVenueName } from '../core/venueMap.js';
import {
  fetchBeforeinfo,
  fetchOddsAndBeforeinfo,
  fetchRaceOdds,
  testWorkerHealth,
} from '../core/apiClient.js';

describe('core/combinations.js', () => {
  it('① box: [1,2,3] → 3連単6点・3連複1点・2連単6点・2連複3点', () => {
    const res = countAll({ box: [1, 2, 3] });
    assert.equal(res.count3t, 6);
    assert.equal(res.count3f, 1);
    assert.equal(res.count2t, 6);
    assert.equal(res.count2f, 3);
    assert.deepEqual(res.lists['3f'], ['1=2=3']);
    assert.deepEqual(res.lists['2f'], ['1=2', '1=3', '2=3']);
  });

  it('② first: [1], second: [1..6], third: [1..6] → 3連単20点・2連単5点', () => {
    const sel = { first: [1], second: [1, 2, 3, 4, 5, 6], third: [1, 2, 3, 4, 5, 6] };
    const res = countAll(sel);
    assert.equal(res.count3t, 20);
    assert.equal(res.count2t, 5);
    assert.equal(res.count3f, 10);
    assert.equal(res.count2f, 5);
  });

  it('フォーメーション＋全着BOXの複合展開が正しく機能する', () => {
    const list3t = expand3t({ first: [1], box: [2, 3] });
    // eff1=[1,2,3], eff2=[2,3], eff3=[2,3] -> 1-2-3, 1-3-2 のみ（2,3は2着3着で重複消化されるため）
    assert.deepEqual(list3t, ['1-2-3', '1-3-2']);
    assert.deepEqual(expand3f({ first: [1], box: [2, 3] }), ['1=2=3']);
    assert.equal(expand2t({ first: [1], box: [2, 3] }).length, 4);
    assert.equal(expand2f({ first: [1], box: [2, 3] }).length, 3);
  });

  it('③ 重複マージ時に既存IDが二重登録されないこと', () => {
    const firstMerge = mergeTickets([], ['1-2-3', '1-2-4', '1-3-2'], '3t', 'main');
    assert.equal(firstMerge.addedCount, 3);
    assert.equal(firstMerge.skippedCount, 0);

    const secondMerge = mergeTickets(
      firstMerge.tickets,
      ['1-2-3', '1-2-4', '1-2-5', '1-2-6', '1-2-5'],
      '3t',
      'upset'
    );
    assert.equal(secondMerge.addedCount, 2);
    assert.equal(secondMerge.skippedCount, 3);
    assert.equal(secondMerge.tickets.length, 5);

    const ids = secondMerge.tickets.map((t) => t.id);
    assert.equal(new Set(ids).size, 5);
  });
});

describe('core/shorthand.js', () => {
  it('1-23-全 → 8点に展開される', () => {
    const res = parseShorthand('1-23-全', '3t');
    assert.equal(res.errors.length, 0);
    assert.equal(res.combs.length, 8);
    assert.ok(res.combs.includes('1-2-3'));
    assert.ok(res.combs.includes('1-2-6'));
    assert.ok(res.combs.includes('1-3-2'));
    assert.ok(res.combs.includes('1-3-6'));
  });

  it('1=2-35 → 4点（1着2着折り返し）に展開される', () => {
    const res = parseShorthand('1=2-35', '3t');
    assert.equal(res.errors.length, 0);
    assert.deepEqual(res.combs.sort(), ['1-2-3', '1-2-5', '2-1-3', '2-1-5']);
  });

  it('123BOX → 6点（3連単）／1点（3連複）に展開される', () => {
    const res3t = parseShorthand('123BOX', '3t');
    assert.equal(res3t.errors.length, 0);
    assert.equal(res3t.combs.length, 6);

    const res3f = parseShorthand('123BOX', '3f');
    assert.equal(res3f.errors.length, 0);
    assert.deepEqual(res3f.combs, ['1=2=3']);
  });

  it('全角数字・全角ハイフン・全角イコール・カンマ/複数行混在の正規化と重複排除', () => {
    const input = '１－２３－９，１＝２－３５\n１２３ＢＯＸ';
    const res = parseShorthand(input, '3t');
    assert.equal(res.errors.length, 0);
    // 1-23-9 (8点) + 1=2-35 (2-1-3, 2-1-5が新規2点) + 123BOX (2-3-1, 3-1-2, 3-2-1が新規3点) = 13点
    assert.equal(res.combs.length, 13);
    assert.equal(new Set(res.combs).size, 13);
  });
});

describe('core/allocator.js', () => {
  it('① 予算10,000円・12点配分で合計10,000円・全行100円単位・最低100円になる', () => {
    const tickets = Array.from({ length: 12 }, (_, idx) => ({
      id: `3t:1-${(idx % 5) + 2}-${((idx + 1) % 5) + 2}`,
      type: '3t',
      comb: `1-${(idx % 5) + 2}-${((idx + 1) % 5) + 2}`,
      tag: idx < 8 ? 'main' : 'upset',
      weight: idx < 4 ? 20 : idx < 8 ? 12 : 7,
      odds: null,
      amount: 100,
    }));

    for (const stance of ['balanced', 'solid', 'wind']) {
      const res = allocateBudget(tickets, {
        raceBudget: 10000,
        allocationMode: 'weight',
        stance,
      });
      assert.equal(res.ok, true);
      assert.equal(res.totalBet, 10000);
      assert.equal(res.tickets.length, 12);
      for (const t of res.tickets) {
        assert.ok(t.amount >= 100, `最低100円違反: ${t.amount}`);
        assert.equal(t.amount % 100, 0, `100円単位違反: ${t.amount}`);
      }
      const sum = res.tickets.reduce((acc, t) => acc + t.amount, 0);
      assert.equal(sum, 10000);
    }
  });

  it('② 均等払戻でオッズ [5.0, 10.0, 20.0] 入力時の合成オッズ（2.857倍）とトリガミ判定の正確性', () => {
    const tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 5.0, amount: 100 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'main', weight: 15, odds: 10.0, amount: 100 },
      { id: '3t:2-1-3', type: '3t', comb: '2-1-3', tag: 'upset', weight: 8, odds: 20.0, amount: 100 },
    ];

    const res = allocateBudget(tickets, {
      raceBudget: 10000,
      allocationMode: 'dutching',
    });

    assert.equal(res.ok, true);
    assert.equal(res.modeUsed, 'dutching');
    assert.equal(res.totalBet, 10000);
    // 合成オッズ: 1 / (1/5 + 1/10 + 1/20) = 1 / 0.35 = 2.857142...
    assert.ok(Math.abs(res.compositeOdds - 2.857142857) < 0.001);
    assert.equal(res.torigamiCount, 0);

    // トリガミが発生するケース（合計10,000円に対しオッズ1.5倍×2,000円=3,000円）
    const torigamiEval = evaluateTickets([
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 1.5, amount: 2000 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'main', weight: 20, odds: 2.0, amount: 8000 },
    ]);
    assert.equal(torigamiEval.torigamiCount, 1);
    assert.equal(torigamiEval.tickets[0].isTorigami, true);
    assert.equal(torigamiEval.tickets[1].isTorigami, false);
  });

  it('③ 予算不足（12点に対し予算1,000円）で安全にエラーを返すこと', () => {
    const tickets = Array.from({ length: 12 }, (_, idx) => ({
      id: `3t:1-2-${idx}`,
      type: '3t',
      comb: `1-2-${(idx % 4) + 3}`,
      tag: 'main',
      weight: 10,
      odds: null,
      amount: 100,
    }));

    const res = allocateBudget(tickets, {
      raceBudget: 1000,
      allocationMode: 'weight',
    });

    assert.equal(res.ok, false);
    assert.equal(res.error, 'BUDGET_INSUFFICIENT');
    assert.equal(res.minRequiredBudget, 1200);
  });

  it('均等払戻で一部オッズ未入力時にウェイト配分へ安全にフォールバックする', () => {
    const tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 5.0, amount: 100 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'upset', weight: 10, odds: null, amount: 100 },
    ];
    const res = allocateBudget(tickets, {
      raceBudget: 2000,
      allocationMode: 'dutching',
      stance: 'balanced',
    });
    assert.equal(res.ok, true);
    assert.equal(res.modeUsed, 'weight');
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.totalBet, 2000);
    assert.ok(res.warning);
  });

  it('予算0円のときはエラーを出さず全買い目を0円（見送り状態）として扱う', () => {
    const tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 5.0, amount: 2000 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'upset', weight: 10, odds: 15.0, amount: 1000 },
    ];
    const res = allocateBudget(tickets, { raceBudget: 0, allocationMode: 'weight' });
    assert.equal(res.ok, true);
    assert.equal(res.error, null);
    assert.equal(res.totalBet, 0);
    assert.equal(res.torigamiCount, 0);
    assert.deepEqual(
      res.tickets.map((t) => t.amount),
      [0, 0]
    );
  });

  it('allocateFlatMinUnit で全買い目を一律100円にしレース予算を点数×100円へ同期する', () => {
    const tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 5.0, amount: 4000 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'main', weight: 15, odds: 10.0, amount: 3000 },
      { id: '3t:3-1-5', type: '3t', comb: '3-1-5', tag: 'upset', weight: 5, odds: 20.0, amount: 3000 },
    ];
    const res = allocateFlatMinUnit(tickets);
    assert.equal(res.ok, true);
    assert.equal(res.raceBudget, 300);
    assert.equal(res.totalBet, 300);
    assert.deepEqual(
      res.tickets.map((t) => t.amount),
      [100, 100, 100]
    );
  });

  it('安全マージン判定（赤<100%, 黄100〜114%, 緑>=115%）が正しく動作する', () => {
    // totalBet = 10,000円
    const evalRes = evaluateTickets([
      // 1,000 * 8.0 = 8,000 -> 80% (danger / 赤)
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 8.0, amount: 1000 },
      // 2,000 * 5.5 = 11,000 -> 110% (warn / 黄 ギリギリ +10%)
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'main', weight: 20, odds: 5.5, amount: 2000 },
      // 7,000 * 2.0 = 14,000 -> 140% (safe / 緑)
      { id: '3t:2-1-3', type: '3t', comb: '2-1-3', tag: 'upset', weight: 10, odds: 2.0, amount: 7000 },
    ]);

    assert.equal(evalRes.totalBet, 10000);
    assert.equal(evalRes.torigamiCount, 1);
    assert.equal(evalRes.thinMarginCount, 1);
    assert.equal(evalRes.tickets[0].marginLevel, 'danger');
    assert.equal(evalRes.tickets[0].isTorigami, true);
    assert.equal(evalRes.tickets[1].marginLevel, 'warn');
    assert.equal(evalRes.tickets[1].marginPct, 10);
    assert.equal(evalRes.tickets[2].marginLevel, 'safe');
    assert.equal(evalRes.tickets[2].marginPct, 40);
  });
});

describe('core/ledger.js', () => {
  it('planned / purchased / settled の分離集計（実投資・予定合計・損益・回収率・軍資金残高）が一致する', () => {
    const session = createDaySession({
      date: '2026-11-29',
      venue: '常滑',
      dailyBudget: 30000,
    });

    // 1R: 投資3,000 / 払戻0 (ハズレ確定 -> settled)
    session.races['1'].status = 'settled';
    session.races['1'].tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: null, amount: 2000 },
      { id: '3t:1-3-2', type: '3t', comb: '1-3-2', tag: 'main', weight: 10, odds: null, amount: 1000 },
    ];
    session.races['1'].result = { isSettled: true, winningCombs: { '3t': '2-1-3', '3f': '', '2t': '', '2f': '' }, payout: 0 };

    // 10R: 予定4,000 / 未購入 (planned -> 実投資0、予定合計のみ加算)
    session.races['10'].status = 'planned';
    session.races['10'].tickets = [
      { id: '3t:1-2-4', type: '3t', comb: '1-2-4', tag: 'main', weight: 20, odds: null, amount: 4000 },
    ];

    // 11R: 投資5,000 / 払戻12,500 (的中確定 -> settled)
    session.races['11'].status = 'settled';
    session.races['11'].tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 5.0, amount: 2500 },
      { id: '3t:2-1-3', type: '3t', comb: '2-1-3', tag: 'upset', weight: 10, odds: 15.0, amount: 2500 },
    ];
    session.races['11'].result = { isSettled: true, winningCombs: { '3t': '1-2-3', '3f': '', '2t': '', '2f': '' }, payout: 12500 };

    // 12R: 投資10,000 / 購入確定済み・未確定 (purchased -> 実投資に計上)
    session.races['12'].status = 'purchased';
    session.races['12'].tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: null, amount: 10000 },
    ];

    const r10 = calculateRaceSummary(session.races['10']);
    assert.equal(r10.status, 'planned');
    assert.equal(r10.plannedBet, 4000);
    assert.equal(r10.raceBet, 0);
    assert.equal(r10.raceProfit, 0);

    const r11 = calculateRaceSummary(session.races['11']);
    assert.equal(r11.status, 'settled');
    assert.equal(r11.raceBet, 5000);
    assert.equal(r11.racePayout, 12500);
    assert.equal(r11.raceProfit, 7500);
    assert.equal(r11.roi, 250);

    const ledger = calculateDayLedger(session);
    // 実投資は 1R(3,000) + 11R(5,000) + 12R(10,000) = 18,000（10R planned 4,000は含まない）
    assert.equal(ledger.totalBet, 18000);
    // 予定合計（全R）は 18,000 + 4,000 = 22,000
    assert.equal(ledger.plannedTotalBet, 22000);
    assert.equal(ledger.totalPayout, 12500);
    assert.equal(ledger.totalProfit, -5500);
    assert.ok(Math.abs(ledger.roi - (12500 / 18000) * 100) < 0.0001);
    assert.equal(ledger.remainingBudget, 24500); // 30000 - 18000 + 12500
    assert.equal(ledger.remainingInvestmentBudget, 12000); // 30000 - 18000
    assert.equal(ledger.purchasedCount, 1);
    assert.equal(ledger.settledCount, 2);
  });
});

describe('core/storage.js', () => {
  it('Gemini予想JSON（複数R）のパース・マージが正常に動作する', () => {
    const geminiJson = JSON.stringify({
      date: '2026-11-29',
      venue: '常滑',
      dailyBudget: 30000,
      races: [
        {
          raceNo: 11,
          title: 'G2レディースCC優勝戦',
          memo: 'イン優勢・2コース差し警戒',
          raceBudget: 5000,
          tickets: [
            { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
            { type: '3t', comb: '2-1-3', tag: 'upset', weight: 8 },
          ],
        },
        {
          raceNo: 12,
          title: 'SGチャレンジカップ優勝戦',
          memo: '北西風5m・①宮之原逃げ本線、③平本攻め警戒',
          raceBudget: 10000,
          tickets: [
            { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
            { type: '3t', comb: '3-1-5', tag: 'upset', weight: 5 },
          ],
        },
      ],
    });

    const parsed = parseGeminiImport(`\`\`\`json\n${geminiJson}\n\`\`\``);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.data.races.length, 2);
    assert.equal(parsed.data.venue, '常滑');

    const baseSession = createDaySession({ date: '2026-11-29', venue: '桐生', dailyBudget: 20000 });
    const merged = mergeGeminiImportIntoSession(baseSession, parsed.data, 'replace');
    assert.deepEqual(merged.importedRaceNos, [11, 12]);
    assert.equal(merged.session.venue, '常滑');
    assert.equal(merged.session.dailyBudget, 30000);
    assert.equal(merged.session.races['11'].tickets.length, 2);
    assert.equal(
      merged.session.races['11'].tickets.reduce((s, t) => s + t.amount, 0),
      5000
    );
    assert.equal(
      merged.session.races['12'].tickets.reduce((s, t) => s + t.amount, 0),
      10000
    );
  });

  it('不正JSONやスキーマ違反時に安全にエラーを返す', () => {
    const broken = parseGeminiImport('{ invalid json');
    assert.equal(broken.ok, false);
    assert.equal(broken.error, 'INVALID_JSON');

    const noRaces = parseGeminiImport(JSON.stringify({ venue: '常滑', races: [] }));
    assert.equal(noRaces.ok, false);
    assert.equal(noRaces.error, 'INVALID_SCHEMA');

    const badRaceNo = parseGeminiImport(
      JSON.stringify({ races: [{ raceNo: 15, tickets: [] }] })
    );
    assert.equal(badRaceNo.ok, false);
    assert.equal(badRaceNo.error, 'INVALID_RACE_NO');

    const badComb = parseGeminiImport(
      JSON.stringify({
        races: [{ raceNo: 12, tickets: [{ type: '3t', comb: '1-1-2' }] }],
      })
    );
    assert.equal(badComb.ok, false);
    assert.equal(badComb.error, 'INVALID_TICKET_COMB');
  });

  it('localStorage DI保存/復元およびバックアップ書き出し/読み込みが動作する', () => {
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };

    const s1 = createDaySession({ date: '2026-11-29', venue: '常滑', dailyBudget: 30000 });
    const saveRes = saveSessions([s1], mockStorage);
    assert.equal(saveRes.ok, true);
    assert.ok(store.has(STORAGE_KEY));

    const loaded = loadSessions(mockStorage);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].sessionId, '2026-11-29_08');

    const backupStr = exportBackupJson(loaded);
    const restored = parseBackupJson(backupStr);
    assert.equal(restored.ok, true);
    assert.equal(restored.sessions.length, 1);
    assert.equal(restored.sessions[0].venue, '常滑');
  });

  it('拡張JSON（racers 6艇出走表・analysis 構造化解説）と未指定の古いJSON後方互換が両立する', () => {
    const extendedJson = JSON.stringify({
      date: '2026-11-29',
      venue: '常滑',
      dailyBudget: 30000,
      races: [
        {
          raceNo: 12,
          title: 'SGチャレンジカップ優勝戦',
          raceBudget: 10000,
          analysis: {
            condition: '北西風5m（ホーム向かい風）・波高4cm',
            main: '①逃げ信頼。②差し追走で1-2-3本線',
            sub: '③外マイ強襲からの1-3-25',
            upset: '③捲り切りで3-1-5の高配当狙い',
            checkpoints: ['展示タイム1・3号艇の比較', 'スタート展示スリット気配'],
          },
          racers: [
            { boat: 1, name: '宮之原 輝紀', grade: 'A1', f: 0, avgSt: 0.13, natRate: 7.42, locRate: 7.15, motor: '42号(45.2%)', note: '出足・行き足ともに上位' },
            { boat: 2, name: '池田 浩二', grade: 'A1', f: 'F1', avgSt: 0.14, natRate: 7.68, locRate: 7.91, motorNo: 18, motorRate: 39.4, note: '地元水面で差し鋭い' },
          ],
          tickets: [
            { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
          ],
        },
        {
          raceNo: 11,
          title: '従来形式レース（analysis/racers未指定）',
          memo: '【本線】イン逃げ中心',
          raceBudget: 3000,
          tickets: [
            { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
          ],
        },
      ],
    });

    const parsed = parseGeminiImport(extendedJson);
    assert.equal(parsed.ok, true);

    const baseSession = createDaySession({ date: '2026-11-29', venue: '常滑' });
    const merged = mergeGeminiImportIntoSession(baseSession, parsed.data, 'replace');

    // 12R: analysis & racers がそのまま保持される
    const r12 = merged.session.races['12'];
    assert.equal(r12.analysis.condition, '北西風5m（ホーム向かい風）・波高4cm');
    assert.equal(r12.analysis.checkpoints.length, 2);
    assert.equal(r12.racers.length, 2);
    assert.equal(r12.racers[0].fCount, 0);
    assert.equal(r12.racers[1].fCount, 1);
    assert.equal(r12.racers[1].fLabel, 'F1');
    assert.equal(r12.racers[1].motor, '18号(39.4%)');

    // 11R: 古いJSON形式は analysis=null, racers=[] として後方互換
    const r11 = merged.session.races['11'];
    assert.equal(r11.analysis, null);
    assert.deepEqual(r11.racers, []);
    assert.equal(r11.memo, '【本線】イン逃げ中心');

    // localStorage 保存→復元しても欠落しないこと
    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    saveSessions([merged.session], mockStorage);
    const reloaded = loadSessions(mockStorage);
    assert.equal(reloaded[0].races['12'].racers.length, 2);
    assert.equal(reloaded[0].races['12'].analysis.checkpoints[0], '展示タイム1・3号艇の比較');
    assert.equal(reloaded[0].races['11'].analysis, null);
  });

  it('JSONインポート直後は全Rがplanned（実投資¥0）になり、収支リセット・全消去が仕様通り動作する', () => {
    const parsed = parseGeminiImport(
      JSON.stringify({
        date: '2026-11-29',
        venue: '常滑',
        dailyBudget: 30000,
        races: [
          {
            raceNo: 11,
            title: '11R特別',
            memo: '展開メモ11R',
            raceBudget: 5000,
            tickets: [{ type: '3t', comb: '1-2-3', tag: 'main', weight: 20 }],
          },
          {
            raceNo: 12,
            title: '12R優勝戦',
            analysis: { condition: '向かい風5m', main: '①逃げ' },
            racers: [{ boat: 1, name: '選手A', grade: 'A1', f: 0 }],
            raceBudget: 10000,
            tickets: [{ type: '3t', comb: '1-2-3', tag: 'main', weight: 20 }],
          },
        ],
      })
    );
    assert.equal(parsed.ok, true);

    const base = createDaySession({ date: '2026-11-29', venue: '常滑', dailyBudget: 30000 });
    const { session } = mergeGeminiImportIntoSession(base, parsed.data, 'replace');

    // インポート直後は全R planned で実投資 ¥0、予定合計 ¥15,000
    assert.equal(session.races['11'].status, 'planned');
    assert.equal(session.races['12'].status, 'planned');
    const initialLedger = calculateDayLedger(session);
    assert.equal(initialLedger.totalBet, 0);
    assert.equal(initialLedger.plannedTotalBet, 15000);

    // 11R購入確定、12R的中確定
    session.races['11'].status = 'purchased';
    session.races['12'].status = 'settled';
    session.races['12'].result = { isSettled: true, winningCombs: { '3t': '1-2-3', '3f': '', '2t': '', '2f': '' }, payout: 25000 };
    assert.equal(calculateDayLedger(session).totalBet, 15000);
    assert.equal(calculateDayLedger(session).totalPayout, 25000);

    // 単R収支リセット（12Rのみ未購入・払戻0円、解説・出走表・買い目は維持）
    session.races['12'] = resetRaceLedgerOnly(session.races['12']);
    assert.equal(session.races['12'].status, 'planned');
    assert.equal(session.races['12'].result.isSettled, false);
    assert.equal(session.races['12'].result.payout, 0);
    assert.equal(session.races['12'].tickets.length, 1);
    assert.equal(session.races['12'].racers.length, 1);
    assert.equal(calculateDayLedger(session).totalBet, 5000);

    // 全12R収支だけリセット（解説・出走表・買い目は維持）
    const ledgerReset = resetSessionLedgerOnly(session);
    assert.equal(ledgerReset.races['11'].status, 'planned');
    assert.equal(ledgerReset.races['11'].tickets.length, 1);
    assert.equal(ledgerReset.races['12'].analysis.main, '①逃げ');
    assert.equal(calculateDayLedger(ledgerReset).totalBet, 0);
    assert.equal(calculateDayLedger(ledgerReset).plannedTotalBet, 15000);

    // 当日データを全消去（日付・場・軍資金維持、全R初期化）
    const cleared = clearSessionAllData(ledgerReset);
    assert.equal(cleared.venue, '常滑');
    assert.equal(cleared.dailyBudget, 30000);
    assert.equal(cleared.races['11'].tickets.length, 0);
    assert.equal(cleared.races['12'].analysis, null);
    assert.equal(cleared.races['12'].racers.length, 0);
    assert.equal(calculateDayLedger(cleared).plannedTotalBet, 0);

    // デフォルト軍資金が 20,000円 であること
    const defaultSession = createDaySession({ date: '2026-12-01', venue: '常滑' });
    assert.equal(defaultSession.dailyBudget, 20000);
  });
});

describe('core/venueMap.js & core/apiClient.js & ライブデータ反映', () => {
  it('場名⇔場コード変換・日付フォーマット・Worker URL保存が動作する', () => {
    assert.equal(getVenueCode('常滑'), '08');
    assert.equal(getVenueCode('大村'), '24');
    assert.equal(getVenueName('08'), '常滑');
    assert.equal(formatHd('2026-12-01'), '20261201');

    const store = new Map();
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    };
    const saveRes = saveWorkerUrl('https://boatrace-api.example.workers.dev///', mockStorage);
    assert.equal(saveRes.ok, true);
    assert.equal(store.get(STORAGE_WORKER_URL_KEY), 'https://boatrace-api.example.workers.dev');
    assert.equal(loadWorkerUrl(mockStorage), 'https://boatrace-api.example.workers.dev');

    const keySave = saveApiKey('  my-secret-pass  ', mockStorage);
    assert.equal(keySave.ok, true);
    assert.equal(store.get(STORAGE_API_KEY), 'my-secret-pass');
    assert.equal(loadApiKey(mockStorage), 'my-secret-pass');
  });

  it('apiClient は X-Api-Key を付与して1タップ並列取得し、401時・オフライン時は安全エラーを返す', async () => {
    const offlineRes = await fetchRaceOdds({
      workerUrl: 'https://boatrace-api.example.workers.dev',
      apiKey: 'secret',
      jcd: '08',
      rno: 12,
      hd: '20261201',
      types: ['3t', '2t'],
      isOnline: false,
    });
    assert.equal(offlineRes.ok, false);
    assert.equal(offlineRes.offline, true);

    const called = [];
    const mockFetch = async (url, init) => {
      called.push({ url, headers: init?.headers || {} });
      const key = init?.headers?.['X-Api-Key'];
      if (url.includes('/api/health')) {
        return new Response(
          JSON.stringify({ ok: true, version: 'v1', authConfigured: true, keyValid: key === 'secret' }),
          { status: 200 }
        );
      }
      if (key !== 'secret') {
        return new Response(
          JSON.stringify({ ok: false, error: 'UNAUTHORIZED', message: '合言葉不一致' }),
          { status: 401 }
        );
      }
      if (url.includes('/api/beforeinfo')) {
        return new Response(
          JSON.stringify({
            ok: true,
            fetchedAt: '2026-12-01T15:45:10+09:00',
            stabilizer: true,
            weather: { condition: '晴', windSpeedM: 6, waveHeightCm: 3 },
            boats: [{ frame: 1, exhibitionTime: 6.48, tilt: 0.0, startCourse: 1, startSt: '.03' }],
          }),
          { status: 200 }
        );
      }
      const is2t = url.includes('type=2t');
      return new Response(
        JSON.stringify({
          ok: true,
          fetchedAt: '2026-12-01T16:08:15+09:00',
          isClosed: false,
          odds: is2t ? { '1-2': 3.8 } : { '1-2-3': 6.4, '1-3-5': 14.2 },
        }),
        { status: 200 }
      );
    };

    const badHealth = await testWorkerHealth({
      workerUrl: 'https://boatrace-api.example.workers.dev',
      apiKey: 'wrong',
      fetchImpl: mockFetch,
      isOnline: true,
    });
    assert.equal(badHealth.ok, false);
    assert.equal(badHealth.authFailed, true);

    const okHealth = await testWorkerHealth({
      workerUrl: 'https://boatrace-api.example.workers.dev',
      apiKey: 'secret',
      fetchImpl: mockFetch,
      isOnline: true,
    });
    assert.equal(okHealth.ok, true);
    assert.equal(okHealth.keyValid, true);

    // 1タップ同時並列取得（3t + 2t + beforeinfo = 3本）
    const syncRes = await fetchOddsAndBeforeinfo({
      workerUrl: 'https://boatrace-api.example.workers.dev',
      apiKey: 'secret',
      jcd: '08',
      rno: 12,
      hd: '20261201',
      types: ['3t', '2t', '3t'],
      fetchImpl: mockFetch,
      isOnline: true,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.oddsResult.oddsByType['3t']['1-2-3'], 6.4);
    assert.equal(syncRes.oddsResult.oddsByType['2t']['1-2'], 3.8);
    assert.equal(syncRes.beforeinfoResult.beforeinfo.boats[0].exhibitionTime, 6.48);
    assert.ok(called.every((c) => c.headers['X-Api-Key'] !== undefined));

    // prevOdds 退避＆更新の検証
    const session = createDaySession({ date: '2026-12-01', venue: '常滑' });
    session.races['12'].analysis = { condition: '北西風', main: '①逃げ' };
    session.races['12'].tickets = [
      { id: '3t:1-2-3', type: '3t', comb: '1-2-3', tag: 'main', weight: 20, odds: 7.2, amount: 1000 },
      { id: '2t:1-2', type: '2t', comb: '1-2', tag: 'main', weight: 20, odds: 3.1, amount: 1000 },
    ];
    const applied = applyLiveOddsToRace(
      session.races['12'],
      syncRes.oddsResult.oddsByType,
      syncRes.oddsResult.fetchedAt
    );
    assert.equal(applied.updatedCount, 2);
    assert.equal(applied.race.tickets[0].prevOdds, 7.2);
    assert.equal(applied.race.tickets[0].odds, 6.4); // 下落 ↓
    assert.equal(applied.race.tickets[1].prevOdds, 3.1);
    assert.equal(applied.race.tickets[1].odds, 3.8); // 上昇 ↑

    const withBi = applyBeforeinfoToRace(applied.race, syncRes.beforeinfoResult.beforeinfo);
    assert.equal(withBi.beforeinfo.boats[0].exhibitionTime, 6.48);
    assert.equal(withBi.analysis.main, '①逃げ');
  });
});
