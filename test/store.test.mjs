import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'desk-store-'));

test('flush writes a rolling backup that loads', () => {
  const d = tmp(); const s = new Store(d); s.delay = 0;
  s.s.intake.a = { id: 'a' }; s.save();
  const names = fs.readdirSync(path.join(d, 'backups'));
  assert.equal(names.length, 1);
  assert.equal(new Store(d).s.intake.a.id, 'a');
});

test('an empty state file is moved aside and the newest backup is used', () => {
  const d = tmp(); const s = new Store(d); s.delay = 0;
  s.s.intake.a = { id: 'a' }; s.save();
  fs.writeFileSync(path.join(d, 'state.json'), '');
  const r = new Store(d);
  assert.equal(r.s.intake.a.id, 'a');
  assert.ok(fs.readdirSync(d).some((n) => n.startsWith('state.json.corrupt-')));
});

test('unreadable state and no backup refuses to start', () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'state.json'), '{"intake":');
  assert.throws(() => new Store(d), /refusing to start/);
  assert.ok(fs.readdirSync(d).some((n) => n.startsWith('state.json.corrupt-')));
});

test('a missing file is a first run', () => {
  assert.deepEqual(new Store(tmp()).s.intake, {});
});

test('only the last 24 backups are kept', () => {
  const d = tmp(); const s = new Store(d); fs.mkdirSync(s.backups, { recursive: true });
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(s.backups, `state-20260101${String(i).padStart(2, '0')}.json`), '{}');
  s.delay = 0; s.s.intake.a = { id: 'a' }; s.save();
  assert.equal(fs.readdirSync(s.backups).length, 24);
});
