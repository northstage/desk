#!/usr/bin/env node
// Starts a throw-away desk with made-up sample cards, for trying it out and for screenshots. Nothing real is read or sent.
//   node tools/demo.mjs [port]      then open http://localhost:<port> (default 8099)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2]) || 8099, token = 'demo-token', base = `http://localhost:${port}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-demo-'));
const now = Date.now(), min = 60e3;

export const SAMPLE = [
  { source: 'slack', lane: 'acme', ref: 'a1', title: 'Priya: can we move the Friday review?', kind: 'dm', status: 'needs', tech: ['slack'],
    person: { name: 'Priya Nair' }, body: 'Priya asks to move the review from Friday 10:00 to Monday.', recommendation: 'Say yes: Monday 10:00 is free.',
    draft: 'Monday 10:00 works for me. I will update the invite.', draftTo: 'Priya', draftVia: 'slack dm', ts: now - 12 * min,
    messages: [{ who: 'Priya Nair', text: 'Hi, can we move the Friday review to Monday?', ts: now - 12 * min }] },
  { source: 'issue', lane: 'globex', ref: 'g1', title: 'Upgrade the build cluster to Kubernetes 1.31', status: 'needs', tech: ['kubernetes'],
    body: 'The upgrade needs a 20 minute window. Two namespaces still run a deprecated API.', recommendation: 'Plan it for Tuesday evening, after the two namespaces are fixed.',
    question: 'Tuesday 18:00 to 18:30: go?', ts: now - 55 * min,
    messages: [
      { who: 'globex', text: 'The two namespaces that still use the old ingress API are `payments` and `reports`. Both owners have been told.', ts: now - 3 * 60 * min },
      { who: 'Alex', text: 'Can it wait until the namespaces are fixed?', ts: now - 2 * 60 * min },
      { who: 'globex', text: '**Yes.** Both fixes are merged and rolled out as of this morning. The upgrade itself needs a 20 minute window, with a rollback ready.', ts: now - 55 * min },
    ] },
  { source: 'email', lane: 'initech', ref: 'i1', title: 'Invoice 2041: waiting for the customer', status: 'waiting', tech: ['mail'],
    body: 'Invoice sent on Monday. The customer confirmed receipt and will pay within 30 days.', ts: now - 26 * 60 * min },
  { source: 'issue', lane: 'web', ref: 'w1', title: 'Dark mode flickers on first load', status: 'needs', tech: ['github'],
    body: 'The page paints light for a moment before the theme applies.', recommendation: 'Set the theme class in an inline script in the head.', ts: now - 3 * 60 * min },
  { source: 'calendar', lane: 'acme', ref: 'a2', title: 'Quarterly planning: agenda ready', status: 'solved', body: 'Agenda sent to all attendees.', ts: now - 2 * 24 * 60 * min },
  { source: 'monitor', lane: 'globex', ref: 'g2', title: 'Disk usage on backup host at 82%', status: 'needs', tech: ['backup', 'linux'],
    body: 'Growth is about 1% a week. Pruning old snapshots frees 15%.', recommendation: 'Prune snapshots older than 90 days.', ts: now - 8 * 60 * min },
  { source: 'issue', lane: 'northwind', ref: 'n1', title: 'Locked tab example (never shown in All)', status: 'needs', body: 'Cards of a walled lane show only in their own locked tab.', ts: now - 30 * min },
];

const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), DESK_DATA: data, DESK_AUTH: 'off', DESK_INTAKE_TOKEN: token, DESK_OWNER: 'Alex', DESK_CONFIG_DIR: '', AMUX_URL: 'http://127.0.0.1:1', DESK_OMARCHY_FILE: process.env.DESK_OMARCHY_FILE || '', DESK_DRY_RUN: '1', DESK_AMUX: 'off' };
const child = spawn(process.execPath, [path.join(root, 'server/main.mjs')], { env, stdio: 'inherit' });
const stop = () => { child.kill(); fs.rmSync(data, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) break; await new Promise((r) => setTimeout(r, 200)); } catch { await new Promise((r) => setTimeout(r, 200)); } }
for (const it of SAMPLE) {
  const r = await fetch(base + '/api/intake', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(it) });
  if (!r.ok) console.error('seed failed', it.ref, r.status, await r.text());
}
console.log(`desk demo on ${base} (sample data, nothing is sent). Ctrl+C to stop.`);
