// Watches AI sessions that run in herdr-core (hc) on a herdr host and turns what they do into session states. Read-only: it prints the updates it sees.
// Transport: one ssh connection with the locked desk key (command="hc connect"), JSON-RPC 2.0, one JSON per line.
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { HERDR_PREFIX } from '../server/config.mjs';

const TRUST = /Is this a project you created or one you trust/i;

// One terminal fact + its screen text -> the task-session state. Pure, tested.
export function mapState(t, screen = '') {
  if (!t) return null;
  if (t.state && t.state !== 'live') { if (t.status?.state === 'done') return { state: 'done' }; return { state: t.exit_code === 0 || t.exit_code == null ? 'done' : 'failed', blocker: t.exit_code ? `exit ${t.exit_code}` : undefined }; } // a session that reported done and was closed afterwards (hangup, exit 129) is still done
  const s = t.status?.state;
  if (s === 'working') return { state: 'running' };
  if (s === 'blocked') {
    if (TRUST.test(screen)) return { state: 'running', trustPrompt: true }; // not a decision for the owner: the relay answers it
    return { state: 'awaiting_human', blocker: question(screen) };
  }
  if (s === 'done' || s === 'idle') return { state: 'done' };
  return { state: 'running' };
}

// The question on the screen: the last few non-empty, non-rule lines above the prompt hint.
export function question(screen) {
  const at = String(screen).lastIndexOf('Ask ·'); if (at >= 0) screen = String(screen).slice(at); // the menu starts at its title; what came before is the brief
  const lines = String(screen).split('\n').map((l) => l.replace(/[│❯]/g, '').trim()).filter((l) => l && !/^[─═]+$/.test(l) && !/enter to select|esc to cancel|navigate/i.test(l));
  return lines.slice(-8).join(' / ').slice(0, 400);
}

// Only names that look like <lane>-<ref>-<slug> are task sessions. Others (load tests) are ignored.
export const isTaskName = (n) => /^[a-z0-9]+-[a-z0-9]+(-[a-z0-9]+)+$/.test(n || '') && n.startsWith(`${HERDR_PREFIX}-`);

export function createRelay({ call, emit, trust = false, seen = new Map(), }) {
  return async function tick() {
    const list = (await call('terminal.list', { all: true })).terminals.filter((t) => isTaskName(t.name));
    for (const t of list) {
      let screen = '';
      if (t.status?.state === 'blocked' && t.state === 'live') screen = (await call('terminal.read', { terminal: t.name, lines: 0 })).text || '';
      const m = mapState(t, screen);
      if (m.trustPrompt) { if (trust) { await call('terminal.keys', { terminal: t.name, keys: ['down', 'enter'] }); emit({ session: t.name, note: 'trust prompt answered (--trust)' }); } else emit({ session: t.name, note: 'trust prompt waiting (run with --trust or pre-trust the folder)' }); continue; }
      if (t.state !== 'live' && m.state === 'failed' && t.exit_code === 129 && JSON.parse(seen.get(t.name) || '{}').state === 'done') continue; // reported done, then closed by a hangup: still done
      const sig = JSON.stringify(m);
      if (seen.get(t.name) !== sig) { seen.set(t.name, sig); emit({ session: t.name, patch: m }); }
    }
  };
}

// ssh JSON-RPC client over the locked key.
export function sshClient({ host, key, user = process.env.DESK_HERDR_USER || 'desk' }) {
  const p = spawn('ssh', ['-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-i', key, `${user}@${host}`], { stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = new Map(); let id = 0;
  readline.createInterface({ input: p.stdout }).on('line', (l) => { try { const o = JSON.parse(l); const w = pending.get(o.id); if (w) { pending.delete(o.id); o.error ? w.no(new Error(o.error.message || JSON.stringify(o.error))) : w.ok(o.result); } } catch { /* not a reply */ } });
  return { call: (method, params) => new Promise((ok, no) => { const i = ++id; pending.set(i, { ok, no }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n'); }), close: () => p.kill() };
}

if (process.argv[1]?.endsWith('hc-relay.mjs')) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const host = arg('--host'), key = arg('--key'), every = Number(arg('--every') || 3000), once = process.argv.includes('--once');
  if (!host || !key) { console.error('usage: hc-relay.mjs --host <ip> --key <private key file> [--trust] [--once] [--every ms]   (prints the updates it sees)'); process.exit(2); }
  const say = (e) => console.log(JSON.stringify({ at: new Date().toISOString(), dryRun: true, ...e }));
  const c = sshClient({ host, key });
  const tick = createRelay({ call: c.call, emit: say, trust: process.argv.includes('--trust') });
  const loop = async () => { try { await tick(); } catch (e) { console.error('relay:', e.message); } if (once) { c.close(); return; } setTimeout(loop, every); };
  loop();
}
