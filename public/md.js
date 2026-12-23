// Markdown for lane text: marked (vendored, no build step) with a locked-down renderer.
// Safety does not depend on a DOM: raw HTML is escaped, only http(s)/mailto links and http(s) images survive,
// and images are fetched through desk's own proxy (/api/img) so lanes' URLs never load straight from the phone.
import { Marked } from './vendor/marked.esm.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const okLink = (u) => /^(https?:\/\/|mailto:)/i.test(String(u || '').trim()) || /^\/api\/upload\/[a-f0-9]{20}\.(pdf|csv|txt|md|json)$/.test(String(u || '').trim());
const okImg = (u) => /^https?:\/\//i.test(String(u || '').trim());

const marked = new Marked({
  gfm: true, breaks: true, async: false,
  renderer: {
    html({ text }) { return esc(text); },                       // block and inline raw HTML: shown as text, never executed
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      if (!okLink(href)) return inner;
      const mine = /^\/api\/upload\/[a-f0-9]{20}/.test(href); // a file desk holds: offer the phone's share sheet next to it
      return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''} target="_blank" rel="noopener noreferrer">${inner}</a>${mine ? `<button class="shr" data-share="${esc(href)}" type="button" title="Share this file with another app">⇪ Share</button>` : ''}`;
    },
    image({ href, title, text }) {
      const own = /^\/api\/upload\/[a-f0-9]{20}\.(png|jpg|gif|webp)$/.test(href);
      if (!own && !okImg(href)) return esc(text || '');
      const src = own ? href : `/api/img?u=${encodeURIComponent(href)}`;
      return `<img class="zoomable" src="${esc(thumbSrc(src))}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy" decoding="async" data-full="${esc(src)}">`;
    },
    heading({ tokens, depth }) { const n = Math.min(depth + 2, 6); return `<h${n}>${this.parser.parseInline(tokens)}</h${n}>`; },
    code({ text, lang }) {
      const l = String(lang || '').trim().split(/\s+/)[0].replace(/[^\w+#.-]/g, '').slice(0, 20);
      return `<div class="code"><div class="codehd"><span>${esc(l || 'text')}</span><button class="codecp" data-copycode type="button">copy</button></div><pre><code>${esc(text)}</code></pre></div>`;
    },
  },
});

// A big screenshot in a thread is shown as a smaller copy (900 px wide, made once by the server); tap opens the full file.
// The copy must be at least as wide as the picture is drawn, times the device pixel ratio, or it is upscaled and blurry (#170).
export const thumbWidth = (vw = 0, dpr = 1) => (vw > 0 ? Math.min(1600, Math.max(900, Math.ceil(Math.min(vw, 1200) * Math.max(1, dpr) / 100) * 100)) : 900);
const thumbSrc = (src) => (/^\/api\/upload\/[\w-]+\.png$/.test(src) ? src + '?w=' + thumbWidth(globalThis.innerWidth, globalThis.devicePixelRatio) : src);
const mdCache = new Map(); // the same message is drawn on every poll; parse it once
export function md(src) {
  const key = String(src ?? '');
  const hit = mdCache.get(key); if (hit !== undefined) return hit;
  const out = mdRender(key);
  if (mdCache.size > 600) mdCache.delete(mdCache.keys().next().value);
  mdCache.set(key, out); return out;
}
function mdRender(src) {
  let h = marked.parse(String(src ?? '').replace(/\r\n?/g, '\n'));
  h = h.replace(/<table>/g, '<div class="tbl"><table>').replace(/<\/table>/g, '</table></div>'); // wide tables scroll on their own
  return h.replace(/<input (checked="" )?disabled="" type="checkbox">/g, (_, c) => `<span class="chk ${c ? 'on' : ''}">${c ? '☑' : '☐'}</span>`);
}

// Slack "mrkdwn" preview for drafts: what Slack will show for the characters in the draft. Not Markdown:
// `code`, ```blocks```, *bold*, _italic_, ~strike~, <url|label>, <@UID>, <#CID|name>, > quote. Everything is escaped first.
export function slackMd(src) {
  const inline = (t) => {
    const keep = [];
    let h = esc(t).replace(/`([^`\n]+)`/g, (_, c) => { keep.push(`<code>${c}</code>`); return `\u0000${keep.length - 1}\u0000`; });
    h = h.replace(/&lt;(https?:\/\/[^\s|]+?)(?:\|(.+?))?&gt;/g, (_, u, l) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${l || u}</a>`)
      .replace(/&lt;@([A-Z0-9]+)(?:\|(.+?))?&gt;/g, (_, id, n) => `<span class="smention">@${n || id}</span>`)
      .replace(/&lt;#([A-Z0-9]+)(?:\|(.+?))?&gt;/g, (_, id, n) => `<span class="smention">#${n || id}</span>`)
      .replace(/(^|[\s(>])\*([^*\n]+?)\*(?=$|[\s).,!?:;<])/g, '$1<b>$2</b>')
      .replace(/(^|[\s(>])_([^_\n]+?)_(?=$|[\s).,!?:;<])/g, '$1<i>$2</i>')
      .replace(/(^|[\s(>])~([^~\n]+?)~(?=$|[\s).,!?:;<])/g, '$1<s>$2</s>');
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[+i]);
  };
  const lines = [];
  for (const part of String(src ?? '').split(/(```[\s\S]*?```)/g)) {
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) lines.push(`<pre class="scode">${esc(part.slice(3, -3).replace(/^\n/, '').replace(/\n$/, ''))}</pre>`);
    else lines.push(part.split('\n').map((l) => /^>\s?/.test(l) ? `<span class="squote">${inline(l.replace(/^>\s?/, ''))}</span>` : inline(l)).join('<br>').replace(/^(<br>)+|(<br>)+$/g, ''));
  }
  return `<div class="slackmsg">${lines.filter(Boolean).join('')}</div>`;
}

