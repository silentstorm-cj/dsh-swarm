// Swarm 专属工具集（挂载在 preset-swarm.config.plugins 下，自动仅对 Swarm 预设根会话与子会话可见）
// 遵循 DSH dsh-tools 的零依赖 assertToolDefinition 契约：
//   host: 'independent', strict JSON Schema parameters & output.schema, output.render -> ContentBlock[]

import {
  formatBoardRelayText,
  postBoardMessage,
  readBoard,
} from './swarm-board.mjs';
import {
  createWorktree,
  listWorktrees,
  mergeWorktree,
  removeWorktree,
  worktreeDiff,
  worktreeStatus,
} from './swarm-worktree.mjs';
import { detectRoleForSession } from './plugin-host.mjs';

export const name = 'local-dsh-swarm-tools';
export const inject = ['tools'];

function isChildSession(session) {
  const h = session?.header || {};
  return h.origin === 'subagent' || (Boolean(h.parentSession) && Number(h.delegationDepth || 0) >= 1);
}

function resolveCaller(ctx, exec) {
  const agent = exec?.agent;
  const session = agent?.session;
  if (!agent || !session) {
    throw new Error('Swarm tool requires an active calling agent and session');
  }
  const subagents = ctx.get('subagents');
  const rootAgent = typeof subagents?.rootOf === 'function' ? subagents.rootOf(agent) : null;
  const child = isChildSession(session);
  const rootId = rootAgent?.id
    || rootAgent?.session?.id
    || (child ? session.header?.parentSession : null)
    || session.id
    || session.header?.id;
  if (!rootId) {
    throw new Error('Unable to resolve Swarm root session id');
  }
  let fromName = 'coordinator';
  if (child) {
    try {
      const names = typeof subagents?.namesOf === 'function' ? subagents.namesOf(agent) : null;
      fromName = (names?.self && names.self !== agent.id ? names.self : '')
        || session.header?.name
        || String(agent.id || session.id).slice(0, 8);
    } catch {
      fromName = session.header?.name || String(agent.id || session.id).slice(0, 8);
    }
  }
  const role = child ? (detectRoleForSession(session) || 'worker') : 'coordinator';
  return { agent, session, subagents, rootAgent, rootId, child, fromName, role };
}

function resolveRepoCwd(ctx, caller) {
  const wdSvc = ctx.get('workingDirectory');
  const targetSession = caller.rootAgent?.session || caller.session;
  if (wdSvc && typeof wdSvc.get === 'function') {
    try {
      const dyn = wdSvc.get(targetSession);
      if (typeof dyn === 'string' && dyn.trim()) return dyn;
    } catch { /* fallback */ }
  }
  return targetSession?.header?.cwd || caller.session?.header?.cwd || process.cwd();
}

const BOARD_MESSAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    seq: { type: 'integer' },
    ts: { type: 'number' },
    rootId: { type: 'string' },
    fromId: { type: 'string' },
    fromName: { type: 'string' },
    role: { type: 'string' },
    channel: { type: 'string' },
    text: { type: 'string' },
    mentions: { type: 'array', items: { type: 'string' } },
    doneTag: { type: 'boolean' },
    refs: { type: 'array', items: { type: 'integer' } },
  },
  required: ['seq', 'ts', 'rootId', 'fromName', 'role', 'channel', 'text', 'mentions', 'doneTag', 'refs'],
};

const WORKTREE_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    branch: { type: 'string' },
    path: { type: 'string' },
    baseCommit: { type: 'string' },
    head: { type: 'string' },
    dirtyCount: { type: 'integer' },
    aheadCount: { type: 'integer' },
    exists: { type: 'boolean' },
    status: { type: 'string', enum: ['clean', 'dirty', 'missing', 'merged'] },
  },
  required: ['name', 'branch', 'path', 'baseCommit', 'head', 'dirtyCount', 'aheadCount', 'exists', 'status'],
};

