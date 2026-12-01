/**
 * ui/commentaryCard.js (v2.2)
 * 「予想・買目」タブ最上部の常設「展開解説カード」（2セクション構成）
 * 1. 【展開解説（デフォルト展開）】
 *    - analysis.condition（水面・風ボックス）
 *    - analysis.main（本命バッジ）/ sub（抑えバッジ）/ upset（穴バッジ）見出し＋本文カード
 *    - analysis.checkpoints（タップでチェック可能な直前チェックリスト）
 *    - analysis が無く memo のみの場合は従来どおり 【...】自動整形付き memo を表示
 * 2. 【6艇出走表（カード内切替タブ）】
 *    - racers を6艇公式カラー枠番バッジ付きで一覧表示
 *    - 選手名・級別・F数（F1以上は赤バッジ強調）・平均ST・全国/当地勝率・モーター・今節気配メモ
 * ※ すべて DOM API（createElement + textContent）で XSS 安全生成
 */

import { attachSlidingPill } from './motion.js';

const HEADING_RE = /^(【[^】]+】)\s*(.*)$/;

/**
 * 従来の memo 文字列を XSS 安全に DOM ノードへ整形して差し込む
 * @param {HTMLElement} targetEl
 * @param {string} memoText
 */
function renderLegacyMemo(targetEl, memoText) {
  const trimmed = String(memoText || '').trim();
  if (!trimmed) {
    const empty = document.createElement('p');
    empty.className = 'commentary-empty';
    empty.textContent =
      '展開解説・展示メモはまだありません。右上の「編集」または「JSON読込」から登録できます。';
    targetEl.appendChild(empty);
    return;
  }

  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let currentBlock = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      currentBlock = null;
      continue;
    }

    const match = line.match(HEADING_RE);
    if (match) {
      currentBlock = {
        heading: match[1],
        lines: match[2] ? [match[2]] : [],
      };
      blocks.push(currentBlock);
    } else if (currentBlock && currentBlock.heading) {
      currentBlock.lines.push(line);
    } else {
      currentBlock = { heading: null, lines: [line] };
      blocks.push(currentBlock);
    }
  }

  const frag = document.createDocumentFragment();
  for (const block of blocks) {
    const row = document.createElement('div');
    row.className = block.heading
      ? 'commentary-block commentary-block--tagged'
      : 'commentary-block';

    if (block.heading) {
      const badge = document.createElement('span');
      const isAlertTag = /穴|警戒|注意|風|直前/.test(block.heading);
      const isMainTag = /本線|本命|結論/.test(block.heading);
      badge.className = `commentary-tag ${
        isMainTag ? 'commentary-tag--main' : isAlertTag ? 'commentary-tag--alert' : ''
      }`;
      badge.textContent = block.heading;
      row.appendChild(badge);
    }

    if (block.lines.length > 0) {
      const body = document.createElement('div');
      body.className = 'commentary-body';
      body.textContent = block.lines.join('\n');
      row.appendChild(body);
    }

    frag.appendChild(row);
  }
  targetEl.appendChild(frag);
}

/**
 * 構造化 analysis の1フィールド（文字列または {title, body}）を抽出
 */
function extractField(field) {
  if (!field) return null;
  if (typeof field === 'string') {
    const t = field.trim();
    return t ? { title: '', body: t } : null;
  }
  if (typeof field === 'object') {
    const title = String(field.title || '').trim();
    const body = String(field.body || '').trim();
    return title || body ? { title, body } : null;
  }
  return null;
}

/**
 * 構造化展開解説（analysis）セクションを描画する
 */
