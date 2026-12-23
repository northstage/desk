import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseColorsToml, omarchyToSide, themeMode, contrast } from '../public/palette.mjs';
import { BASE } from '../public/themes.js';
import { entryFrom } from '../tools/import-omarchy.mjs';

const fx = (n) => new URL(`./fixtures/omarchy/${n}.colors.toml`, import.meta.url);
const read = (n) => fs.readFileSync(fx(n), 'utf8');

test('colors.toml is read: quoted values, comments, mode', () => {
  const c = parseColorsToml(read('catppuccin'));
  assert.equal(c.mode, 'dark'); assert.equal(c.background, '#1e1e2e'); assert.equal(c.blue, '#89b4fa');
  assert.deepEqual(parseColorsToml('a = "#fff" # note\n# c = "#000"\nb="x"'), { a: '#fff', b: 'x' });
});

test('an Omarchy palette maps to one desk side with its own mode; an incomplete file is refused', () => {
  const d = omarchyToSide(parseColorsToml(read('catppuccin'))), l = omarchyToSide(parseColorsToml(read('catppuccin-latte')));
  assert.equal(d.mode, 'dark'); assert.equal(l.mode, 'light'); assert.equal(d.side.base, '#1e1e2e'); assert.equal(l.side.base, '#eff1f5');
  assert.equal(omarchyToSide({ background: '#000000' }), null);
  assert.equal(omarchyToSide({ ...parseColorsToml(read('gruvbox')), mode: undefined }).mode, 'dark', 'no mode key: judged by the background');
});

test('every sample theme stays readable once derived (text 7:1, muted 4.5:1, status colours 3:1)', () => {
  for (const n of ['catppuccin', 'catppuccin-latte', 'gruvbox']) {
    const r = omarchyToSide(parseColorsToml(read(n)));
    const v = themeMode({ dark: r.side, light: r.side }, BASE[r.mode], r.mode === 'light');
    assert.ok(contrast(v['--fg'], v['--bg']) >= 7, `${n} text`); assert.ok(contrast(v['--mut'], v['--bg']) >= 4.5, `${n} muted`);
    for (const k of ['--needs', '--replied', '--dig', '--waiting', '--solved', '--hg']) assert.ok(contrast(v[k], v['--bg']) >= 3, `${n} ${k}`);
  }
});

test('the importer makes a two-sided theme and refuses one side only', () => {
  const e = entryFrom([fx('catppuccin').pathname, fx('catppuccin-latte').pathname], 'cat', 'Cat');
  assert.match(e, /id: 'cat', label: 'Cat'/); assert.match(e, /dark: P\('#1e1e2e'/); assert.match(e, /light: P\('#eff1f5'/);
  assert.throws(() => entryFrom([fx('catppuccin').pathname], 'x', 'X'), /light and a dark side/);
  assert.throws(() => entryFrom([fx('catppuccin').pathname, fx('gruvbox').pathname], 'x', 'X'), /second dark/);
});

test('the hook installer writes a hook that reads the token at run time and is safe to run twice', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-hook-')), env = { ...process.env, HOME: home, DESK_URL: 'https://desk.example.org/' };
  const sh = new URL('../tools/omarchy/install.sh', import.meta.url).pathname;
  execFileSync('sh', [sh], { env, stdio: 'pipe' }); execFileSync('sh', [sh], { env, stdio: 'pipe' });
  const f = path.join(home, '.config/omarchy/hooks/theme-set.d/desk'), s = fs.readFileSync(f, 'utf8');
  assert.ok(fs.statSync(f).mode & 0o100, 'executable');
  assert.match(s, /theme-token/); assert.match(s, /https:\/\/desk\.example\.org\/api\/theme\/omarchy/); assert.doesNotMatch(s, /Bearer [A-Za-z0-9]{8,}/);
  execFileSync('sh', ['-n', f]);
});
