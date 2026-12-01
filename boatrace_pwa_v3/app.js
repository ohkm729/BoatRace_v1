/**
 * app.js (v2 - 3タブ＆常設展開解説カード構成)
 * アプリ状態管理（State）・coreとui/motionの接続ハブ
 * core/ は v1 から完全無変更
 */

import { BOAT_NUMBERS, DEFAULT_WEIGHT_BY_TAG, mergeTickets } from './core/combinations.js';
import { allocateBudget, allocateFlatMinUnit, evaluateTickets, parseValidOdds } from './core/allocator.js';
import { calculateDayLedger } from './core/ledger.js';
import {
  applyBeforeinfoToRace,
  applyLiveOddsToRace,
  clearSessionAllData,
  createDaySession,
  exportBackupJson,
  loadApiKey,
  loadSessions,
  loadWorkerUrl,
  mergeGeminiImportIntoSession,
  parseBackupJson,
  resetRaceLedgerOnly,
  resetSessionLedgerOnly,
  saveApiKey,
  saveSessions,
  saveWorkerUrl,
  upsertSession,
} from './core/storage.js';
import { formatHd, getVenueCode } from './core/venueMap.js';
import {
  fetchOddsAndBeforeinfo,
  normalizeWorkerUrl,
  testWorkerHealth,
} from './core/apiClient.js';

import { showMorphIsland } from './ui/motion.js';
import { renderHeader } from './ui/header.js';
import { renderCommentaryCard } from './ui/commentaryCard.js';
import { renderLiveSyncBar } from './ui/liveSyncBar.js';
import { renderMarksheet } from './ui/marksheet.js';
import { renderTicketList } from './ui/ticketList.js';
import { renderResultPanel } from './ui/resultPanel.js';
import { renderLedgerView } from './ui/ledgerView.js';
import { renderBottomNav } from './ui/bottomNav.js';
import { renderModal } from './ui/modal.js';

const TAG_CYCLE = ['main', 'sub', 'upset'];
const THEME_STORAGE_KEY = 'boatrace_theme_v2';
const COOLDOWN_MS = 3000;

// DOM ルート
const headerRoot = document.getElementById('header-root');
const commentaryRoot = document.getElementById('commentary-root');
const liveSyncRoot = document.getElementById('live-sync-root');
const marksheetRoot = document.getElementById('marksheet-root');
const ticketListRoot = document.getElementById('ticket-list-root');
const resultPanelRoot = document.getElementById('result-panel-root');
const ledgerViewRoot = document.getElementById('ledger-view-root');
const bottomNavRoot = document.getElementById('bottom-nav-root');
const modalRoot = document.getElementById('modal-root');

const tabPanels = {
  forecast: document.getElementById('tab-forecast'),
  marksheet: document.getElementById('tab-marksheet'),
  ledger: document.getElementById('tab-ledger'),
};

const appState = {
  sessions: [],
  currentSessionId: null,
  activeTab: 'forecast', // 'forecast' | 'marksheet' | 'ledger'
  selection: { first: [], second: [], third: [], box: [] },
  selectedType: '3t',
  activeModal: null,
  focusedOddsId: null,
  dropdownOpen: false,
  commentaryOpenByKey: {}, // `${sessionId}:${raceNo}` -> boolean（未設定時は analysis/memo/racers の有無で自動判定）
  commentarySubTab: 'analysis', // 'analysis' | 'racers'
  commentaryEditing: false,
  checkedPoints: {}, // `${sessionId}:${raceNo}:${idx}` -> boolean
  resultExpanded: true,
  justSettledPlus: false,
  pulseForecastBadge: false,
  justUpdatedOdds: false,
  workerUrl: '',
  apiKey: '',
  workerTestStatus: null,
  syncLoading: false,
  syncCooldownUntil: 0,
  theme: 'dark',
  allocationMeta: { ok: true, warning: null, message: null },
};

let cooldownTimerId = null;

function getCooldownSec(untilMs) {
  const diff = untilMs - Date.now();
  return diff > 0 ? Math.ceil(diff / 1000) : 0;
}

function ensureCooldownTick() {
  if (cooldownTimerId !== null) return;
  cooldownTimerId = setInterval(() => {
    const sec = getCooldownSec(appState.syncCooldownUntil);
    if (sec <= 0) {
      clearInterval(cooldownTimerId);
      cooldownTimerId = null;
    }
    if (appState.activeTab === 'forecast') {
      renderLiveSyncOnly();
    }
  }, 350);
}

function stripEvalFields(tickets) {
  return tickets.map(
    ({ expectedReturn, returnRate, marginPct, marginLevel, isTorigami, ...plain }) => plain
  );
}

function renderLiveSyncOnly() {
  if (!liveSyncRoot || appState.activeTab !== 'forecast') return;
  const currentSession = getCurrentSession();
  const currentRace = getCurrentRace();
  renderLiveSyncBar(
    liveSyncRoot,
    {
      race: currentRace,
      workerUrl: appState.workerUrl,
      apiKey: appState.apiKey,
      syncLoading: appState.syncLoading,
      syncCooldownSec: getCooldownSec(appState.syncCooldownUntil),
    },
    getLiveSyncActions(currentSession, currentRace)
  );
}

