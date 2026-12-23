// A copyable reference to an item, or to one box of it. Plain text: id, title, and a link that opens it in desk.
const LABELS = { why: 'Why it needs you', rec: 'Recommendation', draft: 'Draft', activity: 'Activity', card: 'Card', head: '' };

export function sectionLabel(sec) {
  if (!sec) return '';
  if (sec.startsWith('msg-')) return 'message';
  return LABELS[sec] ?? sec;
}
export function refLink(origin, id, sec = '') {
  return `${origin}/#${encodeURIComponent(id)}${sec && sec !== 'head' ? '/' + encodeURIComponent(sec) : ''}`;
}
export function refText(it, sec, origin) {
  const label = sectionLabel(sec);
  const title = String(it.title || '').replace(/\s+/g, ' ').slice(0, 120);
  return `desk:${it.id}${label ? ' › ' + label : ''} "${title}"\n${refLink(origin, it.id, sec)}`;
}
// "#<id>/<section>" -> { id, sec }. The id may itself contain "/" (Slack links), so the section is only taken when it is a known name.
export function parseRef(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return null;
  const cut = raw.lastIndexOf('/');
  if (cut > 0) {
    const sec = decodeURIComponent(raw.slice(cut + 1));
    if (sec in LABELS || sec.startsWith('msg-')) return { id: decodeURIComponent(raw.slice(0, cut)), sec };
  }
  return { id: decodeURIComponent(raw), sec: '' };
}
