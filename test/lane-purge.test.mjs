import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { amuxPurgeApply } from '../server/lane-purge.mjs';

const fake = (script) => (cmd, args) => {
  const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = { write: (d) => { p.typed = d; setImmediate(() => { p.stdout.emit('data', script.after); p.emit('close', script.code); }); } }; p.args = [cmd, args];
  setImmediate(() => { p.stdout.emit('data', script.before); if (!script.prompt) p.emit('close', script.code); }); return p;
};

test('amuxPurgeApply types the lane name at the confirm prompt and resolves on "applied"', async () => {
  let made; const f = (c, a) => (made = fake({ prompt: true, before: 'list...\r\npurge zed? type the lane name to confirm: ', after: 'lane: purge zed applied done=4\r\n', code: 0 })(c, a));
  const out = await amuxPurgeApply('zed', { spawnFn: f });
  assert.match(out, /applied/); assert.equal(made.typed, 'zed\n'); assert.deepEqual(made.args[1].slice(0, 2), ['-qefc', 'amux lane purge zed --apply']);
});

test('amuxPurgeApply rejects when amux refuses', async () => {
  const f = fake({ before: 'purge_refused: no dry run shown in the last hour\r\n', after: '', code: 1 });
  await assert.rejects(() => amuxPurgeApply('zed', { spawnFn: f }), /refused or failed.*dry run/);
});
