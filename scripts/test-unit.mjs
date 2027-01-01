#!/usr/bin/env node
// Swarm 模式核心单元测试与回归测试（零依赖，直接 node scripts/test-unit.mjs 运行）

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply as hostApply, detectRoleForSession } from '../plugin-host.mjs';
import { buildSnapshot } from '../host-data.mjs';
import { ROLES, ROLE_PERSONA } from '../roles.js';
import {
  BOARD_RELAY_PREFIX,
  detectBoardDoneTag,
  extractRefs,
  formatBoardRelayText,
  normalizeChannel,
  parseBoardMentions,
  parseBoardRefs,
  postBoardMessage,
  readBoard,
} from '../swarm-board.mjs';
import {
  DEFAULT_WORKTREES_DIR,
  createWorktree,
  listWorktrees,
  mergeWorktree,
  removeWorktree,
  worktreeDiff,
  worktreeStatus,
} from '../swarm-worktree.mjs';
import { apply as toolsApply } from '../swarm-tools.mjs';
import './test-sidebar.mjs';
import './test-graph.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- 1. 静态声明与提示词检查（含 Fix #4 & #13e）----
const patchYml = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
assert(!/^\s*-\s+id:\s*agent-instructions\s*$/m.test(patchYml), 'swarm preset must NOT mount agent-instructions');
assert(patchYml.includes('id: swarm'), 'patch must declare preset id: swarm');
assert(patchYml.includes('wait_agent'), 'cordis.patch.yml must instruct stall-monitor to use wait_agent');
assert(!/stall-monitor[\s\S]{0,300}schedule_create/.test(patchYml), 'cordis.patch.yml must NOT instruct stall-monitor to call schedule_create');
assert(patchYml.includes('pending -> in_progress -> completed'), 'cordis.patch.yml must document team_task_update state transitions');
assert(patchYml.includes('首轮强制派工规则'), 'cordis.patch.yml must enforce Turn-1 dispatch');
assert(patchYml.includes('多源资料调研'), 'cordis.patch.yml must explicitly delegate multi-source research');
assert(patchYml.includes('ponytail'), 'cordis.patch.yml must explicitly override ponytail / lazy preferences');
assert(patchYml.includes('2～4 个不同的 `group`'), 'cordis.patch.yml must enforce multi-group splitting');
assert(patchYml.includes('VERDICT: PASS WITH NITS'), 'cordis.patch.yml must define VERDICT: PASS WITH NITS closure policy');
assert(patchYml.includes('重启/恢复接续规则'), 'cordis.patch.yml must document post-restart resume recovery rule');
assert(ROLES.verifier.includes('[BLOCKER]') && ROLES.verifier.includes('[NIT]'), 'ROLES.verifier must enforce [BLOCKER] vs [NIT]');
assert(ROLES.verifier.includes('VERDICT: PASS WITH NITS') && ROLES.verifier.includes('VERDICT: FAIL'), 'ROLES.verifier must enforce crisp VERDICT line');
assert(ROLE_PERSONA.verifier.includes('VERDICT: PASS'), 'ROLE_PERSONA.verifier must mention VERDICT');

assert(ROLES.monitor.includes('wait_agent'), 'ROLES.monitor must use wait_agent');
assert(ROLE_PERSONA.monitor.includes('wait_agent'), 'ROLE_PERSONA.monitor must mention wait_agent');
assert(!/`schedule_create`\s*创建/.test(ROLES.monitor), 'ROLES.monitor must NOT instruct calling schedule_create');
assert(!/`schedule_list`\s*找到/.test(ROLES.monitor), 'ROLES.monitor must NOT instruct calling schedule_list');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json must declare dsh.bundle.patch');
assert(pkg.dsh?.client?.platform === 'web', 'package.json must declare web client');
assert.equal(pkg.exports?.['./swarm-tools'], './swarm-tools.mjs', 'package.json must export ./swarm-tools');
for (const f of ['swarm-board.mjs', 'swarm-worktree.mjs', 'swarm-tools.mjs']) {
  assert(pkg.files.includes(f), `package.json files must include ${f}`);
}
assert(patchYml.includes('@local/dsh-swarm/swarm-tools'), 'cordis.patch.yml must mount @local/dsh-swarm/swarm-tools inside preset-swarm');
assert(!patchYml.includes('{{'), 'cordis.patch.yml must have zero {{ interpolation tokens');
assert(!fs.readFileSync(path.join(ROOT, 'roles.js'), 'utf8').includes('{{'), 'roles.js must have zero {{ interpolation tokens');
assert(!fs.readFileSync(path.join(ROOT, 'plugin-host.mjs'), 'utf8').includes('{{'), 'plugin-host.mjs must have zero {{ interpolation tokens');

// ---- 2. 模拟 Host ctx 工厂 ----
function createHarness({
  config = undefined,
  sessionQuery = {},
  subagents = {},
  sessionsMap = new Map(),
  agentsMap = new Map(),
  agentPresets = { presetForSession() { return null; } },
  agentTeams = { isEnabled() { return true; }, setEnabled() {} },
  workingDirectory = null,
} = {}) {
  const registeredSections = new Map();
  let preExecuteHandler = null;
  const agentCreatedHandlers = [];
  const sessionEventHandlers = [];
  const routes = new Map();

  const services = {
    sessionQuery,
    subagents,
    sessions: { get(id) { return sessionsMap.get(id); } },
    agents: { get(id) { return agentsMap.get(id); } },
    agentPresets,
    agentTeams,
    ...(workingDirectory ? { workingDirectory } : {}),
  };

  const mockScope = {
    systemPrompt: {
      section(def) {
        registeredSections.set(def.name, def);
        return () => { registeredSections.delete(def.name); };
      },
    },
    get(k) {
      if (k === 'connection') return this.connection;
      return services[k];
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
          return () => { routes.delete(route.path); };
        },
      },
    },
    effect(fn) { return fn(); },
  };

  const ctx = {
    get(k) { return services[k]; },
    logger: { warn() {} },
    inject(_deps, fn) { fn(mockScope); },
    effect(fn) { return fn(); },
    on(event, handler) {
      if (event === 'tools/pre-execute') preExecuteHandler = handler;
      if (event === 'agent/created') agentCreatedHandlers.push(handler);
      if (event === 'session/event') sessionEventHandlers.push(handler);
      return () => {};
    },
  };

  hostApply(ctx, config);
  return {
    get sectionDef() { return registeredSections.get('swarm:role'); },
    get coordinatorGuardDef() { return registeredSections.get('swarm:coordinator-guard'); },
    registeredSections,
    get preExecuteHandler() { return preExecuteHandler; },
    agentCreatedHandlers,
    sessionEventHandlers,
    routes,
    services,
    agentsMap,
    sessionsMap,
  };
}

function makeSession({
  id,
  origin = 'subagent',
  depth = 1,
  prompt,
  sourceKind = 'user',
  parentSession = origin === 'subagent' ? 'root-1' : undefined,
  cwd = '/workspace/test-proj',
  agentPreset = undefined,
  extraEvents = [],
  includeSpliced = true,
}) {
  const events = [];
  if (prompt && includeSpliced) {
    events.push({
      type: 'agent/inbox/spliced',
      seq: 0,
      time: 999,
      data: { inserted: [{ content: [{ type: 'text', text: prompt }], source: { kind: sourceKind } }] },
    });
  }
  if (prompt) {
    events.push({
      type: 'user/message',
      seq: 1,
      time: 1000,
      data: { content: [{ type: 'text', text: prompt }], source: { kind: sourceKind } },
    });
  }
  events.push(...extraEvents);
  return {
    id,
    header: {
      id,
      ...(origin ? { origin } : {}),
      delegationDepth: depth,
      createdAt: 1000,
      cwd,
      ...(agentPreset !== undefined ? { agentPreset } : {}),
      ...(parentSession !== undefined && parentSession !== null ? { parentSession } : {}),
    },
    snapshotEvents() { return events; },
  };
}

const h = createHarness();
assert(h.sectionDef && typeof h.sectionDef.text === 'function', 'role section must be registered');
assert(typeof h.preExecuteHandler === 'function', 'tools/pre-execute gate must be registered');

// ---- 3. 角色提示词注入边界 + Fix #8（锚定首行、仅看首条 brief、负缓存防劫持）----
const workerSess = makeSession({ id: 'w1', prompt: 'swarmRole: worker\nGroup: Engine\n修东西' });
const verifierSess = makeSession({ id: 'v1', prompt: 'swarmRole: verifier\n写测试' });
const monitorSess = makeSession({ id: 'm1', prompt: 'swarmRole: monitor\n巡检' });
const relayVerifierSess = makeSession({
  id: 'v-relay',
  sourceKind: 'agent-message',
  prompt: 'Agent lead sent a message: \nswarmRole: verifier\n请运行全量测试',
});
const normalChildSess = makeSession({ id: 'n1', prompt: '普通子任务，没有角色标签' });
const proseMentionSess = makeSession({
  id: 'n-prose',
  prompt: '请修复文档里关于 swarmRole: verifier 的说明，不要改别的',
});
const secondLineTagSess = makeSession({
  id: 'n-line2',
  prompt: '这是普通任务第一行\nswarmRole: verifier\n不是 Swarm 子成员',
});
const rootSess = makeSession({
  id: 'r1',
  origin: null,
  depth: 0,
  parentSession: null,
  prompt: 'swarmRole: worker\n根会话手输标签也不该当子成员',
});

