/**
 * ui/resultPanel.js (v2.4)
 * Expand Card 結果確定パネル + 的中成功チェックモーフィング + 単R収支リセット
 */

import { calculateRaceSummary } from '../core/ledger.js';
import { animateSuccessPop } from './motion.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatYen(amount) {
  return `¥${Math.round(Number(amount) || 0).toLocaleString('ja-JP')}`;
}

function formatSignedYen(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n > 0) return `+¥${n.toLocaleString('ja-JP')}`;
  if (n < 0) return `-¥${Math.abs(n).toLocaleString('ja-JP')}`;
  return '¥0';
}

/**
 * レース結果＆収支確定パネル（Expand Card）を描画する
 */
export function renderResultPanel(container, state, actions) {
  const { race, isOpen, justSettledPlus } = state;
  const summary = calculateRaceSummary(race);
  const res = race.result || { isSettled: false, winningCombs: {}, payout: 0 };
  const winning3t = res.winningCombs?.['3t'] || '';

  const statusClass = !summary.isSettled
    ? ''
    : summary.raceProfit >= 0
      ? 'is-settled-plus'
      : 'is-settled-minus';

  const statusLabel = summary.isSettled
    ? summary.raceProfit >= 0
      ? '確定済（プラス）'
      : '確定済（マイナス）'
    : summary.isPurchased
      ? '購入確定済（結果待ち）'
      : '予想中（未購入）';

  const canResetRaceLedger = summary.status !== 'planned' || (res.payout || 0) > 0;

  container.className = `surface expand-card ${isOpen ? 'is-open' : ''}`;
  container.innerHTML = `
    <div class="result-header-row">
      <button
        type="button"
        class="expand-header-btn"
        id="result-panel-toggle"
        aria-expanded="${isOpen}"
        style="flex:1; min-width:0;"
      >
        <div style="display:flex; align-items:center; gap:8px; min-width:0;">
          <span class="section-title" style="margin:0;">RESULT (${race.raceNo}R)</span>
          <span style="font-size:11.5px; font-weight:700; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
            ${summary.isSettled && summary.raceProfit >= 0 ? '<span class="hit-check-badge" id="result-hit-badge">✓</span>' : ''}${statusLabel}
          </span>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
          <span class="num ${summary.raceProfit > 0 ? 'val-plus' : summary.raceProfit < 0 ? 'val-minus' : ''}" style="font-size:13.5px; font-weight:800;">
            ${formatSignedYen(summary.raceProfit)}
          </span>
          <span class="expand-chevron" aria-hidden="true">▾</span>
        </div>
      </button>

      <button
        type="button"
        class="util-btn result-reset-btn"
        id="reset-race-ledger-btn"
        ${!canResetRaceLedger ? 'disabled' : ''}
        title="このRを未購入（払戻¥0）に戻す"
      >
        収支リセット
      </button>
    </div>

    <div class="expand-body-grid">
      <div class="expand-body-inner">
        <div class="result-status-box ${statusClass}">
          <div>
            <strong>${statusLabel}</strong>
            <div style="font-size:11px; color:var(--text-muted);" class="num">
              実投資 ${formatYen(summary.raceBet)} ／ 払戻 ${formatYen(summary.racePayout)}
              ${summary.status === 'planned' && summary.plannedBet > 0 ? `（予定 ${formatYen(summary.plannedBet)}）` : ''}
            </div>
          </div>
          ${
            summary.isSettled
              ? `<button type="button" class="util-btn" id="unsettle-btn" style="height:28px; padding:0 8px; font-size:11px;">未確定に戻す</button>`
              : `<span class="num" style="font-size:13px; font-weight:800;">${formatSignedYen(summary.raceProfit)}</span>`
          }
        </div>

        <div class="result-inputs-grid">
          <div class="field-group">
            <label class="field-label" for="result-win-comb">確定着順（3連単）</label>
            <input
              type="text"
              id="result-win-comb"
              class="text-input mono"
              value="${escapeHtml(winning3t)}"
              placeholder="例: 1-2-3"
            />
          </div>
          <div class="field-group">
            <label class="field-label" for="result-payout-input">払戻金額（円）</label>
            <input
              type="number"
              inputmode="numeric"
              id="result-payout-input"
              class="text-input mono"
              min="0"
              step="10"
              value="${res.payout || 0}"
            />
          </div>
        </div>

        <div class="result-actions-row">
          <button type="button" class="btn btn-success" id="settle-result-btn">
            ✓ この払戻で確定
          </button>
          <button type="button" class="btn btn-danger" id="mark-miss-btn">
            ✕ ハズレ（払戻0円）
          </button>
        </div>

        <button
          type="button"
          class="btn btn-secondary"
          id="reset-race-ledger-btn-inline"
          ${!canResetRaceLedger ? 'disabled' : ''}
          style="min-height:36px; font-size:12px;"
        >
          このRの収支をリセット（未購入に戻す）
        </button>
      </div>
    </div>
  `;

  if (justSettledPlus) {
    animateSuccessPop(container.querySelector('#result-hit-badge'));
  }

  container.querySelector('#result-panel-toggle')?.addEventListener('click', () => {
    actions.onToggleOpen();
  });

  const handleResetRace = (e) => {
    e.stopPropagation();
    actions.onResetRaceLedger?.();
  };
  container.querySelector('#reset-race-ledger-btn')?.addEventListener('click', handleResetRace);
  container.querySelector('#reset-race-ledger-btn-inline')?.addEventListener('click', handleResetRace);

  const winCombEl = container.querySelector('#result-win-comb');
  const payoutEl = container.querySelector('#result-payout-input');

  container.querySelector('#settle-result-btn')?.addEventListener('click', () => {
    const payout = Math.max(0, Math.round(Number(payoutEl?.value) || 0));
    const winComb = (winCombEl?.value || '').trim();
    actions.onSettleResult({ payout, winningComb3t: winComb });
  });

  container.querySelector('#mark-miss-btn')?.addEventListener('click', () => {
    const winComb = (winCombEl?.value || '').trim();
    actions.onMarkMiss({ winningComb3t: winComb });
  });

  container.querySelector('#unsettle-btn')?.addEventListener('click', () => {
    actions.onUnsettle();
  });
}
