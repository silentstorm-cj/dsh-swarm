// 持久化共享消息板（每个 Swarm 根会话独立 JSONL 日志）
// 路径：~/.dsh/storages/dsh-swarm-boards/<safeRootId>.jsonl（测试可通过 options.baseDir 覆盖）
// 零外部依赖，支持并发串行写入、单调递增 #seq、#channel 分频道、@mention 解析与 #seq 引用提取。

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_BOARDS_DIR = path.join(os.homedir(), '.dsh', 'storages', 'dsh-swarm-boards');
export const BOARD_RELAY_PREFIX = '[Swarm Board #';
const MAX_BOARD_TEXT = 16000;

const MENTION_BOUNDARY_RE = /(?:^|[\s([{\u3000（【「『,，。;；:：])@([A-Za-z0-9_一-龥-]+)/g;
const REF_BOUNDARY_RE = /(?:^|[\s([{\u3000（【「『,，。;；:：])#(\d+)\b/g;
const NUMERIC_SIZE_TOKEN_RE = /^(?:\d+[KMGTPB]?|d\d+)$/i;
const NEGATIVE_QA_VERDICT_RE = /(?:^|[\s\n])(?:#{1,4}\s*)?(?:VERDICT\s*[:：]\s*FAIL\b|(?:验收结论|复审结论)\s*[:：]\s*[`*]*\s*(?:(?:rework|fail|unverified)\b|仍需修正|不通过))/im;

const writeQueues = new Map();
const writeListeners = new Set();

export function onBoardWrite(listener) {
  if (typeof listener !== 'function') return () => {};
  writeListeners.add(listener);
  return () => { writeListeners.delete(listener); };
}

export function sanitizeRootId(rootId) {
  const raw = String(rootId || '').trim();
  const safe = raw.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`Invalid Swarm board rootId: ${String(rootId)}`);
  }
  return safe.slice(0, 128);
}

export function normalizeChannel(raw) {
  if (typeof raw !== 'string') return 'main';
  const cleaned = raw.trim().replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return cleaned || 'main';
}

export function parseBoardMentions(text) {
  const str = String(text || '');
  const out = [];
  const seen = new Set();
  for (const m of str.matchAll(MENTION_BOUNDARY_RE)) {
    const tok = m[1];
    if (!tok || NUMERIC_SIZE_TOKEN_RE.test(tok)) continue;
    const lower = tok.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(tok);
  }
  return out;
}

export function parseBoardRefs(text, extraRefs = [], maxSeq = undefined) {
  const cap = typeof maxSeq === 'number' && Number.isFinite(maxSeq)
    ? Math.floor(maxSeq)
    : 9999;
  if (cap < 1) return [];
  const set = new Set();
  const str = String(text || '');
  for (const m of str.matchAll(REF_BOUNDARY_RE)) {
    const n = Number(m[1]);
    if (Number.isSafeInteger(n) && n >= 1 && n <= cap) set.add(n);
  }
  if (Array.isArray(extraRefs)) {
    for (const r of extraRefs) {
      const n = Number(r);
      if (Number.isSafeInteger(n) && n >= 1 && n <= cap) set.add(n);
    }
  }
  return [...set].sort((a, b) => a - b);
}

export function extractRefs(text, maxSeq = undefined) {
  return parseBoardRefs(text, [], maxSeq);
}

export function detectBoardDoneTag(text) {
  const str = String(text || '');
  if (NEGATIVE_QA_VERDICT_RE.test(str)) return false;
  if (/\[done\b/i.test(str)) return true;
  if (/(?:^|[\s\n])VERDICT\s*[:：]\s*PASS(?:\s+WITH\s+NITS)?\b/im.test(str)) return true;
  return false;
}

export function boardFilePath(rootId, baseDir = DEFAULT_BOARDS_DIR) {
  const dir = path.resolve(baseDir || DEFAULT_BOARDS_DIR);
  const safe = sanitizeRootId(rootId);
  return path.join(dir, `${safe}.jsonl`);
}

export function formatBoardRelayText(entry) {
  const ch = entry?.channel && entry.channel !== 'main' ? ` #${entry.channel}` : '';
  return `${BOARD_RELAY_PREFIX}${entry.seq}${ch}] @${entry.fromName}: ${entry.text}`;
}

function parseJsonlLines(raw) {
  const entries = [];
  if (!raw) return entries;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object' && typeof obj.seq === 'number') {
        entries.push(obj);
      }
    } catch {
      /* 容错跳过半截尾行 */
    }
  }
  entries.sort((a, b) => a.seq - b.seq);
  return entries;
}

async function readAllEntries(filePath) {
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    return parseJsonlLines(raw);
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
}

function readAllEntriesSync(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return parseJsonlLines(raw);
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
}

function filterReadResult(all, { since, seqs, channel, limit } = {}) {
  const head = all.length > 0 ? all[all.length - 1].seq : 0;
  const channelSet = new Set();
  for (const e of all) {
    if (e.channel) channelSet.add(e.channel);
  }
  const channels = [...channelSet].sort((a, b) => (a === 'main' ? -1 : b === 'main' ? 1 : a.localeCompare(b)));

  if (Array.isArray(seqs) && seqs.length > 0) {
    const wanted = new Set(seqs.map((n) => Number(n)).filter((n) => Number.isSafeInteger(n) && n > 0));
    const messages = all.filter((e) => wanted.has(e.seq));
    return { head, messages, channels };
  }

  let list = all;
  if (typeof channel === 'string' && channel.trim()) {
    const targetCh = normalizeChannel(channel);
    list = list.filter((e) => (e.channel || 'main') === targetCh);
  }

  const cap = Math.min(Math.max(Number(limit) || 20, 1), 200);
  if (typeof since === 'number' && Number.isFinite(since)) {
    const after = list.filter((e) => e.seq > since);
    return { head, messages: after.slice(0, cap), channels };
  }

  return { head, messages: list.slice(-cap), channels };
}

export async function readBoard(rootId, options = {}) {
  const fp = boardFilePath(rootId, options.baseDir);
  const all = await readAllEntries(fp);
  return filterReadResult(all, options);
}

export function readBoardSync(rootId, options = {}) {
  const fp = boardFilePath(rootId, options.baseDir);
  const all = readAllEntriesSync(fp);
  return filterReadResult(all, options);
}

export async function postBoardMessage(rootId, payload = {}, options = {}) {
  const text = String(payload.text ?? '').trim().slice(0, MAX_BOARD_TEXT);
  if (!text) {
    throw new Error('Board message text must be non-empty');
  }
  const fp = boardFilePath(rootId, options.baseDir);
  const prev = writeQueues.get(fp) || Promise.resolve();

  const run = prev.then(async () => {
    await fsp.mkdir(path.dirname(fp), { recursive: true });
    const existing = await readAllEntries(fp);
    const nextSeq = existing.length > 0 ? existing[existing.length - 1].seq + 1 : 1;
    const channel = normalizeChannel(payload.channel);
    const mentions = Array.isArray(payload.mentions)
      ? [...new Set(payload.mentions.map((m) => String(m || '').replace(/^@+/, '').trim()).filter(Boolean))]
      : parseBoardMentions(text);
    const refs = parseBoardRefs(text, payload.refs, nextSeq - 1);
    const doneTag = typeof payload.doneTag === 'boolean' ? payload.doneTag : detectBoardDoneTag(text);
    const entry = {
      seq: nextSeq,
      ts: typeof payload.ts === 'number' && Number.isFinite(payload.ts) ? payload.ts : Date.now(),
      rootId: String(rootId),
      fromId: payload.fromId ?? null,
      fromName: String(payload.fromName || 'member').trim() || 'member',
      role: String(payload.role || '').trim(),
      channel,
      text,
      mentions,
      doneTag,
      refs,
    };
    await fsp.appendFile(fp, JSON.stringify(entry) + '\n', { encoding: 'utf8', flag: 'a' });
    for (const cb of writeListeners) {
      try { cb(entry); } catch { /* ignore listener failure */ }
    }
    return entry;
  });

  const tail = run.then(() => undefined, () => undefined);
  writeQueues.set(fp, tail);
  try {
    return await run;
  } finally {
    if (writeQueues.get(fp) === tail) writeQueues.delete(fp);
  }
}
