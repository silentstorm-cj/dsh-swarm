import { BOARD_RELAY_PREFIX, readBoard } from './swarm-board.mjs';
import { listWorktrees } from './swarm-worktree.mjs';

const CACHE_TTL_MS = 2000;
const MAX_TEXT = 12000;
const MAX_BRIEF = 12000;
const MSG_DEDUP_WINDOW_MS = 15000;
const RELAY_DEDUP_WINDOW_MS = 10 * 60 * 1000;
const NEGATIVE_QA_VERDICT_RE = /(?:^|[\s\n])(?:#{1,4}\s*)?(?:VERDICT\s*[:：]\s*FAIL\b|(?:验收结论|复审结论)\s*[:：]\s*[`*]*\s*(?:(?:rework|fail|unverified)\b|仍需修正|不通过))/im;

const cache = new Map();

const cut = (s, max) => (typeof s === 'string' ? s.slice(0, max) : '');
const squash = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const oneLine = (s, max) => cut(squash(s), max);
const norm = (s) => String(s || '').replace(/\s+/g, '');
const cleanName = (s) => String(s ?? '').replace(/^@+/, '').trim();

function hashId(prefix, key) {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return `${prefix}-${h.toString(36)}`;
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  }
  return {};
}

function contentBlocks(data) {
  if (!data || typeof data !== 'object') return [];
  const c = data.content ?? data.message?.content;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? c : [];
}

function textOf(data) {
  if (!data) return '';
  if (typeof data === 'string') return data;
  if (typeof data.content === 'string') return data.content;
  if (typeof data.message?.content === 'string') return data.message.content;
  return contentBlocks(data)
    .map((b) => {
      if (typeof b === 'string') return b;
      if (b && (b.type === 'text' || !b.type) && typeof b.text === 'string') return b.text;
      return '';
    })
    .join('');
}

const DELIVERY_GUIDANCE_START_RE = /^Your final answer is delivered automatically if your parent is still online\./i;
const DELIVERY_GUIDANCE_TAIL_RE = /\s*Your final answer is delivered automatically if your parent is still online\.[\s\S]*$/i;

function stripDeliveryGuidance(blocks) {
  return blocks
    .map((t) => String(t ?? ''))
    .filter((t) => !DELIVERY_GUIDANCE_START_RE.test(t.trim()))
    .map((t) => t.replace(DELIVERY_GUIDANCE_TAIL_RE, ''))
    .filter((t) => t.trim().length > 0);
}

function extractAgentMessage(data) {
  const texts = contentBlocks(data)
    .map((b) => {
      if (typeof b === 'string') return b;
      if (b && (b.type === 'text' || !b.type) && typeof b.text === 'string') return b.text;
      return null;
    })
    .filter((t) => t !== null);
  const reWhole = /^\s*(?:Agent\s+([^\n:]+?)\s+sent a message:|Team message from\s+([^\n:]+):)\s*$/;
  if (texts.length > 1) {
    const m = reWhole.exec(texts[0]);
    if (m) {
      return {
        text: stripDeliveryGuidance(texts.slice(1)).join('\n').trim(),
        senderName: (m[1] || m[2] || '').trim(),
      };
    }
  }
  const full = stripDeliveryGuidance(texts).join('\n');
  const m2 = /^\s*(?:Agent\s+([^\n:]+?)\s+sent a message:|Team message from\s+([^\n:]+):)\s*/.exec(full);
  if (m2) {
    return { text: full.slice(m2[0].length).trim(), senderName: (m2[1] || m2[2] || '').trim() };
  }
  return { text: full.trim(), senderName: '' };
}

function isSystemUserMessage(ev) {
  if (!ev || ev.type !== 'user/message') return true;
  const kind = ev.data?.source?.kind;
  if (kind === 'agent-instructions' || kind === 'working-directory' || kind === 'user-approval' || kind === 'swarm-watchdog') return true;
  const t = textOf(ev.data).trim();
  return !t || t.startsWith('<system-reminder');
}

function isHumanInput(ev) {
  if (isSystemUserMessage(ev)) return false;
  const kind = ev.data?.source?.kind;
  if (kind === 'agent-message') return false;
  return kind == null || kind === 'human' || kind === 'user';
}

function numVal(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') {
    for (const k of ['tokens', 'value', 'count', 'total']) {
      if (typeof v[k] === 'number' && Number.isFinite(v[k])) return v[k];
    }
  }
  return 0;
}

function usageTokens(u, depth = 0) {
  if (!u || typeof u !== 'object' || depth > 3) return null;
  const t = numVal(u.totalTokens ?? u.total_tokens ?? u.total);
  if (t > 0) return t;
  const i = numVal(u.inputTokens ?? u.input_tokens ?? u.input ?? u.promptTokens ?? u.prompt_tokens);
  const o = numVal(u.outputTokens ?? u.output_tokens ?? u.output ?? u.completionTokens ?? u.completion_tokens);
  const cr = numVal(
    u.cacheReadTokens ?? u.cache_read_tokens ?? u.cacheReadInputTokens ?? u.cache_read_input_tokens ?? u.cachedTokens ?? u.cached_tokens,
  );
  const cw = numVal(
    u.cacheWriteTokens ?? u.cache_write_tokens ?? u.cacheCreationInputTokens ?? u.cache_creation_input_tokens,
  );
  const sum = i + o + cr + cw;
  if (sum > 0) return sum;
  for (const v of Object.values(u)) {
    if (v && typeof v === 'object') {
      const sub = usageTokens(v, depth + 1);
      if (sub !== null) return sub;
    }
  }
  return null;
}

function modelOfEvent(ev) {
  const d = ev?.data;
  if (!d || typeof d !== 'object') return null;
  return (
    d.model ||
    d.message?.model ||
    d.request?.model ||
    d.message?.source?.model ||
    d.source?.model ||
    (ev.type === 'request/context' ? d.model : null) ||
    d.header?.config?.model ||
    null
  );
}

function describeTool(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const file = a.file_path || a.path || a.filename || '';
  switch (name) {
    case 'bash': {
      const cmd = oneLine(a.command || '', 72);
      return cmd ? cut(`执行命令：${cmd}`, 100) : '调用 bash';
    }
    case 'read':
      return oneLine(`读取文件 ${file}`, 100);
    case 'write':
      return oneLine(`写入文件 ${file}`, 100);
    case 'edit':
    case 'apply_patch':
      return oneLine(`修改文件 ${file || ''}`, 100);
    case 'send_message': {
      const to = a.agent ?? a.target ?? a.agent_id ?? '';
      return oneLine(`发消息给 ${to}：${squash(a.message || a.text || '')}`, 100);
    }
    case 'subagent':
      return oneLine(`派发子代理 ${a.name || a.description || ''}`, 100);
    case 'team_task_create':
      return oneLine(`创建任务「${a.subject || ''}」`, 100);
    case 'team_task_update':
      return oneLine(`更新任务 ${a.taskId || a.task_id || ''}（${a.action || ''}）`, 100);
    default: {
      const extra = a.description || a.query || a.subject || a.url || '';
      return oneLine(`调用 ${name}${extra ? `：${squash(String(extra))}` : ''}`, 100);
    }
  }
}

