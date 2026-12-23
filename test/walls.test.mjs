import { test } from 'node:test';
import assert from 'node:assert/strict';

test('acme-ops is not a wall any more: its cards live in the acme lane', async () => {
  const { wallOf, WALL_TABS } = await import('../server/walls.mjs');
  assert.equal(wallOf({ lane: 'acme-ops', title: 'x', tags: [] }), null);
  assert.ok(!WALL_TABS.some((x) => x.id === 'tenders'));
});
