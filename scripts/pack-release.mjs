#!/usr/bin/env node
// 零依赖发版打包脚本：按 package.json 的 files 字段生成符合 DSH install_bundle 规范的
// dist/dsh-swarm-<version>.tgz（顶层目录为 package/）。

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.0.0').trim();
const outDir = path.join(ROOT, 'dist');
const outFile = path.join(outDir, `dsh-swarm-${version}.tgz`);

function expandPattern(pattern) {
  const clean = String(pattern || '').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean) return [];
  if (clean.includes('*')) {
    const dirPart = path.dirname(clean);
    const baseGlob = path.basename(clean);
    const absDir = path.join(ROOT, dirPart === '.' ? '' : dirPart);
    if (!fs.existsSync(absDir)) return [];
    const re = new RegExp('^' + baseGlob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$');
    return fs
      .readdirSync(absDir)
      .filter((name) => name !== '.DS_Store' && re.test(name))
      .map((name) => (dirPart === '.' ? name : path.join(dirPart, name)));
  }
  const abs = path.join(ROOT, clean);
  if (!fs.existsSync(abs)) {
    throw new Error(`Listed package file does not exist: ${clean}`);
  }
  return [clean];
}

function copyFiltered(srcAbs, dstAbs) {
  const st = fs.statSync(srcAbs);
  if (st.isDirectory()) {
    fs.mkdirSync(dstAbs, { recursive: true });
    for (const entry of fs.readdirSync(srcAbs)) {
      if (entry === '.DS_Store' || entry === 'node_modules' || entry === '.git') continue;
      copyFiltered(path.join(srcAbs, entry), path.join(dstAbs, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dstAbs), { recursive: true });
  fs.copyFileSync(srcAbs, dstAbs);
}

const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-swarm-pack-'));
const pkgStageDir = path.join(stagingRoot, 'package');

try {
  fs.mkdirSync(pkgStageDir, { recursive: true });
  const wanted = new Set(['package.json']);
  for (const item of Array.isArray(pkg.files) ? pkg.files : []) {
    for (const rel of expandPattern(item)) wanted.add(rel);
  }

  for (const rel of [...wanted].sort()) {
    copyFiltered(path.join(ROOT, rel), path.join(pkgStageDir, rel));
  }

  fs.mkdirSync(outDir, { recursive: true });
  // 发布包不携带构建者的本机账号和 UID/GID。macOS 使用 bsdtar，Linux 通常使用 GNU tar。
  const ownerFlags = process.platform === 'darwin'
    ? ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root']
    : ['--owner=0', '--group=0', '--numeric-owner'];
  execFileSync('/usr/bin/tar', [...ownerFlags, '-czf', outFile, '-C', stagingRoot, 'package'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });

  const buf = fs.readFileSync(outFile);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const listing = execFileSync('/usr/bin/tar', ['-tzf', outFile], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((l) => l && !l.endsWith('/'));

  console.log(`[pack-release] OK -> ${outFile}`);
  console.log(`[pack-release] size=${buf.length} bytes, files=${listing.length}, sha256=${sha256}`);
} finally {
  fs.rmSync(stagingRoot, { recursive: true, force: true });
}