assert(h.sectionDef.text({ session: workerSess }).includes('领域执行者'), 'worker role text injected');
assert(h.sectionDef.text({ session: verifierSess }).includes('独立质检员'), 'verifier role text injected');
assert(h.sectionDef.text({ session: monitorSess }).includes('防死锁巡检员'), 'monitor role text injected');
assert(h.sectionDef.text({ session: relayVerifierSess }).includes('独立质检员'), 'agent-message wrapped brief detected');
assert.equal(h.sectionDef.text({ session: normalChildSess }), '', 'normal child gets NO swarm prompt');
assert.equal(h.sectionDef.text({ session: proseMentionSess }), '', 'prose mentioning swarmRole must NOT hijack non-swarm child');
assert.equal(h.sectionDef.text({ session: secondLineTagSess }), '', 'swarmRole on line 2 must NOT hijack non-swarm child');
assert.equal(h.sectionDef.text({ session: rootSess }), '', 'root session never gets swarm role prompt');

// 后续消息（agent/inbox/spliced）不能劫持已检过首条简报的普通子会话（负缓存 + 仅首条）
const laterHijackSess = makeSession({ id: 'n-later', prompt: '普通第一条简报', includeSpliced: false });
assert.equal(h.sectionDef.text({ session: laterHijackSess }), '', 'first check caches negative role');
laterHijackSess.snapshotEvents().push({
  type: 'agent/inbox/spliced',
  seq: 2,
  time: 2000,
  data: { inserted: [{ content: [{ type: 'text', text: 'swarmRole: verifier\n尝试后续劫持' }] }] },
});
for (const fn of h.sessionEventHandlers) {
  fn(laterHijackSess, laterHijackSess.snapshotEvents().at(-1));
}
assert.equal(h.sectionDef.text({ session: laterHijackSess }), '', 'later spliced message must NOT hijack cached non-swarm child');
assert.equal(detectRoleForSession(laterHijackSess), '', 'detectRoleForSession only inspects first brief');

// ---- 4. Fix #1 & Fix #2：deployment:persona-prefix 覆盖 + WeakSet 冷恢复重绑 ----
function makeChildAgentMock(id, session) {
  const sections = [];
  const restrictions = [];
  return {
    id,
    session,
    sections,
    restrictions,
    ctx: {
      systemPrompt: {
        getSectionOrder(key) { return key === 'DEPLOYMENT_PERSONA_PREFIX' ? 0 : 99; },
        section(def) { sections.push(def); return () => {}; },
      },
      tools: {
        restrict(def) { restrictions.push(def); return () => {}; },
      },
      effect(fn) { return fn(); },
    },
  };
}

const freshPersonaSess = makeSession({ id: 'w-fresh-persona', prompt: 'swarmRole: worker\n专属测试简报' });
const childAgent1 = makeChildAgentMock('w-fresh-persona', freshPersonaSess);
h.agentsMap.set('w-fresh-persona', childAgent1);
for (const fn of h.sessionEventHandlers) {
  fn(freshPersonaSess, { type: 'agent/inbox/spliced', seq: 1, time: 1000, data: { inserted: [{ content: [{ type: 'text', text: 'swarmRole: worker\n修东西' }] }] } });
}
const childPersona1 = childAgent1.sections.find((s) => s.name === 'deployment:persona-prefix');
const childGuardShadow1 = childAgent1.sections.find((s) => s.name === 'swarm:coordinator-guard');
const childResumeShadow1 = childAgent1.sections.find((s) => s.name === 'swarm:resume-recovery');
assert.equal(childAgent1.sections.length, 3, 'persona override + coordinator-guard shadow + resume-recovery shadow bound once');
assert(childPersona1, 'must override deployment:persona-prefix');
assert.equal(childPersona1.order, 0, 'must use DEPLOYMENT_PERSONA_PREFIX order');
assert.equal('retirement' in childPersona1, false, 'persona override should omit retirement');
assert(childPersona1.text.includes('领域执行者'), 'child persona is role-specific');
assert(childGuardShadow1 && childGuardShadow1.text === '' && childGuardShadow1.order > 50, 'child MUST shadow/suppress swarm:coordinator-guard');
assert(childResumeShadow1 && childResumeShadow1.text === '' && childResumeShadow1.order > 60, 'child MUST shadow/suppress swarm:resume-recovery');
assert.deepEqual(childAgent1.restrictions, [{ deny: ['subagent', 'subagent_fork'] }], 'subagent tools denied');

// 同一 Agent 实例再次触发不重复绑定
for (const fn of h.agentCreatedHandlers) fn({ agent: childAgent1, source: 'startup' });
assert.equal(childAgent1.sections.length, 3, 'same Agent instance not bound twice');

// 冷恢复：新 Agent 对象、相同 agent.id、全新 agent.ctx → WeakSet 允许重新绑定！
const childAgent2 = makeChildAgentMock('w-fresh-persona', freshPersonaSess);
h.agentsMap.set('w-fresh-persona', childAgent2);
for (const fn of h.agentCreatedHandlers) fn({ agent: childAgent2, source: 'resume' });
assert.equal(childAgent2.sections.length, 3, 'cold-resumed Agent with same id MUST re-bind persona & guard shadows');
assert(childAgent2.sections.some((s) => s.name === 'deployment:persona-prefix'), 'cold-resumed Agent gets deployment:persona-prefix');
assert(childAgent2.sections.some((s) => s.name === 'swarm:coordinator-guard' && s.text === ''), 'cold-resumed Agent shadows swarm:coordinator-guard');
assert(childAgent2.sections.some((s) => s.name === 'swarm:resume-recovery' && s.text === ''), 'cold-resumed Agent shadows swarm:resume-recovery');
assert.equal(childAgent2.restrictions.length, 1, 'cold-resumed Agent gets tool restrictions');

// ---- 4b. Post-ponytail Coordinator Guard（order > 50，支持 startup 与 preset 切换，子代理绝不继承）----
{
  const guardDef = h.coordinatorGuardDef;
  assert(guardDef && typeof guardDef.text === 'function', 'swarm:coordinator-guard section must be registered');
  assert(guardDef.order > 50, 'swarm:coordinator-guard order must be > 50 (after ponytail)');

  // 启动即为 swarm 预设的根会话
  const swarmRoot = makeSession({ id: 'root-swarm-guard', origin: null, depth: 0, parentSession: null, agentPreset: 'swarm' });
  const guardText = guardDef.text({ session: swarmRoot });
  assert(guardText.includes('首轮强制派工'), 'root Swarm session receives Turn-1 dispatch guard');
  assert(guardText.includes('多源资料调研'), 'guard covers multi-source research');
  assert(guardText.includes('ponytail'), 'guard overrides ponytail');

  // 启动为 standard 的根会话不注入；通过 agent-preset/selected 切到 swarm 后立即生效；切回 standard 后立即消失
  const switchRoot = makeSession({ id: 'root-switch-guard', origin: null, depth: 0, parentSession: null, agentPreset: 'standard' });
  assert.equal(guardDef.text({ session: switchRoot }), '', 'standard root session gets NO coordinator guard');
  switchRoot.snapshotEvents().push({ type: 'agent-preset/selected', seq: 2, time: 1500, data: { agentPreset: 'swarm' } });
  assert(guardDef.text({ session: switchRoot }).includes('首轮强制派工'), 'switched-to-swarm root gets coordinator guard');
  switchRoot.snapshotEvents().push({ type: 'agent-preset/selected', seq: 3, time: 1600, data: { agentPreset: 'standard' } });
  assert.equal(guardDef.text({ session: switchRoot }), '', 'switched-back-to-standard root loses coordinator guard');

  // 子代理（即便 header.agentPreset === 'swarm'）绝不收到 coordinator-guard
  const swarmChild = makeSession({ id: 'child-swarm-guard', origin: 'subagent', depth: 1, parentSession: 'root-swarm-guard', agentPreset: 'swarm', prompt: 'swarmRole: worker\n调研任务' });
  assert.equal(guardDef.text({ session: swarmChild }), '', 'child session (delegationDepth > 0) must NEVER receive coordinator guard');
}

// ---- 5. 工具门控 + Fix #5（Move to、越界路径、macOS /private/var tmpdir、workingDirectory）----
async function runGate(harness, session, name, args = {}) {
  return harness.preExecuteHandler({ agent: { session }, name, arguments: args }, async () => ({ kind: 'allow' }));
}

// worker 可改业务文件、但不能派 subagent
assert.equal((await runGate(h, workerSess, 'write', { file_path: 'Sources/Foo.swift' })).kind, 'allow');
assert.equal((await runGate(h, workerSess, 'subagent', { prompt: 'x' })).kind, 'deny');

// verifier 不可改业务代码，可改测试与 $TMPDIR
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'Sources/Foo.swift' })).kind, 'deny');
assert.equal((await runGate(h, verifierSess, 'edit', { file_path: 'Sources/Engine/Policy.swift' })).kind, 'deny');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'checkBuild11.swift' })).kind, 'allow');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'tests/test_policy.py' })).kind, 'allow');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: os.tmpdir() + '/swarm-check/test1.py' })).kind, 'allow');
assert.equal((await runGate(h, verifierSess, 'subagent', { prompt: 'x' })).kind, 'deny');

// Fix #5a: *** Move to: 绕过必须拦截
const movePatch = [
  '*** Begin Patch',
  '*** Update File: tests/foo_test.js',
  '*** Move to: src/prod.js',
  '@@',
  '-old',
  '+new',
  '*** End Patch',
].join('\n');
assert.equal((await runGate(h, verifierSess, 'apply_patch', { input: movePatch })).kind, 'deny', 'verifier Move to prod file must be denied');

const moveToTestPatch = [
  '*** Begin Patch',
  '*** Update File: tests/a_test.js',
  '*** Move to: tests/b_test.js',
  '@@',
  '-old',
  '+new',
  '*** End Patch',
].join('\n');
assert.equal((await runGate(h, verifierSess, 'apply_patch', { input: moveToTestPatch })).kind, 'allow', 'verifier Move within tests/ allowed');

