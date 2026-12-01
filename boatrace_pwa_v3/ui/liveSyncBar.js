/**
 * ui/liveSyncBar.js (v3)
 * 予想・買目タブ上部の1タップ同時更新バー
 * - [オッズ・展示を最新化] メインボタン（Promise.all 並列取得・3秒クールダウン）
 * - 横に最終更新時刻（例: 16:08:15更新）を表示
 * - 直前気象・安定板サマリーチップ表示
 */

function formatTimeOnly(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/T(\d{2}:\d{2}:\d{2})/);
  return m ? m[1] : String(isoStr);
}

/**
 * ライブ同時更新バーを描画する
 * @param {HTMLElement} container
 * @param {{
 *   race: object,
 *   workerUrl: string,
 *   apiKey: string,
 *   syncLoading: boolean,
 *   syncCooldownSec: number,
 * }} state
 * @param {{
 *   onSyncLive: Function,
 *   onOpenWorkerSettings: Function,
 * }} actions
 */
export function renderLiveSyncBar(container, state, actions) {
  const { race, workerUrl, apiKey, syncLoading, syncCooldownSec } = state;

  const hasTickets = Array.isArray(race?.tickets) && race.tickets.length > 0;
  const isConfigured = Boolean(workerUrl && apiKey);
  const btnDisabled = syncLoading || syncCooldownSec > 0;

  const baseActionLabel = hasTickets ? 'オッズ・展示を最新化' : '展示を最新化';
  const btnLabel = syncLoading
    ? '最新化中...'
    : syncCooldownSec > 0
      ? `更新待機 (${syncCooldownSec}s)`
      : baseActionLabel;

  const latestIso = race?.oddsFetchedAt || race?.beforeinfo?.fetchedAt || '';
  const latestTime = formatTimeOnly(latestIso);

  const weather = race?.beforeinfo?.weather;
  const stabilizer = Boolean(race?.beforeinfo?.stabilizer);
  const weatherChips = [];
  if (stabilizer) weatherChips.push('安定板');
  if (weather?.condition) weatherChips.push(weather.condition);
  if (weather?.windSpeedM !== null && weather?.windSpeedM !== undefined) {
    weatherChips.push(`風${weather.windSpeedM}m`);
  }
  if (weather?.waveHeightCm !== null && weather?.waveHeightCm !== undefined) {
    weatherChips.push(`波${weather.waveHeightCm}cm`);
  }

  container.innerHTML = `
    <div class="live-sync-single-row">
      <button
        type="button"
        class="btn btn-primary live-sync-main-btn num"
        id="live-sync-all-btn"
        ${btnDisabled ? 'disabled' : ''}
      >
        ${btnLabel}
      </button>
      <div class="live-sync-status-col">
        ${
          isConfigured
            ? `<span class="live-sync-time num">${
                latestTime ? `${latestTime}更新` : '未取得'
              }</span>`
            : `<button type="button" class="text-link-btn" id="live-sync-setup-link" style="font-size:11px;">API未設定 → 設定</button>`
        }
        ${
          weatherChips.length > 0
            ? `<div class="live-weather-chips num">${weatherChips
                .map((c) => `<span class="live-weather-chip">${c}</span>`)
                .join('')}</div>`
            : ''
        }
      </div>
    </div>
  `;

  container.querySelector('#live-sync-all-btn')?.addEventListener('click', () => {
    actions.onSyncLive?.();
  });

  container.querySelector('#live-sync-setup-link')?.addEventListener('click', () => {
    actions.onOpenWorkerSettings?.();
  });
}
