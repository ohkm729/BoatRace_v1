/**
 * ui/modal.js (v2)
 * Spring backdrop & sheet（モバイル <768px はボトムシート / PC >=768px は中央ダイアログ）
 */

import { parseShorthand } from '../core/shorthand.js';
import { VENUES, formatTodayDate, parseGeminiImport } from '../core/storage.js';
import { calculateDayLedger } from '../core/ledger.js';

const SAMPLE_GEMINI_JSON = JSON.stringify(
  {
    date: '2026-11-29',
    venue: '常滑',
    dailyBudget: 30000,
    races: [
      {
        raceNo: 12,
        title: 'SG第29回チャレンジカップ優勝戦',
        raceBudget: 10000,
        analysis: {
          condition: '北西風5m（ホーム強め向かい風）・波高4cm。イン有利も3コースの伸び次第で波乱あり。',
          main: '①宮之原のイン先マイ本線。行き足・出足とも節一級で、②池田の差し追走から 1-2-3 / 1-3-5 を軸に組む。',
          sub: '③平本がスリットで覗いて外マイ強襲する形。①が受け止めれば 1-3-25 へ流れる。',
          upset: '向かい風で①の起こしが鈍れば③捲り切りから 3-1-5・3-5-1 の高配当レンジまで警戒。',
          checkpoints: [
            '展示タイムで①と③の直線伸び差を確認',
            'スタート展示のスリット隊形（②F1持ちの踏み込み）',
            '直前の風速が6m以上に強まらないか確認',
          ],
        },
        racers: [
          { boat: 1, name: '宮之原 輝紀', grade: 'A1', f: 0, avgSt: 0.13, natRate: 7.42, locRate: 7.15, motor: '42号(45.2%)', note: '出足・行き足ともにトップ級で逃げ盤石' },
          { boat: 2, name: '池田 浩二', grade: 'A1', f: 'F1', avgSt: 0.14, natRate: 7.68, locRate: 7.91, motor: '18号(39.4%)', note: '地元水面で差し鋭いがF1持ちで無理は禁物' },
          { boat: 3, name: '平本 真之', grade: 'A1', f: 0, avgSt: 0.12, natRate: 7.55, locRate: 7.72, motor: '31号(43.8%)', note: '伸び寄りの仕上げで3コースから強襲態勢' },
          { boat: 4, name: '馬場 貴也', grade: 'A1', f: 0, avgSt: 0.13, natRate: 7.81, locRate: 7.24, motor: '09号(36.1%)', note: 'ターン回り軽快、展開あれば最内差し' },
          { boat: 5, name: '毒島 誠', grade: 'A1', f: 'F1', avgSt: 0.12, natRate: 7.90, locRate: 7.40, motor: '55号(41.0%)', note: '③仕掛けに乗るまくり差しで2・3着筆頭' },
          { boat: 6, name: '桐生 順平', grade: 'A1', f: 0, avgSt: 0.14, natRate: 7.64, locRate: 7.08, motor: '24号(34.5%)', note: '大外から展開待ち、3着ヒモ穴で押さえ' },
        ],
        tickets: [
          { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
          { type: '3t', comb: '1-3-5', tag: 'main', weight: 15 },
          { type: '3t', comb: '3-1-5', tag: 'upset', weight: 5 },
        ],
      },
      {
        raceNo: 11,
        title: 'G2レディースCC優勝戦',
        memo: '【水面・風】向かい風3m・チルト0前後\n【本線】①イン先マイ信頼、②差し追走で1-2-34\n【対抗】③外マイ強襲からの1-3-24\n【直前チェック】1号艇の行き足と展示タイムを確認',
        raceBudget: 5000,
        tickets: [
          { type: '3t', comb: '1-2-3', tag: 'main', weight: 20 },
          { type: '3t', comb: '1-3-2', tag: 'main', weight: 15 },
          { type: '3t', comb: '2-1-3', tag: 'upset', weight: 8 },
        ],
      },
    ],
  },
  null,
  2
);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderModal(container, state, actions) {
  const { activeModal, selectedType, sessions, currentSession } = state;

  if (!activeModal) {
    container.classList.remove('is-open');
    container.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!container.classList.contains('is-open')) {
        container.innerHTML = '';
      }
    }, 240);
    return;
  }

  container.setAttribute('aria-hidden', 'false');

  if (activeModal === 'shorthand') {
    renderShorthandModal(container, selectedType, actions);
  } else if (activeModal === 'gemini') {
    renderGeminiModal(container, actions);
  } else if (activeModal === 'history') {
    renderHistoryModal(container, sessions, currentSession, actions);
  }

  requestAnimationFrame(() => {
    container.classList.add('is-open');
  });

  container.onclick = (e) => {
    if (e.target === container) {
      actions.onClose();
    }
  };
}

