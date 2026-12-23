import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileTech, techOf } from '../public/tech.js';

const reg = JSON.parse(fs.readFileSync(new URL('../config/tech.json', import.meta.url), 'utf8')).tech;
const c = compileTech(reg);

test('registry: unique ids and words, every icon file or drawn icon exists', async () => {
  const { ICON_NAMES } = await import('../public/icons.js');
  assert.equal(new Set(reg.map((t) => t.id)).size, reg.length);
  const words = reg.flatMap((t) => t.match.map((w) => w.toLowerCase()));
  assert.equal(new Set(words).size, words.length, 'no word belongs to two technologies');
  for (const t of reg) {
    if (t.icon.startsWith('simple:')) assert.ok(fs.existsSync(new URL(`../public/tech/${t.icon.slice(7)}.svg`, import.meta.url)), `missing file for ${t.id}`);
    else assert.ok(ICON_NAMES.includes(t.icon.slice(5)), `unknown drawn icon for ${t.id}`);
    assert.match(t.color, /^#[0-9a-f]{6}$/i);
  }
});

test('matching: whole words in title and tags, never inside a word', () => {
  const ids = (it) => techOf(it, c).map((t) => t.id);
  assert.deepEqual(ids({ title: 'k8s cluster tasks' }), ['kubernetes']);
  assert.deepEqual(ids({ title: 'We trust the build' }), [], 'trust is not rust');
  assert.deepEqual(ids({ title: 'Cargo test failed', tags: [] }), ['rust']);
  assert.deepEqual(ids({ title: 'Update', tags: ['k8s', 'timesheet'] }), ['kubernetes', 'timesheet']);
  assert.deepEqual(ids({ title: 'adaptive thing' }), [], 'apt inside adaptive does not count');
  assert.deepEqual(ids({ title: 'Merge request for GitLab runner' }), ['gitlab']);
});

test('the lane can name the technology itself, and it goes first; at most three show', () => {
  const r = techOf({ title: 'Debian, Docker, Rust and Python work', tech: ['grafana'] }, c);
  assert.equal(r.length, 3); assert.equal(r[0].id, 'grafana');
  assert.deepEqual(techOf({ title: 'x', tech: ['K8S'] }, c).map((t) => t.id), ['kubernetes']);
});

test('a pinned icon ignores later title and tag changes', () => {
  const reg = compileTech([{ id: 'kubernetes', match: ['kubernetes'] }, { id: 'docker', match: ['docker'] }]);
  const pinned = { title: 'Docker cleanup', tags: ['docker'], tech: ['kubernetes'], techPinned: true };
  assert.deepEqual(techOf(pinned, reg).map((t) => t.id), ['kubernetes']);
  assert.deepEqual(techOf({ ...pinned, techPinned: false }, reg).map((t) => t.id), ['kubernetes', 'docker']);
});
