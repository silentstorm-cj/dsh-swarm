// 安全的 git worktree 隔离管理器（用于并行编码 worker 独立工作副本）
// 路径：~/.dsh/storages/dsh-swarm-worktrees/<shortRootId>/<safeName>
// 清单：~/.dsh/storages/dsh-swarm-worktrees/<shortRootId>/manifest.json
// 全部 git 调用使用 execFile 参数数组（绝不拼接 shell 字符串），绝不执行 git push。

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_WORKTREES_DIR = path.join(os.homedir(), '.dsh', 'storages', 'dsh-swarm-worktrees');
const DEFAULT_GIT_TIMEOUT_MS = 15000;
const DEFAULT_DIFF_MAX_BYTES = 12000;

const manifestQueues = new Map();

export function sanitizeWorktreeName(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(raw) || raw.includes('..')) {
    throw new Error(`Invalid worktree name "${String(name)}": must match /^[a-z0-9][a-z0-9._-]{0,31}$/ without ".."`);
  }
  return raw;
}

export function shortRootIdOf(rootId) {
  const raw = String(rootId || '').trim().replace(/^session-/i, '');
  const safe = raw.replace(/[^A-Za-z0-9_-]/g, '');
  if (!safe) throw new Error(`Invalid rootId: ${String(rootId)}`);
  return safe.slice(0, 12).toLowerCase();
}

export function worktreeRootDir(rootId, baseDir = DEFAULT_WORKTREES_DIR) {
  return path.join(path.resolve(baseDir || DEFAULT_WORKTREES_DIR), shortRootIdOf(rootId));
}

export function manifestFilePath(rootId, baseDir = DEFAULT_WORKTREES_DIR) {
  return path.join(worktreeRootDir(rootId, baseDir), 'manifest.json');
}

async function runGit(args, cwd, { timeoutMs = DEFAULT_GIT_TIMEOUT_MS } = {}) {
  try {
    const res = await execFileAsync('git', args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
    });
    return { ok: true, stdout: String(res.stdout || ''), stderr: String(res.stderr || '') };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || ''),
      message: String(err?.message || err),
      code: err?.code,
    };
  }
}

async function readManifest(rootId, baseDir) {
  const fp = manifestFilePath(rootId, baseDir);
  try {
    const raw = await fsp.readFile(fp, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.worktrees && typeof parsed.worktrees === 'object') {
      return parsed;
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      /* ignore corrupt manifest fallback */
    }
  }
  return { version: 1, rootId: String(rootId), repoRoot: '', worktrees: {} };
}

async function writeManifestAtomic(rootId, manifest, baseDir) {
  const fp = manifestFilePath(rootId, baseDir);
  await fsp.mkdir(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.tmp.${process.pid}.${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, fp);
}

async function withManifestLock(rootId, baseDir, fn) {
  const fp = manifestFilePath(rootId, baseDir);
  const prev = manifestQueues.get(fp) || Promise.resolve();
  const run = prev.then(() => fn());
  const tail = run.then(() => undefined, () => undefined);
  manifestQueues.set(fp, tail);
  try {
    return await run;
  } finally {
    if (manifestQueues.get(fp) === tail) manifestQueues.delete(fp);
  }
}

async function resolveGitTopLevel(repoCwd) {
  if (!repoCwd || typeof repoCwd !== 'string') {
    throw new Error('repoCwd is required to locate the git repository');
  }
  const top = await runGit(['rev-parse', '--show-toplevel'], repoCwd);
  if (!top.ok || !top.stdout.trim()) {
    throw new Error(`Not a git repository (${repoCwd}): ${top.stderr.trim() || top.message}`);
  }
  return top.stdout.trim();
}

async function inspectOneWorktree(entry) {
  const exists = Boolean(entry.path && fs.existsSync(entry.path));
  const baseShort = String(entry.baseCommit || '').slice(0, 7);
  if (!exists) {
    return {
      name: entry.name,
      branch: entry.branch,
      path: entry.path,
      baseCommit: entry.baseCommit || '',
      head: entry.head || baseShort,
      dirtyCount: 0,
      aheadCount: 0,
      exists: false,
      status: entry.status === 'merged' ? 'merged' : 'missing',
    };
  }

  const [porcelainRes, headRes, aheadRes] = await Promise.all([
    runGit(['status', '--porcelain'], entry.path),
    runGit(['rev-parse', '--short', 'HEAD'], entry.path),
    entry.baseCommit
      ? runGit(['rev-list', '--count', `${entry.baseCommit}..HEAD`], entry.path)
      : Promise.resolve({ ok: true, stdout: '0' }),
  ]);

  const porcelainLines = porcelainRes.ok
    ? porcelainRes.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0)
    : [];
  const dirtyCount = porcelainLines.length;
  const head = headRes.ok ? headRes.stdout.trim() : (entry.head || baseShort);
  const aheadCount = aheadRes.ok ? Math.max(0, Number.parseInt(aheadRes.stdout.trim(), 10) || 0) : 0;

  let status = dirtyCount > 0 ? 'dirty' : 'clean';
  if (entry.status === 'merged' && dirtyCount === 0) status = 'merged';

  return {
    name: entry.name,
    branch: entry.branch,
    path: entry.path,
    baseCommit: entry.baseCommit || '',
    head,
    dirtyCount,
    aheadCount,
    exists: true,
    status,
    _porcelain: porcelainLines,
  };
}

