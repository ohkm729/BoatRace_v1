/**
 * core/ledger.js
 * 1R〜12Rの投資・払戻・損益・回収率・軍資金残高集計
 * - レース状態 status: 'planned' | 'purchased' | 'settled'
 * - 実投資・損益・回収率は 'purchased' と 'settled' のみ集計
 * - 全12Rの予定合計（plannedTotalBet）も参考指標として算出
 * 純粋関数のみで構成（DOM依存なし）
 */

export const RACE_NUMBERS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
export const RACE_STATUSES = Object.freeze(['planned', 'purchased', 'settled']);

/**
 * レースの正規化されたステータスを返す
 * @param {object|null|undefined} race
 * @returns {'planned'|'purchased'|'settled'}
 */
export function getRaceStatus(race) {
  if (race?.result?.isSettled) return 'settled';
  if (race?.status === 'settled') return 'settled';
  if (race?.status === 'purchased') return 'purchased';
  return 'planned';
}

/**
 * 単一レースの収支を集計する
 * @param {object|null|undefined} race
 */
export function calculateRaceSummary(race) {
  const tickets = Array.isArray(race?.tickets) ? race.tickets : [];
  const plannedBet = tickets.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const status = getRaceStatus(race);
  const isCounted = status === 'purchased' || status === 'settled';
  const isSettled = status === 'settled';
  const isPurchased = status === 'purchased';

  const raceBet = isCounted ? plannedBet : 0;
  const racePayout = isSettled ? Number(race?.result?.payout) || 0 : 0;
  const raceProfit = racePayout - raceBet;
  const roi = raceBet > 0 ? (racePayout / raceBet) * 100 : 0;

  return {
    raceNo: Number(race?.raceNo) || 0,
    status,
    ticketCount: tickets.length,
    plannedBet,
    raceBet,
    racePayout,
    raceProfit,
    roi,
    isPurchased,
    isSettled,
  };
}

/**
 * 1日全体（1R〜12R合算）の収支・軍資金残高を集計する
 * 実投資（totalBet）・払戻・損益・回収率は 'purchased' / 'settled' のみ集計。
 * 全12Rの買い目合計は plannedTotalBet として別集計する。
 * @param {object} session DaySession
 */
export function calculateDayLedger(session) {
  const races = session?.races || {};
  const dailyBudget = Math.max(0, Number(session?.dailyBudget) || 0);

  let totalBet = 0;
  let plannedTotalBet = 0;
  let totalPayout = 0;
  let purchasedCount = 0;
  let settledCount = 0;
  const byRace = {};

  for (const raceNo of RACE_NUMBERS) {
    const race =
      races[String(raceNo)] ||
      races[raceNo] || {
        raceNo,
        status: 'planned',
        tickets: [],
        result: { isSettled: false, payout: 0 },
      };
    const summary = calculateRaceSummary({ ...race, raceNo });
    byRace[raceNo] = summary;

    plannedTotalBet += summary.plannedBet;
    totalBet += summary.raceBet;
    totalPayout += summary.racePayout;
    if (summary.status === 'purchased') {
      purchasedCount += 1;
    } else if (summary.status === 'settled') {
      settledCount += 1;
    }
  }

  const totalProfit = totalPayout - totalBet;
  const roi = totalBet > 0 ? (totalPayout / totalBet) * 100 : 0;
  const remainingBudget = dailyBudget - totalBet + totalPayout;
  const remainingInvestmentBudget = dailyBudget - totalBet;

  return {
    dailyBudget,
    totalBet,
    plannedTotalBet,
    totalPayout,
    totalProfit,
    roi,
    remainingBudget,
    remainingInvestmentBudget,
    purchasedCount,
    settledCount,
    totalRaces: RACE_NUMBERS.length,
    byRace,
  };
}
