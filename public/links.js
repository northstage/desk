// Git and Linear links: GitHub, GitLab (any host with "gitlab" in it, plus salsa.debian.org) and Linear.
// Nothing is guessed: a link is a URL found in the card, one a lane pushed in `links`, or one the owner added by hand.
const GL_HOST = /(^|\.)gitlab\.|^salsa\.debian\.org$/i;
export function parseLink(u) {
  let x; try { x = new URL(u); } catch { return null; }
  if (!/^https?:$/.test(x.protocol)) return null;
  const h = x.hostname.toLowerCase(), seg = x.pathname.split('/').filter(Boolean);
  if (h === 'github.com' || h === 'www.github.com') {
    if (seg.length < 2) return null;
    const repo = seg.slice(0, 2).join('/'), n = (seg[2] === 'pull' || seg[2] === 'issues') && /^\d+$/.test(seg[3] || '') ? seg[3] : null;
    return { kind: 'github', url: x.href, short: n ? `#${n}` : seg[1], long: `GitHub ${repo}${n ? ' #' + n : ''}`, key: `github:${repo}${n ? '#' + n : ''}` };
  }
  if (GL_HOST.test(h)) {
    const d = seg.indexOf('-'), path = (d < 0 ? seg : seg.slice(0, d)), kind = d >= 0 ? seg[d + 1] : null, n = /^\d+$/.test(seg[d + 2] || '') ? seg[d + 2] : null;
    if (path.length < 2) return null;
    const repo = path.join('/'), mark = kind === 'merge_requests' ? '!' : '#';
    return { kind: 'gitlab', url: x.href, short: n ? mark + n : path.at(-1), long: `GitLab ${repo}${n ? ' ' + mark + n : ''}`, key: `gitlab:${h}/${repo}${n ? mark + n : ''}` };
  }
  if (h === 'linear.app') {
    const i = seg.indexOf('issue'), id = i >= 0 ? seg[i + 1] : null;
    if (!id || !/^[A-Za-z]+-\d+$/.test(id)) return null;
    return { kind: 'linear', url: x.href, short: id.toUpperCase(), long: `Linear ${id.toUpperCase()}`, key: `linear:${id.toUpperCase()}` };
  }
  return null;
}
const URL_RE = /(?:https?:\/\/|\b(?=(?:www\.)?github\.com\/|[a-z0-9.-]*gitlab\.[a-z.]+\/|salsa\.debian\.org\/|linear\.app\/))[^\s<>"'`)\]]+/gi;
const withScheme = (u) => (/^https?:/i.test(u) ? u : 'https://' + u);
// Precision over recall: only the item's own fields are read, never the conversation (a lane quoting a repo in a reply is not a link of this item), and standing threads only carry pushed or hand links.
export function itemLinks(it) {
  const hand = new Set((it.handLinks || []).map(String));
  const own = it.standing ? [] : [it.question, it.nextAction, it.unblocks, it.title].flatMap((t) => String(t || '').match(URL_RE) || []);
  const urls = [...(it.links || []).map(String), ...hand, it.link, ...own].filter(Boolean);
  const seen = new Set(), out = [];
  for (const u of urls) { const l = parseLink(withScheme(u.replace(/[.,;:!?]+$/, ''))); if (l && !seen.has(l.key)) { seen.add(l.key); out.push({ ...l, hand: hand.has(u) }); } }
  return out;
}
// Simplified brand marks, drawn here (no external files). Icon only; the full name is the tooltip.
const SVG = {
  github: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>',
  gitlab: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 22.2 2.4 14.6 4 9.5 6.4 2.6l2.8 7h5.6l2.8-7 2.4 6.9 1.6 5.1z"/></svg>',
  linear: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path fill="none" stroke="var(--bg)" stroke-width="2" stroke-linecap="round" d="M5.5 14.5 9.5 18.5M5 11l8 8M7.5 7.5 16.5 16.5"/></svg>',
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Icon-only links, meant to sit beside the title. Hand links get a small x in the detail.
export function linkChips(it, { max = 3, hand = false } = {}) {
  const all = itemLinks(it); if (!all.length) return '';
  // two links of the same kind (two GitHub issues) look identical, so those also show their short name: #1 #2
  const same = (k) => all.slice(0, max).filter((x) => x.kind === k).length > 1;
  const a = (l) => `<a class="lk ic k-${l.kind}${same(l.kind) ? ' num' : ''}" data-lk href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="${esc(l.long)}" aria-label="${esc(l.long)}">${SVG[l.kind]}${same(l.kind) ? `<span class="lkn">${esc(l.short)}</span>` : ''}</a>`;
  const one = (l) => (hand && l.hand ? `<span class="lkw">${a(l)}<button class="lkx" data-unlink="${esc(l.url)}" type="button" title="Remove this link" aria-label="Remove link">×</button></span>` : a(l));
  return all.slice(0, max).map(one).join('') + (all.length > max ? `<span class="lk more" title="${esc(all.slice(max).map((l) => l.long).join(', '))}">+${all.length - max}</span>` : '');
}
