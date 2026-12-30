// Host 插件入口（随包 @local/dsh-swarm/plugin-host 挂载在 Host 层）
// 全部逻辑按会话 / Agent 身份精确生效：
// - 带 `swarmRole:` 首行简报的标签只由本包识别（Swarm 模式 Coordinator 派活写入），非 Swarm 会话绝不命中。
// - 角色提示词在 Host 层全局注册 section，但 `text(context)` 仅当 `context.session` 识别出 swarmRole 时才返回文本（空文本会被引擎自动丢弃）。
// - 工具硬约束走 Host 层 `tools/pre-execute`（`{ global: true }`），只对带 swarmRole 的子会话生效。

import crypto from 'node:crypto';
import os from 'node:os';
import fsSync from 'node:fs';
import path from 'node:path';
import { ROLES, ROLE_PERSONA } from './roles.js';
import { onBoardWrite, postBoardMessage } from './swarm-board.mjs';
import { DEFAULT_WORKTREES_DIR } from './swarm-worktree.mjs';

export const name = 'local-dsh-swarm-plugin-host';

export const COORDINATOR_GUARD_ORDER = 60;
export const RESUME_RECOVERY_ORDER = 62;
export const COORDINATOR_GUARD_TEXT = `## Swarm 模式首轮强制派工守卫（优先级高于全局极简/懒惰偏好）

你当前处于用户主动开启的 **Swarm 模式**，你的身份是 **Coordinator（总指挥）**，不是单兵执行者。
- **规则优先级**：本段与 \`deployment:persona-prefix\` 中的 Swarm 派工纪律**严格高于**任何全局极简/省事/少抽象偏好（如 \`ponytail\` 等只约束代码不写过度抽象，**绝不能**成为跳过 Swarm 派工或“避免团队开销”的理由）。
- **禁止单兵包办**：不仅限于写代码——**多源资料调研、本地知识库/历史会话与公网联合检索、基准数据对比、方案/文档编写、系统排障、代码实现、全量测试与核验**，一律拆分并派给 \`worker\` / \`verifier\` 子智能体并行执行。
- **首轮强制派工（Turn-1 Dispatch）**：只要任务涉及 ≥2 个信息源、维度、模块或交付物（或预计需要 ≥3 次搜索/读取工具调用），**必须在第 1 轮立刻调用 \`team_task_create\` + 并行 \`subagent\` 派出 2～4 名带 \`swarmRole: worker\`（按需配 \`verifier\`）的成员**，然后结束本轮等待回执；最多允许 1 次极简侦察确认目录，**严禁自己先跑一轮多维搜索/读文件再决定是否拉人**。
- **唯一例外**：仅当请求是纯单步闲聊/概念问答（≤2 次只读工具调用、无需跨源综合与产物交付）时，才可直接单兵回答。`;

const ROLE_TAG_LINE_RE = /^swarmRole:[ \t]*(worker|verifier|monitor)\b/i;
const AGENT_MSG_PREFIX_RE = /^(?:Agent\s+[^\n:]+?\s+sent a message:|Team message from\s+[^\n:]+?:)\s*/i;
const IGNORED_SOURCE_KINDS = new Set([
  'agent-instructions',
  'runtime-context',
  'skill-catalog',
  'working-directory',
  'user-approval',
  'system-prompt',
]);

function parseRoleFromBrief(rawText) {
  const stripped = String(rawText || '').replace(AGENT_MSG_PREFIX_RE, '');
  const firstLine = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean) || '';
  const m = firstLine.match(ROLE_TAG_LINE_RE);
  return m ? m[1].toLowerCase() : '';
}

