import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scanTree, scanText, loadDenylist } from '../tools/public-scan.mjs';

const root = new URL('..', import.meta.url).pathname;

test('the scanner finds mail addresses, private IPs, AI attribution and tokens, and ignores harmless ones', () => {
  const kinds = (t) => scanText('x', t).map((f) => f.kind);
  assert.deepEqual(kinds('write to jane@acme-corp.io'), ['email']);
  assert.deepEqual(kinds('host 10.1.2.3 and 192.168.0.9'), ['private-ip', 'private-ip']);
  assert.deepEqual(kinds('Co-Authored-By: Someone'), ['ai-attribution']);
  assert.deepEqual(kinds('use git@github.com and you@example.com and 8.8.8.8'), []);
  assert.deepEqual(scanText('x', 'secret acme-internal here', [/acme-internal/gi]).map((f) => f.kind), ['private#1']);
});

test('the published tree holds no personal or internal data', () => {
  const { found } = scanTree(root, loadDenylist());
  const by = {}; for (const f of found) by[f.file] = (by[f.file] || 0) + 1;
  assert.deepEqual(by, {}, 'run: node tools/public-scan.mjs --list');
});

test('the public repository ships its licence and community files', () => {
  for (const f of ['LICENSE', 'NOTICE', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md']) assert.ok(fs.existsSync(root + f), f);
  assert.match(fs.readFileSync(root + 'LICENSE', 'utf8'), /Apache License/);
});
