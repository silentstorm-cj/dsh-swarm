// 客户端总装入口（纯 CJS，打包后作为 @local/dsh-swarm 的 ./client 导出）
// - 每个会话的右侧「Swarm 工作台」标签页严格 1 对 1 绑定到其所属会话（ownerSessionId），多 Swarm 会话并行打开互不干扰、不串台
// - 后台保活（keepMounted）的非当前会话标签自动暂停轮询（0 请求、0 状态写）
// - 进入 Swarm 模式自动展开专属工作台，离开时收起；普通刷新尊重用户手动开关
// - 主工作区（MainWorkbenchPage）独立维护全局状态与多会话切换下拉框，与右侧副页互相平滑交接

const { createGraphView } = require('./graph-view');
const { createPanels } = require('./panels-view');

const PANEL_DOCK_KEY = 'dsh-swarm-dock';
const MAIN_PAGE_KEY = 'dsh-swarm-main-page';
const RIGHT_TAB_ID = '@local/dsh-swarm/graph';
const RIGHT_TAB_KIND = 'swarm-graph';
const NS = 'dshSwarm';

const GOLD = '#f59e0b';
const VERIFIER_GREEN = '#22c55e';
const MONITOR_TEAL = '#2dd4bf';
const HIVE_PALETTE = ['#38bdf8', '#a855f7', '#f472b6', '#fb923c', '#e879f9', '#818cf8', '#facc15'];

const LOCALE_DICT = {
  zh: {
    globalTitle: 'Swarm 团队工作台',
    tabTitle: 'Swarm',
    guideTitle: 'Swarm 工作台',
    guideDesc: '彩色小人六边形图谱、消息板与成员状态回放',
    sidebarLabel: 'Swarm',
    moveToMain: '转到主工作区',
    openInSidebar: '在右侧打开',
    tabGraph: '图谱 Graph',
    tabOverview: 'Overview',
    tabBoard: 'Board',
    tabMembers: 'Members',
    currentSessionBadge: '当前会话',
    selectPlaceholder: '选择团队会话…',
    membersUnit: '成员',
    refresh: '刷新',
    refreshTitle: '刷新会话列表',
    openChat: '去对话',
    openChatTitle: '打开当前会话的对话',
    findingSessions: '正在查找 Swarm 团队会话…',
    sessionsError: '获取会话列表失败（自动重试中）：',
    noSessions: '还没有可显示的会话。新建会话选择「Swarm 模式」并下达任务后，这里会自动出现蜂群图谱。',
    snapshotError: '加载失败（自动重试中）：',
    loadingSnapshot: '正在读取团队图谱…',
    noActivity: '暂无团队活动数据。',
  },
  en: {
    globalTitle: 'Swarm Workbench',
    tabTitle: 'Swarm',
    guideTitle: 'Swarm Workbench',
    guideDesc: 'Hive graph, message board, member status, and replay timeline',
    sidebarLabel: 'Swarm',
    moveToMain: 'Move to Main',
    openInSidebar: 'Open in Sidebar',
    tabGraph: 'Graph',
    tabOverview: 'Overview',
    tabBoard: 'Board',
    tabMembers: 'Members',
    currentSessionBadge: 'Current',
    selectPlaceholder: 'Select a team session…',
    membersUnit: 'members',
    refresh: 'Refresh',
    refreshTitle: 'Refresh session list',
    openChat: 'Open Chat',
    openChatTitle: 'Open conversation for selected session',
    findingSessions: 'Finding Swarm team sessions…',
    sessionsError: 'Failed to load sessions (retrying): ',
    noSessions: 'No sessions yet. Create a session in Swarm mode and send a task to see the hive graph here.',
    snapshotError: 'Failed to load snapshot (retrying): ',
    loadingSnapshot: 'Loading team graph…',
    noActivity: 'No team activity yet.',
  },
};

function hashMemberKey(s) {
  const t = s == null ? 'x' : String(s);
  let hsh = 5381;
  for (let i = 0; i < t.length; i++) hsh = ((hsh << 5) + hsh + t.charCodeAt(i)) >>> 0;
  return hsh;
}

function sharedMemberColor(m, coordId) {
  if (!m) return HIVE_PALETTE[0];
  if (m.role === 'coordinator' || (coordId && m.id === coordId)) return GOLD;
  if (m.role === 'verifier') return VERIFIER_GREEN;
  if (m.role === 'monitor') return MONITOR_TEAL;
  return HIVE_PALETTE[hashMemberKey(m.id || m.name || m.label || 'm') % HIVE_PALETTE.length];
}

function resolveApiUrl(apiPath) {
  if (typeof apiPath !== 'string' || !apiPath.startsWith('/') || apiPath.startsWith('//')) return apiPath;
  try {
    if (typeof document !== 'undefined' && typeof document.baseURI === 'string' && document.baseURI) {
      const base = new URL(document.baseURI);
      if (!base.pathname.endsWith('/')) base.pathname += '/';
      return new URL(apiPath.slice(1), base.href).href;
    }
  } catch { /* ignore */ }
  return apiPath;
}

