// Personal dictation word list: fixes what the speech recognizer got wrong, and learns new fixes from your edits.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// entries: [{from, to}]. Whole words/phrases, case-insensitive, longest first.
export function applyDict(text, entries) {
  let out = String(text || '');
  for (const e of [...(entries || [])].sort((a, b) => b.from.length - a.from.length)) {
    if (!e.from) continue;
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(e.from)}(?![\\p{L}\\p{N}])`, 'giu'), e.to);
  }
  return out;
}

const key = (t) => t.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const bare = (t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

// What did you change? Compares what the recognizer heard with what you sent and returns replaced
// words or short phrases (1 to 3 words each side) as suggested fixes. Pure additions and deletions are ignored.
export function diffFixes(heard, sent, entries = [], max = 5) {
  const a = String(heard || '').split(/\s+/).filter(Boolean), b = String(sent || '').split(/\s+/).filter(Boolean);
  if (!a.length || !b.length) return [];
  const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = key(a[i]) === key(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0, ha = [], hb = [];
  const flush = (end = i) => {
    if (ha.length && hb.length && ha.length <= 3 && hb.length <= 3) {
      const from = ha.map(bare).join(' ').trim(), to = hb.map(bare).join(' ').trim(), at = end - ha.length;
      const sentenceStart = at === 0 || /[.!?]$/.test(a[at - 1] || '');
      if (from && to && from !== to && !(from.toLowerCase() === to.toLowerCase() && sentenceStart) && !(entries || []).some((e) => e.from.toLowerCase() === from.toLowerCase()) && !out.some((o) => o.from.toLowerCase() === from.toLowerCase())) out.push({ from, to });
    }
    ha = []; hb = [];
  };
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) { flush(); if (a[i] !== b[j] && bare(a[i]) !== bare(b[j]) && key(a[i]) === key(b[j])) { ha = [a[i]]; hb = [b[j]]; flush(i + 1); } i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) ha.push(a[i++]); else hb.push(b[j++]);
  }
  while (i < n) ha.push(a[i++]); while (j < m) hb.push(b[j++]);
  flush();
  return out.slice(0, max);
}
