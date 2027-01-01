// DSH Swarm Graph 主视图：团队六边形图 + Mentions 关系图 + 消息弧线回放 + 当前事件详情卡
// 由构建脚本拼入同一 factory(require) 闭包：严禁 import/export/JSX/require。
function createGraphView(deps) {
  const d = deps || {};
  const React = d.React;
  const h = React.createElement;
  const useState = React.useState;
  const useEffect = React.useEffect;
  const useRef = React.useRef;
  let svgInstanceSeq = 0;

  const GOLD = '#f59e0b';
  const GREEN_EDGE = '#8ac926';
  const BLUE_MSG = '#60a5fa';
  const LIVE_MESSAGE_MS = 5600; // 最多四轮 1.4 秒的光点动画，按发送时间计
  const YELLOW_WAIT = '#eab308';
  const SKIN = '#ffedd5';
  const SKIN_LINE = '#9a3412';
  const VERIFIER_GREEN = '#22c55e';
  const MONITOR_TEAL = '#2dd4bf';
  const NIGHT_BLUE = '#3b82f6';
  const FALLBACK_PALETTE = ['#38bdf8', '#4ade80', '#e879f9', '#818cf8', '#2dd4bf', '#f472b6', '#fb923c'];
  const PALETTE = Array.isArray(d.hivePalette) && d.hivePalette.filter((c) => typeof c === 'string' && c).length
    ? d.hivePalette.filter((c) => typeof c === 'string' && c)
    : FALLBACK_PALETTE;

  const CSS_TEXT = [
    '.dsh-swarm-graph { --dsh-swarm-g-ink-1: #f3f4f6; --dsh-swarm-g-ink-2: #e5e7eb; --dsh-swarm-g-ink-3: #d1d5db; --dsh-swarm-g-bar-bg: #14171d; --dsh-swarm-g-code-bg: rgba(255,255,255,0.1); color: var(--dsh-swarm-g-ink-2); font-size: 13px; width: 100%; box-sizing: border-box; }',
    '.dsh-swarm-graph *, .dsh-swarm-graph *::before, .dsh-swarm-graph *::after { box-sizing: border-box; }',
    '.dsh-swarm-g-card { background: #090b0e; border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; overflow: hidden; }',
    '.dsh-swarm-g-controls { padding: 12px 14px 10px; border-bottom: 1px solid rgba(255,255,255,0.06); display: flex; flex-direction: column; gap: 10px; background: #0d1015; }',
    '.dsh-swarm-g-row { display: flex; align-items: center; gap: 10px; min-width: 0; }',
    '.dsh-swarm-g-row-between { justify-content: space-between; flex-wrap: wrap; gap: 8px; }',
    '.dsh-swarm-g-btns { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }',
    '.dsh-swarm-g-btn { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 28px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.07); background: #1c2028; color: #d1d5db; cursor: pointer; padding: 0; transition: background 0.15s ease, color 0.15s ease; }',
    '.dsh-swarm-g-btn:hover { background: #2b303b; color: #ffffff; }',
    '.dsh-swarm-g-btn.dsh-swarm-g-active { background: #2b303b; color: #ffffff; border-color: rgba(255,255,255,0.14); }',
    '.dsh-swarm-g-btn:focus-visible, .dsh-swarm-g-live:focus-visible, .dsh-swarm-g-select:focus-visible, .dsh-swarm-g-seg:focus-visible, .dsh-swarm-g-small-btn:focus-visible { outline: 2px solid rgba(96,165,250,0.75); outline-offset: 2px; }',
    '.dsh-swarm-g-range { -webkit-appearance: none; appearance: none; height: 4px; border-radius: 999px; outline: none; cursor: pointer; flex: 1 1 auto; min-width: 50px; }',
    '.dsh-swarm-g-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 13px; height: 13px; border-radius: 50%; background: #ffffff; border: none; box-shadow: 0 1px 4px rgba(0,0,0,0.55); cursor: pointer; }',
    '.dsh-swarm-g-range::-moz-range-thumb { width: 13px; height: 13px; border-radius: 50%; background: #ffffff; border: none; box-shadow: 0 1px 4px rgba(0,0,0,0.55); cursor: pointer; }',
    '.dsh-swarm-g-live { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.08); background: #1c2028; color: #d1d5db; font-size: 12px; font-weight: 600; cursor: pointer; flex-shrink: 0; transition: background 0.15s ease; }',
    '.dsh-swarm-g-live:hover { background: #2b303b; }',
    '.dsh-swarm-g-live-dot { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; flex-shrink: 0; }',
    '.dsh-swarm-g-live-dot.is-on { background: #4ade80; animation: dshSwarmPulse 2.2s ease-in-out infinite; }',
    '@keyframes dshSwarmPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(74,222,128,0.45); } 50% { box-shadow: 0 0 0 5px rgba(74,222,128,0); } }',
    '.dsh-swarm-g-seg-wrap { display: inline-flex; background: #1c2028; border-radius: 8px; padding: 2px; gap: 2px; border: 1px solid rgba(255,255,255,0.05); }',
    '.dsh-swarm-g-seg { border: none; background: transparent; color: #9ca3af; font-size: 12px; font-weight: 500; padding: 4px 11px; border-radius: 6px; cursor: pointer; transition: background 0.15s ease, color 0.15s ease; }',
    '.dsh-swarm-g-seg:hover { color: #e5e7eb; }',
    '.dsh-swarm-g-seg.is-active { background: #2b303b; color: #ffffff; }',
    '.dsh-swarm-g-select { background: transparent; border: 1px solid rgba(255,255,255,0.1); color: #d1d5db; border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer; outline: none; }',
    '.dsh-swarm-g-select:hover { border-color: rgba(255,255,255,0.2); }',
    '.dsh-swarm-g-select option { background: #14171d; color: #e5e7eb; }',
    '.dsh-swarm-g-canvas { position: relative; width: 100%; background: radial-gradient(ellipse at 50% 44%, #11161f 0%, #090b0e 72%); }',
    '.dsh-swarm-g-svg { display: block; width: 100%; user-select: none; -webkit-user-select: none; }',
    '.dsh-swarm-g-svg text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }',
    '.dsh-swarm-g-person { cursor: pointer; }',
    '.dsh-swarm-g-person:hover .dsh-swarm-g-person-fig { filter: brightness(1.1); }',
    '.dsh-swarm-g-pop { transform-box: fill-box; transform-origin: center bottom; animation: dshSwarmPopIn 0.45s cubic-bezier(0.22, 1, 0.36, 1) both; }',
    '@keyframes dshSwarmPopIn { 0% { transform: scale(0.3); opacity: 0; } 70% { transform: scale(1.08); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }',
    '.dsh-swarm-g-bob { transform-box: fill-box; transform-origin: center bottom; animation: dshSwarmWorkBob 0.8s ease-in-out infinite; }',
    '@keyframes dshSwarmWorkBob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }',
    '.dsh-swarm-g-type { transform-box: fill-box; transform-origin: center; animation: dshSwarmType 0.8s ease-in-out infinite; }',
    '@keyframes dshSwarmType { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.2px); } }',
    '.dsh-swarm-g-shadow-run { transform-box: fill-box; transform-origin: center; animation: dshSwarmShadowPulse 0.8s ease-in-out infinite; }',
    '@keyframes dshSwarmShadowPulse { 0%, 100% { transform: scaleX(1); opacity: 1; } 50% { transform: scaleX(0.84); opacity: 0.72; } }',
    '.dsh-swarm-g-breathe { transform-box: fill-box; transform-origin: center bottom; animation: dshSwarmBreathe 3.2s ease-in-out infinite; }',
    '@keyframes dshSwarmBreathe { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(0.8px); } }',
    '.dsh-swarm-g-sparkle { transform-box: fill-box; transform-origin: center; animation: dshSwarmSparkle 2s ease-in-out infinite; }',
    '@keyframes dshSwarmSparkle { 0%, 100% { opacity: 0.35; transform: scale(0.75); } 50% { opacity: 1; transform: scale(1.15); } }',
    '.dsh-swarm-g-work-bubble { transform-box: fill-box; transform-origin: center; animation: dshSwarmBubbleUp 1.6s ease-out infinite; }',
    '@keyframes dshSwarmBubbleUp { 0% { transform: translateY(3px); opacity: 0; } 25% { opacity: 0.9; } 100% { transform: translateY(-8px); opacity: 0; } }',
    '.dsh-swarm-g-msg-pop { transform-box: fill-box; transform-origin: center bottom; animation: dshSwarmMsgBubble 2.2s ease-in-out infinite; }',
    '@keyframes dshSwarmMsgBubble { 0%, 100% { transform: translateY(0); opacity: 0.96; } 50% { transform: translateY(-3px); opacity: 1; } }',
    '.dsh-swarm-g-zzz { transform-box: fill-box; transform-origin: center; animation: dshSwarmFloatZ 3.2s ease-in-out infinite; }',
    '@keyframes dshSwarmFloatZ { 0%, 100% { transform: translate(0px, 0px); opacity: 0.6; } 50% { transform: translate(1px, -2.5px); opacity: 1; } }',
    '.dsh-swarm-g-hex { transition: fill 0.4s ease; }',
    '.dsh-swarm-g-hex-edge { transition: stroke 0.4s ease, opacity 0.4s ease, filter 0.4s ease; }',
    '.dsh-swarm-g-legend { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px 20px; padding: 10px 14px; border-top: 1px solid rgba(255,255,255,0.06); background: #090b0e; color: #9ca3af; font-size: 11.5px; }',
    '.dsh-swarm-g-legend-item { display: inline-flex; align-items: center; gap: 7px; }',
    '.dsh-swarm-g-event { background: #1a1d24; border: 1px solid rgba(255,255,255,0.07); border-radius: 12px; padding: 16px 18px; margin-top: 12px; }',
    '.dsh-swarm-g-body { font-size: 13px; line-height: 1.65; color: #d1d5db; max-height: 300px; overflow-y: auto; overflow-wrap: anywhere; word-break: break-word; margin-top: 10px; padding-right: 4px; }',
    '.dsh-swarm-g-body::-webkit-scrollbar { width: 6px; }',
    '.dsh-swarm-g-body::-webkit-scrollbar-track { background: transparent; }',
    '.dsh-swarm-g-body::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 999px; }',
    '.dsh-swarm-g-table-wrap { overflow-x: auto; margin: 6px 0; border: 1px solid rgba(148,163,184,0.18); border-radius: 8px; }',
    '.dsh-swarm-g-table { width: 100%; border-collapse: collapse; font-size: 12px; line-height: 1.45; }',
    '.dsh-swarm-g-table th, .dsh-swarm-g-table td { padding: 5px 8px; border-bottom: 1px solid rgba(148,163,184,0.12); text-align: left; vertical-align: top; }',
    '.dsh-swarm-g-table th { font-weight: 600; background: rgba(148,163,184,0.08); white-space: nowrap; }',
    '.dsh-swarm-g-chip { display: inline-flex; align-items: center; gap: 5px; background: rgba(255,255,255,0.09); border-radius: 5px; padding: 2px 7px; font-size: 12px; color: #e5e7eb; line-height: 1.4; }',
    '.dsh-swarm-g-badge { display: inline-flex; align-items: center; border-radius: 5px; padding: 2px 7px; font-size: 11px; font-weight: 600; line-height: 1.4; white-space: nowrap; }',
    '.dsh-swarm-g-small-btn { display: inline-flex; align-items: center; gap: 5px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05); color: #d1d5db; border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; transition: background 0.15s ease; }',
    '.dsh-swarm-g-small-btn:hover { background: rgba(255,255,255,0.11); color: #ffffff; }',
    '.dsh-swarm-g-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none; background: transparent; color: #9ca3af; border-radius: 5px; cursor: pointer; padding: 0; flex-shrink: 0; }',
    '.dsh-swarm-g-icon-btn:hover { background: rgba(255,255,255,0.08); color: #f3f4f6; }',
    '.dsh-swarm-graph.dsh-swarm-g-light { --dsh-swarm-g-ink-1: #111827; --dsh-swarm-g-ink-2: #1f2937; --dsh-swarm-g-ink-3: #374151; --dsh-swarm-g-bar-bg: #f1f5f9; --dsh-swarm-g-code-bg: rgba(15,23,42,0.08); color: var(--dsh-swarm-g-ink-2); }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-card { border-color: rgba(15,23,42,0.12); box-shadow: 0 1px 3px rgba(15,23,42,0.06); }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-event { background: #f8fafc; border-color: rgba(15,23,42,0.1); color: #1f2937; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-body { color: #374151; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-chip { background: rgba(15,23,42,0.07); color: #1f2937; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-small-btn { background: rgba(15,23,42,0.05); border-color: rgba(15,23,42,0.14); color: #1f2937; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-small-btn:hover { background: rgba(15,23,42,0.1); color: #111827; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-icon-btn { color: #64748b; }',
    '.dsh-swarm-graph.dsh-swarm-g-light .dsh-swarm-g-icon-btn:hover { background: rgba(15,23,42,0.08); color: #111827; }',
    '@media (prefers-reduced-motion: reduce) { .dsh-swarm-g-zzz, .dsh-swarm-g-live-dot.is-on, .dsh-swarm-g-pop, .dsh-swarm-g-bob, .dsh-swarm-g-type, .dsh-swarm-g-breathe, .dsh-swarm-g-shadow-run, .dsh-swarm-g-sparkle, .dsh-swarm-g-work-bubble, .dsh-swarm-g-msg-pop { animation: none; } }',
  ].join('\n');

  // ---------- 基础容错工具 ----------
  function safeArr(v) {
    return Array.isArray(v) ? v.filter(Boolean) : [];
  }
  function str(v, fallback) {
    if (v == null) return fallback == null ? '' : String(fallback);
    return String(v);
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function cleanName(s) {
    const t = str(s, '').trim().replace(/^@+/, '');
    return t || '';
  }
  function normName(s) {
    return cleanName(s).toLowerCase();
  }
  function hashStr(s) {
    const t = str(s, 'x');
    let hsh = 5381;
    for (let i = 0; i < t.length; i++) hsh = ((hsh << 5) + hsh + t.charCodeAt(i)) >>> 0;
    return hsh;
  }
  function memberColor(m, coordId) {
    if (typeof d.memberColor === 'function') {
      try {
        const c = d.memberColor(m, coordId);
        if (typeof c === 'string' && c) return c;
      } catch (e) { /* ignore */ }
    }
    if (!m) return PALETTE[0];
    if (m.role === 'coordinator' || (coordId && m.id === coordId)) return GOLD;
    if (m.role === 'verifier') return VERIFIER_GREEN;
    if (m.role === 'monitor') return MONITOR_TEAL;
    return PALETTE[hashStr(m.id || m.name || m.label || 'm') % PALETTE.length];
  }
  function shadeColor(hex, percent) {
    const s = str(hex, '').trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{3}$/.test(s) && !/^[0-9a-fA-F]{6}$/.test(s)) return hex || '#38bdf8';
    const full = s.length === 3 ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2] : s;
    const amt = Math.round(2.55 * percent);
    const r = clamp(parseInt(full.slice(0, 2), 16) + amt, 0, 255);
    const g = clamp(parseInt(full.slice(2, 4), 16) + amt, 0, 255);
    const b = clamp(parseInt(full.slice(4, 6), 16) + amt, 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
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
    if (ms == null || ms === '' || !Number.isFinite(Number(ms))) return '-';
    try {
      if (typeof d.fmtDur === 'function') {
        const v = d.fmtDur(ms);
        if (v != null && v !== '') return String(v);
      }
    } catch (e) { /* ignore */ }
    return Math.round(Number(ms) / 1000) + 's';
  }
  function fmtTokensSafe(n) {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '-';
    if (typeof d.fmtTokens === 'function') {
      try {
        const v = d.fmtTokens(n);
        if (v != null && v !== '') return String(v);
      } catch (e) { /* ignore */ }
    }
    const num = Number(n);
    if (num >= 1e6) return (num / 1e6).toFixed(1) + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(1) + 'k';
    return String(Math.round(num));
  }
  function openSessionSafe(id, p) {
    if (id == null || id === '') return;
    const fn = (p && (typeof p.onOpenSession === 'function' ? p.onOpenSession : null))
      || (p && typeof p.openSession === 'function' ? p.openSession : null)
      || (typeof d.openSession === 'function' ? d.openSession : null);
    if (fn) {
      try { fn(id); } catch (e) { /* ignore */ }
    }
  }
  function shortLabel(name, maxChars) {
    const s = str(name, '').trim();
    const limit = maxChars || 11;
    if (s.length <= limit) return s || 'member';
    return s.slice(0, Math.max(1, limit - 3)) + '...';
  }
  function isCommEvent(ev) {
    return Boolean(ev && (ev.kind === 'message' || ev.kind === 'brief' || ev.kind === 'board'));
  }

  // 即使快照不再更新，最后一条消息的光点、脉冲和气泡也要按时退场。
  function useLiveMessageMotion(sentAt) {
    const [activeTime, setActiveTime] = useState(null);
    useEffect(() => {
      const age = Date.now() - sentAt;
      if (!Number.isFinite(sentAt) || age < 0 || age >= LIVE_MESSAGE_MS) {
        setActiveTime(null);
        return undefined;
      }
      setActiveTime(sentAt);
      const timer = setTimeout(() => setActiveTime(null), LIVE_MESSAGE_MS - age);
      return () => clearTimeout(timer);
    }, [sentAt]);
    return activeTime !== null && activeTime === sentAt;
  }

  function stripMdPlain(text) {
    return str(text, '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*/g, '')
      .replace(/__/g, '')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // 视觉宽度换行（中文按 1、英文按 0.56 估算），最多 maxLines 行
  function wrapTitle(text, maxVis, maxLines) {
    const s = str(text, '').trim() || 'Group';
    const maxV = maxVis || 12.5;
    const maxL = maxLines || 2;
    const vis = (ch) => (ch.charCodeAt(0) > 255 ? 1 : 0.56);
    const lines = [];
    let rest = s;
    while (rest.length && lines.length < maxL) {
      if (lines.length === maxL - 1) {
        // 最后一行
        let acc = 0;
        let cut = 0;
        for (let i = 0; i < rest.length; i++) {
          acc += vis(rest[i]);
          if (acc > maxV) break;
          cut = i + 1;
        }
        cut = Math.max(1, cut);
        if (cut < rest.length) {
          // 优先在空格处截断，避免英文单词拦腰切断太碎
          const sp = rest.lastIndexOf(' ', cut);
          if (sp >= Math.floor(cut * 0.55) && sp > 0) cut = sp;
          lines.push(rest.slice(0, cut).trim() + '…');
        } else {
          lines.push(rest.trim());
        }
        rest = '';
        break;
      }
      let acc = 0;
      let cut = 0;
      for (let i = 0; i < rest.length; i++) {
        acc += vis(rest[i]);
        if (acc > maxV) break;
        cut = i + 1;
      }
      if (cut >= rest.length) {
        lines.push(rest.trim());
        rest = '';
        break;
      }
      cut = Math.max(1, cut);
      const sp = rest.lastIndexOf(' ', cut);
      if (sp >= Math.floor(cut * 0.5) && sp > 0) cut = sp;
      lines.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    return lines.length ? lines : [s];
  }

  // ---------- 内联 SVG 图标 ----------
  function icon(name) {
    const common = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' };
    if (name === 'start') {
      return h('svg', common,
        h('rect', { x: 2.5, y: 3, width: 2, height: 10, rx: 0.8 }),
        h('path', { d: 'M13 3.2v9.6c0 .5-.55.78-.95.5L5.9 8.5c-.35-.24-.35-.75 0-1L12.05 2.7c.4-.28.95 0 .95.5z' })
      );
    }
    if (name === 'prev') {
      return h('svg', common, h('path', { d: 'M11.5 3.2v9.6c0 .5-.55.78-.95.5L4.4 8.5c-.35-.24-.35-.75 0-1l6.15-4.8c.4-.28.95 0 .95.5z' }));
    }
    if (name === 'play') {
      return h('svg', common, h('path', { d: 'M4.5 2.8v10.4c0 .52.58.82 1 .53l8.1-5.2a.62.62 0 0 0 0-1.06l-8.1-5.2c-.42-.29-1 .01-1 .53z' }));
    }
    if (name === 'pause') {
      return h('svg', common,
        h('rect', { x: 3.8, y: 3, width: 3, height: 10, rx: 1 }),
        h('rect', { x: 9.2, y: 3, width: 3, height: 10, rx: 1 })
      );
    }
    if (name === 'next') {
      return h('svg', common,
        h('path', { d: 'M3 3.2v9.6c0 .5.55.78.95.5l6.15-4.8c.35-.24.35-.75 0-1L3.95 2.7C3.55 2.42 3 2.7 3 3.2z' }),
        h('rect', { x: 11.5, y: 3, width: 2, height: 10, rx: 0.8 })
      );
    }
    return h('svg', common, h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', fill: 'none' }));
  }

  // ---------- 六边形几何 ----------
  const SQ3 = Math.sqrt(3);
  function hexVertices(cx, cy, R) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = (i * 60 * Math.PI) / 180;
      pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
    }
    return pts;
  }
  // 中心指向 (tx,ty) 的射线与六边形边界的交点
  function hexEdgePoint(cx, cy, R, tx, ty) {
    const verts = hexVertices(cx, cy, R);
    const dx = tx - cx;
    const dy = ty - cy;
    let bestT = Infinity;
    let best = { x: cx + dx * 0.45, y: cy + dy * 0.45 };
    for (let i = 0; i < 6; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % 6];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-6) continue;
      const t = ((a.x - cx) * ey - (a.y - cy) * ex) / denom;
      const u = ((a.x - cx) * dy - (a.y - cy) * dx) / denom;
      if (t > 0 && u >= -0.001 && u <= 1.001 && t < bestT) {
        bestT = t;
        best = { x: cx + dx * t, y: cy + dy * t };
      }
    }
    return best;
  }

  // ---------- 小人绘制（团队角色卡通形象） ----------
  function drawPerson(opts) {
    const m = opts.member || {};
    const x = Number.isFinite(Number(opts.x)) ? Number(opts.x) : 0;
    const y = Number.isFinite(Number(opts.y)) ? Number(opts.y) : 0;
    const scale = opts.scale || 1;
    const isCoord = Boolean(m.role === 'coordinator' || (opts.coordId && m.id === opts.coordId) || opts.forceCoord);
    const role = isCoord ? 'coordinator' : str(m.role, 'worker');
    const bodyColor = isCoord ? GOLD : role === 'verifier' ? VERIFIER_GREEN : role === 'monitor' ? MONITOR_TEAL : (opts.color || memberColor(m, opts.coordId));
    const limbColor = shadeColor(bodyColor, -32);
    const isRunning = Boolean(m.running) || m.status === 'active';
    const rawSleep = opts.sleep != null
      ? Boolean(opts.sleep)
      : ((m.status === 'standby' || m.status === 'idle') && !m.running);
    // Coordinator 不戴睡帽；仅在全部组完成且无成员运行时闭眼冒 Zzz（opts.sleep 已保证该条件）
    const isSleeping = isCoord ? rawSleep : (rawSleep || !isRunning && (m.status === 'standby' || m.status === 'idle'));
    const isSelected = Boolean(opts.selected);
    const label = opts.label != null ? opts.label : shortLabel(m.name || m.label || 'member', opts.labelMax || 11);
    const showLabel = opts.showLabel !== false;
    const labelY = opts.labelY != null ? opts.labelY : 27;
    const statusFill = isRunning ? '#4ade80' : m.status === 'error' ? '#f87171' : (m.status === 'standby' ? '#34d399' : '#6b7280');
    const variantSeed = str(m.id || m.name || m.label || 'm', 'm');
    const variant = role === 'monitor' ? 1 : hashStr(variantSeed) % 3;
    const hairColor = isCoord ? '#b45309' : variant === 0 ? shadeColor(bodyColor, -42) : '#334155';

    // 手臂：工作中胸前交替敲击，待机/睡眠自然垂落身侧
    let armLeft;
    let armRight;
    if (isRunning) {
      armLeft = h('g', { className: 'dsh-swarm-g-type', style: { animationDelay: '0s' } },
        h('path', { d: 'M -8 2 Q -11.8 5.4 -5.4 7.2', stroke: limbColor, strokeWidth: 2.5, fill: 'none', strokeLinecap: 'round' }),
        h('circle', { cx: -5, cy: 7.2, r: 1.85, fill: SKIN })
      );
      armRight = h('g', { className: 'dsh-swarm-g-type', style: { animationDelay: '-0.4s' } },
        h('path', { d: 'M 8 2 Q 11.8 5.4 5.4 7.2', stroke: limbColor, strokeWidth: 2.5, fill: 'none', strokeLinecap: 'round' }),
        h('circle', { cx: 5, cy: 7.2, r: 1.85, fill: SKIN })
      );
    } else {
      const dx = isSleeping ? -0.4 : 0.8;
      armLeft = h('g', null,
        h('path', { d: 'M -8 2.2 Q ' + (-11.2 + dx).toFixed(1) + ' 6.4 ' + (-8.8 + dx).toFixed(1) + ' 10.2', stroke: limbColor, strokeWidth: 2.5, fill: 'none', strokeLinecap: 'round' }),
        h('circle', { cx: (-8.8 + dx).toFixed(1), cy: 10.2, r: 1.85, fill: SKIN })
      );
      armRight = h('g', null,
        h('path', { d: 'M 8 2.2 Q ' + (11.2 - dx).toFixed(1) + ' 6.4 ' + (8.8 - dx).toFixed(1) + ' 10.2', stroke: limbColor, strokeWidth: 2.5, fill: 'none', strokeLinecap: 'round' }),
        h('circle', { cx: (8.8 - dx).toFixed(1), cy: 10.2, r: 1.85, fill: SKIN })
      );
    }

    // 头顶装饰：头发 / 耳机 / 发带 / 皇冠 / 蓝睡帽
    const hairCap = h('path', {
      d: 'M -8.5 -12.6 C -9.6 -20.6, 9.6 -20.6, 8.5 -12.6 C 4.5 -15.1, -4.5 -14.3, -8.5 -12.6 Z',
      fill: hairColor,
    });
    let headTopDecor = null;
    if (isCoord) {
      headTopDecor = h('g', null,
        hairCap,
        h('polygon', {
          points: '-7.4,-16.4 -8.4,-23  -4,-19.4  0,-25  4,-19.4  8.4,-23  7.4,-16.4',
          fill: '#fde047',
          stroke: '#b45309',
          strokeWidth: 1,
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: 0, cy: -18.2, r: 1.25, fill: '#ef4444' }),
        // 外层定位 translate，内层执行 scale 闪烁动画，避免 CSS transform 覆盖 SVG translate 导致星芒错位
        h('g', { transform: 'translate(9.5,-25.5)' },
          h('g', { className: 'dsh-swarm-g-sparkle' },
            h('path', { d: 'M 0 -2.6 L 0.7 -0.7 L 2.6 0 L 0.7 0.7 L 0 2.6 L -0.7 0.7 L -2.6 0 L -0.7 -0.7 Z', fill: '#fef08a' })
          )
        )
      );
    } else {
      const capBase = hairCap;
      let accessory = null;
      if (variant === 1) {
        // 小耳机造型
        accessory = h('g', null,
          h('path', { d: 'M -9.7 -9.5 C -10.2 -22, 10.2 -22, 9.7 -9.5', stroke: '#e2e8f0', strokeWidth: 2.1, fill: 'none', strokeLinecap: 'round' }),
          h('rect', { x: -11.4, y: -13.2, width: 3.7, height: 7.2, rx: 1.85, fill: bodyColor, stroke: '#0f172a', strokeWidth: 0.6 }),
          h('rect', { x: 7.7, y: -13.2, width: 3.7, height: 7.2, rx: 1.85, fill: bodyColor, stroke: '#0f172a', strokeWidth: 0.6 })
        );
      } else if (variant === 2) {
        // 角色色发带造型
        accessory = h('rect', { x: -8.7, y: -14.7, width: 17.4, height: 3.2, rx: 1.6, fill: bodyColor, stroke: shadeColor(bodyColor, -30), strokeWidth: 0.5 });
      }
      if (isSleeping) {
        headTopDecor = h('g', null,
          capBase,
          h('g', { transform: 'translate(0,-16) rotate(-10)' },
            h('path', { d: 'M -8.6 1 C -8 -11.5, 5 -13.5, 13.5 -5.5 C 8 -6.5, 4 -2.5, 7.5 1 Z', fill: NIGHT_BLUE }),
            h('rect', { x: -9, y: -1.6, width: 17.5, height: 4, rx: 2, fill: '#f1f5f9' }),
            h('circle', { cx: 13.5, cy: -5.5, r: 3.1, fill: '#ffffff' })
          )
        );
      } else {
        headTopDecor = h('g', null, capBase, accessory);
      }
    }

    return h('g', {
      key: opts.key || ('person-' + (m.id || opts.uid)),
      transform: 'translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ')',
      className: 'dsh-swarm-g-person',
      style: { cursor: 'pointer' },
      onClick: opts.onSelect ? (e) => { if (e && e.stopPropagation) e.stopPropagation(); opts.onSelect(m); } : undefined,
      onDoubleClick: opts.onOpen ? (e) => { if (e && e.stopPropagation) e.stopPropagation(); opts.onOpen(m.id); } : undefined,
    },
      h('title', null, str(m.name || m.label, 'member') + (m.nowAction ? ' — ' + stripMdPlain(m.nowAction).slice(0, 120) : '') + (opts.onOpen ? '（双击打开对话）' : '')),
      // 外层定位，内层 pop 动画，再内层 scale + 身体浮动，互不覆盖 transform
      h('g', { className: 'dsh-swarm-g-pop' },
        h('g', { transform: 'scale(' + scale + ')' },
          isSelected
            ? h('ellipse', { cx: 0, cy: -3, rx: 21, ry: 22, fill: 'rgba(96,165,250,0.14)', stroke: '#60a5fa', strokeWidth: 1.5 })
            : null,
          // 工作中角色色发光底圈
          isRunning ? h('circle', { cx: 0, cy: -3, r: 21.5, fill: bodyColor, opacity: 0.16 }) : null,
          // 脚下椭圆投影（不随身体浮动，仅缩放脉动）
          h('ellipse', {
            cx: 0, cy: 16.8, rx: 11.5, ry: 3.1,
            fill: 'rgba(0,0,0,0.35)',
            className: isRunning ? 'dsh-swarm-g-shadow-run' : '',
          }),
          h('g', {
            className: 'dsh-swarm-g-person-fig' + (isRunning ? ' dsh-swarm-g-bob' : ' dsh-swarm-g-breathe'),
            style: { opacity: isSleeping ? 0.9 : 1 },
          },
            // 双腿与小鞋子
            h('path', { d: 'M -4.2 11 L -4.8 15.2 M 4.2 11 L 4.8 15.2', stroke: limbColor, strokeWidth: 2.5, strokeLinecap: 'round', fill: 'none' }),
            h('ellipse', { cx: -5.2, cy: 15.4, rx: 2.5, ry: 1.4, fill: shadeColor(bodyColor, -55) }),
            h('ellipse', { cx: 5.2, cy: 15.4, rx: 2.5, ry: 1.4, fill: shadeColor(bodyColor, -55) }),
            armLeft,
            armRight,
            // 角色主色圆角躯干
            h('rect', { x: -9, y: -1, width: 18, height: 13, rx: 6, fill: bodyColor, stroke: shadeColor(bodyColor, -28), strokeWidth: 0.8 }),
            h('rect', { x: -5.2, y: 0.6, width: 10.4, height: 2.1, rx: 1.05, fill: 'rgba(255,255,255,0.32)' }),
            role === 'coordinator'
              ? h('path', { d: 'M -3.2 -0.5 L 0 3.6 L 3.2 -0.5', stroke: '#fef3c7', strokeWidth: 1.2, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' })
              : null,
            role === 'verifier'
              ? h('path', { d: 'M -3 4.8 L -1 6.8 L 3 2.8', stroke: '#ffffff', strokeWidth: 1.5, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' })
              : null,
            role === 'monitor'
              ? h('g', null,
                  h('circle', { cx: -0.9, cy: 4.4, r: 2.5, fill: 'none', stroke: '#ffffff', strokeWidth: 1.4 }),
                  h('path', { d: 'M 0.9 6.2 L 3.2 8.5', stroke: '#ffffff', strokeWidth: 1.5, strokeLinecap: 'round' })
                )
              : null,
            // 圆脑袋 + 耳朵 + 腮红
            h('circle', { cx: -8.4, cy: -9.6, r: 1.8, fill: SKIN }),
            h('circle', { cx: 8.4, cy: -9.6, r: 1.8, fill: SKIN }),
            h('circle', { cx: 0, cy: -10, r: 8.8, fill: SKIN, stroke: 'rgba(154,52,18,0.22)', strokeWidth: 0.7 }),
            h('ellipse', { cx: -5.1, cy: -7.3, rx: 1.7, ry: 1.05, fill: '#fb7185', opacity: 0.32 }),
            h('ellipse', { cx: 5.1, cy: -7.3, rx: 1.7, ry: 1.05, fill: '#fb7185', opacity: 0.32 }),
            // 眼睛与微笑
            isSleeping
              ? h('g', { fill: 'none', stroke: '#1e293b', strokeWidth: 1.35, strokeLinecap: 'round' },
                  h('path', { d: 'M -4.7 -9.3 Q -3.2 -10.9 -1.7 -9.3' }),
                  h('path', { d: 'M 1.7 -9.3 Q 3.2 -10.9 4.7 -9.3' })
                )
              : h('g', null,
                  h('circle', { cx: -3.2, cy: -9.6, r: 1.3, fill: '#0f172a' }),
                  h('circle', { cx: 3.2, cy: -9.6, r: 1.3, fill: '#0f172a' }),
                  h('circle', { cx: -2.8, cy: -10, r: 0.42, fill: '#ffffff' }),
                  h('circle', { cx: 3.6, cy: -10, r: 0.42, fill: '#ffffff' })
                ),
            h('path', { d: isSleeping ? 'M -1.6 -5.9 Q 0 -4.9 1.6 -5.9' : 'M -2.3 -6.1 Q 0 -4.2 2.3 -6.1', stroke: SKIN_LINE, strokeWidth: 1.1, fill: 'none', strokeLinecap: 'round' }),
            headTopDecor,
            // 工作中头顶工作小气泡（用 <g> 包裹以稳定 fill-box 变换原点）
            isRunning
              ? h('g', null,
                  h('g', { className: 'dsh-swarm-g-work-bubble' },
                    h('circle', { cx: 12.5, cy: -20, r: 2.2, fill: BLUE_MSG })
                  ),
                  h('g', { className: 'dsh-swarm-g-work-bubble', style: { animationDelay: '-0.8s' } },
                    h('circle', { cx: 15.5, cy: -22, r: 1.4, fill: '#93c5fd' })
                  )
                )
              : null,
            // 睡梦中的 Zzz（Coordinator 全员完成且无运行时也会冒 Zzz，但不戴睡帽）
            isSleeping
              ? h('g', { className: 'dsh-swarm-g-zzz' },
                  h('text', { x: 10, y: -24, fontSize: 10, fontWeight: 700, fill: '#93c5fd' }, 'z'),
                  h('text', { x: 16.5, y: -31, fontSize: 8, fontWeight: 700, fill: '#bfdbfe' }, 'z')
                )
              : null
          ),
          // 状态小圆点
          h('circle', { cx: 14, cy: -12, r: 2.6, fill: statusFill, stroke: '#090b0e', strokeWidth: 1.2 })
        )
      ),
      showLabel
        ? h('text', {
            x: 0,
            y: labelY,
            textAnchor: 'middle',
            fontSize: opts.labelSize || 10.5,
            fontWeight: isSelected ? 600 : 500,
            fill: isSelected ? '#f3f4f6' : '#cbd5e1',
          }, label)
        : null
    );
  }

  // 六边形分段描边（固定 6 条节点 key，点亮数变化时走 CSS 平滑过渡）
  function drawHexBorder(cx, cy, R, litCount, keyPrefix) {
    const v = hexVertices(cx, cy, R);
    const lines = [];
    const lit = clamp(litCount, 0, 6);
    for (let i = 0; i < 6; i++) {
      const a = v[i];
      const b = v[(i + 1) % 6];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const on = i < lit;
      lines.push(h('line', {
        key: keyPrefix + '-seg' + i,
        x1: a.x.toFixed(2), y1: a.y.toFixed(2), x2: b.x.toFixed(2), y2: b.y.toFixed(2),
        stroke: on ? GREEN_EDGE : 'rgba(255,255,255,0.12)',
        strokeWidth: on ? 3 : 1.5,
        strokeLinecap: 'round',
        strokeDasharray: segLen.toFixed(2) + ' ' + segLen.toFixed(2),
        className: 'dsh-swarm-g-hex-edge',
        style: {
          transition: 'stroke 0.4s ease, opacity 0.4s ease, filter 0.4s ease',
          filter: on ? 'drop-shadow(0 0 6px rgba(139,201,38,0.35))' : 'none',
        },
      }));
    }
    return lines;
  }

  function hexFillForStatus(status) {
    if (status === 'done') return 'rgba(122, 182, 72, 0.09)';
    if (status === 'moving' || status === 'in_progress') return 'rgba(255,255,255,0.025)';
    return 'rgba(255,255,255,0.012)';
  }

  // 槽位顺序：0正上, 1右上, 2右下, 3正下, 4左下, 5左上；>6 时排外圈 axial 环
  const RING1_ORDER = {
    1: [0],
    2: [4, 2],
    3: [0, 4, 2],
    4: [0, 4, 2, 3],
    5: [0, 1, 2, 4, 5],
    6: [0, 1, 2, 3, 4, 5],
  };
  const RING2_AXIAL = [
    [0, -2], [1, -2], [2, -2], [2, -1], [2, 0], [1, 1],
    [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-1, -1],
  ];
  function slotOffset(idx, R, gap) {
    const step = SQ3 * R * gap;
    if (idx < 6) {
      const theta = ((-90 + idx * 60) * Math.PI) / 180;
      return { x: Math.cos(theta) * step, y: Math.sin(theta) * step };
    }
    const k = idx - 6;
    if (k < RING2_AXIAL.length) {
      const q = RING2_AXIAL[k][0];
      const r = RING2_AXIAL[k][1];
      return { x: 1.5 * R * q * gap, y: SQ3 * R * (r + q / 2) * gap };
    }
    // 更多组时外圈网格兜底
    const extra = k - RING2_AXIAL.length;
    const col = (extra % 7) - 3;
    const row = Math.floor(extra / 7) + 2;
    return { x: col * 1.6 * R * gap, y: row * SQ3 * R * gap };
  }

  // 计算整个画布布局（纯函数，返回节点坐标供弧线复用）
  function computeLayout(mode, width, compact, displayGroups, coord, nonCoordMembers, rootId, memberById, selectedId, handlers, instanceUid, centerExtraMembers) {
    const w = Math.max(280, width || 960);
    const inst = instanceUid || 'g';
    const memberPos = {};
    const groupCenters = {};

    if (mode === 'mentions') {
      const visibleNonCoord = nonCoordMembers.filter((m) => m && !m.__notSpawned);
      const mCount = visibleNonCoord.length;
      const radius = compact ? clamp(w * 0.31, 104, 165) : clamp(w * 0.29, 150, 285);
      const minH = compact ? 400 : 460;
      const height = Math.max(minH, Math.ceil(radius * 2 + 135));
      const cx0 = w / 2;
      const cy0 = height / 2 - 4;
      const nodes = [];
      visibleNonCoord.forEach((m, i) => {
        const a = -Math.PI / 2 + (mCount > 0 ? (i * 2 * Math.PI) / mCount : 0);
        const x = cx0 + radius * Math.cos(a);
        const y = cy0 + radius * Math.sin(a);
        memberPos[m.id] = { x, y };
        const color = memberColor(m, coord.id);
        const ringStroke = m.status === 'error' ? '#f87171' : (m.running || m.status === 'active' ? '#4ade80' : (m.status === 'standby' ? '#64748b' : shadeColor(color, -25)));
        nodes.push(h('g', {
          key: 'mn-' + m.id,
          onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); handlers.select(m); },
          onDoubleClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); handlers.open(m.id); },
          style: { cursor: 'pointer' },
          className: 'dsh-swarm-g-person-node',
        },
          h('title', null, str(m.name || m.label, '') + (m.nowAction ? ' — ' + stripMdPlain(m.nowAction).slice(0, 120) : '') + '（双击打开对话）'),
          h('circle', { cx: x, cy: y, r: 34, fill: selectedId === m.id ? '#232b3a' : '#1a1e26', stroke: ringStroke, strokeWidth: selectedId === m.id ? 2.6 : 1.8, style: { transition: 'stroke 0.4s ease, fill 0.4s ease' } }),
          drawPerson({ member: m, x, y: y - 2, scale: 0.98, color, coordId: coord.id, uid: inst + '-mn-' + m.id, showLabel: false, sleep: (m.status === 'standby' || m.status === 'idle') && !m.running }),
          h('text', { x, y: y + 52, textAnchor: 'middle', fontSize: 11, fontWeight: selectedId === m.id ? 600 : 500, fill: selectedId === m.id ? '#f3f4f6' : '#d1d5db' }, shortLabel(m.name || m.label, compact ? 10 : 13)),
          h('text', { x, y: y + 66, textAnchor: 'middle', fontSize: 9.5, fill: '#6b7280' }, str(m.role, 'worker'))
        ));
      });
      // Coordinator 中心节点
      memberPos[coord.id] = { x: cx0, y: cy0 };
      if (rootId) memberPos[rootId] = { x: cx0, y: cy0 };
      const coordSleep = !coord.running && !visibleNonCoord.some((m) => m.running || m.status === 'active') && mCount > 0 && visibleNonCoord.every((m) => m.status === 'standby' || m.status === 'idle');
      nodes.push(h('g', {
        key: 'mn-coord',
        onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); handlers.select(coord); },
        onDoubleClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); handlers.open(coord.id); },
        style: { cursor: 'pointer' },
        className: 'dsh-swarm-g-person-node',
      },
        h('circle', { cx: cx0, cy: cy0, r: 40, fill: 'rgba(245,158,11,0.1)', stroke: GOLD, strokeWidth: 2 }),
        drawPerson({ member: coord, x: cx0, y: cy0 - 2, scale: 1.12, color: GOLD, coordId: coord.id, uid: inst + '-mn-coord-person', showLabel: false, forceCoord: true, sleep: coordSleep }),
        h('text', { x: cx0, y: cy0 + 60, textAnchor: 'middle', fontSize: 12, fontWeight: 700, fill: '#f3f4f6' }, 'Coordinator'),
        h('text', { x: cx0, y: cy0 + 76, textAnchor: 'middle', fontSize: 10, fill: '#9ca3af' }, shortLabel(coord.name || coord.label, 14))
      ));
      return { height, width: w, elements: nodes, memberPos, groupCenters, R: 100, cx0, cy0 };
    }

    // ---------- Hive 蜂窝模式 ----------
    const gCount = displayGroups.length;
    let R = gCount <= 1
      ? clamp(Math.min((w - (compact ? 32 : 48)) / 2.2, compact ? 150 : 175), 92, 175)
      : (compact ? clamp(Math.min(w / 4.6, 130), 78, 130) : clamp(Math.min(w / 5.2, 165), 95, 170));
    const gap = 1.03;
    const slotMap = gCount === 0 ? [] : (RING1_ORDER[gCount] || [0, 1, 2, 3, 4, 5]);

    const buildPositions = (radius) => {
      const list = displayGroups.map((g, i) => {
        const slotIdx = i < slotMap.length ? slotMap[i] : 6 + (i - slotMap.length);
        const off = slotOffset(slotIdx, radius, gap);
        return { group: g, rawX: off.x, rawY: off.y };
      });
      let minX = -radius;
      let maxX = radius;
      let minY = -radius * 0.8660254;
      let maxY = radius * 0.8660254;
      list.forEach((p) => {
        minX = Math.min(minX, p.rawX - radius);
        maxX = Math.max(maxX, p.rawX + radius);
        minY = Math.min(minY, p.rawY - radius * 0.8660254);
        maxY = Math.max(maxY, p.rawY + radius * 0.8660254);
      });
      return { list, minX, maxX, minY, maxY };
    };

    let posInfo = buildPositions(R);
    const maxSpanX = Math.max(200, w - (compact ? 20 : 32));
    if (posInfo.maxX - posInfo.minX > maxSpanX) {
      const factor = maxSpanX / (posInfo.maxX - posInfo.minX);
      R = Math.max(52, R * factor);
      posInfo = buildPositions(R);
    }
    const spanY = posInfo.maxY - posInfo.minY;
    const shiftX = w / 2 - (posInfo.minX + posInfo.maxX) / 2;
    const padY = compact ? 42 : 48;
    const shiftY = padY - posInfo.minY;
    const height = Math.max(compact ? 400 : 460, Math.ceil(spanY + padY * 2));

    const cx0 = 0 + shiftX;
    const cy0 = 0 + shiftY;
    memberPos[coord.id] = { x: cx0, y: cy0 - R * 0.14 };
    if (rootId) memberPos[rootId] = memberPos[coord.id];

    const realGroups = displayGroups.filter((g) => !g.synthetic);
    const totalGroups = realGroups.length;
    const doneGroups = realGroups.filter((g) => (g.total > 0 && g.done >= g.total) || (g.total === 0 && g.status === 'done')).length;
    const coordLit = totalGroups > 0 ? Math.round((doneGroups / totalGroups) * 6) : 0;
    const anyRunning = nonCoordMembers.some((m) => m.running || m.status === 'active') || Boolean(coord.running);
    const coordSleep = !anyRunning && (totalGroups === 0 || doneGroups === totalGroups);

    const elements = [];
    const personLayer = [];
    const labelLayer = [];

    // 中心 Coordinator 六边形
    const hexLayer = [];
    hexLayer.push(h('polygon', {
      key: 'hex-coord-bg',
      points: hexVertices(cx0, cy0, R).map((p) => p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(' '),
      fill: 'rgba(245, 158, 11, 0.035)',
      className: 'dsh-swarm-g-hex',
      style: { transition: 'fill 0.4s ease' },
    }));
    drawHexBorder(cx0, cy0, R, coordLit, 'coord').forEach((el) => hexLayer.push(el));
    personLayer.push(drawPerson({
      member: Object.assign({ role: 'coordinator', name: 'Coordinator' }, coord),
      x: cx0,
      y: cy0 - R * 0.16,
      scale: compact ? 1.2 : 1.38,
      color: GOLD,
      coordId: coord.id,
      uid: inst + '-coord-main',
      selected: selectedId === coord.id,
      showLabel: false,
      sleep: coordSleep,
      onSelect: handlers.select,
      onOpen: handlers.open,
    }));
    labelLayer.push(h('text', { key: 'coord-title', x: cx0, y: cy0 + R * 0.2, textAnchor: 'middle', fontSize: compact ? 13 : 14.5, fontWeight: 700, fill: '#ffffff' }, 'Coordinator'));
    labelLayer.push(h('text', { key: 'coord-sub', x: cx0, y: cy0 + R * 0.2 + 19, textAnchor: 'middle', fontSize: 11.5, fill: '#9ca3af' }, doneGroups + ' of ' + totalGroups + ' done'));

    // monitor 等驻守巡检角色住在中心格 Coordinator 两侧，不单独占一个业务六边形
    safeArr(centerExtraMembers).slice(0, 2).forEach((m, mi) => {
      const mx = cx0 + (mi === 0 ? -R * 0.48 : R * 0.48);
      const my = cy0 + R * 0.58;
      memberPos[m.id] = { x: mx, y: my };
      personLayer.push(drawPerson({
        member: m, x: mx, y: my, scale: compact ? 0.62 : 0.72,
        color: memberColor(m, coord.id), coordId: coord.id, uid: inst + '-center-extra-' + m.id, showLabel: true,
        selected: selectedId === m.id,
        label: shortLabel(m.name || m.label || 'monitor', 8), labelSize: 9, labelY: 22,
        onSelect: handlers.select,
        onOpen: handlers.open,
      }));
    });

    // 各组六边形
    posInfo.list.forEach((item, gi) => {
      const g = item.group;
      const cx = item.rawX + shiftX;
      const cy = item.rawY + shiftY;
      groupCenters[g.id] = { x: cx, y: cy, R };

      let lit = g.total > 0 ? Math.round((Number(g.done || 0) / g.total) * 6) : 0;
      if (g.status === 'moving' && lit === 0) lit = 1;
      hexLayer.push(h('g', { key: 'hex-group-' + g.id },
        g.nowText && g.status === 'moving'
          ? h('title', null, str(g.name, '') + '：' + str(g.nowText))
          : null,
        h('polygon', {
          key: 'hex-bg-' + g.id,
          points: hexVertices(cx, cy, R).map((p) => p.x.toFixed(2) + ',' + p.y.toFixed(2)).join(' '),
          fill: hexFillForStatus(g.status),
          className: 'dsh-swarm-g-hex',
          style: { transition: 'fill 0.4s ease' },
        }),
        drawHexBorder(cx, cy, R, lit, 'g' + gi)
      ));

      // 组名（最多 2 行）+ 计数（按 R 比例定位，保证小六边形内也不压小人）
      const titleLines = wrapTitle(g.name || g.goal || 'Group', compact ? 11 : 13, 2);
      const titleStartY = cy - R * 0.65;
      const titleFont = compact ? 11 : 12.5;
      const titleStep = compact ? 12.5 : 13.5;
      const countY = titleStartY + (titleLines.length - 1) * titleStep + (compact ? 14 : 15.5);
      labelLayer.push(h('g', { key: 'gt-wrap-' + g.id },
        h('text', { x: cx, y: titleStartY, textAnchor: 'middle', fontSize: titleFont, fontWeight: 600, fill: '#f3f4f6' },
          titleLines.map((ln, li) => h('tspan', { key: li, x: cx, y: titleStartY + li * titleStep }, ln))
        ),
        h('text', { x: cx, y: countY, textAnchor: 'middle', fontSize: 10.5, fill: '#9ca3af' }, str(g.done != null ? g.done : 0) + '/' + str(g.total != null ? g.total : 0))
      ));

      // 组内小人：<=3 单行，4 人用对称 2×2，5–6 人用两行每行 3 人（超出显示 +N），间距与标签宽度做防重叠约束
      const ids = safeArr(g.memberIds);
      const gMembers = [];
      ids.forEach((id) => {
        const m = memberById.get(id);
        if (m && !m.__notSpawned && m.id !== coord.id && m.role !== 'coordinator' && gMembers.indexOf(m) === -1) gMembers.push(m);
      });
      const maxShow = 6;
      const shown = gMembers.slice(0, maxShow);
      const extraCount = gMembers.length - shown.length;
      const perRow = shown.length === 4 ? 2 : 3;
      const rows = [];
      for (let i = 0; i < shown.length; i += perRow) rows.push(shown.slice(i, i + perRow));
      const isTwoRows = rows.length > 1;
      const isGrid2x2 = isTwoRows && perRow === 2;
      const personScale = isTwoRows ? (isGrid2x2 && R >= 120 ? 0.9 : 0.82) : 1;
      let rowYs;
      let labelYs;
      if (isTwoRows) {
        const topSafe = Math.max(cy - R * 0.22, countY + (R >= 120 ? 32 : 24));
        const botSafe = cy + R * 0.866 - 26;
        const avail = Math.max(42, botSafe - topSafe);
        const rowGap = clamp(avail * 0.64, 44, isGrid2x2 ? 68 : 56);
        const midY = (topSafe + botSafe) / 2;
        rowYs = [midY - rowGap / 2, midY + rowGap / 2];
        labelYs = [22, 23];
      } else {
        rowYs = [cy + R * 0.2];
        labelYs = [27];
      }
      const baseGap = isGrid2x2
        ? Math.min(compact ? 94 : 114, R * 0.62)
        : (isTwoRows
          ? Math.min(compact ? 56 : 64, R * 0.39)
          : Math.min(compact ? 64 : 78, R * 0.5));
      const labelMaxChars = isGrid2x2
        ? (R >= 130 ? 15 : 12)
        : (isTwoRows ? (compact ? 8 : 10) : (compact ? 10 : 12));

      if (shown.length === 0 && !g.synthetic) {
        // Coordinator 亲自负责且无独立子成员的分组，渲染清晰的中心状态标识，避免空洞六边形
        const by = cy + R * 0.18;
        const isDoneG = g.status === 'done';
        const isMoveG = g.status === 'moving' || g.status === 'in_progress';
        const pillStroke = isDoneG ? 'rgba(74,222,128,0.45)' : isMoveG ? 'rgba(96,165,250,0.45)' : 'rgba(148,163,184,0.28)';
        const pillFill = isDoneG ? 'rgba(74,222,128,0.1)' : isMoveG ? 'rgba(96,165,250,0.1)' : 'rgba(255,255,255,0.03)';
        const pillText = isDoneG ? '✓ Coordinator' : (isMoveG ? '● Coordinator' : 'Coordinator');
        const pillColor = isDoneG ? '#86efac' : (isMoveG ? '#93c5fd' : '#9ca3af');
        labelLayer.push(h('g', { key: 'empty-g-' + g.id, transform: 'translate(' + cx.toFixed(1) + ',' + by.toFixed(1) + ')' },
          h('rect', { x: -42, y: -11, width: 84, height: 22, rx: 11, fill: pillFill, stroke: pillStroke, strokeWidth: 1 }),
          h('text', { x: 0, y: 3.5, textAnchor: 'middle', fontSize: 10, fontWeight: 600, fill: pillColor }, pillText)
        ));
      } else {
        rows.forEach((rowMembers, ri) => {
          const ry = rowYs[ri];
          rowMembers.forEach((m, mi) => {
            const bx = cx + (mi - (rowMembers.length - 1) / 2) * baseGap;
            memberPos[m.id] = { x: bx, y: ry };
            personLayer.push(drawPerson({
              member: m,
              x: bx,
              y: ry,
              scale: personScale,
              color: memberColor(m, coord.id),
              coordId: coord.id,
              uid: inst + '-g' + gi + '-' + ri + '-' + mi + '-' + m.id,
              selected: selectedId === m.id,
              label: shortLabel(m.name || m.label, labelMaxChars),
              labelSize: isGrid2x2 ? (compact ? 9.5 : 10) : (isTwoRows ? (compact ? 8.5 : 9) : (compact ? 9.5 : 10.5)),
              labelY: labelYs[ri] != null ? labelYs[ri] : 27,
              onSelect: handlers.select,
              onOpen: handlers.open,
            }));
          });
        });
      }
      if (extraCount > 0) {
        const lastY = rowYs[rowYs.length - 1] || rowYs[0];
        personLayer.push(h('text', {
          key: 'extra-' + g.id,
          x: cx + baseGap * 1.5,
          y: lastY + 4,
          textAnchor: 'start',
          fontSize: 10.5,
          fontWeight: 600,
          fill: '#9ca3af',
        }, '+' + extraCount));
      }
    });

    elements.push(h('g', { key: 'hive-layer' }, hexLayer, labelLayer));
    return { height, width: w, elements, personLayer, memberPos, groupCenters, R, cx0, cy0 };
  }

  // ---------- Markdown 轻量富文本 ----------
  const TOKEN_RE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|@[A-Za-z0-9_一-龥][A-Za-z0-9_一-龥-]*|\[done\])/g;
  function renderInline(line, keyPrefix, knownNames) {
    const s = str(line, '');
    const out = [];
    let last = 0;
    let m;
    let idx = 0;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(s)) !== null) {
      if (m.index > last) out.push(s.slice(last, m.index));
      const tok = m[0];
      const k = keyPrefix + '-t' + (idx++);
      if (tok[0] === '`') {
        out.push(h('code', {
          key: k,
          style: { background: 'var(--dsh-swarm-g-code-bg)', borderRadius: 3, padding: '0 4px', fontSize: 12.5, fontFamily: 'monospace', color: 'var(--dsh-swarm-g-ink-2)' },
        }, tok.slice(1, -1)));
      } else if (tok.slice(0, 2) === '**') {
        out.push(h('strong', { key: k, style: { color: 'var(--dsh-swarm-g-ink-1)', fontWeight: 700 } }, tok.slice(2, -2)));
      } else if (tok[0] === '@') {
        const nm = tok.slice(1).toLowerCase();
        const isMemberMention = !knownNames || knownNames.has(nm);
        if (isMemberMention) {
          out.push(h('span', { key: k, style: { color: '#93c5fd', fontWeight: 600 } }, tok));
        } else {
          out.push(tok);
        }
      } else if (tok === '[done]') {
        out.push(h('span', { key: k, style: { color: '#4ade80', fontWeight: 700 } }, tok));
      }
      last = m.index + tok.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  function isMdTableRow(line) {
    const t = str(line, '').trim();
    return t.length >= 3 && t[0] === '|' && t[t.length - 1] === '|' && t.indexOf('|', 1) < t.length - 1;
  }
  function isMdTableSep(line) {
    const t = str(line, '').trim();
    return /^\|(?:\s*:?-+:?\s*\|)+$/.test(t);
  }
  function splitMdTableCells(line) {
    return str(line, '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  }
  function renderRichText(text, keyPrefix, maxLines, knownNames) {
    const raw = str(text, '');
    const allLines = raw.split('\n');
    const lines = maxLines && allLines.length > maxLines ? allLines.slice(0, maxLines) : allLines;
    const nodes = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const k = keyPrefix + '-l' + i;
      // Markdown table block
      if (isMdTableRow(line) && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
        const headerCells = splitMdTableCells(line);
        const bodyRows = [];
        let j = i + 2;
        while (j < lines.length && isMdTableRow(lines[j])) {
          bodyRows.push(splitMdTableCells(lines[j]));
          j++;
        }
        nodes.push(h('div', { key: k + '-tbl', className: 'dsh-swarm-g-table-wrap' },
          h('table', { className: 'dsh-swarm-g-table' },
            h('thead', null,
              h('tr', null, headerCells.map((c, ci) => h('th', { key: 'h' + ci }, renderInline(c, k + '-th' + ci, knownNames))))
            ),
            bodyRows.length
              ? h('tbody', null, bodyRows.map((row, ri) =>
                  h('tr', { key: 'r' + ri }, row.map((c, ci) => h('td', { key: 'd' + ci }, renderInline(c, k + '-td' + ri + '-' + ci, knownNames))))
                ))
              : null
          )
        ));
        i = j - 1;
        continue;
      }
      const headMatch = /^(#{1,4})\s+(.*)$/.exec(line);
      if (headMatch) {
        const lvl = headMatch[1].length;
        nodes.push(h('div', {
          key: k,
          style: {
            fontWeight: 700,
            fontSize: lvl <= 2 ? 14 : 13,
            color: 'var(--dsh-swarm-g-ink-1)',
            marginTop: i === 0 ? 0 : 8,
            marginBottom: 3,
          },
        }, renderInline(headMatch[2], k, knownNames)));
        continue;
      }
      if (/^\s*---+\s*$/.test(line)) {
        nodes.push(h('hr', { key: k, style: { border: 'none', borderTop: '1px solid rgba(148,163,184,0.2)', margin: '6px 0' } }));
        continue;
      }
      const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
      if (quoteMatch) {
        nodes.push(h('div', {
          key: k,
          style: { borderLeft: '2px solid rgba(96,165,250,0.45)', paddingLeft: 10, color: '#9ca3af', margin: '2px 0' },
        }, renderInline(quoteMatch[1], k, knownNames)));
        continue;
      }
      const bulletMatch = /^(\s*)[-•*]\s+(.*)$/.exec(line);
      if (bulletMatch) {
        const indent = Math.min(24, bulletMatch[1].length * 4);
        nodes.push(h('div', { key: k, style: { position: 'relative', paddingLeft: 16 + indent } },
          h('span', { style: { position: 'absolute', left: indent + 2, color: '#9ca3af' } }, '•'),
          renderInline(bulletMatch[2], k, knownNames)
        ));
        continue;
      }
      if (!line.trim()) {
        nodes.push(h('div', { key: k, style: { height: 7 } }));
        continue;
      }
      nodes.push(h('div', { key: k }, renderInline(line, k, knownNames)));
    }
    return { nodes, totalLines: allLines.length, totalChars: raw.length };
  }

  // ---------- 事件端点解析 ----------
  function buildNameIndex(members) {
    const byNorm = new Map();
    members.forEach((m) => {
      [m.name, m.label, m.id].forEach((v) => {
        const n = normName(v);
        if (n && !byNorm.has(n)) byNorm.set(n, m);
      });
    });
    return byNorm;
  }
  function makeEndpointResolver(memberById, byNorm, memberPos, rootId) {
    const memberFollow = (id, name, depth) => {
      if (depth > 4) return null;
      const key = id && memberPos[id] ? 'id:' + id : null;
      if (key) return Object.assign({ key, memberId: id }, memberPos[id]);
      const m = id ? memberById.get(id) : null;
      if (m && m.parentId && memberPos[m.parentId]) {
        return Object.assign({ key: 'id:' + m.parentId, memberId: m.parentId }, memberPos[m.parentId]);
      }
      if (m && m.parentId) {
        const up = memberFollow(m.parentId, null, depth + 1);
        if (up) return up;
      }
      const nm = normName(name || (m && (m.name || m.label)));
      if (nm) {
        let target = byNorm.get(nm) || null;
        if (!target && nm.length >= 3) {
          byNorm.forEach((cand, k) => {
            if (!target && (k.indexOf(nm) === 0 || nm.indexOf(k) === 0)) target = cand;
          });
        }
        if (target) {
          if (memberPos[target.id]) return { key: 'id:' + target.id, memberId: target.id, x: memberPos[target.id].x, y: memberPos[target.id].y };
          if (target.parentId && memberPos[target.parentId]) return { key: 'id:' + target.parentId, memberId: target.parentId, x: memberPos[target.parentId].x, y: memberPos[target.parentId].y };
        }
      }
      return null;
    };
    return (id, name) => {
      const direct = memberFollow(id || null, name || null, 0);
      if (direct) return direct;
      if (rootId && memberPos[rootId]) return { key: 'id:' + rootId, memberId: rootId, x: memberPos[rootId].x, y: memberPos[rootId].y };
      return null;
    };
  }

  // ---------- 主组件 ----------
  function GraphView(props) {
    const p = props || {};
    const compact = Boolean(p.compact);
    const isDark = p.isDark !== false;
    const snapshot = p.snapshot || null;
    const members = safeArr(snapshot && snapshot.members);
    const tasks = safeArr(snapshot && snapshot.tasks);
    const groups = safeArr(snapshot && snapshot.groups);
    const events = safeArr(snapshot && snapshot.events);
    const N = events.length;
    const rootId = p.rootId || (snapshot && snapshot.rootId) || (members[0] && members[0].id) || 'root';

    const memberById = new Map();
    members.forEach((m) => { if (m && m.id != null) memberById.set(m.id, m); });
    const coord = memberById.get(rootId) || members.find((m) => m.role === 'coordinator') || members[0] || { id: rootId, name: 'Coordinator', role: 'coordinator', status: 'idle' };
    const nonCoordMembers = members.filter((m) => m.id !== coord.id && m.role !== 'coordinator');

    // hooks（全部顶层无条件调用）
    const [mode, setMode] = useState('hive');
    const [cursor, setCursor] = useState(N);
    const [playing, setPlaying] = useState(false);
    const [following, setFollowing] = useState(true);
    const [pacing, setPacing] = useState('even');
    const [speed, setSpeed] = useState(1);
    const [selectedId, setSelectedId] = useState(null);
    const [expandedSeq, setExpandedSeq] = useState(null);
    const [width, setWidth] = useState(compact ? 440 : 960);

    const canvasRef = useRef(null);
    const lastSeekRef = useRef(null);
    const followingRef = useRef(true);
    const eventsRef = useRef(events);
    eventsRef.current = events;
    const prevRootRef = useRef(rootId);
    // 每个组件挂载实例使用单调递增全局 ID，杜绝多个 keepMounted 标签页 / 多 React root 之间的 SVG defs ID 碰撞
    const instIdRef = useRef(null);
    if (instIdRef.current == null) instIdRef.current = ++svgInstanceSeq;
    const uid = 'sg' + instIdRef.current + '_' + hashStr(rootId).toString(36);
    const markerId = 'dsh-swarm-arrow-' + uid;

    // 切换会话时重置交互状态
    useEffect(() => {
      if (prevRootRef.current !== rootId) {
        prevRootRef.current = rootId;
        lastSeekRef.current = null;
        followingRef.current = true;
        setCursor(eventsRef.current.length);
        setPlaying(false);
        setFollowing(true);
        setSelectedId(null);
        setExpandedSeq(null);
      }
    }, [rootId]);

    // 外部 seekToken / seekSeq 一次性跳转：按 seq 精确查帧，消费后不再被后续新事件（N 增长）拉回旧帧
    useEffect(() => {
      const hasToken = p.seekToken && p.seekToken.seq != null;
      const hasRaw = !hasToken && p.seekSeq != null && p.seekSeq !== '';
      if (!hasToken && !hasRaw) return;
      const dedupeKey = hasToken ? ('tok:' + p.seekToken.token) : ('raw:' + p.seekSeq);
      if (dedupeKey === lastSeekRef.current) return;
      lastSeekRef.current = dedupeKey;
      const num = Number(hasToken ? p.seekToken.seq : p.seekSeq);
      if (!Number.isFinite(num)) return;
      const curEvents = eventsRef.current;
      const idx = curEvents.findIndex((e) => e && Number(e.seq) === num);
      const target = idx >= 0 ? idx + 1 : clamp(num, 0, curEvents.length);
      followingRef.current = false;
      setCursor(target);
      setPlaying(false);
      setFollowing(false);
    }, [p.seekToken, p.seekSeq]);

    // Live 跟随：following 且未手动播放时自动对齐最新 N；N 收缩时收敛游标
    useEffect(() => {
      if (following && followingRef.current && !playing) {
        setCursor((prev) => (prev === N ? prev : N));
      } else if (cursor > N) {
        setCursor(N);
      }
    }, [N, following, playing, cursor]);

    // ResizeObserver 测量画布宽度
    useEffect(() => {
      const el = canvasRef.current;
      if (!el) return undefined;
      const measure = () => {
        const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        const w = el.clientWidth || (rect && rect.width) || 0;
        if (w > 0) setWidth(Math.max(260, Math.floor(w)));
      };
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => { try { ro.disconnect(); } catch (e) { /* ignore */ } };
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
      }
      return undefined;
    }, []);

    // 播放步进定时器
    useEffect(() => {
      if (!playing) return undefined;
      if (N <= 0) {
        setPlaying(false);
        return undefined;
      }
      if (cursor >= N) {
        setPlaying(false);
        followingRef.current = true;
        setFollowing(true);
        return undefined;
      }
      let delay = 1400 / speed;
      if (pacing === 'real') {
        let delta = 600;
        if (cursor >= 1 && events[cursor] && events[cursor - 1]) {
          const t0 = Number(events[cursor - 1].time);
          const t1 = Number(events[cursor].time);
          if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) delta = t1 - t0;
        } else if (events[0] && events[1]) {
          const d0 = Number(events[1].time) - Number(events[0].time);
          if (d0 > 0) delta = d0;
        }
        delay = clamp(delta, 200, 3000) / speed;
      }
      const timer = setTimeout(() => {
        const next = Math.min(N, cursor === 0 ? 1 : cursor + 1);
        setCursor(next);
        if (next >= N) {
          setPlaying(false);
          followingRef.current = true;
          setFollowing(true);
        }
      }, delay);
      return () => clearTimeout(timer);
    }, [playing, cursor, N, pacing, speed, events]);

    const safeCursor = clamp(cursor, 0, N);
    const currentEv = safeCursor > 0 ? events[safeCursor - 1] : null;
    const isLive = following && safeCursor === N && !playing;
    const visible = p.isVisible !== false;
    const liveMessage = visible && isLive && isCommEvent(currentEv) && !currentEv.doneTag
      && tasks.some((t) => t.status === 'in_progress');
    const liveMotion = useLiveMessageMotion(liveMessage ? currentEv.time : null);
    const isWorking = (id) => {
      const member = memberById.get(id);
      return member && (member.running || member.status === 'active');
    };
    const pct = N > 0 ? (safeCursor / N) * 100 : 0;

    // 回放时序还原：仅在非完整 Live 状态下按帧推演「登场 → 清醒干活 → 交活戴蓝睡帽」与六边形进度
    const briefTimeMap = new Map();
    events.forEach((ev) => {
      if (ev.brief || ev.kind === 'brief') {
        const tids = safeArr(ev.toIds).length ? ev.toIds : (ev.toId ? [ev.toId] : []);
        tids.forEach((tid) => {
          if (!briefTimeMap.has(tid)) briefTimeMap.set(tid, ev.time);
        });
      }
    });
    const lastShownTime = safeCursor > 0 && events[safeCursor - 1] ? Number(events[safeCursor - 1].time || 0) : -1;
    const isFullLive = safeCursor >= N && (following || N === 0);

    // 追踪截止到当前帧的任务最新状态、已启动集合、成员 [done] 时间与最近活动时间
    const taskStatusAtCursor = new Map();
    const taskStartedAtCursor = new Set();
    const memberDoneTime = new Map();
    const memberLastActivityTime = new Map();
    const bumpAct = (mid, t) => {
      if (!mid) return;
      const cur = memberLastActivityTime.get(mid) || 0;
      if (t >= cur) memberLastActivityTime.set(mid, t);
    };
    if (!isFullLive) {
      for (let idx = 0; idx < safeCursor; idx++) {
        const ev = events[idx];
        if (!ev) continue;
        const t = Number(ev.time || 0);
        if (ev.kind === 'task' && ev.taskId) {
          taskStatusAtCursor.set(ev.taskId, { status: ev.taskStatus || 'pending', time: t });
          taskStartedAtCursor.add(ev.taskId);
          if (ev.toId && (ev.taskStatus === 'in_progress' || ev.taskStatus === 'pending')) {
            bumpAct(ev.toId, t);
          }
        }
        if (ev.brief || ev.kind === 'brief') {
          const tids = safeArr(ev.toIds).length ? ev.toIds : (ev.toId ? [ev.toId] : []);
          tids.forEach((tid) => bumpAct(tid, t));
        }
        if (isCommEvent(ev)) {
          if (ev.fromId) {
            if (ev.doneTag || /\[done\b/i.test(ev.text || '')) {
              memberDoneTime.set(ev.fromId, t);
            } else {
              bumpAct(ev.fromId, t);
            }
          }
          // 非 [done] 消息或共享板发帖 @提及成员（含同行协作/冷恢复返工）时，唤醒目标成员进入工作态
          if (!ev.doneTag && !/\[done\b/i.test(ev.text || '')) {
            const rids = safeArr(ev.toIds).length ? ev.toIds : (ev.toId ? [ev.toId] : []);
            rids.forEach((rid) => {
              if (rid && rid !== coord.id) bumpAct(rid, t);
            });
            if (rids.length === 0 && Array.isArray(ev.mentions)) {
              ev.mentions.forEach((mn) => {
                const nm = normName(mn);
                if (!nm || nm === 'all' || nm === 'coordinator' || nm === 'lead') return;
                const found = nonCoordMembers.find((m) => normName(m.name) === nm || normName(m.label) === nm);
                if (found) bumpAct(found.id, t);
              });
            }
          }
        }
      }
    }

    const replayMemberById = new Map(memberById);
    if (!isFullLive) {
      nonCoordMembers.forEach((m) => {
        const bTime = briefTimeMap.has(m.id) ? briefTimeMap.get(m.id) : (m.createdAt || 0);
        if (safeCursor === 0 || (bTime && lastShownTime < bTime)) {
          replayMemberById.set(m.id, Object.assign({}, m, { __notSpawned: true, running: false, status: 'idle' }));
          return;
        }
        const mNorm = normName(m.name || m.label);
        const ownedTasks = tasks.filter((t) => (t.ownerId && t.ownerId === m.id) || (!t.ownerId && t.ownerName && normName(t.ownerName) === mNorm));
        let anyOwnedInProgress = false;
        let allOwnedDone = ownedTasks.length > 0;
        ownedTasks.forEach((t) => {
          const stObj = taskStatusAtCursor.get(t.id);
          const st = stObj ? stObj.status : 'pending';
          if (st === 'in_progress') anyOwnedInProgress = true;
          if (st !== 'completed') allOwnedDone = false;
        });
        const doneSignal = memberDoneTime.get(m.id) || 0;
        const lastAct = memberLastActivityTime.get(m.id) || 0;
        const isDoneAtCursor = !anyOwnedInProgress && (
          (ownedTasks.length > 0 && allOwnedDone) ||
          (doneSignal > 0 && doneSignal >= lastAct)
        );
        if (isDoneAtCursor) {
          replayMemberById.set(m.id, Object.assign({}, m, { running: false, status: 'standby' }));
        } else {
          replayMemberById.set(m.id, Object.assign({}, m, { running: true, status: 'active' }));
        }
      });
    }
    const nonCoordTimeline = nonCoordMembers.map((m) => replayMemberById.get(m.id) || m);

    const groupsTimeline = groups.map((g) => {
      if (isFullLive) return g;
      const tIds = safeArr(g.taskIds);
      if (tIds.length === 0) return g;
      const doneNow = tIds.filter((tid) => {
        const stObj = taskStatusAtCursor.get(tid);
        return stObj && stObj.status === 'completed';
      }).length;
      const anyInProg = tIds.some((tid) => {
        const stObj = taskStatusAtCursor.get(tid);
        return stObj && stObj.status === 'in_progress';
      });
      const anyStarted = tIds.some((tid) => taskStartedAtCursor.has(tid));
      let st = 'idle';
      if (doneNow >= tIds.length) st = 'done';
      else if (anyInProg || doneNow > 0 || anyStarted) st = 'moving';
      return Object.assign({}, g, { done: doneNow, status: st });
    });

    // 未分组的成员兜底：monitor 归入中心 Coordinator 格，其余未分组 worker 归入兜底六边形
    const memberGroupAssigned = new Set();
    const displayGroups = [];
    groupsTimeline.forEach((g) => {
      const ids = safeArr(g.memberIds).filter((id) => {
        if (id === coord.id || memberGroupAssigned.has(id)) return false;
        const m = replayMemberById.get(id) || memberById.get(id);
        if (!m || m.__notSpawned || m.role === 'coordinator') return false;
        memberGroupAssigned.add(id);
        return true;
      });
      displayGroups.push(Object.assign({}, g, { memberIds: ids }));
    });
    const monitors = nonCoordTimeline.filter((m) => m.role === 'monitor' && !m.__notSpawned);
    const orphans = nonCoordTimeline.filter((m) => !memberGroupAssigned.has(m.id) && m.role !== 'monitor' && !m.__notSpawned);
    if (orphans.length > 0) {
      displayGroups.push({
        id: '__ungrouped__',
        name: 'Standby',
        total: orphans.length,
        done: orphans.filter((m) => !m.running && (m.status === 'idle' || m.status === 'standby')).length,
        status: 'idle',
        memberIds: orphans.map((m) => m.id),
        waitingOn: [],
        synthetic: true,
      });
    }

    const handlers = {
      select: (m) => {
        if (!m || m.id == null) return;
        setSelectedId((prev) => (prev === m.id ? null : m.id));
      },
      open: (id) => openSessionSafe(id, p),
    };

    const layout = computeLayout(mode, width, compact, displayGroups, coord, nonCoordTimeline, rootId, replayMemberById, selectedId, handlers, uid, monitors);

    // ---------- 连线：消息弧线 + 顶层消息气泡 + waitingOn 黄色虚线 ----------
    const arcElements = [];
    const bubbleElements = [];
    const waitingElements = [];
    const byNorm = buildNameIndex(members);
    const resolveEndpoint = makeEndpointResolver(memberById, byNorm, layout.memberPos, rootId);

    // Waiting on（Hive 模式有六边形；Mentions 模式下组中心不存在则跳过组间依赖线）
    const groupById = new Map();
    groups.forEach((g) => groupById.set(g.id, g));
    if (mode === 'hive') {
      const seenPairs = new Set();
      const centerX0 = layout.cx0 != null ? layout.cx0 : (layout.width / 2);
      const centerY0 = layout.cy0 != null ? layout.cy0 : (layout.height / 2);
      groups.forEach((g) => {
        safeArr(g.waitingOn).forEach((w) => {
          const fgId = w && (w.fromGroupId != null ? w.fromGroupId : g.id);
          const tgId = w && w.toGroupId;
          if (fgId == null || tgId == null || fgId === tgId) return;
          const pairKey = fgId + '->' + tgId;
          if (seenPairs.has(pairKey)) return;
          const fc = layout.groupCenters[fgId];
          const tc = layout.groupCenters[tgId];
          if (!fc || !tc) return;
          seenPairs.add(pairKey);

          // 端点向各六边形内部微缩（0.74R），既明确归属（不落在中心 Coordinator 顶点上），
          // 又让相邻六边形之间拥有清晰可辨的跨缝箭身，避免 8px 短缝配大弯曲导致箭头扭曲错位
          const edge = hexEdgePoint(fc.x, fc.y, fc.R * 0.74, tc.x, tc.y);
          const edgeEnd = hexEdgePoint(tc.x, tc.y, tc.R * 0.74, fc.x, fc.y);
          const mxW = (edge.x + edgeEnd.x) / 2;
          const myW = (edge.y + edgeEnd.y) / 2;
          const ddx = edgeEnd.x - edge.x;
          const ddy = edgeEnd.y - edge.y;
          const lenW = Math.max(1, Math.hypot(ddx, ddy));
          const centerDist = Math.hypot(tc.x - fc.x, tc.y - fc.y);
          const avgR = (fc.R + tc.R) / 2;
          const isAdjacent = centerDist < avgR * 2.15;

          // 法向量统一指向远离中心 Coordinator 的外侧，左右两侧对称绕行而不穿中心
          let nx = -ddy / lenW;
          let ny = ddx / lenW;
          const toMidX = mxW - centerX0;
          const toMidY = myW - centerY0;
          const toMidLen = Math.hypot(toMidX, toMidY);
          if (toMidLen >= 1 && (toMidX * nx + toMidY * ny) < 0) {
            nx = -nx;
            ny = -ny;
          }

          let bend;
          if (isAdjacent) {
            // 相邻六边形：近乎直线的极轻柔弧度，确保箭头方向严格指向目标六边形
            bend = Math.min(6, lenW * 0.08);
          } else if (toMidLen < avgR * 0.35) {
            // 正对穿心（如正上 ↔ 正下）：大幅向外绕开中心 Coordinator
            bend = clamp(avgR * 0.72, 42, 84);
          } else {
            // 跨一格非相邻（如正上 → 左下/右下）：适度向外弯绕开中心六边形角点
            bend = clamp(lenW * 0.14, 14, 34);
          }

          const ctrlX = mxW + nx * bend;
          const ctrlY = myW + ny * bend;
          const dPath = 'M ' + edge.x.toFixed(1) + ' ' + edge.y.toFixed(1)
            + ' Q ' + ctrlX.toFixed(1) + ' ' + ctrlY.toFixed(1)
            + ' ' + edgeEnd.x.toFixed(1) + ' ' + edgeEnd.y.toFixed(1);
          waitingElements.push(h('g', { key: 'wait-' + pairKey },
            h('circle', {
              cx: edge.x.toFixed(1),
              cy: edge.y.toFixed(1),
              r: 2.4,
              fill: YELLOW_WAIT,
              opacity: 0.9,
            }),
            h('path', {
              d: dPath,
              stroke: YELLOW_WAIT,
              strokeWidth: 1.6,
              strokeDasharray: '5,4',
              fill: 'none',
              markerEnd: 'url(#' + markerId + ')',
              opacity: 0.88,
            })
          ));
        });
      });
    }

    // Mentions 模式：汇总截止到 safeCursor 的所有通信边（含 worker <-> verifier 同行协作边）并绘制计数底边
    const mentionBaseEdges = [];
    const resolveCommTargets = (ev, fromPt) => {
      const targetPts = [];
      const seenKeys = new Set();
      const pushTarget = (pt) => {
        if (!pt) return;
        if (pt.key === fromPt.key) return; // 跳过自环
        if (seenKeys.has(pt.key)) return;
        seenKeys.add(pt.key);
        targetPts.push(pt);
      };
      if (ev.toAll) {
        const ids = safeArr(ev.toIds);
        if (ids.length) {
          ids.slice(0, 6).forEach((tid) => {
            const m = memberById.get(tid);
            pushTarget(resolveEndpoint(tid, m && m.name));
          });
        } else {
          nonCoordMembers.slice(0, 6).forEach((m) => {
            if (m.id !== (fromPt.memberId || ev.fromId)) pushTarget(resolveEndpoint(m.id, m.name));
          });
        }
      } else {
        safeArr(ev.toIds).slice(0, 8).forEach((tid) => {
          const m = memberById.get(tid);
          pushTarget(resolveEndpoint(tid, m && m.name));
        });
        if (targetPts.length === 0) {
          if (ev.toId || ev.toName) pushTarget(resolveEndpoint(ev.toId, ev.toName));
          if (targetPts.length === 0 && Array.isArray(ev.toNames)) {
            ev.toNames.slice(0, 4).forEach((nm) => pushTarget(resolveEndpoint(null, nm)));
          }
          if (targetPts.length === 0 && Array.isArray(ev.mentions)) {
            ev.mentions.slice(0, 4).forEach((nm) => {
              if (normName(nm) === 'all') {
                nonCoordMembers.slice(0, 6).forEach((m) => {
                  if (m.id !== (fromPt.memberId || ev.fromId)) pushTarget(resolveEndpoint(m.id, m.name));
                });
              } else {
                pushTarget(resolveEndpoint(null, nm));
              }
            });
          }
        }
      }
      return targetPts;
    };

    if (mode === 'mentions') {
      const edgeCounts = new Map();
      for (let i = 0; i < safeCursor; i++) {
        const ev = events[i];
        if (!isCommEvent(ev)) continue;
        const fromPt = resolveEndpoint(ev.fromId, ev.fromName);
        if (!fromPt) continue;
        const tPts = resolveCommTargets(ev, fromPt);
        tPts.forEach((toPt) => {
          const pair = fromPt.key < toPt.key ? (fromPt.key + '<->' + toPt.key) : (toPt.key + '<->' + fromPt.key);
          const cur = edgeCounts.get(pair);
          if (cur) {
            cur.count += 1;
          } else {
            edgeCounts.set(pair, { a: fromPt, b: toPt, count: 1 });
          }
        });
      }
      edgeCounts.forEach((entry, pairKey) => {
        const x1 = entry.a.x;
        const y1 = entry.a.y;
        const x2 = entry.b.x;
        const y2 = entry.b.y;
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const sw = Math.min(3.4, 1.1 + entry.count * 0.35);
        mentionBaseEdges.push(h('g', { key: 'me-' + pairKey, className: 'dsh-swarm-g-mention-edge' },
          h('line', {
            x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1),
            stroke: 'rgba(148,163,184,0.28)',
            strokeWidth: sw.toFixed(2),
            strokeLinecap: 'round',
          }),
          h('rect', {
            x: (mx - 10).toFixed(1), y: (my - 8).toFixed(1), width: 20, height: 16, rx: 8,
            fill: '#141821', stroke: 'rgba(148,163,184,0.35)', strokeWidth: 0.9,
          }),
          h('text', {
            x: mx.toFixed(1), y: (my + 3.5).toFixed(1), textAnchor: 'middle',
            fontSize: 9.5, fontWeight: 600, fill: '#cbd5e1',
          }, String(entry.count))
        ));
      });
    }

    // 最近 3 条通信事件（message / brief / board）
    const msgEvents = [];
    for (let i = safeCursor - 1; i >= 0 && msgEvents.length < 3; i--) {
      const ev = events[i];
      if (isCommEvent(ev)) msgEvents.push({ ev, idx: i, mRank: msgEvents.length });
    }
    msgEvents.forEach(({ ev, idx, mRank }) => {
      const dist = safeCursor - 1 - idx;
      const fromPt = resolveEndpoint(ev.fromId, ev.fromName);
      if (!fromPt) return;
      const targetPts = resolveCommTargets(ev, fromPt);

      targetPts.forEach((toPt, ti) => {
        // 回放由播放键控制。Live 仅在通信双方至少一方工作时显示新消息动画。
        const moving = dist === 0 && visible && (playing ||
          (liveMotion && (isWorking(fromPt.memberId) || isWorking(toPt.memberId))));
        const style = moving
          ? { stroke: BLUE_MSG, width: 2, opacity: 0.95 }
          : dist === 1
            ? { stroke: '#3b5998', width: 1.3, opacity: 0.55 }
            : dist === 2
              ? { stroke: '#3b5998', width: 1.3, opacity: 0.3 }
              : { stroke: '#3b5998', width: 1.2, opacity: mRank === 0 ? 0.4 : 0.22 };
        const x1 = fromPt.x;
        const y1 = fromPt.y;
        const x2 = toPt.x;
        const y2 = toPt.y;
        const mx = (x1 + x2) / 2;
        const rawMy = Math.min(y1, y2) - Math.max(32, Math.hypot(x2 - x1, y2 - y1) * 0.25);
        const my = Math.max(16, rawMy);
        const dPath = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Q ' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
        // 把几何哈希编入 key，侧边栏 resize / 布局变化时强制重建 SMIL animateMotion，杜绝光点沿旧轨迹错位飞行
        const geomKey = hashStr(dPath).toString(36);
        const keyBase = 'arc-' + (ev.seq != null ? ev.seq : idx) + '-' + safeCursor + '-' + ti + '-' + geomKey;
        if (moving) {
          arcElements.push(h('path', { key: keyBase + '-glow', d: dPath, fill: 'none', stroke: BLUE_MSG, strokeWidth: 6, strokeLinecap: 'round', opacity: 0.14 }));
        }
        arcElements.push(h('path', {
          key: keyBase + '-p',
          d: dPath,
          fill: 'none',
          stroke: style.stroke,
          strokeWidth: style.width,
          opacity: style.opacity,
          strokeLinecap: 'round',
        }));
        // 起点蓝点与脉冲扩散圆环
        arcElements.push(h('circle', { key: keyBase + '-s', cx: x1, cy: y1, r: 3, fill: BLUE_MSG, opacity: moving ? 0.95 : 0.55 }));
        if (moving) {
          arcElements.push(h('circle', { key: keyBase + '-pulse', cx: x1, cy: y1, r: 3, fill: 'none', stroke: BLUE_MSG, strokeWidth: 1.8, opacity: 0.8 },
            h('animate', { attributeName: 'r', from: '3', to: '14', dur: '1.4s', repeatCount: 'indefinite' }),
            h('animate', { attributeName: 'opacity', from: '0.8', to: '0', dur: '1.4s', repeatCount: 'indefinite' })
          ));
          arcElements.push(h('circle', { key: keyBase + '-halo', r: 8, fill: BLUE_MSG, opacity: 0.24 },
            h('animateMotion', { dur: '1.4s', repeatCount: 'indefinite', path: dPath })
          ));
          arcElements.push(h('circle', { key: keyBase + '-dot', r: 4, fill: '#bfdbfe' },
            h('animateMotion', { dur: '1.4s', repeatCount: 'indefinite', path: dPath })
          ));
          // 接收方头顶消息气泡放在最顶层 bubbleElements，并限制在 viewBox 内不裁切
          const bubbleY = Math.max(16, y2 - (mode === 'mentions' ? 50 : 42));
          bubbleElements.push(h('g', {
            key: keyBase + '-bubble',
            transform: 'translate(' + x2.toFixed(1) + ',' + bubbleY.toFixed(1) + ')',
            style: { pointerEvents: 'none' },
          },
            h('g', { className: 'dsh-swarm-g-msg-pop' },
              h('path', { d: 'M -3 6 L 0 10.5 L 3 6 Z', fill: '#f8fafc' }),
              h('rect', { x: -11.5, y: -8, width: 23, height: 15, rx: 7.5, fill: '#f8fafc', stroke: 'rgba(96,165,250,0.55)', strokeWidth: 1 }),
              h('circle', { cx: -5.2, cy: -0.5, r: 1.55, fill: '#3b82f6' }),
              h('circle', { cx: 0, cy: -0.5, r: 1.55, fill: '#3b82f6' }),
              h('circle', { cx: 5.2, cy: -0.5, r: 1.55, fill: '#3b82f6' })
            )
          ));
        } else if (dist <= 2) {
          arcElements.push(h('circle', { key: keyBase + '-e', cx: x2, cy: y2, r: 3, fill: BLUE_MSG, opacity: dist === 1 ? 0.75 : 0.45 }));
        }
      });
    });

    // ---------- 控件事件 ----------
    const goStart = () => { followingRef.current = false; setPlaying(false); setFollowing(false); setCursor(0); };
    const goPrev = () => { followingRef.current = false; setPlaying(false); setFollowing(false); setCursor((c) => Math.max(0, Math.min(N, c) - 1)); };
    const goNext = () => { followingRef.current = false; setPlaying(false); setFollowing(false); setCursor((c) => Math.min(N, c + 1)); };
    const togglePlay = () => {
      if (playing) {
        setPlaying(false);
      } else {
        if (N <= 0) return;
        followingRef.current = false;
        if (cursor >= N) {
          setCursor(1);
          setFollowing(false);
        } else {
          setFollowing(false);
        }
        setPlaying(true);
      }
    };
    const goLive = () => { followingRef.current = true; setPlaying(false); setFollowing(true); setCursor(N); };
    const onSlider = (e) => {
      const v = parseInt(e && e.target ? e.target.value : '0', 10);
      followingRef.current = false;
      setPlaying(false);
      setFollowing(false);
      setCursor(Number.isFinite(v) ? clamp(v, 0, N) : 0);
    };

    // ---------- 当前事件卡片 / 概览卡 ----------
    let eventCard = null;
    if (currentEv && safeCursor > 0) {
      const ev = currentEv;
      const namesRaw = Array.isArray(ev.toNames) && ev.toNames.length
        ? ev.toNames.slice()
        : (ev.toName ? [ev.toName] : (ev.kind === 'board' && Array.isArray(ev.mentions) ? ev.mentions.slice() : []));
      const names = [];
      if (ev.toAll) names.push('all');
      namesRaw.forEach((n) => {
        const cn = cleanName(n);
        if (!cn) return;
        if (names.map(normName).indexOf(normName(cn)) === -1) names.push(cn);
      });

      const isBrief = Boolean(ev.brief || ev.kind === 'brief');
      const isBoard = ev.kind === 'board';
      const isWatchdog = normName(ev.fromName) === 'watchdog' || normName(ev.role) === 'watchdog';
      const isMsg = isCommEvent(ev);
      let statusBadge = null;
      if (ev.kind === 'task') {
        const ts = str(ev.taskStatus, '');
        const map = {
          completed: { label: '已完成', bg: 'rgba(74,222,128,0.14)', fg: '#4ade80' },
          in_progress: { label: '进行中', bg: 'rgba(96,165,250,0.15)', fg: '#60a5fa' },
          pending: { label: '待开始', bg: 'rgba(255,255,255,0.09)', fg: '#9ca3af' },
          deleted: { label: '已删除', bg: 'rgba(248,113,113,0.14)', fg: '#f87171' },
        };
        const st = map[ts] || { label: ts || '任务', bg: 'rgba(255,255,255,0.09)', fg: '#d1d5db' };
        statusBadge = h('span', { key: 'ts', className: 'dsh-swarm-g-badge', style: { background: st.bg, color: st.fg } }, st.label);
      }

      // 查看成员对话目标：优先非协调者接收者，其次非协调者发送者
      const candidates = [ev.toId, ev.fromId].concat(safeArr(ev.toIds));
      let targetMemberId = null;
      for (let i = 0; i < candidates.length; i++) {
        const cid = candidates[i];
        if (cid && memberById.has(cid) && cid !== coord.id) { targetMemberId = cid; break; }
      }
      if (!targetMemberId) {
        for (let i = 0; i < candidates.length; i++) {
          const cid = candidates[i];
          if (cid && memberById.has(cid)) { targetMemberId = cid; break; }
        }
      }

      const knownNames = new Set(['all', 'coordinator', 'lead']);
      members.forEach((m) => {
        const n1 = normName(m.name);
        const n2 = normName(m.label);
        if (n1) knownNames.add(n1);
        if (n2) knownNames.add(n2);
      });
      const expanded = expandedSeq != null && expandedSeq === ev.seq;
      const rich = isMsg ? renderRichText(ev.text, 'ev' + ev.seq, expanded ? 0 : 16, knownNames) : null;
      const collapsible = rich && (rich.totalLines > 16 || rich.totalChars > 1100);

      eventCard = h('div', { key: 'ev-card-' + (ev.seq != null ? ev.seq : safeCursor), className: 'dsh-swarm-g-event' },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontWeight: 700, color: 'var(--dsh-swarm-g-ink-1)' } }, str(ev.fromName, '') || str(ev.kind, 'event')),
          (names.length > 0 || ev.toAll)
            ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' } },
                h('span', { style: { color: '#6b7280', margin: '0 2px' } }, '→'),
                names.slice(0, 8).map((n, i) => {
                  const text = normName(n) === 'all' ? '@all' : (str(n)[0] === '@' ? str(n) : '@' + cleanName(n));
                  return h('span', { key: 'to-' + i, className: 'dsh-swarm-g-chip' }, text);
                }),
                names.length > 8 ? h('span', { style: { color: '#9ca3af', fontSize: 12 } }, '+' + (names.length - 8)) : null
              )
            : null,
          isBoard && ev.boardSeq != null
            ? h('span', { className: 'dsh-swarm-g-badge', style: { background: 'rgba(99,102,241,0.18)', color: isDark ? '#a5b4fc' : '#4338ca' } }, '#' + ev.boardSeq)
            : null,
          isBoard && ev.channel && ev.channel !== 'main'
            ? h('span', { className: 'dsh-swarm-g-badge', style: { background: 'rgba(45,212,191,0.16)', color: isDark ? '#5eead4' : '#0f766e' } }, '#' + ev.channel)
            : null,
          isWatchdog
            ? h('span', { className: 'dsh-swarm-g-badge', style: { background: 'rgba(245,158,11,0.18)', color: isDark ? '#fbbf24' : '#b45309' } }, 'Watchdog')
            : null,
          isBrief ? h('span', { className: 'dsh-swarm-g-badge', style: { background: 'rgba(129,140,248,0.17)', color: isDark ? '#a5b4fc' : '#4338ca' } }, '派单') : null,
          ev.doneTag ? h('span', { className: 'dsh-swarm-g-badge', style: { background: 'rgba(74,222,128,0.14)', color: isDark ? '#4ade80' : '#15803d' } }, '✓ done') : null,
          statusBadge,
          h('span', { style: { marginLeft: 'auto', color: '#6b7280', fontSize: 12, fontVariantNumeric: 'tabular-nums', display: 'inline-flex', gap: 10 } },
            h('span', null, '#' + str(ev.seq != null ? ev.seq : safeCursor)),
            h('span', null, fmtTimeSafe(ev.time))
          )
        ),
        ev.kind === 'task'
          ? h('div', { style: { marginTop: 10, fontSize: 13, lineHeight: 1.6, color: 'var(--dsh-swarm-g-ink-3)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, renderInline(ev.text, 'task' + ev.seq, knownNames))
          : h('div', null,
              h('div', {
                className: 'dsh-swarm-g-body',
                style: collapsible && expanded ? { maxHeight: 480 } : undefined,
              }, rich ? rich.nodes : []),
              collapsible
                ? h('button', {
                    type: 'button',
                    className: 'dsh-swarm-g-small-btn',
                    style: { marginTop: 8, background: 'transparent', border: 'none', color: '#93c5fd', padding: '2px 0', fontSize: 12 },
                    onClick: () => setExpandedSeq(expanded ? null : ev.seq),
                  }, expanded ? '收起' : ('展开全文（共 ' + rich.totalLines + ' 行）'))
                : null
            ),
        isMsg && targetMemberId
          ? h('div', { style: { marginTop: 12, display: 'flex', justifyContent: 'flex-end' } },
              h('button', {
                type: 'button',
                className: 'dsh-swarm-g-small-btn',
                onClick: () => openSessionSafe(targetMemberId, p),
              }, '查看该成员对话 →')
            )
          : null
      );
    } else {
      const activeTasks = tasks.filter((t) => t && t.status !== 'deleted');
      const doneCount = tasks.filter((t) => t && t.status === 'completed').length;
      eventCard = h('div', { className: 'dsh-swarm-g-event' },
        h('div', { style: { fontSize: 13, lineHeight: 1.7, color: 'var(--dsh-swarm-g-ink-3)' } },
          '共 ' + N + ' 条协作事件 · ' + nonCoordMembers.length + ' 名成员 · ' + activeTasks.length + ' 项任务（已完成 ' + doneCount + '）。点击 ▶ 播放回放，或拖动上方进度条逐帧查看。'
        ),
        members.length > 0
          ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 } },
              members.map((m) => h('button', {
                key: 'ovm-' + m.id,
                type: 'button',
                className: 'dsh-swarm-g-chip',
                style: { border: selectedId === m.id ? '1px solid rgba(96,165,250,0.6)' : '1px solid transparent', cursor: 'pointer' },
                onClick: () => setSelectedId(m.id),
                title: '查看成员详情',
              },
                h('span', { style: { width: 7, height: 7, borderRadius: '50%', background: memberColor(m, coord.id), display: 'inline-block' } }),
                str(m.name || m.label || 'member')
              ))
            )
          : null
      );
    }

    // ---------- 选中成员信息条 ----------
    const selectedMember = selectedId != null ? memberById.get(selectedId) : null;
    let memberBar = null;
    if (selectedMember) {
      const m = selectedMember;
      const isW = Boolean(m.running) || m.status === 'active';
      const statusText = m.status === 'error' ? 'Error' : isW ? 'Working' : 'Standing by';
      const statusColor = m.status === 'error' ? '#f87171' : isW ? '#4ade80' : '#9ca3af';
      const roleColorMap = {
        coordinator: { bg: 'rgba(245,158,11,0.15)', fg: '#fbbf24' },
        worker: { bg: 'rgba(56,189,248,0.14)', fg: '#38bdf8' },
        verifier: { bg: 'rgba(74,222,128,0.14)', fg: '#4ade80' },
        monitor: { bg: 'rgba(45,212,191,0.14)', fg: '#2dd4bf' },
      };
      const rc = roleColorMap[m.role] || roleColorMap.worker;
      const metas = [];
      if (m.tokens != null && Number.isFinite(Number(m.tokens))) metas.push(fmtTokensSafe(m.tokens) + ' tokens');
      if (m.durationMs != null && Number.isFinite(Number(m.durationMs)) && Number(m.durationMs) > 0) metas.push(fmtDurSafe(m.durationMs));
      if (m.model) metas.push(str(m.model));
      const cleanAction = m.nowAction ? stripMdPlain(m.nowAction) : '';

      memberBar = h('div', {
        className: 'dsh-swarm-g-event',
        style: { padding: '11px 14px', marginTop: 12, background: 'var(--dsh-swarm-g-bar-bg)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      },
        h('span', { style: { width: 9, height: 9, borderRadius: '50%', background: memberColor(m, coord.id), flexShrink: 0 } }),
        h('span', { style: { fontWeight: 700, color: 'var(--dsh-swarm-g-ink-1)', fontSize: 13 } }, str(m.name || m.label || 'member')),
        h('span', { className: 'dsh-swarm-g-badge', style: { background: rc.bg, color: rc.fg } }, str(m.role || 'worker')),
        h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: statusColor, fontWeight: 600 } },
          h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: statusColor, display: 'inline-block' } }),
          statusText
        ),
        cleanAction
          ? h('span', { style: { fontSize: 12, color: '#9ca3af', flex: '1 1 180px', minWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: cleanAction }, cleanAction)
          : null,
        metas.length
          ? h('span', { style: { fontSize: 11.5, color: '#6b7280', fontVariantNumeric: 'tabular-nums' } }, metas.join(' · '))
          : null,
        h('div', { style: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 } },
          h('button', {
            type: 'button',
            className: 'dsh-swarm-g-small-btn',
            onClick: () => openSessionSafe(m.id, p),
          }, '打开对话'),
          h('button', {
            type: 'button',
            className: 'dsh-swarm-g-icon-btn',
            'aria-label': '关闭成员详情',
            title: '关闭',
            onClick: () => setSelectedId(null),
          }, icon('close'))
        )
      );
    }

    // ---------- 空态 ----------
    const rootClass = 'dsh-swarm-graph' + (isDark ? '' : ' dsh-swarm-g-light');
    if (!snapshot) {
      return h('div', { className: rootClass },
        h('style', null, CSS_TEXT),
        h('div', { className: 'dsh-swarm-g-card', style: { padding: '36px 24px', textAlign: 'center', color: '#9ca3af', fontSize: 13 } },
          h('div', { style: { color: '#e5e7eb', fontWeight: 600, marginBottom: 8 } }, '暂无团队图谱数据'),
          h('div', null, '等待团队快照加载，或在左侧对话中给 Coordinator 下达目标以拉起团队。')
        )
      );
    }

    const legend = h('div', { className: 'dsh-swarm-g-legend' },
      h('span', { className: 'dsh-swarm-g-legend-item' },
        h('span', { style: { display: 'inline-block', width: 18, height: 3, borderRadius: 2, background: GREEN_EDGE } }),
        h('span', null, 'Tasks done')
      ),
      h('span', { className: 'dsh-swarm-g-legend-item' },
        h('span', { style: { display: 'inline-block', width: 18, height: 2.5, borderRadius: 2, background: BLUE_MSG } }),
        h('span', null, 'Message just sent')
      ),
      h('span', { className: 'dsh-swarm-g-legend-item' },
        h('svg', { width: 24, height: 10, viewBox: '0 0 24 10', 'aria-hidden': 'true' },
          h('line', { x1: 0, y1: 5, x2: 17, y2: 5, stroke: YELLOW_WAIT, strokeWidth: 1.6, strokeDasharray: '4,3' }),
          h('path', { d: 'M 16 1 L 23 5 L 16 9 Z', fill: YELLOW_WAIT })
        ),
        h('span', null, 'Waiting on')
      )
    );

    return h('div', { className: rootClass },
      h('style', null, CSS_TEXT),
      h('div', { className: 'dsh-swarm-g-card' },
        h('div', { className: 'dsh-swarm-g-controls' },
          // 第一行：播放按钮 + 进度条 + Live
          h('div', { className: 'dsh-swarm-g-row' },
            h('div', { className: 'dsh-swarm-g-btns' },
              h('button', { type: 'button', className: 'dsh-swarm-g-btn', title: '回到起点', 'aria-label': '回到起点', onClick: goStart }, icon('start')),
              h('button', { type: 'button', className: 'dsh-swarm-g-btn', title: '上一步', 'aria-label': '上一步', onClick: goPrev }, icon('prev')),
              h('button', {
                type: 'button',
                className: 'dsh-swarm-g-btn' + (playing ? ' dsh-swarm-g-active' : ''),
                title: playing ? '暂停' : '播放',
                'aria-label': playing ? '暂停' : '播放',
                onClick: togglePlay,
              }, icon(playing ? 'pause' : 'play')),
              h('button', { type: 'button', className: 'dsh-swarm-g-btn', title: '下一步', 'aria-label': '下一步', onClick: goNext }, icon('next'))
            ),
            h('input', {
              type: 'range',
              className: 'dsh-swarm-g-range',
              min: 0,
              max: N,
              value: safeCursor,
              onChange: onSlider,
              'aria-label': '回放进度',
              style: { background: 'linear-gradient(to right, #e5e7eb 0%, #e5e7eb ' + pct.toFixed(2) + '%, rgba(255,255,255,0.14) ' + pct.toFixed(2) + '%, rgba(255,255,255,0.14) 100%)' },
            }),
            h('button', {
              type: 'button',
              className: 'dsh-swarm-g-live',
              title: '跳到最新并实时跟随',
              onClick: goLive,
            },
              h('span', { className: 'dsh-swarm-g-live-dot' + (isLive ? ' is-on' : '') }),
              h('span', null, isLive ? 'Live' : (safeCursor < N ? '回放' : 'Paused'))
            )
          ),
          // 第二行：帧位置 + 模式切换 + 速度
          h('div', { className: 'dsh-swarm-g-row dsh-swarm-g-row-between' },
            h('div', { style: { fontSize: 12, color: '#9ca3af', fontVariantNumeric: 'tabular-nums', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
              h('span', null,
                h('strong', { style: { color: '#e5e7eb', fontWeight: 600 } }, String(safeCursor)),
                ' of ' + N
              ),
              currentEv && safeCursor > 0
                ? h('span', null, '· #' + str(currentEv.seq != null ? currentEv.seq : safeCursor) + ' at ' + fmtTimeSafe(currentEv.time)
                    + (events[0] && events[0].time != null && Number.isFinite(Number(events[0].time)) && Number.isFinite(Number(currentEv.time))
                      ? ' (+' + fmtDurSafe(Math.max(0, Number(currentEv.time) - Number(events[0].time))) + ')'
                      : ''))
                : null
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('div', { className: 'dsh-swarm-g-seg-wrap' },
                h('button', {
                  type: 'button',
                  className: 'dsh-swarm-g-seg' + (mode === 'hive' ? ' is-active' : ''),
                  onClick: () => setMode('hive'),
                }, 'Hive'),
                h('button', {
                  type: 'button',
                  className: 'dsh-swarm-g-seg' + (mode === 'mentions' ? ' is-active' : ''),
                  onClick: () => setMode('mentions'),
                }, 'Mentions')
              ),
              h('select', {
                className: 'dsh-swarm-g-select',
                value: pacing,
                onChange: (e) => setPacing(e && e.target && e.target.value === 'real' ? 'real' : 'even'),
                'aria-label': '回放节奏',
              },
                h('option', { value: 'even' }, 'Even pacing'),
                h('option', { value: 'real' }, 'Real pacing')
              ),
              h('select', {
                className: 'dsh-swarm-g-select',
                value: String(speed),
                onChange: (e) => {
                  const v = Number(e && e.target ? e.target.value : 1);
                  setSpeed([0.5, 1, 2, 4].indexOf(v) >= 0 ? v : 1);
                },
                'aria-label': '回放倍速',
              },
                h('option', { value: '0.5' }, '0.5×'),
                h('option', { value: '1' }, '1×'),
                h('option', { value: '2' }, '2×'),
                h('option', { value: '4' }, '4×')
              )
            )
          )
        ),
        // SVG 画布
        h('div', { className: 'dsh-swarm-g-canvas', ref: canvasRef },
          h('svg', {
            className: 'dsh-swarm-g-svg',
            viewBox: '0 0 ' + Math.round(layout.width) + ' ' + Math.round(layout.height),
            width: Math.round(layout.width),
            height: Math.round(layout.height),
            xmlns: 'http://www.w3.org/2000/svg',
          },
            h('defs', null,
              h('marker', {
                id: markerId,
                viewBox: '0 0 10 10',
                refX: 8,
                refY: 5,
                markerWidth: 7,
                markerHeight: 7,
                orient: 'auto-start-reverse',
              }, h('path', { d: 'M 0 1 L 9 5 L 0 9 z', fill: YELLOW_WAIT }))
            ),
            mode === 'mentions' ? h('g', { key: 'mention-edges-layer' }, mentionBaseEdges) : null,
            layout.elements,
            mode === 'hive' ? h('g', { key: 'wait-layer' }, waitingElements) : null,
            h('g', { key: 'arc-layer' }, arcElements),
            mode === 'hive' ? h('g', { key: 'person-layer' }, layout.personLayer) : null,
            h('g', { key: 'bubble-layer' }, bubbleElements)
          )
        ),
        legend
      ),
      memberBar,
      eventCard
    );
  }

  return GraphView;
}

module.exports = { createGraphView };