export async function createWorktree({ rootId, repoCwd, name, baseRef, baseDir = DEFAULT_WORKTREES_DIR }) {
  const safeName = sanitizeWorktreeName(name);
  const repoRoot = await resolveGitTopLevel(repoCwd);
  const ref = typeof baseRef === 'string' && baseRef.trim() ? baseRef.trim() : 'HEAD';
  const rev = await runGit(['rev-parse', '--verify', `${ref}^{commit}`], repoRoot);
  if (!rev.ok || !rev.stdout.trim()) {
    throw new Error(`Invalid git baseRef "${ref}": ${rev.stderr.trim() || rev.message}`);
  }
  const baseCommit = rev.stdout.trim();
  const shortRoot = shortRootIdOf(rootId);
  const branch = `swarm/${shortRoot}/${safeName}`;
  const wtDir = worktreeRootDir(rootId, baseDir);
  const wtPath = path.join(wtDir, safeName);

  return withManifestLock(rootId, baseDir, async () => {
    const manifest = await readManifest(rootId, baseDir);
    if (manifest.worktrees[safeName] && fs.existsSync(manifest.worktrees[safeName].path)) {
      throw new Error(`Worktree "${safeName}" already exists at ${manifest.worktrees[safeName].path}`);
    }
    await fsp.mkdir(wtDir, { recursive: true });
    if (fs.existsSync(wtPath)) {
      throw new Error(`Worktree target path already exists on disk: ${wtPath}`);
    }
    const addRes = await runGit(['worktree', 'add', '-b', branch, wtPath, baseCommit], repoRoot);
    if (!addRes.ok) {
      throw new Error(`git worktree add failed: ${addRes.stderr.trim() || addRes.message}`);
    }
    const record = {
      name: safeName,
      branch,
      path: wtPath,
      baseCommit,
      head: baseCommit.slice(0, 7),
      repoRoot,
      createdAt: Date.now(),
      status: 'clean',
    };
    manifest.repoRoot = repoRoot;
    manifest.worktrees[safeName] = record;
    await writeManifestAtomic(rootId, manifest, baseDir);
    return {
      name: safeName,
      branch,
      path: wtPath,
      baseCommit,
      repoRoot,
    };
  });
}

export async function listWorktrees({ rootId, baseDir = DEFAULT_WORKTREES_DIR }) {
  const fp = manifestFilePath(rootId, baseDir);
  if (!fs.existsSync(fp)) return [];
  const manifest = await readManifest(rootId, baseDir);
  const entries = Object.values(manifest.worktrees || {});
  if (entries.length === 0) return [];
  const inspected = await Promise.all(entries.map((e) => inspectOneWorktree(e)));
  return inspected.map(({ _porcelain, ...pub }) => pub);
}

