// Purging a lane from desk. the owner answers the two asks in desk, in words, instead of typing in a terminal:
// first ask = the dry-run list (step "list"), second ask = he names the lane back (step "apply", confirm === lane).
// amux does its own part (stop, registration, rename aside) and insists on a real terminal and a typed lane name, so desk runs it under a pty
// (`script`) from the desk service, which is not a worker session. Desk then forgets the lane's cards. Remotes are never touched here.
import { execFile, spawn } from 'node:child_process';
import { HERDR_PREFIX, HERDR_LANE } from './config.mjs';

const AMUX = () => process.env.AMUX_BIN || 'amux'; // the desk service has a short PATH: set AMUX_BIN in its env file
export const LANE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function amuxPurgeList(lane) {
  return new Promise((resolve, reject) => execFile(AMUX(), ['lane', 'purge', lane], { timeout: 30000 }, (e, out, err) => (e && !out ? reject(new Error((err || e.message).trim())) : resolve(String(out)))));
}

// Runs `amux lane purge <lane> --apply` under a pty and types the lane name at its prompt. Resolves with the output; rejects when amux refuses.
export function amuxPurgeApply(lane, { spawnFn = spawn, timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawnFn('script', ['-qefc', `${AMUX()} lane purge ${lane} --apply`, '/dev/null'], { env: { ...process.env, AMUX_WORKER: '', AMUX_SESSION: '' } });
    let out = '', typed = false;
    const t = setTimeout(() => { p.kill?.(); reject(new Error('amux did not finish in time')); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (!typed && /confirm:\s*$/.test(out.replace(/\r/g, ''))) { typed = true; p.stdin.write(`${lane}\n`); } });
    p.on('close', (code) => { clearTimeout(t); code === 0 && /applied/.test(out) ? resolve(out.replace(/\r/g, '')) : reject(Object.assign(new Error(`amux refused or failed (exit ${code}): ${out.replace(/\r/g, '').trim().split('\n').slice(-3).join(' | ')}`), { out })); });
  });
}

// Desk's side of a purge: the lane's cards, their pins/threads/overrides and its heartbeat. Returns how many cards went.
export function forgetLaneCards(store, lane) {
  const ids = Object.entries(store.s.intake).filter(([id, i]) => i.lane === lane || (i.source === 'herdr' && (String(i.ref || '').startsWith(`${HERDR_PREFIX}-${lane}-`) || id.startsWith(`herdr:${HERDR_LANE}:${HERDR_PREFIX}-${lane}-`)))).map(([id]) => id);
  for (const id of ids) { delete store.s.intake[id]; delete store.s.overrides[id]; delete store.s.threads[id]; }
  delete store.s.heartbeats?.[lane];
  if (ids.length) store.save();
  return ids.length;
}