function isToolCallEvent(ev) {
  return ev?.type === 'tool/call' || ev?.type === 'tool/ptc-dispatch';
}

function callIdOf(ev) {
  return ev?.data?.callId || ev?.data?.subCallId || ev?.data?.message?.toolCallId || null;
}

function scopeGroupDir(writeScopes) {
  if (!Array.isArray(writeScopes)) return null;
  for (const raw of writeScopes) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const clean = raw.trim().replace(/^\.\//, '');
    const parts = clean.split('/').filter(Boolean);
    if (!parts.length) continue;
    const first = parts[0];
    if (first === '.' || first === '..') continue;
    if (parts.length === 1 && /\.[A-Za-z0-9]{1,8}$/.test(first)) continue;
    return first;
  }
  return null;
}

function titleFromAny(t) {
  if (typeof t === 'string') return t.trim();
  if (t && typeof t === 'object') {
    if (typeof t.title === 'string') return t.title.trim();
    if (t.title && typeof t.title.title === 'string') return t.title.title.trim();
  }
  return '';
}

function buildGroups(members, tasks) {
  if (tasks.length === 0) {
    if (members.length <= 1) return [];
    return members
      .filter((m) => m.role !== 'coordinator' && m.id !== members[0].id)
      .map((m) => {
        const done = !m.running && squash(m.summary).length > 0 ? 1 : 0;
        const firstLine = (m.brief || '').split('\n').map((s) => s.trim()).find(Boolean) || m.brief || m.label;
        return {
          id: hashId('grp', m.id),
          name: oneLine(m.label || m.name, 28) || m.name,
          goal: oneLine(firstLine, 120),
          total: 1,
          done,
          status: done === 1 ? 'done' : 'moving',
          memberIds: [m.id],
          taskIds: [],
          nowText: oneLine(m.nowAction || m.summary || '', 120),
          waitingOn: [],
        };
      });
  }

  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const memberById = new Map(members.map((m) => [m.id, m]));
  const coordinatorId = members[0]?.id;

  const ownerMemberOf = (t) => {
    if (t.ownerId && memberById.has(t.ownerId)) return memberById.get(t.ownerId);
    const on = squash(t.ownerName || '').toLowerCase();
    if (!on) return null;
    return (
      members.find(
        (m) =>
          m.id !== coordinatorId &&
          ((m.name || '').toLowerCase() === on || (m.label || '').toLowerCase() === on),
      ) || null
    );
  };

  const rawGroups = new Map();
  const taskGroupKey = new Map();
  for (const t of tasks) {
    const desc = t.description || '';
    const gm = /^group:\s*(.+)$/m.exec(desc);
    let key;
    let name;
    if (gm && gm[1].trim()) {
      name = gm[1].trim();
      key = `name:${name}`;
    } else {
      const dir = scopeGroupDir(t.writeScopes);
      if (dir) {
        name = dir;
        key = `name:${dir}`;
      } else {
        const om = ownerMemberOf(t);
        const ownerLabel = t.ownerName || om?.name || null;
        if (ownerLabel) {
          name = ownerLabel;
          key = `owner:${String(ownerLabel).toLowerCase()}`;
        } else {
          name = 'General';
          key = 'general';
        }
      }
    }
    if (!rawGroups.has(key)) rawGroups.set(key, { key, name, tasks: [] });
    const g = rawGroups.get(key);
    g.tasks.push(t);
    taskGroupKey.set(t.id, key);
  }

  const groupByLowerName = new Map();
  for (const g of rawGroups.values()) {
    g.memberCandidates = new Map();
    groupByLowerName.set(g.name.toLowerCase(), g);
  }

  const assignedMemberIds = new Set();
  for (const m of members) {
    if (m.id === coordinatorId || m.role === 'coordinator') continue;
    const cand = new Map();
    for (const t of tasks) {
      const om = ownerMemberOf(t);
      if (!om || om.id !== m.id) continue;
      const gKey = taskGroupKey.get(t.id);
      if (!gKey) continue;
      if (!cand.has(gKey)) cand.set(gKey, { inProgress: 0, latestInProgress: 0, latestAny: 0 });
      const c = cand.get(gKey);
      c.latestAny = Math.max(c.latestAny, t.updatedAt || 0);
      if (t.status === 'in_progress') {
        c.inProgress += 1;
        c.latestInProgress = Math.max(c.latestInProgress, t.updatedAt || 0);
      }
    }
    if (!cand.size) continue;
    const ranked = [...cand.entries()].sort((a, b) => {
      const ap = a[1].inProgress > 0 ? 1 : 0;
      const bp = b[1].inProgress > 0 ? 1 : 0;
      if (ap !== bp) return bp - ap;
      if (ap === 1 && a[1].latestInProgress !== b[1].latestInProgress) {
        return b[1].latestInProgress - a[1].latestInProgress;
      }
      if (a[1].latestAny !== b[1].latestAny) return b[1].latestAny - a[1].latestAny;
      return b[1].inProgress - a[1].inProgress;
    });
    const chosen = ranked[0][0];
    rawGroups.get(chosen)?.memberCandidates.set(m.id, m);
    assignedMemberIds.add(m.id);
  }

  // Fallback for non-coordinator members without owned tasks (e.g. unclaimed workers, stall-monitor)
  for (const m of members) {
    if (m.id === coordinatorId || m.role === 'coordinator' || assignedMemberIds.has(m.id)) continue;
    const briefGm = /^group:\s*(.+)$/im.exec(m.brief || '');
    let targetGroup = null;
    if (briefGm && briefGm[1].trim()) {
      const gName = briefGm[1].trim();
      targetGroup = groupByLowerName.get(gName.toLowerCase()) || null;
      if (!targetGroup) {
        const key = `name:${gName}`;
        targetGroup = { key, name: gName, tasks: [], memberCandidates: new Map() };
        rawGroups.set(key, targetGroup);
        groupByLowerName.set(gName.toLowerCase(), targetGroup);
      }
    } else if (m.role === 'monitor') {
      const key = 'role:monitor';
      targetGroup = rawGroups.get(key) || groupByLowerName.get('monitor') || null;
      if (!targetGroup) {
        targetGroup = { key, name: 'Monitor', tasks: [], memberCandidates: new Map() };
        rawGroups.set(key, targetGroup);
        groupByLowerName.set('monitor', targetGroup);
      }
    } else {
      const key = 'unassigned';
      targetGroup = rawGroups.get(key) || null;
      if (!targetGroup) {
        targetGroup = { key, name: 'Unassigned', tasks: [], memberCandidates: new Map() };
        rawGroups.set(key, targetGroup);
        groupByLowerName.set('unassigned', targetGroup);
      }
    }
    targetGroup.memberCandidates.set(m.id, m);
    assignedMemberIds.add(m.id);
  }

  const memberOrder = new Map(members.map((m, i) => [m.id, i]));
  const groups = [];
  const taskToGroupId = new Map();
  const statusLabel = { pending: '待开始', in_progress: '进行中', completed: '已完成' };

  for (const g of rawGroups.values()) {
    const gTasks = g.tasks;
    const total = gTasks.length;
    const done = gTasks.filter((t) => t.status === 'completed').length;
    const hasInProgress = gTasks.some((t) => t.status === 'in_progress');
    const memberIds = [...g.memberCandidates.values()]
      .sort((a, b) => (memberOrder.get(a.id) || 0) - (memberOrder.get(b.id) || 0))
      .map((m) => m.id)
      .filter((id) => id && id !== coordinatorId);
    const hasRunningMember = memberIds.some((id) => memberById.get(id)?.running);

    let status = 'idle';
    if (total > 0 && done === total) status = 'done';
    else if (hasBlockedStatus(gTasks, taskById) && !hasInProgress) status = 'blocked';
    else if (hasInProgress || done > 0 || (total === 0 && hasRunningMember)) status = 'moving';

    const inProgSubjects = gTasks.filter((t) => t.status === 'in_progress').map((t) => t.subject).filter(Boolean);
    let nowText = inProgSubjects.join('；');
    if (!nowText) {
      const runningActions = memberIds
        .map((id) => memberById.get(id))
        .filter((m) => m && m.running && m.nowAction)
        .map((m) => m.nowAction);
      nowText = runningActions.join('；');
    }
    if (!nowText) {
      const latest = [...gTasks].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      if (latest) {
        nowText = `任务「${latest.subject}」${statusLabel[latest.status] || latest.status}`;
      } else {
        const firstMem = memberIds.map((id) => memberById.get(id)).find(Boolean);
        nowText = firstMem ? (firstMem.nowAction || firstMem.summary || '') : '';
      }
    }

    const goalM = /^goal:\s*(.+)$/im.exec(gTasks[0]?.description || '');
    const fallbackMemberGoal = (() => {
      const firstMem = memberIds.map((id) => memberById.get(id)).find(Boolean);
      if (!firstMem) return g.name;
      const line = (firstMem.brief || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s && !/^(?:swarmRole|group):/i.test(s));
      return line || firstMem.label || g.name;
    })();
    const goal = goalM
      ? oneLine(goalM[1], 120)
      : oneLine(gTasks[0]?.subject || fallbackMemberGoal, 100);

    groups.push({
      id: hashId('grp', g.key),
      _key: g.key,
      name: g.name,
      goal,
      total,
      done,
      status,
      memberIds: [...new Set(memberIds)],
      taskIds: gTasks.map((t) => t.id),
      nowText: oneLine(nowText, 140),
      waitingOn: [],
    });
    for (const t of gTasks) taskToGroupId.set(t.id, g.key);
  }

  const groupByKey = new Map(groups.map((g) => [g._key, g]));
  for (const g of groups) {
    const seenPairs = new Set();
    const gt = g.taskIds.map((id) => taskById.get(id)).filter(Boolean);
    for (const t of gt) {
      if (t.status === 'completed' || !Array.isArray(t.blockedBy)) continue;
      for (const bId of t.blockedBy) {
        const bt = taskById.get(bId);
        if (!bt || bt.status === 'completed') continue;
        const g2Key = taskGroupKey.get(bId);
        if (!g2Key || g2Key === g._key) continue;
        const g2 = groupByKey.get(g2Key);
        if (!g2) continue;
        const pair = `${g.id}->${g2.id}`;
        if (seenPairs.has(pair)) continue;
        seenPairs.add(pair);
        g.waitingOn.push({ fromGroupId: g.id, toGroupId: g2.id, taskId: bId });
      }
    }
  }

  return groups.map(({ _key, ...rest }) => rest);
}

