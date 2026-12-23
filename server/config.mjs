// Deployment settings that differ per installation, so none of them is hard-coded in the code.
//   DESK_OWNER        name of the person desk works for; it appears in the messages desk sends to lanes ("[desk] <owner>, on ...")
//   DESK_CONFIG_DIR   folder with tabs.json, walls.json, timetracking.json, holidays.json; each falls back to <name>.example.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OWNER = process.env.DESK_OWNER || 'Owner';
export const configDir = () => process.env.DESK_CONFIG_DIR || path.join(root, 'config');
export function configFile(name) {
  const own = path.join(configDir(), `${name}.json`);
  return fs.existsSync(own) ? own : path.join(root, 'config', `${name}.example.json`);
}
export function loadConfig(name, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(configFile(name), 'utf8')); } catch { return fallback; }
}
export const OWNER_PREFIX = new RegExp('^\\[desk\\] ' + OWNER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': ');
export const OWNER_LINE = new RegExp('^\\[desk\\] (?:' + OWNER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': )?');

// herdr: sessions named <prefix>-<project>-<task>, carried by one lane. All three settings are per installation.
//   DESK_HERDR_PREFIX (default hc)  DESK_HERDR_LANE (default acme)  DESK_HERDR_PROJECTS (comma list of <prefix>-<name>)
export const HERDR_PREFIX = process.env.DESK_HERDR_PREFIX || 'hc';
export const HERDR_LANE = process.env.DESK_HERDR_LANE || 'acme';
export const HERDR_PROJECTS = process.env.DESK_HERDR_PROJECTS ? process.env.DESK_HERDR_PROJECTS.split(',').map((s) => s.trim()).filter(Boolean) : ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((n) => `${HERDR_PREFIX}-${n}`);
export const HERDR_PROJECT_RE = new RegExp(`^${HERDR_PREFIX}-[a-z0-9]+$`);

// Broker senders are named <prefix>-<lane>; the prefix is dropped to get the lane. DESK_BROKER_PREFIXES (comma list, default dev,virt).
export const BROKER_PREFIX_RE = new RegExp(`^(${(process.env.DESK_BROKER_PREFIXES || 'dev,virt').split(',').map((s) => s.trim()).filter(Boolean).join('|')})-`);
// The address people open desk at; it is the contact subject of Web Push (DESK_PUBLIC_URL).
export const PUBLIC_URL = process.env.DESK_PUBLIC_URL || 'https://desk.example.com';
