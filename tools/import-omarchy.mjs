#!/usr/bin/env node
// Turn Omarchy colors.toml files into a desk theme entry.
//   node tools/import-omarchy.mjs <dark colors.toml> [<light colors.toml>] --id gruvbox --label Gruvbox [--write]
// Give a dark and a light file to get one theme with both sides. With one file the other side is not invented: the entry is refused.
// Without --write the THEME_DEFS entry is printed; with --write it is added to tools/gen-themes.mjs and the theme files are rebuilt.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseColorsToml, omarchyToSide } from '../public/palette.mjs';

export function entryFrom(files, id, label) {
  const sides = {};
  for (const f of files) {
    const r = omarchyToSide(parseColorsToml(fs.readFileSync(f, 'utf8')));
    if (!r) throw new Error(`${f}: not a usable Omarchy colors.toml`);
    if (sides[r.mode]) throw new Error(`${f}: a second ${r.mode} file; give one dark and one light`);
    sides[r.mode] = r.side;
  }
  if (!sides.dark || !sides.light) throw new Error('a desk theme has a light and a dark side: give one dark and one light colors.toml');
  const P = (s) => `P(${Object.values(s).map((v) => `'${v}'`).join(', ')})`;
  return `  { id: '${id}', label: '${label}',\n    dark: ${P(sides.dark)},\n    light: ${P(sides.light)} },\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2), opt = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null; };
  const files = a.filter((x, i) => !x.startsWith('--') && !a[i - 1]?.startsWith('--'));
  const id = opt('--id'), label = opt('--label') || id;
  if (!files.length || !id || !/^[a-z0-9-]+$/.test(id)) { console.error('usage: import-omarchy.mjs <dark.toml> <light.toml> --id <name> --label <Label> [--write]'); process.exit(2); }
  try {
    const entry = entryFrom(files, id, label);
    if (a.includes('--write')) {
      const p = new URL('./gen-themes.mjs', import.meta.url), s = fs.readFileSync(p, 'utf8');
      if (s.includes(`id: '${id}'`)) throw new Error(`theme ${id} already exists`);
      const at = s.indexOf('\n];\n', s.indexOf('export const THEME_DEFS')); if (at < 0) throw new Error('THEME_DEFS not found in gen-themes.mjs');
      fs.writeFileSync(p, s.slice(0, at + 1) + entry + s.slice(at + 1));
      execFileSync(process.execPath, [new URL('./gen-themes.mjs', import.meta.url).pathname], { stdio: 'inherit' });
    } else process.stdout.write(entry);
  } catch (e) { console.error(e.message); process.exit(1); }
}