function renderStructuredAnalysis(targetEl, analysis, memo, checkedMap, onToggleCheck) {
  const frag = document.createDocumentFragment();

  // 1. 水面・風ボックス（analysis.condition）
  const cond = extractField(analysis.condition);
  if (cond) {
    const condBox = document.createElement('div');
    condBox.className = 'analysis-condition-box';

    const label = document.createElement('span');
    label.className = 'analysis-cond-label';
    label.textContent = cond.title || '水面・風';

    const text = document.createElement('div');
    text.className = 'analysis-cond-text';
    text.textContent = cond.body || cond.title;

    condBox.appendChild(label);
    condBox.appendChild(text);
    frag.appendChild(condBox);
  }

  // 2. 本命 / 抑え / 穴 カード
  const cardsSpec = [
    { key: 'main', badge: '本命', cls: 'analysis-badge--main', cardCls: 'analysis-card--main' },
    { key: 'sub', badge: '抑え', cls: 'analysis-badge--sub', cardCls: 'analysis-card--sub' },
    { key: 'upset', badge: '穴', cls: 'analysis-badge--upset', cardCls: 'analysis-card--upset' },
  ];

  for (const spec of cardsSpec) {
    const val = extractField(analysis[spec.key]);
    if (!val) continue;

    const card = document.createElement('div');
    card.className = `analysis-card ${spec.cardCls}`;

    const head = document.createElement('div');
    head.className = 'analysis-card-head';

    const badge = document.createElement('span');
    badge.className = `analysis-badge ${spec.cls}`;
    badge.textContent = spec.badge;
    head.appendChild(badge);

    if (val.title) {
      const heading = document.createElement('span');
      heading.className = 'analysis-card-title';
      heading.textContent = val.title;
      head.appendChild(heading);
    }

    card.appendChild(head);

    if (val.body) {
      const body = document.createElement('div');
      body.className = 'commentary-body';
      body.textContent = val.body;
      card.appendChild(body);
    }

    frag.appendChild(card);
  }

  // 3. 直前チェックリスト（analysis.checkpoints）
  if (Array.isArray(analysis.checkpoints) && analysis.checkpoints.length > 0) {
    const cpBox = document.createElement('div');
    cpBox.className = 'checkpoints-box';

    const cpTitle = document.createElement('div');
    cpTitle.className = 'checkpoints-title';
    cpTitle.textContent = '直前チェック';
    cpBox.appendChild(cpTitle);

    const cpList = document.createElement('div');
    cpList.className = 'checkpoints-list';

    analysis.checkpoints.forEach((itemText, idx) => {
      const checked = Boolean(checkedMap?.[idx]);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `checkpoint-item ${checked ? 'is-checked' : ''}`;
      btn.setAttribute('aria-pressed', String(checked));

      const box = document.createElement('span');
      box.className = 'checkpoint-box';
      box.setAttribute('aria-hidden', 'true');
      box.textContent = checked ? '✓' : '';

      const txt = document.createElement('span');
      txt.className = 'checkpoint-text';
      txt.textContent = itemText;

      btn.appendChild(box);
      btn.appendChild(txt);
      btn.addEventListener('click', () => onToggleCheck?.(idx));
      cpList.appendChild(btn);
    });

    cpBox.appendChild(cpList);
    frag.appendChild(cpBox);
  }

  // 4. 現地追記メモ（memo が別途入力されていれば下部に併記）
  if (memo && memo.trim()) {
    const localMemoBox = document.createElement('div');
    localMemoBox.className = 'commentary-block commentary-block--tagged';
    const tag = document.createElement('span');
    tag.className = 'commentary-tag';
    tag.textContent = '現地メモ';
    const body = document.createElement('div');
    body.className = 'commentary-body';
    body.textContent = memo.trim();
    localMemoBox.appendChild(tag);
    localMemoBox.appendChild(body);
    frag.appendChild(localMemoBox);
  }

  targetEl.appendChild(frag);
}

/**
 * ライブ直前気象・安定板バーを生成する
 */