function renderShorthandModal(container, defaultType, actions) {
  container.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="略記テキスト一括入力">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="modal-header">
        <h3 class="modal-title">略記テキスト一括入力</h3>
        <button type="button" class="modal-close-btn" data-close-modal="true" aria-label="閉じる">×</button>
      </div>
      <div class="modal-body">
        <div class="result-inputs-grid">
          <div class="field-group">
            <label class="field-label" for="sh-type">券種</label>
            <select id="sh-type" class="text-input">
              <option value="3t" ${defaultType === '3t' ? 'selected' : ''}>3連単</option>
              <option value="3f" ${defaultType === '3f' ? 'selected' : ''}>3連複</option>
              <option value="2t" ${defaultType === '2t' ? 'selected' : ''}>2連単</option>
              <option value="2f" ${defaultType === '2f' ? 'selected' : ''}>2(拡)連複</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label" for="sh-tag">区分</label>
            <select id="sh-tag" class="text-input">
              <option value="main">本命</option>
              <option value="sub">抑え</option>
              <option value="upset">穴</option>
            </select>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="sh-textarea">
            略記入力（改行・カンマ区切り・全角OK）
          </label>
          <textarea
            id="sh-textarea"
            class="textarea-input"
            placeholder="例:\n1-23-全\n1=2-35\n123BOX"
          ></textarea>
        </div>

        <div id="sh-preview" class="metric-badge num" style="justify-content:center; padding:8px;">
          展開プレビュー: 0点
        </div>
        <div id="sh-errors" class="alert-banner alert-banner--error" style="display:none; margin-bottom:0;"></div>

        <button type="button" class="btn btn-primary" id="sh-submit-btn" disabled>
          買い目へ追加
        </button>
      </div>
    </div>
  `;

  const typeEl = container.querySelector('#sh-type');
  const tagEl = container.querySelector('#sh-tag');
  const textEl = container.querySelector('#sh-textarea');
  const previewEl = container.querySelector('#sh-preview');
  const errEl = container.querySelector('#sh-errors');
  const submitBtn = container.querySelector('#sh-submit-btn');

  const updatePreview = () => {
    const parsed = parseShorthand(textEl.value, typeEl.value);
    previewEl.textContent = `展開プレビュー: ${parsed.items.length}点${
      parsed.combs.length > 0
        ? `（${parsed.combs.slice(0, 6).join(', ')}${parsed.combs.length > 6 ? ' ...' : ''}）`
        : ''
    }`;
    if (parsed.errors.length > 0) {
      errEl.style.display = 'block';
      errEl.textContent = parsed.errors.join(' / ');
    } else {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }
    submitBtn.disabled = parsed.items.length === 0;
  };

  textEl.addEventListener('input', updatePreview);
  typeEl.addEventListener('change', updatePreview);

  submitBtn.addEventListener('click', () => {
    const parsed = parseShorthand(textEl.value, typeEl.value);
    if (parsed.items.length > 0) {
      actions.onAddShorthand(parsed.items, tagEl.value);
    }
  });

  container.querySelector('[data-close-modal]')?.addEventListener('click', actions.onClose);
  textEl.focus();
}

function renderGeminiModal(container, actions) {
  container.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="Gemini予想JSONインポート">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="modal-header">
        <h3 class="modal-title">Gemini予想JSON インポート</h3>
        <button type="button" class="modal-close-btn" data-close-modal="true" aria-label="閉じる">×</button>
      </div>
      <div class="modal-body">
        <div class="result-inputs-grid">
          <div class="field-group">
            <label class="field-label" for="gemini-mode">反映モード</label>
            <select id="gemini-mode" class="text-input">
              <option value="replace">該当レースを上書き</option>
              <option value="append">既存買い目に追記マージ</option>
            </select>
          </div>
          <div class="field-group" style="justify-content:flex-end;">
            <button type="button" class="btn btn-secondary" id="gemini-sample-btn" style="height:38px; min-height:38px;">
              サンプルJSON挿入
            </button>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="gemini-json-input">
            Gemini予想JSONを貼り付け（コードブロック付き可）
          </label>
          <textarea
            id="gemini-json-input"
            class="textarea-input"
            style="min-height:170px;"
            placeholder='{"date":"2026-11-29","venue":"常滑","dailyBudget":30000,"races":[...]}'
          ></textarea>
        </div>

        <div id="gemini-error" class="alert-banner alert-banner--error" style="display:none; margin-bottom:0;"></div>

        <button type="button" class="btn btn-primary" id="gemini-import-btn">
          予想を取り込む
        </button>
      </div>
    </div>
  `;

  const modeEl = container.querySelector('#gemini-mode');
  const textEl = container.querySelector('#gemini-json-input');
  const errEl = container.querySelector('#gemini-error');

  container.querySelector('#gemini-sample-btn')?.addEventListener('click', () => {
    textEl.value = SAMPLE_GEMINI_JSON;
    errEl.style.display = 'none';
  });

  container.querySelector('#gemini-import-btn')?.addEventListener('click', () => {
    const parsed = parseGeminiImport(textEl.value);
    if (!parsed.ok) {
      errEl.style.display = 'block';
      errEl.textContent = parsed.message || 'JSONの解析に失敗しました';
      return;
    }
    errEl.style.display = 'none';
    actions.onImportGemini(parsed.data, modeEl.value);
  });

  container.querySelector('[data-close-modal]')?.addEventListener('click', actions.onClose);
}