function hasBlockedStatus(gTasks, taskById) {
  return gTasks.some(
    (t) =>
      t.status !== 'completed' &&
      Array.isArray(t.blockedBy) &&
      t.blockedBy.some((bId) => {
        const bt = taskById.get(bId);
        return Boolean(bt && bt.status !== 'completed');
      }),
  );
}

export async function buildSnapshot(ctx, rootSessionId, options = {}) {
  const svc = (name) => (typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]);
  const cacheNow = Date.now();
  if (options?.fresh !== true) {
    const hit = cache.get(rootSessionId);
    if (hit && cacheNow - hit.time < CACHE_TTL_MS) return hit.data;
  }

  const now = Date.now();
  const safeCall = async (fn, fallback) => {
    try {
      const v = await fn();
      return v === undefined ? fallback : v;
    } catch {
      return fallback;
    }
  };

  const [rootRead, rootTitleRaw, descendantsRaw, boardData] = await Promise.all([
    safeCall(() => svc("sessionQuery").readSession(rootSessionId), null),
    safeCall(() => svc("sessionQuery").readTitle(rootSessionId), undefined),
    svc("subagents")?.listDescendants
      ? safeCall(() => svc("subagents").listDescendants(rootSessionId), [])
      : Promise.resolve([]),
    safeCall(() => readBoard(rootSessionId, { limit: 200, baseDir: options?.boardBaseDir }), { head: 0, messages: [], channels: [] }),
  ]);

  const rootEvents = Array.isArray(rootRead?.events) ? rootRead.events : [];
  const rootHeader = rootRead?.session || {};

  let goal = '';
  for (const ev of rootEvents) {
    if (isHumanInput(ev)) {
      goal = oneLine(textOf(ev.data), 200);
      if (goal) break;
    }
  }
  if (!goal) {
    for (const ev of rootEvents) {
      if (ev?.type === 'user/message' && !isSystemUserMessage(ev) && ev.data?.source?.kind !== 'agent-message') {
        goal = oneLine(textOf(ev.data), 200);
        if (goal) break;
      }
    }
  }
  const eventTitle = (() => {
    for (let i = rootEvents.length - 1; i >= 0; i--) {
      if (rootEvents[i]?.type === 'session/title' && typeof rootEvents[i].data?.title === 'string') {
        return rootEvents[i].data.title.trim();
      }
    }
    return '';
  })();
  const title = titleFromAny(rootTitleRaw) || eventTitle || oneLine(goal, 40) || 'DSH Swarm';
  const cwd = rootHeader.cwd || '';
  const worktrees = await safeCall(
    () => listWorktrees({ rootId: rootSessionId, repoCwd: cwd || undefined, baseDir: options?.worktreeBaseDir }),
    [],
  );
  const selectedPresetEv = rootEvents
    .filter((e) => e?.type === 'agent-preset/selected' && typeof e.data?.agentPreset === 'string')
    .sort((a, b) => (a?.seq ?? 0) - (b?.seq ?? 0) || (a?.time ?? 0) - (b?.time ?? 0))
    .at(-1);
  const agentPreset = selectedPresetEv?.data?.agentPreset || rootHeader.agentPreset || null;

  const childMetas = new Map();
  const teamMemberInfo = new Map(); // id -> { name, description }
  for (const ev of rootEvents) {
    if (ev?.type !== 'team/member') continue;
    const m = ev.data?.member;
    if (!m || !m.id) continue;
    teamMemberInfo.set(m.id, {
      name: m.name || '',
      description: m.description || '',
    });
  }
  const descList = Array.isArray(descendantsRaw) ? descendantsRaw : [];
  for (const item of descList) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id || item.childId || item.sessionId;
    if (!id || id === rootSessionId || childMetas.has(id)) continue;
    const tm = teamMemberInfo.get(id);
    childMetas.set(id, {
      id,
      parentId: item.parentId || rootSessionId,
      depth: typeof item.depth === 'number' ? item.depth : null,
      name: item.name || tm?.name || '',
      label: item.label || tm?.description || '',
      path: item.path || '',
      childCreatedAt: item.childCreatedAt || 0,
      readError: item.kind === 'diagnostic',
    });
  }
  // Include team/member entries (Agent Teams spawn_teammate members)
  for (const [id, info] of teamMemberInfo) {
    if (id === rootSessionId || childMetas.has(id)) continue;
    childMetas.set(id, {
      id,
      parentId: rootSessionId,
      depth: 1,
      name: info.name || '',
      label: info.description || info.name || '',
      path: '',
      childCreatedAt: 0,
      readError: false,
    });
  }
  // Fallback & enrichment: merge subagent/catalog entries (name + label) even if listDescendants already listed them without name
  for (const ev of rootEvents) {
    if (ev?.type !== 'subagent/catalog') continue;
    const d = ev.data || {};
    const id = d.childId || d.id;
    if (!id || id === rootSessionId) continue;
    if (childMetas.has(id)) {
      const prev = childMetas.get(id);
      childMetas.set(id, {
        ...prev,
        name: prev.name || d.name || '',
        label: prev.label || d.label || '',
        childCreatedAt: prev.childCreatedAt || d.childCreatedAt || 0,
      });
      continue;
    }
    childMetas.set(id, {
      id,
      parentId: rootSessionId,
      depth: 1,
      name: d.name || '',
      label: d.label || '',
      path: '',
      childCreatedAt: d.childCreatedAt || 0,
      readError: false,
    });
  }

  const childReads = await Promise.all(
    [...childMetas.keys()].map((id) => safeCall(() => svc("sessionQuery").readSession(id), null)),
  );

  const loadSessionStats = (id, read, meta) => {
    const header = read?.session || {};
    const events = Array.isArray(read?.events) ? read.events : [];
    const sorted = [...events].sort((a, b) => (a?.time || 0) - (b?.time || 0) || (a?.seq || 0) - (b?.seq || 0));
    const failedCallIds = new Set();
    for (const ev of sorted) {
      if (ev?.type !== 'tool/result') continue;
      const isErr =
        ev.data?.isError === true ||
        ev.data?.message?.isError === true ||
        Boolean(ev.data?.error);
      if (isErr) {
        const cid = ev.data?.callId || ev.data?.message?.toolCallId || ev.data?.message?.source?.callId;
        if (cid) failedCallIds.add(cid);
      }
    }

    const subCalls = [];
    let tokens = null;
    let model = null;
    let fallbackModel = null;
    let lastTurnStart = 0;
    let lastTurnEnd = 0;
    let lastTurnEndKind = '';
    let lastAction = { time: -1, seq: -1, text: '' };
    let lastReport = { time: -1, text: '' };
    let lastAsst = { time: -1, text: '' };
    let lastEventTime = header.createdAt || meta?.childCreatedAt || 0;

    for (const ev of sorted) {
      if (!ev || typeof ev !== 'object') continue;
      const t = typeof ev.time === 'number' ? ev.time : 0;
      if (t > lastEventTime) lastEventTime = t;
      const seq = typeof ev.seq === 'number' ? ev.seq : 0;
      if (ev.type === 'request/context' || ev.type === 'request/header' || ev.type === 'model/selection') {
        fallbackModel = modelOfEvent(ev) || fallbackModel;
      }
      if (ev.type === 'assistant/message') {
        const u = ev.data?.usage;
        if (u && typeof u === 'object') {
          const tVal = usageTokens(u);
          if (tVal !== null) tokens = tVal;
        }
        model = modelOfEvent(ev) || model;
        const txt = squash(textOf(ev.data));
        if (txt && t >= lastAsst.time) lastAsst = { time: t, text: cut(txt, MAX_TEXT) };
        if (t >= lastAction.time || (t === lastAction.time && seq >= lastAction.seq)) {
          if (txt) lastAction = { time: t, seq, text: oneLine(txt, 100) };
        }
      } else if (ev.type === 'turn/start') {
        if (t >= lastTurnStart) lastTurnStart = t;
      } else if (ev.type === 'turn/end') {
        if (t >= lastTurnEnd) {
          lastTurnEnd = t;
          lastTurnEndKind = ev.data?.reason?.kind || '';
        }
      }
      if (isToolCallEvent(ev)) {
        const name = ev.data?.name || '';
        const args = parseArgs(ev.data?.arguments);
        if (name === 'subagent' || name === 'spawn_teammate') {
          subCalls.push({ time: t, callId: callIdOf(ev), args, failed: failedCallIds.has(callIdOf(ev)) || ev.data?.isError === true });
        }
        const isFailed = failedCallIds.has(callIdOf(ev)) || ev.data?.isError === true;
        if (name === 'send_message') {
          const msg = typeof args.message === 'string' ? args.message : typeof args.text === 'string' ? args.text : '';
          if (msg.trim() && !isFailed) lastReport = { time: t, text: cut(msg.trim(), MAX_TEXT) };
        }
        if (t >= lastAction.time || (t === lastAction.time && seq >= lastAction.seq)) {
          lastAction = { time: t, seq, text: describeTool(name, args) };
        }
      }
    }
    // Re-mark subagent calls whose results arrived later in the loop
    for (const sc of subCalls) {
      if (sc.callId && failedCallIds.has(sc.callId)) sc.failed = true;
    }

    const liveAgent = (() => {
      try {
        return svc("agents")?.get?.(id);
      } catch {
        return undefined;
      }
    })();
    const liveSession = (() => {
      try {
        return svc("sessions")?.get?.(id);
      } catch {
        return undefined;
      }
    })();

    let running = false;
    if (typeof liveAgent?.status === 'string') running = liveAgent.status === 'running';
    else if (typeof liveSession?.status === 'string') running = liveSession.status === 'running';
    else running = lastTurnStart > lastTurnEnd && now - lastTurnStart < 15 * 60 * 1000;

    const createdAt = header.createdAt || meta?.childCreatedAt || (sorted[0]?.time ?? now);
    const lastActiveAt = Math.max(lastEventTime || 0, createdAt);
    let status = 'idle';
    if (meta?.readError || !read) status = 'error';
    else if (!running && lastTurnEndKind === 'error' && lastTurnEnd >= lastTurnStart) status = 'error';
    else if (running) status = 'active';
    else if (liveAgent || liveSession) status = 'standby';

    const summaryRaw =
      lastReport.text && lastReport.time >= lastAsst.time
        ? lastReport.text
        : lastAsst.text || lastReport.text || '';

    return {
      id,
      header,
      events: sorted,
      subCalls,
      failedCallIds,
      running,
      status,
      model: model || fallbackModel || null,
      tokens,
      createdAt,
      lastActiveAt,
      nowAction: lastAction.text || (summaryRaw ? oneLine(summaryRaw, 100) : '待命中'),
      summaryRaw,
      summarySource: summaryRaw || '',
    };
  };

  const rootStats = loadSessionStats(rootSessionId, rootRead, { childCreatedAt: 0 });
  const childStatsList = [...childMetas.entries()].map(([id, meta], i) => ({
    meta,
    stats: loadSessionStats(id, childReads[i], meta),
  }));

  // Resolve depth for nested descendants with missing depth values
  const metaById = new Map(childStatsList.map((c) => [c.meta.id, c.meta]));
  const resolveDepth = (meta, guard = new Set()) => {
    if (typeof meta.depth === 'number') return meta.depth;
    if (!meta.parentId || meta.parentId === rootSessionId || guard.has(meta.id)) return 1;
    const p = metaById.get(meta.parentId);
    if (!p) return 1;
    guard.add(meta.id);
    return resolveDepth(p, guard) + 1;
  };

  const detectRole = (events, brief, name, label) => {
    const parseAnchoredRole = (raw) => {
      const firstLine = String(raw || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean) || '';
      const m = /^swarmRole:[ \t]*(worker|verifier|monitor)\b/i.exec(firstLine);
      return m ? m[1].toLowerCase() : '';
    };
    for (const ev of events) {
      if (ev?.type !== 'user/message' || isSystemUserMessage(ev)) continue;
      const k = ev.data?.source?.kind;
      const raw = k === 'agent-message' ? extractAgentMessage(ev.data).text : textOf(ev.data);
      const role = parseAnchoredRole(raw);
      if (role) return role;
      break;
    }
    const briefRole = parseAnchoredRole(brief);
    if (briefRole) return briefRole;
    const hint = `${name || ''} ${label || ''}`;
    if (/verifier|\bqa\b|qa-|review|验收|核查/i.test(hint)) return 'verifier';
    if (/monitor|监控|巡检/i.test(hint)) return 'monitor';
    return 'worker';
  };

  const usedSubCalls = new Set();
  const memberInfos = childStatsList
    .sort((a, b) => a.stats.createdAt - b.stats.createdAt || a.meta.id.localeCompare(b.meta.id))
    .map(({ meta, stats }) => {
      const events = stats.events;
      let firstUserEv = null;
      for (const ev of events) {
        if (ev?.type !== 'user/message' || isSystemUserMessage(ev)) continue;
        firstUserEv = ev;
        break;
      }
      const briefEvIsAgentMsg = firstUserEv?.data?.source?.kind === 'agent-message';
      const fromFirstMsg = firstUserEv
        ? (briefEvIsAgentMsg
          ? extractAgentMessage(firstUserEv.data).text
          : stripDeliveryGuidance(
            contentBlocks(firstUserEv.data).map((b) => (typeof b === 'string' ? b : b && (b.type === 'text' || !b.type) && typeof b.text === 'string' ? b.text : '')),
          ).join('\n').trim())
        : '';

      const name = meta.name
        ? cleanName(meta.name)
        : cut(cleanName(meta.label), 32) || meta.id.slice(0, 8);
      const label = meta.label || meta.name || name;
      const parentStats = meta.parentId === rootSessionId ? rootStats : childStatsList.find((c) => c.meta.id === meta.parentId)?.stats || rootStats;
      const callKeyOf = (sc) => `${parentStats.id}:${sc.callId || `${sc.time}:${sc.args?.name}:${sc.args?.description}`}`;
      const candidateCalls = parentStats.subCalls.filter((sc) => !sc.failed && !usedSubCalls.has(callKeyOf(sc)));
      const refTime = firstUserEv?.time || stats.createdAt;
      const nb = norm(fromFirstMsg);
      const scored = [];
      for (const sc of candidateCalls) {
        const a = sc.args || {};
        let score = -1;
        if (a.name && (a.name === meta.name || a.name === name)) score = 0;
        else if (a.description && a.description === meta.label) score = 1;
        else if (a.prompt && nb.length >= 20) {
          const np = norm(a.prompt);
          if (np.startsWith(nb.slice(0, 60)) || nb.startsWith(np.slice(0, 60))) score = 2;
        }
        if (score >= 0) scored.push({ sc, score, dt: Math.abs(sc.time - refTime) });
      }
      scored.sort((x, y) => x.score - y.score || x.dt - y.dt);
      const matchedCall = scored[0]?.sc || null;
      if (matchedCall) {
        usedSubCalls.add(callKeyOf(matchedCall));
      }

      const rawBrief = (fromFirstMsg || matchedCall?.args?.prompt || label || name).trim();
      const brief = cut(rawBrief, MAX_BRIEF);
      const briefTime = firstUserEv && !briefEvIsAgentMsg
        ? firstUserEv.time
        : matchedCall
          ? matchedCall.time
          : firstUserEv?.time || stats.createdAt;

      const role = detectRole(events, brief, meta.name || name, meta.label);
      const member = {
        id: meta.id,
        name,
        label,
        role,
        parentId: meta.parentId || rootSessionId,
        depth: resolveDepth(meta),
        status: stats.status,
        running: stats.running,
        nowAction: stats.nowAction || '待命中',
        summary: oneLine(stats.summarySource || brief, 280),
        brief,
        model: stats.model,
        tokens: stats.tokens,
        durationMs: stats.running ? Math.max(0, now - stats.createdAt) : Math.max(0, stats.lastActiveAt - stats.createdAt),
        lastActiveAt: stats.lastActiveAt,
        createdAt: stats.createdAt,
      };
      return {
        member,
        stats,
        firstUserEv,
        briefSourceIsAgentMsg: briefEvIsAgentMsg,
        briefTime,
        briefEvKey: firstUserEv ? `${firstUserEv.seq}:${firstUserEv.time}` : null,
      };
    });

  const coordinator = {
    id: rootSessionId,
    name: 'coordinator',
    label: title,
    role: 'coordinator',
    parentId: null,
    depth: 0,
    status: rootStats.status,
    running: rootStats.running,
    nowAction: rootStats.nowAction || '协调中',
    summary: oneLine(rootStats.summarySource || goal, 280),
    brief: goal,
    model: rootStats.model,
    tokens: rootStats.tokens,
    durationMs: rootStats.running ? Math.max(0, now - rootStats.createdAt) : Math.max(0, rootStats.lastActiveAt - rootStats.createdAt),
    lastActiveAt: rootStats.lastActiveAt,
    createdAt: rootStats.createdAt,
  };

  const members = [coordinator, ...memberInfos.map((mi) => mi.member)];
  const memberById = new Map(members.map((m) => [m.id, m]));
  const memberPathById = new Map();
  for (const [id, meta] of childMetas) {
    if (meta.path) memberPathById.set(id, meta.path);
  }

  const findByNameLoose = (raw) => {
    if (!raw) return null;
    const lower = cleanName(raw).toLowerCase();
    return (
      members.find((m) => (m.name || '').toLowerCase() === lower) ||
      members.find((m) => (m.label || '').toLowerCase() === lower) ||
      members.find((m) => {
        const p = memberPathById.get(m.id);
        if (!p) return false;
        const segs = p.split('/');
        return p.toLowerCase() === lower || segs[segs.length - 1].toLowerCase() === lower;
      }) ||
      null
    );
  };

  const resolveOneTarget = (target) => {
    const raw = target == null ? '' : String(target).trim();
    if (!raw) return { id: null, name: '' };
    const bare = cleanName(raw);
    let m =
      members.find((mm) => mm.name && (mm.name === raw || mm.name === bare)) ||
      members.find((mm) => mm.id === raw) ||
      members.find((mm) => mm.label && (mm.label === raw || mm.label === bare)) ||
      findByNameLoose(bare);
    if (!m && (raw.toLowerCase() === 'lead' || raw.toLowerCase() === 'coordinator')) {
      m = memberById.get(rootSessionId) || null;
    }
    if (m) return { id: m.id, name: cleanName(m.name || m.label || raw) };
    return { id: null, name: bare };
  };

  const resolveTargets = (target, senderId) => {
    const targetStr = typeof target === 'string' ? target.trim() : '';
    const lower = targetStr.toLowerCase();
    if (lower === 'all' || lower === '@all' || lower === '*' || lower === 'everyone') {
      const others = members.filter((m) => m.id !== senderId);
      return {
        toId: null,
        toIds: others.map((m) => m.id),
        toName: 'all',
        toNames: others.map((m) => m.name),
        toAll: true,
      };
    }
    const list = Array.isArray(target)
      ? target
      : typeof targetStr === 'string' && targetStr.includes(',')
        ? targetStr.split(',').map((s) => s.trim()).filter(Boolean)
        : target != null ? [target] : [];
    const resolved = list.map((t) => resolveOneTarget(t)).filter((r) => r.id || r.name);
    const toIds = [...new Set(resolved.map((r) => r.id).filter(Boolean))];
    const toNames = resolved.map((r) => cleanName(r.name)).filter(Boolean);
    return {
      toId: toIds[0] ?? (resolved.length === 1 ? resolved[0].id : null),
      toIds,
      toName: cleanName(resolved[0]?.name || ''),
      toNames,
      toAll: list.length > 1 || toIds.length > 1,
    };
  };

  // Build brief candidates first so overlapping relay prompts are not emitted twice as messages
  const briefCandidates = [];
  const briefRelaySkip = new Map(); // sessionId -> Set of event keys to skip in agent-message pass
  const briefTextGuards = new Map(); // sessionId -> [{ fromId, n60, time }]
  for (const mi of memberInfos) {
    const m = mi.member;
    const fromId = m.parentId || rootSessionId;
    const fromName = cleanName(fromId === rootSessionId ? 'coordinator' : memberById.get(fromId)?.name || 'coordinator');
    const text = m.brief || m.label || m.name;
    briefCandidates.push({
      kind: 'brief',
      prio: 0,
      time: mi.briefTime || m.createdAt || now,
      fromId,
      fromName,
      toId: m.id,
      toIds: [m.id],
      toName: m.name,
      toNames: [m.name],
      toAllFlag: false,
      text,
      doneTag: false,
      briefFlag: true,
    });
    if (mi.briefSourceIsAgentMsg && mi.briefEvKey) {
      if (!briefRelaySkip.has(m.id)) briefRelaySkip.set(m.id, new Set());
      briefRelaySkip.get(m.id).add(mi.briefEvKey);
    }
    if (!briefTextGuards.has(m.id)) briefTextGuards.set(m.id, []);
    briefTextGuards.get(m.id).push({ fromId, n60: norm(text).slice(0, 60), time: mi.briefTime || m.createdAt || 0 });
  }

  const messageCandidates = [];
  const allSessionPairs = [
    { id: rootSessionId, member: coordinator, stats: rootStats },
    ...memberInfos.map((mi) => ({ id: mi.member.id, member: mi.member, stats: mi.stats })),
  ];

  for (const { id: sid, member: smem, stats } of allSessionPairs) {
    for (const ev of stats.events) {
      if (isToolCallEvent(ev)) {
        const name = ev.data?.name;
        if (name !== 'send_message') continue;
        const cid = callIdOf(ev);
        if ((cid && stats.failedCallIds.has(cid)) || ev.data?.isError === true) continue;
        const args = parseArgs(ev.data?.arguments);
        const target = args.agent ?? args.target ?? args.agent_id ?? args.to ?? null;
        const msg = typeof args.message === 'string' ? args.message : typeof args.text === 'string' ? args.text : '';
        if (!msg.trim()) continue;
        if (msg.trim().startsWith(BOARD_RELAY_PREFIX)) continue;
        const rt = resolveTargets(target, sid);
        messageCandidates.push({
          kind: 'message',
          prio: 1,
          viaRelay: false,
          time: ev.time || stats.lastActiveAt || now,
          fromId: sid,
          fromName: cleanName(smem.name || 'coordinator'),
          toId: rt.toId,
          toIds: rt.toIds,
          toName: rt.toName,
          toNames: rt.toNames,
          toAllFlag: rt.toAll,
          text: msg.trim(),
          doneTag: false,
        });
      } else if (ev?.type === 'user/message' && ev.data?.source?.kind === 'agent-message') {
        const evKey = `${ev.seq}:${ev.time}`;
        if (briefRelaySkip.get(sid)?.has(evKey)) continue;
        // 跳过纯系统完成通知（仅在有正文交付时补充处理 subagent-settled）
        const { text, senderName } = extractAgentMessage(ev.data);
        if (!text) continue;
        if (text.trim().startsWith(BOARD_RELAY_PREFIX)) continue;
        const senderId = ev.data?.source?.senderSessionId || ev.data?.source?.senderId || null;
        const senderMember = (senderId && memberById.get(senderId)) || findByNameLoose(senderName) || null;
        const fromId = senderId || senderMember?.id || null;
        const fromName = cleanName(senderMember?.name || senderName || (fromId ? fromId.slice(0, 8) : 'agent'));
        const t = ev.time || stats.lastActiveAt || now;
        const n60 = norm(text).slice(0, 60);
        const guards = briefTextGuards.get(sid) || [];
        const matchesBrief = guards.some(
          (g) => g.n60 && n60 && g.n60 === n60 && Math.abs(t - g.time) < MSG_DEDUP_WINDOW_MS && (!fromId || g.fromId === fromId),
        );
        if (matchesBrief) continue;

        const rt = resolveTargets(sid, fromId);
        messageCandidates.push({
          kind: 'message',
          prio: 1,
          viaRelay: true,
          time: t,
          fromId,
          fromName,
          toId: sid,
          toIds: [sid],
          toName: cleanName(smem.name),
          toNames: [cleanName(smem.name)],
          toAllFlag: false,
          text,
          doneTag: false,
        });
      } else if (ev?.type === 'user/message' && ev.data?.source?.kind === 'subagent-settled') {
        const blocks = contentBlocks(ev.data);
        const rawTexts = blocks.map((b) => (b && typeof b.text === 'string' ? b.text : typeof b === 'string' ? b : '')).filter(Boolean);
        // 找到正文段（跳过 "Background subagent ..."、"Its closing message:"、"It sent you a message..." 和 "It left no closing message."）
        const body = rawTexts
          .filter((t) => {
            const tr = t.trim();
            if (/^Background subagent\b/i.test(tr)) return false;
            if (/^(?:Its closing message:|It sent you a message|It left no closing message\.?$)/i.test(tr)) return false;
            return true;
          })
          .join('\n')
          .trim();
        if (!body || /closing message is omitted/i.test(rawTexts.join(' '))) continue; // 已在刚发送的 send_message 中统计，避免重复
        const senderId = ev.data?.source?.senderSessionId || null;
        // subagent-settled 写在接收者（根会话）日志里：from 是子成员 senderSessionId，to 是 sid（根）
        const realFromId = senderId || sid;
        const fromMember = (senderId && memberById.get(senderId)) || null;
        const toMember = sid === rootSessionId ? coordinator : smem;
        const stopReason = ev.data?.source?.stopReason;
        const isCompleted = stopReason === 'completed' && !NEGATIVE_QA_VERDICT_RE.test(body);
        messageCandidates.push({
          kind: 'message',
          prio: 2, // 略低于显式 send_message，时间接近时被去重保护
          viaRelay: true,
          time: ev.time || stats.lastActiveAt || now,
          fromId: realFromId,
          fromName: cleanName(fromMember?.name || fromMember?.label || 'member'),
          toId: sid,
          toIds: [sid],
          toName: cleanName(toMember?.name || 'coordinator'),
          toNames: [cleanName(toMember?.name || 'coordinator')],
          toAllFlag: false,
          text: body,
          doneTag: isCompleted,
          explicitDoneTag: true,
        });
      }
    }
  }
  // Deduplicate paired send_message tool/call, agent-message and subagent-settled records.
  // Queued inbox relays (viaRelay: true) can arrive minutes after send_message (viaRelay: false)
  // while a worker finishes a long tool call, so cross-side pairs use RELAY_DEDUP_WINDOW_MS.
  messageCandidates.sort((a, b) => a.time - b.time || (a.viaRelay ? 1 : 0) - (b.viaRelay ? 1 : 0));
  const keptMessages = [];
  for (const cand of messageCandidates) {
    const cNorm = norm(cand.text);
    const c60 = cNorm.slice(0, 60);
    let dup = false;
    for (let i = keptMessages.length - 1; i >= 0; i--) {
      const k = keptMessages[i];
      const dt = Math.abs(cand.time - k.time);
      if (cand.time - k.time >= RELAY_DEDUP_WINDOW_MS) break;
      const isCrossSidePair = cand.viaRelay !== k.viaRelay;
      const windowMs = isCrossSidePair ? RELAY_DEDUP_WINDOW_MS : MSG_DEDUP_WINDOW_MS;
      if (dt >= windowMs) continue;
      const sameFrom = cand.fromId && k.fromId
        ? cand.fromId === k.fromId
        : cand.fromName.toLowerCase() === k.fromName.toLowerCase();
      if (!sameFrom) continue;
      const sameTo =
        cand.toId && k.toId
          ? cand.toId === k.toId
          : cand.toName.toLowerCase() === k.toName.toLowerCase() ||
            (cand.toIds.length > 0 && cand.toIds.some((x) => k.toIds.includes(x)));
      if (!sameTo) continue;
      const kNorm = norm(k.text);
      const k60 = kNorm.slice(0, 60);
      const textMatch =
        c60 && k60 &&
        (c60 === k60 || cNorm.includes(k60) || kNorm.includes(c60));
      if (textMatch && (isCrossSidePair || cNorm === kNorm)) {
        dup = true;
        break;
      }
    }
    if (!dup) keptMessages.push(cand);
  }

  // Task board state and task events from root log
  const taskEventsRaw = rootStats.events
    .filter((ev) => ev?.type === 'team/task' && (ev.data?.task || ev.data?.id))
    .map((ev) => ({
      time: typeof ev.time === 'number' ? ev.time : 0,
      seq: typeof ev.seq === 'number' ? ev.seq : 0,
      t: ev.data?.task || ev.data,
    }))
    .sort((a, b) => a.time - b.time || a.seq - b.seq);

  const latestTaskMap = new Map();
  const walkPrevStatus = new Map();
  const taskCandidates = [];
  for (const { time, t } of taskEventsRaw) {
    if (!t?.id) continue;
    const id = String(t.id);
    const prev = latestTaskMap.get(id);
    const rev = typeof t.revision === 'number' ? t.revision : 0;
    if (!prev || rev > prev.rev || (rev === prev.rev && time >= prev.updatedAt)) {
      latestTaskMap.set(id, {
        rev,
        updatedAt: time,
        value: {
          id,
          revision: rev,
          subject: t.subject || '',
          description: t.description || '',
          status: t.status || 'pending',
          ownerId: t.ownerId ?? null,
          ownerName: t.ownerName ?? null,
          blockedBy: Array.isArray(t.blockedBy) ? t.blockedBy.filter(Boolean) : [],
          writeScopes: Array.isArray(t.writeScopes) ? t.writeScopes.filter(Boolean) : [],
          updatedAt: time,
        },
      });
    }

    const subject = t.subject || id;
    const st = t.status || 'pending';
    const prevSt = walkPrevStatus.get(id);
    walkPrevStatus.set(id, st);
    let text;
    if (!prevSt) {
      text = st === 'in_progress' ? `创建任务「${subject}」并开始执行` : `创建任务「${subject}」`;
    } else if (st === 'in_progress') {
      text = prevSt === 'completed' || prevSt === 'deleted' ? `重新打开任务「${subject}」，继续执行` : `任务「${subject}」开始执行`;
    } else if (st === 'completed') {
      text = `任务「${subject}」已完成 ✓`;
    } else if (st === 'pending') {
      text = prevSt !== 'pending' ? `重新打开任务「${subject}」` : `任务「${subject}」待开始`;
    } else if (st === 'deleted') {
      text = `任务「${subject}」已删除`;
    } else {
      text = `任务「${subject}」状态更新为 ${st}`;
    }

    const toId = t.ownerId || null;
    const ownerMember = toId ? memberById.get(toId) : null;
    const toName = cleanName(ownerMember?.name || t.ownerName || '');
    taskCandidates.push({
      kind: 'task',
      prio: 2,
      time,
      fromId: rootSessionId,
      fromName: 'coordinator',
      toId,
      toIds: toId ? [toId] : [],
      toName,
      toNames: toName ? [toName] : [],
      toAllFlag: false,
      text,
      doneTag: st === 'completed',
      taskId: id,
      taskStatus: st,
    });
  }

  const tasks = [...latestTaskMap.values()]
    .map((x) => x.value)
    .filter((t) => t.status !== 'deleted')
    .sort((a, b) => a.updatedAt - b.updatedAt);

  const groups = buildGroups(members, tasks);

  // Merge persistent Swarm shared board entries as first-class kind: 'board' events
  const boardMessages = Array.isArray(boardData?.messages) ? boardData.messages : [];
  const boardCandidates = boardMessages.map((p) => {
    const isWatchdog = String(p.fromName || '').toLowerCase() === 'watchdog';
    let fromId = null;
    let fromName = cleanName(p.fromName || 'member');
    let role = p.role || '';
    if (isWatchdog) {
      fromId = null;
      fromName = 'watchdog';
      role = 'monitor';
    } else {
      const fromMember = (p.fromId && memberById.get(p.fromId))
        || (fromName.toLowerCase() === 'coordinator' || fromName.toLowerCase() === 'lead' ? coordinator : findByNameLoose(fromName))
        || null;
      fromId = fromMember?.id ?? p.fromId ?? null;
      fromName = cleanName(fromMember?.name || fromName || 'member');
      role = role || fromMember?.role || '';
    }

    const rawMentions = Array.isArray(p.mentions) ? p.mentions : [];
    const hasAll = rawMentions.some((m) => String(m || '').toLowerCase() === 'all');
    let rt;
    if (hasAll) {
      rt = resolveTargets('all', fromId);
    } else if (rawMentions.length > 0) {
      rt = resolveTargets(rawMentions, fromId);
      if (fromId) {
        const filteredIds = rt.toIds.filter((id) => id !== fromId);
        const filteredNames = rt.toNames.filter((n) => n.toLowerCase() !== fromName.toLowerCase());
        rt = {
          toId: filteredIds[0] ?? null,
          toIds: filteredIds,
          toName: filteredNames[0] ?? '',
          toNames: filteredNames,
          toAll: filteredIds.length > 1,
        };
      }
    } else {
      rt = { toId: null, toIds: [], toName: '', toNames: [], toAll: false };
    }

    return {
      id: `board-${p.seq}`,
      boardSeq: p.seq,
      channel: p.channel || 'main',
      kind: 'board',
      prio: 1,
      time: typeof p.ts === 'number' ? p.ts : now,
      fromId,
      fromName,
      role,
      toId: rt.toId,
      toIds: rt.toIds,
      toName: rt.toName,
      toNames: rt.toNames,
      toAllFlag: rt.toAll,
      text: p.text || '',
      doneTag: Boolean(p.doneTag),
      explicitDoneTag: true,
      refs: Array.isArray(p.refs) ? p.refs : [],
    };
  });

  const allCandidates = [...briefCandidates, ...keptMessages, ...boardCandidates, ...taskCandidates];
  allCandidates.sort((a, b) => a.time - b.time || a.prio - b.prio);

  const knownMentionTokens = new Set(['all', 'coordinator', 'lead']);
  for (const m of members) {
    if (m.name) knownMentionTokens.add(cleanName(m.name).toLowerCase());
    if (m.label && m.id !== rootSessionId) knownMentionTokens.add(cleanName(m.label).toLowerCase());
  }
  const MENTION_BOUNDARY_RE = /(?:^|[\s([{\u3000（【「『,，。;；:：])@([A-Za-z0-9_一-龥-]+)/g;
  const AT_ALL_RE = /(?:^|[\s([{\u3000（【「『,，。;；:：])@all\b/i;

  const events = allCandidates.map((c, i) => {
    const text = cut(String(c.text ?? ''), MAX_TEXT);
    const toIds = Array.isArray(c.toIds) ? [...new Set(c.toIds.filter(Boolean))] : c.toId ? [c.toId] : [];
    const toNames = Array.isArray(c.toNames) ? c.toNames.filter(Boolean) : c.toName ? [c.toName] : [];
    const mentions = [
      ...new Set(
        [...text.matchAll(MENTION_BOUNDARY_RE)]
          .map((m) => m[1])
          .filter((tok) => knownMentionTokens.has(tok.toLowerCase())),
      ),
    ];
    const out = {
      ...(c.id ? { id: c.id } : {}),
      seq: i + 1,
      time: typeof c.time === 'number' ? c.time : 0,
      kind: c.kind,
      fromId: c.fromId ?? null,
      fromName: c.fromName ?? '',
      toId: c.toId ?? null,
      toIds,
      toName: c.toName ?? '',
      toNames,
      toAll: Boolean(c.toAllFlag) || toIds.length > 1 || AT_ALL_RE.test(text),
      text,
      mentions,
      doneTag: c.explicitDoneTag ? Boolean(c.doneTag) : (Boolean(c.doneTag) || /\[done/i.test(text)),
      brief: c.kind === 'brief',
    };
    if (c.boardSeq !== undefined) out.boardSeq = c.boardSeq;
    if (c.channel !== undefined) out.channel = c.channel;
    if (c.role) out.role = c.role;
    if (Array.isArray(c.refs)) out.refs = c.refs;
    if (c.taskId !== undefined) out.taskId = c.taskId;
    if (c.taskStatus !== undefined) out.taskStatus = c.taskStatus;
    return out;
  });

  const result = JSON.parse(
    JSON.stringify({
      serverRev: '1.1.0-board-worktree',
      rootId: rootSessionId,
      title,
      goal,
      cwd,
      agentPreset,
      now,
      members,
      tasks,
      groups,
      events,
      board: {
        head: typeof boardData?.head === 'number' ? boardData.head : 0,
        channels: Array.isArray(boardData?.channels) ? boardData.channels : [],
      },
      worktrees: Array.isArray(worktrees) ? worktrees : [],
    }),
  );

  cache.set(rootSessionId, { time: Date.now(), data: result });
  if (cache.size > 64) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return result;
}