function createLiveWeatherBanner(beforeinfo) {
  if (!beforeinfo) return null;
  const w = beforeinfo.weather || {};
  const parts = [];
  if (beforeinfo.stabilizer) parts.push('安定板使用');
  if (w.condition) parts.push(w.condition);
  if (w.tempC !== null && w.tempC !== undefined) parts.push(`気温${w.tempC}℃`);
  if (w.waterTempC !== null && w.waterTempC !== undefined) parts.push(`水温${w.waterTempC}℃`);
  if (w.windSpeedM !== null && w.windSpeedM !== undefined) parts.push(`風速${w.windSpeedM}m`);
  if (w.waveHeightCm !== null && w.waveHeightCm !== undefined) parts.push(`波高${w.waveHeightCm}cm`);

  if (parts.length === 0) return null;

  const box = document.createElement('div');
  box.className = 'live-beforeinfo-banner';

  const label = document.createElement('span');
  label.className = 'live-beforeinfo-badge';
  label.textContent = 'LIVE展示気象';

  const txt = document.createElement('span');
  txt.className = 'live-beforeinfo-text num';
  txt.textContent = parts.join(' · ');

  box.appendChild(label);
  box.appendChild(txt);
  return box;
}

/**
 * 6艇出走表（racers + ライブ beforeinfo.boats）セクションを描画する
 */
