import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { icon, ICON_NAMES } from '../public/icons.js';
import { WALL_TABS } from '../server/walls.mjs';

test('every tab and group in the config has a known icon, and an icon renders as an svg', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url), 'utf8'));
  for (const t of [...cfg.tabs, ...WALL_TABS]) assert.ok(ICON_NAMES.includes(t.icon), `tab ${t.id} needs a known icon, has ${t.icon}`);
  for (const g of cfg.groups) assert.ok(ICON_NAMES.includes(g.icon), `group ${g.id} needs a known icon`);
  assert.match(icon('shield'), /^<svg class="ico " viewBox="0 0 24 24"[^>]*><path d="M12 3l8 3v6/);
  assert.equal(icon('nope'), '');
});
