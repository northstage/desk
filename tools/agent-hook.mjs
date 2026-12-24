#!/usr/bin/env node
// PreToolUse hook for a customer agent (#172): reads the tool call as JSON on stdin, exits 2 with the reason on stderr when a hard rule says no.
// Env: DESK_AGENT_PROFILE_FILE (or AGENT_PROFILE + DESK_AGENT_PROFILES), DESK_AGENT_STATE. Every decision goes to the audit log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProfile } from '../server/agent/profile.mjs';
import { evaluate, auditLine } from '../server/agent/policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let raw = ''; for await (const c of process.stdin) raw += c;
const ev = JSON.parse(raw || '{}');
const name = process.env.AGENT_PROFILE;
const file = process.env.DESK_AGENT_PROFILE_FILE || path.join(process.env.DESK_AGENT_PROFILES || path.join(process.env.DESK_DATA || path.join(root, 'data'), 'agent-profiles'), `${name}.json`);
const profile = loadProfile(file);
profile.stateDir = process.env.DESK_AGENT_STATE || path.join(process.env.DESK_DATA || path.join(root, 'data'), 'agent', profile.name);
const input = ev.tool_input || {};
const call = { tool: ev.tool_name, command: input.command, input: input.command ? undefined : input };
const res = evaluate(profile, call);
fs.mkdirSync(profile.stateDir, { recursive: true });
fs.appendFileSync(path.join(profile.stateDir, 'audit.jsonl'), auditLine(profile, call, res) + '\n');
if (!res.allow) { console.error(`desk agent policy (${res.rule}): ${res.reason}`); process.exit(2); }