function renderRacersTable(targetEl, racers, beforeinfo) {
  const liveBoats = Array.isArray(beforeinfo?.boats) ? beforeinfo.boats : [];
  const liveMap = new Map(liveBoats.map((b) => [Number(b.frame), b]));

  // racers が未登録でも beforeinfo だけ取得済みの場合は 1〜6 号艇で表示
  const rowsData =
    Array.isArray(racers) && racers.length > 0
      ? racers
      : liveBoats.map((b) => ({
          boat: Number(b.frame),
          name: `${b.frame}号艇`,
          grade: '',
          fCount: 0,
          fLabel: '',
          avgSt: '',
          natRate: '',
          locRate: '',
          motor: '',
          note: '',
        }));

  if (rowsData.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'commentary-empty';
    empty.textContent = 'このレースの出走表データはまだ登録されていません。';
    targetEl.appendChild(empty);
    return;
  }

  // 1番時計（展示タイム最小値）を算出
  const validExTimes = liveBoats
    .map((b) => b.exhibitionTime)
    .filter((t) => typeof t === 'number' && Number.isFinite(t) && t > 0);
  const fastestExTime = validExTimes.length > 0 ? Math.min(...validExTimes) : null;

  const weatherBanner = createLiveWeatherBanner(beforeinfo);
  if (weatherBanner) {
    targetEl.appendChild(weatherBanner);
  }

  const list = document.createElement('div');
  list.className = 'racer-list';

  for (const r of rowsData) {
    const live = liveMap.get(Number(r.boat));
    const row = document.createElement('div');
    row.className = 'racer-row';

    // 1段目: 6艇公式カラー枠番 + 選手名 + 級別 + F赤バッジ + 平均ST
    const top = document.createElement('div');
    top.className = 'racer-row-top';

    const left = document.createElement('div');
    left.className = 'racer-ident';

    const boatBadge = document.createElement('span');
    boatBadge.className = 'racer-boat-badge num';
    boatBadge.dataset.boat = String(r.boat);
    boatBadge.textContent = String(r.boat);
    left.appendChild(boatBadge);

    const nameEl = document.createElement('span');
    nameEl.className = 'racer-name';
    nameEl.textContent = r.name || `${r.boat}号艇`;
    left.appendChild(nameEl);

    if (r.grade) {
      const gradeEl = document.createElement('span');
      gradeEl.className = `racer-grade-badge ${r.grade === 'A1' ? 'is-a1' : ''}`;
      gradeEl.textContent = r.grade;
      left.appendChild(gradeEl);
    }

    if (r.fCount >= 1) {
      const fEl = document.createElement('span');
      fEl.className = 'racer-f-badge num';
      fEl.textContent = r.fLabel || `F${r.fCount}`;
      left.appendChild(fEl);
    }

    if (live?.isAbsent) {
      const absEl = document.createElement('span');
      absEl.className = 'racer-f-badge';
      absEl.textContent = '欠場';
      left.appendChild(absEl);
    }

    top.appendChild(left);

    if (r.avgSt) {
      const stEl = document.createElement('span');
      stEl.className = 'racer-st num';
      stEl.textContent = `平均ST ${r.avgSt}`;
      top.appendChild(stEl);
    }

    row.appendChild(top);

    // ライブ展示情報行（展示タイム・チルト・S展示）
    if (live && !live.isAbsent) {
      const liveRow = document.createElement('div');
      liveRow.className = 'racer-live-row num';

      if (live.exhibitionTime !== null && live.exhibitionTime !== undefined) {
        const isFastest =
          fastestExTime !== null && Math.abs(live.exhibitionTime - fastestExTime) < 0.0001;
        const exBadge = document.createElement('span');
        exBadge.className = `live-ex-badge ${isFastest ? 'is-fastest' : ''}`;
        exBadge.textContent = isFastest
          ? `展示 ${live.exhibitionTime.toFixed(2)} ★1番時計`
          : `展示 ${live.exhibitionTime.toFixed(2)}`;
        liveRow.appendChild(exBadge);
      }

      if (live.tilt !== null && live.tilt !== undefined) {
        const tiltBadge = document.createElement('span');
        tiltBadge.className = 'live-metric-badge';
        tiltBadge.textContent = `チルト ${live.tilt >= 0 ? `+${live.tilt.toFixed(1)}` : live.tilt.toFixed(1)}`;
        liveRow.appendChild(tiltBadge);
      }

      if (live.startCourse !== null || live.startSt) {
        const stStr = String(live.startSt || '');
        const isFlying = /F/i.test(stStr);
        const stBadge = document.createElement('span');
        stBadge.className = `live-metric-badge ${isFlying ? 'is-flying' : ''}`;
        const courseText = live.startCourse ? `${live.startCourse}C ` : '';
        stBadge.textContent = `S展示 ${courseText}${stStr || '—'}`;
        liveRow.appendChild(stBadge);
      }

      if (live.parts) {
        const partsBadge = document.createElement('span');
        partsBadge.className = 'live-metric-badge';
        partsBadge.textContent = `部品: ${live.parts}`;
        liveRow.appendChild(partsBadge);
      }

      if (liveRow.childNodes.length > 0) {
        row.appendChild(liveRow);
      }
    }

    // 2段目: 全国勝率 / 当地勝率 / モーター
    const metrics = [];
    if (r.natRate) metrics.push({ label: '全国', val: r.natRate });
    if (r.locRate) metrics.push({ label: '当地', val: r.locRate });
    if (r.motor) metrics.push({ label: 'モーター', val: r.motor });

    if (metrics.length > 0) {
      const specRow = document.createElement('div');
      specRow.className = 'racer-specs num';
      for (const m of metrics) {
        const chip = document.createElement('span');
        chip.className = 'racer-spec-item';
        const lbl = document.createElement('span');
        lbl.className = 'racer-spec-label';
        lbl.textContent = m.label;
        const val = document.createElement('strong');
        val.className = 'racer-spec-val';
        val.textContent = m.val;
        chip.appendChild(lbl);
        chip.appendChild(val);
        specRow.appendChild(chip);
      }
      row.appendChild(specRow);
    }

    // 3段目: 今節気配メモ
    if (r.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'racer-note';
      noteEl.textContent = r.note;
      row.appendChild(noteEl);
    }

    list.appendChild(row);
  }

  targetEl.appendChild(list);
}

/**
 * 展開解説カードを描画する
 * @param {HTMLElement} container
 * @param {{
 *   race: object,
 *   isOpen: boolean,
 *   isEditing: boolean,
 *   subTab: 'analysis'|'racers',
 *   checkedMap: Record<number, boolean>,
 * }} state
 * @param {{
 *   onToggleOpen: Function,
 *   onToggleEdit: Function,
 *   onSelectSubTab: Function,
 *   onToggleCheckpoint: Function,
 *   onSaveMeta: Function,
 * }} actions
 */
