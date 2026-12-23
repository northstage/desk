import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build, contrast, THEME_DEFS } from '../tools/gen-themes.mjs';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const css = read('style.css'), r = build(css);

test('themes.css and themes.js are what the generator produces', () => {
  assert.equal(read('themes.css'), r.css, 'run: node tools/gen-themes.mjs');
  assert.equal(read('themes.js'), r.js, 'run: node tools/gen-themes.mjs');
});

test('every theme has a light and a dark side with the same variables as the default palette', () => {
  const names = (l) => [...l.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort().join();
  const base = names(css.split('\n')[0]);
  for (const t of r.themes.filter((x) => x.modes)) {
    assert.deepEqual(Object.keys(t.modes).sort(), ['dark', 'light'], `${t.id} needs both modes`);
    for (const m of ['dark', 'light']) assert.equal(Object.keys(t.modes[m]).sort().map((k) => k + ':').join(''), base.split(',').map((k) => k + ':').join(''), `${t.id} ${m} variables`);
  }
  for (const d of THEME_DEFS) assert.ok(d.dark && d.light, `${d.id} defines both modes`);
});

test('every theme side keeps readable contrast (text 7:1, muted 4.5:1, status colours 3:1)', () => {
  for (const t of r.themes.filter((x) => x.modes)) for (const [m, v] of Object.entries(t.modes)) {
    assert.ok(contrast(v['--fg'], v['--bg']) >= 7, `${t.id} ${m} text`);
    assert.ok(contrast(v['--mut'], v['--bg']) >= 4.5, `${t.id} ${m} muted`);
    for (const k of ['--needs', '--replied', '--dig', '--waiting', '--solved', '--hg']) assert.ok(contrast(v[k], v['--bg']) >= 3, `${t.id} ${m} ${k}`);
  }
});

test('themes.css selectors: dark by default, light on a light system unless dark is forced, light when forced', () => {
  for (const t of r.themes.filter((x) => x.modes)) {
    assert.match(r.css, new RegExp(`:root\\[data-theme=${t.id}\\]\\{color-scheme:dark`));
    assert.match(r.css, new RegExp(`prefers-color-scheme:light\\)\\{:root\\[data-theme=${t.id}\\]:not\\(\\[data-mode=dark\\]\\)`));
    assert.match(r.css, new RegExp(`:root\\[data-theme=${t.id}\\]\\[data-mode=light\\]`));
  }
});

test('the page loads themes.css and the mode and theme controls exist; the old single setting migrates', () => {
  assert.match(read('index.html'), /href="themes\.css"/);
  const app = read('app.js');
  assert.match(app, /desk\.mode/); assert.match(app, /desk\.theme/);
  assert.match(app, /\['light', 'dark'\]\.includes\(theme\)/, 'old desk.theme = light/dark becomes the mode');
  assert.match(app, /theme\|mode/);
});
