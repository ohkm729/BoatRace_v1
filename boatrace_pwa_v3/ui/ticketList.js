/**
 * ui/ticketList.js (v2)
 * Jelly slider + Sliding Segmented Control + Storage meter（本命/抑え/穴比）+ Dust delete/Undo + 長押しリセット
 */

import { evaluateTickets } from '../core/allocator.js';
import { getRaceStatus } from '../core/ledger.js';
import {
  animateDustDelete,
  attachHoldButton,
  attachJellySlider,
  attachSlidingPill,
} from './motion.js';

const TYPE_LABELS = {
  '3t': '3単',
  '3f': '3複',
  '2t': '2単',
  '2f': '2複',
};

const TAG_LABELS = {
  main: '本命',
  sub: '抑え',
  upset: '穴',
};

const QUICK_ODDS = [5, 10, 20, 50];

function formatYen(amount) {
  return `¥${Math.round(Number(amount) || 0).toLocaleString('ja-JP')}`;
}

/**
 * 買い目＆資金配分エリアを描画する
 */
export function renderTicketList(container, state, actions) {
  const { race, allocationMeta, focusedOddsId, justUpdatedOdds } = state;
  const evalResult = evaluateTickets(race.tickets);

  // 買い目0点のレースは迷わない Empty State（2アクション導線）を表示
  if (evalResult.tickets.length === 0) {
    container.innerHTML = `
      <div class="forecast-empty-card">
        <div class="forecast-empty-title">${race.raceNo}R の買い目はまだありません</div>
        <p class="forecast-empty-desc">
          マークシートから片手で買い目を組むか、Gemini で作成した予想 JSON を読み込んでください。
        </p>
        <div class="forecast-empty-actions">
          <button type="button" class="btn btn-primary" id="empty-go-marksheet">
            マークシートで組む
          </button>
          <button type="button" class="btn btn-secondary" id="empty-open-gemini">
            Gemini JSONを読み込む
          </button>
        </div>
      </div>
    `;

    container.querySelector('#empty-go-marksheet')?.addEventListener('click', () => {
      actions.onGoMarksheet?.();
    });
    container.querySelector('#empty-open-gemini')?.addEventListener('click', () => {
      actions.onOpenGemini?.();
    });
    return;
  }

  const sliderVal = Math.min(
    20000,
    Math.max(0, Math.round((Number(race.raceBudget) || 0) / 500) * 500)
  );

  // 本命 / 抑え / 穴 構成比（Storage Meter用）
  const sumByTag = { main: 0, sub: 0, upset: 0 };
  for (const t of evalResult.tickets) {
    sumByTag[t.tag] = (sumByTag[t.tag] || 0) + (t.amount || 0);
  }
  const totalBet = evalResult.totalBet || 0;
  const pctMain = totalBet > 0 ? (sumByTag.main / totalBet) * 100 : 0;
  const pctSub = totalBet > 0 ? (sumByTag.sub / totalBet) * 100 : 0;
  const pctUpset = totalBet > 0 ? (sumByTag.upset / totalBet) * 100 : 0;

  const storageMeterHtml =
    evalResult.tickets.length > 0
      ? `
    <div class="ratio-meter-block" aria-label="本命・抑え・穴の構成比">
      <div class="ratio-meter-legend">
        <div class="ratio-legend-items num">
          <span><span class="legend-dot meter-seg-main"></span>本命 ${Math.round(pctMain)}%</span>
          ${pctSub > 0 ? `<span><span class="legend-dot meter-seg-sub"></span>抑え ${Math.round(pctSub)}%</span>` : ''}
          <span><span class="legend-dot meter-seg-upset"></span>穴 ${Math.round(pctUpset)}%</span>
        </div>
        <span class="num">投資 ${formatYen(totalBet)}</span>
      </div>
      <div class="meter-track">
        ${pctMain > 0 ? `<div class="meter-fill meter-seg-main" style="width:${pctMain.toFixed(2)}%;"></div>` : ''}
        ${pctSub > 0 ? `<div class="meter-fill meter-seg-sub" style="width:${pctSub.toFixed(2)}%;"></div>` : ''}
        ${pctUpset > 0 ? `<div class="meter-fill meter-seg-upset" style="width:${pctUpset.toFixed(2)}%;"></div>` : ''}
      </div>
    </div>
  `
      : '';

  const badgesHtml = `
    <span class="metric-badge num">合計 ${evalResult.tickets.length}点</span>
    ${
      evalResult.compositeOdds !== null
        ? `<span class="metric-badge num ${evalResult.compositeOdds >= 1 ? 'is-good' : 'is-warn'}">合成 ${evalResult.compositeOdds.toFixed(2)}倍</span>`
        : ''
    }
    ${
      evalResult.minReturn !== null && evalResult.maxReturn !== null
        ? `<span class="metric-badge num">想定 ${formatYen(evalResult.minReturn)}〜${formatYen(evalResult.maxReturn)}</span>`
        : ''
    }
    ${
      evalResult.torigamiCount > 0
        ? `<span class="metric-badge num is-warn">トリガミ ${evalResult.torigamiCount}件</span>`
        : ''
    }
    ${
      evalResult.thinMarginCount > 0
        ? `<span class="metric-badge num is-amber">ギリギリ ${evalResult.thinMarginCount}件</span>`
        : ''
    }
  `;

  const bannerHtml =
    !allocationMeta.ok && allocationMeta.message
      ? `<div class="alert-banner alert-banner--error">${allocationMeta.message}</div>`
      : allocationMeta.warning
        ? `<div class="alert-banner">${allocationMeta.warning}</div>`
        : '';

  const rowsHtml =
    evalResult.tickets.length === 0
      ? `<div class="empty-state">マークシート・略記テキスト・JSON読込から買い目を追加してください</div>`
      : evalResult.tickets
          .map((t) => {
            const isFocused = focusedOddsId === t.id;
            const oddsValue = t.odds !== null ? String(t.odds) : '';

            let marginBadge = '';
            let returnClass = '';
            let returnText = 'オッズ未入力';

            if (t.expectedReturn !== null) {
              const pctSign = t.marginPct >= 0 ? `+${t.marginPct}%` : `${t.marginPct}%`;
              if (t.marginLevel === 'danger') {
                marginBadge = '<span class="torigami-label">トリガミ</span>';
                returnClass = 'is-danger';
                returnText = `想定 ${formatYen(t.expectedReturn)} (${pctSign})`;
              } else if (t.marginLevel === 'warn') {
                marginBadge = `<span class="margin-warn-label num">ギリ(+${t.marginPct}%)</span>`;
                returnClass = 'is-warn';
                returnText = `想定 ${formatYen(t.expectedReturn)}`;
              } else if (t.marginLevel === 'safe') {
                returnClass = 'is-safe';
                returnText = `想定 ${formatYen(t.expectedReturn)} (+${t.marginPct}%)`;
              } else {
                returnText = `想定 ${formatYen(t.expectedReturn)}`;
              }
            }

            // 前回比インジケーター（低下: 赤 ↓ / 上昇: 緑 ↑）
            const prevOdds = typeof t.prevOdds === 'number' && t.prevOdds > 0 ? t.prevOdds : null;
            let diffHtml = '';
            if (prevOdds !== null && t.odds !== null && t.odds !== prevOdds) {
              const isDown = t.odds < prevOdds;
              diffHtml = `<span class="odds-diff-arrow num ${isDown ? 'is-down' : 'is-up'}" title="前回 ${prevOdds}">${isDown ? '↓' : '↑'}</span>`;
            }

            const rowClasses = [
              'ticket-row',
              t.isTorigami ? 'is-torigami' : '',
              t.marginLevel === 'warn' ? 'is-thin-margin' : '',
              justUpdatedOdds && t.odds !== null ? 'is-odds-flash' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return `
              <div class="${rowClasses}" data-ticket-id="${t.id}">
                <div class="ticket-row-top">
                  <div class="ticket-row-ident">
                    <button
                      type="button"
                      class="tag-pill tag-pill--${t.tag}"
                      data-cycle-tag="${t.id}"
                      title="タップで本命/抑え/穴を切替"
                    >
                      ${TAG_LABELS[t.tag] || '本命'}
                    </button>
                    <span class="ticket-type-mini">${TYPE_LABELS[t.type] || t.type}</span>
                    <span class="ticket-comb mono">${t.comb}</span>
                    ${marginBadge}
                  </div>
                  <div class="ticket-row-actions">
                    <button type="button" class="mini-hit-btn" data-hit-id="${t.id}" title="この買い目を的中として確定">的中</button>
                    <button type="button" class="mini-del-btn" data-del-id="${t.id}" aria-label="${t.comb} を削除">×</button>
                  </div>
                </div>

                <div class="ticket-row-bottom">
                  <div class="ticket-odds-group">
                    <input
                      type="text"
                      inputmode="decimal"
                      class="odds-input"
                      data-odds-input="${t.id}"
                      value="${oddsValue}"
                      placeholder="オッズ"
                      aria-label="${t.comb} のオッズ"
                    />
                    ${diffHtml}
                    <span class="ticket-return-sub num ${returnClass}">${returnText}</span>
                  </div>

                  <div class="amount-stepper">
                    <button type="button" class="step-btn" data-step-id="${t.id}" data-step-delta="-100" aria-label="100円減らす">−</button>
                    <span class="amount-val mono">${formatYen(t.amount)}</span>
                    <button type="button" class="step-btn" data-step-id="${t.id}" data-step-delta="100" aria-label="100円増やす">＋</button>
                  </div>
                </div>

                ${
                  isFocused
                    ? `
                  <div class="quick-odds-bar">
                    <span class="quick-odds-label">倍率</span>
                    ${QUICK_ODDS.map(
                      (o) =>
                        `<button type="button" class="quick-odds-chip" data-quick-odds-id="${t.id}" data-quick-odds-val="${o}">×${o}</button>`
                    ).join('')}
                    <button type="button" class="quick-odds-chip" data-quick-odds-id="${t.id}" data-quick-odds-val="">消</button>
                  </div>
                `
                    : ''
                }
              </div>
            `;
          })
          .join('');

  const raceStatus = getRaceStatus(race);
  let purchaseBarHtml = '';
  if (raceStatus === 'planned') {
    const isSkip = totalBet <= 0;
    purchaseBarHtml = `
      <div class="purchase-bar purchase-bar--planned">
        <div class="purchase-bar-status">
          <span class="purchase-state-pill">${isSkip ? '見送り中（¥0）' : '予想中（未購入）'}</span>
          <span class="purchase-bar-hint">収支バー未計上</span>
        </div>
        <button type="button" class="btn btn-primary purchase-confirm-btn num" id="confirm-purchase-btn" ${isSkip ? 'disabled' : ''}>
          ${isSkip ? '予算0円（見送り中）' : `このRを購入確定（${formatYen(totalBet)}を投資に計上）`}
        </button>
      </div>
    `;
  } else if (raceStatus === 'purchased') {
    purchaseBarHtml = `
      <div class="purchase-bar purchase-bar--purchased">
        <div class="purchase-bar-status">
          <span class="purchase-state-pill is-purchased">✓ 購入確定済</span>
          <span class="purchase-bar-hint num">実投資 ${formatYen(totalBet)} 計上中</span>
        </div>
        <button type="button" class="util-btn" id="cancel-purchase-btn" style="height:32px; padding:0 10px; font-size:11.5px;">
          購入取消
        </button>
      </div>
    `;
  } else {
    purchaseBarHtml = `
      <div class="purchase-bar purchase-bar--settled">
        <div class="purchase-bar-status">
          <span class="purchase-state-pill is-settled">✓ 収支確定済</span>
          <span class="purchase-bar-hint num">実投資 ${formatYen(totalBet)}</span>
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">TICKETS & ALLOCATION (${race.raceNo}R)</h2>
      ${
        evalResult.tickets.length > 0
          ? `<button type="button" class="hold-btn hold-btn--danger" id="hold-reset-race-btn" style="min-height:28px; padding:0 8px;">
               <span class="hold-btn-label">長押しリセット</span>
             </button>`
          : ''
      }
    </div>

    ${purchaseBarHtml}

    <div class="budget-panel">
      <div class="budget-top-row">
        <span style="font-size:12px; font-weight:700; color:var(--text-secondary); white-space:nowrap;">レース予算</span>
        <div class="budget-input-group">
          <span style="font-size:12px; color:var(--text-muted);">¥</span>
          <input
            type="number"
            id="race-budget-input"
            class="budget-number-input"
            min="0"
            step="100"
            value="${race.raceBudget}"
            aria-label="レース予算"
            style="width:76px;"
          />
          <button type="button" class="util-btn" id="flat-100-btn" style="height:32px; padding:0 8px; white-space:nowrap;">全部100円</button>
          <button type="button" class="util-btn" id="reallocate-btn" style="height:32px; padding:0 8px; white-space:nowrap;">再配分</button>
        </div>
      </div>

      <div class="jelly-slider" id="race-jelly-slider">
        <div class="jelly-track">
          <div class="jelly-fill"></div>
          <div class="jelly-thumb"></div>
          <div class="jelly-badge">¥${sliderVal.toLocaleString('ja-JP')}</div>
        </div>
        <input
          type="range"
          id="race-budget-slider"
          class="jelly-native-input"
          min="0"
          max="20000"
          step="500"
          value="${sliderVal}"
          aria-label="レース予算スライダー"
        />
      </div>

      <div class="segmented-control segmented-control--2" id="alloc-mode-seg">
        <button
          type="button"
          class="seg-item ${race.allocationMode === 'weight' ? 'is-active' : ''}"
          data-alloc-mode="weight"
        >
          ウェイト配分
        </button>
        <button
          type="button"
          class="seg-item ${race.allocationMode === 'dutching' ? 'is-active' : ''}"
          data-alloc-mode="dutching"
        >
          均等払戻（オッズ）
        </button>
      </div>

      ${
        race.allocationMode === 'weight'
          ? `
        <div class="segmented-control segmented-control--3" id="stance-seg">
          <button type="button" class="seg-item ${race.stance === 'balanced' ? 'is-active' : ''}" data-stance="balanced">バランス 7:3</button>
          <button type="button" class="seg-item ${race.stance === 'solid' ? 'is-active' : ''}" data-stance="solid">本命厚め 85:15</button>
          <button type="button" class="seg-item ${race.stance === 'wind' ? 'is-active' : ''}" data-stance="wind">穴重視 45:55</button>
        </div>
      `
          : ''
      }
    </div>

    ${storageMeterHtml}
    <div class="metrics-strip">${badgesHtml}</div>
    ${bannerHtml}
    <div class="ticket-rows">${rowsHtml}</div>
  `;

  // Jelly Slider 接続
  const budgetInputEl = container.querySelector('#race-budget-input');
  attachJellySlider(container.querySelector('#race-jelly-slider'), {
    min: 0,
    max: 20000,
    step: 500,
    value: sliderVal,
    onLiveChange: (val) => {
      if (budgetInputEl) budgetInputEl.value = String(val);
    },
    onCommit: (val) => {
      actions.onChangeBudget(val);
    },
  });

  // Sliding Segmented Control 接続
  attachSlidingPill(
    container.querySelector('#alloc-mode-seg'),
    '.seg-item.is-active',
    'alloc-mode-pill'
  );
  if (race.allocationMode === 'weight') {
    attachSlidingPill(
      container.querySelector('#stance-seg'),
      '.seg-item.is-active',
      'stance-pill'
    );
  }

  // 長押しリセット（Hold to publish 0.55秒）
  attachHoldButton(container.querySelector('#hold-reset-race-btn'), {
    durationMs: 550,
    onConfirm: () => actions.onClearAllTickets(),
    onShortTap: () =>
      actions.onShortHoldHint?.('「長押しリセット」を0.55秒押し続けると全買い目を削除します'),
  });

  container.querySelector('#confirm-purchase-btn')?.addEventListener('click', () => {
    actions.onConfirmPurchase?.();
  });

  container.querySelector('#cancel-purchase-btn')?.addEventListener('click', () => {
    actions.onCancelPurchase?.();
  });

  budgetInputEl?.addEventListener('change', (e) => {
    const val = Math.max(0, Math.round((Number(e.target.value) || 0) / 100) * 100);
    actions.onChangeBudget(val);
  });

  container.querySelector('#flat-100-btn')?.addEventListener('click', () => {
    actions.onFlat100?.();
  });

  container.querySelector('#reallocate-btn')?.addEventListener('click', () => {
    actions.onReallocate();
  });

  container.querySelectorAll('[data-alloc-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onChangeAllocationMode(btn.dataset.allocMode);
    });
  });

  container.querySelectorAll('[data-stance]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onChangeStance(btn.dataset.stance);
    });
  });

  container.querySelectorAll('[data-cycle-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onCycleTag(btn.dataset.cycleTag);
    });
  });

  container.querySelectorAll('[data-odds-input]').forEach((input) => {
    input.addEventListener('focus', () => {
      const id = input.dataset.oddsInput;
      if (focusedOddsId !== id) {
        actions.onFocusOdds(id);
      }
    });
    input.addEventListener('change', (e) => {
      actions.onChangeOdds(input.dataset.oddsInput, e.target.value);
    });
  });

  container.querySelectorAll('[data-quick-odds-id]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      actions.onChangeOdds(btn.dataset.quickOddsId, btn.dataset.quickOddsVal);
    });
  });

  container.querySelectorAll('[data-step-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onStepAmount(btn.dataset.stepId, Number(btn.dataset.stepDelta));
    });
  });

  // Dust Delete + Undo
  container.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.delId;
      const rowEl = btn.closest('.ticket-row');
      btn.disabled = true;
      animateDustDelete(rowEl, () => {
        actions.onDeleteTicket(id);
      });
    });
  });

  container.querySelectorAll('[data-hit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onQuickHit(btn.dataset.hitId);
    });
  });

  // オッズ入力フォーカス復元
  if (focusedOddsId) {
    const activeInput = container.querySelector(
      `[data-odds-input="${CSS.escape(focusedOddsId)}"]`
    );
    if (activeInput && document.activeElement !== activeInput) {
      activeInput.focus({ preventScroll: true });
      const len = activeInput.value.length;
      if (typeof activeInput.setSelectionRange === 'function') {
        activeInput.setSelectionRange(len, len);
      }
    }
  }
}