function titleFromAny(t) {
  if (typeof t === 'string') return t.trim();
  if (t && typeof t === 'object') {
    if (typeof t.title === 'string') return t.title.trim();
    if (t.title && typeof t.title.title === 'string') return t.title.title.trim();
  }
  return '';
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function messageText(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  return textOfContent(data.content ?? data.message?.content ?? '');
}

function readSessionEventsSync(session) {
  if (!session) return [];
  try {
    if (typeof session.snapshotEvents === 'function') return session.snapshotEvents();
  } catch { /* fallback */ }
  return Array.isArray(session.log) ? session.log : (Array.isArray(session.events) ? session.events : []);
}

function isChildSession(session) {
  const h = session?.header || {};
  return h.origin === 'subagent' || (Boolean(h.parentSession) && Number(h.delegationDepth || 0) >= 1);
}

function inspectFirstBrief(session) {
  if (!session || !isChildSession(session)) return { found: true, role: '' };
  const events = readSessionEventsSync(session);
  for (const ev of events) {
    if (!ev) continue;
    if (ev.type === 'user/message') {
      const d = ev.data || {};
      const srcKind = d.source?.kind ?? d.message?.source?.kind;
      if (srcKind && IGNORED_SOURCE_KINDS.has(srcKind)) continue;
      const text = messageText(d);
      if (!text.trim()) continue;
      if (srcKind !== 'agent-message' && text.trimStart().startsWith('<system-reminder')) continue;
      return { found: true, role: parseRoleFromBrief(text) };
    }
    if (ev.type === 'agent/inbox/spliced' && Array.isArray(ev.data?.inserted)) {
      for (const ins of ev.data.inserted) {
        const srcKind = ins?.source?.kind ?? ins?.message?.source?.kind;
        if (srcKind && IGNORED_SOURCE_KINDS.has(srcKind)) continue;
        const text = textOfContent(ins?.content ?? ins?.message?.content ?? (typeof ins === 'string' ? ins : ''));
        if (!text.trim()) continue;
        if (srcKind !== 'agent-message' && text.trimStart().startsWith('<system-reminder')) continue;
        return { found: true, role: parseRoleFromBrief(text) };
      }
    }
  }
  return { found: false, role: '' };
}

export function detectRoleForSession(session) {
  if (!session || !isChildSession(session)) return '';
  return inspectFirstBrief(session).role;
}

function getAllowedTmpPrefixes() {
  const raw = os.tmpdir().replace(/\/+$/, '');
  const prefixes = new Set();
  if (raw) {
    prefixes.add(raw);
    try {
      const real = fsSync.realpathSync(raw).replace(/\/+$/, '');
      if (real) prefixes.add(real);
    } catch { /* ignore */ }
    if (raw.startsWith('/var/')) prefixes.add('/private' + raw);
    else if (raw.startsWith('/private/var/')) prefixes.add(raw.slice('/private'.length));
  }
  return [...prefixes];
}

function isOutsideRel(rel) {
  return !rel || rel === '.' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
}

const VERIFIER_TEST_FILE_RE = /^(check[A-Za-z0-9_.-]*|test[A-Za-z0-9_.-]*|.*[_.-]test)\.(swift|py|mjs|cjs|js|ts|tsx|sh)$/i;
const VERIFIER_QA_DOC_FILE_RE = /^(GATES\.md|gates\.md|验收报告.*\.md|verification[-_].*\.md|.*-audit-report\.md|.*-verification\.md|QA[-_].*\.md|ACCEPTANCE[-_].*\.md|AUDIT[-_].*\.md)$/i;
const VERIFIER_QA_DIR_RE = /^(?:qa|.+?-qa|qa-.+)$/i;
const VERIFIER_PROD_SUBDIR_RE = /^(?:src|lib|app|pkg|cmd|sources|components|services|server|client)$/i;

function isAllowedTestOrQaInParts(parts) {
  const base = parts[parts.length - 1] || '';
  if (parts.some((seg) => /^(tests?|__tests__|checks?|test-results)$/i.test(seg))) return true;
  if (VERIFIER_TEST_FILE_RE.test(base)) return true;
  if (VERIFIER_QA_DOC_FILE_RE.test(base)) return true;
  const dirs = parts.slice(0, -1);
  if (dirs.some((seg) => VERIFIER_QA_DIR_RE.test(seg)) && !dirs.some((seg) => VERIFIER_PROD_SUBDIR_RE.test(seg))) {
    if (/\.(?:md|markdown|txt)$/i.test(base)) return true;
  }
  return false;
}

function isVerifierAllowedPath(filePath, cwd) {
  if (typeof filePath !== 'string' || filePath.trim() === '') return false;
  const baseCwd = path.resolve(cwd || process.cwd());
  const abs = path.resolve(baseCwd, filePath);
  for (const tmpPrefix of getAllowedTmpPrefixes()) {
    if (abs.startsWith(tmpPrefix + path.sep)) return true;
  }
  if (/^\/(private\/)?tmp\/swarm[-_/]/.test(abs)) return true;

  // 即使 verifier 检视 ~/.dsh/storages/dsh-swarm-worktrees/... 下的文件，也严禁写入非测试/非 QA 报告文件
  const worktreesRoot = path.resolve(DEFAULT_WORKTREES_DIR);
  const wtRel = path.relative(worktreesRoot, abs);
  if (!isOutsideRel(wtRel)) {
    const wtParts = wtRel.split(path.sep).filter(Boolean);
    if (!isAllowedTestOrQaInParts(wtParts)) return false;
  }

  let rel = path.relative(baseCwd, abs);
  if (isOutsideRel(rel)) {
    try {
      const realCwd = fsSync.realpathSync(baseCwd);
      const realRel = path.relative(realCwd, abs);
      if (!isOutsideRel(realRel)) {
        rel = realRel;
      } else {
        return false;
      }
    } catch {
      return false;
    }
  }
  if (isOutsideRel(rel)) return false;

  const parts = rel.split(path.sep).filter(Boolean);
  return isAllowedTestOrQaInParts(parts);
}

function extractPatchPaths(args) {
  const out = [];
  for (const key of ['file_path', 'filePath', 'path', 'filename', 'old_path', 'new_path', 'destination', 'target_path']) {
    if (typeof args?.[key] === 'string' && args[key].trim()) out.push(args[key].trim());
  }
  const patchText = typeof args?.input === 'string' ? args.input
    : typeof args?.patch === 'string' ? args.patch
      : typeof args?.diff === 'string' ? args.diff : '';
  if (patchText) {
    for (const line of patchText.split(/\r?\n/)) {
      const m = line.match(/^\*\*\*\s+(?:(?:Add|Update|Delete)\s+File|Move\s+to):\s+(.+)$/);
      if (m) out.push(m[1].trim());
      const m2 = line.match(/^(?:---|\+\+\+)\s+(?:a\/|b\/)?(\S+)/);
      if (m2 && m2[1] !== '/dev/null') out.push(m2[1].trim());
    }
  }
  return out;
}

function hasExplicitTeamMode(session) {
  const evs = readSessionEventsSync(session);
  const inherited = Number(session?.inheritedEventCount || 0);
  for (const ev of evs) {
    if (ev?.type === 'team/mode' && (typeof ev.seq !== 'number' || ev.seq >= inherited)) {
      return true;
    }
  }
  return false;
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

export function apply(ctx, config = {}) {
  const teamDefaultEnabled = config?.teamDefaultEnabled !== false;
  const watchdogEnabled = config?.watchdogEnabled !== false;
  const stallThresholdMs = Math.max(50, Number(config?.stallThresholdMs) || 240_000);
  const watchdogIntervalMs = Math.max(20, Number(config?.watchdogIntervalMs) || 30_000);
  const maxStallNudges = Math.max(0, Number(config?.maxStallNudges ?? 2));
  const boardBaseDir = config?.boardBaseDir;
  let snapshotModPromise = null;
  const loadBuildSnapshot = () => {
    if (!snapshotModPromise) {
      snapshotModPromise = import(new URL('./host-data.mjs?rev=' + Date.now(), import.meta.url).href);
    }
    return snapshotModPromise.then((m) => m.buildSnapshot);
  };

  // Host 侧零 Token 防死锁 Watchdog 状态（仅追踪本 Host 生命周期内观察到真实活跃事件的根会话，绝不误唤醒历史/冷打开会话）
  const treeActivity = new Map(); // rootId -> { lastActivityAt, nudges, lastNudgeAt, inFlight }
  const statusTrackedAgents = new WeakSet();

  function rootIdOfSession(session) {
    if (!session) return '';
    if (isChildSession(session)) {
      return session.header?.parentSession || '';
    }
    return session.id || session.header?.id || '';
  }

  function isWatchdogEvent(ev) {
    if (!ev || typeof ev !== 'object') return false;
    const d = ev.data || {};
    if (d.source?.kind === 'swarm-watchdog' || d.message?.source?.kind === 'swarm-watchdog') return true;
    if (ev.type === 'agent/inbox/spliced') {
      const list = Array.isArray(d.messages) ? d.messages : (Array.isArray(d.inserted) ? d.inserted : []);
      if (list.length > 0 && list.every((m) => (m?.source?.kind ?? m?.message?.source?.kind) === 'swarm-watchdog')) {
        return true;
      }
    }
    return false;
  }

  function touchTreeActivity(rootId, { resetNudges = true } = {}) {
    if (!rootId) return;
    const now = Date.now();
    const cur = treeActivity.get(rootId) || { lastActivityAt: now, nudges: 0, lastNudgeAt: 0, inFlight: false };
    cur.lastActivityAt = now;
    if (resetNudges) cur.nudges = 0;
    treeActivity.set(rootId, cur);
  }

  function attachStatusTracker(agent) {
    if (!agent || typeof agent !== 'object' || statusTrackedAgents.has(agent)) return;
    if (typeof agent.ctx?.on !== 'function') return;
    statusTrackedAgents.add(agent);
    const register = () => agent.ctx.on('agent/status', (payload) => {
      try {
        const status = payload?.status ?? agent.status;
        const rootId = rootIdOfSession(agent.session);
        if (!rootId) return;
        if (status === 'running') {
          touchTreeActivity(rootId, { resetNudges: true });
        } else if (treeActivity.has(rootId)) {
          touchTreeActivity(rootId, { resetNudges: false });
        }
      } catch { /* ignore */ }
    });
    try {
      if (typeof agent.ctx.effect === 'function') agent.ctx.effect(register, 'swarm: watchdog agent status');
      else register();
    } catch { /* ignore */ }
  }

  ctx.effect(() => onBoardWrite((entry) => {
    if (!entry?.rootId || entry.fromName === 'watchdog') return;
    touchTreeActivity(entry.rootId, { resetNudges: true });
  }), 'swarm: watchdog board listener');

  ctx.on('agent/status', (payload) => {
    try {
      const ag = payload?.agent;
      if (!ag?.session) return;
      const status = payload?.status ?? ag.status;
      const rootId = rootIdOfSession(ag.session);
      if (!rootId) return;
      if (status === 'running') {
        touchTreeActivity(rootId, { resetNudges: true });
      } else if (treeActivity.has(rootId)) {
        touchTreeActivity(rootId, { resetNudges: false });
      }
    } catch { /* ignore */ }
  });

  // 重启恢复守卫缓存（dsh-system-prompt 的 text(context) 为同步调用，因此异步扫描子会话状态并缓存于此）
  // rootId -> { resumed: boolean, descendants: Map<childId, { id, name, stopReason, lastTime }>, refreshedAt: number, refreshing: boolean }
  const resumeRecoveryCache = new Map();

  function getOrCreateRecoveryEntry(rootId) {
    let entry = resumeRecoveryCache.get(rootId);
    if (!entry) {
      entry = { resumed: false, descendants: new Map(), refreshedAt: 0, refreshing: false };
      resumeRecoveryCache.set(rootId, entry);
    }
    return entry;
  }

  function lastTurnEndReasonOf(events) {
    if (!Array.isArray(events)) return { stopReason: '', lastTime: 0 };
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev?.type === 'turn/end') {
        const kind = ev.data?.reason?.kind || ev.data?.stopReason || '';
        return { stopReason: String(kind), lastTime: typeof ev.time === 'number' ? ev.time : 0 };
      }
    }
    return { stopReason: '', lastTime: 0 };
  }

  async function refreshResumeRecovery(rootAgent, { markResumed = false } = {}) {
    const session = rootAgent?.session;
    if (!session || isChildSession(session)) return;
    const rootId = rootAgent.id || session.id || session.header?.id;
    if (!rootId) return;
    const entry = getOrCreateRecoveryEntry(rootId);
    if (markResumed) entry.resumed = true;
    if (entry.refreshing) return;
    entry.refreshing = true;
    try {
      const subSvc = ctx.get('subagents');
      const sq = ctx.get('sessionQuery');
      let descList = [];
      if (subSvc && typeof subSvc.listDescendants === 'function') {
        try {
          const raw = await subSvc.listDescendants(rootId);
          if (Array.isArray(raw)) descList = raw;
        } catch { /* ignore */ }
      }
      if (descList.length === 0) {
        for (const ev of readSessionEventsSync(session)) {
          if (ev?.type === 'subagent/catalog' && ev.data?.childId) {
            descList.push({
              id: ev.data.childId,
              name: ev.data.name || ev.data.label || ev.data.childId.slice(0, 8),
              mode: 'continuable',
            });
          }
        }
      }
      const nextMap = new Map();
      await mapWithConcurrency(descList.slice(0, 32), 6, async (item) => {
        if (!item || item.kind === 'diagnostic' || !item.id) return;
        const cid = item.id;
        const cname = item.path || item.name || item.label || cid.slice(0, 8);
        let stopReason = entry.descendants.get(cid)?.stopReason || '';
        let lastTime = entry.descendants.get(cid)?.lastTime || 0;
        const liveChildSess = ctx.get('sessions')?.get?.(cid);
        if (liveChildSess) {
          const parsed = lastTurnEndReasonOf(readSessionEventsSync(liveChildSess));
          if (parsed.stopReason) {
            stopReason = parsed.stopReason;
            lastTime = parsed.lastTime;
          }
        } else if (sq && typeof sq.readSession === 'function') {
          try {
            const snap = await sq.readSession(cid);
            const parsed = lastTurnEndReasonOf(snap?.events);
            if (parsed.stopReason) {
              stopReason = parsed.stopReason;
              lastTime = parsed.lastTime;
            }
          } catch { /* ignore */ }
        }
        nextMap.set(cid, { id: cid, name: cname, stopReason, lastTime });
      });
      entry.descendants = nextMap;
      entry.refreshedAt = Date.now();
    } finally {
      entry.refreshing = false;
    }
  }

  function buildResumeRecoveryText(session, agent) {
    if (!session || isChildSession(session)) return '';
    if (activePresetOf(session, agent) !== 'swarm') return '';
    const rootId = agent?.id || session.id || session.header?.id;
    if (!rootId) return '';

    const agentsSvc = ctx.get('agents');
    const rootAgent = agent || agentsSvc?.get?.(rootId);
    const teamsSvc = ctx.get('agentTeams');
    const isRunning = (cid) => {
      try {
        return agentsSvc?.get?.(cid)?.status === 'running';
      } catch {
        return false;
      }
    };

    const tasks = (rootAgent && teamsSvc && typeof teamsSvc.listTasks === 'function')
      ? (teamsSvc.listTasks(rootAgent) || [])
      : [];
    const completedIds = new Set(tasks.filter((t) => t?.status === 'completed').map((t) => t.id));
    const inProgressChildTasks = tasks.filter(
      (t) => t && t.status === 'in_progress' && t.ownerId && t.ownerId !== rootId && !isRunning(t.ownerId),
    );
    const unblockedPending = tasks.filter((t) => {
      if (!t || t.status !== 'pending') return false;
      const blockers = Array.isArray(t.blockedBy) ? t.blockedBy : [];
      return blockers.every((b) => completedIds.has(b));
    });

    const entry = resumeRecoveryCache.get(rootId);
    const inactiveMembers = new Map(); // childId -> { name, stopReason, tasks: [] }

    for (const t of inProgressChildTasks) {
      const cid = t.ownerId;
      const cachedDesc = entry?.descendants?.get?.(cid);
      const item = inactiveMembers.get(cid) || {
        name: t.ownerName || cachedDesc?.name || cid.slice(0, 8),
        stopReason: cachedDesc?.stopReason || '',
        tasks: [],
      };
      item.tasks.push(`${t.id}「${t.subject || ''}」`);
      inactiveMembers.set(cid, item);
    }

    if (entry?.descendants) {
      for (const desc of entry.descendants.values()) {
        if (desc.stopReason !== 'interrupted' && desc.stopReason !== 'aborted') continue;
        if (isRunning(desc.id)) continue;
        const item = inactiveMembers.get(desc.id) || {
          name: desc.name,
          stopReason: desc.stopReason,
          tasks: [],
        };
        if (!item.stopReason) item.stopReason = desc.stopReason;
        inactiveMembers.set(desc.id, item);
      }
    }

    if (inactiveMembers.size === 0) return '';

    const memberLines = [...inactiveMembers.values()].map((m) => {
      const reasonPart = m.stopReason ? `，上次中断原因: ${m.stopReason}` : '';
      const taskPart = m.tasks.length ? `，未完成任务: ${m.tasks.join('、')}` : '';
      return `- \`${m.name}\`（\`[inactive]\`${reasonPart}${taskPart}）`;
    });
    const pendingLine = unblockedPending.length > 0
      ? `\n- 另有 ${unblockedPending.length} 项已就绪待认领任务：${unblockedPending.slice(0, 5).map((t) => `${t.id}「${t.subject || ''}」`).join('、')}`
      : '';

    return [
      '## Swarm 重启/中断恢复接续提醒（本轮必须先拉起未完成子成员）',
      'DSH 重启或中断后**不会自动恢复**正在运行的子智能体，下列成员目前均处于 `[inactive]` 静默状态：',
      ...memberLines,
      ...(pendingLine ? [pendingLine] : []),
      '',
      '**本轮强制恢复步骤**：',
      '1. 先调用 `list_agents` + `team_task_list` + `swarm_board_read({ limit: 20 })` 核对重启后的团队进度与最新板帖；',
      '2. 立即并行调用 `send_message`（或 `swarm_board_post` 带 `@成员名`）逐一唤醒上述所有未完成/被中断的 `[inactive]` 成员，让它们接续中断前的工作。',
    ].join('\n');
  }

  ctx.on('agent/disposed', (payload) => {
    try {
      const ag = payload?.agent || payload;
      if (ag?.session && !isChildSession(ag.session)) {
        const rid = ag.id || ag.session.id;
        treeActivity.delete(rid);
        resumeRecoveryCache.delete(rid);
      }
    } catch { /* ignore */ }
  });

  async function runWatchdogSweep() {
    if (!watchdogEnabled || maxStallNudges <= 0) return;
    const agentsSvc = ctx.get('agents');
    const subSvc = ctx.get('subagents');
    const teamsSvc = ctx.get('agentTeams');
    if (!agentsSvc || typeof agentsSvc.list !== 'function' || !teamsSvc || typeof teamsSvc.listTasks !== 'function') {
      return;
    }
    const list = agentsSvc.list();
    if (!Array.isArray(list)) return;

    const now = Date.now();
    for (const root of list) {
      try {
        if (!root?.session || isChildSession(root.session)) continue;
        if (activePresetOf(root.session, root) !== 'swarm') continue;
        if (root.status !== 'idle') continue;
        if (subSvc && typeof subSvc.capacityOf === 'function') {
          const cap = subSvc.capacityOf(root);
          if (cap && Number(cap.running || 0) > 0) continue;
        }

        const rootId = root.id || root.session.id;
        if (!rootId) continue;
        // 严禁在 sweep 内自动纳管未观察到本周期真实活跃事件的根会话，防止打开历史/废弃 Swarm 会话时触发非预期唤醒
        const st = treeActivity.get(rootId);
        if (!st || st.inFlight || st.nudges >= maxStallNudges) continue;

        const tasks = teamsSvc.listTasks(root);
        if (!Array.isArray(tasks) || tasks.length === 0) continue;
        const completedIds = new Set(tasks.filter((t) => t?.status === 'completed').map((t) => t.id));
        const actionable = tasks.filter((t) => {
          if (!t || t.status === 'completed' || t.status === 'deleted') return false;
          if (t.status === 'in_progress') return true;
          if (t.status === 'pending') {
            const blockers = Array.isArray(t.blockedBy) ? t.blockedBy : [];
            return blockers.every((b) => completedIds.has(b));
          }
          return false;
        });
        if (actionable.length === 0) continue;

        const refTime = Math.max(st.lastActivityAt || 0, st.lastNudgeAt || 0);
        if (now - refTime < stallThresholdMs) continue;

        st.inFlight = true;
        st.nudges += 1;
        st.lastNudgeAt = now;
        try {
          const idleSec = Math.round((now - refTime) / 1000);
          const summaryList = actionable
            .slice(0, 6)
            .map((t) => `${t.id}(${t.status}${t.ownerName ? `, owner=${t.ownerName}` : ''}): ${t.subject || ''}`)
            .join('；');
          const stallText = `[stall] @coordinator 团队全体已静默 ${idleSec}s，仍有 ${actionable.length} 项未完成可执行任务（${summaryList}）。请检查任务板与共享消息板（swarm_board_read），唤醒/重派阻塞成员或推进收尾（提醒 ${st.nudges}/${maxStallNudges}）。`;
          await postBoardMessage(
            rootId,
            {
              fromId: null,
              fromName: 'watchdog',
              role: 'monitor',
              channel: 'main',
              text: stallText,
              mentions: ['coordinator'],
              doneTag: false,
            },
            { baseDir: boardBaseDir },
          ).catch((err) => {
            ctx.logger?.warn?.('[dsh-swarm] watchdog board post failed:', err?.message || err);
          });
          if (typeof root.followup === 'function') {
            await Promise.resolve(root.followup({
              id: crypto.randomUUID(),
              role: 'user',
              content: [{ type: 'text', text: `[Swarm Watchdog] ${stallText}` }],
              source: { kind: 'swarm-watchdog' },
            }));
          }
        } finally {
          st.inFlight = false;
        }
      } catch (err) {
        ctx.logger?.warn?.('[dsh-swarm] watchdog check error:', err?.message || err);
      }
    }
  }

  if (watchdogEnabled) {
    ctx.effect(() => {
      const timer = setInterval(() => {
        runWatchdogSweep().catch((err) => {
          ctx.logger?.warn?.('[dsh-swarm] watchdog sweep failed:', err?.message || err);
        });
      }, watchdogIntervalMs);
      timer.unref?.();
      return () => clearInterval(timer);
    }, 'swarm: host stall watchdog');
  }

  // 会话角色缓存（首条简报检查完毕后即冻结正/负结果，避免重复扫描或被后续消息改写）
  const roleBySessionId = new Map();

  function cacheRole(sid, role) {
    if (!sid) return;
    if (roleBySessionId.size > 2000 && !roleBySessionId.has(sid)) {
      const firstKey = roleBySessionId.keys().next().value;
      if (firstKey !== undefined) roleBySessionId.delete(firstKey);
    }
    roleBySessionId.set(sid, role);
  }

  function roleOf(session) {
    if (!session) return '';
    if (!isChildSession(session)) return '';
    const sid = session.id || session.header?.id;
    if (!sid) return '';
    if (roleBySessionId.has(sid)) return roleBySessionId.get(sid);
    const res = inspectFirstBrief(session);
    if (res.found) {
      cacheRole(sid, res.role);
    }
    return res.role;
  }

  function activePresetOf(session, agent) {
    if (!session) return null;
    const evs = readSessionEventsSync(session);
    for (let i = evs.length - 1; i >= 0; i--) {
      const ev = evs[i];
      if (ev?.type === 'agent-preset/selected' && typeof ev.data?.agentPreset === 'string') {
        return ev.data.agentPreset;
      }
    }
    const presetsSvc = ctx.get('agentPresets');
    if (typeof presetsSvc?.presetForSession === 'function') {
      try {
        const p = presetsSvc.presetForSession(session);
        if (typeof p === 'string' && p) return p;
      } catch { /* fallback */ }
    }
    if (agent?.ctx && typeof presetsSvc?.composedPreset === 'function') {
      try {
        const c = presetsSvc.composedPreset(agent.ctx);
        if (typeof c === 'string' && c) return c;
      } catch { /* fallback */ }
    }
    return session.header?.agentPreset || null;
  }

  // 在子代理自身的 agent.ctx 上覆盖 deployment:persona-prefix（同 section 名覆盖继承的 Coordinator 人设）、
  // 显式屏蔽 swarm:coordinator-guard（防父级总指挥守卫泄露给子代理），并禁用递归委派工具。
  // 使用 WeakSet 按 agent 实例去重，避免冷恢复生成新 Agent（同 id、新 ctx）时漏绑或泄漏内存。
  const boundAgents = new WeakSet();

  function bindSwarmChildAgent(agent, role) {
    if (!agent || typeof agent !== 'object' || boundAgents.has(agent)) return;
    const session = agent.session;
    if (!session || !isChildSession(session)) return;
    const r = role || roleOf(session);
    if (!r || !ROLE_PERSONA[r]) return;
    boundAgents.add(agent);
    try {
      const order = typeof agent.ctx?.systemPrompt?.getSectionOrder === 'function'
        ? (agent.ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') ?? 0)
        : 0;
      agent.ctx.effect(() => agent.ctx.systemPrompt.section({
        name: 'deployment:persona-prefix',
        order,
        text: ROLE_PERSONA[r],
      }), 'swarm: child persona');
      agent.ctx.effect(() => agent.ctx.systemPrompt.section({
        name: 'swarm:coordinator-guard',
        order: COORDINATOR_GUARD_ORDER,
        text: '',
      }), 'swarm: suppress coordinator guard on child');
      agent.ctx.effect(() => agent.ctx.systemPrompt.section({
        name: 'swarm:resume-recovery',
        order: RESUME_RECOVERY_ORDER,
        text: '',
      }), 'swarm: suppress resume recovery on child');
    } catch (err) {
      ctx.logger?.warn?.('[dsh-swarm] 绑定子代理角色人设失败:', err?.message || err);
    }
    try {
      agent.ctx.effect(() => agent.ctx.tools.restrict({ deny: ['subagent', 'subagent_fork'] }), 'swarm: child tool restrict');
    } catch { /* 工具不存在或已受限时忽略 */ }
  }

  function maybeEnableTeam(agent, { source, fromPresetSwitch = false } = {}) {
    if (!teamDefaultEnabled) return;
    const session = agent?.session;
    const header = session?.header;
    if (!header || header.origin === 'subagent' || isChildSession(session)) return;
    if (!fromPresetSwitch && source !== undefined && source !== 'startup') return;
    if (hasExplicitTeamMode(session)) return;

    const isSwarmPreset = fromPresetSwitch || activePresetOf(session, agent) === 'swarm';
    const teamsSvc = ctx.get('agentTeams');
    if (isSwarmPreset && teamsSvc && typeof teamsSvc.setEnabled === 'function') {
      if (typeof teamsSvc.isEnabled !== 'function' || !teamsSvc.isEnabled(agent)) {
        Promise.resolve(teamsSvc.setEnabled(agent, true)).catch((err) => {
          ctx.logger?.warn?.('[dsh-swarm] setEnabled team failed:', err?.message || err);
        });
      }
    }
  }

  // 关键时机：
  // 1) 子会话首条 brief（agent/inbox/spliced 或 user/message）在首轮 assemble 之前到达，同步识别角色并绑定 agent.ctx。
  // 2) 空白根会话通过 agent-preset/selected 切到 swarm 时，自动启用 Agent Teams（尊重 teamDefaultEnabled 与显式 team/mode）。
  ctx.on('session/event', (session, ev) => {
    try {
      if (!session || !ev) return;
      if (!isWatchdogEvent(ev)) {
        const rid = rootIdOfSession(session);
        if (rid) touchTreeActivity(rid, { resetNudges: true });
      }
      if (isChildSession(session) && ev.type === 'turn/end') {
        const rid = rootIdOfSession(session);
        const cid = session.id || session.header?.id;
        if (rid && cid) {
          const entry = resumeRecoveryCache.get(rid);
          const desc = entry?.descendants?.get?.(cid);
          const reason = ev.data?.reason?.kind || ev.data?.stopReason || '';
          if (desc && reason) {
            desc.stopReason = String(reason);
            desc.lastTime = typeof ev.time === 'number' ? ev.time : Date.now();
          }
        }
      }
      if (!isChildSession(session) && (ev.type === 'user/message' || ev.type === 'agent/inbox/spliced')) {
        const rid = session.id || session.header?.id;
        const entry = rid ? resumeRecoveryCache.get(rid) : null;
        if (entry && (entry.resumed || entry.descendants.size > 0) && Date.now() - entry.refreshedAt > 5000) {
          const rootAg = ctx.get('agents')?.get?.(rid);
          if (rootAg) refreshResumeRecovery(rootAg).catch(() => {});
        }
      }
      if (ev.type === 'agent-preset/selected') {
        if (!isChildSession(session) && ev.data?.agentPreset === 'swarm') {
          const rootAgent = ctx.get('agents')?.get?.(session.id);
          if (rootAgent) maybeEnableTeam(rootAgent, { fromPresetSwitch: true });
        }
        return;
      }
      if (ev.type !== 'agent/inbox/spliced' && ev.type !== 'user/message') return;
      if (!isChildSession(session)) return;
      const sid = session.id || session.header?.id;
      if (!sid) return;
      if (roleBySessionId.has(sid)) {
        const cached = roleBySessionId.get(sid);
        if (cached) {
          const ag = ctx.get('agents')?.get?.(sid);
          if (ag) bindSwarmChildAgent(ag, cached);
        }
        return;
      }
      const res = inspectFirstBrief(session);
      if (res.found) {
        cacheRole(sid, res.role);
        if (res.role) {
          const agent = ctx.get('agents')?.get?.(sid);
          if (agent) bindSwarmChildAgent(agent, res.role);
        }
      }
    } catch { /* 忽略 */ }
  }, { global: true });

  ctx.on('agent/created', ({ agent, source }) => {
    try {
      const session = agent?.session;
      if (!session) return;
      attachStatusTracker(agent);
      if (isChildSession(session)) {
        const r = roleOf(session);
        if (r) bindSwarmChildAgent(agent, r);
      } else {
        maybeEnableTeam(agent, { source });
        const hasHistoryChildren = readSessionEventsSync(session).some(
          (e) => e?.type === 'subagent/catalog' || e?.type === 'team/task',
        );
        if ((source === 'resume' || hasHistoryChildren) && activePresetOf(session, agent) === 'swarm') {
          refreshResumeRecovery(agent, { markResumed: source === 'resume' }).catch(() => {});
        }
      }
    } catch { /* 忽略 */ }
  });

  // 1. 提示词注入：
  // - swarm:role（order: 55）：仅对识别出 swarmRole 的子会话返回角色宪法；
  // - swarm:coordinator-guard（order: 60，位于 ponytail order: 50 之后）：仅对根 Swarm 会话生效，切离 swarm 或在子会话中自动返回空串；
  // - swarm:resume-recovery（order: 62）：仅当根 Swarm 会话存在未完成/重启中断的 [inactive] 子成员时动态注入恢复指引，恢复后自动清空。
  ctx.inject(['systemPrompt'], (scope) => {
    scope.effect(() => scope.systemPrompt.section({
      name: 'swarm:role',
      order: 55,
      text: (context) => {
        const session = context?.session || context?.agent?.session;
        if (!session || !isChildSession(session)) return '';
        const r = roleOf(session);
        return r && ROLES[r] ? ROLES[r].trim() : '';
      },
      retirement: 'Swarm 成员角色规则已结束。',
    }), 'swarm: role constitution');

    scope.effect(() => scope.systemPrompt.section({
      name: 'swarm:coordinator-guard',
      order: COORDINATOR_GUARD_ORDER,
      text: (context) => {
        const session = context?.session || context?.agent?.session;
        if (!session || isChildSession(session)) return '';
        return activePresetOf(session, context?.agent) === 'swarm' ? COORDINATOR_GUARD_TEXT : '';
      },
      retirement: 'Swarm 总指挥首轮派工守卫已结束。',
    }), 'swarm: coordinator post-ponytail guard');

    scope.effect(() => scope.systemPrompt.section({
      name: 'swarm:resume-recovery',
      order: RESUME_RECOVERY_ORDER,
      text: (context) => {
        const session = context?.session || context?.agent?.session;
        return buildResumeRecoveryText(session, context?.agent);
      },
      retirement: 'Swarm 重启恢复提醒已完成。',
    }), 'swarm: post-restart resume recovery');
  });

  // 2. 工具层硬门控：子成员禁止 subagent 递归；monitor 禁止写文件；verifier 只允许写测试/临时文件
  ctx.on('tools/pre-execute', async (exec, next) => {
    try {
      const session = exec?.agent?.session;
      if (!session || !isChildSession(session)) return next();
      const role = roleOf(session);
      if (!role) return next();

      const toolName = exec.name || '';
      const args = exec.arguments || exec.args || {};

      if (toolName === 'subagent' || toolName === 'subagent_fork') {
        return { kind: 'deny', reason: '[Swarm 纪律] 子成员不再向下委派子智能体，请专注完成自己简报内的任务；需要支援时用 swarm_board_post（@coordinator）或 send_message（agent: "lead"）向总指挥报告。' };
      }

      if (toolName === 'swarm_worktree') {
        const action = args?.action;
        if (['create', 'merge', 'remove'].includes(action)) {
          return { kind: 'deny', reason: `[Swarm worktree 纪律] 仅总指挥（Coordinator）可执行 swarm_worktree "${action}"，子成员请勿创建/合并/删除 worktree。` };
        }
        if (action === 'enter' && (role === 'verifier' || role === 'monitor')) {
          return { kind: 'deny', reason: `[Swarm ${role} 只读纪律] 禁止进入可写 worktree，请使用 swarm_worktree({ action: "list" | "status" | "diff" }) 只读检视。` };
        }
      }

      if (role === 'monitor' && ['write', 'edit', 'apply_patch'].includes(toolName)) {
        return { kind: 'deny', reason: '[Swarm monitor 只读纪律] 巡检员只读任务板与状态、不修改文件，请用 send_message 提醒相关成员。' };
      }

      if (role === 'verifier' && ['write', 'edit', 'apply_patch'].includes(toolName)) {
        const paths = extractPatchPaths(args);
        if (paths.length === 0) {
          return { kind: 'deny', reason: '[Swarm verifier 铁律] 无法确认写入路径属于测试/临时文件，已拦截。请写入 $TMPDIR 临时目录或明确的测试文件（check*.swift / test_*.py / tests/ 等）。' };
        }
        let cwd = session.header?.cwd;
        const wdSvc = ctx.get('workingDirectory');
        if (wdSvc && typeof wdSvc.get === 'function') {
          try {
            const dynCwd = wdSvc.get(session);
            if (typeof dynCwd === 'string' && dynCwd.trim()) cwd = dynCwd;
          } catch { /* fallback to header.cwd */ }
        }
        const bad = paths.filter((p) => !isVerifierAllowedPath(p, cwd));
        if (bad.length > 0) {
          return {
            kind: 'deny',
            reason: `[Swarm verifier 铁律] 质检员禁止修改产品/业务代码（${bad.join(', ')}）。请将缺陷证据写入测试报告发回 "lead"，由原作者修改代码。`,
          };
        }
      }
    } catch {
      /* 忽略非预期异常，不阻断正常流程 */
    }
    return next();
  }, { global: true });

  // 3. 本地 HTTP 数据接口
  ctx.inject(['connection'], (scope) => {
    const conn = scope.get('connection');
    if (!conn?.fetch || typeof conn.fetch.register !== 'function') return;

    scope.effect(() => conn.fetch.register({
      path: '/api/dsh-swarm/snapshot',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (req) => {
        try {
          const sq = scope.get('sessionQuery');
          if (!sq || typeof sq.readSession !== 'function') {
            return Response.json({ ok: false, error: { code: 'swarm/service-unavailable', message: 'sessionQuery unavailable' } }, { status: 200 });
          }
          const body = await req.json().catch(() => ({}));
          let sid = typeof body?.rootId === 'string' && body.rootId ? body.rootId : body?.sessionId;
          if (typeof sid !== 'string' || !sid) {
            return Response.json({ ok: false, error: { code: 'bad-request', message: 'missing sessionId or rootId' } }, { status: 400 });
          }
          for (let hop = 0; hop < 8; hop++) {
            try {
              const snap = await sq.readSession(sid);
              const parent = snap?.session?.parentSession;
              if (snap?.session?.origin === 'subagent' && typeof parent === 'string' && parent && parent !== sid) {
                sid = parent;
              } else {
                break;
              }
            } catch {
              break;
            }
          }
          const fnBuild = await loadBuildSnapshot();
          const data = await fnBuild({ get: (k) => scope.get(k) }, sid, { fresh: body?.fresh === true });
          return Response.json({ ok: true, data }, { headers: { 'cache-control': 'no-store' } });
        } catch (err) {
          return Response.json({ ok: false, error: { code: 'swarm/snapshot-failed', message: String(err?.message || err) } }, { status: 200 });
        }
      },
    }), 'dsh-swarm: snapshot route');

    scope.effect(() => conn.fetch.register({
      path: '/api/dsh-swarm/sessions',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (req) => {
        try {
          const sq = scope.get('sessionQuery');
          if (!sq || typeof sq.listSessions !== 'function') {
            return Response.json({ ok: false, error: { code: 'swarm/service-unavailable', message: 'sessionQuery unavailable' } }, { status: 200 });
          }
          const body = await req.json().catch(() => ({}));
          const limit = Math.min(Math.max(Number(body?.limit) || 80, 1), 200);
          const preferredId = typeof body?.preferredId === 'string' && body.preferredId ? body.preferredId : null;
          const list = await sq.listSessions();
          const rows = Array.isArray(list) ? list : [];

          const sessionsSvc = scope.get('sessions');
          const presetsSvc = scope.get('agentPresets');
          const subSvc = scope.get('subagents');

          const normalized = rows.map((r) => {
            const h = r.header || r.session?.header || {};
            const id = h.id || r.id || r.sessionId;
            const title = titleFromAny(r.title || r.metadata?.title || r.sessionListMetadata?.title || r.listMetadata?.title || '');
            const createdAt = h.createdAt || r.createdAt || 0;
            let lastActive = r.lastPromptAt || r.updatedAt || r.metadata?.lastPromptAt || createdAt;
            let agentPreset = h.agentPreset || r.agentPreset || null;
            const origin = h.origin || r.origin || null;

            const liveSess = id && sessionsSvc?.get ? sessionsSvc.get(id) : undefined;
            if (liveSess) {
              try {
                const listMeta = typeof sq.getListMetadata === 'function' ? sq.getListMetadata(liveSess) : null;
                if (typeof listMeta?.lastPromptAt === 'number' && listMeta.lastPromptAt > lastActive) {
                  lastActive = listMeta.lastPromptAt;
                }
              } catch { /* ignore */ }
              try {
                const lp = typeof presetsSvc?.presetForSession === 'function' ? presetsSvc.presetForSession(liveSess) : null;
                if (typeof lp === 'string' && lp) agentPreset = lp;
              } catch { /* ignore */ }
            }
            return { id, title, createdAt, lastActive, agentPreset, origin };
          }).filter((r) => typeof r.id === 'string' && r.origin !== 'subagent');

          normalized.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
          const inspectCount = Math.min(Math.max(limit, 80), 200);
          const top = normalized.slice(0, inspectCount);
          if (preferredId && !top.some((r) => r.id === preferredId)) {
            const pref = normalized.find((r) => r.id === preferredId);
            if (pref) top.push(pref);
          }

          const titleMap = new Map();
          if (typeof sq.readTitleSnapshots === 'function' && top.length > 0) {
            try {
              const snaps = await sq.readTitleSnapshots(top.map((r) => r.id));
              if (Array.isArray(snaps)) {
                for (const item of snaps) {
                  if (item?.status === 'fulfilled' && item.sessionId) {
                    const t = titleFromAny(item.value?.title);
                    if (t) titleMap.set(item.sessionId, t);
                  }
                }
              }
            } catch { /* fallback below */ }
          }

          const inspectEvents = (evs, cur) => {
            if (!Array.isArray(evs) || evs.length === 0) return;
            const lastEv = evs[evs.length - 1];
            if (typeof lastEv?.time === 'number' && lastEv.time > cur.lastActive) {
              cur.lastActive = lastEv.time;
            }
            for (let i = evs.length - 1; i >= Math.max(0, evs.length - 4000); i--) {
              const ev = evs[i];
              if (!ev) continue;
              if (!cur.hasTeamTasks && ev.type === 'team/task') cur.hasTeamTasks = true;
              if (!cur.switchedPreset && ev.type === 'agent-preset/selected' && typeof ev.data?.agentPreset === 'string') {
                cur.switchedPreset = ev.data.agentPreset;
              }
              if (!cur.title && ev.type === 'session/title' && typeof ev.data?.title === 'string') {
                cur.title = ev.data.title.trim();
              }
              if (!cur.lastPromptAt && ev.type === 'user/message' && (ev.data?.source?.kind === 'user' || ev.data?.source?.kind === 'human')) {
                if (typeof ev.time === 'number') cur.lastPromptAt = ev.time;
              }
            }
            if (cur.lastPromptAt && cur.lastPromptAt > cur.lastActive) {
              cur.lastActive = cur.lastPromptAt;
            }
          };

          const decorated = await mapWithConcurrency(top, 8, async (r) => {
            const cur = {
              title: titleMap.get(r.id) || r.title || '',
              lastActive: r.lastActive || r.createdAt || 0,
              lastPromptAt: 0,
              agentPreset: r.agentPreset,
              switchedPreset: null,
              hasTeamTasks: false,
            };
            let childCount = 0;
            try {
              const children = subSvc && typeof subSvc.listDescendants === 'function'
                ? await subSvc.listDescendants(r.id).catch(() => [])
                : [];
              childCount = Array.isArray(children) ? children.length : 0;
            } catch { /* ignore */ }

            if (!cur.title && typeof sq.readTitle === 'function' && typeof sq.readTitleSnapshots !== 'function') {
              try {
                const t = titleFromAny(await sq.readTitle(r.id));
                if (t) cur.title = t;
              } catch { /* ignore */ }
            }

            let inspected = false;
            if (typeof sq.observeSession === 'function') {
              let lease = null;
              try {
                lease = await sq.observeSession(r.id);
                if (lease) {
                  inspected = true;
                  const projs = lease.projections;
                  if (projs && typeof projs === 'object') {
                    if (typeof projs.agentPreset === 'string' && projs.agentPreset) {
                      cur.agentPreset = projs.agentPreset;
                    }
                    const lp = projs.sessionListMetadata?.lastPromptAt;
                    if (typeof lp === 'number' && lp > cur.lastActive) {
                      cur.lastActive = lp;
                    }
                    if (Array.isArray(projs.agentTeam?.tasks) && projs.agentTeam.tasks.length > 0) {
                      cur.hasTeamTasks = true;
                    }
                  }
                  inspectEvents(lease.events, cur);
                }
              } catch { /* fallback to readSession */ } finally {
                try { lease?.[Symbol.dispose]?.(); } catch { /* ignore */ }
              }
            }

            if (!inspected && typeof sq.readSession === 'function') {
              try {
                const snap = await sq.readSession(r.id);
                if (snap?.session?.agentPreset && !cur.agentPreset) {
                  cur.agentPreset = snap.session.agentPreset;
                }
                inspectEvents(snap?.events, cur);
              } catch { /* ignore */ }
            }

            if (cur.switchedPreset) cur.agentPreset = cur.switchedPreset;
            const hasSwarmActivity = cur.agentPreset === 'swarm' || childCount > 0 || cur.hasTeamTasks;
            return {
              ...r,
              title: String(cur.title || ''),
              lastActive: cur.lastActive,
              agentPreset: cur.agentPreset,
              hasSwarmActivity,
              childCount,
              hasTeamTasks: cur.hasTeamTasks,
            };
          });

          decorated.sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0));
          const sliced = decorated.slice(0, limit);
          if (preferredId && !sliced.some((r) => r.id === preferredId)) {
            const pref = decorated.find((r) => r.id === preferredId);
            if (pref) sliced.push(pref);
          }
          return Response.json({ ok: true, data: sliced }, { headers: { 'cache-control': 'no-store' } });
        } catch (err) {
          return Response.json({ ok: false, error: { code: 'swarm/sessions-failed', message: String(err?.message || err) } }, { status: 200 });
        }
      },
    }), 'dsh-swarm: sessions route');
  });
}
