// The acme tab: sessions that run in herdr on the herdr guest, read through the gated desk key (tools/guest/desk-hc-gate: list, read, send, keys only).
// One short ssh connection per poll or answer, so a dropped link never leaves a stale client behind.
import { HERDR_PREFIX, HERDR_LANE, HERDR_PROJECTS, HERDR_PROJECT_RE } from './config.mjs';
import { sshClient, mapState, question, isTaskName } from '../tools/hc-relay.mjs';

// The herdr projects desk may start a session in (the guest gate allows the same list).
export { HERDR_PROJECTS };
const STATUS = { running: 'waiting', awaiting_human: 'needs', done: 'solved', failed: 'needs' };

// The last answer on a Claude screen: from the last "●" line to the next status line, prompt or rule (capped).
export function lastAnswer(screen, max = 1500) {
  const lines = String(screen || '').split('\n'); let from = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*●\s/.test(lines[i])) { from = i; break; }
  if (from < 0) return '';
  const out = [];
  for (let i = from; i < lines.length; i++) { if (i > from && /^\s*(✻|❯|─{4,}|⏵)/.test(lines[i])) break; out.push(lines[i].replace(/^\s*●\s?/, '').replace(/\s+$/, '')); }
  const t = out.join('\n').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
const hashOf = (t) => { let h = 0; for (const c of String(t || '')) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
const projectOf = (name) => name.split('-').slice(0, 2).join('-');

export function createHerdr({ host, key, upsert, lane = HERDR_LANE, projects = () => HERDR_PROJECTS, connect = (o) => sshClient(o), log = () => {}, kick = null, now = () => Date.now() }) {
  const awaiting = new Map(); // session -> { since, hash }: desk typed something and waits for the answer to show
  const kickSoon = () => { if (kick) for (const ms of [6000, 15000, 30000, 60000, 120000]) setTimeout(() => kick(), ms).unref?.(); };
  const withClient = async (fn) => { const c = connect({ host, key }); try { return await fn(c.call); } finally { c.close?.(); } };
  async function poll() {
    return withClient(async (call) => {
      const r = await call('terminal.list', { all: true }); let n = 0;
      for (const t of r.terminals || []) {
        if (!isTaskName(t.name) || !t.name.startsWith(`${HERDR_PREFIX}-`)) continue;
        const screen = t.state === 'live' && t.status?.state === 'blocked' ? String((await call('terminal.read', { terminal: t.name })).text || '') : '';
        const m = mapState(t, screen); if (!m) continue;
        let messages;
        const w = awaiting.get(t.name);
        if (w && now() - w.since > 30 * 60000) awaiting.delete(t.name);
        else if (w && t.state === 'live' && m.state === 'done' && now() - w.since >= 4000) {
          const scr = String((await call('terminal.read', { terminal: t.name })).text || '');
          if (hashOf(scr) !== w.hash) { const a = lastAnswer(scr); awaiting.delete(t.name); if (a) messages = [{ who: projectOf(t.name), ts: now(), text: a }]; }
        }
        // A finished terminal closed by a hangup (exit 129) ended its work first; it is not a failure (seen on the guest, cause open, docs/HERDR-POC.md).
        const status = t.state !== 'live' && t.exit_code === 129 ? 'solved' : STATUS[m.state] || 'waiting';
        upsert({ source: 'herdr', lane, ref: t.name, title: t.name, status, transport: 'herdr', body: t.state !== 'live' && t.state ? 'Session ended, nothing is running. A reply goes nowhere: start a new session.' : m.state === 'awaiting_human' ? m.blocker : m.state === 'failed' ? m.blocker : null, workspace: lane, tags: ['herdr'], ...(messages ? { messages } : {}) });
        n++;
      }
      return n;
    });
  }
  // Answer a session: text is typed into its terminal and sent with Enter; `keys` presses menu keys (down, enter) for a numbered question.
  async function send(session, text, keys) {
    if (!isTaskName(session)) throw Object.assign(new Error(`${session} is not a task session name`), { status: 400 });
    return withClient(async (call) => {
      const t = ((await call('terminal.list', { all: true })).terminals || []).find((x) => x.name === session);
      if (t && t.state && t.state !== 'live') throw Object.assign(new Error(`${session} has ended: start a new session first`), { status: 409 });
      let hash = 0; try { hash = hashOf((await call('terminal.read', { terminal: session })).text); } catch { /* the answer check then just fires on any change */ }
      const r = await (keys ? call('terminal.keys', { terminal: session, keys }) : call('terminal.send', { terminal: session, text }));
      awaiting.set(session, { since: now(), hash }); kickSoon(); return r;
    });
  }
  // A tab message (no card): goes to the newest live session of that project, e.g. lane hc-delta -> hc-delta-*.
  async function sendLane(laneName, text) {
    if (!HERDR_PROJECT_RE.test(laneName)) throw Object.assign(new Error(`${laneName} is not a herdr project lane`), { status: 400 });
    const r = await withClient((call) => call('terminal.list', { all: false }));
    const live = (r.terminals || []).filter((t) => isTaskName(t.name) && t.name.startsWith(laneName + '-') && (t.state || 'live') === 'live');
    if (!live.length) throw Object.assign(new Error(`no live herdr session for ${laneName}: start one first`), { status: 409 });
    const name = live[live.length - 1].name; await send(name, text); return name;
  }
  // New thread to a herdr project: the guest gate starts a new Claude session in that project's folder, the text is its task.
  async function newSession(project, text) {
    if (!projects().includes(project)) throw Object.assign(new Error(`${project} is not a herdr project`), { status: 400 });
    const r = await withClient((call) => call('desk.newSession', { project, text }).catch((e) => { throw Object.assign(new Error(e.message), { status: 409 }); }));
    awaiting.set(r.name, { since: now(), hash: 0 }); kickSoon(); return r.name; // its first answer comes back into the card like any reply
  }
  // Lane moves: the guest gate clones example-owner/lane-<lane> to /work/hc-<lane> and runs its bootstrap, or moves it aside again.
  async function removeLane(laneName) {
    if (!/^[a-z0-9]{1,30}$/.test(laneName)) throw Object.assign(new Error('lane must be lowercase letters and digits'), { status: 400 });
    return withClient((call) => call('desk.removeLane', { lane: laneName }).catch((e) => { throw Object.assign(new Error(e.message), { status: 409 }); }));
  }
  // End the live sessions of a moved lane before its guest folder is moved aside: /exit, then ctrl-c twice for one stuck at a prompt.
  async function endLane(laneName, { wait = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 6 } = {}) {
    if (!/^[a-z0-9]{1,30}$/.test(laneName)) throw Object.assign(new Error('lane must be lowercase letters and digits'), { status: 400 });
    const live = (call) => call('terminal.list', { all: false }).then((r) => (r.terminals || []).filter((t) => t.name.startsWith(`${HERDR_PREFIX}-${laneName}-`) && (t.state || 'live') === 'live').map((t) => t.name));
    return withClient(async (call) => {
      let names = await live(call); const ended = [...names];
      for (let i = 0; i < tries && names.length; i++) {
        for (const n of names) {
          let sent = false;
          if (i === 0) try { await call('terminal.send', { terminal: n, text: '/exit' }); sent = true; } catch { /* a session at a prompt refuses typed text (blocked): ctrl-c it */ }
          if (!sent) { await call('terminal.interrupt', { terminal: n }); await call('terminal.interrupt', { terminal: n }); }
        }
        await wait(2500); names = await live(call);
      }
      if (names.length) throw Object.assign(new Error(`sessions still live: ${names.join(', ')}`), { status: 409 });
      return { ended };
    });
  }
  return { poll, send, sendLane, newSession, removeLane, endLane };
}