function createDeps(React, extra = {}) {
  const fmtTime = (ms) => {
    if (!Number.isFinite(ms)) return '--:--';
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const fmtDateTime = (ms) => {
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${fmtTime(ms)}`;
  };
  const fmtClock = (ms) => {
    if (!Number.isFinite(ms)) return '--:--:--';
    const d = new Date(ms);
    return `${fmtTime(ms)}:${String(d.getSeconds()).padStart(2, '0')}`;
  };
  const fmtDur = (ms) => {
    if (!Number.isFinite(ms) || ms < 0) return '0s';
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    const hr = Math.floor(m / 60);
    return `${hr}h ${m % 60}m`;
  };
  const fmtTokens = (n) => {
    if (!Number.isFinite(n)) return '-';
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
    return String(n);
  };
  const post = async (path, body) => {
    const url = resolveApiUrl(path);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok !== true) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }
    return data.data;
  };
  return {
    React,
    api: { post },
    fmtTime,
    fmtDateTime,
    fmtClock,
    fmtDur,
    fmtTokens,
    hivePalette: HIVE_PALETTE,
    memberColor: sharedMemberColor,
    openSession: extra.openSession || (() => {}),
    ...extra,
  };
}

function makeSnapshotSignature(snap) {
  if (!snap) return '';
  const mSig = (snap.members || []).map((m) =>
    `${m.id}:${m.role || ''}:${m.status || ''}:${m.running ? 1 : 0}:${m.lastActiveAt || 0}:${m.tokens || 0}:${m.durationMs || 0}:${m.nowAction || ''}:${m.summary || ''}`
  ).join('|');
  const tSig = (snap.tasks || []).map((t) =>
    `${t.id}:${t.status || ''}:${t.updatedAt || 0}:${t.ownerId || ''}:${t.ownerName || ''}:${t.subject || ''}:${(t.blockedBy || []).join(',')}:${(t.writeScopes || []).join(',')}`
  ).join('|');
  const gSig = (snap.groups || []).map((g) =>
    `${g.id}:${g.status || ''}:${g.done || 0}/${g.total || 0}:${g.nowText || ''}:${(g.memberIds || []).join(',')}`
  ).join('|');
  const evs = snap.events || [];
  let textLenSum = 0;
  for (let i = 0; i < evs.length; i++) textLenSum += (evs[i]?.text || '').length;
  const lastEv = evs.length ? evs[evs.length - 1] : null;
  const eSig = `${evs.length}:${textLenSum}:${lastEv ? `${lastEv.seq}:${lastEv.boardSeq || ''}:${lastEv.channel || ''}:${lastEv.time}:${lastEv.kind}` : ''}`;
  const bSig = snap.board
    ? `${snap.board.head || 0}:${(snap.board.channels || []).join(',')}`
    : '';
  const wSig = (snap.worktrees || []).map((w) =>
    `${w.name || ''}:${w.status || ''}:${w.dirtyCount || 0}:${w.aheadCount || 0}:${w.head || ''}:${w.exists ? 1 : 0}`
  ).join('|');
  return `${snap.rootId || ''}:${snap.title || ''}:${snap.goal || ''}:${snap.agentPreset || ''}#${mSig}#${tSig}#${gSig}#${eSig}#${bSig}#${wSig}`;
}

function isDocumentHidden() {
  try {
    return typeof document !== 'undefined' && Boolean(document.hidden);
  } catch {
    return false;
  }
}

function readIsDarkTheme() {
  try {
    if (typeof document === 'undefined' || !document.body) return true;
    if (document.body.hasAttribute('data-ds-dark-theme')) return true;
    const attr = document.body.getAttribute('data-theme') || document.documentElement?.getAttribute?.('data-theme');
    if (attr) return attr.toLowerCase().includes('dark');
    if (document.body.classList?.contains('dark')) return true;
    return false;
  } catch {
    return true;
  }
}

function PeopleBrandIcon(React, { size = 22, color = GOLD, className, style } = {}) {
  const h = React.createElement;
  return h('svg', {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    style: Object.assign({ display: 'block', flexShrink: 0 }, style || null),
    'aria-hidden': true,
  },
    h('circle', { cx: 12, cy: 7, r: 3 }),
    h('path', { d: 'M7.5 19v-4.5a4.5 4.5 0 0 1 9 0V19' }),
    h('circle', { cx: 4.5, cy: 9.5, r: 2, opacity: 0.7 }),
    h('path', { d: 'M1.8 18v-3a3 3 0 0 1 2.8-2.9', opacity: 0.7 }),
    h('circle', { cx: 19.5, cy: 9.5, r: 2, opacity: 0.7 }),
    h('path', { d: 'M22.2 18v-3a3 3 0 0 0-2.8-2.9', opacity: 0.7 }),
  );
}

function DockSwitchIcon(React, { inMain }) {
  const h = React.createElement;
  return h('svg', {
    viewBox: '0 0 16 16',
    width: 14,
    height: 14,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    style: { display: 'block', flexShrink: 0 },
    'aria-hidden': true,
  },
    h('rect', { x: 2, y: 2.5, width: 12, height: 11, rx: 2 }),
    inMain
      ? h('line', { x1: 9.5, y1: 2.5, x2: 9.5, y2: 13.5 })
      : h('path', { d: 'M6 8h4M8.5 6.2L10.3 8 8.5 9.8' })
  );
}

function isOurTab(t) {
  return Boolean(t && (t.kind === RIGHT_TAB_KIND || t.kind === 'swarm-workbench' || t.kind === RIGHT_TAB_ID));
}

function getTabId(t) {
  if (!t) return null;
  return t.tabId || t.id || null;
}

function isValidInnerTab(t) {
  return t === 'graph' || t === 'overview' || t === 'board' || t === 'members';
}

function apply(ctx) {
  const React = require('react');
  const h = React.createElement;
  const { useState, useEffect, useRef, useMemo, useCallback } = React;

  // 响应式注册 locale（不阻塞主插件启动）
  const registerLocale = (targetCtx) => {
    const loc = targetCtx?.locale || targetCtx?.get?.('locale');
    if (!loc || typeof loc.register !== 'function') return undefined;
    try {
      return loc.register(NS, LOCALE_DICT);
    } catch {
      return undefined;
    }
  };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['locale'], (lscope) => {
      lscope.effect(() => registerLocale(lscope), 'dsh-swarm: locale');
    });
  } else {
    ctx.effect(() => registerLocale(ctx), 'dsh-swarm: locale');
  }

  const translate = (key) => {
    try {
      const loc = ctx.get?.('locale');
      const bound = loc && typeof loc.bind === 'function' ? loc.bind(NS) : null;
      if (typeof bound === 'function') {
        const res = bound(key);
        if (typeof res === 'string' && res && res !== key && res !== `${NS}.${key}`) return res;
      }
    } catch { /* ignore */ }
    return LOCALE_DICT.zh[key] || key;
  };

  // 等 layout / sidebarRight / sidebarRightTabs 全部就绪后再挂载工作台与侧边栏入口，避免冷启动竞态
  const wireWorkbench = (scope) => {
    const layout = scope.layout || scope.get?.('layout') || ctx.get?.('layout');
    const side = scope.sidebarRight || scope.get?.('sidebarRight') || ctx.get?.('sidebarRight');
    const tabsApi = scope.sidebarRightTabs || scope.get?.('sidebarRightTabs') || ctx.get?.('sidebarRightTabs');
    const slots = scope.slots || ctx.slots;
    if (!layout || !side || !tabsApi || !slots) return;

    const getCurrentSessionKey = () => {
      try {
        const cur = (scope.get?.('uiSession') || ctx.get?.('uiSession'))?.adapter?.current?.getSnapshot?.()?.key;
        if (cur) return cur;
      } catch { /* ignore */ }
      try {
        const mounted = side.mounted?.getSnapshot?.();
        if (mounted) return mounted;
      } catch { /* ignore */ }
      return '';
    };

    const getActivePanelId = () => {
      try {
        return layout.panelInfo?.getSnapshot?.()?.activePanelId ?? null;
      } catch {
        return null;
      }
    };

    let liveSessionsSvc = scope.get?.('sessions') || ctx.get?.('sessions') || null;
    const presetListeners = new Set();
    const notifyPresetListeners = () => { for (const fn of presetListeners) { try { fn(); } catch { /* ignore */ } } };

    const readClientSessionPreset = (sessionId) => {
      if (!sessionId) return null;
      try {
        const sessionsSvc = liveSessionsSvc || scope.get?.('sessions') || ctx.get?.('sessions');
        const snap = sessionsSvc?.list?.getSnapshot?.();
        if (!snap) return null;
        const summary = snap.byId?.[sessionId] || (Array.isArray(snap.items) ? snap.items.find((s) => s && s.id === sessionId) : null);
        if (!summary) return null;
        return summary.projectionValues?.agentPreset || summary.agentPreset || summary.header?.agentPreset || null;
      } catch {
        return null;
      }
    };
    const isClientSwarmPreset = (sessionId) => readClientSessionPreset(sessionId) === 'swarm';

    const openSessionInChat = (sessionId) => {
      if (!sessionId) return;
      const ws = scope.get?.('uiWorkspace') || ctx.get?.('uiWorkspace');
      try {
        if (side.mounted?.getSnapshot?.() && typeof side.openResource === 'function') {
          side.openResource('dsh-resource://subagentchat/session/' + encodeURIComponent(sessionId), {
            kind: 'subagentchat',
            preferNewPane: true,
          });
          return;
        }
        if (ws && typeof ws.openSession === 'function') {
          layout.selectPanel?.(null);
          ws.openSession(sessionId);
          return;
        }
      } catch {
        try {
          layout.selectPanel?.(null);
          ws?.openSession?.(sessionId);
        } catch { /* ignore */ }
      }
    };

    const deps = createDeps(React, { openSession: openSessionInChat });
    const GraphView = createGraphView(deps);
    const Panels = createPanels(deps);

    // =========================================================================
    // 严格隔离的状态管理：
    // 1. sessionStates: Map<ownerSessionId, { tab, seekToken, manualOverrideId }>
    //    每个会话的右侧副页标签完全独立，绝不跨会话串台。
    // 2. mainState: { selectedId, tab, seekToken }
    //    仅用于全局主工作区（MainWorkbenchPage）的多会话大屏浏览。
    // =========================================================================
    let seekSeqCounter = 0;
    const autoOpenedSessions = new Set();
    const lastPresetBySession = new Map();
    let probeInFlightFor = '';

    const sessionStates = new Map();
    const sessionListeners = new Map();
    const ensureSessionState = (ownerSessionId) => {
      const key = ownerSessionId || '__unbound__';
      let st = sessionStates.get(key);
      if (!st) {
        st = { tab: 'graph', seekToken: null, manualOverrideId: '' };
        sessionStates.set(key, st);
      }
      return st;
    };
    const getSessionState = (ownerSessionId) => ({ ...ensureSessionState(ownerSessionId) });
    const notifySession = (ownerSessionId) => {
      const key = ownerSessionId || '__unbound__';
      const set = sessionListeners.get(key);
      if (set) for (const fn of set) fn();
    };
    const subscribeSession = (ownerSessionId, fn) => {
      const key = ownerSessionId || '__unbound__';
      let set = sessionListeners.get(key);
      if (!set) {
        set = new Set();
        sessionListeners.set(key, set);
      }
      set.add(fn);
      return () => {
        set.delete(fn);
        if (set.size === 0) sessionListeners.delete(key);
      };
    };
    const updateSessionState = (ownerSessionId, patch) => {
      const st = ensureSessionState(ownerSessionId);
      let changed = false;
      for (const [k, v] of Object.entries(patch)) {
        if (st[k] !== v) {
          st[k] = v;
          changed = true;
        }
      }
      if (changed) notifySession(ownerSessionId);
    };

    const mainState = { selectedId: '', tab: 'graph', seekToken: null };
    const mainListeners = new Set();
    const getMainState = () => ({ ...mainState });
    const notifyMain = () => { for (const fn of mainListeners) fn(); };
    const subscribeMain = (fn) => { mainListeners.add(fn); return () => mainListeners.delete(fn); };
    const updateMainState = (patch) => {
      let changed = false;
      for (const [k, v] of Object.entries(patch)) {
        if (mainState[k] !== v) {
          mainState[k] = v;
          changed = true;
        }
      }
      if (changed) notifyMain();
    };

    // 右侧副页打开请求状态机
    let pendingRightOpen = null;
    let pendingFallbackTimer = null;

    const clearPendingRightOpen = () => {
      pendingRightOpen = null;
      if (pendingFallbackTimer) {
        clearTimeout(pendingFallbackTimer);
        pendingFallbackTimer = null;
      }
    };

    const getOpenTabsForSession = (mountedSession) => {
      try {
        const list = side.openTabs?.getSnapshot?.();
        if (Array.isArray(list)) {
          return mountedSession ? list.filter((t) => t.sessionId === mountedSession) : list;
        }
      } catch { /* ignore */ }
      try {
        const act = side.active?.();
        if (act) return [{ tabId: act.id, id: act.id, kind: act.kind, sessionId: mountedSession }];
      } catch { /* ignore */ }
      return [];
    };

    const resolveSessionIdForTab = (tabId) => {
      if (!tabId) return '';
      try {
        const list = side.openTabs?.getSnapshot?.();
        if (Array.isArray(list)) {
          const hit = list.find((t) => (t.tabId || t.id) === tabId);
          if (hit && hit.sessionId) return hit.sessionId;
        }
      } catch { /* ignore */ }
      return '';
    };

    const closeRightSwarmTabs = () => {
      const mountedSession = side.mounted?.getSnapshot?.();
      const idsToClose = new Set();
      try {
        const act = side.active?.();
        if (isOurTab(act)) {
          const aid = getTabId(act);
          if (aid) idsToClose.add(aid);
        }
      } catch { /* ignore */ }
      const openList = getOpenTabsForSession(mountedSession);
      for (const t of openList) {
        if (isOurTab(t)) {
          const tid = getTabId(t);
          if (tid) idsToClose.add(tid);
        }
      }
      for (const tid of idsToClose) {
        try {
          if (typeof side.close === 'function') {
            side.close(tid);
          } else if (mountedSession && typeof side.closeIn === 'function') {
            side.closeIn(mountedSession, tid);
          }
        } catch {
          if (mountedSession && typeof side.closeIn === 'function') {
            try { side.closeIn(mountedSession, tid); } catch { /* ignore */ }
          }
        }
      }
    };

    const openOrFocusRightTab = (mountedSession, routeTab) => {
      if (!mountedSession) return false;
      autoOpenedSessions.add(mountedSession);
      if (isValidInnerTab(routeTab)) {
        updateSessionState(mountedSession, { tab: routeTab });
      }
      let existing = null;
      try {
        const act = side.active?.();
        if (isOurTab(act)) existing = act;
      } catch { /* ignore */ }
      if (!existing) {
        existing = getOpenTabsForSession(mountedSession).find((t) => isOurTab(t)) || null;
      }
      if (existing) {
        const tid = getTabId(existing);
        try {
          if (typeof side.isExpanded === 'function' && !side.isExpanded()) side.toggleExpanded?.();
          if (tid && typeof side.focus === 'function') side.focus(tid);
          return true;
        } catch { /* fall through to openTab */ }
      }
      try {
        const tabParam = isValidInnerTab(routeTab) ? routeTab : ensureSessionState(mountedSession).tab;
        side.openTab(RIGHT_TAB_KIND, { params: { tab: tabParam, sessionId: mountedSession } });
        if (typeof side.isExpanded === 'function' && !side.isExpanded()) {
          try { side.toggleExpanded?.(); } catch { /* ignore */ }
        }
        return true;
      } catch {
        return false;
      }
    };

    // Swarm 会话自动展开其专属右侧工作台（每会话最多自动展开一次，不与用户手动关闭/折叠对抗；仅当 openTab 成功时才标记已自动展开）
    const autoOpenSwarmSidebar = (sessionId, opts = {}) => {
      const forceReveal = Boolean(opts && opts.forceReveal);
      if (!sessionId) return false;
      if (getActivePanelId() !== null) return false;
      if (side.mounted?.getSnapshot?.() !== sessionId) return false;
      if (!forceReveal && autoOpenedSessions.has(sessionId)) return false;

      ensureSessionState(sessionId);

      // 若该会话已有我们的工作台标签：被动打开时尊重用户当前折叠状态；用户显式切换预设到 swarm 时展开并聚焦
      let existing = null;
      try {
        const act = side.active?.();
        if (isOurTab(act)) existing = act;
      } catch { /* ignore */ }
      if (!existing) {
        existing = getOpenTabsForSession(sessionId).find((t) => isOurTab(t)) || null;
      }
      if (existing) {
        if (forceReveal) {
          try {
            if (typeof side.isExpanded === 'function' && !side.isExpanded()) side.toggleExpanded?.();
            const tid = getTabId(existing);
            if (tid && typeof side.focus === 'function') side.focus(tid);
          } catch { /* ignore */ }
        }
        autoOpenedSessions.add(sessionId);
        return true;
      }

      try {
        const tabParam = ensureSessionState(sessionId).tab || 'graph';
        side.openTab(RIGHT_TAB_KIND, { params: { tab: tabParam, sessionId } });
        if (typeof side.isExpanded === 'function' && !side.isExpanded()) {
          try { side.toggleExpanded?.(); } catch { /* ignore */ }
        }
        // 仅在 openTab 成功且确实存在或展开后才记录，避免静默失败锁死后续自动展开
        const openedTab = getOpenTabsForSession(sessionId).find((t) => isOurTab(t)) || (isOurTab(side.active?.()) ? side.active() : null);
        const expandedNow = typeof side.isExpanded === 'function' ? side.isExpanded() : true;
        if (openedTab || expandedNow) {
          autoOpenedSessions.add(sessionId);
        }
        return true;
      } catch {
        return false;
      }
    };

    // 仅收起当前会话的 Swarm 停靠栏，保留标签及内部视图。浮窗或其他可见工具不动。
    const collapseSwarmSidebar = (sessionId) => {
      try {
        if (!side.isExpanded?.()) return;
        const active = side.active?.();
        if (!isOurTab(active)) return;
        // active() 也可能指向浮窗。commandTarget(null) 返回当前停靠格。
        const dock = side.commandTarget?.(null);
        if (dock && (dock.sessionId !== sessionId || dock.tabId !== getTabId(active))) return;
        if (getOpenTabsForSession(sessionId).some((t) =>
          !isOurTab(t) && side.isShowingIn?.(sessionId, getTabId(t)))) return;
        side.toggleExpanded?.();
      } catch { /* 会话面已卸载 */ }
    };

    let autoOpenDisposed = false;
    const syncSwarmSidebar = () => {
      if (autoOpenDisposed) return;
      if (getActivePanelId() !== null) return;
      const mountedSession = side.mounted?.getSnapshot?.();
      if (!mountedSession) return;

      const clientPreset = readClientSessionPreset(mountedSession);
      const prevPreset = lastPresetBySession.get(mountedSession) || null;
      if (clientPreset) {
        lastPresetBySession.set(mountedSession, clientPreset);
        if (clientPreset !== 'swarm') {
          if (prevPreset === 'swarm') collapseSwarmSidebar(mountedSession);
          return;
        }

        const explicitToggleToSwarm = Boolean(prevPreset && prevPreset !== 'swarm');
        if (explicitToggleToSwarm) {
          // 用户在当前会话显式从非 Swarm 切换到 Swarm，允许本次重新展开右侧工作台
          autoOpenedSessions.delete(mountedSession);
          autoOpenSwarmSidebar(mountedSession, { forceReveal: true });
        } else if (!autoOpenedSessions.has(mountedSession)) {
          autoOpenSwarmSidebar(mountedSession);
        }
        return;
      }

      // 仅在首次获得预设前探测。刷新时临时缺失的投影不能推翻用户已确认的选择。
      if (prevPreset || autoOpenedSessions.has(mountedSession) || probeInFlightFor === mountedSession || isDocumentHidden()) return;
      probeInFlightFor = mountedSession;
      deps.api.post('/api/dsh-swarm/sessions', { limit: 30, preferredId: mountedSession })
        .then((data) => {
          if (probeInFlightFor === mountedSession) probeInFlightFor = '';
          if (autoOpenDisposed || getActivePanelId() !== null) return;
          // 请求发出后，客户端可能已经收到新的预设。已确认的选择优先于探测结果。
          if (side.mounted?.getSnapshot?.() !== mountedSession || lastPresetBySession.has(mountedSession)
            || readClientSessionPreset(mountedSession) || autoOpenedSessions.has(mountedSession)) return;
          const rows = Array.isArray(data) ? data : [];
          const row = rows.find((r) => r.id === mountedSession);
          const isTeam = row?.agentPreset ? row.agentPreset === 'swarm' : row?.childCount > 0 || row?.hasTeamTasks;
          if (!isTeam) return;
          autoOpenSwarmSidebar(mountedSession);
          // 兼容无预设的旧团队记录。仅记住成功展开的工作台，便于随后切回标准模式。
          if (autoOpenedSessions.has(mountedSession)) lastPresetBySession.set(mountedSession, 'swarm');
        })
        .catch(() => {
          if (probeInFlightFor === mountedSession) probeInFlightFor = '';
        });
    };

    const flushPendingRightOpen = () => {
      if (!pendingRightOpen) return;
      const activePanelId = getActivePanelId();
      if (activePanelId === PANEL_DOCK_KEY) return;
      if (activePanelId != null) {
        clearPendingRightOpen();
        return;
      }
      const mountedSession = side.mounted?.getSnapshot?.();
      if (mountedSession) {
        // 如果正在等待跳转到目标会话（uiWorkspace.openSession），等到 mounted === targetSessionId 再打开（或超时兜底）
        if (pendingRightOpen.waitForTarget && pendingRightOpen.targetSessionId && mountedSession !== pendingRightOpen.targetSessionId) {
          if (!pendingFallbackTimer) {
            pendingFallbackTimer = setTimeout(() => {
              pendingFallbackTimer = null;
              if (!pendingRightOpen) return;
              pendingRightOpen.waitForTarget = false;
              flushPendingRightOpen();
            }, 250);
          }
          return;
        }
        const req = pendingRightOpen;
        clearPendingRightOpen();
        const ok = openOrFocusRightTab(mountedSession, req.routeTab);
        if (!ok) {
          if (req.targetSessionId) updateMainState({ selectedId: req.targetSessionId });
          layout.selectPanel(MAIN_PAGE_KEY);
        }
        return;
      }
      // 无挂载会话时，短暂等待后回退到主工作区
      if (!pendingFallbackTimer) {
        pendingFallbackTimer = setTimeout(() => {
          pendingFallbackTimer = null;
          if (!pendingRightOpen) return;
          if (getActivePanelId() != null) {
            clearPendingRightOpen();
            return;
          }
          const mountedNow = side.mounted?.getSnapshot?.();
          if (mountedNow) {
            pendingRightOpen.waitForTarget = false;
            flushPendingRightOpen();
            return;
          }
          const req = pendingRightOpen;
          clearPendingRightOpen();
          if (req.targetSessionId) updateMainState({ selectedId: req.targetSessionId });
          try { layout.selectPanel(MAIN_PAGE_KEY); } catch { /* ignore */ }
        }, 180);
      }
    };

    const requestRightWorkbench = (targetSessionId, routeTab) => {
      const ws = scope.get?.('uiWorkspace') || ctx.get?.('uiWorkspace');
      const curSession = getCurrentSessionKey();
      const needSwitchSession = Boolean(targetSessionId && curSession !== targetSessionId && typeof ws?.openSession === 'function');
      if (targetSessionId && isValidInnerTab(routeTab)) {
        updateSessionState(targetSessionId, { tab: routeTab });
      }
      pendingRightOpen = {
        targetSessionId: targetSessionId || '',
        routeTab: isValidInnerTab(routeTab) ? routeTab : 'graph',
        waitForTarget: needSwitchSession,
      };

      if (getActivePanelId() != null) {
        try { layout.selectPanel(null); } catch { /* ignore */ }
      }
      if (needSwitchSession) {
        try { ws.openSession(targetSessionId); } catch { pendingRightOpen.waitForTarget = false; }
      }
      flushPendingRightOpen();
      if (pendingRightOpen && typeof side.mounted?.subscribe !== 'function') {
        Promise.resolve().then(() => {
          if (pendingRightOpen) pendingRightOpen.waitForTarget = false;
          flushPendingRightOpen();
        });
      }
    };

    // 右侧副页 ↔ 主工作区 位置切换（互不破坏其他会话的独立状态）
    const moveToMain = (toMain, fromSessionId, fromTab) => {
      if (toMain) {
        clearPendingRightOpen();
        const patch = {};
        if (fromSessionId) patch.selectedId = fromSessionId;
        if (isValidInnerTab(fromTab)) patch.tab = fromTab;
        patch.seekToken = null;
        updateMainState(patch);
        // 必须先关闭当前会话右侧副页里的 Swarm 标签，再切到主工作区
        closeRightSwarmTabs();
        try { layout.selectPanel(MAIN_PAGE_KEY); } catch { /* ignore */ }
      } else {
        requestRightWorkbench(fromSessionId || mainState.selectedId, fromTab || mainState.tab);
      }
    };

    // 订阅 surface 变化与 sessions.list
    scope.effect(() => {
      autoOpenDisposed = false;
      const unsubs = [];
      const onSurfaceChange = () => {
        flushPendingRightOpen();
        syncSwarmSidebar();
      };
      if (typeof side.mounted?.subscribe === 'function') {
        unsubs.push(side.mounted.subscribe(onSurfaceChange));
      }
      if (typeof layout.panelInfo?.subscribe === 'function') {
        unsubs.push(layout.panelInfo.subscribe(onSurfaceChange));
      }
      try {
        const curStore = (scope.get?.('uiSession') || ctx.get?.('uiSession'))?.adapter?.current;
        if (typeof curStore?.subscribe === 'function') {
          unsubs.push(curStore.subscribe(syncSwarmSidebar));
        }
      } catch { /* ignore */ }
      if (typeof scope.inject !== 'function') {
        try {
          const sessionsSvc = liveSessionsSvc || scope.get?.('sessions') || ctx.get?.('sessions');
          if (sessionsSvc) liveSessionsSvc = sessionsSvc;
          if (typeof sessionsSvc?.list?.subscribe === 'function') {
            unsubs.push(sessionsSvc.list.subscribe(() => {
              notifyPresetListeners();
              syncSwarmSidebar();
            }));
          }
        } catch { /* ignore */ }
      }
      syncSwarmSidebar();
      return () => {
        autoOpenDisposed = true;
        probeInFlightFor = '';
        clearPendingRightOpen();
        for (const u of unsubs) {
          try { if (typeof u === 'function') u(); } catch { /* ignore */ }
        }
      };
    }, 'dsh-swarm: dock transition & preset subscriptions');

    if (typeof scope.inject === 'function') {
      scope.inject(['sessions'], (sScope) => {
        sScope.effect(() => {
          const sessionsSvc = sScope.sessions || sScope.get?.('sessions') || null;
          liveSessionsSvc = sessionsSvc;
          const unsub = sessionsSvc?.list?.subscribe?.(() => {
            notifyPresetListeners();
            syncSwarmSidebar();
          });
          notifyPresetListeners();
          syncSwarmSidebar();
          return () => {
            if (liveSessionsSvc === sessionsSvc) liveSessionsSvc = null;
            try { if (typeof unsub === 'function') unsub(); } catch { /* ignore */ }
          };
        }, 'dsh-swarm: sessions preset watcher');
      });
    }

    // 监听当前挂载会话与主面板，用于严格控制后台 keepMounted 标签零轮询
    function useSurfaceState() {
      const read = () => ({
        mountedSessionId: side.mounted?.getSnapshot?.() || '',
        activePanelId: getActivePanelId(),
      });
      const [surf, setSurf] = useState(read);
      useEffect(() => {
        const update = () => {
          const next = read();
          setSurf((prev) => (prev.mountedSessionId === next.mountedSessionId && prev.activePanelId === next.activePanelId ? prev : next));
        };
        update();
        const unsubs = [];
        if (typeof side.mounted?.subscribe === 'function') unsubs.push(side.mounted.subscribe(update));
        if (typeof layout.panelInfo?.subscribe === 'function') unsubs.push(layout.panelInfo.subscribe(update));
        return () => {
          for (const u of unsubs) {
            try { if (typeof u === 'function') u(); } catch { /* ignore */ }
          }
        };
      }, []);
      return surf;
    }

    function useClientPreset(sessionId) {
      const [preset, setPreset] = useState(() => readClientSessionPreset(sessionId));
      useEffect(() => {
        const update = () => setPreset(readClientSessionPreset(sessionId));
        update();
        presetListeners.add(update);
        return () => { presetListeners.delete(update); };
      }, [sessionId]);
      return preset;
    }

    function useIsDark() {
      const [isDark, setIsDark] = useState(readIsDarkTheme);
      useEffect(() => {
        const update = () => setIsDark(readIsDarkTheme());
        update();
        let offTheme = null;
        try {
          if (typeof ctx.on === 'function') offTheme = ctx.on('theme/change', update);
        } catch { /* ignore */ }
        let mo = null;
        try {
          if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined' && document.body) {
            mo = new MutationObserver(update);
            mo.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme', 'data-theme', 'class'] });
          }
        } catch { /* ignore */ }
        return () => {
          try { if (typeof offTheme === 'function') offTheme(); } catch { /* ignore */ }
          try { if (mo) mo.disconnect(); } catch { /* ignore */ }
        };
      }, []);
      return isDark;
    }

    // 仅在需要多会话列表（主工作区或非 Swarm 右侧栏）时轮询 /api/dsh-swarm/sessions
    function useSessionList(enabled, preferredSessionId) {
      const [sessions, setSessions] = useState([]);
      const [loading, setLoading] = useState(Boolean(enabled));
      const [error, setError] = useState(null);
      const mountedRef = useRef(true);

      useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
      }, []);

      const load = useCallback(async () => {
        if (!mountedRef.current) return;
        const pref = preferredSessionId || getCurrentSessionKey();
        try {
          const payload = { limit: 120 };
          if (pref) payload.preferredId = pref;
          const data = await deps.api.post('/api/dsh-swarm/sessions', payload);
          if (!mountedRef.current) return;
          const rows = Array.isArray(data) ? data : [];
          setSessions(rows);
          setError(null);
          setLoading(false);
        } catch (err) {
          if (!mountedRef.current) return;
          setError(String(err?.message || err));
          setLoading(false);
        }
      }, [preferredSessionId]);

      useEffect(() => {
        if (!enabled) return undefined;
        let cancelled = false;
        const safeLoad = () => {
          if (cancelled || isDocumentHidden()) return;
          load();
        };
        if (!isDocumentHidden()) load();
        const timer = setInterval(safeLoad, 10000);
        const onVis = () => { if (!cancelled && !isDocumentHidden()) load(); };
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVis);
        }
        return () => {
          cancelled = true;
          clearInterval(timer);
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVis);
          }
        };
      }, [enabled, load]);

      return { sessions, loading, error, reload: load };
    }

    function useSwarmSnapshot(sessionId, enabled) {
      const [snapshot, setSnapshot] = useState(null);
      const [error, setError] = useState(null);
      const [loading, setLoading] = useState(Boolean(sessionId));
      const sigRef = useRef('');
      const sessionRef = useRef(sessionId);

      useEffect(() => {
        if (sessionRef.current !== sessionId) {
          sessionRef.current = sessionId;
          sigRef.current = '';
          setSnapshot(null);
          setError(null);
        }
        if (!sessionId || !enabled) {
          if (!sessionId) setLoading(false);
          return undefined;
        }
        let cancelled = false;
        let timer = null;
        setLoading((prev) => (sigRef.current ? prev : true));

        const scheduleNext = () => {
          if (cancelled || isDocumentHidden()) return;
          timer = setTimeout(tick, 2200);
        };

        const tick = async () => {
          if (cancelled || isDocumentHidden()) return;
          try {
            const data = await deps.api.post('/api/dsh-swarm/snapshot', { rootId: sessionId });
            if (cancelled) return;
            const sig = makeSnapshotSignature(data);
            if (sig !== sigRef.current) {
              sigRef.current = sig;
              setSnapshot(data);
            }
            setError(null);
            setLoading(false);
          } catch (err) {
            if (cancelled) return;
            setError(String(err?.message || err));
            setLoading(false);
          } finally {
            scheduleNext();
          }
        };

        const onVis = () => {
          if (cancelled) return;
          if (isDocumentHidden()) {
            if (timer) { clearTimeout(timer); timer = null; }
          } else {
            if (timer) { clearTimeout(timer); timer = null; }
            tick();
          }
        };

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVis);
        }
        if (!isDocumentHidden()) tick();

        return () => {
          cancelled = true;
          if (timer) clearTimeout(timer);
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVis);
          }
        };
      }, [sessionId, enabled]);

      const reloadNow = useCallback(async () => {
        if (!sessionId) return;
        try {
          const data = await deps.api.post('/api/dsh-swarm/snapshot', { rootId: sessionId });
          const sig = makeSnapshotSignature(data);
          if (sig !== sigRef.current) {
            sigRef.current = sig;
            setSnapshot(data);
          }
          setError(null);
        } catch (err) {
          setError(String(err?.message || err));
        }
      }, [sessionId]);

      return { snapshot, error, loading, reloadNow };
    }

    function WorkbenchBody(props) {
      const compact = Boolean(props.compact);
      const inMain = Boolean(props.inMain);
      const ownerSessionId = inMain ? '' : String(props.ownerSessionId || '');
      const isVisible = props.isVisible !== false;
      const isDark = useIsDark();

      // 主工作区使用独立 mainState；右侧副页严格使用该 ownerSessionId 自己的隔离 state
      const [localState, setLocalState] = useState(() => (inMain ? getMainState() : getSessionState(ownerSessionId)));
      useEffect(() => {
        setLocalState(inMain ? getMainState() : getSessionState(ownerSessionId));
        return inMain
          ? subscribeMain(() => setLocalState(getMainState()))
          : subscribeSession(ownerSessionId, () => setLocalState(getSessionState(ownerSessionId)));
      }, [inMain, ownerSessionId]);

      const clientPreset = useClientPreset(ownerSessionId);
      const lockedToOwner = !inMain && Boolean(ownerSessionId);
      // 仅主工作区或非 Swarm 右侧栏需要拉取会话列表；已绑定到 Swarm 所属会话的右侧栏直接拉取自身快照即可
      const ownerKnownSwarm = lockedToOwner && clientPreset === 'swarm';
      const needList = isVisible && (inMain || !ownerKnownSwarm);
      const { sessions, loading: listLoading, error: listError, reload: reloadList } = useSessionList(needList, ownerSessionId || undefined);

      // 判断 ownerSessionId 本身是否是 Swarm/团队会话
      const ownerRow = useMemo(() => {
        if (!ownerSessionId) return null;
        return sessions.find((s) => s.id === ownerSessionId) || null;
      }, [sessions, ownerSessionId]);
      const ownerIsSwarmOrTeam = Boolean(
        ownerKnownSwarm
        || (ownerRow && (ownerRow.agentPreset === 'swarm' || ownerRow.childCount > 0 || ownerRow.hasTeamTasks))
      );

      // 主工作区初始无选中时，默认选最佳 Swarm 会话（不影响任何右侧副页标签）
      useEffect(() => {
        if (!inMain || !isVisible || localState.selectedId || sessions.length === 0) return;
        const cur = getCurrentSessionKey();
        const curRow = cur ? sessions.find((r) => r.id === cur) : null;
        const curIsTeam = Boolean(curRow && (curRow.agentPreset === 'swarm' || curRow.childCount > 0 || curRow.hasTeamTasks));
        const best = sessions.find((r) => r.agentPreset === 'swarm')
          || sessions.find((r) => r.childCount > 0 || r.hasTeamTasks)
          || sessions[0]
          || null;
        const chosen = curIsTeam ? cur : (best ? best.id : '');
        if (chosen) updateMainState({ selectedId: chosen, seekToken: null });
      }, [inMain, isVisible, localState.selectedId, sessions]);

      // 计算当前渲染的目标会话 ID：
      // - 右侧副页：若所属会话是 Swarm/团队会话，严格锁定为 ownerSessionId；否则默认 ownerSessionId（或该标签页独享的 manualOverrideId）
      // - 主工作区：使用全局 mainState.selectedId
      const effectiveSessionId = inMain
        ? (localState.selectedId || '')
        : (ownerIsSwarmOrTeam ? ownerSessionId : (localState.manualOverrideId || ownerSessionId));

      const { snapshot, error, loading, reloadNow } = useSwarmSnapshot(effectiveSessionId, isVisible);

      // 若 snapshot 证实当前 ownerSessionId 已有团队活动/Swarm 预设，且之前用户选了本地临时覆盖，切回锁定 ownerSessionId
      const snapshotConfirmsOwnerSwarm = Boolean(
        lockedToOwner
        && snapshot
        && snapshot.rootId === ownerSessionId
        && (snapshot.agentPreset === 'swarm' || (snapshot.members && snapshot.members.length > 1) || (snapshot.tasks && snapshot.tasks.length > 0))
      );
      const isStrictlyBound = lockedToOwner && (ownerIsSwarmOrTeam || snapshotConfirmsOwnerSwarm);

      const tab = localState.tab || 'graph';
      const setTab = (nextTab) => {
        if (!isValidInnerTab(nextTab)) return;
        if (inMain) updateMainState({ tab: nextTab });
        else updateSessionState(ownerSessionId, { tab: nextTab });
      };

      const jumpToGraph = (seq) => {
        if (seq == null) return;
        const token = { seq: Number(seq), token: ++seekSeqCounter };
        if (inMain) updateMainState({ tab: 'graph', seekToken: token });
        else updateSessionState(ownerSessionId, { tab: 'graph', seekToken: token });
      };

      const evCount = snapshot?.events?.length || 0;
      const memCount = Math.max(0, (snapshot?.members?.length || 0) - 1);

      const options = useMemo(() => {
        const pool = sessions.filter((s) => s.childCount > 0 || s.agentPreset === 'swarm' || s.hasTeamTasks);
        const list = pool.length > 0 ? pool : sessions;
        if (effectiveSessionId && !list.some((s) => s.id === effectiveSessionId)) {
          const cur = sessions.find((s) => s.id === effectiveSessionId);
          if (cur) return [cur, ...list];
        }
        return list;
      }, [sessions, effectiveSessionId]);

      const pageBg = isDark ? '#101218' : 'var(--dsw-alias-bg-base, #ffffff)';
      const headerBg = isDark ? '#14171f' : 'var(--dsw-alias-bg-layer-1, #ffffff)';
      const emptyBg = isDark ? '#0b0d11' : 'var(--dsw-alias-bg-layer-1, #f8fafc)';
      const borderCol = isDark ? 'rgba(255,255,255,0.08)' : 'var(--dsw-alias-border-l1, rgba(0,0,0,0.09))';
      const textMain = isDark ? '#e5e7eb' : 'var(--dsw-alias-label-primary, #111827)';
      const textSub = isDark ? '#9ca3af' : 'var(--dsw-alias-label-secondary, #6b7280)';
      const errorText = isDark ? '#fca5a5' : '#b91c1c';

      const renderBody = () => {
        if (!effectiveSessionId) {
          return h('div', {
            style: {
              padding: '30px 24px',
              color: listError ? errorText : textSub,
              fontSize: 13,
              background: emptyBg,
              border: `1px solid ${borderCol}`,
              borderRadius: 12,
            },
          }, listError
            ? `${translate('sessionsError')}${listError}`
            : (listLoading ? translate('findingSessions') : translate('noSessions')));
        }
        if (!snapshot) {
          return h('div', {
            style: {
              padding: '26px 24px',
              color: error ? errorText : textSub,
              fontSize: 13,
              background: emptyBg,
              border: `1px solid ${borderCol}`,
              borderRadius: 12,
            },
          }, error
            ? `${translate('snapshotError')}${error}`
            : (loading ? translate('loadingSnapshot') : translate('noActivity')));
        }
        const rootKey = snapshot.rootId || effectiveSessionId;
        const common = {
          key: rootKey,
          rootId: rootKey,
          snapshot,
          compact,
          isDark,
          openSession: openSessionInChat,
          onOpenSession: openSessionInChat,
        };
        if (tab === 'overview') return h(Panels.OverviewPanel, common);
        if (tab === 'board') return h(Panels.BoardPanel, { ...common, onJumpToGraph: jumpToGraph });
        if (tab === 'members') return h(Panels.MembersPanel, common);
        return h(GraphView, { ...common, isVisible, seekToken: localState.seekToken });
      };

      const innerTabs = [
        { id: 'graph', label: translate('tabGraph') },
        { id: 'overview', label: translate('tabOverview') },
        { id: 'board', label: `${translate('tabBoard')}${evCount ? ` ${evCount}` : ''}` },
        { id: 'members', label: `${translate('tabMembers')}${memCount ? ` ${memCount}` : ''}` },
      ];

      const hasSelection = Boolean(effectiveSessionId);
      const boundTitle = snapshot?.title || ownerRow?.title || (effectiveSessionId ? effectiveSessionId.slice(0, 22) : '');

      return h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          minHeight: 0,
          background: pageBg,
          color: textMain,
          fontFamily: 'inherit',
          overflow: 'hidden',
        },
      },
        // 品牌头
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: compact ? '12px 14px 8px' : '14px 20px 8px',
            background: headerBg,
          },
        },
          h('span', {
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 28,
              height: 28,
              borderRadius: 7,
              background: 'rgba(245,158,11,0.14)',
            },
          }, PeopleBrandIcon(React, { size: 20, color: GOLD })),
          h('span', { style: { fontWeight: 600, fontSize: 14, letterSpacing: 0.2 } }, translate('globalTitle')),
          h('button', {
            type: 'button',
            onClick: () => moveToMain(!inMain, effectiveSessionId, tab),
            style: {
              marginLeft: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              border: 'none',
              background: 'transparent',
              color: textSub,
              fontSize: 12,
              cursor: 'pointer',
              padding: '4px 6px',
              borderRadius: 6,
              fontFamily: 'inherit',
            },
            onMouseEnter: (e) => { e.currentTarget.style.color = textMain; },
            onMouseLeave: (e) => { e.currentTarget.style.color = textSub; },
          },
            DockSwitchIcon(React, { inMain }),
            h('span', null, inMain ? translate('openInSidebar') : translate('moveToMain')),
          ),
        ),
        // 内部页签栏
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: compact ? 4 : 8,
            padding: compact ? '4px 12px 10px' : '4px 18px 10px',
            background: headerBg,
            borderBottom: `1px solid ${borderCol}`,
            overflowX: 'auto',
            flexShrink: 0,
          },
        },
          innerTabs.map((it) => {
            const active = tab === it.id;
            return h('button', {
              key: it.id,
              type: 'button',
              onClick: () => setTab(it.id),
              style: {
                border: 'none',
                background: active ? (isDark ? 'rgba(96,165,250,0.14)' : 'rgba(59,130,246,0.1)') : 'transparent',
                color: active ? (isDark ? '#93c5fd' : '#1d4ed8') : textSub,
                borderRadius: 7,
                padding: compact ? '5px 10px' : '6px 13px',
                fontSize: compact ? 12 : 12.5,
                fontWeight: active ? 600 : 500,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                fontFamily: 'inherit',
              },
            }, it.label);
          }),
        ),
        // 会话状态/切换条：
        // - 右侧副页绑定到 Swarm 会话时：展示锁定当前会话条（严格 1:1，不与其他会话串台）
        // - 主工作区（或非 Swarm 会话右侧栏）：展示下拉选择器
        h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: compact ? '8px 12px' : '10px 18px',
            background: pageBg,
            flexShrink: 0,
            flexWrap: compact ? 'wrap' : 'nowrap',
          },
        },
          isStrictlyBound
            ? h('div', {
              'data-bound-session': ownerSessionId,
              title: `${boundTitle} (${ownerSessionId})`,
              style: {
                flex: '1 1 180px',
                minWidth: 0,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                background: isDark ? '#0b0d12' : 'var(--dsw-alias-bg-layer-1, #f8fafc)',
                border: `1px solid ${borderCol}`,
                borderRadius: 8,
                padding: '6px 10px',
                fontSize: 12.5,
              },
            },
              h('span', {
                style: {
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 5,
                  background: 'rgba(167,139,250,0.16)',
                  color: isDark ? '#c4b5fd' : '#6d28d9',
                  flexShrink: 0,
                },
              }, translate('currentSessionBadge')),
              h('span', {
                style: {
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  color: textMain,
                  fontWeight: 500,
                },
              }, boundTitle),
              memCount > 0
                ? h('span', { style: { marginLeft: 'auto', fontSize: 11.5, color: textSub, flexShrink: 0 } }, `${memCount} ${translate('membersUnit')}`)
                : null,
            )
            : h('select', {
              value: effectiveSessionId,
              onChange: (e) => {
                const nextId = e.target.value;
                if (inMain) {
                  updateMainState({ selectedId: nextId, seekToken: null });
                } else {
                  updateSessionState(ownerSessionId, { manualOverrideId: nextId, seekToken: null });
                }
              },
              style: {
                flex: '1 1 220px',
                minWidth: 0,
                background: isDark ? '#0b0d12' : 'var(--dsw-alias-bg-layer-1, #fff)',
                color: textMain,
                border: `1px solid ${borderCol}`,
                borderRadius: 8,
                padding: '6px 10px',
                fontSize: 12.5,
                fontFamily: 'inherit',
              },
            },
              effectiveSessionId === '' ? h('option', { value: '' }, translate('selectPlaceholder')) : null,
              options.map((s) => h('option', { key: s.id, value: s.id },
                `${s.agentPreset === 'swarm' ? '[Swarm] ' : ''}${s.title || s.id.slice(0, 20)} · ${s.childCount} ${translate('membersUnit')}`,
              )),
            ),
          h('button', {
            type: 'button',
            onClick: () => { if (needList) reloadList(); reloadNow(); },
            title: translate('refreshTitle'),
            style: {
              background: 'transparent',
              border: `1px solid ${borderCol}`,
              color: textSub,
              borderRadius: 8,
              padding: '5px 10px',
              fontSize: 12,
              cursor: 'pointer',
            },
          }, translate('refresh')),
          !isStrictlyBound
            ? h('button', {
              type: 'button',
              disabled: !hasSelection,
              onClick: () => { if (hasSelection) openSessionInChat(effectiveSessionId); },
              title: translate('openChatTitle'),
              style: {
                background: 'transparent',
                border: `1px solid ${borderCol}`,
                color: textSub,
                borderRadius: 8,
                padding: '5px 10px',
                fontSize: 12,
                cursor: hasSelection ? 'pointer' : 'not-allowed',
                opacity: hasSelection ? 1 : 0.45,
              },
            }, translate('openChat'))
            : null,
        ),
        // 内容区
        h('div', {
          style: {
            flex: 1,
            minHeight: 0,
            overflowY: tab === 'board' ? 'hidden' : 'auto',
            padding: compact ? '0 10px 12px' : '0 16px 16px',
            background: pageBg,
          },
        }, renderBody()),
      );
    }

    // 左侧栏 Swarm 图标对应的主区桥接组件：挂载首帧立即请求打开右侧副页并交回主区，绝不卡死
    function MainDockBridge() {
      React.useLayoutEffect(() => {
        requestRightWorkbench();
      }, []);
      return null;
    }

    // 右侧副页 Tab 注册：每个会话实例严格绑定自己的 ownerSessionId，后台保活时暂停轮询
    scope.effect(() => {
      if (typeof tabsApi.register !== 'function') return undefined;
      const dType = tabsApi.register({
        id: RIGHT_TAB_ID,
        kind: RIGHT_TAB_KIND,
        title: () => translate('tabTitle'),
        keepMounted: true,
        guide: [{
          id: 'swarm-workbench-guide',
          order: 35,
          title: () => translate('guideTitle'),
          description: () => translate('guideDesc'),
        }],
      });
      const dBody = slots.inject('sidebar.right.pane.tab', () =>
        slots.register({ name: 'sidebar.right.pane.tab', key: RIGHT_TAB_ID }, function RightWorkbenchTab(tabProps) {
          const tabInfo = typeof tabProps?.useTabInfo === 'function' ? tabProps.useTabInfo() : null;
          const surface = useSurfaceState();

          // 严格锁定该右侧标签所属的 ownerSessionId（优先级：navigation.params.sessionId > tab/sidebar.sessionId > openTabs[tabId].sessionId > 首次挂载时 mountedSession）
          const tabId = tabInfo?.tab?.id || '';
          const paramSessionId = tabInfo?.tab?.navigation?.params?.sessionId || '';
          const directSessionId = tabInfo?.tab?.sessionId || tabInfo?.sidebar?.sessionId || tabInfo?.sessionId || '';
          const openTabsSessionId = tabId ? resolveSessionIdForTab(tabId) : '';
          const mountOwnerRef = useRef('');
          if (!mountOwnerRef.current) {
            mountOwnerRef.current = paramSessionId || directSessionId || openTabsSessionId || surface.mountedSessionId || getCurrentSessionKey();
          }
          const ownerSessionId = paramSessionId || directSessionId || openTabsSessionId || mountOwnerRef.current;

          const tabVisible = tabInfo?.tab ? Boolean(tabInfo.tab.visible) : true;
          const isActiveForOwner = Boolean(
            tabVisible
            && surface.activePanelId === null
            && (!ownerSessionId || !surface.mountedSessionId || surface.mountedSessionId === ownerSessionId)
          );

          const navTab = tabInfo?.tab?.navigation?.params?.tab;
          const navRev = tabInfo?.tab?.navigation?.revision;
          const lastNavRef = useRef(null);
          useEffect(() => {
            const key = navTab ? `${navTab}:${navRev ?? ''}` : null;
            if (key && key !== lastNavRef.current) {
              lastNavRef.current = key;
              if (isValidInnerTab(navTab) && ownerSessionId) {
                updateSessionState(ownerSessionId, { tab: navTab });
              }
            }
          }, [navTab, navRev, ownerSessionId]);

          return h('div', {
            style: {
              width: '100%',
              height: '100%',
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            },
          }, h(WorkbenchBody, { compact: true, inMain: false, ownerSessionId, isVisible: isActiveForOwner }));
        }),
      );
      return () => {
        try { if (typeof dBody === 'function') dBody(); } catch { /* ignore */ }
        try { if (typeof dType === 'function') dType(); } catch { /* ignore */ }
      };
    }, 'dsh-swarm: right sidebar workbench tab');

    // 主区两个页面：1) 左侧栏图标对应的跳转桥 2) 「转到主工作区」后的全局多会话大屏页面
    scope.effect(() => {
      const d1 = slots.inject('main', () => slots.register({ name: 'main', key: PANEL_DOCK_KEY }, MainDockBridge));
      const d2 = slots.inject('main', () =>
        slots.register({ name: 'main', key: MAIN_PAGE_KEY }, function MainWorkbenchPage() {
          return h('div', {
            style: {
              width: '100%',
              height: '100%',
              paddingTop: 'var(--dsh-frame-top-clearance, 0px)',
              boxSizing: 'border-box',
            },
          }, h(WorkbenchBody, { compact: false, inMain: true, isVisible: true }));
        }),
      );
      return () => {
        try { if (typeof d1 === 'function') d1(); } catch { /* ignore */ }
        try { if (typeof d2 === 'function') d2(); } catch { /* ignore */ }
      };
    }, 'dsh-swarm: main pages');

    // 左侧栏 Swarm 图标
    scope.effect(() => {
      const dIcon = slots.inject('sidebar.panellist', () =>
        slots.register({
          name: 'sidebar.panellist',
          id: PANEL_DOCK_KEY,
          order: 21,
          label: () => translate('sidebarLabel'),
        }, (iconProps) => PeopleBrandIcon(React, {
          size: typeof iconProps?.size === 'number' ? iconProps.size : 20,
          className: iconProps?.className,
          style: iconProps?.style,
        })),
      );
      return () => {
        try { if (typeof dIcon === 'function') dIcon(); } catch { /* ignore */ }
      };
    }, 'dsh-swarm: sidebar icon');
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['layout', 'sidebarRight', 'sidebarRightTabs'], wireWorkbench);
  } else {
    wireWorkbench(ctx);
  }
}

exports.inject = ['slots'];
exports.apply = apply;