// Fix #5b: 工作区外路径（../other-proj/tests/x.js 和 /etc/test_x.sh）必须拦截
assert.equal((await runGate(h, verifierSess, 'write', { file_path: '../other-proj/tests/x.js' })).kind, 'deny', 'relative ../ escape must be denied');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: '/etc/test_x.sh' })).kind, 'deny', 'absolute out-of-workspace path must be denied');

// Fix (#68/#69): 工作区内 QA 报告目录/文件放行，但工作区外 QA 路径与 QA 目录下业务源码仍拦截
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'demo-app-qa/ACCEPTANCE_MATRIX.md' })).kind, 'allow', 'workspace demo-app-qa/ACCEPTANCE_MATRIX.md allowed');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'demo-app-qa/notes.md' })).kind, 'allow', 'workspace *-qa/*.md allowed');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'QA_REPORT.md' })).kind, 'allow', 'workspace QA_REPORT.md allowed');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'AUDIT_SUMMARY.md' })).kind, 'allow', 'workspace AUDIT_SUMMARY.md allowed');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: '../demo-app-qa/ACCEPTANCE_MATRIX.md' })).kind, 'deny', 'out-of-workspace ../demo-app-qa/ACCEPTANCE_MATRIX.md denied');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'demo-app-qa/src/app.js' })).kind, 'deny', 'demo-app-qa/src/app.js prod source denied');
assert.equal((await runGate(h, verifierSess, 'write', { file_path: 'src/app.js' })).kind, 'deny', 'src/app.js prod source denied');

// Fix #5c: macOS $TMPDIR realpath（/private/var/folders/...）必须放行
const realTmpDir = fs.realpathSync(os.tmpdir());
assert.equal((await runGate(h, verifierSess, 'write', { file_path: path.join(realTmpDir, 'swarm-v', 'check.py') })).kind, 'allow', 'realpath $TMPDIR must be allowed');
if (os.tmpdir().startsWith('/var/')) {
  assert.equal((await runGate(h, verifierSess, 'write', { file_path: path.join('/private' + os.tmpdir(), 'swarm-v', 'x.py') })).kind, 'allow', '/private/var tmpdir alias allowed');
}

// Fix #5d: 动态 workingDirectory 覆盖陈旧 header.cwd
const hWd = createHarness({
  workingDirectory: { get: () => '/workspace/dynamic-repo' },
});
const movedVerifierSess = makeSession({
  id: 'v-moved',
  prompt: 'swarmRole: verifier\n检查新目录',
  cwd: '/workspace/old-repo',
});
assert.equal(
  (await runGate(hWd, movedVerifierSess, 'write', { file_path: '/workspace/dynamic-repo/tests/ok_test.mjs' })).kind,
  'allow',
  'dynamic workingDirectory test file allowed',
);
assert.equal(
  (await runGate(hWd, movedVerifierSess, 'write', { file_path: '/workspace/old-repo/tests/stale_test.mjs' })).kind,
  'deny',
  'stale header.cwd outside dynamic workingDirectory denied',
);

// monitor 禁止写文件
assert.equal((await runGate(h, monitorSess, 'write', { file_path: '/tmp/a.md' })).kind, 'deny');
assert.equal((await runGate(h, monitorSess, 'team_task_list', {})).kind, 'allow');

// 非 Swarm 子会话完全放行
assert.equal((await runGate(h, normalChildSess, 'write', { file_path: 'Sources/Foo.swift' })).kind, 'allow');
assert.equal((await runGate(h, rootSess, 'subagent', { prompt: 'x' })).kind, 'allow');

// ---- 6. Fix #7：Team 自动开启（config.teamDefaultEnabled、ctx.get('agentPresets')、startup-only、agent-preset/selected）----
{
  // 6a. config.teamDefaultEnabled: false 应禁用自动开启
  const enabledCalls = [];
  const hOff = createHarness({
    config: { teamDefaultEnabled: false },
    agentTeams: { isEnabled: () => false, setEnabled: (ag, val) => enabledCalls.push({ id: ag.id, val }) },
  });
  const s = makeSession({ id: 'root-off', origin: null, depth: 0, parentSession: null, agentPreset: 'swarm' });
  for (const fn of hOff.agentCreatedHandlers) fn({ agent: { id: s.id, session: s, ctx: {} }, source: 'startup' });
  assert.equal(enabledCalls.length, 0, 'teamDefaultEnabled: false must not enable team');

  // 6b. startup 开启、resume 不强制开启、显式 team/mode 不覆盖、agent-preset/selected 切到 swarm 开启
  const calls = [];
  const hOn = createHarness({
    config: { teamDefaultEnabled: true },
    agentPresets: { presetForSession: (sess) => (sess.id === 'root-via-svc' ? 'swarm' : null) },
    agentTeams: { isEnabled: () => false, setEnabled: (ag, val) => calls.push({ id: ag.id, val }) },
  });

  // startup via ctx.get('agentPresets') (not ctx.agentPresets)
  const sStartup = makeSession({ id: 'root-via-svc', origin: null, depth: 0, parentSession: null });
  for (const fn of hOn.agentCreatedHandlers) fn({ agent: { id: sStartup.id, session: sStartup, ctx: {} }, source: 'startup' });
  assert.deepEqual(calls, [{ id: 'root-via-svc', val: true }], 'startup enables team via ctx.get(agentPresets)');

  // resume 不强制开启
  const sResume = makeSession({
    id: 'root-resume',
    origin: null,
    depth: 0,
    parentSession: null,
    agentPreset: 'swarm',
    extraEvents: [{ type: 'team/mode', seq: 2, time: 1100, data: { enabled: false } }],
  });
  for (const fn of hOn.agentCreatedHandlers) fn({ agent: { id: sResume.id, session: sResume, ctx: {} }, source: 'resume' });
  assert.equal(calls.length, 1, 'resume must NOT re-enable explicitly disabled team');

  // blank session switched from standard -> swarm via agent-preset/selected
  const sSwitch = makeSession({ id: 'root-switch', origin: null, depth: 0, parentSession: null, agentPreset: 'standard' });
  const rootAg = { id: sSwitch.id, session: sSwitch, ctx: {} };
  hOn.agentsMap.set(sSwitch.id, rootAg);
  for (const fn of hOn.sessionEventHandlers) {
    fn(sSwitch, { type: 'agent-preset/selected', seq: 5, time: 2000, data: { agentPreset: 'swarm' } });
  }
  assert.equal(calls.length, 2, 'agent-preset/selected swarm enables team');
  assert.deepEqual(calls[1], { id: 'root-switch', val: true });
}

// ---- 7. Fix #3：/api/dsh-swarm/sessions（标题、recency 排序、preset 切换检测、sessionQuery 守卫、lease 释放）----
{
  // 7a. sessionQuery 缺失时不抛未捕获异常
  const hNoSq = createHarness({ sessionQuery: null });
  const routeNoSq = hNoSq.routes.get('/api/dsh-swarm/sessions');
  const resNoSq = await (await routeNoSq.fetch(new Request('http://local/api/dsh-swarm/sessions', { method: 'POST', body: '{}' }))).json();
  assert.equal(resNoSq.ok, false);
  assert.equal(resNoSq.error.code, 'swarm/service-unavailable');

  // 7b. 真实 DSH listSessions() 返回仅 { header, live, persisted }，依赖 readTitleSnapshots + observeSession
  let disposedCount = 0;
  const hSess = createHarness({
    sessionQuery: {
      async listSessions() {
        return [
          { header: { id: 'sess-new-std', createdAt: 2000, agentPreset: 'standard' }, live: false, persisted: true },
          { header: { id: 'sess-old-switched', createdAt: 1000 }, live: false, persisted: true },
          { header: { id: 'sess-child', createdAt: 3000, origin: 'subagent', parentSession: 'sess-old-switched' }, live: false, persisted: true },
        ];
      },
      async readTitleSnapshots(ids) {
        return ids.map((id) => ({
          sessionId: id,
          status: 'fulfilled',
          value: { session: { id }, title: id === 'sess-old-switched' ? { title: '老会话切 Swarm' } : { title: '普通新会话' } },
        }));
      },
      async observeSession(id) {
        const isSwitched = id === 'sess-old-switched';
        return {
          source: 'prepared',
          header: { id },
          projections: isSwitched
            ? { agentPreset: 'swarm', sessionListMetadata: { blank: false, lastPromptAt: 9000 }, agentTeam: { enabled: true, tasks: [{ id: 'task-1' }] } }
            : { agentPreset: 'standard', sessionListMetadata: { blank: false, lastPromptAt: 2100 }, agentTeam: { enabled: false, tasks: [] } },
          events: isSwitched
            ? [{ type: 'agent-preset/selected', seq: 1, time: 1500, data: { agentPreset: 'swarm' } }, { type: 'team/task', seq: 2, time: 8500, data: { task: { id: 'task-1' } } }]
            : [{ type: 'user/message', seq: 1, time: 2100, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } }],
          [Symbol.dispose]() { disposedCount += 1; },
        };
      },
    },
    subagents: { async listDescendants() { return []; } },
  });

  const route = hSess.routes.get('/api/dsh-swarm/sessions');
  const res = await (await route.fetch(new Request('http://local/api/dsh-swarm/sessions', { method: 'POST', body: JSON.stringify({ limit: 20 }) }))).json();
  assert.equal(res.ok, true);
  assert.equal(res.data.length, 2, 'subagent filtered out');
  assert.equal(res.data[0].id, 'sess-old-switched', 'sorted by lastActive (lastPromptAt=9000) before newer createdAt (2100)');
  assert.equal(res.data[0].title, '老会话切 Swarm', 'title populated via readTitleSnapshots');
  assert.equal(res.data[0].agentPreset, 'swarm', 'preset switch detected');
  assert.equal(res.data[0].hasSwarmActivity, true, 'switched swarm + team tasks flagged active');
  assert.equal(res.data[0].hasTeamTasks, true, 'team tasks detected');
  assert.equal(res.data[0].lastActive, 9000);
  assert.equal(res.data[1].title, '普通新会话');
  assert.equal(res.data[1].hasSwarmActivity, false);
  assert.equal(disposedCount, 2, 'all observeSession leases must be disposed');
}