// Lane messages sometimes arrive as one long block. Without changing the words, break a single long paragraph at sentence ends into
// short paragraphs (about 2 to 3 sentences / 160 characters each) and bold a leading "Label:". Anything with its own line breaks is left alone.
const ABBR = /(?:e\.g|i\.e|vs|etc|approx|incl|no|fig|dr|mr|mrs|st)\.$/i;
// A lane message that proposes something and waits for a Yes ("Proposal ...: <what>. ... only on your Yes") gets an Approve button.
export function proposalOf(text) {
  const t = String(text || '');
  if (!/\b(only on|wait(?:ing)? for|until|on) your (yes|ok|okay|go|approval|say[- ]so)\b|\bsay (yes|go)\b|\bif you (say|give|agree)\b|\bokay to proceed\b/i.test(t)) return null;
  const m = t.match(/(?:^|\n)\W*(?:proposal|plan|proposed)[^:\n]{0,40}:\W*([^\n]{12,400})/i);
  if (!m) return null;
  return m[1].replace(/[*_`]/g, '').replace(/\s*(only )?on your (yes|ok|okay|go)\.?\s*$/i, '').trim().slice(0, 280);
}
export function readable(src) {
  const t = String(src ?? '');
  if (t.length < 260 || /\n/.test(t)) return t;
  const parts = t.trim().split(/(?<=[.!?])\s+(?=[A-Z(`"'\[])/);
  const sentences = []; for (const p of parts) { if (sentences.length && ABBR.test(sentences[sentences.length - 1])) sentences[sentences.length - 1] += ' ' + p; else sentences.push(p); }
  const LABEL = /^([A-Z][^:.!?\n*`]{1,46}):\s+/;
  const paras = []; let cur = [], len = 0;
  const flush = () => { if (cur.length) paras.push(cur.join(' ')); cur = []; len = 0; };
  for (const s of sentences) { if (LABEL.test(s)) flush(); cur.push(s.replace(LABEL, '**$1:** ')); len += s.length; if (cur.length >= 3 || len >= 160) flush(); }
  flush();
  return paras.join('\n\n');
}
