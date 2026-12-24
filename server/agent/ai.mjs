// Prompt and answer handling for the AI step (#172). Pure functions, tested without a model.
export function buildPrompt(ai, job) {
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