// ---- 8. buildSnapshot 回归测试（Fix #6, #9, #10, #11, #12, #13a/b/c）----
const DELIVERY_BOILERPLATE =
  'Your final answer is delivered automatically if your parent is still online. Include the result and relevant evidence in that answer; the parent does not receive your full transcript, tool output, or reasoning.';

const snap = await buildSnapshot({
  sessionQuery: {
    async readSession(id) {
      if (id === 'r1') {
        return {
          session: { id: 'r1', createdAt: 500, cwd: '/workspace/test-proj', agentPreset: 'swarm' },
          inheritedEventCount: 0,
          events: [
            { type: 'user/message', seq: 1, time: 600, data: { content: [{ type: 'text', text: '帮我测试 Swarm' }], source: { kind: 'user' } } },
            // Fix #13a: revision 2 has earlier timestamp than revision 1 — higher revision MUST win!
            { type: 'team/task', seq: 2, time: 750, data: { version: 2, teamId: 'r1', task: { id: 'task-1', revision: 1, subject: '旧标题', description: 'group: Engine\ncheck', status: 'pending', ownerName: 'probe-auditor', ownerId: 'w-audit', blockedBy: [], writeScopes: [] } } },
            { type: 'team/task', seq: 3, time: 700, data: { version: 2, teamId: 'r1', task: { id: 'task-1', revision: 2, subject: '新标题', description: 'group: Engine\ncheck', status: 'in_progress', ownerName: 'probe-auditor', ownerId: 'w-audit', blockedBy: [], writeScopes: [] } } },
            // Fix #13b: w-multi owns 2 in_progress tasks in GroupB and 1 in GroupA with identical updatedAt → GroupB wins (descending)
            { type: 'team/task', seq: 4, time: 900, data: { version: 2, teamId: 'r1', task: { id: 'task-a1', revision: 1, subject: 'A1', description: 'group: GroupA\n', status: 'in_progress', ownerName: 'multi', ownerId: 'w-multi', blockedBy: [], writeScopes: [] } } },
            { type: 'team/task', seq: 5, time: 900, data: { version: 2, teamId: 'r1', task: { id: 'task-b1', revision: 1, subject: 'B1', description: 'group: GroupB\n', status: 'in_progress', ownerName: 'multi', ownerId: 'w-multi', blockedBy: [], writeScopes: [] } } },
            { type: 'team/task', seq: 6, time: 900, data: { version: 2, teamId: 'r1', task: { id: 'task-b2', revision: 1, subject: 'B2', description: 'group: GroupB\n', status: 'in_progress', ownerName: 'multi', ownerId: 'w-multi', blockedBy: [], writeScopes: [] } } },
            // Fix #9: subagent-settled — error with [done] text -> doneTag: false; empty closing msg -> skipped; completed -> doneTag: true
            {
              type: 'user/message', seq: 7, time: 1100,
              data: {
                source: { kind: 'subagent-settled', stopReason: 'error', senderSessionId: 'w-audit' },
                content: [
                  { type: 'text', text: 'Background subagent probe-auditor failed before it finished.' },
                  { type: 'text', text: 'Its closing message:' },
                  { type: 'text', text: '崩溃了，未完成 [done]' },
                ],
              },
            },
            {
              type: 'user/message', seq: 8, time: 1200,
              data: {
                source: { kind: 'subagent-settled', stopReason: 'aborted', senderSessionId: 'w-audit' },
                content: [
                  { type: 'text', text: 'Background subagent probe-auditor was stopped before it finished.' },
                  { type: 'text', text: 'It left no closing message.' },
                ],
              },
            },
            {
              type: 'user/message', seq: 9, time: 1300,
              data: {
                source: { kind: 'subagent-settled', stopReason: 'completed', senderSessionId: 'w-unowned' },
                content: [
                  { type: 'text', text: 'Background subagent helper finished and will do no further work unless you send it more.' },
                  { type: 'text', text: 'Its closing message:' },
                  { type: 'text', text: '全部检查完成，结果正常。' },
                ],
              },
            },
          ],
        };
      }
      if (id === 'w-audit') {
        return {
          session: { id: 'w-audit', createdAt: 800, parentSession: 'r1', origin: 'subagent', delegationDepth: 1 },
          inheritedEventCount: 0,
          events: [
            // Fix #10 & #12: agent-message brief with glued delivery guidance, no swarmRole tag, name probe-auditor → worker!
            {
              type: 'user/message', seq: 1, time: 800,
              data: {
                source: { kind: 'agent-message', senderSessionId: 'r1' },
                content: [
                  { type: 'text', text: 'Agent lead sent a message: ' },
                  { type: 'text', text: 'Group: Engine\n请只读审计探针模块。' },
                  { type: 'text', text: DELIVERY_BOILERPLATE },
                ],
              },
            },
            // Fix #6: usage with cacheReadTokens + totalTokens
            {
              type: 'assistant/message', seq: 2, time: 850,
              data: {
                model: 'claude-sonnet-4-5',
                usage: { inputTokens: 909, outputTokens: 737, cacheReadTokens: 71168, totalTokens: 72814 },
                content: [{ type: 'text', text: '审计完成' }],
              },
            },
          ],
        };
      }
      if (id === 'w-unowned') {
        return {
          session: { id: 'w-unowned', createdAt: 820, parentSession: 'r1', origin: 'subagent', delegationDepth: 1 },
          inheritedEventCount: 0,
          events: [
            // Fix #12: explicit swarmRole: verifier via agent-message + Fix #11: Group: engine (case-insensitive fallback)
            {
              type: 'user/message', seq: 1, time: 820,
              data: {
                source: { kind: 'agent-message', senderSessionId: 'r1' },
                content: [
                  { type: 'text', text: 'Agent lead sent a message: ' },
                  { type: 'text', text: 'swarmRole: verifier\nGroup: engine\n独立验证引擎组' },
                  { type: 'text', text: DELIVERY_BOILERPLATE },
                ],
              },
            },
            // Fix #6 fallback: no totalTokens, sum input+output+cacheRead+cacheWrite
            {
              type: 'assistant/message', seq: 2, time: 860,
              data: {
                usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 4000, cacheWriteTokens: 850 },
                content: [{ type: 'text', text: '验证完成' }],
              },
            },
          ],
        };
      }
      if (id === 'w-monitor') {
        return {
          session: { id: 'w-monitor', createdAt: 830, parentSession: 'r1', origin: 'subagent', delegationDepth: 1 },
          inheritedEventCount: 0,
          events: [
            // Fix #13c: model/selection populates model before any assistant/message
            { type: 'model/selection', seq: 0, time: 825, data: { provider: 'deepseek', model: 'deepseek-reasoner' } },
            {
              type: 'user/message', seq: 1, time: 830,
              data: {
                source: { kind: 'agent-message', senderSessionId: 'r1' },
                content: [
                  { type: 'text', text: 'Agent lead sent a message: ' },
                  { type: 'text', text: 'swarmRole: monitor\n巡检团队停滞状态' },
                ],
              },
            },
          ],
        };
      }
      if (id === 'w-multi') {
        return {
          session: { id: 'w-multi', createdAt: 840, parentSession: 'r1', origin: 'subagent', delegationDepth: 1 },
          inheritedEventCount: 0,
          events: [
            { type: 'user/message', seq: 1, time: 840, data: { content: [{ type: 'text', text: 'swarmRole: worker\n多任务执行' }], source: { kind: 'user' } } },
          ],
        };
      }
      return null;
    },
    async readTitle() { return { title: '测试会话' }; },
  },
  subagents: {
    async listDescendants() {
      return [
        { id: 'w-audit', parentId: 'r1', depth: 1, name: 'probe-auditor' },
        { id: 'w-unowned', parentId: 'r1', depth: 1, name: 'helper' },
        { id: 'w-monitor', parentId: 'r1', depth: 1, name: 'stall-monitor' },
        { id: 'w-multi', parentId: 'r1', depth: 1, name: 'multi' },
      ];
    },
  },
  sessions: { get() { return undefined; } },
  agents: { get() { return undefined; } },
}, 'r1', { fresh: true });

assert.equal(snap.rootId, 'r1');
assert.equal(snap.members.length, 5, 'root + 4 children');

const mAudit = snap.members.find((m) => m.id === 'w-audit');
const mUnowned = snap.members.find((m) => m.id === 'w-unowned');
const mMonitor = snap.members.find((m) => m.id === 'w-monitor');

// Fix #6: token accounting
assert.equal(mAudit.tokens, 72814, 'usageTokens must prefer totalTokens (72814) over input+output (1646)');
assert.equal(mUnowned.tokens, 5000, 'usageTokens fallback must include cacheReadTokens + cacheWriteTokens');

// Fix #10: glued delivery guidance stripped from brief & brief event
assert(!mAudit.brief.includes('Your final answer is delivered automatically'), 'child brief must strip delivery guidance');
assert(!mUnowned.brief.includes('Your final answer is delivered automatically'), 'verifier brief must strip delivery guidance');
const auditBriefEv = snap.events.find((e) => e.kind === 'brief' && e.toId === 'w-audit');
assert(auditBriefEv && !auditBriefEv.text.includes('Your final answer is delivered automatically'), 'brief event must strip delivery guidance');