export async function worktreeStatus({ rootId, name, baseDir = DEFAULT_WORKTREES_DIR }) {
  const safeName = sanitizeWorktreeName(name);
  const manifest = await readManifest(rootId, baseDir);
  const entry = manifest.worktrees[safeName];
  if (!entry) {
    throw new Error(`Worktree "${safeName}" not found for Swarm session ${rootId}`);
  }
  const info = await inspectOneWorktree(entry);
  let commits = [];
  if (info.exists && entry.baseCommit) {
    const logRes = await runGit(['log', '--oneline', `${entry.baseCommit}..HEAD`], entry.path);
    if (logRes.ok) commits = logRes.stdout.split(/\r?\n/).filter(Boolean);
  }
  const { _porcelain = [], ...pub } = info;
  return { ...pub, porcelain: _porcelain, commits };
}

export async function worktreeDiff({ rootId, name, baseDir = DEFAULT_WORKTREES_DIR, maxBytes = DEFAULT_DIFF_MAX_BYTES }) {
  const safeName = sanitizeWorktreeName(name);
  const manifest = await readManifest(rootId, baseDir);
  const entry = manifest.worktrees[safeName];
  if (!entry) {
    throw new Error(`Worktree "${safeName}" not found for Swarm session ${rootId}`);
  }
  const info = await inspectOneWorktree(entry);
  if (!info.exists) {
    throw new Error(`Worktree "${safeName}" directory is missing: ${entry.path}`);
  }
  const base = entry.baseCommit || 'HEAD';
  const [statRes, logRes, diffRes] = await Promise.all([
    runGit(['diff', '--stat', base], entry.path),
    runGit(['log', '--oneline', `${base}..HEAD`], entry.path),
    runGit(['diff', base], entry.path),
  ]);
  const commits = logRes.ok ? logRes.stdout.split(/\r?\n/).filter(Boolean) : [];
  const rawDiff = diffRes.ok ? diffRes.stdout : '';
  const limit = Math.max(1024, Number(maxBytes) || DEFAULT_DIFF_MAX_BYTES);
  const truncated = rawDiff.length > limit;
  const diff = truncated ? `${rawDiff.slice(0, limit)}\n... [diff truncated at ${limit} chars]` : rawDiff;
  const { _porcelain = [], ...pub } = info;
  return {
    ...pub,
    porcelain: _porcelain,
    stat: statRes.ok ? statRes.stdout.trim() : '',
    commits,
    diff,
    truncated,
  };
}

