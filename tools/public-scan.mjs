#!/usr/bin/env node
// Scans the files that would be published for personal or internal data.
//   node tools/public-scan.mjs [--list]      prints counts per file and kind; exit 1 when something is found
// Generic checks always run (mail addresses, private IP addresses, AI attribution, tokens). Private patterns (names, domains, hosts,
// tracker ids) come from the git-ignored internal/denylist.txt, one regular expression per line; they are never listed in a tracked file.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const GENERIC = [
  ['email', /[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, (m) => /^(git@|noreply@|example@|you@|user@|name@|dev@docker\.baar)/.test(m) || /@(example\.(com|org|net)|users\.noreply\.github\.com)$/.test(m)],
  ['private-ip', /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g, () => false],
  ['home-path', /\/(home|Users)\/[A-Za-z0-9_.-]+\//g, () => false],
  ['ai-attribution', /co-authored-by:|claude\.ai\/code|generated with \[?claude|session_[0-9A-Za-z]{10,}/gi, () => false],
  ['token', /\b(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, () => false],
];
export function loadDenylist(file = new URL('../internal/denylist.txt', import.meta.url)) {
  try { return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => new RegExp(l, 'gi')); } catch { return []; }
}
export function scanText(name, text, deny = []) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (line.includes('public-scan:ok')) return;
    for (const [kind, re, ok] of GENERIC) for (const m of line.matchAll(re)) if (!ok(m[0])) out.push({ file: name, line: i + 1, kind });
    deny.forEach((re, k) => { re.lastIndex = 0; if (re.test(line)) out.push({ file: name, line: i + 1, kind: `private#${k + 1}` }); });
  });
  return out;
}
function walk(dir, base = '') { // no git (a container build): every file except dependencies and private folders
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (['node_modules', '.git', 'internal', 'data'].includes(e.name) ? [] : e.isDirectory() ? walk(`${dir}/${e.name}`, `${base}${e.name}/`) : [`${base}${e.name}`]));
}
export function publishedFiles(cwd) {
  try { fs.statSync(`${cwd}/.git`); } catch { return walk(cwd); }
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
  return [...new Set([...git('ls-files', '-z'), ...git('ls-files', '-z', '--others', '--exclude-standard')])];
}
// Lines marked `public-scan:ok` and this tool's own files are not scanned (they must contain the patterns).
const SELF = new Set(['tools/public-scan.mjs', 'test/public-repo.test.mjs']);
const BINARY = /\.(png|jpg|jpeg|gif|webp|ico|woff2?|ttf|pdf|zip|gz)$/i;
export function scanTree(cwd, deny) {
  const found = [], binaries = [];
  for (const f of publishedFiles(cwd)) {
    if (BINARY.test(f)) { binaries.push(f); continue; }
    if (SELF.has(f)) continue;
    let t; try { t = fs.readFileSync(`${cwd}/${f}`, 'utf8'); } catch { continue; }
    found.push(...scanText(f, t, deny), ...scanText(`path:${f}`, f, deny));
  }
  return { found, binaries };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const { found, binaries } = scanTree(process.cwd(), loadDenylist());
  const by = new Map(); for (const x of found) { const k = `${x.file}\t${x.kind}`; by.set(k, (by.get(k) || 0) + 1); }
  const files = new Set(found.map((x) => x.file));
  if (process.argv.includes('--list')) for (const [k, n] of [...by].sort()) console.log(`${n}\t${k}`);
  console.log(`${found.length} findings in ${files.size} files; ${binaries.length} images to review by eye`);
  if (binaries.length && process.argv.includes('--list')) console.log('images:', binaries.join(' '));
  process.exit(found.length ? 1 : 0);
}