function renderHistoryModal(container, sessions, currentSession, actions) {
  const venueOptions = VENUES.map(
    (v) =>
      `<option value="${v.name}" ${v.name === currentSession.venue ? 'selected' : ''}>${v.code} ${v.name}</option>`
  ).join('');

  const sessionListHtml = sessions
    .map((s) => {
      const ledger = calculateDayLedger(s);
      const isCurrent = s.sessionId === currentSession.sessionId;
      const profitSign = ledger.totalProfit >= 0 ? '+' : '-';
      return `
        <div class="session-item ${isCurrent ? 'is-current' : ''}">
          <div style="min-width:0; flex:1;">
            <div style="font-weight:800; font-size:13px;">
              ${escapeHtml(s.date)} ${escapeHtml(s.venue)}
              ${isCurrent ? '<span style="color:var(--text-muted); font-size:11px;">（表示中）</span>' : ''}
            </div>
            <div class="num" style="font-size:11px; color:var(--text-muted);">
              投資 ¥${ledger.totalBet.toLocaleString()} ／ 収支 ${profitSign}¥${Math.abs(ledger.totalProfit).toLocaleString()} ／ 確定 ${ledger.settledCount}/12R
            </div>
          </div>
          <div style="display:flex; gap:4px;">
            ${
              !isCurrent
                ? `<button type="button" class="util-btn" data-switch-session="${escapeHtml(s.sessionId)}">開く</button>`
                : ''
            }
            ${
              sessions.length > 1
                ? `<button type="button" class="util-btn" data-del-session="${escapeHtml(s.sessionId)}" style="color:var(--color-minus);">削除</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="履歴・セッション管理・バックアップ">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="modal-header">
        <h3 class="modal-title">セッション管理 ＆ バックアップ</h3>
        <button type="button" class="modal-close-btn" data-close-modal="true" aria-label="閉じる">×</button>
      </div>
      <div class="modal-body">
        <div class="field-group">
          <label class="field-label" for="cur-daily-budget">現在セッションの1日軍資金（円）</label>
          <div style="display:flex; gap:6px;">
            <input type="number" id="cur-daily-budget" class="text-input mono" step="1000" min="1000" value="${currentSession.dailyBudget}" />
            <button type="button" class="btn btn-primary" id="save-daily-budget-btn" style="min-width:76px; min-height:38px; height:38px;">更新</button>
          </div>
        </div>

        <div class="modal-divider"></div>

        <div class="field-group">
          <span class="field-label">新規開催日・場を作成</span>
          <div class="result-inputs-grid">
            <input type="date" id="new-session-date" class="text-input" value="${formatTodayDate()}" />
            <select id="new-session-venue" class="text-input">${venueOptions}</select>
          </div>
          <div style="display:flex; gap:6px; margin-top:4px;">
            <input type="number" id="new-session-budget" class="text-input mono" step="1000" min="1000" value="20000" placeholder="軍資金" />
            <button type="button" class="btn btn-secondary" id="create-session-btn" style="min-width:96px; min-height:38px; height:38px;">＋ 新規作成</button>
          </div>
        </div>

        <div class="modal-divider"></div>

        <div class="field-group">
          <span class="field-label">保存済みセッション履歴（${sessions.length}件）</span>
          <div class="session-list">${sessionListHtml}</div>
        </div>

        <div class="modal-divider"></div>

        <div class="field-group">
          <span class="field-label">JSONバックアップ書き出し ／ 復元</span>
          <div class="result-actions-row">
            <button type="button" class="btn btn-secondary" id="export-backup-btn">JSON書き出し</button>
            <button type="button" class="btn btn-secondary" id="toggle-restore-btn">JSONから復元</button>
          </div>
          <div id="restore-box" style="display:none; margin-top:8px; flex-direction:column; gap:6px;">
            <textarea id="restore-json-input" class="textarea-input" placeholder="バックアップJSONを貼り付けてください"></textarea>
            <button type="button" class="btn btn-primary" id="exec-restore-btn">バックアップを復元</button>
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#save-daily-budget-btn')?.addEventListener('click', () => {
    const val = Math.max(
      1000,
      Math.round(Number(container.querySelector('#cur-daily-budget')?.value) / 100) * 100
    );
    actions.onUpdateDailyBudget(val);
  });

  container.querySelector('#create-session-btn')?.addEventListener('click', () => {
    const date = container.querySelector('#new-session-date')?.value || formatTodayDate();
    const venue = container.querySelector('#new-session-venue')?.value || '常滑';
    const dailyBudget = Math.max(
      1000,
      Number(container.querySelector('#new-session-budget')?.value) || 20000
    );
    actions.onCreateSession({ date, venue, dailyBudget });
  });

  container.querySelectorAll('[data-switch-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onSelectSession(btn.dataset.switchSession);
      actions.onClose();
    });
  });

  container.querySelectorAll('[data-del-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.onDeleteSession(btn.dataset.delSession);
    });
  });

  container.querySelector('#export-backup-btn')?.addEventListener('click', () => {
    actions.onExportBackup();
  });

  const restoreBox = container.querySelector('#restore-box');
  container.querySelector('#toggle-restore-btn')?.addEventListener('click', () => {
    if (restoreBox) {
      restoreBox.style.display = restoreBox.style.display === 'none' ? 'flex' : 'none';
    }
  });

  container.querySelector('#exec-restore-btn')?.addEventListener('click', () => {
    const raw = container.querySelector('#restore-json-input')?.value || '';
    actions.onRestoreBackup(raw);
  });

  container.querySelector('[data-close-modal]')?.addEventListener('click', actions.onClose);
}
