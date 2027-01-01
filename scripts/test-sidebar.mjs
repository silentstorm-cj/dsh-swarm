// 直接加载构建后的客户端。模拟 DSH 的订阅与右栏，不启动 React 或访问网络。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const bundle = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function store(value) {
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set(next) { value = next; for (const fn of listeners) fn(); },
  };
}

function sidebar(initialPreset) {
  const mounted = store('a');
  const list = store({ byId: {} });
  const preset = (agentPreset) => {
    const id = mounted.getSnapshot();
    list.set({ byId: { [id]: { id, projectionValues: { agentPreset } } } });
  };
  preset(initialPreset);
  const tabs = [];
  const side = {
    mounted, expanded: false, toggles: 0,
    openTabs: { getSnapshot: () => tabs },
    active: () => side.current,
    commandTarget: () => ({ sessionId: mounted.getSnapshot(), tabId: side.current?.id }),
    isExpanded: () => side.expanded,
    toggleExpanded() { side.expanded = !side.expanded; side.toggles++; },
    openTab(kind, { params: { sessionId } }) {
      assert.equal(sessionId, mounted.getSnapshot());
      const tabId = 'tab-' + tabs.length;
      tabs.push({ sessionId, kind, tabId });
      side.current = { kind, id: tabId };
      side.expanded = true;
    },
    focus(id) { side.current = { kind: tabs.find(t => t.tabId === id).kind, id }; },
  };
  const ctx = {
    sidebarRight: side, sidebarRightTabs: { register() {} }, slots: { inject() {} },
    layout: { panelInfo: store({ activePanelId: null }) }, sessions: { list },
    get: key => ctx[key], inject: (_, fn) => fn(ctx), effect: fn => fn(),
  };
  let resolveProbe;
  const probe = new Promise(resolve => { resolveProbe = resolve; });
  const respond = async (row) => {
    resolveProbe({ ok: true, json: async () => ({ ok: true, data: [{ id: 'a', ...row }] }) });
    await new Promise(resolve => setImmediate(resolve));
  };
  const load = ({ factory }) => factory(name => { assert.equal(name, 'react'); return {}; }).apply(ctx);
  runInNewContext(bundle, { window: { __ModuleLoader__: { load } }, fetch: () => probe });
  return { side, tabs, preset, respond };
}

{
  const { side, preset, tabs } = sidebar('swarm');
  assert.equal(side.expanded, true);
  preset(null);
  assert.equal(side.expanded, true, 'missing projection is not a preset change');
  preset('standard');
  assert.equal(side.expanded, false, 'leaving Swarm collapses its sidebar');
  side.expanded = true;
  preset('standard');
  assert.equal(side.expanded, true, 'ordinary updates respect a manually reopened tab');
  side.expanded = false;
  preset('swarm');
  assert.equal(side.expanded, true, 'explicit reentry reveals the existing tab');
  assert.equal(tabs.length, 1);
  side.expanded = false;
  preset('swarm');
  assert.equal(side.expanded, false, 'repeat notifications respect a manual collapse');
  preset('standard');
  assert.equal(side.expanded, false, 'a manual collapse must never be reversed on exit');
}

{
  const { side, preset } = sidebar('swarm');
  side.current = { id: 'file', kind: 'files' };
  preset('standard');
  assert.equal(side.expanded, true, 'another active tool stays visible');
  assert.equal(side.current.id, 'file');
}

{
  const { side, preset, tabs } = sidebar('swarm');
  tabs.push({ sessionId: 'a', kind: 'files', tabId: 'file' });
  side.isShowingIn = (session, id) => session === 'a' && id === 'file';
  preset('standard');
  assert.equal(side.expanded, true, 'a second visible pane must not be collapsed');
}

{
  const { side, preset } = sidebar('swarm');
  side.commandTarget = () => ({ sessionId: 'a', tabId: 'file' });
  preset('standard');
  assert.equal(side.expanded, true, 'a floating Swarm tab cannot collapse another docked tool');
}

{
  const { side, preset } = sidebar('swarm');
  side.mounted.set('b');
  preset('standard');
  assert.equal(side.toggles, 0, 'switching sessions is not a mode change in the same session');
}

{
  const { side, preset, respond } = sidebar(null);
  await respond({ agentPreset: 'swarm' });
  assert.equal(side.expanded, true, 'early host confirmation can open Swarm');
  preset('standard');
  assert.equal(side.expanded, false, 'leaving a probe-confirmed Swarm session collapses it');
}

{
  const { side, preset, respond } = sidebar(null);
  preset('standard');
  await respond({ agentPreset: 'swarm' });
  assert.equal(side.expanded, false, 'late probe cannot override the current preset');
}

{
  const { side, preset, respond } = sidebar(null);
  preset('standard');
  preset(null);
  await respond({ agentPreset: 'swarm' });
  assert.equal(side.expanded, false, 'a temporary missing projection cannot revive a stale probe');
}

{
  const { side, preset, respond } = sidebar(null);
  await respond({ childCount: 2 });
  assert.equal(side.expanded, true, 'legacy team discovery still works without a preset');
  preset('standard');
  assert.equal(side.expanded, false, 'an explicit standard preset supersedes inferred team mode');
}

{
  const { side, respond } = sidebar(null);
  await respond({ agentPreset: 'standard', childCount: 2, hasTeamTasks: true });
  assert.equal(side.expanded, false, 'past team activity cannot override a known standard preset');
}

console.log('✓ Sidebar preset tests passed.');
