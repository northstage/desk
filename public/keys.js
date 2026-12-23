// One key per action. app.js builds its key handler, buttons and banners from this table; test/keys.test.mjs checks it.
export const ACTION_KEYS = { yes: 'y', no: 'n', reply: 'r', ask: 'a', process: 'p', status: 't', apply: 'x', edit: 'm', dig: 'd', snooze: 's', solved: 'e', open: 'o', pin: 'w', wrap: 'c', unblock: 'u', moveto: 'v' };

const day = (ts) => new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const kbd = (a) => `<kbd>${ACTION_KEYS[a]}</kbd>`;

// Banner for a lane-suggested revisit date: says what each key does, and that only Yes sends anything.
export function revisitBanner(it) {
  const d = day(it.revisit);
  return `↩ The lane suggests checking again on <b>${d}</b>. ${kbd('snooze')} parks it until then <b>without sending anything</b>. ${kbd('yes')} sends your YES${it.draft ? ' (the draft)' : ''} and parks it until then.`;
}
// Is anything waiting for the owner's yes or no? A lane's question (needs you) or a proposal. A reply he already gave, a parked or solved item, a standing thread: nothing to decide, so no Yes/No buttons.
export const canDecide = (it) => !!(it.proposal || it.status === 'needs' || it.asks) && !(it.options?.list?.length && it.options.done == null); // pending option cards are the decision
// Label of the Yes button; with a revisit date it matches the confirm step.
export function yesLabel(it, now = Date.now()) {
  const d = it.revisit && it.revisit > now ? day(it.revisit) : null;
  if (it.proposal) return 'Approve'; // the proposal text is shown in full above the buttons, never inside one
  if (it.draft && !it.draftDone) return d ? `Yes, send draft and park to ${d}` : 'Yes, send draft';
  return d ? `Yes and park to ${d}` : 'Yes';
}
export function yesConfirmLabel(it, now = Date.now()) {
  if (it.proposal) return 'Approve this and tell the lane to go ahead';
  return it.revisit && it.revisit > now ? `Send YES and check again ${day(it.revisit)}` : 'Send YES';
}

// Hints for a Slack draft (the owner's style: short, no greeting or sign-off, no email phrasing). Returns short labels; empty = fine.
export function slackLint(text) {
  const t = String(text || '').trim(), hints = [];
  if (!t) return hints;
  if (t.length > 400) hints.push('over 400 characters: make it a ticket plus one line');
  else if (t.length > 220) hints.push('long for Slack: aim for about 200');
  if (/^\s*(hi|hello|hey|dear|hallo|guten (tag|morgen))\b/i.test(t)) hints.push('starts with a greeting');
  if (/(^|\n)\s*(best|best regards|kind regards|regards|cheers|thanks,|many thanks|vg|lg|mfg|owner)[,.!]?\s*(\n\s*\S+)?\s*$/i.test(t)) hints.push('sign-off at the end');
  if (/\u2014/.test(t)) hints.push('em dash');
  if (/!/.test(t)) hints.push('exclamation mark');
  if (/\b(i hope this helps|let me know|happy to|please do not hesitate)\b/i.test(t)) hints.push('stock phrase');
  if (/^\s*#{1,6}\s|^\s*[-*]\s/m.test(t)) hints.push('headings or bullet list');
  return hints;
}
