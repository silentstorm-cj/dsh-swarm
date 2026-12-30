function createPanels(deps) {
  const d = deps || {};
  const React = d.React;
  const h = React.createElement;
  const useState = React.useState;
  const useMemo = React.useMemo;
  const useEffect = React.useEffect;
  const useRef = React.useRef;

  const FALLBACK_PALETTE = ['#fbbf24', '#60a5fa', '#34d399', '#f472b6', '#a78bfa', '#fb923c', '#38bdf8', '#eab308'];
  const palette = (function () {
    if (Array.isArray(d.hivePalette)) {
      const clean = d.hivePalette.filter(function (c) { return typeof c === 'string' && c; });
      if (clean.length) return clean;
    }
    return FALLBACK_PALETTE;
  })();

  function fmtTimeSafe(ms) {
    if (ms == null || ms === '') return '--:--';
    try {
      if (typeof d.fmtTime === 'function') {
        const v = d.fmtTime(ms);
        if (v != null && v !== '') return String(v);
      }
    } catch (e) { /* ignore */ }
    return '--:--';
  }

  function fmtDurSafe(ms) {
    if (ms == null || ms === '') return '-';
    try {
      if (typeof d.fmtDur === 'function') {
        const v = d.fmtDur(ms);
        if (v != null && v !== '') return String(v);
      }
    } catch (e) { /* ignore */ }
    return '-';
  }

  function fmtTokensSafe(n) {
    if (n == null || n === '') return '-';
    try {
      if (typeof d.fmtTokens === 'function') {
        const v = d.fmtTokens(n);
        if (v != null && v !== '') return String(v);
      }
    } catch (e) { /* ignore */ }
    return '-';
  }

  function openSessionSafe(id, panelProps) {
    if (id == null || id === '') return;
    try {
      const fn = (panelProps && typeof panelProps.openSession === 'function' && panelProps.openSession)
        || (panelProps && typeof panelProps.onOpenSession === 'function' && panelProps.onOpenSession)
        || (typeof d.openSession === 'function' && d.openSession)
        || null;
      if (fn) fn(id);
    } catch (e) { /* ignore */ }
  }

  function safeArr(v) {
    return Array.isArray(v) ? v.filter(Boolean) : [];
  }

  function str(v, fallback) {
    if (v == null) return fallback == null ? '' : fallback;
    return String(v);
  }

  function cleanName(name) {
    const s = str(name, '').trim().replace(/^@+/, '');
    if (!s) return 'member';
    if (s.toLowerCase() === 'coordinator') return 'coordinator';
    return s;
  }

  function firstLine(s) {
    return str(s, '').split('\n')[0].trim();
  }

  function hashString(s) {
    const t = str(s, 'x');
    let hsh = 5381;
    for (let i = 0; i < t.length; i++) {
      hsh = ((hsh << 5) + hsh + t.charCodeAt(i)) >>> 0;
    }
    return hsh;
  }

  function memberColor(member, fallbackIdx, coordId) {
    if (typeof d.memberColor === 'function') {
      try {
        const c = d.memberColor(member, coordId);
        if (typeof c === 'string' && c) return c;
      } catch (e) { /* ignore */ }
    }
    if (!member) return palette[(fallbackIdx || 0) % palette.length];
    if (member.role === 'coordinator' || (coordId && member.id === coordId)) return '#f59e0b';
    if (member.role === 'verifier') return '#22c55e';
    if (member.role === 'monitor') return '#2dd4bf';
    const key = member.id || member.name || member.label;
    if (key != null && key !== '') return palette[hashString(key) % palette.length];
    return palette[(fallbackIdx || 0) % palette.length];
  }

  function stripMd(text) {
    return str(text, '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*/g, '')
      .replace(/__/g, '')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function hexToRgba(color, alpha) {
    const a = alpha == null ? 0.14 : alpha;
    if (typeof color === 'string') {
      const m = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (m) {
        let hex = m[1];
        if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
        const n = parseInt(hex, 16);
        return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
      }
      if (color.indexOf('rgb') === 0) return color;
    }
    return 'rgba(251,191,36,' + a + ')';
  }

  function shadeHex(color, delta) {
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim())) {
      const n = parseInt(color.trim().slice(1), 16);
      const cl = function (v) { return Math.max(0, Math.min(255, v)); };
      const r = cl(((n >> 16) & 255) + delta);
      const g = cl(((n >> 8) & 255) + delta);
      const b = cl((n & 255) + delta);
      return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    }
    return '#92400e';
  }

  const CSS = [
    '.dsh-swarm-p { --dsh-swarm-ink-1: #f3f4f6; --dsh-swarm-ink-2: #e5e7eb; --dsh-swarm-ink-3: #d1d5db; --dsh-swarm-track: #1b1f28; --dsh-swarm-card-bg: #15181f; --dsh-swarm-code-bg: rgba(255,255,255,0.08); color: var(--dsh-swarm-ink-2); font-size: 13px; line-height: 1.5; box-sizing: border-box; -webkit-font-smoothing: antialiased; }',
    '.dsh-swarm-p *, .dsh-swarm-p *::before, .dsh-swarm-p *::after { box-sizing: border-box; }',
    '.dsh-swarm-p button, .dsh-swarm-p input, .dsh-swarm-p select { font-family: inherit; }',
    '.dsh-swarm-p-card { background: #15181f; border: 1px solid rgba(255,255,255,0.07); border-radius: 12px; }',
    '.dsh-swarm-p-sub { background: #1b1f28; border: 1px solid rgba(255,255,255,0.06); border-radius: 10px; }',
    '.dsh-swarm-p-click { cursor: pointer; transition: background-color .15s ease, border-color .15s ease, transform .15s ease; }',
    '.dsh-swarm-p-click:hover { border-color: rgba(255,255,255,0.16); background: #191d26; transform: translateY(-1px); }',
    '.dsh-swarm-p-btn { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04); color: #d1d5db; font-size: 12px; cursor: pointer; transition: all .15s ease; }',
    '.dsh-swarm-p-btn:hover { background: rgba(96,165,250,0.14); border-color: rgba(96,165,250,0.35); color: #93c5fd; }',
    '.dsh-swarm-p-btn-active { background: rgba(96,165,250,0.16) !important; border-color: rgba(96,165,250,0.4) !important; color: #93c5fd !important; }',
    '.dsh-swarm-p-open-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.09); background: #1b1f28; color: #9ca3af; font-size: 14px; cursor: pointer; transition: all .15s ease; flex-shrink: 0; }',
    '.dsh-swarm-p-open-btn:hover { color: #93c5fd; border-color: rgba(96,165,250,0.45); background: rgba(96,165,250,0.14); transform: translate(1px, -1px); }',
    '.dsh-swarm-p-graph-link { display: inline-block; font-size: 11.5px; color: #6b7280; cursor: pointer; user-select: none; transition: color .15s ease; }',
    '.dsh-swarm-p-graph-link:hover { color: #93c5fd; }',
    '.dsh-swarm-p-link { color: #93c5fd; cursor: pointer; font-weight: 500; }',
    '.dsh-swarm-p-link:hover { text-decoration: underline; }',
    '.dsh-swarm-p-input { background: #14171d; border: 1px solid rgba(255,255,255,0.1); border-radius: 8px; color: #e5e7eb; padding: 7px 12px; font-size: 12.5px; outline: none; transition: border-color .15s ease; }',
    '.dsh-swarm-p-input::placeholder { color: #6b7280; }',
    '.dsh-swarm-p-input:focus { border-color: rgba(96,165,250,0.5); }',
    '.dsh-swarm-p-select option { background: #15181f; color: #e5e7eb; }',
    '.dsh-swarm-p-scroll::-webkit-scrollbar { width: 8px; height: 6px; }',
    '.dsh-swarm-p-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.12); border-radius: 4px; }',
    '.dsh-swarm-p-scroll::-webkit-scrollbar-track { background: transparent; }',
    '.dsh-swarm-p-clamp-1 { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }',
    '.dsh-swarm-p-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
    '.dsh-swarm-p-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.dsh-swarm-p-table-wrap { overflow-x: auto; margin: 6px 0; border: 1px solid rgba(148,163,184,0.2); border-radius: 8px; }',
    '.dsh-swarm-p-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.45; }',
    '.dsh-swarm-p-table th, .dsh-swarm-p-table td { padding: 5px 8px; border-bottom: 1px solid rgba(148,163,184,0.12); text-align: left; vertical-align: top; }',
    '.dsh-swarm-p-table th { font-weight: 600; background: rgba(148,163,184,0.08); white-space: nowrap; }',
    '.dsh-swarm-p.dsh-swarm-p-light { --dsh-swarm-ink-1: #111827; --dsh-swarm-ink-2: #1f2937; --dsh-swarm-ink-3: #374151; --dsh-swarm-track: #e2e8f0; --dsh-swarm-card-bg: #ffffff; --dsh-swarm-code-bg: rgba(15,23,42,0.06); color: var(--dsh-swarm-ink-2); }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-card { background: #ffffff; border-color: rgba(15,23,42,0.1); }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-sub { background: #f8fafc; border-color: rgba(15,23,42,0.08); }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-click:hover { background: #f8fafc; border-color: rgba(15,23,42,0.2); }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-btn { background: rgba(15,23,42,0.04); border-color: rgba(15,23,42,0.14); color: #374151; }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-btn:hover { background: rgba(59,130,246,0.12); border-color: rgba(59,130,246,0.4); color: #1d4ed8; }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-btn-active { background: rgba(59,130,246,0.14) !important; border-color: rgba(59,130,246,0.45) !important; color: #1d4ed8 !important; }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-open-btn { background: #f8fafc; border-color: rgba(15,23,42,0.14); color: #475569; }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-input { background: #ffffff !important; border-color: rgba(15,23,42,0.14) !important; color: #111827 !important; }',
    '.dsh-swarm-p.dsh-swarm-p-light .dsh-swarm-p-select option { background: #ffffff; color: #111827; }'
  ].join('\n');

  function sharedStyleEl() {
    return h('style', { key: 'dsh-swarm-p-shared-style' }, CSS);
  }

  function pill(text, color, bg, extraStyle, k) {
    return h('span', {
      key: k,
      style: Object.assign({
        display: 'inline-flex',
        alignItems: 'center',
        fontSize: 11,
        lineHeight: '18px',
        padding: '0 7px',
        borderRadius: 6,
        fontWeight: 500,
        color: color,
        background: bg,
        whiteSpace: 'nowrap',
        flexShrink: 0
      }, extraStyle || null)
    }, text);
  }

  function statusColor(st) {
    if (st === 'done' || st === 'completed' || st === 'success') return '#4ade80';
    if (st === 'moving' || st === 'in_progress' || st === 'active' || st === 'running') return '#60a5fa';
    if (st === 'blocked' || st === 'error') return '#f87171';
    return '#9ca3af';
  }

  function statusDot(color, size) {
    const s = size || 8;
    return h('span', {
      style: {
        display: 'inline-block',
        width: s,
        height: s,
        borderRadius: '50%',
        background: color,
        flexShrink: 0
      }
    });
  }

  function emptyBox(text) {
    return h('div', {
      className: 'dsh-swarm-p-sub',
      style: {
        padding: '18px 16px',
        textAlign: 'center',
        color: '#6b7280',
        fontSize: 12.5,
        borderStyle: 'dashed'
      }
    }, text || '暂无数据，先在 Swarm 模式下发一句话启动团队');
  }

  function sectionTitle(text, rightNode) {
    return h('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        marginBottom: 10,
        marginTop: 4
      }
    },
      h('div', { style: { fontSize: 13.5, fontWeight: 600, color: 'var(--dsh-swarm-ink-1)', letterSpacing: '0.01em' } }, text),
      rightNode || null
    );
  }

  // 共享卡通小人 SVG
  function PersonIcon(props) {
    const p = props || {};
    const crown = !!p.crown;
    const color = crown ? '#f59e0b' : (p.color || '#f59e0b');
    const size = p.size || 40;
    const sleeping = !!p.sleeping;
    const working = !!p.working && !sleeping;
    const role = str(p.role, '').toLowerCase();
    const armColor = shadeHex(color, -38);
    const armEndY = working ? 30.5 : 34;

    const children = [
      // 手臂（工作中前收，待机自然垂落）
      h('line', { key: 'arm-l', x1: 16.5, y1: 27.5, x2: working ? 13.5 : 12.8, y2: armEndY, stroke: armColor, strokeWidth: 3.1, strokeLinecap: 'round' }),
      h('line', { key: 'arm-r', x1: 31.5, y1: 27.5, x2: working ? 34.5 : 35.2, y2: armEndY, stroke: armColor, strokeWidth: 3.1, strokeLinecap: 'round' }),
      // 两只小脚
      h('rect', { key: 'foot-l', x: 17, y: 38, width: 5, height: 4.5, rx: 2, fill: '#1f2937' }),
      h('rect', { key: 'foot-r', x: 26, y: 38, width: 5, height: 4.5, rx: 2, fill: '#1f2937' }),
      // 圆角躯干
      h('rect', { key: 'body', x: 16, y: 25, width: 16, height: 14, rx: 5, fill: color }),
      // 浅暖肤色圆脸
      h('circle', { key: 'head', cx: 24, cy: 16, r: 7.5, fill: '#ffedd5' }),
      // 淡淡腮红
      h('ellipse', { key: 'blush-l', cx: 18.7, cy: 18.4, rx: 1.5, ry: 0.95, fill: '#fb923c', opacity: 0.32 }),
      h('ellipse', { key: 'blush-r', cx: 29.3, cy: 18.4, rx: 1.5, ry: 0.95, fill: '#fb923c', opacity: 0.32 })
    ];

    if (sleeping) {
      children.push(h('path', { key: 'el', d: 'M20 16 Q21.5 17.5 23 16', stroke: '#1f2937', strokeWidth: 1.3, fill: 'none', strokeLinecap: 'round' }));
      children.push(h('path', { key: 'er', d: 'M25 16 Q26.5 17.5 28 16', stroke: '#1f2937', strokeWidth: 1.3, fill: 'none', strokeLinecap: 'round' }));
    } else {
      children.push(h('circle', { key: 'eyel', cx: 21, cy: 16, r: 1.3, fill: '#1f2937' }));
      children.push(h('circle', { key: 'eyer', cx: 27, cy: 16, r: 1.3, fill: '#1f2937' }));
    }
    children.push(h('path', { key: 'smile', d: sleeping ? 'M22.3 19.1 Q24 20.2 25.7 19.1' : 'M22 19 Q24 20.7 26 19', stroke: '#1f2937', strokeWidth: 1.15, fill: 'none', strokeLinecap: 'round', opacity: sleeping ? 0.7 : 1 }));

    if (crown) {
      children.push(h('polygon', {
        key: 'crown',
        points: '16.8,9.2 16.2,2.8 20.6,6 24,2 27.4,6 31.8,2.8 31.2,9.2',
        fill: '#fbbf24',
        stroke: '#d97706',
        strokeWidth: 0.85,
        strokeLinejoin: 'round'
      }));
      children.push(h('rect', { key: 'crown-base', x: 16.8, y: 8.2, width: 14.4, height: 2.3, rx: 1.1, fill: '#fbbf24' }));
    } else if (sleeping) {
      children.push(h('path', { key: 'hat', d: 'M15.5 12 L23.5 3.2 L36.2 6.8 L32.4 12.4 Z', fill: '#3b82f6', strokeLinejoin: 'round' }));
      children.push(h('path', { key: 'hat-fold', d: 'M15.5 12 L23.5 3.2 L26 12 Z', fill: '#2563eb', opacity: 0.5 }));
      children.push(h('rect', { key: 'brim', x: 15, y: 11, width: 18.2, height: 3.6, rx: 1.8, fill: '#ffffff' }));
      children.push(h('circle', { key: 'pom', cx: 36.2, cy: 6.8, r: 2.5, fill: '#ffffff' }));
      children.push(h('text', { key: 'z1', x: 34, y: 20.5, fontSize: 8.5, fontWeight: 700, fill: '#9ca3af' }, 'z'));
      children.push(h('text', { key: 'z2', x: 38.5, y: 14.5, fontSize: 7, fontWeight: 700, fill: '#6b7280' }, 'z'));
    } else {
      // 角色主色发型块 + 深色发带
      children.push(h('path', { key: 'hair', d: 'M16.3 15.6 C16.3 7.2 31.7 7.2 31.7 15.6 C30 11.6 27.2 10.8 24 10.8 C20.8 10.8 18 11.6 16.3 15.6 Z', fill: color }));
      children.push(h('path', { key: 'band', d: 'M16.6 13.4 Q24 10.4 31.4 13.4', stroke: shadeHex(color, -24), strokeWidth: 1.5, fill: 'none', strokeLinecap: 'round' }));
    }

    if (role === 'verifier') {
      children.push(h('path', { key: 'badge-check', d: 'M20.6 31.6 L23.1 34.1 L27.5 29.6', stroke: '#ffffff', strokeWidth: 2.1, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' }));
    } else if (role === 'monitor') {
      children.push(h('circle', { key: 'badge-lens', cx: 23, cy: 30.6, r: 2.9, stroke: '#ffffff', strokeWidth: 1.8, fill: 'none' }));
      children.push(h('line', { key: 'badge-handle', x1: 25.1, y1: 32.7, x2: 27.8, y2: 35.4, stroke: '#ffffff', strokeWidth: 1.8, strokeLinecap: 'round' }));
    } else if (role === 'watchdog') {
      children.push(h('path', { key: 'badge-shield', d: 'M24 28.4 L28 30 V32.8 C28 34.8 26.2 36.2 24 37 C21.8 36.2 20 34.8 20 32.8 V30 Z', stroke: '#ffffff', strokeWidth: 1.6, fill: 'none', strokeLinejoin: 'round' }));
    }

    return h('svg', {
      viewBox: '0 0 48 48',
      width: size,
      height: size,
      style: { display: 'block', flexShrink: 0, overflow: 'hidden' },
      'aria-hidden': 'true'
    }, children);
  }

  function rolePill(role, k) {
    const r = str(role, 'worker').toLowerCase();
    if (r === 'verifier') return pill('verifier', '#c4b5fd', 'rgba(167,139,250,0.15)', null, k);
    if (r === 'monitor') return pill('monitor', '#22d3ee', 'rgba(34,211,238,0.13)', null, k);
    if (r === 'watchdog') return pill('Watchdog', '#fbbf24', 'rgba(245,158,11,0.18)', { fontWeight: 700 }, k);
    if (r === 'coordinator') return pill('coordinator', '#fbbf24', 'rgba(251,191,36,0.13)', null, k);
    return pill('worker', '#9ca3af', 'rgba(156,163,175,0.11)', null, k);
  }

  function worktreeStatusMeta(wt, isDark) {
    const st = str(wt && wt.status, 'clean').toLowerCase();
    if (st === 'merged') {
      return { text: 'merged', color: isDark ? '#4ade80' : '#15803d', bg: 'rgba(74,222,128,0.14)' };
    }
    if (st === 'dirty') {
      const cnt = Number(wt && wt.dirtyCount) || 1;
      return { text: cnt + ' dirty', color: isDark ? '#fbbf24' : '#b45309', bg: 'rgba(245,158,11,0.16)' };
    }
    if (st === 'missing') {
      return { text: 'missing', color: isDark ? '#f87171' : '#b91c1c', bg: 'rgba(248,113,113,0.14)' };
    }
    return { text: 'clean', color: isDark ? '#34d399' : '#047857', bg: 'rgba(52,211,153,0.14)' };
  }

  // 轻量 Markdown 富文本渲染：支持行内代码/加粗/真实成员提及/#帧号跳转，以及标题/引用/表格块
  function renderInlineTokens(text, ctx, prefix) {
    const s = str(text, '');
    if (!s) return null;
    const validSeqs = (ctx && ctx.validSeqs) || null;
    const knownNames = (ctx && ctx.knownNames) || null;
    const onJump = ctx && ctx.onJumpToGraph;
    const hasJump = typeof onJump === 'function';
    const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[done\])|(@[A-Za-z0-9_\-一-鿿]+)|(#[0-9]+)/gi;
    const out = [];
    let last = 0;
    let m;
    let k = 0;
    const pfx = prefix || 'in';
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const tok = m[0];
      if (m[1]) {
        out.push(h('code', {
          key: pfx + 'c' + (k++),
          style: {
            background: 'var(--dsh-swarm-code-bg)',
            border: '1px solid rgba(148,163,184,0.2)',
            borderRadius: 4,
            padding: '1px 5px',
            fontSize: '0.92em',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            color: 'var(--dsh-swarm-ink-2)'
          }
        }, tok.slice(1, -1)));
      } else if (m[2]) {
        out.push(h('strong', { key: pfx + 'b' + (k++), style: { fontWeight: 700, color: 'var(--dsh-swarm-ink-1)' } }, tok.slice(2, -2)));
      } else if (m[3]) {
        out.push(h('span', { key: pfx + 'd' + (k++), style: { color: '#4ade80', fontWeight: 700 } }, tok));
      } else if (m[4]) {
        const nm = cleanName(tok).toLowerCase();
        if (!knownNames || knownNames.has(nm)) {
          out.push(h('span', { key: pfx + 'm' + (k++), style: { color: '#93c5fd', fontWeight: 500 } }, tok));
        } else {
          out.push(tok);
        }
      } else if (m[5]) {
        const num = Number(tok.slice(1));
        const validBoardSeqs = (ctx && ctx.validBoardSeqs) || null;
        const onClickRef = ctx && typeof ctx.onClickRef === 'function' ? ctx.onClickRef : null;
        const isBoardRef = validBoardSeqs ? validBoardSeqs.has(num) : false;
        const isEvRef = validSeqs ? validSeqs.has(num) : false;
        if ((isBoardRef || isEvRef) && onClickRef) {
          out.push(h('span', {
            key: pfx + 'r' + (k++),
            className: 'dsh-swarm-p-link',
            role: 'button',
            tabIndex: 0,
            title: isBoardRef ? ('定位到共享板 #' + num) : ('定位到动态 #' + num),
            onClick: function (e) {
              if (e && e.stopPropagation) e.stopPropagation();
              onClickRef(num, isBoardRef);
            },
            onKeyDown: function (e) {
              if (e && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                if (e.stopPropagation) e.stopPropagation();
                onClickRef(num, isBoardRef);
              }
            }
          }, tok));
        } else if (isEvRef && hasJump) {
          out.push(h('span', {
            key: pfx + 'r' + (k++),
            className: 'dsh-swarm-p-link',
            role: 'button',
            title: '跳转到 Graph 第 ' + num + ' 帧',
            onClick: function (e) {
              if (e && e.stopPropagation) e.stopPropagation();
              onJump(num);
            }
          }, tok));
        } else if (isBoardRef || isEvRef) {
          out.push(h('span', { key: pfx + 'rs' + (k++), style: { color: '#93c5fd', fontWeight: 500 } }, tok));
        } else {
          out.push(tok);
        }
      } else {
        out.push(tok);
      }
      last = re.lastIndex;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }

  function isMdTableRow(line) {
    const t = str(line, '').trim();
    return t.length >= 3 && t[0] === '|' && t[t.length - 1] === '|' && t.indexOf('|', 1) < t.length - 1;
  }
  function isMdTableSep(line) {
    return /^\|(?:\s*:?-+:?\s*\|)+$/.test(str(line, '').trim());
  }
  function splitMdTableCells(line) {
    return str(line, '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
  }

  function renderRichText(text, ctx) {
    const s = str(text, '');
    if (!s) return null;
    const lines = s.split('\n');
    const nodes = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lk = 'ln-' + i;
      if (isMdTableRow(line) && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
        const heads = splitMdTableCells(line);
        const rows = [];
        let j = i + 2;
        while (j < lines.length && isMdTableRow(lines[j])) {
          rows.push(splitMdTableCells(lines[j]));
          j++;
        }
        nodes.push(h('div', { key: lk + '-tw', className: 'dsh-swarm-p-table-wrap' },
          h('table', { className: 'dsh-swarm-p-table' },
            h('thead', null,
              h('tr', null, heads.map(function (c, ci) {
                return h('th', { key: 'h' + ci }, renderInlineTokens(c, ctx, lk + 'h' + ci));
              }))
            ),
            rows.length
              ? h('tbody', null, rows.map(function (r, ri) {
                return h('tr', { key: 'r' + ri }, r.map(function (c, ci) {
                  return h('td', { key: 'd' + ci }, renderInlineTokens(c, ctx, lk + 'r' + ri + 'c' + ci));
                }));
              }))
              : null
          )
        ));
        i = j - 1;
        continue;
      }
      const hm = /^(#{1,4})\s+(.*)$/.exec(line);
      if (hm) {
        nodes.push(h('div', {
          key: lk,
          style: { fontWeight: 700, fontSize: hm[1].length <= 2 ? 13.5 : 13, color: 'var(--dsh-swarm-ink-1)', marginTop: i === 0 ? 0 : 6, marginBottom: 2 }
        }, renderInlineTokens(hm[2], ctx, lk)));
        continue;
      }
      if (/^\s*---+\s*$/.test(line)) {
        nodes.push(h('hr', { key: lk, style: { border: 'none', borderTop: '1px solid rgba(148,163,184,0.2)', margin: '6px 0' } }));
        continue;
      }
      const qm = /^\s*>\s?(.*)$/.exec(line);
      if (qm) {
        nodes.push(h('div', {
          key: lk,
          style: { borderLeft: '2px solid rgba(96,165,250,0.45)', paddingLeft: 10, color: '#9ca3af', margin: '2px 0' }
        }, renderInlineTokens(qm[1], ctx, lk)));
        continue;
      }
      if (!line.trim()) {
        nodes.push(h('div', { key: lk, style: { height: 6 } }));
        continue;
      }
      nodes.push(h('div', { key: lk }, renderInlineTokens(line, ctx, lk)));
    }
    return nodes;
  }

  function safeTruncatePreview(text, maxChars) {
    let s = str(text, '');
    if (s.length <= maxChars) return s;
    s = s.slice(0, maxChars);
    // Avoid leaving dangling unclosed inline code or bold markers at truncation boundary
    const ticks = (s.match(/`/g) || []).length;
    if (ticks % 2 === 1) {
      const idx = s.lastIndexOf('`');
      if (idx > maxChars * 0.4) s = s.slice(0, idx);
    }
    const bolds = (s.match(/\*\*/g) || []).length;
    if (bolds % 2 === 1) {
      const idx = s.lastIndexOf('**');
      if (idx > maxChars * 0.4) s = s.slice(0, idx);
    }
    return s.trimEnd();
  }

  function isCoordinatorMember(m, rootId) {
    if (!m) return false;
    if (rootId != null && m.id === rootId) return true;
    if (m.role === 'coordinator') return true;
    return false;
  }

  function isWorkingMember(m) {
    if (!m) return false;
    return m.running === true || m.status === 'active';
  }

  // ============================ Overview ============================

  function OverviewPanel(props) {
    const p = props || {};
    const rootId = p.rootId;
    const snapshot = p.snapshot || null;
    const compact = !!p.compact;
    const isDark = p.isDark !== false;

    const model = useMemo(function () {
      const snap = snapshot || {};
      const tasks = safeArr(snap.tasks);
      const groups = safeArr(snap.groups);
      const members = safeArr(snap.members);
      const worktrees = safeArr(snap.worktrees);

      let coordinator = null;
      for (let i = 0; i < members.length; i++) {
        if (isCoordinatorMember(members[i], rootId)) { coordinator = members[i]; break; }
      }
      if (!coordinator && members.length) coordinator = members[0];
      const teamSubs = members.filter(function (m) { return m !== coordinator && !isCoordinatorMember(m, rootId); });

      const liveTasks = tasks.filter(function (t) { return t.status !== 'deleted'; });
      const doneTasks = liveTasks.filter(function (t) { return t.status === 'completed'; });
      const movingTasks = liveTasks.filter(function (t) { return t.status === 'in_progress'; });
      const pendingTasks = liveTasks.filter(function (t) { return t.status !== 'completed' && t.status !== 'in_progress'; });

      let progDone = 0;
      let progMoving = 0;
      let progPending = 0;
      if (liveTasks.length > 0) {
        progDone = doneTasks.length;
        progMoving = movingTasks.length;
        progPending = pendingTasks.length;
      } else if (groups.length > 0) {
        groups.forEach(function (g) {
          if (g.status === 'done') progDone++;
          else if (g.status === 'moving') progMoving++;
          else progPending++;
        });
      } else if (teamSubs.length > 0) {
        teamSubs.forEach(function (m) {
          if (isWorkingMember(m)) progMoving++;
          else progPending++;
        });
      }
      const progTotal = progDone + progMoving + progPending;
      const pct = progTotal > 0 ? Math.round((progDone / progTotal) * 100) : 0;

      let phaseBadge = { text: '待启动 · 暂无任务', color: '#9ca3af', bg: 'rgba(156,163,175,0.12)' };
      if (progTotal > 0 && progDone === progTotal) {
        phaseBadge = { text: '全部完成 ✓', color: '#4ade80', bg: 'rgba(74,222,128,0.13)' };
      } else if (progTotal > 0) {
        phaseBadge = { text: '进行中 · 已完成 ' + progDone + '/' + progTotal + (liveTasks.length ? ' 任务' : ' 线程'), color: '#60a5fa', bg: 'rgba(96,165,250,0.13)' };
      } else if (teamSubs.some(isWorkingMember)) {
        phaseBadge = { text: '进行中 · 团队执行中', color: '#60a5fa', bg: 'rgba(96,165,250,0.13)' };
      }

      // Attention 列表
      const attention = [];
      members.forEach(function (m) {
        if (m.status === 'error') {
          attention.push({
            key: 'err-m-' + (m.id || m.name),
            level: 'error',
            title: '成员 ' + cleanName(m.name || m.label || m.id) + ' 报错或异常',
            detail: str(m.summary || m.nowAction, '') || '该成员执行出现异常，点击查看其会话详情。',
            memberId: m.id
          });
        }
      });

      const taskById = {};
      tasks.forEach(function (t) { if (t.id != null) taskById[String(t.id)] = t; });
      liveTasks.forEach(function (t) {
        if (t.status === 'completed') return;
        const depsRaw = safeArr(t.blockedBy);
        const waitingSubjects = [];
        depsRaw.forEach(function (b) {
          const bid = b && typeof b === 'object' ? b.id : b;
          const bt = bid != null ? taskById[String(bid)] : (b && typeof b === 'object' ? b : null);
          if (bt && bt.status !== 'completed' && bt.status !== 'deleted') {
            waitingSubjects.push(str(bt.subject || bt.id, '未命名任务'));
          }
        });
        if (waitingSubjects.length) {
          attention.push({
            key: 'blk-t-' + (t.id || t.subject),
            level: 'amber',
            title: '任务「' + str(t.subject || t.id, '未命名') + '」正在等待 ' + waitingSubjects.join('、') + ' 完成',
            detail: t.ownerName ? '负责人：' + t.ownerName : str(t.description, ''),
            memberId: null
          });
        }
      });

      groups.forEach(function (g) {
        if (g.status === 'blocked') {
          let detail = str(g.nowText || g.goal, '');
          if (!detail && safeArr(g.waitingOn).length) detail = '正在等待 ' + g.waitingOn.length + ' 个跨线程依赖解除';
          attention.push({
            key: 'blk-g-' + (g.id || g.name),
            level: 'amber',
            title: '线程「' + str(g.name || g.id, '未命名') + '」受阻（Blocked）',
            detail: detail || '该线程存在阻塞依赖，建议检查前置任务或成员状态。',
            memberId: null
          });
        }
      });

      const normalizeScope = function (raw) {
        const t = str(raw, '').trim();
        if (!t) return '';
        return t === '/' ? '/' : t.replace(/\/+$/, '');
      };
      const scopesOverlap = function (sA, sB) {
        if (!sA || !sB) return false;
        if (sA === sB || sA === '/' || sB === '/') return true;
        return sA.indexOf(sB + '/') === 0 || sB.indexOf(sA + '/') === 0;
      };
      const inProg = liveTasks.filter(function (t) {
        return t.status === 'in_progress' && safeArr(t.writeScopes).length > 0;
      });
      const overlapPairs = {};
      for (let i = 0; i < inProg.length; i++) {
        for (let j = i + 1; j < inProg.length; j++) {
          const a = inProg[i];
          const b = inProg[j];
          const pairKey = str(a.id || i) + '|' + str(b.id || j);
          if (overlapPairs[pairKey]) continue;
          const overlaps = [];
          const scopesA = safeArr(a.writeScopes);
          const scopesB = safeArr(b.writeScopes);
          scopesA.forEach(function (sa) {
            const sA = normalizeScope(sa);
            if (!sA) return;
            scopesB.forEach(function (sb) {
              const sB = normalizeScope(sb);
              if (!sB) return;
              if (scopesOverlap(sA, sB)) {
                const label = sA.length >= sB.length ? sB : sA;
                if (overlaps.indexOf(label) === -1) overlaps.push(label);
              }
            });
          });
          if (overlaps.length) {
            overlapPairs[pairKey] = true;
            attention.push({
              key: 'ov-' + pairKey,
              level: 'warn',
              title: '写入范围重叠：任务「' + str(a.subject || a.id, 'A') + '」与 任务「' + str(b.subject || b.id, 'B') + '」的修改范围重叠：' + overlaps.slice(0, 5).join('、'),
              detail: '两个进行中任务可能同时修改同一文件或目录，注意合并冲突。',
              memberId: null
            });
          }
        }
      }

      // 最近完成的任务
      let recentDone = null;
      doneTasks.forEach(function (t) {
        if (!recentDone || Number(t.updatedAt || 0) > Number(recentDone.updatedAt || 0)) recentDone = t;
      });

      // Threads 固定顺序 blocked → moving → idle → done
      const rank = { blocked: 0, moving: 1, idle: 2, done: 3 };
      const sortedGroups = groups.slice().sort(function (a, b) {
        const ra = Object.prototype.hasOwnProperty.call(rank, a.status) ? rank[a.status] : 2;
        const rb = Object.prototype.hasOwnProperty.call(rank, b.status) ? rank[b.status] : 2;
        return ra - rb;
      });

      return {
        snap: snap,
        goalText: str(snap.goal || snap.title, '').trim(),
        isSwarm: snap.agentPreset === 'swarm',
        phaseBadge: phaseBadge,
        pct: pct,
        progDone: progDone,
        progMoving: progMoving,
        progPending: progPending,
        progTotal: progTotal,
        attention: attention,
        recentDone: recentDone,
        sortedGroups: sortedGroups,
        worktrees: worktrees,
        coordinator: coordinator,
        teamSubs: teamSubs,
        isEmptySnapshot: !snapshot
      };
    }, [snapshot, rootId]);

    const pad = compact ? 10 : 14;

    // 1. Goal 卡
    const goalCard = h('div', {
      key: 'goal',
      className: 'dsh-swarm-p-card',
      style: { padding: pad + 2, marginBottom: 14, position: 'relative' }
    },
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 } },
        h('span', { style: { fontSize: 11, fontWeight: 600, letterSpacing: '0.14em', color: '#6b7280' } }, 'GOAL'),
        model.isSwarm
          ? pill('Swarm 模式', '#c4b5fd', 'rgba(167,139,250,0.15)', { border: '1px solid rgba(167,139,250,0.28)', fontSize: 11.5, padding: '1px 9px' }, 'swarm-pill')
          : null
      ),
      h('div', { style: { fontSize: 16, fontWeight: 700, color: 'var(--dsh-swarm-ink-1)', lineHeight: 1.4, wordBreak: 'break-word' } },
        model.goalText || (model.isEmptySnapshot ? '暂无数据，先在 Swarm 模式下发一句话启动团队' : '未设置团队目标')
      ),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
        pill(model.phaseBadge.text, model.phaseBadge.color, model.phaseBadge.bg, null, 'phase'),
        model.snap.title && model.snap.goal && model.snap.title !== model.snap.goal
          ? h('span', { className: 'dsh-swarm-p-ellipsis', style: { fontSize: 12, color: '#6b7280', maxWidth: '100%' } }, str(model.snap.title))
          : null
      )
    );

    // 2. Attention
    const attHasError = model.attention.some(function (a) { return a.level === 'error'; });
    const attBody = model.attention.length === 0
      ? h('div', {
        style: {
          padding: '11px 14px',
          borderRadius: 10,
          border: '1px solid rgba(74,222,128,0.25)',
          background: 'rgba(74,222,128,0.08)',
          color: '#86efac',
          fontSize: 12.5,
          display: 'flex',
          alignItems: 'center',
          gap: 8
        }
      }, '✓ 无待拍板项与硬异常，团队运行顺畅')
      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        model.attention.map(function (item) {
          const paletteByLevel = item.level === 'error'
            ? { border: 'rgba(248,113,113,0.28)', bg: 'rgba(248,113,113,0.08)', dot: '#f87171' }
            : item.level === 'warn'
              ? { border: 'rgba(250,204,21,0.28)', bg: 'rgba(250,204,21,0.07)', dot: '#facc15' }
              : { border: 'rgba(251,191,36,0.26)', bg: 'rgba(251,191,36,0.07)', dot: '#fbbf24' };
          return h('div', {
            key: item.key,
            style: {
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 10,
              border: '1px solid ' + paletteByLevel.border,
              background: paletteByLevel.bg
            }
          },
            h('span', { style: { marginTop: 5 } }, statusDot(paletteByLevel.dot, 7)),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontSize: 12.5, fontWeight: 600, color: 'var(--dsh-swarm-ink-1)', wordBreak: 'break-word' } }, item.title),
              item.detail ? h('div', { className: 'dsh-swarm-p-clamp-2', style: { fontSize: 12, color: '#9ca3af', marginTop: 3 } }, item.detail) : null
            ),
            item.memberId != null
              ? h('button', {
                type: 'button',
                className: 'dsh-swarm-p-btn',
                style: { flexShrink: 0 },
                onClick: function () { openSessionSafe(item.memberId, p); }
              }, '查看')
              : null
          );
        })
      );

    const attentionBlock = h('div', { key: 'attention', style: { marginBottom: 16 } },
      sectionTitle('Attention', model.attention.length
        ? pill(String(model.attention.length), attHasError ? '#f87171' : '#fbbf24', attHasError ? 'rgba(248,113,113,0.14)' : 'rgba(251,191,36,0.14)', { fontWeight: 700, fontSize: 11.5 }, 'att-count')
        : null),
      attBody
    );

    // 3. Progress
    const totalSafe = model.progTotal || 1;
    const wDone = (model.progDone / totalSafe) * 100;
    const wMove = (model.progMoving / totalSafe) * 100;
    const wPend = Math.max(0, 100 - wDone - wMove);

    const progressBlock = h('div', { key: 'progress', style: { marginBottom: 16 } },
      sectionTitle('Progress'),
      h('div', { className: 'dsh-swarm-p-card', style: { padding: pad } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8 } },
            h('span', { style: { fontSize: 28, fontWeight: 700, color: 'var(--dsh-swarm-ink-1)', lineHeight: 1.1 } }, model.pct + '%'),
            h('span', { style: { fontSize: 12, color: '#6b7280' } }, '总进度')
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 12 } },
            h('span', { style: { color: '#4ade80' } }, '✓ ' + model.progDone + ' 已完成'),
            h('span', { style: { color: '#60a5fa' } }, '● ' + model.progMoving + ' 进行中'),
            h('span', { style: { color: '#9ca3af' } }, '○ ' + model.progPending + ' 待开始')
          )
        ),
        h('div', {
          style: {
            display: 'flex',
            height: 8,
            borderRadius: 999,
            overflow: 'hidden',
            background: 'var(--dsh-swarm-track)',
            marginTop: 12
          }
        },
          model.progDone > 0 ? h('div', { key: 'pd', style: { width: wDone + '%', background: '#4ade80', height: '100%' } }) : null,
          model.progMoving > 0 ? h('div', { key: 'pm', style: { width: wMove + '%', background: '#60a5fa', height: '100%' } }) : null,
          model.progPending > 0 ? h('div', { key: 'pp', style: { width: wPend + '%', background: 'rgba(156,163,175,0.25)', height: '100%' } }) : null
        ),
        model.recentDone
          ? h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 10, fontSize: 12, color: '#9ca3af' } },
            '最近完成：「',
            h('span', { style: { color: 'var(--dsh-swarm-ink-3)' } }, str(model.recentDone.subject || model.recentDone.id)),
            '」（' + str(model.recentDone.ownerName || '未指派') + ' · ' + fmtTimeSafe(model.recentDone.updatedAt) + '）'
          )
          : null
      )
    );

    // 4. Threads
    const threadLabel = { blocked: 'Blocked', moving: 'Moving', idle: 'Queued', done: 'Done' };
    let threadsBody;
    if (!model.sortedGroups.length) {
      threadsBody = emptyBox('暂无结果线程，任务拆解后将在此展示各条推进线');
    } else {
      threadsBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        model.sortedGroups.map(function (g, gi) {
          const st = g.status || 'idle';
          const dotCol = st === 'done' ? '#4ade80' : st === 'moving' ? '#60a5fa' : st === 'blocked' ? '#f87171' : '#9ca3af';
          const label = threadLabel[st] || 'Queued';
          const total = Math.max(0, Number(g.total || 0));
          const done = Math.max(0, Number(g.done || 0));
          const gPct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : (st === 'done' ? 100 : 0);
          return h('div', {
            key: g.id || ('g-' + gi),
            className: 'dsh-swarm-p-card',
            style: { padding: '11px 14px' }
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
              statusDot(dotCol, 8),
              h('span', { className: 'dsh-swarm-p-ellipsis', style: { fontSize: 14, fontWeight: 600, color: 'var(--dsh-swarm-ink-1)', minWidth: 0 } }, str(g.name || g.id || '未命名线程')),
              h('span', { style: { fontSize: 11, color: dotCol, flexShrink: 0 } }, label),
              h('div', { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 } },
                h('div', { style: { width: 64, height: 4, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' } },
                  h('div', { style: { width: gPct + '%', height: '100%', background: dotCol } })
                ),
                h('span', { style: { fontSize: 12, color: '#9ca3af', fontVariantNumeric: 'tabular-nums' } }, done + '/' + total)
              )
            ),
            g.goal ? h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 6, fontSize: 12.5, color: '#9ca3af' } }, str(g.goal)) : null,
            st === 'done'
              ? (g.nowText
                ? h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 6, fontSize: 12.5, lineHeight: 1.45 } },
                  h('span', { style: { color: '#4ade80', fontWeight: 600, marginRight: 6 } }, 'Done'),
                  h('span', { style: { color: '#9ca3af' } }, str(g.nowText))
                )
                : null)
              : h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 6, fontSize: 12.5, lineHeight: 1.45 } },
                h('span', { style: { color: '#60a5fa', fontWeight: 600, marginRight: 6 } }, 'Now'),
                h('span', { style: { color: 'var(--dsh-swarm-ink-2)' } }, str(g.nowText || '等待线程推进'))
              )
          );
        })
      );
    }
    const threadsBlock = h('div', { key: 'threads', style: { marginBottom: 16 } },
      sectionTitle('Threads', model.sortedGroups.length ? h('span', { style: { fontSize: 12, color: '#6b7280' } }, model.sortedGroups.length + ' 条线程') : null),
      threadsBody
    );

    // 4.5 Worktrees (optional, shown when git worktree isolation is active)
    const worktreesBlock = model.worktrees.length > 0
      ? h('div', { key: 'worktrees', style: { marginBottom: 16 } },
        sectionTitle('Worktrees', h('span', { style: { fontSize: 12, color: '#6b7280' } }, model.worktrees.length + ' 个隔离工作区')),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          model.worktrees.map(function (wt, wi) {
            const meta = worktreeStatusMeta(wt, isDark);
            const ahead = Number(wt.aheadCount) || 0;
            return h('div', {
              key: wt.name || ('wt-' + wi),
              className: 'dsh-swarm-p-card',
              title: str(wt.path || ''),
              style: {
                padding: '9px 13px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap'
              }
            },
              h('span', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsh-swarm-ink-1)' } }, str(wt.name || 'worktree')),
              wt.branch
                ? h('code', {
                  style: {
                    fontSize: 11.5,
                    padding: '1px 6px',
                    borderRadius: 5,
                    background: 'var(--dsh-swarm-code-bg)',
                    color: 'var(--dsh-swarm-ink-2)',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
                  }
                }, '⎇ ' + str(wt.branch))
                : null,
              h('div', { style: { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                pill(meta.text, meta.color, meta.bg, { fontWeight: 600 }, 'st'),
                ahead > 0
                  ? pill('+' + ahead + (ahead === 1 ? ' commit' : ' commits'), isDark ? '#93c5fd' : '#1d4ed8', 'rgba(96,165,250,0.14)', null, 'ah')
                  : null,
                wt.head
                  ? h('code', { style: { fontSize: 11, color: '#9ca3af', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } }, str(wt.head).slice(0, 8))
                  : null
              )
            );
          })
        )
      )
      : null;

    // 5. The team
    const coord = model.coordinator;
    let coordDotCol = '#9ca3af';
    if (coord) {
      if (coord.status === 'error') coordDotCol = '#f87171';
      else if (isWorkingMember(coord)) coordDotCol = '#4ade80';
    }
    const coordinatorCard = coord
      ? h('div', {
        key: 'coord-card',
        className: 'dsh-swarm-p-card dsh-swarm-p-click',
        role: 'button',
        tabIndex: 0,
        onClick: function () { openSessionSafe(rootId != null ? rootId : coord.id, p); },
        onKeyDown: function (e) { if (e && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSessionSafe(rootId != null ? rootId : coord.id, p); } },
        style: { display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', marginBottom: 10, borderColor: 'rgba(251,191,36,0.2)' }
      },
        h('div', {
          style: {
            width: 40, height: 40, borderRadius: 10,
            background: 'rgba(245,158,11,0.16)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
          }
        }, PersonIcon({ color: '#f59e0b', size: 34, crown: true, sleeping: false, working: isWorkingMember(coord), role: coord.role })),
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontSize: 13.5, fontWeight: 700, color: 'var(--dsh-swarm-ink-1)' } }, 'Coordinator'),
            pill('总指挥', '#fbbf24', 'rgba(251,191,36,0.12)', null, 'coord-role')
          ),
          h('div', { className: 'dsh-swarm-p-ellipsis', style: { fontSize: 12, color: '#9ca3af', marginTop: 3 } },
            stripMd(coord.summary || coord.nowAction || '统筹团队目标与任务分派')
          )
        ),
        h('div', { style: { flexShrink: 0, display: 'flex', alignItems: 'center' } }, statusDot(coordDotCol, 9))
      )
      : h('div', { key: 'coord-empty', style: { marginBottom: 10 } }, emptyBox('暂无 Coordinator 会话'));

    const subCards = model.teamSubs.map(function (m, idx) {
      const working = isWorkingMember(m);
      const err = m.status === 'error';
      const c = memberColor(m, idx, rootId);
      const nameStr = str(m.name || m.label || 'member').replace(/^@+/, '');
      const shortName = nameStr.length > 13 ? nameStr.slice(0, 12) + '…' : nameStr;
      const stText = err ? 'Error' : working ? 'Working' : 'Standing by';
      const stColor = err ? '#f87171' : working ? '#4ade80' : '#9ca3af';
      return h('div', {
        key: m.id || ('sub-' + idx),
        className: 'dsh-swarm-p-card dsh-swarm-p-click',
        role: 'button',
        tabIndex: 0,
        onClick: function () { openSessionSafe(m.id, p); },
        onKeyDown: function (e) { if (e && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSessionSafe(m.id, p); } },
        title: str(m.name || m.label),
        style: {
          flex: '0 0 112px',
          width: 112,
          borderRadius: 10,
          padding: '10px 8px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center'
        }
      },
        h('div', { style: { marginBottom: 6 } }, PersonIcon({
          color: c,
          size: 40,
          sleeping: !working && !err,
          role: m.role,
          working: working
        })),
        h('div', { className: 'dsh-swarm-p-ellipsis', style: { width: '100%', fontSize: 12, fontWeight: 600, color: 'var(--dsh-swarm-ink-2)' }, title: nameStr }, shortName),
        h('div', { style: { fontSize: 11, color: stColor, marginTop: 2 } }, stText),
        m.tokens != null
          ? h('div', { style: { fontSize: 10.5, color: '#6b7280', marginTop: 2 } }, fmtTokensSafe(m.tokens) + ' tok')
          : null
      );
    });

    const teamBlock = h('div', { key: 'team' },
      sectionTitle('The team'),
      coordinatorCard,
      model.teamSubs.length
        ? h('div', {
          className: 'dsh-swarm-p-scroll',
          style: { display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }
        }, subCards)
        : h('div', { style: { fontSize: 12, color: '#6b7280', padding: '4px 2px' } }, '暂无子成员，Swarm 派发任务后会自动加入团队')
    );

    return h('div', {
      className: 'dsh-swarm-p dsh-swarm-overview' + (isDark ? '' : ' dsh-swarm-p-light'),
      style: { padding: compact ? '8px 2px' : '10px 2px' }
    },
      sharedStyleEl(),
      goalCard,
      attentionBlock,
      progressBlock,
      threadsBlock,
      worktreesBlock,
      teamBlock
    );
  }

  // ============================ Board ============================

  function BoardPanel(props) {
    const p = props || {};
    const snapshot = p.snapshot || null;
    const rootId = p.rootId;
    const compact = !!p.compact;
    const isDark = p.isDark !== false;
    const onJumpToGraph = typeof p.onJumpToGraph === 'function' ? p.onJumpToGraph : null;

    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [activeChannel, setActiveChannel] = useState('all');
    const [sortDesc, setSortDesc] = useState(false);
    const [expanded, setExpanded] = useState(function () { return new Set(); });
    const [showJump, setShowJump] = useState(false);
    const [highlightedKey, setHighlightedKey] = useState(null);
    const listRef = useRef(null);
    const stickNewestRef = useRef(true);
    const boardCardRefs = useRef({});
    const eventCardRefs = useRef({});
    const highlightTimerRef = useRef(null);

    useEffect(function () {
      return function () {
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      };
    }, []);

    const data = useMemo(function () {
      const events = safeArr(snapshot && snapshot.events);
      const members = safeArr(snapshot && snapshot.members);
      const memberById = new Map();
      const memberByName = new Map();
      const knownNames = new Set(['all', 'coordinator', 'lead', 'watchdog']);
      members.forEach(function (m) {
        if (m.id != null) memberById.set(String(m.id), m);
        const cn = cleanName(m.name || m.label).toLowerCase();
        if (cn) {
          if (!memberByName.has(cn)) memberByName.set(cn, m);
          knownNames.add(cn);
        }
        const ln = cleanName(m.label).toLowerCase();
        if (ln && ln !== 'member') knownNames.add(ln);
      });
      const validSeqs = new Set();
      const validBoardSeqs = new Set();
      const channelSet = new Set(safeArr(snapshot && snapshot.board && snapshot.board.channels).map(function (c) { return str(c, '').trim().toLowerCase(); }).filter(Boolean));
      let hasBoardEvents = false;
      events.forEach(function (ev) {
        if (ev.seq != null) validSeqs.add(Number(ev.seq));
        if (ev.kind === 'board') {
          hasBoardEvents = true;
          if (ev.boardSeq != null) validBoardSeqs.add(Number(ev.boardSeq));
          channelSet.add(str(ev.channel || 'main', 'main').toLowerCase());
        }
      });
      const channels = Array.from(channelSet);

      const q = str(query, '').trim().toLowerCase();
      const filtered = events.filter(function (ev) {
        if (filter === 'message') {
          if (!(ev.kind === 'message' || ev.kind === 'board' || ev.brief)) return false;
        } else if (filter === 'board') {
          if (ev.kind !== 'board') return false;
        } else if (filter === 'done') {
          if (!(ev.doneTag || /\[done\]/i.test(str(ev.text, '')))) return false;
        } else if (filter === 'task') {
          if (!(ev.kind === 'task' || ev.taskId != null)) return false;
        }
        if (activeChannel !== 'all') {
          if (ev.kind !== 'board') return false;
          if (str(ev.channel || 'main', 'main').toLowerCase() !== activeChannel) return false;
        }
        if (!q) return true;
        const toNames = safeArr(ev.toNames);
        const mentions = safeArr(ev.mentions);
        const fromClean = cleanName(ev.fromName);
        const hay = [
          ev.fromName, '@' + fromClean, fromClean,
          ev.toName, ev.toAll ? '@all all' : '',
          ev.channel ? '#' + ev.channel : '',
          ev.boardSeq != null ? '#' + ev.boardSeq : '',
          toNames.join(' '), toNames.map(function (n) { return '@' + cleanName(n); }).join(' '),
          mentions.join(' '), mentions.map(function (n) { return '@' + cleanName(n); }).join(' '),
          ev.text, typeof ev.brief === 'string' ? ev.brief : ''
        ].filter(Boolean).join(' ').toLowerCase();
        return q.split(/\s+/).every(function (tok) { return hay.indexOf(tok) !== -1; });
      });

      filtered.sort(function (a, b) {
        const sa = a.seq != null ? Number(a.seq) : 0;
        const sb = b.seq != null ? Number(b.seq) : 0;
        if (sa !== sb) return sortDesc ? sb - sa : sa - sb;
        return sortDesc ? Number(b.time || 0) - Number(a.time || 0) : Number(a.time || 0) - Number(b.time || 0);
      });

      return {
        events: events,
        filtered: filtered,
        validSeqs: validSeqs,
        validBoardSeqs: validBoardSeqs,
        channels: channels,
        hasBoardEvents: hasBoardEvents,
        memberById: memberById,
        memberByName: memberByName,
        knownNames: knownNames
      };
    }, [snapshot, query, filter, activeChannel, sortDesc]);

    function handleClickPostRef(num, preferBoard) {
      const targetEv = (preferBoard
        ? data.events.find(function (e) { return e.kind === 'board' && Number(e.boardSeq) === num; })
        : null)
        || data.events.find(function (e) { return Number(e.seq) === num; });
      const targetKey = targetEv && targetEv.seq != null ? targetEv.seq : null;
      const el = (preferBoard ? boardCardRefs.current[num] : null) || eventCardRefs.current[targetKey != null ? targetKey : num] || boardCardRefs.current[num];
      if (el && typeof el.scrollIntoView === 'function') {
        try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      }
      if (targetKey != null) {
        setHighlightedKey(targetKey);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(function () { setHighlightedKey(null); }, 1800);
      } else if (onJumpToGraph) {
        onJumpToGraph(num);
      }
    }

    const visibleCount = data.filtered.length;
    useEffect(function () {
      const el = listRef.current;
      if (!el) return;
      if (stickNewestRef.current) {
        try { el.scrollTop = sortDesc ? 0 : el.scrollHeight; } catch (e) { /* ignore */ }
      }
    }, [visibleCount, sortDesc]);

    function scrollToNewest() {
      const el = listRef.current;
      stickNewestRef.current = true;
      setShowJump(false);
      if (!el) return;
      try { el.scrollTop = sortDesc ? 0 : el.scrollHeight; } catch (e) { /* ignore */ }
    }

    function handleScroll(e) {
      const el = (e && e.target) || listRef.current;
      if (!el) return;
      const near = sortDesc
        ? Number(el.scrollTop || 0) < 80
        : (Number(el.scrollHeight || 0) - Number(el.scrollTop || 0) - Number(el.clientHeight || 0)) < 80;
      stickNewestRef.current = near;
      setShowJump(!near);
    }

    function toggleExpand(seq, idx) {
      const key = seq != null ? seq : 'idx-' + idx;
      setExpanded(function (prev) {
        const next = new Set(prev || []);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    }

    const inputStyle = {
      background: '#14171d',
      border: '1px solid rgba(255,255,255,0.1)',
      borderRadius: 8,
      color: '#e5e7eb',
      padding: '7px 12px',
      fontSize: 12.5,
      outline: 'none'
    };

    const toolbar = h('div', {
      style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12, flexShrink: 0 }
    },
      h('input', {
        type: 'text',
        className: 'dsh-swarm-p-input',
        placeholder: 'Search posts, @members...',
        value: query,
        onChange: function (e) { setQuery(e && e.target ? e.target.value : ''); },
        style: Object.assign({}, inputStyle, { flex: 1, minWidth: 160 })
      }),
      h('select', {
        className: 'dsh-swarm-p-input dsh-swarm-p-select',
        value: filter,
        onChange: function (e) { setFilter(e && e.target ? e.target.value : 'all'); },
        style: Object.assign({}, inputStyle, { cursor: 'pointer' })
      },
        h('option', { value: 'all' }, '全部动态'),
        h('option', { value: 'message' }, '消息与共享板'),
        data.hasBoardEvents ? h('option', { value: 'board' }, '仅共享板') : null,
        h('option', { value: 'done' }, '含 [done] 回执'),
        h('option', { value: 'task' }, '仅任务状态')
      ),
      h('div', { style: { display: 'inline-flex', gap: 4, flexShrink: 0 } },
        h('button', {
          type: 'button',
          className: 'dsh-swarm-p-btn' + (sortDesc ? ' dsh-swarm-p-btn-active' : ''),
          onClick: function () { stickNewestRef.current = true; setShowJump(false); setSortDesc(true); }
        }, '最新优先'),
        h('button', {
          type: 'button',
          className: 'dsh-swarm-p-btn' + (!sortDesc ? ' dsh-swarm-p-btn-active' : ''),
          onClick: function () { stickNewestRef.current = true; setShowJump(false); setSortDesc(false); }
        }, '时间正序')
      ),
      h('button', {
        type: 'button',
        className: 'dsh-swarm-p-btn',
        title: '跳到最新',
        onClick: scrollToNewest,
        style: { flexShrink: 0 }
      }, sortDesc ? '跳到最新 ↑' : '跳到最新 ↓')
    );

    const channelBar = data.channels.length > 0
      ? h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10, flexShrink: 0 }
      },
        h('button', {
          type: 'button',
          className: 'dsh-swarm-p-btn' + (activeChannel === 'all' ? ' dsh-swarm-p-btn-active' : ''),
          onClick: function () { setActiveChannel('all'); }
        }, '全部频道'),
        data.channels.map(function (ch) {
          const isAct = activeChannel === ch;
          return h('button', {
            key: 'ch-' + ch,
            type: 'button',
            className: 'dsh-swarm-p-btn' + (isAct ? ' dsh-swarm-p-btn-active' : ''),
            onClick: function () { setActiveChannel(isAct ? 'all' : ch); }
          }, '#' + ch);
        })
      )
      : null;

    let listContent;
    if (!data.events.length) {
      listContent = h('div', { style: { paddingTop: 8 } }, emptyBox('暂无消息动态，先在 Swarm 模式下发一句话启动团队'));
    } else if (!visibleCount) {
      listContent = h('div', { style: { paddingTop: 8 } }, emptyBox('没有匹配当前搜索或筛选条件的消息'));
    } else {
      listContent = data.filtered.map(function (ev, idx) {
        const fromRaw = ev.fromName || 'member';
        const fromClean = cleanName(fromRaw);
        const senderMember = (ev.fromId != null ? data.memberById.get(String(ev.fromId)) : null)
          || data.memberByName.get(fromClean.toLowerCase())
          || null;
        const isWatchdog = fromClean.toLowerCase() === 'watchdog' || str(ev.role, '').toLowerCase() === 'watchdog';
        const isBoard = ev.kind === 'board';
        const isCoord = !isWatchdog && (ev.fromId === rootId || fromClean.toLowerCase() === 'coordinator' || fromRaw === 'coordinator' || (senderMember && senderMember.role === 'coordinator'));
        const senderRole = isWatchdog ? 'watchdog' : ((senderMember && senderMember.role) || ev.role || (isCoord ? 'coordinator' : 'worker'));
        const avatarColor = isWatchdog
          ? '#f59e0b'
          : (isCoord
            ? '#f59e0b'
            : memberColor(senderMember || { id: ev.fromId, name: fromClean, role: senderRole }, idx, rootId));

        // 接收者展示
        let toNodes = [];
        if (ev.toAll) {
          toNodes.push(h('span', { key: 'all', style: { color: '#93c5fd', fontWeight: 600 } }, '@all'));
        } else {
          let names = safeArr(ev.toNames).map(function (n) { return cleanName(n); });
          if (!names.length && ev.toName) names = [cleanName(ev.toName)];
          names = names.filter(function (n) { return n && n !== 'member'; });
          const show = names.slice(0, 3);
          show.forEach(function (n, i) {
            toNodes.push(h('span', { key: 'tn' + i, style: { color: '#93c5fd' } }, '@' + n));
            if (i < show.length - 1) toNodes.push(h('span', { key: 'sep' + i, style: { color: '#6b7280' } }, ', '));
          });
          if (names.length > 3) {
            toNodes.push(h('span', { key: 'more', style: { color: '#9ca3af', fontSize: 11.5, marginLeft: 4 } }, '等 ' + names.length + ' 人'));
          }
        }
        const showArrow = ev.toAll || toNodes.length > 0 || ev.kind === 'task';

        const mentions = safeArr(ev.mentions).filter(function (m) {
          return data.knownNames.has(cleanName(m).toLowerCase());
        });
        const briefTag = !!ev.brief;
        const doneTag = !!ev.doneTag;
        const hasTagRow = isBoard || isWatchdog || briefTag || doneTag || mentions.length > 0;

        const fullText = str(ev.text, '');
        const lineCount = fullText ? fullText.split('\n').length : 0;
        const needFold = fullText.length > 320 || lineCount > 7;
        const expKey = ev.seq != null ? ev.seq : 'idx-' + idx;
        const isExpanded = expanded.has(expKey);
        let foldPreview = fullText;
        if (needFold) {
          foldPreview = fullText.split('\n').slice(0, 7).join('\n');
          if (foldPreview.length > 280) foldPreview = safeTruncatePreview(foldPreview, 280);
          else foldPreview = safeTruncatePreview(foldPreview, foldPreview.length);
          if (foldPreview.length >= fullText.length) foldPreview = safeTruncatePreview(fullText, Math.max(1, fullText.length - 1));
        }
        const displayText = needFold && !isExpanded ? foldPreview + '...' : fullText;

        const footerRight = onJumpToGraph
          ? h('span', {
            className: 'dsh-swarm-p-graph-link',
            onClick: function (e) {
              if (e && e.stopPropagation) e.stopPropagation();
              onJumpToGraph(ev.seq);
            }
          }, '在 Graph 中定位 ↗')
          : null;

        const foldButton = needFold
          ? h('button', {
            type: 'button',
            onClick: function (e) {
              if (e && e.stopPropagation) e.stopPropagation();
              toggleExpand(ev.seq, idx);
            },
            style: {
              display: 'inline-block',
              marginTop: 6,
              padding: '2px 0',
              border: 'none',
              background: 'transparent',
              color: '#93c5fd',
              fontSize: 12,
              cursor: 'pointer'
            }
          }, isExpanded ? '收起' : ('展开全文（共 ' + lineCount + ' 行）'))
          : null;

        const isHighlighted = highlightedKey != null && highlightedKey === expKey;
        return h('div', {
          key: expKey,
          ref: function (node) {
            if (ev.seq != null) {
              if (node) eventCardRefs.current[ev.seq] = node;
              else delete eventCardRefs.current[ev.seq];
            }
            if (isBoard && ev.boardSeq != null) {
              if (node) boardCardRefs.current[ev.boardSeq] = node;
              else delete boardCardRefs.current[ev.boardSeq];
            }
          },
          'data-board-seq': isBoard && ev.boardSeq != null ? String(ev.boardSeq) : undefined,
          className: 'dsh-swarm-p-card',
          style: {
            borderRadius: 12,
            padding: '12px 16px',
            marginBottom: 10,
            display: 'flex',
            gap: 12,
            alignItems: 'flex-start',
            borderColor: isWatchdog ? 'rgba(245,158,11,0.34)' : undefined,
            boxShadow: isHighlighted ? '0 0 0 2px rgba(96,165,250,0.75)' : undefined,
            transition: 'box-shadow 0.25s ease'
          }
        },
          // 左侧头像
          h('div', {
            style: {
              width: 38,
              height: 38,
              borderRadius: 10,
              background: (isCoord || isWatchdog) ? 'rgba(245,158,11,0.2)' : hexToRgba(avatarColor, 0.16),
              border: '1px solid ' + ((isCoord || isWatchdog) ? 'rgba(245,158,11,0.28)' : hexToRgba(avatarColor, 0.24)),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }
          }, PersonIcon({
            color: avatarColor,
            size: 32,
            crown: isCoord,
            sleeping: false,
            working: ev.kind === 'task' || !isCoord,
            role: isWatchdog ? 'watchdog' : senderRole
          })),
          // 右侧主体
          h('div', { style: { flex: 1, minWidth: 0 } },
            // 第一行
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', rowGap: 4 } },
              isBoard && ev.boardSeq != null
                ? pill('#' + ev.boardSeq, isDark ? '#a5b4fc' : '#4338ca', 'rgba(99,102,241,0.18)', { fontWeight: 700, fontVariantNumeric: 'tabular-nums' }, 'bseq')
                : null,
              h('span', { style: { fontWeight: 700, color: 'var(--dsh-swarm-ink-1)', fontSize: 13 } }, '@' + fromClean),
              showArrow ? h('span', { style: { color: '#6b7280', fontSize: 12 } }, '→') : null,
              ev.kind === 'task'
                ? pill('任务板更新', '#9ca3af', 'rgba(156,163,175,0.12)', { marginRight: 2 }, 'task-tag')
                : null,
              toNodes,
              h('span', { style: { marginLeft: 'auto', fontSize: 12, color: '#6b7280', flexShrink: 0, fontVariantNumeric: 'tabular-nums' } },
                '#' + str(ev.seq != null ? ev.seq : '-', '-') + ' · ' + fmtTimeSafe(ev.time)
              )
            ),
            // 第二行标签
            hasTagRow
              ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 7 } },
                isBoard ? pill('#' + str(ev.channel || 'main', 'main'), isDark ? '#5eead4' : '#0f766e', 'rgba(45,212,191,0.15)', { fontWeight: 600 }, 'bch') : null,
                isWatchdog ? pill('Watchdog', isDark ? '#fbbf24' : '#b45309', 'rgba(245,158,11,0.18)', { fontWeight: 700 }, 'wd') : null,
                briefTag ? pill('任务简报', '#60a5fa', 'rgba(96,165,250,0.13)', null, 'brief') : null,
                doneTag ? pill('[done]', isDark ? '#4ade80' : '#15803d', 'rgba(74,222,128,0.13)', { fontWeight: 700 }, 'done') : null,
                mentions.slice(0, 12).map(function (m, mi) {
                  return pill('@' + cleanName(m), '#9ca3af', 'rgba(156,163,175,0.11)', { fontWeight: 400 }, 'mt' + mi);
                })
              )
              : null,
            // 正文
            fullText
              ? h('div', {
                style: {
                  marginTop: hasTagRow ? 8 : 6,
                  fontSize: 13,
                  lineHeight: 1.6,
                  color: 'var(--dsh-swarm-ink-3)',
                  wordBreak: 'break-word'
                }
              }, renderRichText(displayText, {
                validSeqs: data.validSeqs,
                validBoardSeqs: data.validBoardSeqs,
                knownNames: data.knownNames,
                onClickRef: handleClickPostRef,
                onJumpToGraph: onJumpToGraph
              }))
              : null,
            (foldButton || footerRight)
              ? h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: foldButton ? 0 : 6, minHeight: 18 } },
                foldButton || h('span'),
                footerRight
              )
              : null
          )
        );
      });
    }

    return h('div', {
      className: 'dsh-swarm-p dsh-swarm-board' + (isDark ? '' : ' dsh-swarm-p-light'),
      style: {
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        height: '100%',
        padding: compact ? '4px 2px' : '8px 2px'
      }
    },
      sharedStyleEl(),
      toolbar,
      channelBar,
      h('div', { style: { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h('div', {
          ref: listRef,
          className: 'dsh-swarm-p-scroll',
          onScroll: handleScroll,
          style: { flex: 1, overflowY: 'auto', minHeight: 0, paddingRight: 2 }
        }, listContent),
        showJump && visibleCount > 0
          ? h('button', {
            type: 'button',
            onClick: scrollToNewest,
            style: {
              position: 'absolute',
              right: 14,
              bottom: 12,
              padding: '5px 12px',
              borderRadius: 999,
              border: '1px solid rgba(96,165,250,0.4)',
              background: isDark ? 'rgba(21,24,31,0.94)' : 'rgba(255,255,255,0.96)',
              color: isDark ? '#93c5fd' : '#1d4ed8',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              boxShadow: '0 4px 14px rgba(0,0,0,0.35)'
            }
          }, sortDesc ? '回到最新 ↑' : '回到最新 ↓')
          : null
      ),
      visibleCount > 0
        ? h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, flexShrink: 0 } },
          h('span', { style: { fontSize: 11.5, color: '#6b7280' } }, '显示 ' + visibleCount + ' / ' + data.events.length + ' 条动态'),
          h('button', {
            type: 'button',
            className: 'dsh-swarm-p-btn',
            onClick: scrollToNewest
          }, sortDesc ? '跳到最新 ↑' : '跳到最新 ↓')
        )
        : null
    );
  }

  // ============================ Members ============================

  function MembersPanel(props) {
    const p = props || {};
    const snapshot = p.snapshot || null;
    const rootId = p.rootId;
    const compact = !!p.compact;
    const isDark = p.isDark !== false;

    const [query, setQuery] = useState('');

    const model = useMemo(function () {
      const snap = snapshot || {};
      const members = safeArr(snap.members);
      let coordinator = null;
      for (let i = 0; i < members.length; i++) {
        if (isCoordinatorMember(members[i], rootId)) { coordinator = members[i]; break; }
      }
      if (!coordinator && members.length && members[0].role === 'coordinator') coordinator = members[0];
      const subs = members.filter(function (m) { return m !== coordinator && !isCoordinatorMember(m, rootId); });

      const q = str(query, '').trim().toLowerCase();
      const match = function (m) {
        if (!q) return true;
        const cn = cleanName(m.name || m.label);
        const hay = [
          m.name, '@' + cn, cn, m.label, m.brief, m.nowAction, m.summary, m.model, m.role
        ].filter(Boolean).join(' ').toLowerCase();
        return q.split(/\s+/).every(function (tok) { return hay.indexOf(tok) !== -1; });
      };

      const active = subs.filter(function (m) { return isWorkingMember(m) && match(m); });
      const standby = subs.filter(function (m) { return !isWorkingMember(m) && match(m); });
      const wtByName = new Map();
      safeArr(snap.worktrees).forEach(function (wt) {
        const k = cleanName(wt.name).toLowerCase();
        if (k) wtByName.set(k, wt);
      });

      return {
        snap: snap,
        isEmptySnapshot: !snapshot,
        coordinator: coordinator,
        active: active,
        standby: standby,
        wtByName: wtByName,
        totalSubs: subs.length
      };
    }, [snapshot, rootId, query]);

    const inputStyle = {
      width: '100%',
      background: '#14171d',
      border: '1px solid rgba(255,255,255,0.1)',
      borderRadius: 8,
      color: '#e5e7eb',
      padding: '7px 12px',
      fontSize: 12.5,
      outline: 'none',
      marginBottom: 16
    };

    const pad = compact ? '12px' : '14px 16px';

    // Coordinator 专区
    const c = model.coordinator;
    let coordCard;
    if (c) {
      const cMetaParts = [];
      const cDur = Number(c.durationMs) > 0 ? fmtDurSafe(c.durationMs) : '-';
      if (cDur !== '-') cMetaParts.push(cDur);
      if (c.tokens != null) cMetaParts.push(fmtTokensSafe(c.tokens) + ' tok');
      const cMetaText = cMetaParts.join(' · ');
      const cSummary = stripMd(c.summary || (model.snap && model.snap.goal) || '统筹团队目标与任务分派');
      const cNow = stripMd(c.nowAction || '协调各成员推进任务');
      coordCard = h('div', {
        className: 'dsh-swarm-p-card dsh-swarm-p-click',
        role: 'button',
        tabIndex: 0,
        onClick: function () { openSessionSafe(rootId != null ? rootId : c.id, p); },
        onKeyDown: function (e) { if (e && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSessionSafe(rootId != null ? rootId : c.id, p); } },
        style: {
          padding: pad,
          borderRadius: 12,
          marginBottom: 18,
          borderColor: 'rgba(251,191,36,0.22)'
        }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
          h('div', {
            style: {
              width: 44, height: 44, borderRadius: 11,
              background: 'rgba(245,158,11,0.18)',
              border: '1px solid rgba(245,158,11,0.26)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
            }
          }, PersonIcon({ color: '#f59e0b', size: 38, crown: true, sleeping: false, working: isWorkingMember(c), role: c.role || 'coordinator' })),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { fontSize: 15, fontWeight: 700, color: 'var(--dsh-swarm-ink-1)' } }, '@coordinator')
          ),
          h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 } },
            c.model ? h('span', { style: { fontSize: 11.5, color: '#9ca3af' } }, str(c.model)) : null,
            cMetaText ? h('span', { style: { fontSize: 12, color: 'var(--dsh-swarm-ink-2)', fontWeight: 500, fontVariantNumeric: 'tabular-nums' } }, cMetaText) : null
          )
        ),
        h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 10, fontSize: 12.5, color: '#9ca3af', lineHeight: 1.5 } }, cSummary),
        h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 4, fontSize: 12.5, lineHeight: 1.5 } },
          h('span', { style: { color: '#60a5fa', fontWeight: 600, marginRight: 6, fontSize: 11.5 } }, 'Now'),
          h('span', { style: { color: 'var(--dsh-swarm-ink-3)' } }, cNow)
        )
      );
    } else {
      coordCard = h('div', { style: { marginBottom: 18 } }, emptyBox(model.isEmptySnapshot ? '暂无数据，先在 Swarm 模式下发一句话启动团队' : '暂无 Coordinator 信息'));
    }

    function memberCard(m, idx, isActive) {
      const cHex = memberColor(m, idx, rootId);
      const nameClean = cleanName(m.name || m.label || m.id);
      const matchedWt = model.wtByName.get(nameClean.toLowerCase()) || model.wtByName.get(cleanName(m.label).toLowerCase()) || null;
      const wtMeta = matchedWt ? worktreeStatusMeta(matchedWt, isDark) : null;
      const wtAhead = matchedWt ? (Number(matchedWt.aheadCount) || 0) : 0;
      const briefLine = stripMd(m.label ? str(m.label) : firstLine(m.brief));
      const metaParts = [];
      const dur = Number(m.durationMs) > 0 ? fmtDurSafe(m.durationMs) : '-';
      const tok = m.tokens != null ? fmtTokensSafe(m.tokens) : '-';
      if (dur !== '-') metaParts.push(dur);
      if (tok !== '-') metaParts.push(tok + ' tok');

      const statusLabel = isActive
        ? h('span', { style: { fontSize: 12, color: '#60a5fa', fontWeight: 500 } }, 'Working')
        : h('span', { style: { fontSize: 12, color: '#9ca3af' } }, 'Standing by');

      return h('div', {
        key: m.id || ('m-' + idx + '-' + (isActive ? 'a' : 's')),
        className: 'dsh-swarm-p-card dsh-swarm-p-click',
        role: 'button',
        tabIndex: 0,
        onClick: function () { openSessionSafe(m.id, p); },
        onKeyDown: function (e) { if (e && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSessionSafe(m.id, p); } },
        style: {
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
          padding: pad,
          marginBottom: 10,
          cursor: m.id != null ? 'pointer' : 'default'
        }
      },
        // 44px 小人头像块
        h('div', {
          style: {
            position: 'relative',
            width: 44,
            height: 44,
            borderRadius: 12,
            background: hexToRgba(cHex, 0.15),
            border: '1px solid ' + hexToRgba(cHex, 0.22),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }
        },
          PersonIcon({
            color: cHex,
            size: 38,
            sleeping: !isActive,
            role: m.role,
            working: isActive
          }),
          isActive
            ? h('span', {
              title: '工作中',
              style: {
                position: 'absolute',
                right: -2,
                bottom: -2,
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: '#4ade80',
                border: '2px solid var(--dsh-swarm-card-bg)'
              }
            })
            : null
        ),
        // 中间信息
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', rowGap: 4 } },
            h('span', { className: 'dsh-swarm-p-ellipsis', style: { fontSize: 14, fontWeight: 700, color: 'var(--dsh-swarm-ink-1)', maxWidth: '100%' } }, '@' + nameClean),
            statusLabel,
            !isActive && m.status === 'error' ? pill('Error', '#f87171', 'rgba(248,113,113,0.14)', { fontWeight: 600 }, 'err-pill') : null,
            rolePill(m.role, 'role-pill'),
            matchedWt
              ? h('span', {
                key: 'wt-pill',
                title: str(matchedWt.path || matchedWt.branch || ''),
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 11,
                  lineHeight: '18px',
                  padding: '0 7px',
                  borderRadius: 6,
                  background: wtMeta.bg,
                  color: wtMeta.color,
                  fontWeight: 500,
                  maxWidth: '100%'
                }
              },
                '⎇ ' + str(matchedWt.branch || matchedWt.name) + ' · ' + wtMeta.text + (wtAhead > 0 ? (' +' + wtAhead) : '')
              )
              : null
          ),
          h('div', { className: 'dsh-swarm-p-ellipsis', style: { marginTop: 4, fontSize: 12.5, color: '#9ca3af' } },
            briefLine || (isActive ? '执行分配的子任务' : '待命，等待新任务指派')
          ),
          isActive
            ? h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 4, fontSize: 12.5, lineHeight: 1.45 } },
              h('span', { style: { color: '#60a5fa', fontWeight: 600, fontSize: 11.5, marginRight: 6 } }, 'Now'),
              h('span', { style: { color: 'var(--dsh-swarm-ink-3)' } }, stripMd(m.nowAction || '正在处理任务步骤'))
            )
            : h('div', { className: 'dsh-swarm-p-clamp-2', style: { marginTop: 4, fontSize: 12.5, lineHeight: 1.45, color: '#9ca3af' } },
              stripMd(m.summary || m.nowAction || '暂无最近交付摘要')
            )
        ),
        // 右侧元信息与操作
        h('div', {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            alignSelf: 'stretch',
            gap: 6,
            flexShrink: 0
          }
        },
          h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 } },
            m.model ? h('span', { style: { fontSize: 11, color: '#9ca3af', maxWidth: 130 }, className: 'dsh-swarm-p-ellipsis' }, str(m.model)) : null,
            metaParts.length
              ? h('span', { style: { fontSize: 11, color: '#6b7280', fontVariantNumeric: 'tabular-nums' } }, metaParts.join(' · '))
              : null,
            !isActive && m.lastActiveAt != null
              ? h('span', { style: { fontSize: 11, color: '#9ca3af', fontVariantNumeric: 'tabular-nums' }, title: '最后活跃时间' },
                fmtTimeSafe(m.lastActiveAt)
              )
              : null
          ),
          h('button', {
            type: 'button',
            className: 'dsh-swarm-p-open-btn',
            title: '打开会话',
            'aria-label': '打开 ' + nameClean + ' 会话',
            onClick: function (e) {
              if (e && e.stopPropagation) e.stopPropagation();
              openSessionSafe(m.id, p);
            }
          }, '↗')
        )
      );
    }

    function groupHeader(label, count, accent) {
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10, marginTop: 2 } },
        accent ? statusDot(accent, 6) : null,
        h('span', { style: { fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', color: '#6b7280' } }, label),
        h('span', {
          style: {
            fontSize: 11,
            fontWeight: 600,
            color: '#9ca3af',
            background: 'rgba(255,255,255,0.06)',
            borderRadius: 6,
            padding: '0 6px',
            lineHeight: '17px'
          }
        }, count)
      );
    }

    return h('div', {
      className: 'dsh-swarm-p dsh-swarm-members' + (isDark ? '' : ' dsh-swarm-p-light'),
      style: { padding: compact ? '4px 2px' : '8px 2px' }
    },
      sharedStyleEl(),
      h('input', {
        type: 'text',
        className: 'dsh-swarm-p-input',
        placeholder: 'Search members',
        value: query,
        onChange: function (e) { setQuery(e && e.target ? e.target.value : ''); },
        style: inputStyle
      }),
      coordCard,
      h('div', { style: { marginBottom: 18 } },
        groupHeader('ACTIVE', model.active.length, '#4ade80'),
        model.active.length
          ? model.active.map(function (m, i) { return memberCard(m, i, true); })
          : h('div', { style: { fontSize: 12, color: '#6b7280', padding: '4px 2px 6px' } }, model.totalSubs ? '当前没有正在执行任务的成员' : '暂无成员，启动 Swarm 团队后自动展示')
      ),
      h('div', null,
        groupHeader('STANDING BY', model.standby.length, null),
        model.standby.length
          ? model.standby.map(function (m, i) { return memberCard(m, i, false); })
          : h('div', { style: { fontSize: 12, color: '#6b7280', padding: '4px 2px' } }, model.totalSubs ? '没有待命的成员' : '暂无待命成员')
      )
    );
  }

  return { OverviewPanel: OverviewPanel, BoardPanel: BoardPanel, MembersPanel: MembersPanel };
}
module.exports = { createPanels: createPanels };