function sanitizeBoardMessageForSchema(m) {
  const out = {
    seq: m.seq,
    ts: m.ts,
    rootId: String(m.rootId || ''),
    fromName: String(m.fromName || ''),
    role: String(m.role || ''),
    channel: String(m.channel || 'main'),
    text: String(m.text || ''),
    mentions: Array.isArray(m.mentions) ? m.mentions.map(String) : [],
    doneTag: Boolean(m.doneTag),
    refs: Array.isArray(m.refs) ? m.refs.map(Number).filter(Number.isSafeInteger) : [],
  };
  if (typeof m.fromId === 'string' && m.fromId) out.fromId = m.fromId;
  return out;
}

export function apply(ctx, config = {}) {
  const boardBaseDir = config?.boardBaseDir;
  const worktreeBaseDir = config?.worktreeBaseDir;

  // 1. swarm_board_post
  ctx.effect(() => ctx.tools.register({
    name: 'swarm_board_post',
    host: 'independent',
    description: 'Post a message to the persistent shared Swarm message board (assigns monotonic #seq). Any @<member>, @coordinator, or @all mention automatically delivers and wakes/cold-resumes the target agents without requiring Coordinator copy-paste. Use #<seq> to cite earlier board posts.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: {
          type: 'string',
          description: 'Message body to post on the shared Swarm board. Include @<name>, @coordinator, or @all to wake recipients.',
        },
        channel: {
          type: 'string',
          description: 'Optional topic channel (default "main", lowercase a-z0-9_-).',
        },
        refs: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Optional explicit referenced board post sequence numbers.',
        },
      },
      required: ['text'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          seq: { type: 'integer' },
          channel: { type: 'string' },
          fromName: { type: 'string' },
          mentions: { type: 'array', items: { type: 'string' } },
          refs: { type: 'array', items: { type: 'integer' } },
          deliveredTo: { type: 'array', items: { type: 'string' } },
          failedDeliveries: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                target: { type: 'string' },
                error: { type: 'string' },
              },
              required: ['target', 'error'],
            },
          },
        },
        required: ['seq', 'channel', 'fromName', 'mentions', 'refs', 'deliveredTo', 'failedDeliveries'],
      },
      render: (_args, v) => {
        const ch = v.channel && v.channel !== 'main' ? ` #${v.channel}` : '';
        const delivered = v.deliveredTo.length ? ` -> delivered to: ${v.deliveredTo.join(', ')}` : '';
        const failed = v.failedDeliveries.length
          ? ` (failed: ${v.failedDeliveries.map((f) => `${f.target}: ${f.error}`).join('; ')})`
          : '';
        return [{ type: 'text', text: `Posted board #${v.seq}${ch} as @${v.fromName}${delivered}${failed}` }];
      },
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const caller = resolveCaller(ctx, exec);
      const entry = await postBoardMessage(
        caller.rootId,
        {
          fromId: caller.agent.id,
          fromName: caller.fromName,
          role: caller.role,
          channel: args?.channel,
          text: args?.text,
          refs: args?.refs,
        },
        { baseDir: boardBaseDir },
      );

      const deliveredTo = [];
      const failedDeliveries = [];
      const subagents = caller.subagents;
      const signal = exec?.signal || new AbortController().signal;

      if (subagents && typeof subagents.sendMessage === 'function' && entry.mentions.length > 0) {
        const targets = new Map(); // targetSessionId -> displayName
        for (const rawMention of entry.mentions) {
          const lower = rawMention.toLowerCase();
          if (lower === 'all') {
            targets.set(caller.rootId, 'coordinator');
            if (typeof subagents.listDescendants === 'function') {
              try {
                const desc = await subagents.listDescendants(caller.rootId, signal);
                if (Array.isArray(desc)) {
                  for (const item of desc) {
                    if (!item || item.kind === 'diagnostic' || !item.id) continue;
                    if (item.mode && item.mode !== 'continuable') continue;
                    targets.set(item.id, item.path || item.name || item.id.slice(0, 8));
                  }
                }
              } catch (err) {
                failedDeliveries.push({ target: 'all', error: String(err?.message || err) });
              }
            }
          } else if (lower === 'coordinator' || lower === 'lead') {
            targets.set(caller.rootId, 'coordinator');
          } else if (typeof subagents.resolveName === 'function') {
            try {
              const targetId = await subagents.resolveName(caller.agent, rawMention, signal);
              if (targetId) targets.set(targetId, rawMention);
            } catch (err) {
              failedDeliveries.push({ target: rawMention, error: String(err?.message || err) });
            }
          }
        }

        // 严禁发给自己（dsh-subagent 对 sender === target 抛 UNAUTHORIZED）
        targets.delete(caller.agent.id);

        if (targets.size > 0) {
          const relayText = formatBoardRelayText(entry);
          const pairs = [...targets.entries()];
          const settled = await Promise.allSettled(
            pairs.map(([targetId]) =>
              subagents.sendMessage(caller.agent, targetId, [{ type: 'text', text: relayText }], { signal }),
            ),
          );
          for (let i = 0; i < settled.length; i++) {
            const [, label] = pairs[i];
            if (settled[i].status === 'fulfilled') {
              deliveredTo.push(label);
            } else {
              failedDeliveries.push({
                target: label,
                error: String(settled[i].reason?.message || settled[i].reason || 'delivery failed'),
              });
            }
          }
        }
      }

      return {
        seq: entry.seq,
        channel: entry.channel,
        fromName: entry.fromName,
        mentions: entry.mentions,
        refs: entry.refs,
        deliveredTo,
        failedDeliveries,
      };
    },
  }), 'dsh-swarm: register swarm_board_post');

  // 2. swarm_board_read
  ctx.effect(() => ctx.tools.register({
    name: 'swarm_board_read',
    host: 'independent',
    description: 'Read messages from the persistent shared Swarm message board (oldest first). Pass `since` for incremental reads, `seqs` to fetch exact referenced posts (#4, #12), or `channel` to filter by topic.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        since: { type: 'integer', description: 'Return messages with seq > since.' },
        seqs: { type: 'array', items: { type: 'integer' }, description: 'Exact board post sequence numbers to fetch.' },
        channel: { type: 'string', description: 'Filter messages to one channel.' },
        limit: { type: 'integer', description: 'Max messages to return (default 20, max 200).' },
      },
      required: [],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          head: { type: 'integer' },
          channels: { type: 'array', items: { type: 'string' } },
          messages: { type: 'array', items: BOARD_MESSAGE_SCHEMA },
        },
        required: ['head', 'channels', 'messages'],
      },
      render: (_args, v) => {
        if (!v.messages.length) {
          return [{ type: 'text', text: `Swarm board (head=#${v.head}, channels=[${v.channels.join(', ')}]): no matching messages.` }];
        }
        const lines = [`Swarm board (head=#${v.head}, channels=[${v.channels.join(', ')}]):`];
        for (const m of v.messages) {
          const ch = m.channel && m.channel !== 'main' ? ` #${m.channel}` : '';
          lines.push(`#${m.seq}${ch} [@${m.fromName}${m.role ? `/${m.role}` : ''}]: ${m.text}`);
        }
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const caller = resolveCaller(ctx, exec);
      const res = await readBoard(caller.rootId, {
        since: args?.since,
        seqs: args?.seqs,
        channel: args?.channel,
        limit: args?.limit,
        baseDir: boardBaseDir,
      });
      return {
        head: res.head,
        channels: res.channels,
        messages: res.messages.map(sanitizeBoardMessageForSchema),
      };
    },
  }), 'dsh-swarm: register swarm_board_read');

  // 3. swarm_worktree
  ctx.effect(() => ctx.tools.register({
    name: 'swarm_worktree',
    host: 'independent',
    description: 'Manage isolated git worktrees for parallel Swarm coding workers (stored outside the repo under ~/.dsh/storages/dsh-swarm-worktrees/). Coordinator uses create/merge/remove; coding workers use enter to switch cwd & write-sandbox into their assigned worktree; all roles may inspect via list/status/diff. Never runs git push.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'enter', 'list', 'status', 'diff', 'merge', 'remove'],
          description: 'Worktree operation.',
        },
        name: {
          type: 'string',
          description: 'Worktree name (lowercase a-z0-9._-, required for create/enter/status/diff/merge/remove).',
        },
        baseRef: {
          type: 'string',
          description: 'Optional git base ref for create (defaults to HEAD).',
        },
        force: {
          type: 'boolean',
          description: 'Force remove dirty/unmerged worktree (remove action only).',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          message: { type: 'string' },
          error: { type: 'string' },
          worktree: WORKTREE_ITEM_SCHEMA,
          worktrees: { type: 'array', items: WORKTREE_ITEM_SCHEMA },
          stat: { type: 'string' },
          commits: { type: 'array', items: { type: 'string' } },
          diff: { type: 'string' },
          porcelain: { type: 'array', items: { type: 'string' } },
          conflictFiles: { type: 'array', items: { type: 'string' } },
          mergeCommit: { type: 'string' },
          aheadCount: { type: 'integer' },
          merged: { type: 'boolean' },
          removed: { type: 'boolean' },
        },
        required: ['ok', 'action'],
      },
      render: (_args, v) => {
        if (!v.ok) {
          return [{ type: 'text', text: `[swarm_worktree:${v.action}] FAILED: ${v.error || v.message || 'unknown error'}` }];
        }
        if (v.action === 'list') {
          const rows = v.worktrees || [];
          if (!rows.length) return [{ type: 'text', text: 'No Swarm worktrees for this session.' }];
          return [{
            type: 'text',
            text: rows.map((w) => `${w.name} [${w.status}] branch=${w.branch} head=${w.head} +${w.aheadCount} dirty=${w.dirtyCount} path=${w.path}`).join('\n'),
          }];
        }
        if (v.action === 'diff') {
          const parts = [v.message || `Diff for ${v.worktree?.name || ''}:`];
          if (v.commits?.length) parts.push(`Commits:\n${v.commits.join('\n')}`);
          if (v.stat) parts.push(`Stat:\n${v.stat}`);
          if (v.diff) parts.push(v.diff);
          return [{ type: 'text', text: parts.join('\n\n') }];
        }
        return [{ type: 'text', text: v.message || `[swarm_worktree:${v.action}] OK` }];
      },
    },
    isConcurrencySafe: (args) => ['list', 'status', 'diff'].includes(args?.action),
    async execute(args, exec) {
      const caller = resolveCaller(ctx, exec);
      const action = args?.action;
      const signal = exec?.signal || new AbortController().signal;

      if (['create', 'merge', 'remove'].includes(action) && caller.child) {
        throw new Error(`[Swarm worktree] Only Coordinator (root agent) may run "${action}". Ask @coordinator to manage worktree lifecycle.`);
      }
      if (action === 'enter' && (caller.role === 'verifier' || caller.role === 'monitor')) {
        throw new Error(`[Swarm worktree] Role "${caller.role}" is read-only and may not enter a writable worktree. Use action "list", "status", or "diff" instead.`);
      }

      if (action === 'list') {
        const list = await listWorktrees({ rootId: caller.rootId, baseDir: worktreeBaseDir });
        return { ok: true, action, worktrees: list, message: `Found ${list.length} worktree(s).` };
      }

      const wtName = args?.name;
      if (typeof wtName !== 'string' || !wtName.trim()) {
        throw new Error(`[swarm_worktree] "name" is required for action "${action}"`);
      }

      if (action === 'create') {
        const repoCwd = resolveRepoCwd(ctx, caller);
        const created = await createWorktree({
          rootId: caller.rootId,
          repoCwd,
          name: wtName,
          baseRef: args?.baseRef,
          baseDir: worktreeBaseDir,
        });
        const status = await worktreeStatus({ rootId: caller.rootId, name: created.name, baseDir: worktreeBaseDir });
        return {
          ok: true,
          action,
          worktree: {
            name: status.name,
            branch: status.branch,
            path: status.path,
            baseCommit: status.baseCommit,
            head: status.head,
            dirtyCount: status.dirtyCount,
            aheadCount: status.aheadCount,
            exists: status.exists,
            status: status.status,
          },
          message: `Created worktree "${created.name}" on branch ${created.branch} at ${created.path}`,
        };
      }

      if (action === 'enter') {
        const st = await worktreeStatus({ rootId: caller.rootId, name: wtName, baseDir: worktreeBaseDir });
        if (!st.exists) {
          throw new Error(`Worktree "${st.name}" does not exist on disk: ${st.path}`);
        }
        const wdSvc = ctx.get('workingDirectory');
        if (!wdSvc || typeof wdSvc.set !== 'function') {
          throw new Error('workingDirectory service is unavailable; cannot switch session cwd to worktree');
        }
        await wdSvc.set(caller.agent, st.path, signal);
        return {
          ok: true,
          action,
          worktree: {
            name: st.name,
            branch: st.branch,
            path: st.path,
            baseCommit: st.baseCommit,
            head: st.head,
            dirtyCount: st.dirtyCount,
            aheadCount: st.aheadCount,
            exists: st.exists,
            status: st.status,
          },
          message: `Entered worktree "${st.name}" (branch ${st.branch}). Working directory and write boundary are now ${st.path}.`,
        };
      }

      if (action === 'status') {
        const st = await worktreeStatus({ rootId: caller.rootId, name: wtName, baseDir: worktreeBaseDir });
        const { porcelain, commits, ...wt } = st;
        return {
          ok: true,
          action,
          worktree: wt,
          porcelain,
          commits,
          aheadCount: wt.aheadCount,
          message: `Worktree "${wt.name}" [${wt.status}] branch=${wt.branch} head=${wt.head} +${wt.aheadCount} dirty=${wt.dirtyCount}`,
        };
      }

      if (action === 'diff') {
        const d = await worktreeDiff({ rootId: caller.rootId, name: wtName, baseDir: worktreeBaseDir });
        const { porcelain, commits, stat, diff, truncated: _trunc, ...wt } = d;
        return {
          ok: true,
          action,
          worktree: wt,
          porcelain,
          commits,
          stat,
          diff,
          aheadCount: wt.aheadCount,
          message: `Diff for worktree "${wt.name}" (${wt.branch}, +${wt.aheadCount} commits, ${wt.dirtyCount} dirty)`,
        };
      }

      if (action === 'merge') {
        const repoCwd = resolveRepoCwd(ctx, caller);
        const res = await mergeWorktree({
          rootId: caller.rootId,
          repoCwd,
          name: wtName,
          baseDir: worktreeBaseDir,
        });
        if (!res.ok) {
          return {
            ok: false,
            action,
            merged: false,
            aheadCount: res.aheadCount,
            conflictFiles: res.conflictFiles,
            error: res.error,
          };
        }
        return {
          ok: true,
          action,
          merged: true,
          mergeCommit: res.mergeCommit,
          aheadCount: res.aheadCount,
          conflictFiles: [],
          message: res.alreadyUpToDate
            ? `Worktree "${res.name}" (${res.branch}) has no new commits to merge.`
            : `Merged "${res.branch}" (+${res.aheadCount} commits) into main repo at ${res.mergeCommit}.`,
        };
      }

      if (action === 'remove') {
        const repoCwd = resolveRepoCwd(ctx, caller);
        const res = await removeWorktree({
          rootId: caller.rootId,
          repoCwd,
          name: wtName,
          force: args?.force === true,
          baseDir: worktreeBaseDir,
        });
        return {
          ok: true,
          action,
          removed: true,
          message: `Removed worktree "${res.name}" (${res.branch}) at ${res.path}.`,
        };
      }

      throw new Error(`Unsupported swarm_worktree action: ${String(action)}`);
    },
  }), 'dsh-swarm: register swarm_worktree');
}
