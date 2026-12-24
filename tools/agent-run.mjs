#!/usr/bin/env node
// One check of one customer profile (#172). Cron entry point: `node tools/agent-run.mjs <profile> [--now]`.
// Quiet checks cost no model calls. --now ignores business hours and pause (Run now in the panel).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfile } from '../server/agent/profile.mjs';
import { createRunner } from '../server/agent/runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2];
if (!name || !/^[a-z0-9-]+$/.test(name)) { console.error('usage: agent-run.mjs <profile> [--now]'); process.exit(2); }
const data = process.env.DESK_DATA || path.join(root, 'data');
const profile = loadProfile(process.env.DESK_AGENT_PROFILE_FILE || path.join(process.env.DESK_AGENT_PROFILES || path.join(process.env.DESK_DATA || path.join(root, 'data'), 'agent-profiles'), `${name}.json`));
profile.stateDir = process.env.DESK_AGENT_STATE || path.join(data, 'agent', profile.name);
const url = process.env.DESK_URL || 'http://127.0.0.1:8090', token = process.env.DESK_INTAKE_TOKEN || '';
const intake = async (b) => {
  const hb = b.heartbeat; if (hb) delete b.heartbeat;
  const r = await fetch(url + (hb ? '/api/intake/heartbeat' : '/api/intake'), { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error(`desk intake ${r.status}`);
  return r.json();
};
const rec = await createRunner({ profile, intake }).run({ force: process.argv.includes('--now') });
console.log(JSON.stringify({ kind: rec.kind, cards: rec.cards.length, agentRuns: rec.agentRuns, sources: rec.sources }));
