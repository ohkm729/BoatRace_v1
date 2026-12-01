/**
 * ui/motion.js
 * ゼロ依存・60fps保証の共通モーションエンジン（Vanilla JS / GPU合成プロパティ限定）
 * DesignBookmark Motion 準拠:
 *  - Tab pill / Segmented control (attachSlidingPill)
 *  - Stat card / Number roll (animateNumberRoll)
 *  - Jelly slider (attachJellySlider)
 *  - Morph island (showMorphIsland)
 *  - Dust delete (animateDustDelete)
 *  - Hold to publish (attachHoldButton)
 *  - Reduced-motion 自動フォールバック
 */

export const SPRING_SNAPPY = 'cubic-bezier(0.22, 1.28, 0.36, 1)';
export const SPRING_SMOOTH = 'cubic-bezier(0.16, 1, 0.3, 1)';
export const SPRING_BOUNCE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

export const DURATION_SNAPPY = 260;
export const DURATION_SMOOTH = 340;
export const DURATION_BOUNCE = 380;

// 再描画を跨いでも前フレームの状態を引き継ぐためのストア
const pillMemory = new Map();
const pillObservers = new WeakMap();
const numberMemory = new Map();
const numberAnimations = new WeakMap();

let islandTimer = null;
let currentUndoHandler = null;

/**
 * ユーザーが「視差効果を減らす」を有効にしているか判定
 * @returns {boolean}
 */
