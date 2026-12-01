/**
 * ui/ledgerView.js (v2.4)
 * 「12R収支」タブ：1日の振り返り＆データ管理＆長押しリセット
 * ① 当日サマリーカード（実投資・総払戻・純収支・回収率・軍資金残高＋小さく予定合計（全R）を参考表示）
 * ② 1R〜12R一覧表（予想中/購入済/確定を区別。行タップでそのRの「予想・買目」タブへ即ジャンプ）
 * ③ データ管理＋長押しリセット2種（収支だけリセット / 当日データを全消去）
 */

import { RACE_NUMBERS } from '../core/ledger.js';
import { animateNumberRoll, attachHoldButton } from './motion.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatYen(amount) {
  return `¥${Math.round(Math.abs(Number(amount) || 0)).toLocaleString('ja-JP')}`;
}

function formatSignedYen(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n > 0) return `+¥${n.toLocaleString('ja-JP')}`;
  if (n < 0) return `-¥${Math.abs(n).toLocaleString('ja-JP')}`;
  return '¥0';
}

/**
 * 12R収支タブを描画する
 */
export function renderLedgerView(container, state, actions) {
  const { currentSession, ledger, workerUrl = '', apiKey = '', workerTestStatus = null } = state;
  const profitClass =
    ledger.totalProfit > 0 ? 'val-plus' : ledger.totalProfit < 0 ? 'val-minus' : '';
  const roiClass = ledger.roi >= 100 ? 'val-plus' : '';
  const budgetRatio =
    ledger.dailyBudget > 0 ? Math.min(1, ledger.totalBet / ledger.dailyBudget) : 0;
  const isOverBudget = ledger.dailyBudget > 0 && ledger.totalBet > ledger.dailyBudget;

  const rowsHtml = RACE_NUMBERS.map((no) => {
    const rSum = ledger.byRace[no];
    const raceObj = currentSession.races[String(no)] || {};
    const isActive = currentSession.activeRaceNo === no;
    const pClass =
      rSum.raceProfit > 0 ? 'val-plus' : rSum.raceProfit < 0 ? 'val-minus' : '';

    let statusBadge = `<span class="ledger-status-pill is-empty">—</span>`;
    if (rSum.isSettled) {
      statusBadge = `<span class="ledger-status-pill ${rSum.raceProfit >= 0 ? 'is-plus' : 'is-minus'}">${rSum.raceProfit >= 0 ? '的中' : '確定'}</span>`;
    } else if (rSum.isPurchased) {
      statusBadge = `<span class="ledger-status-pill is-purchased">購入済</span>`;
    } else if (rSum.ticketCount > 0) {
      statusBadge = `<span class="ledger-status-pill">予想中</span>`;
    }

    const plannedHint =
      rSum.status === 'planned' && rSum.plannedBet > 0
        ? `<span class="ltr-planned-hint">予${formatYen(rSum.plannedBet)}</span>`
        : '';

    return `
      <button
        type="button"
        class="ledger-table-row ${isActive ? 'is-active' : ''}"
        data-jump-race="${no}"
      >
        <div class="ltr-race">
          <span class="ltr-no num">${no}R</span>
          <div class="ltr-meta">
            <span class="ltr-title">${escapeHtml(raceObj.title || `${no}R`)}</span>
            <span class="ltr-sub num">${rSum.ticketCount}点 ${statusBadge} ${plannedHint}</span>
          </div>
        </div>
        <div class="ltr-nums num">
          <span class="ltr-bet">${formatYen(rSum.raceBet)}</span>
          <span class="ltr-payout">${formatYen(rSum.racePayout)}</span>
          <span class="ltr-profit ${pClass}">${formatSignedYen(rSum.raceProfit)}</span>
        </div>
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <section class="surface">
      <div class="section-header">
        <h2 class="section-title">DAILY SUMMARY（${escapeHtml(currentSession.date)} ${escapeHtml(currentSession.venue)}）</h2>
        <span class="num" style="font-size:11px; color:var(--text-muted); font-weight:700;">
          購入 ${ledger.purchasedCount} · 確定 ${ledger.settledCount}/${ledger.totalRaces}R
        </span>
      </div>

      <div class="ledger-summary-grid">
        <div class="summary-stat-box">
          <span class="ledger-label">実投資</span>
          <strong class="summary-stat-val num" data-roll-lv="bet"></strong>
          <span class="summary-planned-ref num">予定合計（全R） ${formatYen(ledger.plannedTotalBet)}</span>
        </div>
        <div class="summary-stat-box">
          <span class="ledger-label">総払戻</span>
          <strong class="summary-stat-val num" data-roll-lv="payout"></strong>
          <span class="summary-planned-ref num">確定 ${ledger.settledCount}R 合算</span>
        </div>
        <div class="summary-stat-box">
          <span class="ledger-label">純収支</span>
          <strong class="summary-stat-val num ${profitClass}" data-roll-lv="profit"></strong>
        </div>
        <div class="summary-stat-box">
          <span class="ledger-label">回収率</span>
          <strong class="summary-stat-val num ${roiClass}" data-roll-lv="roi"></strong>
        </div>
      </div>

      <div class="budget-meter-wrap" style="margin-top:12px;">
        <div class="ledger-subbar">
          <span>軍資金残高 <strong class="num" data-roll-lv="rem"></strong></span>
          <span class="num">予算 ${formatYen(ledger.dailyBudget)}（投資残 ${formatSignedYen(ledger.remainingInvestmentBudget)}）</span>
        </div>
        <div class="meter-track">
          <div
            class="meter-fill ${isOverBudget ? 'meter-fill--over' : 'meter-fill--budget'}"
            style="transform: scaleX(${budgetRatio.toFixed(4)});"
          ></div>
        </div>
      </div>
    </section>

    <section class="surface">
      <div class="section-header">
        <h2 class="section-title">1R〜12R 収支一覧（行タップで予想・買目へ）</h2>
      </div>
      <div class="ledger-table-head num">
        <span>レース / 状態</span>
        <div class="ltr-nums">
          <span>実投資</span>
          <span>払戻</span>
          <span>収支</span>
        </div>
      </div>
      <div class="ledger-table-list">
        ${rowsHtml}
      </div>
    </section>

    <section class="surface">
      <div class="section-header">
        <h2 class="section-title">データ管理・リセット</h2>
      </div>
      <div class="ledger-actions-stack">
        <button type="button" class="btn btn-primary" data-lv-modal="gemini">
          Gemini JSON読込
        </button>
        <div class="result-actions-row">
          <button type="button" class="btn btn-secondary" data-lv-modal="history">
            バックアップ書き出し／復元
          </button>
          <button type="button" class="btn btn-secondary" data-lv-modal="history">
            開催日・場切替
          </button>
        </div>

        <div class="modal-divider" style="margin:4px 0;"></div>

        <div class="reset-actions-grid">
          <button
            type="button"
            class="hold-btn hold-btn--danger hold-btn--block"
            id="hold-reset-ledger-btn"
            title="0.55秒長押しで全12Rを未購入・払戻0円に戻す（解説・出走表・買い目は保持）"
          >
            <span class="hold-btn-label">収支だけリセット（長押し）</span>
          </button>
          <button
            type="button"
            class="hold-btn hold-btn--danger hold-btn--block"
            id="hold-clear-day-btn"
            title="0.55秒長押しで当日セッションを初期状態へ全消去"
          >
            <span class="hold-btn-label">当日データを全消去（長押し）</span>
          </button>
        </div>
      </div>
    </section>

    <section class="surface" id="worker-settings-card">
      <div class="section-header">
        <h2 class="section-title">自分専用API設定（Cloudflare Workers）</h2>
        <span class="worker-status-pill ${workerUrl && apiKey ? 'is-ok' : ''}">
          ${workerUrl && apiKey ? '設定済' : '未設定'}
        </span>
      </div>
      <div class="field-group" style="margin-bottom:8px;">
        <label class="field-label" for="worker-url-input">Worker API ベースURL</label>
        <input
          type="url"
          id="worker-url-input"
          class="text-input mono"
          value="${escapeHtml(workerUrl)}"
          placeholder="https://boatrace-worker-v1.xxxx.workers.dev"
          style="font-size:12.5px;"
        />
      </div>
      <div class="field-group" style="margin-bottom:10px;">
        <label class="field-label" for="worker-api-key-input">合言葉（API_SECRET / X-Api-Key）</label>
        <input
          type="password"
          id="worker-api-key-input"
          class="text-input mono"
          value="${escapeHtml(apiKey)}"
          placeholder="自分で設定した合言葉を入力"
          style="font-size:12.5px;"
          autocomplete="off"
        />
      </div>
      <div class="result-actions-row">
        <button type="button" class="btn btn-primary" id="save-worker-settings-btn" style="min-height:38px;">
          設定を保存
        </button>
        <button type="button" class="btn btn-secondary" id="test-worker-url-btn" style="min-height:38px;">
          接続テスト
        </button>
      </div>
      ${
        workerTestStatus
          ? `<div class="worker-test-result ${workerTestStatus.ok ? 'is-ok' : 'is-err'}">${escapeHtml(workerTestStatus.text)}</div>`
          : `<p class="worker-settings-hint">未設定・圏外でも従来のオフライン機能はすべてそのまま利用できます。</p>`
      }
    </section>
  `;

  animateNumberRoll(container.querySelector('[data-roll-lv="bet"]'), formatYen(ledger.totalBet), 'lv-bet');
  animateNumberRoll(container.querySelector('[data-roll-lv="payout"]'), formatYen(ledger.totalPayout), 'lv-payout');
  animateNumberRoll(container.querySelector('[data-roll-lv="profit"]'), formatSignedYen(ledger.totalProfit), 'lv-profit');
  animateNumberRoll(container.querySelector('[data-roll-lv="roi"]'), `${Math.round(ledger.roi)}%`, 'lv-roi');
  animateNumberRoll(container.querySelector('[data-roll-lv="rem"]'), formatSignedYen(ledger.remainingBudget), 'lv-rem');

  container.querySelectorAll('[data-jump-race]').forEach((rowBtn) => {
    rowBtn.addEventListener('click', () => {
      actions.onJumpToRace(Number(rowBtn.dataset.jumpRace));
    });
  });

  container.querySelectorAll('[data-lv-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onOpenModal(btn.dataset.lvModal);
    });
  });

  attachHoldButton(container.querySelector('#hold-reset-ledger-btn'), {
    durationMs: 550,
    onConfirm: () => actions.onResetLedgerOnly?.(),
    onShortTap: () =>
      actions.onShortHoldHint?.('「収支だけリセット」を0.55秒長押しすると全12Rを未購入に戻します'),
  });

  attachHoldButton(container.querySelector('#hold-clear-day-btn'), {
    durationMs: 550,
    onConfirm: () => actions.onClearDayAll?.(),
    onShortTap: () =>
      actions.onShortHoldHint?.('「当日データを全消去」を0.55秒長押しすると当日データを初期化します'),
  });

  const workerInput = container.querySelector('#worker-url-input');
  const apiKeyInput = container.querySelector('#worker-api-key-input');
  container.querySelector('#save-worker-settings-btn')?.addEventListener('click', () => {
    actions.onSaveWorkerSettings?.({
      workerUrl: workerInput?.value || '',
      apiKey: apiKeyInput?.value || '',
    });
  });
  container.querySelector('#test-worker-url-btn')?.addEventListener('click', () => {
    actions.onTestWorkerUrl?.({
      workerUrl: workerInput?.value || '',
      apiKey: apiKeyInput?.value || '',
    });
  });
}
