// The hard rules as code (#172). One pure function decides about one tool call, from the call and the profile only
// (hooks see single calls, not the chat). Used by tools/agent-hook.mjs as a PreToolUse hook and by the runner.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
const SLACK_LINK = /https?:\/\/[a-z0-9-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+/i;
export const ESTIMATE = /\b(estimate[sd]?|estimation|judg(e)?ment|approx(imately|\.)?|not logged)\b|~\s*\d/i;

export function textOf(call) { return [call.command, call.input && JSON.stringify(call.input)].filter(Boolean).join('\n'); }
export function approvalKey(text) { return sha(String(text).trim()); }
export function approved(profile, text) { return !!profile.stateDir && fs.existsSync(path.join(profile.stateDir, 'approvals', approvalKey(text))); }

// call: { tool, command?, input? }. Returns { allow, rule?, reason? }.
export function evaluate(profile, call) {
  const r = profile.rules, txt = textOf(call);
  const deny = (rule, reason) => ({ allow: false, rule, reason });
  // Read-only whitelist for shell calls of the AI step: the command must match one of ai.bashAllow (anchored regexes) and carry no chaining or substitution.
  if (call.tool === 'Bash' && Array.isArray(profile.ai?.bashAllow) && profile.ai.bashAllow.length) {
    const c = String(call.command || '').trim();
    if (/[;&|`><\n]|\$\(/.test(c)) return deny('bash-allow', 'no chaining, pipes, redirects or substitution');
    if (!profile.ai.bashAllow.some((re) => new RegExp(re).test(c))) return deny('bash-allow', 'this command is not on the read-only list for this agent');
  }
  if (r.timePushOnly && /\/api\/intake\/time/.test(txt) && !txt.includes(r.timePushOnly)) return deny('time-push', `time goes to desk only through ${r.timePushOnly}`);
  if (/\/api\/intake\/time|time_sync|timesheet|proposed-/.test(txt) || r.checkWordsEverywhere) {
    const words = (r.forbiddenWords || []).find((w) => new RegExp(`\\b${w}\\b`, 'i').test(txt));
    if (ESTIMATE.test(txt)) return deny('wording', 'time text states facts only: no estimate, judgement, approx, "not logged" or "~"');
    if (words) return deny('wording', `the word "${words}" must not appear in time text`);
  }
  if (/\/api\/intake\b(?!\/)/.test(txt)) {
    const ref = /"ref"\s*:\s*"([^"]*)"/.exec(txt)?.[1];
    if (ref && (r.genericCards || []).some((g) => ref === g || ref.endsWith(g))) return deny('generic-card', `ref ${ref} is a standing card: one card per question, ref = the source permalink`);
    const link = SLACK_LINK.exec(txt)?.[0];
    if (link && ref && !ref.includes(link)) return deny('card-per-question', 'a Slack request gets source slack and ref = its permalink');
  }
  for (const pat of r.outward || []) {
    if (new RegExp(pat, 'i').test(txt) && !approved(profile, call.text || txt)) return deny('approval', 'outward send without a Yes in desk on this exact text');
  }
  return { allow: true };
}
export function auditLine(profile, call, res) { return JSON.stringify({ ts: new Date().toISOString(), profile: profile.name, tool: call.tool, ref: call.ref || null, decision: res.allow ? 'allow' : 'deny', rule: res.rule || null, reason: res.reason || null }); }