export function prefersReducedMotion() {
  return Boolean(
    typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 1. Sliding Tab Pill / Segmented Control
 * コンテナ内のアクティブ要素へ物理スプリングで滑らかにスライド追従するピルを接続する。
 * @param {HTMLElement} containerEl
 * @param {string} activeSelector
 * @param {string} memoryKey 再描画を跨ぐ位置記憶キー
 */
export function attachSlidingPill(containerEl, activeSelector, memoryKey) {
  if (!containerEl) return;

  let pill = containerEl.querySelector(':scope > .motion-pill');
  if (!pill) {
    pill = document.createElement('div');
    pill.className = 'motion-pill';
    pill.setAttribute('aria-hidden', 'true');
    containerEl.prepend(pill);
  }

  const measureAndApply = (immediate = false) => {
    const activeEl = containerEl.querySelector(activeSelector);
    if (!activeEl) {
      pill.style.opacity = '0';
      return;
    }

    const nextX = activeEl.offsetLeft;
    const nextW = activeEl.offsetWidth;
    const nextH = activeEl.offsetHeight;
    const nextY = activeEl.offsetTop;

    if (nextW === 0 || nextH === 0) return;

    const prev = memoryKey ? pillMemory.get(memoryKey) : null;
    const reduced = prefersReducedMotion();

    pill.style.opacity = '1';
    pill.style.height = `${nextH}px`;

    if (!immediate && !reduced && prev && (prev.x !== nextX || prev.w !== nextW)) {
      // 前回位置からアニメーション開始
      pill.style.transition = 'none';
      pill.style.width = `${prev.w}px`;
      pill.style.transform = `translate3d(${prev.x}px, ${prev.y}px, 0)`;

      // リフローを1回確定して現在位置へスプリング遷移
      void pill.offsetWidth;
      pill.style.transition = `transform ${DURATION_SNAPPY}ms ${SPRING_SNAPPY}, width ${DURATION_SNAPPY}ms ${SPRING_SNAPPY}`;
      pill.style.width = `${nextW}px`;
      pill.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    } else {
      pill.style.transition = reduced
        ? 'none'
        : `transform ${DURATION_SNAPPY}ms ${SPRING_SNAPPY}, width ${DURATION_SNAPPY}ms ${SPRING_SNAPPY}`;
      pill.style.width = `${nextW}px`;
      pill.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    }

    if (memoryKey) {
      pillMemory.set(memoryKey, { x: nextX, y: nextY, w: nextW, h: nextH });
    }
  };

  measureAndApply(false);

  // 画面回転・リサイズ対応
  if (typeof ResizeObserver !== 'undefined') {
    const existing = pillObservers.get(containerEl);
    if (existing) existing.disconnect();
    const ro = new ResizeObserver(() => measureAndApply(true));
    ro.observe(containerEl);
    pillObservers.set(containerEl, ro);
  }
}

/**
 * 2. Stat Card / Number Roll（オドメーター風縦ロール）
 * 前回値と異なる桁だけを検出し、WAAPI で translateY(40%) -> 0 + opacity: 0 -> 1 を再生。
 * 高速連打時は進行中アニメーションを cancel() して即座に割り込み可能。
 * @param {HTMLElement|null} el
 * @param {string} nextText
 * @param {string} memoryKey
 */
export function animateNumberRoll(el, nextText, memoryKey) {
  if (!el) return;
  const text = String(nextText ?? '');
  const prevText = memoryKey ? numberMemory.get(memoryKey) : null;
  if (memoryKey) {
    numberMemory.set(memoryKey, text);
  }

  // 既存アニメーションをキャンセル（連打耐性）
  const prevAnims = numberAnimations.get(el);
  if (prevAnims) {
    prevAnims.forEach((a) => {
      try {
        a.cancel();
      } catch {
        // ignore
      }
    });
    numberAnimations.delete(el);
  }

  // 初回描画・変化なし・reduced-motion時はシンプル描画
  if (prevText === undefined || prevText === null || prevText === text || prefersReducedMotion()) {
    el.textContent = text;
    return;
  }

  // 右揃え（桁単位）で差分判定して変化した桁だけロール
  const chars = [...text];
  const prevChars = [...prevText];
  const lenDiff = chars.length - prevChars.length;

  const frag = document.createDocumentFragment();
  const runningAnims = [];

  // 増加か減少かで微妙に向きを変えると自然
  const nextNum = Number(text.replace(/[^\d.-]/g, ''));
  const prevNum = Number(prevText.replace(/[^\d.-]/g, ''));
  const startY = Number.isFinite(nextNum) && Number.isFinite(prevNum) && nextNum < prevNum ? '-40%' : '40%';

  chars.forEach((ch, idx) => {
    const span = document.createElement('span');
    span.className = 'roll-char';
    span.textContent = ch;

    const prevIdx = idx - lenDiff;
    const prevCh = prevIdx >= 0 && prevIdx < prevChars.length ? prevChars[prevIdx] : null;
    const changed = prevCh !== ch;

    if (changed && typeof span.animate === 'function') {
      const anim = span.animate(
        [
          { transform: `translate3d(0, ${startY}, 0)`, opacity: 0 },
          { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        ],
        {
          duration: 180,
          easing: SPRING_SNAPPY,
          fill: 'none',
        }
      );
      runningAnims.push(anim);
    }
    frag.appendChild(span);
  });

  el.textContent = '';
  el.appendChild(frag);
  if (runningAnims.length > 0) {
    numberAnimations.set(el, runningAnims);
  }
}

/**
 * 3. Hold to publish（長押し確定ボタン）
 * 0.55秒の長押しでボタン内プログレスが満タンになり確定。途中離脱は即キャンセル。
 * @param {HTMLElement|null} btnEl
 * @param {{ durationMs?: number, onConfirm: Function, onShortTap?: Function }} options
 */
export function attachHoldButton(btnEl, { durationMs = 550, onConfirm, onShortTap } = {}) {
  if (!btnEl) return;

  let progressEl = btnEl.querySelector('.hold-progress');
  if (!progressEl) {
    progressEl = document.createElement('span');
    progressEl.className = 'hold-progress';
    progressEl.setAttribute('aria-hidden', 'true');
    btnEl.prepend(progressEl);
  }

  let rafId = null;
  let startTime = 0;
  let activePointerId = null;
  let completed = false;

  const resetProgress = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    btnEl.classList.remove('is-holding');
    progressEl.style.transition = prefersReducedMotion()
      ? 'none'
      : `transform 160ms ${SPRING_SMOOTH}`;
    progressEl.style.transform = 'scaleX(0)';
    activePointerId = null;
  };

  const step = (now) => {
    const elapsed = now - startTime;
    const ratio = Math.min(1, elapsed / durationMs);
    progressEl.style.transition = 'none';
    progressEl.style.transform = `scaleX(${ratio})`;

    if (ratio >= 1) {
      completed = true;
      rafId = null;
      btnEl.classList.remove('is-holding');
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch {
          // ignore
        }
      }
      if (!prefersReducedMotion() && typeof btnEl.animate === 'function') {
        btnEl.animate(
          [
            { transform: 'scale(0.96)' },
            { transform: 'scale(1.03)' },
            { transform: 'scale(1)' },
          ],
          { duration: DURATION_BOUNCE, easing: SPRING_BOUNCE }
        );
      }
      progressEl.style.transform = 'scaleX(0)';
      activePointerId = null;
      onConfirm?.();
      return;
    }

    rafId = requestAnimationFrame(step);
  };

  btnEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (btnEl.disabled) return;
    e.preventDefault();
    completed = false;
    activePointerId = e.pointerId;
    if (typeof btnEl.setPointerCapture === 'function') {
      try {
        btnEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    startTime = performance.now();
    btnEl.classList.add('is-holding');
    rafId = requestAnimationFrame(step);
  });

  const cancelIfHolding = (e) => {
    if (activePointerId === null || (e.pointerId !== undefined && e.pointerId !== activePointerId)) {
      return;
    }
    const wasHolding = !completed && startTime > 0;
    const elapsed = performance.now() - startTime;
    resetProgress();
    if (wasHolding && elapsed < durationMs) {
      onShortTap?.();
    }
  };

  btnEl.addEventListener('pointerup', cancelIfHolding);
  btnEl.addEventListener('pointercancel', cancelIfHolding);
  btnEl.addEventListener('lostpointercapture', cancelIfHolding);

  // 通常のクリック誤発火を防止
  btnEl.addEventListener('click', (e) => {
    e.preventDefault();
  });
}

/**
 * 4. Jelly Slider（速度連動の弾性つまみ＋アクティブトラック追従）
 * @param {HTMLElement|null} wrapperEl
 * @param {{ min: number, max: number, step: number, value: number, onLiveChange?: Function, onCommit: Function }} options
 */
export function attachJellySlider(wrapperEl, { min, max, step, value, onLiveChange, onCommit }) {
  if (!wrapperEl) return;

  const inputEl = wrapperEl.querySelector('.jelly-native-input');
  const fillEl = wrapperEl.querySelector('.jelly-fill');
  const thumbEl = wrapperEl.querySelector('.jelly-thumb');
  const badgeEl = wrapperEl.querySelector('.jelly-badge');
  const trackEl = wrapperEl.querySelector('.jelly-track');

  if (!inputEl || !fillEl || !thumbEl || !trackEl) return;

  let lastX = 0;
  let lastT = 0;
  let dragging = false;
  let currentVal = value;
  let relaxTimer = null;

  const updateVisual = (val, velocityX = 0) => {
    const clamped = Math.min(max, Math.max(min, val));
    const ratio = max > min ? (clamped - min) / (max - min) : 0;
    const trackW = trackEl.clientWidth || 1;
    const thumbX = ratio * trackW;

    fillEl.style.transform = `scaleX(${ratio})`;

    const reduced = prefersReducedMotion();
    let sx = 1;
    let sy = 1;
    if (!reduced && dragging) {
      const speed = Math.min(1, Math.abs(velocityX) / 1.4);
      sx = 1 + speed * 0.2;
      sy = 1 - speed * 0.14;
    }

    thumbEl.style.transform = `translate3d(${thumbX}px, -50%, 0) translateX(-50%) scaleX(${sx.toFixed(3)}) scaleY(${sy.toFixed(3)})`;
    if (badgeEl) {
      badgeEl.textContent = `¥${Math.round(clamped).toLocaleString('ja-JP')}`;
      badgeEl.style.transform = `translate3d(${thumbX}px, 0, 0) translateX(-50%)`;
    }
  };

  updateVisual(currentVal, 0);

  const scheduleRelax = () => {
    if (relaxTimer) clearTimeout(relaxTimer);
    relaxTimer = setTimeout(() => {
      updateVisual(currentVal, 0);
    }, 65);
  };

  inputEl.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastT = performance.now();
    wrapperEl.classList.add('is-dragging');
    updateVisual(Number(inputEl.value), 0);
  });

  inputEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    const vx = (e.clientX - lastX) / dt;
    lastX = e.clientX;
    lastT = now;
    currentVal = Number(inputEl.value);
    updateVisual(currentVal, vx);
    scheduleRelax();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    wrapperEl.classList.remove('is-dragging');
    currentVal = Number(inputEl.value);
    updateVisual(currentVal, 0);
  };

  inputEl.addEventListener('pointerup', endDrag);
  inputEl.addEventListener('pointercancel', endDrag);

  inputEl.addEventListener('input', (e) => {
    currentVal = Number(e.target.value);
    updateVisual(currentVal, dragging ? 0.35 : 0);
    onLiveChange?.(currentVal);
    if (dragging) scheduleRelax();
  });

  inputEl.addEventListener('change', (e) => {
    currentVal = Number(e.target.value);
    dragging = false;
    wrapperEl.classList.remove('is-dragging');
    updateVisual(currentVal, 0);
    onCommit?.(currentVal);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => updateVisual(currentVal, 0));
    ro.observe(trackEl);
  }
}