function openWorkerSettings() {
  switchTab('ledger', false);
  requestAnimationFrame(() => {
    const el = document.getElementById('worker-settings-card');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

function getLiveSyncActions(currentSession, currentRace) {
  return {
    onOpenWorkerSettings: () => openWorkerSettings(),
    onSyncLive: async () => {
      if (!appState.workerUrl || !appState.apiKey) {
        showMorphIsland({
          text: !appState.workerUrl ? 'Worker URL が未設定です' : '合言葉（APIキー）が未設定です',
          tone: 'warn',
          durationMs: 3200,
          undoLabel: '設定を開く',
          undoCallback: () => openWorkerSettings(),
        });
        return;
      }
      if (appState.syncLoading || getCooldownSec(appState.syncCooldownUntil) > 0) return;

      const types = [...new Set((currentRace.tickets || []).map((t) => t.type))];
      appState.syncLoading = true;
      renderLiveSyncOnly();

      const res = await fetchOddsAndBeforeinfo({
        workerUrl: appState.workerUrl,
        apiKey: appState.apiKey,
        jcd: getVenueCode(currentSession.venue),
        rno: currentRace.raceNo,
        hd: formatHd(currentSession.date),
        types,
      });

      appState.syncLoading = false;
      appState.syncCooldownUntil = Date.now() + COOLDOWN_MS;
      ensureCooldownTick();

      if (res.offline) {
        renderLiveSyncOnly();
        showMorphIsland({
          text: 'オフライン中：前回保存データで動作中',
          tone: 'warn',
          durationMs: 3000,
        });
        return;
      }

      if (res.authFailed) {
        renderLiveSyncOnly();
        showMorphIsland({
          text: '合言葉が一致しません',
          tone: 'danger',
          durationMs: 3400,
          undoLabel: '設定を開く',
          undoCallback: () => openWorkerSettings(),
        });
        return;
      }

      let updatedOddsCount = 0;
      let updatedBi = false;
      let latestTime = '';

      if (res.oddsResult.ok && !res.oddsResult.skipped && res.oddsResult.hasAnyOdds) {
        const applied = applyLiveOddsToRace(
          currentRace,
          res.oddsResult.oddsByType,
          res.oddsResult.fetchedAt
        );
        currentSession.races[String(currentRace.raceNo)] = applied.race;
        updatedOddsCount = applied.updatedCount;
        latestTime = res.oddsResult.fetchedAt?.match(/T(\d{2}:\d{2}:\d{2})/)?.[1] || latestTime;

        const targetRace = getCurrentRace();
        const allHaveOdds =
          targetRace.tickets.length > 0 &&
          targetRace.tickets.every((t) => parseValidOdds(t.odds) !== null);
        if (allHaveOdds && targetRace.raceBudget > 0) {
          targetRace.allocationMode = 'dutching';
        }
        reallocateCurrentRace(true);
      }

      if (res.beforeinfoResult.ok && res.beforeinfoResult.beforeinfo) {
        const latestRaceRef = getCurrentRace();
        currentSession.races[String(currentRace.raceNo)] = applyBeforeinfoToRace(
          latestRaceRef,
          res.beforeinfoResult.beforeinfo
        );
        updatedBi = true;
        if (!latestTime) {
          latestTime =
            res.beforeinfoResult.beforeinfo.fetchedAt?.match(/T(\d{2}:\d{2}:\d{2})/)?.[1] || '';
        }
      }

      if (!updatedOddsCount && !updatedBi) {
        renderLiveSyncOnly();
        const errMsg =
          res.oddsResult?.message ||
          res.beforeinfoResult?.message ||
          '最新データを取得できませんでした（発売前/締切等）';
        showMorphIsland({ text: errMsg, tone: 'warn', durationMs: 3000 });
        return;
      }

      appState.justUpdatedOdds = updatedOddsCount > 0;
      persist();
      render();
      appState.justUpdatedOdds = false;

      const timePart = latestTime ? `（${latestTime}）` : '';
      const msg =
        updatedOddsCount > 0 && updatedBi
          ? `${updatedOddsCount}点のオッズと展示を更新しました${timePart}`
          : updatedOddsCount > 0
            ? `${updatedOddsCount}点のオッズを更新しました${timePart}`
            : `${currentRace.raceNo}R の展示情報を更新しました${timePart}`;

      showMorphIsland({
        text: msg,
        tone: 'success',
        durationMs: 2800,
      });
    },
  };
}

function getCurrentSession() {
  let s = appState.sessions.find((item) => item.sessionId === appState.currentSessionId);
  if (!s) {
    s = appState.sessions[0] || createDaySession();
    appState.currentSessionId = s.sessionId;
  }
  return s;
}

function getCurrentRace() {
  const session = getCurrentSession();
  return session.races[String(session.activeRaceNo)];
}

function getCommentaryKey(session, raceNo) {
  return `${session.sessionId}:${raceNo}`;
}

function hasCommentaryContent(race) {
  return Boolean(
    race?.analysis ||
      (race?.memo && race.memo.trim()) ||
      (Array.isArray(race?.racers) && race.racers.length > 0) ||
      (Array.isArray(race?.beforeinfo?.boats) && race.beforeinfo.boats.length > 0)
  );
}

function isCommentaryOpen(session, race) {
  const key = getCommentaryKey(session, race.raceNo);
  if (key in appState.commentaryOpenByKey) {
    return appState.commentaryOpenByKey[key];
  }
  // analysis / memo / racers が入っている場合はデフォルトで開いた状態
  return hasCommentaryContent(race);
}

function persist() {
  saveSessions(appState.sessions);
}

function applyTheme(theme) {
  appState.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', appState.theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', appState.theme === 'light' ? '#F7F6F3' : '#0E1012');
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, appState.theme);
  } catch {
    // ignore
  }
}