export function renderCommentaryCard(container, state, actions) {
  const { race, isOpen, isEditing, subTab = 'analysis', checkedMap = {} } = state;
  const hasAnalysis = Boolean(race.analysis);
  const hasRacers = Array.isArray(race.racers) && race.racers.length > 0;
  const hasLiveBoats = Array.isArray(race.beforeinfo?.boats) && race.beforeinfo.boats.length > 0;
  const canShowRacersTab = hasRacers || hasLiveBoats;
  const hasMemo = Boolean(race.memo && race.memo.trim());
  const effectiveOpen = isOpen || isEditing;
  const activeSubTab = canShowRacersTab && subTab === 'racers' ? 'racers' : 'analysis';

  container.className = `surface expand-card commentary-card ${effectiveOpen ? 'is-open' : ''}`;
  container.textContent = '';

  // ヘッダー行
  const headerRow = document.createElement('div');
  headerRow.className = 'commentary-header-row';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'expand-header-btn commentary-toggle-btn';
  toggleBtn.id = 'commentary-toggle-btn';
  toggleBtn.setAttribute('aria-expanded', String(effectiveOpen));

  const raceNoBadge = document.createElement('span');
  raceNoBadge.className = 'race-badge-no num';
  raceNoBadge.textContent = `${race.raceNo}R`;

  const titleWrap = document.createElement('div');
  titleWrap.className = 'race-meta-summary';

  const titleEl = document.createElement('span');
  titleEl.className = 'race-meta-title-preview';
  titleEl.textContent = race.title || `${race.raceNo}R`;

  const subEl = document.createElement('span');
  subEl.className = 'race-meta-memo-preview';
  if (hasAnalysis && hasRacers) {
    subEl.textContent = effectiveOpen
      ? '展開解説・6艇出走表'
      : String(
          extractField(race.analysis.condition)?.body ||
            extractField(race.analysis.main)?.body ||
            '展開解説・6艇出走表'
        ).slice(0, 44);
  } else if (hasAnalysis) {
    subEl.textContent = effectiveOpen
      ? '展開解説'
      : String(
          extractField(race.analysis.condition)?.body ||
            extractField(race.analysis.main)?.body ||
            '展開解説'
        ).slice(0, 44);
  } else if (hasMemo) {
    subEl.textContent = effectiveOpen
      ? '展開解説・展示メモ'
      : race.memo.replace(/\s+/g, ' ').slice(0, 44);
  } else if (hasRacers) {
    subEl.textContent = `6艇出走表（${race.racers.length}艇）`;
  } else {
    subEl.textContent = '展開メモ未登録';
  }

  titleWrap.appendChild(titleEl);
  titleWrap.appendChild(subEl);

  const chevron = document.createElement('span');
  chevron.className = 'expand-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  chevron.textContent = '▾';

  toggleBtn.appendChild(raceNoBadge);
  toggleBtn.appendChild(titleWrap);
  toggleBtn.appendChild(chevron);
  toggleBtn.addEventListener('click', () => actions.onToggleOpen());

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'util-btn commentary-edit-btn';
  editBtn.id = 'commentary-edit-btn';
  editBtn.textContent = isEditing ? '閉じる' : '編集';
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    actions.onToggleEdit();
  });

  headerRow.appendChild(toggleBtn);
  headerRow.appendChild(editBtn);
  container.appendChild(headerRow);

  // 展開ボディ
  const bodyGrid = document.createElement('div');
  bodyGrid.className = 'expand-body-grid';

  const bodyInner = document.createElement('div');
  bodyInner.className = 'expand-body-inner';

  if (isEditing) {
    const titleGroup = document.createElement('div');
    titleGroup.className = 'field-group';
    const titleLabel = document.createElement('label');
    titleLabel.className = 'field-label';
    titleLabel.setAttribute('for', 'commentary-title-input');
    titleLabel.textContent = 'レースタイトル';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.id = 'commentary-title-input';
    titleInput.className = 'clean-input';
    titleInput.value = race.title || '';
    titleInput.placeholder = '例: SG第29回チャレンジカップ優勝戦';
    titleGroup.appendChild(titleLabel);
    titleGroup.appendChild(titleInput);

    const memoGroup = document.createElement('div');
    memoGroup.className = 'field-group';
    const memoLabel = document.createElement('label');
    memoLabel.className = 'field-label';
    memoLabel.setAttribute('for', 'commentary-memo-input');
    memoLabel.textContent = hasAnalysis
      ? '現地追記メモ（展示気配・風向き変化など）'
      : '展開解説・展示メモ（【見出し】で自動整形）';
    const memoArea = document.createElement('textarea');
    memoArea.id = 'commentary-memo-input';
    memoArea.className = 'textarea-input commentary-textarea';
    memoArea.value = race.memo || '';
    memoArea.placeholder =
      '例:\n【水面・風】北西風5m\n【本線】①逃げ信頼\n【直前チェック】展示タイム・ST気配を追記';
    memoGroup.appendChild(memoLabel);
    memoGroup.appendChild(memoArea);

    const actionRow = document.createElement('div');
    actionRow.className = 'result-actions-row';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.id = 'commentary-save-btn';
    saveBtn.textContent = '保存する';
    saveBtn.addEventListener('click', () => {
      actions.onSaveMeta({
        title: titleInput.value.trim() || `${race.raceNo}R`,
        memo: memoArea.value,
      });
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = 'キャンセル';
    cancelBtn.addEventListener('click', () => actions.onToggleEdit());

    actionRow.appendChild(saveBtn);
    actionRow.appendChild(cancelBtn);

    bodyInner.appendChild(titleGroup);
    bodyInner.appendChild(memoGroup);
    bodyInner.appendChild(actionRow);
  } else {
    // 6艇出走表（またはライブ展示データ）がある場合はカード内に2セクション切替タブを表示
    let segEl = null;
    if (canShowRacersTab) {
      const racerCount = hasRacers ? race.racers.length : race.beforeinfo.boats.length;
      segEl = document.createElement('div');
      segEl.className = 'segmented-control segmented-control--2 commentary-subtabs';
      segEl.id = 'commentary-subtabs';

      const tabAnalysis = document.createElement('button');
      tabAnalysis.type = 'button';
      tabAnalysis.className = `seg-item ${activeSubTab === 'analysis' ? 'is-active' : ''}`;
      tabAnalysis.dataset.commentaryTab = 'analysis';
      tabAnalysis.textContent = '展開解説';
      tabAnalysis.addEventListener('click', () => actions.onSelectSubTab('analysis'));

      const tabRacers = document.createElement('button');
      tabRacers.type = 'button';
      tabRacers.className = `seg-item num ${activeSubTab === 'racers' ? 'is-active' : ''}`;
      tabRacers.dataset.commentaryTab = 'racers';
      tabRacers.textContent = `6艇出走表 (${racerCount})`;
      tabRacers.addEventListener('click', () => actions.onSelectSubTab('racers'));

      segEl.appendChild(tabAnalysis);
      segEl.appendChild(tabRacers);
      bodyInner.appendChild(segEl);
    }

    const contentBox = document.createElement('div');
    contentBox.className = 'commentary-content';

    if (activeSubTab === 'racers' && canShowRacersTab) {
      renderRacersTable(contentBox, race.racers, race.beforeinfo);
    } else {
      const weatherBanner = createLiveWeatherBanner(race.beforeinfo);
      if (weatherBanner) {
        contentBox.appendChild(weatherBanner);
      }
      if (hasAnalysis) {
        renderStructuredAnalysis(
          contentBox,
          race.analysis,
          race.memo,
          checkedMap,
          actions.onToggleCheckpoint
        );
      } else {
        renderLegacyMemo(contentBox, race.memo);
      }
    }

    bodyInner.appendChild(contentBox);

    if (segEl) {
      requestAnimationFrame(() => {
        attachSlidingPill(segEl, '.seg-item.is-active', 'commentary-subtab-pill');
      });
    }
  }

  bodyGrid.appendChild(bodyInner);
  container.appendChild(bodyGrid);
}
