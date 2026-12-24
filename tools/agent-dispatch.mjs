#!/usr/bin/env node
// The AI step of a customer agent (#172): one fresh, read-only Claude session for ONE card, on the customer's own account.
// Called by the runner with the item as JSON on stdin. The session may read and analyse; the result (notes and an optional draft)
// is written to the card here, never sent anywhere. Hard rules are enforced by tools/agent-hook.mjs as a PreToolUse hook.
// Profile "ai": { cmd: [...claude launcher], cwd, allowedTools: [...], disallowedTools: [...], prompt: "customer rules", maxTurns, model, env: {} }
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadProfile } from '../server/agent/profile.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dry = process.argv.includes('--dry');
let raw = ''; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw || '{}'), item = job.item || {};
const name = process.env.AGENT_PROFILE || job.profile;
const data = process.env.DESK_DATA || path.join(root, 'data');
const file = process.env.DESK_AGENT_PROFILE_FILE || path.join(process.env.DESK_AGENT_PROFILES || path.join(data, 'agent-profiles'), `${name}.json`);
const profile = loadProfile(file); profile.stateDir = process.env.DESK_AGENT_STATE || path.join(data, 'agent', profile.name);
const ai = profile.ai; if (!ai?.cmd) { console.error('profile has no "ai" section'); process.exit(2); }
const audit = (o) => { try { fs.appendFileSync(path.join(profile.stateDir, 'audit.jsonl'), JSON.stringify({ ts: new Date().toISOString(), profile: profile.name, action: 'ai', card: job.cardId || null, ...o }) + '\n'); } catch { /* the log is best effort */ } };

export function buildPrompt(profile, job) {
  const it = job.item || {};
  return [
    `You work on ONE card for a customer, ${job.kind === 'changed' ? 'a follow-up to an existing request' : 'a new request'}. Work only with this card's context. Read, search and analyse; you cannot send, post, comment, merge, apply or book anything, and you must not try.`,
    ai.prompt || '',
    'THE CARD', JSON.stringify({ title: it.title, text: it.text, link: it.link, ref: it.ref || it.key, person: it.person?.name }),
    'Answer with ONE JSON object and nothing else: {"notes": "what you found, short, facts first, for the owner", "draft": null or {"text": "the exact reply to send, owner approves first", "to": "who", "via": "where, e.g. slack thread"}}. No secrets in the answer. If nothing needs a reply, draft is null.',
  ].filter(Boolean).join('\n\n');
}
export function parseAnswer(text) {
  const s = String(text || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { const j = JSON.parse(s.slice(a, b + 1)); if (typeof j.notes !== 'string') return null; const d = j.draft && typeof j.draft.text === 'string' && j.draft.text.trim() ? { text: j.draft.text.trim().slice(0, 3000), to: String(j.draft.to || '').slice(0, 80), via: String(j.draft.via || '').slice(0, 60) } : null; return { notes: j.notes.slice(0, 6000), draft: d }; } catch { return null; }
}
const hookSettings = { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: `node ${path.join(root, 'tools/agent-hook.mjs')}` }] }] } };
const args = [...ai.cmd.slice(1), '-p', '--output-format', 'json', '--no-session-persistence', '--permission-mode', 'dontAsk', '--settings', JSON.stringify(hookSettings),
  ...(ai.allowedTools?.length ? ['--allowedTools', ...ai.allowedTools] : []), ...(ai.disallowedTools?.length ? ['--disallowedTools', ...ai.disallowedTools] : []),
  ...(ai.model ? ['--model', ai.model] : []), ...(ai.maxTurns ? ['--max-turns', String(ai.maxTurns)] : [])];
const child = spawn(ai.cmd[0], args, { cwd: ai.cwd || root, env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH || '/usr/bin:/bin'}`, ...(ai.env || {}), AGENT_PROFILE: profile.name, DESK_AGENT_PROFILE_FILE: file, DESK_AGENT_STATE: profile.stateDir }, stdio: ['pipe', 'pipe', 'pipe'] });
let out = '', err = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d));
child.stdin.on('error', () => {}); child.stdin.end(buildPrompt(profile, job));
const t0 = Date.now();
child.on('close', async (code) => {
  const ms = Date.now() - t0;
  if (code === 78) { audit({ code, error: 'customer account missing, refused to fall back', ms }); console.error('customer Claude account missing (exit 78); not falling back to another account'); process.exit(78); }
  let j = null; try { j = JSON.parse(out); } catch { /* handled below */ }
  const ans = code === 0 && j ? parseAnswer(j.result) : null;
  if (!ans) { audit({ code, error: 'no usable answer', ms, tail: err.slice(-200) }); console.error('no usable answer from the session'); process.exit(3); }
  audit({ code: 0, ms, cost: j.total_cost_usd ?? null, turns: j.num_turns ?? null, draft: !!ans.draft });
  if (dry) { console.log(JSON.stringify(ans, null, 2)); return; }
  const parts = String(job.cardId || '').split(':'); const source = parts[0], ref = parts.slice(2).join(':');
  const body = { source, lane: profile.lane, ref, title: String(item.title || ref).slice(0, 200), tags: ['found-by-agent'], messages: [{ who: 'agent', ts: Date.now(), text: ans.notes }], ...(ans.draft ? { draft: ans.draft.text, draftTo: ans.draft.to, draftVia: ans.draft.via } : {}) };
  const r = await fetch((process.env.DESK_URL || 'http://127.0.0.1:8090') + '/api/intake', { method: 'POST', headers: { authorization: `Bearer ${process.env.DESK_INTAKE_TOKEN || ''}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { audit({ error: `desk intake ${r.status}` }); process.exit(4); }
});