function switchTab(nextTab, scrollTop = false) {
  if (nextTab !== 'forecast' && nextTab !== 'marksheet' && nextTab !== 'ledger') return;
  appState.activeTab = nextTab;
  appState.dropdownOpen = false;
  appState.commentaryEditing = false;
  render();
  if (scrollTop) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function reallocateCurrentRace(silent = false) {
  const race = getCurrentRace();
  const res = allocateBudget(race.tickets, {
    raceBudget: race.raceBudget,
    allocationMode: race.allocationMode,
    stance: race.stance,
  });

  appState.allocationMeta = {
    ok: res.ok,
    warning: res.warning,
    message: res.message,
  };

  if (res.ok) {
    race.tickets = stripEvalFields(res.tickets);
    if (!silent && res.torigamiCount > 0) {
      showMorphIsland({
        text: `トリガミ ${res.torigamiCount}点あり`,
        tone: 'warn',
      });
    }
  } else if (!silent && res.message) {
    showMorphIsland({ text: res.message, tone: 'danger', durationMs: 3000 });
  }
}

function syncTabVisibility() {
  for (const [key, el] of Object.entries(tabPanels)) {
    if (!el) continue;
    const isActive = appState.activeTab === key;
    el.hidden = !isActive;
    el.classList.toggle('is-active', isActive);
  }
}

function render() {
  const currentSession = getCurrentSession();
  const currentRace = getCurrentRace();
  const ledger = calculateDayLedger(currentSession);

  syncTabVisibility();

  // 上部スリム2段ヘッダー
  renderHeader(
    headerRoot,
    {
      sessions: appState.sessions,
      currentSession,
      ledger,
      dropdownOpen: appState.dropdownOpen,
      theme: appState.theme,
    },
    {
      onToggleDropdown: () => {
        appState.dropdownOpen = !appState.dropdownOpen;
        render();
      },
      onSelectSession: (sessionId) => {
        appState.currentSessionId = sessionId;
        appState.dropdownOpen = false;
        appState.focusedOddsId = null;
        appState.commentaryEditing = false;
        appState.allocationMeta = { ok: true, warning: null, message: null };
        render();
      },
      onSelectRace: (raceNo) => {
        currentSession.activeRaceNo = raceNo;
        appState.dropdownOpen = false;
        appState.focusedOddsId = null;
        appState.commentaryEditing = false;
        appState.commentarySubTab = 'analysis';
        appState.justSettledPlus = false;
        appState.allocationMeta = { ok: true, warning: null, message: null };
        persist();
        render();
      },
      onJumpToLedger: () => {
        switchTab('ledger', true);
      },
      onOpenModal: (modalName) => {
        appState.dropdownOpen = false;
        appState.activeModal = modalName;
        renderModalSection();
      },
      onToggleTheme: () => {
        applyTheme(appState.theme === 'dark' ? 'light' : 'dark');
        render();
      },
    }
  );

  // タブ1: 予想・買目
  if (appState.activeTab === 'forecast') {
    const commentaryOpen = isCommentaryOpen(currentSession, currentRace);
    const racePrefix = `${currentSession.sessionId}:${currentRace.raceNo}:`;
    const checkedMap = {};
    for (const [k, v] of Object.entries(appState.checkedPoints)) {
      if (k.startsWith(racePrefix) && v) {
        checkedMap[Number(k.slice(racePrefix.length))] = true;
      }
    }

    renderCommentaryCard(
      commentaryRoot,
      {
        race: currentRace,
        isOpen: commentaryOpen,
        isEditing: appState.commentaryEditing,
        subTab: appState.commentarySubTab,
        checkedMap,
      },
      {
        onToggleOpen: () => {
          const key = getCommentaryKey(currentSession, currentRace.raceNo);
          appState.commentaryOpenByKey[key] = !commentaryOpen;
          if (!appState.commentaryOpenByKey[key]) {
            appState.commentaryEditing = false;
          }
          render();
        },
        onToggleEdit: () => {
          appState.commentaryEditing = !appState.commentaryEditing;
          if (appState.commentaryEditing) {
            const key = getCommentaryKey(currentSession, currentRace.raceNo);
            appState.commentaryOpenByKey[key] = true;
          }
          render();
        },
        onSelectSubTab: (nextSubTab) => {
          appState.commentarySubTab = nextSubTab === 'racers' ? 'racers' : 'analysis';
          render();
        },
        onToggleCheckpoint: (idx) => {
          const cpKey = `${racePrefix}${idx}`;
          appState.checkedPoints[cpKey] = !appState.checkedPoints[cpKey];
          render();
        },
        onSaveMeta: ({ title, memo }) => {
          currentRace.title = title;
          currentRace.memo = memo;
          appState.commentaryEditing = false;
          const key = getCommentaryKey(currentSession, currentRace.raceNo);
          appState.commentaryOpenByKey[key] = hasCommentaryContent(currentRace);
          persist();
          render();
          showMorphIsland({ text: `${currentRace.raceNo}R の展開メモを保存しました`, tone: 'success' });
        },
      }
    );

    renderLiveSyncOnly();

    renderTicketList(
      ticketListRoot,
      {
        race: currentRace,
        allocationMeta: appState.allocationMeta,
        focusedOddsId: appState.focusedOddsId,
        justUpdatedOdds: appState.justUpdatedOdds,
      },
      {
        onGoMarksheet: () => switchTab('marksheet', true),
        onOpenGemini: () => {
          appState.activeModal = 'gemini';
          renderModalSection();
        },
        onConfirmPurchase: () => {
          const betSum = currentRace.tickets.reduce((s, t) => s + (Number(t.amount) || 0), 0);
          currentRace.status = 'purchased';
          persist();
          render();
          showMorphIsland({
            text: `${currentRace.raceNo}Rを購入確定（¥${betSum.toLocaleString('ja-JP')}を投資に計上）`,
            tone: 'success',
          });
        },
        onCancelPurchase: () => {
          currentRace.status = 'planned';
          persist();
          render();
          showMorphIsland({
            text: `${currentRace.raceNo}Rの購入を取り消しました（未購入）`,
            tone: 'neutral',
          });
        },
        onChangeBudget: (newBudget) => {
          currentRace.raceBudget = newBudget;
          reallocateCurrentRace(false);
          persist();
          render();
          if (newBudget <= 0) {
            showMorphIsland({ text: `${currentRace.raceNo}R は予算¥0（見送り状態）です`, tone: 'neutral' });
          }
        },
        onFlat100: () => {
          const flatRes = allocateFlatMinUnit(currentRace.tickets);
          currentRace.tickets = stripEvalFields(flatRes.tickets);
          currentRace.raceBudget = flatRes.raceBudget;
          appState.allocationMeta = { ok: true, warning: null, message: null };
          persist();
          render();
          showMorphIsland({
            text: `全${currentRace.tickets.length}点を100円に設定（予算 ¥${flatRes.raceBudget.toLocaleString('ja-JP')}）`,
            tone: 'neutral',
          });
        },
        onChangeAllocationMode: (mode) => {
          currentRace.allocationMode = mode;
          reallocateCurrentRace(false);
          persist();
          render();
        },
        onChangeStance: (stance) => {
          currentRace.stance = stance;
          reallocateCurrentRace(false);
          persist();
          render();
        },
        onReallocate: () => {
          reallocateCurrentRace(false);
          persist();
          render();
          if (appState.allocationMeta.ok) {
            showMorphIsland({ text: '資金を再配分しました', tone: 'neutral' });
          }
        },
        onCycleTag: (ticketId) => {
          const target = currentRace.tickets.find((t) => t.id === ticketId);
          if (!target) return;
          const nextIdx = (TAG_CYCLE.indexOf(target.tag) + 1) % TAG_CYCLE.length;
          target.tag = TAG_CYCLE[nextIdx];
          target.weight = DEFAULT_WEIGHT_BY_TAG[target.tag];
          reallocateCurrentRace(true);
          persist();
          render();
        },
        onFocusOdds: (ticketId) => {
          appState.focusedOddsId = ticketId;
          render();
        },
        onChangeOdds: (ticketId, rawVal) => {
          const target = currentRace.tickets.find((t) => t.id === ticketId);
          if (!target) return;
          target.odds = parseValidOdds(rawVal);
          if (currentRace.allocationMode === 'dutching') {
            reallocateCurrentRace(true);
          }
          const evalRes = evaluateTickets(currentRace.tickets);
          if (evalRes.torigamiCount > 0) {
            showMorphIsland({
              text: `トリガミ ${evalRes.torigamiCount}点あり`,
              tone: 'warn',
            });
          }
          persist();
          render();
        },
        onStepAmount: (ticketId, delta) => {
          const target = currentRace.tickets.find((t) => t.id === ticketId);
          if (!target) return;
          const nextAmt = Math.max(100, (Number(target.amount) || 100) + delta);
          target.amount = Math.round(nextAmt / 100) * 100;
          persist();
          render();
        },
        onDeleteTicket: (ticketId) => {
          const raceNo = currentRace.raceNo;
          const sessionId = currentSession.sessionId;
          const prevTicketsSnapshot = structuredClone(currentRace.tickets);
          const deleted = currentRace.tickets.find((t) => t.id === ticketId);
          if (!deleted) return;

          currentRace.tickets = currentRace.tickets.filter((t) => t.id !== ticketId);
          if (appState.focusedOddsId === ticketId) appState.focusedOddsId = null;
          if (currentRace.tickets.length > 0) {
            reallocateCurrentRace(true);
          } else {
            appState.allocationMeta = { ok: true, warning: null, message: null };
          }
          persist();
          render();

          showMorphIsland({
            text: `${deleted.comb} を削除しました`,
            tone: 'neutral',
            durationMs: 3200,
            undoLabel: '元に戻す',
            undoCallback: () => {
              const targetSession = appState.sessions.find((s) => s.sessionId === sessionId);
              const targetRace = targetSession?.races?.[String(raceNo)];
              if (!targetRace) return;
              targetRace.tickets = prevTicketsSnapshot;
              appState.allocationMeta = { ok: true, warning: null, message: null };
              persist();
              render();
              showMorphIsland({
                text: `${deleted.comb} を元に戻しました`,
                tone: 'success',
                durationMs: 2000,
              });
            },
          });
        },
        onClearAllTickets: () => {
          const raceNo = currentRace.raceNo;
          const sessionId = currentSession.sessionId;
          const prevTicketsSnapshot = structuredClone(currentRace.tickets);
          currentRace.tickets = [];
          appState.focusedOddsId = null;
          appState.allocationMeta = { ok: true, warning: null, message: null };
          persist();
          render();

          showMorphIsland({
            text: `${raceNo}R の買い目をリセットしました`,
            tone: 'warn',
            durationMs: 3200,
            undoLabel: '元に戻す',
            undoCallback: () => {
              const targetSession = appState.sessions.find((s) => s.sessionId === sessionId);
              const targetRace = targetSession?.races?.[String(raceNo)];
              if (!targetRace) return;
              targetRace.tickets = prevTicketsSnapshot;
              persist();
              render();
              showMorphIsland({ text: `${raceNo}R の買い目を復元しました`, tone: 'success' });
            },
          });
        },
        onShortHoldHint: (msg) => {
          showMorphIsland({ text: msg, tone: 'neutral', durationMs: 2000 });
        },
        onQuickHit: (ticketId) => {
          const target = currentRace.tickets.find((t) => t.id === ticketId);
          if (!target) return;
          appState.resultExpanded = true;
          if (target.type === '3t') {
            currentRace.result.winningCombs['3t'] = target.comb;
          }
          if (target.odds && target.odds > 0) {
            const payout = Math.round(target.amount * target.odds);
            currentRace.status = 'settled';
            currentRace.result.payout = payout;
            currentRace.result.isSettled = true;
            appState.justSettledPlus = true;
            persist();
            render();
            appState.justSettledPlus = false;
            showMorphIsland({
              text: `的中確定 払戻 ¥${payout.toLocaleString('ja-JP')}`,
              tone: 'success',
            });
          } else {
            persist();
            render();
            const payoutInput = document.getElementById('result-payout-input');
            if (payoutInput) {
              payoutInput.focus();
              payoutInput.select();
            }
            showMorphIsland({
              text: '払戻金額を入力して確定してください',
              tone: 'neutral',
            });
          }
        },
      }
    );

    // 買い目があるとき（または確定済み時）に結果確定パネルを表示
    const showResultPanel = currentRace.tickets.length > 0 || currentRace.result?.isSettled;
    resultPanelRoot.hidden = !showResultPanel;
    if (showResultPanel) {
      renderResultPanel(
        resultPanelRoot,
        {
          race: currentRace,
          isOpen: appState.resultExpanded,
          justSettledPlus: appState.justSettledPlus,
        },
        {
          onToggleOpen: () => {
            appState.resultExpanded = !appState.resultExpanded;
            render();
          },
          onSettleResult: ({ payout, winningComb3t }) => {
            currentRace.status = 'settled';
            currentRace.result = {
              ...currentRace.result,
              isSettled: true,
              payout,
              winningCombs: {
                ...currentRace.result.winningCombs,
                '3t': winningComb3t,
              },
            };
            appState.justSettledPlus = payout > 0;
            persist();
            render();
            appState.justSettledPlus = false;
            showMorphIsland({
              text: `${currentRace.raceNo}R 確定（払戻 ¥${payout.toLocaleString('ja-JP')}）`,
              tone: payout > 0 ? 'success' : 'neutral',
            });
          },
          onMarkMiss: ({ winningComb3t }) => {
            currentRace.status = 'settled';
            currentRace.result = {
              ...currentRace.result,
              isSettled: true,
              payout: 0,
              winningCombs: {
                ...currentRace.result.winningCombs,
                '3t': winningComb3t,
              },
            };
            persist();
            render();
            showMorphIsland({
              text: `${currentRace.raceNo}R ハズレ（¥0）で確定`,
              tone: 'neutral',
            });
          },
          onUnsettle: () => {
            currentRace.status = 'purchased';
            currentRace.result.isSettled = false;
            persist();
            render();
            showMorphIsland({
              text: `${currentRace.raceNo}R を未確定（購入済）に戻しました`,
              tone: 'neutral',
            });
          },
          onResetRaceLedger: () => {
            const raceNo = currentRace.raceNo;
            const sessionId = currentSession.sessionId;
            const prevSnapshot = structuredClone(currentRace);
            currentSession.races[String(raceNo)] = resetRaceLedgerOnly(currentRace);
            persist();
            render();
            showMorphIsland({
              text: `${raceNo}R の収支をリセットしました（未購入）`,
              tone: 'warn',
              durationMs: 3200,
              undoLabel: '元に戻す',
              undoCallback: () => {
                const targetSession = appState.sessions.find((s) => s.sessionId === sessionId);
                if (!targetSession) return;
                targetSession.races[String(raceNo)] = prevSnapshot;
                persist();
                render();
                showMorphIsland({ text: `${raceNo}R の収支を元に戻しました`, tone: 'success' });
              },
            });
          },
        }
      );
    }
  }

  // タブ2: マークシート
  if (appState.activeTab === 'marksheet') {
    renderMarksheet(
      marksheetRoot,
      { selection: appState.selection, selectedType: appState.selectedType },
      {
        onToggleBoat: (col, boat) => {
          const list = appState.selection[col] || [];
          appState.selection[col] = list.includes(boat)
            ? list.filter((b) => b !== boat)
            : [...list, boat].sort((a, b) => a - b);
          render();
        },
        onToggleAllColumn: (col) => {
          const list = appState.selection[col] || [];
          appState.selection[col] = list.length === 6 ? [] : [...BOAT_NUMBERS];
          render();
        },
        onClearSelection: () => {
          appState.selection = { first: [], second: [], third: [], box: [] };
          render();
          showMorphIsland({ text: 'マークシート選択をクリアしました', tone: 'neutral' });
        },
        onShortHoldHint: (msg) => {
          showMorphIsland({ text: msg, tone: 'neutral', durationMs: 2000 });
        },
        onSelectType: (type) => {
          appState.selectedType = type;
          render();
        },
        onAddTickets: (type, combs, tag) => {
          const merged = mergeTickets(currentRace.tickets, combs, type, tag);
          currentRace.tickets = merged.tickets;
          if (merged.addedCount > 0) {
            reallocateCurrentRace(true);
            persist();
            appState.pulseForecastBadge = true;
            const skipText =
              merged.skippedCount > 0 ? `（重複${merged.skippedCount}点除外）` : '';
            showMorphIsland({
              text: `${merged.addedCount}点追加${skipText}`,
              tone: 'success',
              durationMs: 3600,
              undoLabel: '予想・買目を見る',
              undoCallback: () => switchTab('forecast', true),
            });
          } else {
            showMorphIsland({
              text: `すべて登録済み（重複${merged.skippedCount}点除外）`,
              tone: 'neutral',
              durationMs: 2800,
              undoLabel: '予想・買目を見る',
              undoCallback: () => switchTab('forecast', true),
            });
          }
          render();
          appState.pulseForecastBadge = false;
        },
        onOpenShorthand: () => {
          appState.activeModal = 'shorthand';
          renderModalSection();
        },
      }
    );
  }

  // タブ3: 12R収支
  if (appState.activeTab === 'ledger') {
    renderLedgerView(
      ledgerViewRoot,
      {
        currentSession,
        ledger,
        workerUrl: appState.workerUrl,
        apiKey: appState.apiKey,
        workerTestStatus: appState.workerTestStatus,
      },
      {
        onSaveWorkerSettings: ({ workerUrl, apiKey }) => {
          const savedUrl = saveWorkerUrl(workerUrl);
          const savedKey = saveApiKey(apiKey);
          appState.workerUrl = savedUrl.url;
          appState.apiKey = savedKey.apiKey;
          const ok = Boolean(savedUrl.url && savedKey.apiKey);
          appState.workerTestStatus = ok
            ? { ok: true, text: `設定を保存しました: ${savedUrl.url}` }
            : {
                ok: false,
                text: !savedUrl.url
                  ? '有効な Worker URL（https://...）を入力してください'
                  : '合言葉（API_SECRET）を入力してください',
              };
          render();
          showMorphIsland({
            text: ok ? 'Worker URL と合言葉を保存しました' : 'URLと合言葉を確認してください',
            tone: ok ? 'success' : 'warn',
          });
        },
        onTestWorkerUrl: async ({ workerUrl, apiKey }) => {
          const targetUrl = normalizeWorkerUrl(workerUrl) || appState.workerUrl;
          const targetKey = String(apiKey ?? appState.apiKey ?? '').trim();
          if (!targetUrl) {
            appState.workerTestStatus = { ok: false, text: 'テストするURLを入力してください' };
            render();
            return;
          }
          appState.workerTestStatus = { ok: true, text: '接続＆合言葉確認中...' };
          render();
          const res = await testWorkerHealth({ workerUrl: targetUrl, apiKey: targetKey });
          if (res.ok) {
            const savedUrl = saveWorkerUrl(targetUrl);
            const savedKey = saveApiKey(targetKey);
            appState.workerUrl = savedUrl.url;
            appState.apiKey = savedKey.apiKey;
            appState.workerTestStatus = {
              ok: true,
              text: `接続＆合言葉認証OK（API ${res.version}）— 自動保存しました`,
            };
            showMorphIsland({ text: '接続＆合言葉認証OK！', tone: 'success' });
          } else {
            appState.workerTestStatus = {
              ok: false,
              text: `接続失敗: ${res.message || '応答エラー'}`,
            };
            showMorphIsland({ text: res.message || '接続テスト失敗', tone: 'danger' });
          }
          render();
        },
        onJumpToRace: (raceNo) => {
          currentSession.activeRaceNo = raceNo;
          appState.focusedOddsId = null;
          appState.commentaryEditing = false;
          appState.commentarySubTab = 'analysis';
          persist();
          switchTab('forecast', true);
        },
        onOpenModal: (modalName) => {
          appState.activeModal = modalName;
          renderModalSection();
        },
        onResetLedgerOnly: () => {
          const prevSession = structuredClone(currentSession);
          const resetSession = resetSessionLedgerOnly(currentSession);
          appState.sessions = upsertSession(appState.sessions, resetSession);
          persist();
          render();
          showMorphIsland({
            text: '全12Rの収支を未購入（¥0）にリセットしました',
            tone: 'warn',
            durationMs: 3400,
            undoLabel: '元に戻す',
            undoCallback: () => {
              appState.sessions = upsertSession(appState.sessions, prevSession);
              persist();
              render();
              showMorphIsland({ text: '収支リセットを元に戻しました', tone: 'success' });
            },
          });
        },
        onClearDayAll: () => {
          const prevSession = structuredClone(currentSession);
          const clearedSession = clearSessionAllData(currentSession);
          appState.sessions = upsertSession(appState.sessions, clearedSession);
          appState.commentaryOpenByKey = {};
          appState.checkedPoints = {};
          appState.focusedOddsId = null;
          persist();
          render();
          showMorphIsland({
            text: `${currentSession.venue} の当日データを全消去しました`,
            tone: 'danger',
            durationMs: 3600,
            undoLabel: '元に戻す',
            undoCallback: () => {
              appState.sessions = upsertSession(appState.sessions, prevSession);
              persist();
              render();
              showMorphIsland({ text: '当日データを復元しました', tone: 'success' });
            },
          });
        },
        onShortHoldHint: (msg) => {
          showMorphIsland({ text: msg, tone: 'neutral', durationMs: 2200 });
        },
      }
    );
  }

  // 下部固定3タブ（Bottom Bar）
  renderBottomNav(
    bottomNavRoot,
    {
      activeTab: appState.activeTab,
      ticketCount: currentRace.tickets.length,
      pulseBadge: appState.pulseForecastBadge,
    },
    {
      onSelectTab: (tabKey) => switchTab(tabKey, false),
    }
  );

  renderModalSection();
}

function renderModalSection() {
  const currentSession = getCurrentSession();
  const currentRace = getCurrentRace();

  renderModal(
    modalRoot,
    {
      activeModal: appState.activeModal,
      selectedType: appState.selectedType,
      sessions: appState.sessions,
      currentSession,
    },
    {
      onClose: () => {
        appState.activeModal = null;
        renderModalSection();
      },
      onAddShorthand: (items, tag) => {
        let addedTotal = 0;
        let skippedTotal = 0;
        const byType = {};
        for (const item of items) {
          if (!byType[item.type]) byType[item.type] = [];
          byType[item.type].push(item.comb);
        }
        for (const [type, combs] of Object.entries(byType)) {
          const merged = mergeTickets(currentRace.tickets, combs, type, tag);
          currentRace.tickets = merged.tickets;
          addedTotal += merged.addedCount;
          skippedTotal += merged.skippedCount;
        }
        if (addedTotal > 0) {
          reallocateCurrentRace(true);
          persist();
          appState.pulseForecastBadge = true;
        }
        appState.activeModal = null;
        render();
        appState.pulseForecastBadge = false;
        const skipText = skippedTotal > 0 ? `（重複${skippedTotal}点除外）` : '';
        showMorphIsland({
          text: `略記から${addedTotal}点追加${skipText}`,
          tone: addedTotal > 0 ? 'success' : 'neutral',
          durationMs: 3600,
          undoLabel: '予想・買目を見る',
          undoCallback: () => switchTab('forecast', true),
        });
      },
      onImportGemini: (importData, mode) => {
        const merged = mergeGeminiImportIntoSession(currentSession, importData, mode);
        appState.sessions = appState.sessions.filter(
          (s) =>
            s.sessionId !== currentSession.sessionId &&
            s.sessionId !== merged.session.sessionId
        );
        appState.sessions = upsertSession(appState.sessions, merged.session);
        appState.currentSessionId = merged.session.sessionId;
        appState.activeModal = null;
        appState.commentaryEditing = false;
        appState.allocationMeta = { ok: true, warning: null, message: null };

        // 取り込んだ全レースの展開解説カードをデフォルト展開へセットし、予想・買目タブへ自動遷移
        for (const rNo of merged.importedRaceNos) {
          const key = getCommentaryKey(merged.session, rNo);
          const importedRace = merged.session.races[String(rNo)];
          appState.commentaryOpenByKey[key] = hasCommentaryContent(importedRace);
        }
        if (merged.importedRaceNos.length > 0) {
          merged.session.activeRaceNo = merged.importedRaceNos[0];
        }
        appState.commentarySubTab = 'analysis';
        appState.activeTab = 'forecast';

        persist();
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });

        const raceLabels = merged.importedRaceNos.map((n) => `${n}R`).join('・');
        showMorphIsland({
          text: `${merged.session.venue} ${raceLabels} を読み込みました`,
          tone: 'success',
          durationMs: 3000,
        });
      },
      onCreateSession: ({ date, venue, dailyBudget }) => {
        const created = createDaySession({ date, venue, dailyBudget });
        appState.sessions = upsertSession(appState.sessions, created);
        appState.currentSessionId = created.sessionId;
        appState.activeModal = null;
        persist();
        render();
        showMorphIsland({ text: `${date} ${venue} を作成しました`, tone: 'success' });
      },
      onUpdateDailyBudget: (dailyBudget) => {
        currentSession.dailyBudget = dailyBudget;
        persist();
        render();
        showMorphIsland({
          text: `軍資金を ¥${dailyBudget.toLocaleString('ja-JP')} に更新`,
          tone: 'success',
        });
      },
      onSelectSession: (sessionId) => {
        appState.currentSessionId = sessionId;
        appState.focusedOddsId = null;
        render();
      },
      onDeleteSession: (sessionId) => {
        if (appState.sessions.length <= 1) return;
        appState.sessions = appState.sessions.filter((s) => s.sessionId !== sessionId);
        if (appState.currentSessionId === sessionId) {
          appState.currentSessionId = appState.sessions[0].sessionId;
        }
        persist();
        render();
        showMorphIsland({ text: 'セッションを削除しました', tone: 'neutral' });
      },
      onExportBackup: async () => {
        const json = exportBackupJson(appState.sessions);
        try {
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `boatrace_backup_${currentSession.date}.json`;
          a.click();
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(json);
            showMorphIsland({ text: 'バックアップを保存＆コピーしました', tone: 'success' });
            return;
          }
        } catch {
          // ignore
        }
        showMorphIsland({ text: 'バックアップJSONを書き出しました', tone: 'success' });
      },
      onRestoreBackup: (rawText) => {
        const res = parseBackupJson(rawText);
        if (!res.ok || !res.sessions?.length) {
          showMorphIsland({
            text: res.message || 'バックアップの復元に失敗しました',
            tone: 'danger',
          });
          return;
        }
        appState.sessions = res.sessions;
        appState.currentSessionId = res.sessions[0].sessionId;
        appState.activeModal = null;
        persist();
        render();
        showMorphIsland({
          text: `${res.sessions.length}件のセッションを復元しました`,
          tone: 'success',
        });
      },
    }
  );
}

function init() {
  let savedTheme = null;
  try {
    savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    // ignore
  }
  const prefersLight =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: light)').matches;
  applyTheme(savedTheme || (prefersLight ? 'light' : 'dark'));

  appState.workerUrl = loadWorkerUrl();
  appState.apiKey = loadApiKey();

  const loaded = loadSessions();
  if (loaded.length > 0) {
    appState.sessions = loaded;
    appState.currentSessionId = loaded[0].sessionId;
  } else {
    const initial = createDaySession({ venue: '常滑', dailyBudget: 20000 });
    appState.sessions = [initial];
    appState.currentSessionId = initial.sessionId;
    persist();
  }

  document.addEventListener('pointerdown', (e) => {
    let needsRender = false;
    if (appState.dropdownOpen && !e.target.closest('#session-dropdown')) {
      appState.dropdownOpen = false;
      needsRender = true;
    }
    if (
      appState.focusedOddsId &&
      !e.target.closest('[data-odds-input]') &&
      !e.target.closest('.quick-odds-bar')
    ) {
      appState.focusedOddsId = null;
      needsRender = true;
    }
    if (needsRender) render();
  });

  render();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
        console.warn('SW registration failed:', err);
      });
    });
  }
}

init();