// Fix #12: detectRole handles agent-message & does NOT classify probe-auditor as verifier
assert.equal(mAudit.role, 'worker', 'probe-auditor without swarmRole tag must be worker, not verifier');
assert.equal(mUnowned.role, 'verifier', 'agent-message swarmRole: verifier must be detected');
assert.equal(mMonitor.role, 'monitor', 'agent-message swarmRole: monitor must be detected');

// Fix #13c: model/selection
assert.equal(mMonitor.model, 'deepseek-reasoner', 'model/selection must populate member model');

// Fix #13a: latestTaskMap revision-first + exposes revision
const task1 = snap.tasks.find((t) => t.id === 'task-1');
assert.equal(task1.revision, 2, 'task exposes revision and picks higher revision over higher time');
assert.equal(task1.subject, '新标题');
assert.equal(task1.status, 'in_progress');

// Fix #11 & #13b: buildGroups fallback + descending inProgress tie-breaker
const engineGroup = snap.groups.find((g) => g.name === 'Engine');
const monitorGroup = snap.groups.find((g) => g.name === 'Monitor');
const groupB = snap.groups.find((g) => g.name === 'GroupB');
assert(engineGroup && engineGroup.memberIds.includes('w-audit'), 'owned worker in Engine group');
assert(engineGroup.memberIds.includes('w-unowned'), 'ungrouped member with Group: engine joins existing Engine group (case-insensitive)');
assert(monitorGroup && monitorGroup.memberIds.includes('w-monitor'), 'stall-monitor without owned tasks attaches to Monitor group');
assert(groupB && groupB.memberIds.includes('w-multi'), 'tie-breaker assigns member to group with MORE in_progress tasks (descending)');

// Fix #9: subagent-settled stopReason & closing-message filtering
const errSettledEv = snap.events.find((e) => e.kind === 'message' && e.text.includes('崩溃了'));
assert(errSettledEv, 'error settled message kept');
assert.equal(errSettledEv.doneTag, false, 'error stopReason must have doneTag: false even if text has [done]');
assert(!snap.events.some((e) => /It left no closing message/i.test(e.text)), 'empty closing message must NOT leak');
const okSettledEv = snap.events.find((e) => e.kind === 'message' && e.text.includes('全部检查完成'));
assert(okSettledEv && okSettledEv.doneTag === true, 'completed stopReason must have doneTag: true');

// Fix (#29/#30): buildSnapshot agentPreset prefers the latest agent-preset/selected over rootHeader.agentPreset
{
  const switchedSnap = await buildSnapshot({
    sessionQuery: {
      async readSession() {
        return {
          session: { id: 'r-switched', createdAt: 500, cwd: '/tmp', agentPreset: 'standard' },
          inheritedEventCount: 0,
          events: [
            { type: 'agent-preset/selected', seq: 2, time: 520, data: { agentPreset: 'research' } },
            { type: 'agent-preset/selected', seq: 5, time: 550, data: { agentPreset: 'swarm' } },
          ],
        };
      },
      async readTitle() { return { title: '切换 Swarm' }; },
    },
    subagents: { async listDescendants() { return []; } },
    sessions: { get() { return undefined; } },
    agents: { get() { return undefined; } },
  }, 'r-switched', { fresh: true });
  assert.equal(switchedSnap.agentPreset, 'swarm', 'latest agent-preset/selected must take priority over rootHeader.agentPreset');
}

// Fix (#33): delayed relay dedup (>15s), bogus @512K mention filtering, coordinator task toName normalization, and negative QA verdict doneTag
{
  const liveEdgeSnap = await buildSnapshot({
    sessionQuery: {
      async readSession(id) {
        if (id === 'r-edge') {
          return {
            session: { id: 'r-edge', createdAt: 1000, cwd: '/tmp', agentPreset: 'swarm' },
            inheritedEventCount: 0,
            events: [
              // Task owned by root ('lead') should emit toName: 'coordinator'
              { type: 'team/task', seq: 1, time: 1100, data: { version: 2, teamId: 'r-edge', task: { id: 't-lead', revision: 1, subject: '汇总报告', description: 'group: 汇总\n', status: 'in_progress', ownerId: 'r-edge', ownerName: 'lead', blockedBy: [], writeScopes: [] } } },
              // send_message at t=2000; worker receives relay 45s later at t=47000 → MUST dedup to 1 event
              { type: 'tool/call', seq: 2, time: 2000, data: { callId: 'c1', name: 'send_message', arguments: { agent: 'scout', message: '同步信息：TPS@512K 与 prefill@d524288 供 @scout 参考' } } },
              // QA verifier settles with VERDICT: FAIL and VERDICT: PASS WITH NITS
              {
                type: 'user/message', seq: 3, time: 50000,
                data: {
                  source: { kind: 'subagent-settled', stopReason: 'completed', senderSessionId: 'v-qa' },
                  content: [
                    { type: 'text', text: 'Background subagent qa-v finished.' },
                    { type: 'text', text: 'Its closing message:' },
                    { type: 'text', text: 'VERDICT: FAIL\n- [BLOCKER] 数值不一致' },
                  ],
                },
              },
              {
                type: 'user/message', seq: 4, time: 60000,
                data: {
                  source: { kind: 'subagent-settled', stopReason: 'completed', senderSessionId: 'v-qa' },
                  content: [
                    { type: 'text', text: 'Background subagent qa-v finished.' },
                    { type: 'text', text: 'Its closing message:' },
                    { type: 'text', text: 'VERDICT: PASS WITH NITS\n- [NIT] 缩进微调' },
                  ],
                },
              },
            ],
          };
        }
        if (id === 'w-scout') {
          return {
            session: { id: 'w-scout', createdAt: 1050, parentSession: 'r-edge', origin: 'subagent', delegationDepth: 1 },
            inheritedEventCount: 0,
            events: [
              { type: 'user/message', seq: 1, time: 1050, data: { source: { kind: 'agent-message', senderSessionId: 'r-edge' }, content: [{ type: 'text', text: 'Agent lead sent a message: ' }, { type: 'text', text: 'swarmRole: worker\nGroup: 调研\n查 TPS@512K' }] } },
              // Delayed relay arriving 45s after send_message
              { type: 'user/message', seq: 2, time: 47000, data: { source: { kind: 'agent-message', senderSessionId: 'r-edge' }, content: [{ type: 'text', text: 'Agent lead sent a message: ' }, { type: 'text', text: '同步信息：TPS@512K 与 prefill@d524288 供 @scout 参考' }] } },
            ],
          };
        }
        if (id === 'v-qa') {
          return {
            session: { id: 'v-qa', createdAt: 1060, parentSession: 'r-edge', origin: 'subagent', delegationDepth: 1 },
            inheritedEventCount: 0,
            events: [
              { type: 'user/message', seq: 1, time: 1060, data: { source: { kind: 'agent-message', senderSessionId: 'r-edge' }, content: [{ type: 'text', text: 'Agent lead sent a message: ' }, { type: 'text', text: 'swarmRole: verifier\nGroup: 独立核验 QA\n核验报告' }] } },
            ],
          };
        }
        return null;
      },
      async readTitle() { return { title: '边缘回归' }; },
    },
    subagents: {
      async listDescendants() {
        return [
          { id: 'w-scout', parentId: 'r-edge', depth: 1, name: 'scout' },
          { id: 'v-qa', parentId: 'r-edge', depth: 1, name: 'qa-v' },
        ];
      },
    },
    sessions: { get() { return undefined; } },
    agents: { get() { return undefined; } },
  }, 'r-edge', { fresh: true });

  const relayMsgs = liveEdgeSnap.events.filter((e) => e.kind === 'message' && e.text.includes('同步信息'));
  assert.equal(relayMsgs.length, 1, 'delayed relay arriving 45s after send_message must be deduplicated');
  assert.deepEqual(relayMsgs[0].mentions, ['scout'], 'mentions must filter out TPS@512K / prefill@d524288 and keep @scout');

  const leadTaskEv = liveEdgeSnap.events.find((e) => e.kind === 'task' && e.taskId === 't-lead');
  assert.equal(leadTaskEv.toName, 'coordinator', 'root-owned task event normalizes lead -> coordinator');

  const qaFailEv = liveEdgeSnap.events.find((e) => e.kind === 'message' && e.text.includes('VERDICT: FAIL'));
  const qaPassNitsEv = liveEdgeSnap.events.find((e) => e.kind === 'message' && e.text.includes('VERDICT: PASS WITH NITS'));
  assert.equal(qaFailEv.doneTag, false, 'VERDICT: FAIL must NOT be marked doneTag: true');
  assert.equal(qaPassNitsEv.doneTag, true, 'VERDICT: PASS WITH NITS is marked doneTag: true');
}

