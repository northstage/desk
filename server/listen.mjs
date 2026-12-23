// Reads a lane's answer out of its terminal scrollback, so a reply written in the lane's own session still reaches the owner.
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
export const stripAnsi = (s) => String(s || '').replace(ANSI, '');

// history: the lane's terminal text; marker: the start of the desk message we sent ("[desk] the owner, on <id>").
// Returns { text, done }: the lane's prose after that message (tool calls dropped); done = its next prompt is already showing.
export function extractReply(history, marker) {
  const lines = stripAnsi(history).split('\n').map((l) => l.replace(/\s+$/, ''));
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes(marker)) { start = i; break; }
  if (start < 0) return { text: '', done: false, found: false };
  let i = start + 1;
  while (i < lines.length && !lines[i].startsWith('⏺') && !/^❯/.test(lines[i])) i++; // skip the wrapped rest of our own message
  const out = []; let skipping = false, done = false;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^❯/.test(l)) { done = true; break; }
    if (/^[─━═]{8,}/.test(l) || /^[✻✽✶✢·]\s/.test(l)) continue;
    if (l.startsWith('⏺')) { skipping = /^⏺ [A-Za-z_][\w:.-]*\(/.test(l); if (!skipping) out.push(l.replace(/^⏺ ?/, '')); continue; }
    if (skipping || /^\s*⎿/.test(l)) continue;
    out.push(l.replace(/^ {2}/, ''));
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text, done: done && text.length > 0, found: true };
}

// A lane's terminal waiting on a Claude Code permission prompt ("Do you want to proceed?  ❯ 1. Yes"): nobody answers it, so the lane looks busy for hours.
export function blockedPrompt(screen) {
  const lines = stripAnsi(screen).split('\n').map((l) => l.replace(/[│┃]/g, ' ').replace(/\s+$/, '')).slice(-45);
  let q = -1; for (let i = lines.length - 1; i >= 0; i--) if (/Do you want to (proceed|make this edit|create|allow)/i.test(lines[i])) { q = i; break; }
  if (q < 0 || !lines.slice(q + 1, q + 6).some((l) => /^\s*❯?\s*1\.\s+Yes/.test(l))) return null;
  const head = lines.slice(Math.max(0, q - 12), q).map((l) => l.trim()).filter((l) => l && !/^[╌─━═]+$/.test(l));
  const cmd = head.slice(-1).join(' ').replace(/\s+/g, ' ').slice(0, 160);
  const sel1 = lines.slice(q + 1, q + 6).some((l) => /^\s*❯\s*1\.\s+Yes/.test(l)); // Enter only means Yes while the cursor is on it
  const block = lines.slice(Math.max(0, q - 12), q + 6).map((l) => l.trim()).join('\n'); // everything the prompt shows: the answer is only pressed while this is unchanged
  return { ask: lines[q].trim(), cmd, sel1, block };
}

const REDACT = /\b((?:token|password|passwd|secret|api[_-]?key|authorization)\s*[=:]\s*)\S+/gi;
const clip = (s, n) => { s = String(s || '').replace(REDACT, '$1***').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// The lane's tool calls after our message, as the terminal shows them: "⏺ Bash(cd x && y)" then "⎿  Read 40 lines".
// Returns [{ tool, arg, result }] in order (what the lane actually did, not a timer).
export function extractSteps(history, marker) {
  const lines = stripAnsi(history).split('\n').map((l) => l.replace(/\s+$/, ''));
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes(marker)) { start = i; break; }
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^❯/.test(l)) break;
    const m = l.match(/^⏺ ([A-Za-z_][\w:.-]*)\((.*?)\)?…?$/);
    if (!m) continue;
    let result = '';
    for (let j = i + 1; j < lines.length && j < i + 4; j++) { const r = lines[j].match(/^\s*⎿\s+(.*)$/); if (r) { result = r[1]; break; } if (lines[j].startsWith('⏺')) break; }
    out.push({ tool: m[1].replace(/^mcp__/, '').replace(/__/g, ' › ').slice(0, 40), arg: clip(m[2], 140), result: clip(result, 110) });
  }
  return out.slice(-60);
}
