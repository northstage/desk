// Lanes moved between amux and herdr: { lane: { transport: 'herdr', project: 'hc-demo', since } } in <data>/runs-on.json.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';

export function readRunsOn(file) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } }
// A tiny file, read on every call: a route change shows at once, with no cache to go stale.
export const runsOnReader = (file) => () => readRunsOn(file);
// entry null removes the route. Written through a temp file so desk never reads half a file.
export function setRoute(file, lane, entry) {
  const map = readRunsOn(file); if (entry) map[lane] = entry; else delete map[lane];
  mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify(map, null, 1) + '\n'); renameSync(tmp, file);
  return map;
}
