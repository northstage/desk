import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VERSION } from '../server/app.mjs';

test('VERSION is semver, is what the server reports, and has a dated CHANGELOG entry', () => {
  const v = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
  assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.equal(VERSION, v);
  const log = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.match(log, /^## \[Unreleased\]$/m);
  assert.ok(new RegExp(`^## \\[${v.replace(/\./g, '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm').test(log), 'CHANGELOG has no dated entry for ' + v);
});
