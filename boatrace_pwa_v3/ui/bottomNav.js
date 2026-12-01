/**
 * ui/bottomNav.js (v2)
 * 下部固定3タブ（予想・買目 / マークシート / 12R収支）
 * - Sliding Pill 追従
 * - 予想・買目タブの登録買い目点数バッジ＋追加時バウンス演出
 * - iPhone safe-area-inset-bottom 対応
 */

import { animateSuccessPop, attachSlidingPill } from './motion.js';

const TABS = [
  { key: 'forecast', label: '予想・買目', icon: '◈' },
  { key: 'marksheet', label: 'マークシート', icon: '▦' },
  { key: 'ledger', label: '12R収支', icon: '▤' },
];

/**
 * 下部固定3タブを描画する
 * @param {HTMLElement} container
 * @param {{ activeTab: 'forecast'|'marksheet'|'ledger', ticketCount: number, pulseBadge: boolean }} state
 * @param {{ onSelectTab: Function }} actions
 */
export function renderBottomNav(container, state, actions) {
  const { activeTab, ticketCount, pulseBadge } = state;

  const itemsHtml = TABS.map((t) => {
    const isActive = activeTab === t.key;
    const badgeHtml =
      t.key === 'forecast' && ticketCount > 0
        ? `<span class="bottom-tab-badge num" id="forecast-tab-badge">${ticketCount}</span>`
        : '';

    return `
      <button
        type="button"
        class="bottom-tab-btn ${isActive ? 'is-active' : ''}"
        data-bottom-tab="${t.key}"
        aria-pressed="${isActive}"
      >
        <span class="bottom-tab-icon" aria-hidden="true">${t.icon}</span>
        <span class="bottom-tab-label">${t.label}</span>
        ${badgeHtml}
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="bottom-nav-inner" id="bottom-nav-inner" role="tablist" aria-label="メインナビゲーション">
      ${itemsHtml}
    </div>
  `;

  attachSlidingPill(
    container.querySelector('#bottom-nav-inner'),
    '.bottom-tab-btn.is-active',
    'bottom-nav-pill'
  );

  if (pulseBadge) {
    animateSuccessPop(container.querySelector('#forecast-tab-badge'));
  }

  container.querySelectorAll('[data-bottom-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onSelectTab(btn.dataset.bottomTab);
    });
  });
}
