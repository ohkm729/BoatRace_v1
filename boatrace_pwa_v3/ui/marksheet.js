/**
 * ui/marksheet.js (v2)
 * 6艇触覚タップ（press scale 0.93）+ 4券種 Number Roll 点数 + 0.55秒長押しクリア（Hold to publish）
 */

import { BOAT_NUMBERS, countAll } from '../core/combinations.js';
import { animateNumberRoll, attachHoldButton } from './motion.js';

const TYPE_META = [
  { key: '3t', label: '3連単', countKey: 'count3t' },
  { key: '3f', label: '3連複', countKey: 'count3f' },
  { key: '2t', label: '2連単', countKey: 'count2t' },
  { key: '2f', label: '2(拡)複', countKey: 'count2f' },
];

const COLUMNS = [
  { key: 'first', label: '1着', isBox: false },
  { key: 'second', label: '2着', isBox: false },
  { key: 'third', label: '3着', isBox: false },
  { key: 'box', label: '全着', isBox: true },
];

/**
 * マークシートカードを描画する
 */
export function renderMarksheet(container, state, actions) {
  const { selection, selectedType } = state;
  const counts = countAll(selection);
  const activeCombs = counts.lists[selectedType] || [];
  const activeCount = activeCombs.length;
  const hasAnySelection =
    (selection.first?.length || 0) +
      (selection.second?.length || 0) +
      (selection.third?.length || 0) +
      (selection.box?.length || 0) >
    0;

  const colHeadsHtml = COLUMNS.map(
    (col) =>
      `<div class="ms-col-head ${col.isBox ? 'is-box' : ''}">${col.label}</div>`
  ).join('');

  const boatRowsHtml = BOAT_NUMBERS.map((boat) =>
    COLUMNS.map((col) => {
      const selected = (selection[col.key] || []).includes(boat);
      return `
        <button
          type="button"
          class="boat-cell num ${selected ? 'is-selected' : ''}"
          data-col="${col.key}"
          data-boat="${boat}"
          aria-pressed="${selected}"
          aria-label="${col.label} ${boat}号艇"
        >
          ${boat}
          ${selected ? '<span class="boat-cell-check" aria-hidden="true">✓</span>' : ''}
        </button>
      `;
    }).join('')
  ).join('');

  const allRowHtml = `
    <button type="button" class="ms-all-btn ${(selection.first || []).length === 6 ? 'is-selected' : ''}" data-all-col="first">1着 全</button>
    <button type="button" class="ms-all-btn ${(selection.second || []).length === 6 ? 'is-selected' : ''}" data-all-col="second">2着 全</button>
    <button type="button" class="ms-all-btn ${(selection.third || []).length === 6 ? 'is-selected' : ''}" data-all-col="third">3着 全</button>
    <button
      type="button"
      class="hold-btn hold-btn--danger"
      id="ms-hold-clear-btn"
      ${!hasAnySelection ? 'disabled' : ''}
      title="0.55秒長押しで選択クリア"
    >
      <span class="hold-btn-label">クリア</span>
    </button>
  `;

  const typeChipsHtml = TYPE_META.map((tm) => {
    const isActive = selectedType === tm.key;
    return `
      <button
        type="button"
        class="type-chip ${isActive ? 'is-active' : ''}"
        data-ticket-type="${tm.key}"
        aria-pressed="${isActive}"
      >
        <span>${tm.label}</span>
        <span class="type-chip-count num" data-roll-type="${tm.key}"></span>
      </button>
    `;
  }).join('');

  const activeTypeLabel = TYPE_META.find((t) => t.key === selectedType)?.label || '3連単';

  container.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">MARKSHEET</h2>
      <span class="num" style="font-size:12px; color:var(--text-secondary); font-weight:700;">
        ${activeTypeLabel} <strong data-roll-type="active"></strong>
      </span>
    </div>

    <div class="marksheet-layout">
      <div class="marksheet-grid">
        ${colHeadsHtml}
        ${boatRowsHtml}
        ${allRowHtml}
      </div>

      <div class="ms-side-panel">
        ${typeChipsHtml}
        <div class="ms-add-actions">
          <button
            type="button"
            class="btn btn-primary"
            data-add-tag="main"
            ${activeCount === 0 ? 'disabled' : ''}
          >
            本命で追加
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            data-add-tag="upset"
            ${activeCount === 0 ? 'disabled' : ''}
          >
            穴で追加
          </button>
        </div>
      </div>
    </div>

    <div class="ms-footer-row">
      <button type="button" class="text-link-btn" data-open-shorthand="true">
        略記テキストで一括入力（1-23-全 / 123BOX）
      </button>
    </div>
  `;

  // 4券種リアルタイム点数に Number Roll を適用
  TYPE_META.forEach((tm) => {
    animateNumberRoll(
      container.querySelector(`[data-roll-type="${tm.key}"]`),
      `${counts[tm.countKey]}点`,
      `ms-count-${tm.key}`
    );
  });
  animateNumberRoll(
    container.querySelector('[data-roll-type="active"]'),
    `${activeCount}点`,
    'ms-count-active'
  );

  // 6艇触覚タップイベント
  container.querySelectorAll('.boat-cell').forEach((btn) => {
    btn.addEventListener('pointerdown', () => btn.classList.add('is-pressed'));
    const release = () => btn.classList.remove('is-pressed');
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('pointercancel', release);

    btn.addEventListener('click', () => {
      actions.onToggleBoat(btn.dataset.col, Number(btn.dataset.boat));
    });
  });

  container.querySelectorAll('[data-all-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onToggleAllColumn(btn.dataset.allCol);
    });
  });

  // Hold to publish（0.55秒長押しで選択クリア）
  attachHoldButton(container.querySelector('#ms-hold-clear-btn'), {
    durationMs: 550,
    onConfirm: () => actions.onClearSelection(),
    onShortTap: () => actions.onShortHoldHint?.('「クリア」を0.55秒長押しすると選択解除されます'),
  });

  container.querySelectorAll('[data-ticket-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onSelectType(btn.dataset.ticketType);
    });
  });

  container.querySelectorAll('[data-add-tag]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onAddTickets(selectedType, activeCombs, btn.dataset.addTag);
    });
  });

  container.querySelector('[data-open-shorthand]')?.addEventListener('click', () => {
    actions.onOpenShorthand();
  });
}