// ---- 9. Swarm v2: Persistent Shared Board (swarm-board.mjs) ----
{
  const tmpBoardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-swarm-board-test-'));
  try {
    assert.equal(normalizeChannel('#API_Design!'), 'api_design');
    assert.equal(normalizeChannel('   '), 'main');
    assert.deepEqual(parseBoardMentions('Hi @qa-verifier check TPS@512K and prefill@d524288 @512K @coordinator'), ['qa-verifier', 'coordinator']);
    assert.deepEqual(parseBoardRefs('See #4 and #12 (not foo#99)', [4, 20]), [4, 12, 20]);
    assert.deepEqual(extractRefs('Fixes PR #71242 and follows #4', 10), [4], 'extractRefs caps against maxSeq and drops GitHub PR #71242');
    assert.deepEqual(extractRefs('Fixes PR #71242 and follows #4'), [4], 'extractRefs without maxSeq caps at < 10000 and drops #71242');
    assert.equal(detectBoardDoneTag('@coordinator [done] finished'), true);
    assert.equal(detectBoardDoneTag('VERDICT: PASS WITH NITS\n- [NIT] typo'), true);
    assert.equal(detectBoardDoneTag('VERDICT: FAIL\n- [BLOCKER] broken [done]'), false);

    // Concurrent writes serialize cleanly with monotonic seq 1..3
    const [p1, p2, p3] = await Promise.all([
      postBoardMessage('sess-board-1', { fromId: 'w1', fromName: 'engine', role: 'worker', text: '@qa-verifier API ready (PR #71242)' }, { baseDir: tmpBoardDir }),
      postBoardMessage('sess-board-1', { fromId: 'v1', fromName: 'qa-verifier', role: 'verifier', channel: 'QA', text: '@engine #1 VERDICT: PASS WITH NITS (ref PR #71242)' }, { baseDir: tmpBoardDir }),
      postBoardMessage('sess-board-1', { fromId: 'root', fromName: 'coordinator', role: 'coordinator', text: '@all #2 closing soon' }, { baseDir: tmpBoardDir }),
    ]);
    assert.deepEqual([p1.seq, p2.seq, p3.seq], [1, 2, 3], 'serialized monotonic board seqs');
    assert.deepEqual(p1.refs, [], 'post #1 ignores GitHub PR #71242 (maxSeq=0)');
    assert.equal(p2.channel, 'qa');
    assert.deepEqual(p2.refs, [1], 'post #2 keeps #1 and ignores #71242');
    assert.equal(p2.doneTag, true);

    const allRead = await readBoard('sess-board-1', { baseDir: tmpBoardDir });
    assert.equal(allRead.head, 3);
    assert.deepEqual(allRead.channels, ['main', 'qa']);
    assert.equal(allRead.messages.length, 3);

    const since1 = await readBoard('sess-board-1', { since: 1, baseDir: tmpBoardDir });
    assert.deepEqual(since1.messages.map((m) => m.seq), [2, 3]);

    const seqsOnly = await readBoard('sess-board-1', { seqs: [1, 3], baseDir: tmpBoardDir });
    assert.deepEqual(seqsOnly.messages.map((m) => m.seq), [1, 3]);

    const qaOnly = await readBoard('sess-board-1', { channel: 'qa', baseDir: tmpBoardDir });
    assert.deepEqual(qaOnly.messages.map((m) => m.seq), [2]);
  } finally {
    fs.rmSync(tmpBoardDir, { recursive: true, force: true });
  }
}

