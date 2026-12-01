/**
 * ui/header.js (v2 - Slim 2-row Header)
 * 1段目：場名・日付（Spring Dropdown）＋ コンパクト収支（投資/収支/回収率）＋ [JSON読込] ＋ テーマ切替
 * 2段目：1R〜12R横スクロールタブ（Sliding Tab Pill）
 */

import { RACE_NUMBERS, calculateDayLedger } from '../core/ledger.js';
import { animateNumberRoll, attachSlidingPill } from './motion.js';

let savedTabsScrollLeft = 0;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatYen(amount) {
  const n = Math.round(Number(amount) || 0);
  return `¥${Math.abs(n).toLocaleString('ja-JP')}`;
}

function formatSignedYen(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n > 0) return `+¥${n.toLocaleString('ja-JP')}`;
  if (n < 0) return `-¥${Math.abs(n).toLocaleString('ja-JP')}`;
  return '¥0';
}

function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${Number(parts[1])}/${Number(parts[2])}`;
  }
  return dateStr;
}

/**
 * スリム2段固定ヘッダーを描画する
 */
export function renderHeader(container, state, actions) {
  const { sessions, currentSession, ledger, dropdownOpen, theme } = state;

  const prevScrollEl = container.querySelector('.race-tabs-scroll');
  if (prevScrollEl) {
    savedTabsScrollLeft = prevScrollEl.scrollLeft;
  }

  const profitClass =
    ledger.totalProfit > 0 ? 'val-plus' : ledger.totalProfit < 0 ? 'val-minus' : '';
  const roiClass = ledger.roi >= 100 ? 'val-plus' : '';
  const currentLabel = `${formatShortDate(currentSession.date)} ${currentSession.venue}`;

  const dropdownOptionsHtml = sessions
    .map((s) => {
      const l = calculateDayLedger(s);
      const isSelected = s.sessionId === currentSession.sessionId;
      const sign = l.totalProfit >= 0 ? '+' : '-';
      return `
        <button
          type="button"
          class="dropdown-option ${isSelected ? 'is-selected' : ''}"
          data-dropdown-session="${escapeHtml(s.sessionId)}"
        >
          <span>${escapeHtml(formatShortDate(s.date))} ${escapeHtml(s.venue)}</span>
          <span class="dropdown-option-meta num">${sign}¥${Math.abs(l.totalProfit).toLocaleString('ja-JP')}</span>
        </button>
      `;
    })
    .join('');

  const tabsHtml = RACE_NUMBERS.map((no) => {
    const r = ledger.byRace[no];
    const isActive = currentSession.activeRaceNo === no;
    let indicator = '';
    if (r.isSettled) {
      const badgeClass = r.raceProfit >= 0 ? 'is-plus' : 'is-minus';
      const badgeChar = r.raceProfit >= 0 ? '+' : '-';
      indicator = `<span class="race-tab-badge ${badgeClass}" title="確定済">${badgeChar}</span>`;
    } else if (r.isPurchased) {
      indicator = `<span class="race-tab-dot race-tab-dot--purchased" title="購入確定済"></span>`;
    } else if (r.ticketCount > 0) {
      indicator = `<span class="race-tab-dot" title="予想中（未購入）"></span>`;
    }

    return `
      <button
        type="button"
        class="race-tab num ${isActive ? 'is-active' : ''}"
        data-race-no="${no}"
        aria-pressed="${isActive}"
      >
        ${no}R
        ${indicator}
      </button>
    `;
  }).join('');

  container.innerHTML = `
    <div class="header-slim-row">
      <div class="spring-dropdown spring-dropdown--slim ${dropdownOpen ? 'is-open' : ''}" id="session-dropdown">
        <button
          type="button"
          class="spring-dropdown-trigger spring-dropdown-trigger--slim"
          id="session-dropdown-trigger"
          aria-haspopup="listbox"
          aria-expanded="${dropdownOpen}"
        >
          <span class="dropdown-label-text">${escapeHtml(currentLabel)}</span>
          <span class="spring-dropdown-chevron" aria-hidden="true">▾</span>
        </button>
        <div class="spring-dropdown-menu" role="listbox">
          ${dropdownOptionsHtml}
          <div class="modal-divider" style="margin:4px 0;"></div>
          <button type="button" class="dropdown-option" data-open-modal="history" style="color:var(--text-secondary);">
            <span>＋ 開催日・場を追加/管理</span>
          </button>
        </div>
      </div>

      <button
        type="button"
        class="header-compact-stats num"
        id="header-stats-jump"
        title="12R収支タブを開く"
      >
        <span class="hcs-line">投資 <strong data-roll="hdr-bet"></strong></span>
        <span class="hcs-line">
          <strong class="${profitClass}" data-roll="hdr-profit"></strong>
          <span class="hcs-sep">·</span>
          <span class="${roiClass}" data-roll="hdr-roi"></span>
        </span>
      </button>

      <div class="header-actions">
        <button type="button" class="util-btn util-btn--compact" data-open-modal="gemini">JSON読込</button>
        <button
          type="button"
          class="util-btn util-btn--icon util-btn--compact-icon"
          id="theme-toggle-btn"
          aria-label="ライト/ダークテーマ切替"
          title="ライト/ダークテーマ切替"
        >
          ${theme === 'light' ? '☾' : '☀'}
        </button>
      </div>
    </div>

    <div class="race-tabs-scroll" id="race-tabs-scroll">
      <nav class="race-tabs" id="race-tabs-nav" aria-label="レース切替">
        ${tabsHtml}
      </nav>
    </div>
  `;

  // コンパクト収支 Number Roll
  animateNumberRoll(container.querySelector('[data-roll="hdr-bet"]'), formatYen(ledger.totalBet), 'hdr-bet');
  animateNumberRoll(container.querySelector('[data-roll="hdr-profit"]'), formatSignedYen(ledger.totalProfit), 'hdr-profit');
  animateNumberRoll(container.querySelector('[data-roll="hdr-roi"]'), `${Math.round(ledger.roi)}%`, 'hdr-roi');

  // スクロール位置復元＋Sliding Tab Pill 接続
  const scrollEl = container.querySelector('#race-tabs-scroll');
  const tabsNav = container.querySelector('#race-tabs-nav');
  if (scrollEl) {
    scrollEl.scrollLeft = savedTabsScrollLeft;
    scrollEl.addEventListener(
      'scroll',
      () => {
        savedTabsScrollLeft = scrollEl.scrollLeft;
      },
      { passive: true }
    );
  }
  attachSlidingPill(tabsNav, '.race-tab.is-active', 'race-tabs-pill');

  const activeTab = tabsNav?.querySelector('.race-tab.is-active');
  if (scrollEl && activeTab) {
    const left = activeTab.offsetLeft;
    const right = left + activeTab.offsetWidth;
    if (left < scrollEl.scrollLeft + 8 || right > scrollEl.scrollLeft + scrollEl.clientWidth - 8) {
      const targetScroll = Math.max(0, left - (scrollEl.clientWidth - activeTab.offsetWidth) / 2);
      scrollEl.scrollTo({ left: targetScroll, behavior: 'smooth' });
      savedTabsScrollLeft = targetScroll;
    }
  }

  container.querySelector('#session-dropdown-trigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    actions.onToggleDropdown();
  });

  container.querySelectorAll('[data-dropdown-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onSelectSession(btn.dataset.dropdownSession);
    });
  });

  container.querySelector('#header-stats-jump')?.addEventListener('click', () => {
    actions.onJumpToLedger?.();
  });

  container.querySelectorAll('[data-open-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onOpenModal(btn.dataset.openModal);
    });
  });

  container.querySelector('#theme-toggle-btn')?.addEventListener('click', () => {
    actions.onToggleTheme();
  });

  container.querySelectorAll('.race-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onSelectRace(Number(btn.dataset.raceNo));
    });
  });
}