/**
 * 5. Morph Island（画面上部のコンパクト通知ピル＋Undoアクション）
 * 連続呼び出し時は閉じずに中身・色・幅をスムーズにモーフィング差し替え。
 * @param {{ text: string, tone?: 'neutral'|'success'|'warn'|'danger', undoLabel?: string, undoCallback?: Function|null, durationMs?: number }} options
 */
export function showMorphIsland({
  text,
  tone = 'neutral',
  undoLabel = '元に戻す',
  undoCallback = null,
  durationMs,
}) {
  const island = document.getElementById('morph-island');
  if (!island) return;

  if (islandTimer) {
    clearTimeout(islandTimer);
    islandTimer = null;
  }

  currentUndoHandler = typeof undoCallback === 'function' ? undoCallback : null;

  const effectiveDuration =
    typeof durationMs === 'number' ? durationMs : currentUndoHandler ? 3200 : 2400;

  island.className = `morph-island is-visible morph-island--${tone}`;
  island.innerHTML = `
    <span class="morph-island-dot" aria-hidden="true"></span>
    <span class="morph-island-text"></span>
    ${
      currentUndoHandler
        ? `<button type="button" class="morph-island-undo">${undoLabel}</button>`
        : ''
    }
  `;

  const textEl = island.querySelector('.morph-island-text');
  if (textEl) textEl.textContent = text;

  const undoBtn = island.querySelector('.morph-island-undo');
  if (undoBtn && currentUndoHandler) {
    const fn = currentUndoHandler;
    undoBtn.addEventListener('click', () => {
      currentUndoHandler = null;
      fn();
    });
  }

  // 連続差し替え時の軽いスプリングパルス
  if (!prefersReducedMotion() && typeof island.animate === 'function') {
    island.animate(
      [
        { transform: 'translate3d(-50%, -4px, 0) scale(0.96)' },
        { transform: 'translate3d(-50%, 0, 0) scale(1)' },
      ],
      { duration: DURATION_SNAPPY, easing: SPRING_SNAPPY }
    );
  }

  islandTimer = setTimeout(() => {
    island.classList.remove('is-visible');
    currentUndoHandler = null;
    islandTimer = null;
  }, effectiveDuration);
}

/**
 * 6. Dust Delete（買い目行の滑らかな縮小・透過削除）
 * @param {HTMLElement|null} rowEl
 * @param {Function} onComplete
 */
export function animateDustDelete(rowEl, onComplete) {
  if (!rowEl || prefersReducedMotion() || typeof rowEl.animate !== 'function') {
    onComplete?.();
    return;
  }

  const anim = rowEl.animate(
    [
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
      { opacity: 0, transform: 'translate3d(-16px, 0, 0) scale(0.92)' },
    ],
    {
      duration: 210,
      easing: SPRING_SMOOTH,
      fill: 'forwards',
    }
  );

  anim.onfinish = () => onComplete?.();
  anim.oncancel = () => onComplete?.();
}

/**
 * 7. 成功チェック等のポップインアニメーション
 * @param {HTMLElement|null} el
 */
export function animateSuccessPop(el) {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
  el.animate(
    [
      { transform: 'scale(0.75)', opacity: 0.4 },
      { transform: 'scale(1.06)', opacity: 1 },
      { transform: 'scale(1)', opacity: 1 },
    ],
    { duration: DURATION_BOUNCE, easing: SPRING_BOUNCE }
  );
}
