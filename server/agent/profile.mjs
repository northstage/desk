// A customer profile (#172): sources, rules, hours, cap, approval. Secrets appear by NAME only, never as values.
import fs from 'node:fs';

export const DEFAULTS = { tz: 'Europe/Zurich', region: 'CH', hours: { start: '07:00', end: '18:00', days: [1, 2, 3, 4, 5], everyMin: 30 }, cap: 25, approval: 'draft' };
export function normalizeProfile(raw) {
  const p = { ...DEFAULTS, ...raw, hours: { ...DEFAULTS.hours, ...(raw.hours || {}) } };
  p.sources = (raw.sources || []).map((s) => ({ timeoutS: 120, ...s }));
  p.rules = { forbiddenWords: [], genericCards: [], outward: [], timePushOnly: null, ...(raw.rules || {}) };
  return p;
}
export function validateProfile(p) {
  const e = [];
  if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(p.name || '')) e.push('name: lowercase letters, digits, dash');
  if (!p.lane) e.push('lane required');
  if (!/^\d{2}:\d{2}$/.test(p.hours.start) || !/^\d{2}:\d{2}$/.test(p.hours.end)) e.push('hours.start and hours.end as HH:MM');
  if (!(p.hours.everyMin >= 5)) e.push('hours.everyMin at least 5');
  if (!Number.isInteger(p.cap) || p.cap < 1) e.push('cap: a whole number of at least 1');
  if (!p.sources.length) e.push('at least one source');
  if (p.dispatch && !(Array.isArray(p.dispatch.cmd) && p.dispatch.cmd.length)) e.push('dispatch.cmd must be an array');
  if (p.dispatch && p.ai && !(Array.isArray(p.ai.cmd) && p.ai.cmd.length)) e.push('ai.cmd must be an array (the Claude launcher)');
  for (const s of p.sources) { if (!s.id || !Array.isArray(s.cmd) || !s.cmd.length) e.push(`source ${s.id || '?'}: id and cmd (array) required`); }
  if (p.approval !== 'draft') e.push('approval: only "draft" is allowed (every outward text waits for a Yes)');
  const flat = JSON.stringify(p);
  if (/(password|token|secret)["']?\s*:\s*["'][^"']{12,}/i.test(flat)) e.push('a value that looks like a secret: use a secret NAME in "secrets" instead');
  return e;
}
export function loadProfile(file) {
  const p = normalizeProfile(JSON.parse(fs.readFileSync(file, 'utf8')));
  const e = validateProfile(p);
  if (e.length) throw new Error(`profile ${file}: ${e.join('; ')}`);
  return p;
}
export function loadProfiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('_')).map((n) => loadProfile(`${dir}/${n}`));
}