// ---- 10. Swarm v2: Tools Schema Check (DSH assertToolDefinition) + Board Peer Delivery + Worktree Lifecycle ----
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-swarm-v2-test-'));
  const repoDir = path.join(tmpDir, 'repo');
  const boardDir = path.join(tmpDir, 'boards');
  const wtBaseDir = path.join(tmpDir, 'worktrees');
  try {
    // Init local temp git repo (zero network!)
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@local.invalid'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Swarm Test'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'app.txt'), 'line1\nline2\n', 'utf8');
    execFileSync('git', ['add', 'app.txt'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir });

    const registeredTools = new Map();
    const sentMessages = [];
    const cwdUpdates = [];

    const rootSessV2 = makeSession({ id: 'root-v2', origin: null, depth: 0, parentSession: null, cwd: repoDir, agentPreset: 'swarm' });
    const workerSessV2 = makeSession({ id: 'w-v2', origin: 'subagent', depth: 1, parentSession: 'root-v2', cwd: repoDir, prompt: 'swarmRole: worker\n编码任务' });
    const verifierSessV2 = makeSession({ id: 'v-v2', origin: 'subagent', depth: 1, parentSession: 'root-v2', cwd: repoDir, prompt: 'swarmRole: verifier\n独立验收' });
    const monitorSessV2 = makeSession({ id: 'm-v2', origin: 'subagent', depth: 1, parentSession: 'root-v2', cwd: repoDir, prompt: 'swarmRole: monitor\n巡检' });

    const rootAgentV2 = { id: 'root-v2', session: rootSessV2, ctx: {} };
    const workerAgentV2 = { id: 'w-v2', session: workerSessV2, ctx: {} };
    const verifierAgentV2 = { id: 'v-v2', session: verifierSessV2, ctx: {} };
    const monitorAgentV2 = { id: 'm-v2', session: monitorSessV2, ctx: {} };

    const toolsServices = {
      subagents: {
        rootOf: () => rootAgentV2,
        namesOf: (ag) => ({
          self: ag.id === 'w-v2' ? 'worker-1' : ag.id === 'v-v2' ? 'qa-verifier' : ag.id === 'm-v2' ? 'stall-monitor' : 'lead',
        }),
        async resolveName(_sender, name) {
          if (name === 'worker-1') return 'w-v2';
          if (name === 'qa-verifier') return 'v-v2';
          if (name === 'stall-monitor') return 'm-v2';
          if (name === 'lead' || name === 'coordinator') return 'root-v2';
          throw new Error(`Unknown agent: ${name}`);
        },
        async listDescendants() {
          return [
            { id: 'w-v2', name: 'worker-1', path: 'worker-1', mode: 'continuable' },
            { id: 'v-v2', name: 'qa-verifier', path: 'qa-verifier', mode: 'continuable' },
          ];
        },
        async sendMessage(sender, targetId, content, options) {
          assert(options && options.signal, 'sendMessage MUST receive options.signal');
          assert.notEqual(sender.id, targetId, 'sendMessage MUST NOT target self');
          sentMessages.push({ from: sender.id, to: targetId, text: content[0]?.text || '' });
        },
      },
      workingDirectory: {
        get: () => repoDir,
        async set(ag, dir, signal) {
          assert(signal, 'workingDirectory.set MUST receive signal');
          cwdUpdates.push({ agentId: ag.id, dir });
        },
      },
    };

    const toolsCtx = {
      get: (k) => toolsServices[k],
      effect: (fn) => fn(),
      tools: {
        register(def) {
          // Strict DSH assertToolDefinition checks
          assert.equal(typeof def.name, 'string');
          assert.equal(def.host, 'independent');
          assert.equal(typeof def.description, 'string');
          assert.equal(def.parameters?.type, 'object');
          assert.equal(def.parameters?.additionalProperties, false);
          assert(Array.isArray(def.parameters?.required), `${def.name} parameters.required must be an array`);
          assert.equal(def.output?.schema?.type, 'object', `${def.name} must define output.schema`);
          assert.equal(def.output?.schema?.additionalProperties, false);
          assert.equal(typeof def.output?.render, 'function', `${def.name} must define output.render`);
          assert.equal(typeof def.execute, 'function');
          registeredTools.set(def.name, def);
          return () => { registeredTools.delete(def.name); };
        },
      },
    };

    toolsApply(toolsCtx, { boardBaseDir: boardDir, worktreeBaseDir: wtBaseDir });
    assert.deepEqual([...registeredTools.keys()].sort(), ['swarm_board_post', 'swarm_board_read', 'swarm_worktree']);

    const postTool = registeredTools.get('swarm_board_post');
    const readTool = registeredTools.get('swarm_board_read');
    const wtTool = registeredTools.get('swarm_worktree');
    const ac = new AbortController();

    // 10a. Peer-to-peer board post: worker mentions @qa-verifier + @worker-1 (self!) -> delivers to qa-verifier ONLY, filters out self
    const postRes = await postTool.execute(
      { text: '@qa-verifier @worker-1 ready for review in worktree', channel: 'handoff' },
      { agent: workerAgentV2, signal: ac.signal },
    );
    assert.equal(postRes.seq, 1);
    assert.equal(postRes.channel, 'handoff');
    assert.deepEqual(postRes.deliveredTo, ['qa-verifier']);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].to, 'v-v2');
    assert(sentMessages[0].text.startsWith(BOARD_RELAY_PREFIX), 'relay uses BOARD_RELAY_PREFIX');
    const renderedPost = postTool.output.render({}, postRes);
    assert(Array.isArray(renderedPost) && renderedPost[0]?.type === 'text');

    // @all from coordinator wakes worker + verifier, skips self (root-v2)
    const allRes = await postTool.execute(
      { text: '@all #1 kickoff complete' },
      { agent: rootAgentV2, signal: ac.signal },
    );
    assert.equal(allRes.seq, 2);
    assert.deepEqual(allRes.deliveredTo.sort(), ['qa-verifier', 'worker-1']);

    const readRes = await readTool.execute({ seqs: [1, 2] }, { agent: verifierAgentV2, signal: ac.signal });
    assert.equal(readRes.head, 2);
    assert.equal(readRes.messages.length, 2);

    // 10b. Role permission checks on swarm_worktree
    await assert.rejects(
      () => wtTool.execute({ action: 'create', name: 'w1' }, { agent: workerAgentV2, signal: ac.signal }),
      /Only Coordinator/i,
    );
    await assert.rejects(
      () => wtTool.execute({ action: 'merge', name: 'w1' }, { agent: workerAgentV2, signal: ac.signal }),
      /Only Coordinator/i,
    );
    await assert.rejects(
      () => wtTool.execute({ action: 'enter', name: 'w1' }, { agent: verifierAgentV2, signal: ac.signal }),
      /read-only/i,
    );
    await assert.rejects(
      () => wtTool.execute({ action: 'enter', name: 'w1' }, { agent: monitorAgentV2, signal: ac.signal }),
      /read-only/i,
    );

    // 10c. Full temp-git-repo worktree lifecycle: create -> enter -> dirty refusal -> commit -> diff -> merge -> remove
    const created = await wtTool.execute({ action: 'create', name: 'worker-1' }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(created.ok, true);
    assert.equal(created.worktree.status, 'clean');
    assert(created.worktree.path.startsWith(wtBaseDir), 'worktree created outside repo');

    const entered = await wtTool.execute({ action: 'enter', name: 'worker-1' }, { agent: workerAgentV2, signal: ac.signal });
    assert.equal(entered.ok, true);
    assert.deepEqual(cwdUpdates, [{ agentId: 'w-v2', dir: created.worktree.path }]);

    // Dirty worktree: status=dirty, merge refused, non-force remove refused
    fs.writeFileSync(path.join(created.worktree.path, 'app.txt'), 'line1\nline2\nfrom-worker-1\n', 'utf8');
    const dirtyStatus = await wtTool.execute({ action: 'status', name: 'worker-1' }, { agent: verifierAgentV2, signal: ac.signal });
    assert.equal(dirtyStatus.worktree.status, 'dirty');
    assert.equal(dirtyStatus.worktree.dirtyCount, 1);
    await assert.rejects(
      () => wtTool.execute({ action: 'merge', name: 'worker-1' }, { agent: rootAgentV2, signal: ac.signal }),
      /dirty/i,
    );
    await assert.rejects(
      () => wtTool.execute({ action: 'remove', name: 'worker-1' }, { agent: rootAgentV2, signal: ac.signal }),
      /dirty/i,
    );

    // Commit in worktree -> diff & merge succeed
    execFileSync('git', ['add', 'app.txt'], { cwd: created.worktree.path });
    execFileSync('git', ['commit', '-m', 'worker-1 change'], { cwd: created.worktree.path });
    const diffRes = await wtTool.execute({ action: 'diff', name: 'worker-1' }, { agent: verifierAgentV2, signal: ac.signal });
    assert.equal(diffRes.ok, true);
    assert.equal(diffRes.aheadCount, 1);
    assert(diffRes.diff.includes('from-worker-1'), 'diff includes worker commit');

    const mergeRes = await wtTool.execute({ action: 'merge', name: 'worker-1' }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(mergeRes.ok, true);
    assert.equal(mergeRes.merged, true);
    assert(fs.readFileSync(path.join(repoDir, 'app.txt'), 'utf8').includes('from-worker-1'), 'main repo received merged change');

    const listAfterMerge = await wtTool.execute({ action: 'list' }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(listAfterMerge.worktrees[0].status, 'merged');

    // 10d. Snapshot integration: merges board posts as kind: 'board', deduplicates [Swarm Board #N] relay echoes, exposes board & worktrees
    const v2Snap = await buildSnapshot({
      sessionQuery: {
        async readSession(id) {
          if (id === 'root-v2') {
            return {
              session: { id: 'root-v2', createdAt: 1000, cwd: repoDir, agentPreset: 'swarm' },
              inheritedEventCount: 0,
              events: [
                { type: 'user/message', seq: 1, time: 1001, data: { source: { kind: 'swarm-watchdog' }, content: [{ type: 'text', text: '[Swarm Watchdog] stall' }] } },
                { type: 'user/message', seq: 2, time: 1002, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '真实目标' }] } },
                // Relay echo that MUST be deduplicated against board post #1
                { type: 'tool/call', seq: 3, time: 1005, data: { callId: 'c-relay', name: 'send_message', arguments: { agent: 'qa-verifier', message: formatBoardRelayText({ seq: 1, channel: 'handoff', fromName: 'worker-1', text: '@qa-verifier ready' }) } } },
              ],
            };
          }
          if (id === 'w-v2') {
            return {
              session: { id: 'w-v2', createdAt: 1010, parentSession: 'root-v2', origin: 'subagent', delegationDepth: 1 },
              inheritedEventCount: 0,
              events: [{ type: 'user/message', seq: 1, time: 1010, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'swarmRole: worker\n编码' }] } }],
            };
          }
          if (id === 'v-v2') {
            return {
              session: { id: 'v-v2', createdAt: 1020, parentSession: 'root-v2', origin: 'subagent', delegationDepth: 1 },
              inheritedEventCount: 0,
              events: [
                { type: 'user/message', seq: 1, time: 1020, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'swarmRole: verifier\n核验' }] } },
                // Relay echo on child side MUST also be deduplicated
                { type: 'user/message', seq: 2, time: 1030, data: { source: { kind: 'agent-message', senderSessionId: 'w-v2' }, content: [{ type: 'text', text: 'Agent worker-1 sent a message: ' }, { type: 'text', text: '[Swarm Board #1 #handoff] @worker-1: @qa-verifier ready' }] } },
              ],
            };
          }
          return null;
        },
        async readTitle() { return { title: 'V2 集成测试' }; },
      },
      subagents: {
        async listDescendants() {
          return [
            { id: 'w-v2', parentId: 'root-v2', depth: 1, name: 'worker-1' },
            { id: 'v-v2', parentId: 'root-v2', depth: 1, name: 'qa-verifier' },
          ];
        },
      },
      sessions: { get() { return undefined; } },
      agents: { get() { return undefined; } },
    }, 'root-v2', { fresh: true, boardBaseDir: boardDir, worktreeBaseDir: wtBaseDir });

    assert.equal(v2Snap.goal, '真实目标', 'swarm-watchdog message must NOT become goal');
    assert.deepEqual(v2Snap.board, { head: 2, channels: ['main', 'handoff'] });
    assert.equal(v2Snap.worktrees.length, 1);
    assert.equal(v2Snap.worktrees[0].status, 'merged');
    const boardEvs = v2Snap.events.filter((e) => e.kind === 'board');
    assert.equal(boardEvs.length, 2, 'both persistent board entries merged as kind: board');
    assert.equal(boardEvs[0].id, 'board-1');
    assert.equal(boardEvs[0].boardSeq, 1);
    assert.equal(boardEvs[0].channel, 'handoff');
    assert.equal(boardEvs[0].toId, 'v-v2', 'peer-to-peer worker -> verifier edge resolved');
    assert.equal(v2Snap.events.filter((e) => e.kind === 'message').length, 0, 'board relay echoes cleanly deduplicated');

    // Remove merged worktree cleanly
    const rmRes = await wtTool.execute({ action: 'remove', name: 'worker-1' }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.removed, true);
    assert.equal(fs.existsSync(created.worktree.path), false, 'worktree dir removed');

    // 10e. Conflict merge test: cleanly aborts and reports conflictFiles
    const wt2 = await wtTool.execute({ action: 'create', name: 'worker-2' }, { agent: rootAgentV2, signal: ac.signal });
    fs.writeFileSync(path.join(repoDir, 'app.txt'), 'conflict-main\nline2\n', 'utf8');
    execFileSync('git', ['add', 'app.txt'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'main conflict edit'], { cwd: repoDir });

    fs.writeFileSync(path.join(wt2.worktree.path, 'app.txt'), 'conflict-worker2\nline2\n', 'utf8');
    execFileSync('git', ['add', 'app.txt'], { cwd: wt2.worktree.path });
    execFileSync('git', ['commit', '-m', 'worker2 conflict edit'], { cwd: wt2.worktree.path });

    const confMerge = await wtTool.execute({ action: 'merge', name: 'worker-2' }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(confMerge.ok, false);
    assert.equal(confMerge.merged, false);
    assert(confMerge.conflictFiles.includes('app.txt'), 'reports conflicting file');
    assert.equal(fs.existsSync(path.join(repoDir, '.git', 'MERGE_HEAD')), false, 'merge cleanly aborted (no MERGE_HEAD)');

    const rmForce = await wtTool.execute({ action: 'remove', name: 'worker-2', force: true }, { agent: rootAgentV2, signal: ac.signal });
    assert.equal(rmForce.ok, true);

    // 10f. Verifier write-gate blocks non-test writes inside DEFAULT_WORKTREES_DIR & swarm_worktree enter/merge
    const fakeWtProd = path.join(DEFAULT_WORKTREES_DIR, 'abc123', 'w1', 'src', 'core.js');
    assert.equal((await runGate(h, verifierSess, 'write', { file_path: fakeWtProd })).kind, 'deny', 'verifier cannot write prod file inside worktrees dir');
    assert.equal((await runGate(h, verifierSess, 'swarm_worktree', { action: 'enter', name: 'w1' })).kind, 'deny', 'pre-execute blocks verifier enter worktree');
    assert.equal((await runGate(h, workerSess, 'swarm_worktree', { action: 'merge', name: 'w1' })).kind, 'deny', 'pre-execute blocks worker merge worktree');
    assert.equal((await runGate(h, verifierSess, 'swarm_worktree', { action: 'diff', name: 'w1' })).kind, 'allow', 'pre-execute allows verifier diff worktree');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ---- 11. Swarm v2: Host-Side Zero-Token Stall Watchdog (incl. #49 P1 historical-session safety) ----
{
  const tmpWatchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-swarm-watchdog-test-'));
  const disposers = [];
  try {
    const histFollowups = [];
    const liveFollowups = [];
    let runningChildren = 0;
    let currentTasks = [{ id: 'task-1', status: 'in_progress', subject: '实现模块', ownerName: 'worker-1', blockedBy: [] }];

    // 11a. Historical/resumed Swarm root (created hours ago, unfinished task, NO live activity in this Host lifetime)
    const histSess = makeSession({ id: 'root-wd-hist', origin: null, depth: 0, parentSession: null, agentPreset: 'swarm' });
    histSess.header.createdAt = Date.now() - 3 * 3600 * 1000;
    const histAg = {
      id: 'root-wd-hist',
      status: 'idle',
      session: histSess,
      ctx: { on() { return () => {}; }, effect(fn) { return fn(); } },
      async followup(msg) { histFollowups.push(msg); },
    };

    // 11b. Live Swarm root that sees real activity (via agent.ctx agent/status -> running -> idle) and then stalls
    const liveSess = makeSession({ id: 'root-wd-live', origin: null, depth: 0, parentSession: null, agentPreset: 'swarm' });
    liveSess.header.createdAt = Date.now() - 5000;
    const liveStatusHandlers = [];
    const liveAg = {
      id: 'root-wd-live',
      status: 'idle',
      session: liveSess,
      ctx: {
        on(ev, fn) {
          if (ev === 'agent/status') liveStatusHandlers.push(fn);
          return () => {};
        },
        effect(fn) {
          const d = fn();
          if (typeof d === 'function') disposers.push(d);
          return d;
        },
      },
      async followup(msg) { liveFollowups.push(msg); },
    };

    const wdServices = {
      agents: {
        list: () => [histAg, liveAg],
        get: (id) => (id === 'root-wd-hist' ? histAg : id === 'root-wd-live' ? liveAg : undefined),
      },
      subagents: { capacityOf: () => ({ running: runningChildren, limit: 4 }) },
      agentTeams: { listTasks: () => currentTasks, isEnabled: () => true },
      agentPresets: { presetForSession: () => 'swarm' },
    };
    const wdEventHandlers = [];
    const wdCreatedHandlers = [];
    const wdCtx = {
      get: (k) => wdServices[k],
      logger: { warn() {} },
      inject() {},
      effect(fn) {
        const d = fn();
        if (typeof d === 'function') disposers.push(d);
        return d;
      },
      on(ev, fn) {
        if (ev === 'session/event') wdEventHandlers.push(fn);
        if (ev === 'agent/created') wdCreatedHandlers.push(fn);
        return () => {};
      },
    };

    hostApply(wdCtx, {
      watchdogEnabled: true,
      stallThresholdMs: 60,
      watchdogIntervalMs: 30,
      maxStallNudges: 1,
      boardBaseDir: tmpWatchDir,
    });

    // Passively load both roots on resume (no live activity yet)
    for (const fn of wdCreatedHandlers) {
      fn({ agent: histAg, source: 'resume' });
      fn({ agent: liveAg, source: 'resume' });
    }

    // Historical/resumed idle root MUST receive 0 nudges even after multiple sweeps!
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(histFollowups.length, 0, 'historical/resumed idle Swarm root must receive 0 unsolicited Watchdog nudges');
    assert.equal(liveFollowups.length, 0, 'unactivated resumed root must receive 0 nudges before live activity');

    // Now liveAg transitions running -> idle (real activity observed in this Host lifetime!)
    liveAg.status = 'running';
    for (const fn of liveStatusHandlers) fn({ status: 'running' });
    liveAg.status = 'idle';
    for (const fn of liveStatusHandlers) fn({ status: 'idle' });

    // Wait for 1st stall nudge (and verify cap = 1 prevents a 2nd nudge even if watchdog inbox splice arrives!)
    await new Promise((r) => setTimeout(r, 170));
    assert.equal(liveFollowups.length, 1, 'active Swarm root stalled after live activity receives 1 Watchdog nudge');
    assert.equal(liveFollowups[0].source?.kind, 'swarm-watchdog');
    assert.equal(histFollowups.length, 0, 'historical root still receives 0 nudges');

    // Watchdog's own agent/inbox/spliced event MUST NOT reset nudges!
    for (const fn of wdEventHandlers) {
      fn(liveSess, {
        type: 'agent/inbox/spliced',
        seq: 8,
        time: Date.now(),
        data: { messages: [{ source: { kind: 'swarm-watchdog' }, content: [{ type: 'text', text: '[Swarm Watchdog] ...' }] }] },
      });
    }
    await new Promise((r) => setTimeout(r, 130));
    assert.equal(liveFollowups.length, 1, 'watchdog own inbox splice must NOT reset nudges cap');

    const wdBoard = await readBoard('root-wd-live', { baseDir: tmpWatchDir });
    assert.equal(wdBoard.messages.length, 1, 'watchdog appends [stall] post to persistent board');
    assert.equal(wdBoard.messages[0].fromName, 'watchdog');

    // Clean idle (all tasks completed) + real activity reset -> must NOT trigger another nudge
    currentTasks = [{ id: 'task-1', status: 'completed', subject: '实现模块', ownerName: 'worker-1', blockedBy: [] }];
    for (const fn of wdEventHandlers) fn(liveSess, { type: 'turn/end', seq: 9, time: Date.now(), data: {} });
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(liveFollowups.length, 1, 'watchdog stays silent when all tasks are completed');

    // Running child + unfinished task -> must NOT trigger
    currentTasks = [{ id: 'task-2', status: 'in_progress', subject: '新任务', ownerName: 'worker-1', blockedBy: [] }];
    runningChildren = 1;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(liveFollowups.length, 1, 'watchdog stays silent while a child is running');
  } finally {
    for (const d of disposers) { try { d(); } catch {} }
    fs.rmSync(tmpWatchDir, { recursive: true, force: true });
  }
}

// ---- 12. Fix (#68/#69): Post-Restart Resume Recovery Prompt Section (order: 62) ----
{
  let tasksState = [
    { id: 'task-1', status: 'in_progress', ownerId: 'c-audit', ownerName: 'local-db-auditor', subject: '审计数据库', blockedBy: [] },
    { id: 'task-2', status: 'pending', ownerId: null, ownerName: null, subject: '生成报表', blockedBy: [] },
  ];
  const liveAgentsMap = new Map();
  const hRec = createHarness({
    agentsMap: liveAgentsMap,
    agentTeams: {
      isEnabled: () => true,
      listTasks: () => tasksState,
    },
    subagents: {
      async listDescendants() {
        return [
          { id: 'c-audit', name: 'local-db-auditor', path: 'local-db-auditor', mode: 'continuable' },
          { id: 'c-qa', name: 'qa-verifier', path: 'qa-verifier', mode: 'continuable' },
        ];
      },
    },
    sessionQuery: {
      async readSession(id) {
        if (id === 'c-audit') {
          return { session: { id }, events: [{ type: 'turn/end', seq: 10, time: 5000, data: { reason: { kind: 'aborted' } } }] };
        }
        if (id === 'c-qa') {
          return { session: { id }, events: [{ type: 'turn/end', seq: 12, time: 5100, data: { reason: { kind: 'interrupted' } } }] };
        }
        return { session: { id }, events: [] };
      },
    },
  });

  const recDef = hRec.registeredSections.get('swarm:resume-recovery');
  assert(recDef && typeof recDef.text === 'function', 'swarm:resume-recovery section must be registered');
  assert.equal(recDef.order, 62, 'swarm:resume-recovery sits at order 62 (after coordinator-guard 60)');

  const resumedRootSess = makeSession({ id: 'root-resumed', origin: null, depth: 0, parentSession: null, agentPreset: 'swarm' });
  const resumedRootAg = { id: 'root-resumed', status: 'running', session: resumedRootSess, ctx: {} };
  liveAgentsMap.set('root-resumed', resumedRootAg);

  // Simulate DSH restart resume
  for (const fn of hRec.agentCreatedHandlers) fn({ agent: resumedRootAg, source: 'resume' });
  await new Promise((r) => setTimeout(r, 30)); // let async refreshResumeRecovery populate interrupted children

  const recText = recDef.text({ session: resumedRootSess, agent: resumedRootAg });
  assert(recText.includes('local-db-auditor'), 'lists inactive unfinished task owner');
  assert(recText.includes('qa-verifier') && recText.includes('interrupted'), 'lists interrupted descendant from persisted turn/end');
  assert(recText.includes('send_message'), 'instructs Coordinator to wake inactive members');
  assert(!recText.includes('{{'), 'zero {{ interpolation tokens in recovery text');

  // Suppressed on standard root sessions and on child sessions
  const stdRootSess = makeSession({ id: 'root-std-rec', origin: null, depth: 0, parentSession: null, agentPreset: 'standard' });
  assert.equal(recDef.text({ session: stdRootSess, agent: { id: 'root-std-rec', session: stdRootSess, ctx: {} } }), '', 'standard session gets no resume recovery');
  const childRecSess = makeSession({ id: 'c-audit', origin: 'subagent', depth: 1, parentSession: 'root-resumed', agentPreset: 'swarm', prompt: 'swarmRole: worker\n审计' });
  assert.equal(recDef.text({ session: childRecSess, agent: { id: 'c-audit', session: childRecSess, ctx: {} } }), '', 'child session NEVER gets resume recovery');

  // Once both children resume running -> recovery text clears immediately to ''
  liveAgentsMap.set('c-audit', { id: 'c-audit', status: 'running', session: childRecSess, ctx: {} });
  liveAgentsMap.set('c-qa', { id: 'c-qa', status: 'running', session: makeSession({ id: 'c-qa', origin: 'subagent', depth: 1, parentSession: 'root-resumed', prompt: 'swarmRole: verifier\n核验' }), ctx: {} });
  assert.equal(recDef.text({ session: resumedRootSess, agent: resumedRootAg }), '', 'clears to empty string once interrupted/unfinished children are running');

  // Once children complete cleanly (turn/end completed) and tasks complete -> stays '' even when children are idle
  liveAgentsMap.get('c-audit').status = 'idle';
  liveAgentsMap.get('c-qa').status = 'idle';
  tasksState = [{ id: 'task-1', status: 'completed', ownerId: 'c-audit', ownerName: 'local-db-auditor', subject: '审计数据库', blockedBy: [] }];
  for (const fn of hRec.sessionEventHandlers) {
    fn(childRecSess, { type: 'turn/end', seq: 20, time: 9000, data: { reason: { kind: 'completed' } } });
    fn(liveAgentsMap.get('c-qa').session, { type: 'turn/end', seq: 21, time: 9001, data: { reason: { kind: 'completed' } } });
  }
  assert.equal(recDef.text({ session: resumedRootSess, agent: resumedRootAg }), '', 'stays empty once children completed cleanly and tasks finished');
}

console.log('✓ All unit tests passed.');