export async function mergeWorktree({ rootId, repoCwd, name, baseDir = DEFAULT_WORKTREES_DIR }) {
  const safeName = sanitizeWorktreeName(name);
  return withManifestLock(rootId, baseDir, async () => {
    const manifest = await readManifest(rootId, baseDir);
    const entry = manifest.worktrees[safeName];
    if (!entry) {
      throw new Error(`Worktree "${safeName}" not found for Swarm session ${rootId}`);
    }
    const info = await inspectOneWorktree(entry);
    if (!info.exists) {
      throw new Error(`Worktree "${safeName}" is missing on disk: ${entry.path}`);
    }
    if (info.dirtyCount > 0) {
      throw new Error(`Refusing to merge dirty worktree "${safeName}" (${info.dirtyCount} uncommitted change(s)). Commit or clean inside the worktree first.`);
    }
    const repoRoot = entry.repoRoot || await resolveGitTopLevel(repoCwd);
    const mainDirty = await runGit(['status', '--porcelain', '--untracked-files=no'], repoRoot);
    if (!mainDirty.ok) {
      throw new Error(`Failed to inspect main repository status (${repoRoot}): ${mainDirty.stderr.trim() || mainDirty.message}`);
    }
    const mainDirtyLines = mainDirty.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (mainDirtyLines.length > 0) {
      throw new Error(`Refusing to merge into dirty main repository (${repoRoot}): ${mainDirtyLines.length} tracked uncommitted change(s). Commit or stash main repo first.`);
    }

    if (info.aheadCount === 0) {
      entry.status = 'merged';
      entry.head = info.head;
      entry.mergedAt = Date.now();
      await writeManifestAtomic(rootId, manifest, baseDir);
      return {
        ok: true,
        merged: true,
        alreadyUpToDate: true,
        name: safeName,
        branch: entry.branch,
        repoRoot,
        mergeCommit: info.head,
        aheadCount: 0,
        conflictFiles: [],
      };
    }

    const mergeRes = await runGit(
      ['merge', '--no-ff', '-m', `swarm: merge ${safeName}`, entry.branch],
      repoRoot,
    );
    if (!mergeRes.ok) {
      const confRes = await runGit(['diff', '--name-only', '--diff-filter=U'], repoRoot);
      const conflictFiles = confRes.ok ? confRes.stdout.split(/\r?\n/).filter(Boolean) : [];
      await runGit(['merge', '--abort'], repoRoot);
      return {
        ok: false,
        merged: false,
        alreadyUpToDate: false,
        name: safeName,
        branch: entry.branch,
        repoRoot,
        mergeCommit: '',
        aheadCount: info.aheadCount,
        conflictFiles,
        error: `Merge conflict merging "${entry.branch}" into main repo; merge was cleanly aborted. Conflicting files: ${conflictFiles.join(', ') || '(unknown)'}`,
      };
    }

    const headRes = await runGit(['rev-parse', '--short', 'HEAD'], repoRoot);
    const mergeCommit = headRes.ok ? headRes.stdout.trim() : info.head;
    entry.status = 'merged';
    entry.head = info.head;
    entry.mergedAt = Date.now();
    await writeManifestAtomic(rootId, manifest, baseDir);
    return {
      ok: true,
      merged: true,
      alreadyUpToDate: false,
      name: safeName,
      branch: entry.branch,
      repoRoot,
      mergeCommit,
      aheadCount: info.aheadCount,
      conflictFiles: [],
    };
  });
}

export async function removeWorktree({ rootId, repoCwd, name, force = false, baseDir = DEFAULT_WORKTREES_DIR }) {
  const safeName = sanitizeWorktreeName(name);
  return withManifestLock(rootId, baseDir, async () => {
    const manifest = await readManifest(rootId, baseDir);
    const entry = manifest.worktrees[safeName];
    if (!entry) {
      throw new Error(`Worktree "${safeName}" not found for Swarm session ${rootId}`);
    }
    const info = await inspectOneWorktree(entry);
    if (info.exists && info.dirtyCount > 0 && !force) {
      throw new Error(`Refusing to remove dirty worktree "${safeName}" (${info.dirtyCount} uncommitted change(s)). Pass force: true or commit/clean first.`);
    }
    const repoRoot = entry.repoRoot || (repoCwd ? await resolveGitTopLevel(repoCwd) : '');
    if (info.exists && repoRoot) {
      const rmArgs = force ? ['worktree', 'remove', '--force', entry.path] : ['worktree', 'remove', entry.path];
      const rmRes = await runGit(rmArgs, repoRoot);
      if (!rmRes.ok) {
        throw new Error(`git worktree remove failed: ${rmRes.stderr.trim() || rmRes.message}`);
      }
    }
    if (repoRoot) {
      await runGit(['worktree', 'prune'], repoRoot);
      if (entry.branch) {
        const delFlag = force ? '-D' : '-d';
        const brRes = await runGit(['branch', delFlag, entry.branch], repoRoot);
        if (!brRes.ok && !/not found/i.test(brRes.stderr)) {
          // If branch was already merged or force requested, ignore harmless already-gone; otherwise retry -D only if force
          if (!force && /not fully merged/i.test(brRes.stderr)) {
            throw new Error(`Worktree removed, but branch "${entry.branch}" is not fully merged. Pass force: true to delete the unmerged branch.`);
          }
        }
      }
    }
    delete manifest.worktrees[safeName];
    await writeManifestAtomic(rootId, manifest, baseDir);
    return {
      ok: true,
      removed: true,
      name: safeName,
      branch: entry.branch,
      path: entry.path,
    };
  });
}
