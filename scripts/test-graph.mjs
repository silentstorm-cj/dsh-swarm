// 离线渲染 Graph 的元素树，用可控时钟验证没有后续快照时动画也能结束。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../src-client/graph-view.js', import.meta.url), 'utf8');
const now = 1_800_000_000_000;
const message = { seq: 1, kind: 'message', time: now - 1000, fromId: 'root', toId: 'w', text: 'hello' };
const worker = { id: 'w', name: 'Worker', role: 'worker', running: true, status: 'active' };
const snapshot = {
  rootId: 'root',
  members: [{ id: 'root', name: 'Lead', role: 'coordinator', status: 'idle' }, worker],
  tasks: [{ id: 'task', ownerId: 'w', status: 'in_progress' }],
  events: [message],
};

function graph() {
  const timers = new Map();
  const module = {};
  runInNewContext(source, {
    module, Date: class extends Date { static now() { return now; } },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const hooks = [];
  let index;
  const Graph = module.exports.createGraphView({ React: {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef(value) { return hooks[index++] ??= { current: value }; },
    useState(initial) {
      const i = index++;
      if (!(i in hooks)) hooks[i] = initial;
      return [hooks[i], next => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next; }];
    },
    useEffect(fn, deps) {
      const i = index++;
      const prev = hooks[i];
      if (prev && deps.every((d, k) => Object.is(d, prev.deps[k]))) return;
      prev?.cleanup?.();
      hooks[i] = { deps, cleanup: fn() };
    },
  } });
  function render(patch = {}, isVisible = true) {
    const props = { snapshot: { ...snapshot, ...patch }, isVisible };
    index = 0;
    Graph(props);
    index = 0;
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node?.type) return;
      nodes.push(node);
      node.children.forEach(visit);
    }
    visit(Graph(props));
    return nodes;
  }
  return { render, timers };
}

function check(nodes, active, label) {
  assert(nodes.some(n => n.type === 'path' && n.props.key?.startsWith('arc-')), label + ': history remains visible');
  assert.deepEqual([
    nodes.filter(n => n.type === 'animateMotion').length,
    nodes.filter(n => n.type === 'animate').length,
    nodes.filter(n => n.props?.className === 'dsh-swarm-g-msg-pop').length,
  ], active ? [2, 2, 1] : [0, 0, 0], label);
}

for (const mode of ['Hive', 'Mentions']) {
  const { render, timers } = graph();
  render().find(n => n.type === 'button' && n.children[0] === mode).props.onClick();
  check(render(), true, mode + ' active');
  check(render({ tasks: [] }), false, 'empty task list');
  assert.equal(timers.size, 0, 'stop the animation timer when work ends');
  for (const status of ['pending', 'completed']) check(render({ tasks: [{ status }] }), false, status);
  check(render({ events: [{ ...message, doneTag: true }] }), false, 'final report');
  check(render({ events: [{ ...message, time: now - 60000 }] }), false, 'old message');
  check(render({ members: [snapshot.members[0], { ...worker, status: 'standby', running: false }] }), false, 'idle members');
  check(render({}, false), false, 'hidden workbench');
  check(render(), true, 'new message');
  assert.equal(timers.size, 1);
  const [[expire, delay]] = timers;
  assert.equal(delay, 4600, 'count down from send time, not render time');
  timers.delete(expire);
  expire();
  check(render(), false, 'deadline reached without a snapshot change');
  const history = { tasks: [], events: [message, { ...message, seq: 2 }] };
  render(history).find(n => n.props?.title === '播放').props.onClick();
  const replay = render(history);
  check(replay, true, 'manual replay');
  replay.find(n => n.props?.title === '暂停').props.onClick();
  check(render(history), false, 'paused replay');
}

console.log('✓ Graph motion tests passed.');
