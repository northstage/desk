import { pillHtml as agentPill, panelHtml as agentPanel, agentsForTab } from './agent.js';
import { THEMES as BUILTIN_THEMES, BASE } from './themes.js';
import { themeMode, omarchyToSide } from './palette.mjs';
import { md, slackMd, readable, proposalOf } from './md.js';
import { refText, parseRef } from './ref.js';
import { applyDict, diffFixes } from './dict.js';
import { iconRow } from './topics.js';
import { linkChips } from './links.js';
import { ACTION_KEYS, yesLabel, yesConfirmLabel, slackLint, canDecide } from './keys.js';
import { icon as ico } from './icons.js';
import { compileTech, techOf as techOfRaw } from './tech.js';
import { buildGroups, groupOf, groupCount, groupTarget } from './groups.js';
import { pushRecent, paletteRows, flipTarget } from './recent.js';
const sentence = (t) => t.charAt(0) + t.slice(1).toLowerCase();
const STATUS = { snoozed: 'SNOOZED', needs: 'NEEDS YOU', replied: 'YOU REPLIED', dig: 'DIG DEEPER', waiting: 'WAITING ON OTHERS', solved: 'SOLVED' };
const PRIMARY = ['open', 'needs', 'waiting'];
const FILTERS = [['open', 'Open'], ['needs', 'Needs me'], ['replied', 'I replied'], ['dig', 'Dig deeper'], ['waiting', 'Waiting'], ['snoozed', 'Snoozed'], ['solved', 'Solved'], ['all', 'All']];
const KEYS = [['Shift+M / Shift+V', 'mode (auto, light, dark) and theme; or type theme <name> or mode <name> in the command box'], ['F / Q  (Shift)', 'check for replies: F = this card (every lane if the card is not waiting), Q = every lane and card'], ['P', 'timesheet: ask the time lane to re-read every calendar entry and refresh the proposed and planned hours'], ['T', 'timesheet: open or close the Time panel'], ['i', 'notifications: open or close the panel. Inside: j/k move, y or Enter = Approve / Go / Proceed / Close, n = No / Not yet, d = Dig deeper, o = Open, s = snooze a day (Esc closes)'], ['Ctrl/⌘+J', 'quick switch: the last 12 cards you worked on, type to find any card, 1-9 or Enter opens'], ['g', 'go to a tab: press g, then the tab letter shown in the strip (0 Focus, . All)'], ['`', 'flip back to the card you had before'], ['z', 'focus mode: hide the tabs and the list, only the card (Esc or z leaves)'], ['b', 'hide / show the left sidebar only (desktop)'], ['j / k  or  ↓ / ↑', 'next / previous item'], ['l / h  or  → / ←  or  Tab', 'next / previous tab'], ['L / H  (Shift)', 'move this tab right / left'], ['v', 'move this card to another lane'], ['Home / G', 'first / last item'], ['[ / ]', 'previous / next status filter'],  ['A / O  (Shift)', 'red bar: acknowledge all customer alerts / open the first one'], ['y / n', 'yes / no (Enter sends)'], ['r', 'reply'], ['a', 'ask the lane'], ['p', 'process: lane works on it alone'],
  ['c', 'wrap up: check it is really finished, then close it'], ['u', 'unblock: ask the lane for a way around a wait'], ['N  (Shift)', 'new thread: ask any lane something new'], ['⌘. or Esc', 'cancel / close (⌘. works when Esc exits full screen)'], ['+ / -', 'text size bigger / smaller (desktop)'], ['w', 'keep open / stop keeping open (standing thread)'], ['t', 'ask the lane for a status update'], ['m', 'modify the lane\'s draft, then send'], ['x', 'apply the lane\'s recommendation (asks you to confirm)'], ['d', 'mark dig deeper'], ['s', 'snooze: pick when it comes back'], ['e', 'solved'], ['o', 'open link / lane'], ['f', 'cycle status filter'], ['R', 'refresh: ask the lanes to check Slack and the rest now'], ['/ or Ctrl+K', 'command box'], ['Enter', 'confirm and send'], ['Esc', 'cancel'], ['?', 'this help']];
const KINDS = [['', 'Any kind'], ['dm', 'DMs'], ['mention', 'Mentions'], ['thread', 'Threads']];
window.__desk = { get st() { return st; }, render: () => { render(); renderDetail(); }, toast: (t) => toast(t) }; // read by the headless screenshots
const st = { echo: {}, kind: '', allItems: [], tab: 'focus', filter: 'open', items: [], tabs: [], tabCounts: {}, sources: [], sel: 0, pending: null, dryRun: false, groups: {}, grpOpen: new Set(), causeOpen: new Set() };
// The first customer wall (a locked tab with a company) sits right after All.
const tabList = () => {
  const pin = (st.walls || []).find((w) => w.company)?.id, base = [...st.tabs.filter((t) => t.id === pin), ...st.tabs.filter((t) => t.id !== pin), { id: 'all', label: 'All' }], ord = st.tabOrder || [];
  const focus = { id: 'focus', label: 'Focus' }; // always first, not movable: the landing page
  if (!ord.length) return [focus, ...base];
  const at = (t) => { const i = ord.indexOf(t.id); return i < 0 ? 1e6 + base.indexOf(t) : i; }; // tabs added later go to the end
  return [focus, ...[...base].sort((a, b) => at(a) - at(b))];
};
const cpBtn = (idx, sec) => `<button class="cp" data-cp="${idx}|${sec}" title="Copy a reference to this ${sec ? 'box' : 'item'}">⧉</button>`;
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((ok, no) => { // desk runs on plain HTTP: no async clipboard there
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    try { document.execCommand('copy') ? ok() : no(new Error('copy blocked')); } catch (e) { no(e); } finally { ta.remove(); }
  });
}
const $ = (s) => document.querySelector(s);
// crypto.randomUUID needs a secure context (https/localhost); desk runs on plain http, so build a v4 id from getRandomValues.
const uuid = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));


const SVG = (inner) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  slack: SVG('<rect x="8.6" y="3" width="2.8" height="18" rx="1.4" fill="#36C5F0"/><rect x="14.6" y="3" width="2.8" height="18" rx="1.4" fill="#2EB67D"/><rect x="3" y="8.6" width="18" height="2.8" rx="1.4" fill="#ECB22E"/><rect x="3" y="14.6" width="18" height="2.8" rx="1.4" fill="#E01E5A"/>'),
  email: SVG('<rect x="3" y="5.5" width="18" height="13" rx="2" fill="none" stroke="#9aa7b8" stroke-width="1.8"/><path d="M4 7.5l8 6 8-6" fill="none" stroke="#9aa7b8" stroke-width="1.8"/>'),
  calendar: SVG('<rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="#5aa2ff" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="#5aa2ff" stroke-width="1.8"/>'),
  chatwoot: SVG('<path d="M12 3.5a8.5 8.5 0 1 0 4.2 15.9L21 20l-1.4-4.6A8.5 8.5 0 0 0 12 3.5z" fill="#1f93ff"/><circle cx="8.5" cy="12" r="1.2" fill="#fff"/><circle cx="12" cy="12" r="1.2" fill="#fff"/><circle cx="15.5" cy="12" r="1.2" fill="#fff"/>'),
  issue: SVG('<circle cx="12" cy="12" r="8" fill="none" stroke="#4cc38a" stroke-width="1.8"/><circle cx="12" cy="12" r="2.2" fill="#4cc38a"/>'),
  amux: SVG('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" fill="none" stroke="#a78bfa" stroke-width="1.8"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke="#a78bfa" stroke-width="1.4"/>'),
  broker: SVG('<circle cx="12" cy="12" r="2.2" fill="#f5a65b"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15" fill="none" stroke="#f5a65b" stroke-width="1.6" stroke-linecap="round"/>'),
};
const icon = (src) => `<span class="srcico" title="${esc(src)}">${ICONS[src] || SVG('<circle cx="12" cy="12" r="7" fill="none" stroke="#8b96a5" stroke-width="1.8"/>')}</span>`;

// Titles are plain text from the lanes, but they use `code` and **bold** the way chat does: show that, escaped first so nothing else becomes markup.
const tHtml = (t) => esc(t).replace(/`([^`\n]{1,120})`/g, '<code>$1</code>').replace(/\*\*([^*\n]{1,120})\*\*/g, '<b>$1</b>');
// herdr sessions carry a small terminal glyph before the title
// A herdr session belongs to a project (hc-delta), not to the shared lane acme that carries it.
// Every lane name is a link to that lane's tab: one helper, used wherever a lane is named. A person's name stays plain text.
const laneTabOf = (lane) => (st.wallLanes || {})[lane] || (st.tabs || []).find((t) => (t.lanes || []).includes(lane))?.id || (st.tabs || []).find((t) => t.id === lane)?.id || null;
const laneBtn = (lane, target) => { const tg = target || laneTabOf(lane), nm = esc(lane); return tg ? `<button class="lanelink" type="button" data-golane="${esc(tg)}" title="Open the ${nm} lane">${nm}</button>` : nm; };
const nameOrLane = (it) => (it.person?.name ? esc(it.person.name) : laneBtn(shownLane(it), laneTarget(it)));
// The lane name in a card header takes you to that lane's tab (also from All and Focus). A person's name stays plain text.
const laneTarget = (it) => (it.person?.name || it.source === 'herdr') ? null : (it.tab || it.wall || null);
const laneLink = (it, more = '') => { const tg = laneTarget(it), nm = esc(it.person?.name || shownLane(it)); return tg ? `<button class="who lanelink" type="button" data-golane="${esc(tg)}" title="Open the ${nm} tab">${nm}</button>` : `<span class="who">${nm}</span>`; };
const shownLane = (it) => it.source === 'herdr' ? String(it.id || '').split(':').slice(2).join(':').split('-').slice(0, 2).join('-') || it.lane : it.lane;
const hg = (it) => it.source === 'herdr' ? '<span class="hg" title="herdr terminal session" aria-label="herdr session">&gt;_</span>' : '';
async function api(path, opts) {
  // desk restarts for a few seconds on an update: the proxy answers 502/503/504 before the request reaches desk, so it is safe to try again (sends also carry a msgId, so a repeat is never delivered twice)
  for (let n = 0; ; n++) {
    let r; try { r = await fetch(path, opts && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(opts) }); } catch (e) { if (!opts || opts.msgId) { if (n < 4) { await new Promise((ok) => setTimeout(ok, 1500)); continue; } } throw e; }
    if ([502, 503, 504].includes(r.status) && n < 4) { if (opts) note('Desk is restarting, trying again…'); await new Promise((ok) => setTimeout(ok, 1500)); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || (r.status >= 502 && r.status <= 504 ? 'Desk is restarting, please try again in a few seconds.' : r.status));
    return j;
  }
}
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayLabel = (ts) => { const d = new Date(ts), n = new Date(); const diff = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); return diff === 0 ? 'TODAY' : diff === 1 ? 'YESTERDAY' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }).toUpperCase(); };


// ---- people and companies: avatars, company badges (images come from desk's own proxy, with initials as fallback) ----
const hue = (str) => { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const initials = (n) => { const w = String(n || '?').replace(/\(.*?\)/g, '').trim().split(/[\s._-]+/).filter(Boolean); return ((w[0]?.[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
const tile = (name, cls = '', style = '', img = '') => `<span class="p ${cls}" style="${style}"><span class="ini">${esc(initials(name))}</span>${img}</span>`;
function companyOf(it) {
  const p = it.person || {};
  if (p.company || p.domain) return { name: p.company || '', domain: p.domain || null };
  return it.company || null;
}
function badge(co) {
  if (!co || (!co.name && !co.domain)) return '';
  const img = co.domain && !badLogos.has(co.domain) ? `<img src="/api/favicon?domain=${encodeURIComponent(co.domain)}" alt="" onerror="badLogo(this);this.remove()">` : '';
  return `<span class="co" style="background:hsl(${hue(co.domain || co.name)} 55% 42%)" title="${esc(co.name || co.domain)}"><span class="ini">${esc((co.name || co.domain)[0].toUpperCase())}</span>${img}</span>`;
}
// Customer logos: the favicon desk already fetches, on a light tile so a dark logo stays readable. Initials show if it does not load.
// A logo that failed once is not asked for again in this session.
const badLogos = new Set(); window.badLogo = (img) => { try { badLogos.add(new URL(img.src, location.href).searchParams.get('domain')); } catch { /* ignore */ } };
const logoTile = (domain, cls = '', name = '') => badLogos.has(domain) ? `<span class="logo ${cls} nologo"><span class="ini">${esc((name || domain)[0].toUpperCase())}</span></span>` : `<span class="logo ${cls}"><img src="/api/favicon?domain=${encodeURIComponent(domain)}" alt="" onerror="badLogo(this);this.parentNode.classList.add('nologo');this.remove()"><span class="ini">${esc((name || domain)[0].toUpperCase())}</span></span>`;
// Technology and topic icons: a simple brand glyph drawn as a mask in the registry colour, or one of the drawn icons.
const techOf = (it, max = 3) => techOfRaw(it, st.techReg || [], max);
const techIco = (t, cls = '') => String(t.icon).startsWith('simple:') ? `<span class="tmask ${cls}" role="img" aria-label="${esc(t.name)}" title="${esc(t.name)}" style="--m:url(/tech/${esc(String(t.icon).slice(7))}.svg);color:${esc(t.color || 'currentColor')}"></span>` : `<span style="color:${esc(t.color || 'currentColor')};display:inline-flex" title="${esc(t.name)}">${ico(String(t.icon).slice(5), cls)}</span>`;
const iconTabOf = (it) => st.tabs.find((t) => t.id === it.tab && t.iconOnly && t.domain);
function avatar(it, size = '') {
  const p = it.person || { name: it.lane, lane: true };
  const ic = !p.avatar && iconTabOf(it);
  if (ic) return `<span class="av ${size}">${logoTile(ic.domain, 'big', ic.label)}</span>`;
  const ai = !p.avatar && st.tabs.find((t) => t.id === (it.tab || it.lane) && t.avatarIcon && t.icon); // a tab that is drawn, not a company logo
  if (ai) return `<span class="av ${size}"><span class="p sq aico">${ico(ai.icon)}</span></span>`;
  const tk = p.lane && !p.avatar ? techOf(it, 1)[0] : null; // a lane card shows its technology or topic instead of a letter
  if (tk) return `<span class="av ${size}"><span class="p sq aico tk" title="${esc(tk.name)}">${techIco(tk)}</span></span>`;
  const bg = `background:hsl(${hue(p.name)} 55% 80%)`;
  const img = p.avatar ? `<img src="/api/img?u=${encodeURIComponent(p.avatar)}" alt="" onerror="this.remove()">` : '';
  return `<span class="av ${size}">${tile(p.name, p.lane ? 'sq' : '', bg, img)}${badge(companyOf(it))}</span>`;
}
function msgAvatar(m) {
  const img = m.avatar ? `<img src="/api/img?u=${encodeURIComponent(m.avatar)}" alt="" onerror="this.remove()">` : '';
  return `<span class="av sm">${tile(m.who, '', `background:hsl(${hue(m.who)} 55% 80%)`, img)}</span>`;
}
let lastStable = '', lastTy = '', lastDetailHtml = '', lastListHtml = '', lastView = '', lastSelId = null;
const openSteps = new Set();
// Two settings, both per device: the mode (auto follows the system, light, dark) and the theme (a named palette, each with a light and a dark side).
const THEMES = [...BUILTIN_THEMES]; let omarchy = null; // 'omarchy' joins the list when the server has seen an Omarchy theme
const MODES = ['auto', 'light', 'dark'], MODE_LABEL = { auto: '◐ Auto', light: '☀ Light', dark: '☾ Dark' };
let mode = localStorage.getItem('desk.mode'), theme = localStorage.getItem('desk.theme');
if (['light', 'dark'].includes(theme)) { mode = theme; theme = null; localStorage.setItem('desk.mode', mode); localStorage.removeItem('desk.theme'); } // the old single setting was a mode
if (!MODES.includes(mode)) mode = 'auto';
if (!BUILTIN_THEMES.some((t) => t.id === theme) && theme !== 'omarchy') theme = 'default';
// The Omarchy theme has one mode (Omarchy's own), so it sets the mode and the mode switch is off while it is chosen.
function omarchyCss() {
  const r = omarchy && omarchyToSide(omarchy.colors); if (!r) return '';
  const v = themeMode({ dark: r.side, light: r.side }, BASE[r.mode], r.mode === 'light');
  return `:root[data-theme=omarchy][data-mode]{color-scheme:${r.mode};${Object.entries(v).map(([k, x]) => `${k}:${x};`).join('')}}`;
}
function applyTheme() {
  const root = document.documentElement, om = theme === 'omarchy' && !!omarchy;
  const m = om ? omarchy.mode : mode;
  if (om) { let st = document.getElementById('omarchyTheme'); if (!st) { st = document.createElement('style'); st.id = 'omarchyTheme'; document.head.append(st); } st.textContent = omarchyCss(); }
  if (m === 'auto') delete root.dataset.mode; else root.dataset.mode = m;
  if (theme === 'default' || (theme === 'omarchy' && !omarchy)) delete root.dataset.theme; else root.dataset.theme = theme;
  const b = document.getElementById('theme'); if (b) { b.textContent = om ? `${m === 'light' ? '☀' : '☾'} Set by Omarchy` : MODE_LABEL[mode]; b.disabled = om; }
  const p = document.getElementById('themePick'); if (p) p.textContent = '● ' + (THEMES.find((t) => t.id === theme)?.label || 'Default');
  requestAnimationFrame(() => { const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = getComputedStyle(document.body).backgroundColor; });
}
export function setMode(m) { if (!MODES.includes(m)) return false; mode = m; if (m === 'auto') localStorage.removeItem('desk.mode'); else localStorage.setItem('desk.mode', m); applyTheme(); return true; }
export function setTheme(id) { const t = THEMES.find((x) => x.id === String(id).toLowerCase()); if (!t && String(id).toLowerCase() === 'omarchy') return false; if (!t) return false; theme = t.id; if (theme === 'default') localStorage.removeItem('desk.theme'); else localStorage.setItem('desk.theme', theme); applyTheme(); return true; }
const cycleMode = () => setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
const cycleTheme = () => setTheme(THEMES[(THEMES.findIndex((t) => t.id === theme) + 1) % THEMES.length].id);
// "theme <name>" and "mode <auto|light|dark>" typed in the command box; returns a note, or null when the text is something else.
function themeCommand(text) {
  const m = /^(theme|mode)\s+(\S+)\s*$/i.exec(text); if (!m) return null;
  const v = m[2].toLowerCase(); if (m[1].toLowerCase() === 'mode') return setMode(v) ? `Mode: ${v}` : `Modes: ${MODES.join(', ')}`;
  return setTheme(v) ? `Theme: ${theme}` : `Themes: ${THEMES.map((t) => t.id).join(', ')}`;
}
function themeMenu() {
  const old = document.getElementById('themeMenu'); if (old) { old.remove(); return; }
  const bar = document.getElementById('themePick'), r = bar.getBoundingClientRect(), m = document.createElement('div'); m.id = 'themeMenu'; m.setAttribute('role', 'menu');
  m.style.cssText = `top:${r.bottom + 4}px;right:${Math.max(8, innerWidth - r.right)}px`;
  const dark = mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  m.innerHTML = THEMES.map((t) => { const [bg, ac] = t.sw[dark ? 'dark' : 'light']; return `<button type="button" role="menuitem" data-t="${t.id}"${t.id === theme ? ' class="on"' : ''}><i style="background:${bg};box-shadow:inset 0 0 0 3px ${ac}"></i>${t.label}</button>`; }).join('');
  m.addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) { setTheme(b.dataset.t); m.remove(); } });
  document.body.append(m);
  setTimeout(() => document.addEventListener('click', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
document.getElementById('theme')?.addEventListener('click', cycleMode);
document.getElementById('themePick')?.addEventListener('click', themeMenu);
// The Omarchy desktop theme: asked at start and again whenever the server says it changed.
async function loadOmarchy() {
  try {
    const r = await fetch('/api/theme/omarchy'); if (r.status !== 200) return; omarchy = await r.json(); // 204: no Omarchy theme seen yet
    const side = omarchyToSide(omarchy.colors); if (!side) { omarchy = null; return; }
    const entry = { id: 'omarchy', label: 'Omarchy (follows desktop)', sw: { dark: [side.side.base, side.side.blue], light: [side.side.base, side.side.blue] } };
    const i = THEMES.findIndex((t) => t.id === 'omarchy'); if (i < 0) THEMES.push(entry); else THEMES[i] = entry;
  } catch { /* offline: keep what we have */ }
  applyTheme();
}
loadOmarchy();
applyTheme();
let newestFirst = localStorage.getItem('desk.newestFirst') !== '0'; // the owner's rule: newest on top, older below (the toggle can flip it)
function updateJump() {
  const d = $('#detail'), end = d.querySelector('.chatl'), j = $('#jump'); if (!j) return;
  const r = end?.getBoundingClientRect(), dr = scroller(d).getBoundingClientRect();
  j.hidden = newestFirst || !end || !(r.bottom > dr.bottom + 60) || document.body.dataset.view === 'list' && isPhone();
}
const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60 ? (s % 60) + ' s' : ''); };
const fmtDay = (ts) => new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const ago = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : m < 2880 ? 'yesterday' : new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' }); };

// Share a desk-held file through the phone's share sheet (Web Share API with the file itself). Falls back to the link, then to a download. Nothing is sent by desk: the sheet asks the user.
const shareFiles = new Map();
async function fileFor(url) {
  if (shareFiles.has(url)) return shareFiles.get(url);
  const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('could not load the file');
  const b = await r.blob(), name = url.split('/').pop(), type = b.type || (/\.png$/.test(name) ? 'image/png' : /\.jpe?g$/.test(name) ? 'image/jpeg' : 'application/octet-stream');
  const f = new File([b], name, { type }); shareFiles.set(url, f); return f;
}
async function shareFile(url) {
  try {
    const f = await fileFor(url);
    if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f] }); return 'shared'; }
    if (navigator.share) { await navigator.share({ url: location.origin + url }); return 'link'; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); return 'download';
  } catch (e) { if (e?.name === 'AbortError') return 'cancelled'; throw e; }
}
// Lightbox: every picture of the open card in one swipeable strip (swipe or arrow keys), a counter, and a close button.
function openLightbox(zi) {
  const all = [...(zi.closest('#detail') || document).querySelectorAll('img.zoomable')], start = Math.max(0, all.indexOf(zi));
  const lb = document.createElement('div'); lb.id = 'lightbox';
  lb.innerHTML = `<div class="lbstrip">${all.map((im) => `<div class="lbslide"><img src="${esc(im.dataset.full || im.src)}" alt="${esc(im.alt)}"></div>`).join('')}</div><button class="lbx" type="button" aria-label="Close">✕</button><button class="lbs" type="button" aria-label="Share this picture">⇪ Share</button>${all.length > 1 ? `<button class="lbn p" type="button" aria-label="Previous picture">‹</button><button class="lbn n" type="button" aria-label="Next picture">›</button><span class="lbc"></span>` : ''}`;
  const strip = lb.querySelector('.lbstrip'), cnt = lb.querySelector('.lbc');
  const at = () => Math.round(strip.scrollLeft / strip.clientWidth), go = (i) => strip.scrollTo({ left: Math.max(0, Math.min(all.length - 1, i)) * strip.clientWidth, behavior: 'smooth' });
  const upd = () => { if (cnt) cnt.textContent = `${at() + 1} / ${all.length}`; };
  strip.addEventListener('scroll', upd);
  const own = (im) => { try { const u = new URL(im.dataset.full || im.src, location.href); return u.origin === location.origin && /^\/api\/upload\//.test(u.pathname) ? u.pathname : null; } catch { return null; } };
  if (!all.some(own)) lb.querySelector('.lbs').hidden = true; else all.forEach((im) => { const u = own(im); if (u) fileFor(u).catch(() => {}); }); // loaded ahead, so the share starts inside the tap
  lb.addEventListener('click', (e) => { const sb = e.target.closest('.lbs'); if (sb) { const u = own(all[at()]); if (!u) { note('Only pictures stored in desk can be shared. Copy the link instead.'); return; } shareFile(u).then((how) => { if (how === 'link') note('This phone cannot share the file itself, so the link was shared.'); if (how === 'download') note('Sharing is not available here, so the file was downloaded.'); }).catch((err) => note(err.message)); return; }
    if (e.target.closest('.lbx') || e.target.classList.contains('lbslide') || e.target === lb || e.target === strip) return lb.remove(); if (e.target.closest('.lbn.p')) go(at() - 1); else if (e.target.closest('.lbn.n')) go(at() + 1); });
  lb.tabIndex = -1; lb.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); go(at() - 1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(at() + 1); } });
  document.body.appendChild(lb); strip.scrollLeft = start * strip.clientWidth; upd(); lb.focus();
}
let loadSeq = 0, detailSeq = 0;
// Focus: what needs the owner first (oldest wait on top), then what the AI is working on, then what waits on others, then standing threads.
const RECENT_WORK_MS = 3 * 864e5; // Focus pins what the owner touched in the last 3 days
const isWorking = (it) => !!it.awaiting || it.status === 'replied' || it.status === 'dig';
// The same thread can exist twice on one lane (two "Updates & Cleanup" cards). Focus shows one: the standing one, else the one the owner touched last.
const titleKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).map((w) => w.replace(/s$/, '')).join(' ');
function dedupeThreads(items) {
  const best = new Map(), rank = (x) => (x.standing ? 1e15 : 0) + (x.touched || 0) + (x.ts || 0) / 1e6;
  for (const x of items) { if (x.source === 'amux') continue; const k = `${x.lane}|${titleKey(x.title)}`; if (!best.has(k) || rank(x) > rank(best.get(k))) best.set(k, x); }
  return items.filter((x) => x.source === 'amux' || best.get(`${x.lane}|${titleKey(x.title)}`) === x);
}
// A card whose wrap-up is complete and offered for closing: it only needs an acknowledgement.
const finishedWrap = (x) => !x.standing && x.status !== 'solved' && x.status !== 'snoozed' && !!x.closeOffer && !!x.wrap && x.wrap.total > 0 && x.wrap.ok === x.wrap.total && !x.wrap.bad;
function focusGroups(all) {
  const items = dedupeThreads(all.filter((x) => !x.explainedBy)); // incidents a cause card explains are not separate work
  const live = items.filter((x) => !x.standing && x.status !== 'solved' && x.status !== 'snoozed');
  const g = {
    ready: items.filter((x) => x.ready && x.status !== 'solved' && x.status !== 'snoozed').sort((a, b) => b.ts - a.ts),
    needs: live.filter((x) => !x.ready && x.status === 'needs').sort((a, b) => a.ts - b.ts),
    working: live.filter((x) => !x.ready && x.status !== 'needs' && isWorking(x)).sort((a, b) => b.ts - a.ts),
    waiting: live.filter((x) => !x.ready && x.status === 'waiting' && !isWorking(x)).sort((a, b) => b.ts - a.ts),
    ongoing: items.filter((x) => x.standing && !x.ready).sort((a, b) => Math.max(b.touched || 0, b.ts || 0) - Math.max(a.touched || 0, a.ts || 0)), // the thread worked on last is on top
    closeReady: items.filter((x) => finishedWrap(x)).sort((a, b) => a.ts - b.ts),
    recent: items.filter((x) => x.touched && Date.now() - x.touched < RECENT_WORK_MS && x.status !== 'solved' && x.status !== 'snoozed').sort((a, b) => b.touched - a.touched).slice(0, 6),
  };
  g.n = { ready: g.ready.length, needs: g.needs.length, working: g.working.length, waiting: g.waiting.length }; // totals for the chips, before the Working on cards are taken out of the lists below
  const top = new Set(g.recent.map((x) => x.id)); // a card shows once: in Working on, with its status chip
  g.n.closeReady = g.closeReady.length; g.closeReady = g.closeReady.filter((x) => !top.has(x.id));
  for (const k of ['ready', 'needs', 'working', 'waiting', 'ongoing']) g[k] = g[k].filter((x) => !top.has(x.id) && !g.closeReady.includes(x));
  return g;
}
// Grouping by customer/project (the item's tab, else its lane). Groups are ordered by their oldest member, so the longest wait stays on top.
// Customer work always comes first (the owner, 2026-12-10). Tabs that count as customers; everything else is our own systems.
const isCustTab = (id) => (st.customerTabs || []).includes(id) && !(st.walls || []).some((w) => w.id === id); // paying customers only (a locked tab is not shown here)
const isCust = (it) => isCustTab(it.tab || it.lane);
const custFirst = (arr) => [...arr.filter(isCust), ...arr.filter((x) => !isCust(x))];
const focusBy = () => localStorage.getItem('desk.focusBy') !== 'flat';
const grpKey = (it) => it.tab || it.lane || 'other';
const grpLabel = (k) => st.tabs.find((t) => t.id === k)?.label || k;
function grpSplit(arr) { const m = new Map(); for (const it of custFirst(arr)) { const k = grpKey(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); } return [...m].map(([key, items]) => ({ key, items })); }
const grpFlat = (arr) => focusBy() ? grpSplit(arr).flatMap((x) => x.items) : custFirst(arr);
const focusOrder = (items) => { const g = focusGroups(items); return [...g.recent, ...g.closeReady, ...g.ready, ...grpFlat(g.needs), ...grpFlat(g.working), ...grpFlat(g.waiting), ...g.ongoing]; };
async function load() {
  const seq = ++loadSeq;
  const d = await api(`/api/items?tab=${encodeURIComponent(st.tab)}&status=${st.tab === 'focus' ? 'open' : st.filter}`);
  if (seq !== loadSeq) return; // a newer load already answered: an older, slower reply must not put the old state back
  const keep = st.items[st.sel]?.id;
  st.allItems = d.items;
  d.items = st.kind ? d.items.filter((x) => x.kind === st.kind) : d.items;
  const aw = (x) => (x.alert && !x.alert.acked ? (x.alert.tier === 'P1' ? 2 : 1) : 0);
  d.items.sort((a, b) => (aw(b) - aw(a)) || (!!b.standing - !!a.standing) || ((b.vip && b.status === 'needs') - (a.vip && a.status === 'needs')));
  st.focus = d.focus || null;
  if (st.tab === 'focus') d.items = focusOrder(d.items);
  st.techReg = d.tech ? compileTech(d.tech) : st.techReg || [];
  Object.assign(st, { sweep: d.sweep || null, timeGaps: d.timeGaps || [], tabGroups: d.tabGroups || [], groups: d.groups || {}, lanes: d.lanes || [], time: d.time || [], items: d.items, tabs: d.tabs, owner: d.owner || 'Owner', wallLanes: d.wallLanes || {}, walls: d.walls || [], customerTabs: d.customerTabs || [], tabOrder: d.tabOrder || [], outbox: d.outbox || [], tabCounts: d.tabCounts, nudges: d.nudges || {}, nudgeAuto: !!d.nudgeAuto, sources: d.sources, dryRun: d.dryRun, amux: d.amux });
  const i = d.items.findIndex((x) => x.id === keep);
  st.sel = i >= 0 ? i : Math.min(st.sel, Math.max(0, d.items.length - 1));
  render();
}
const isPhone = () => matchMedia('(max-width:820px)').matches;
// On a phone the settings sheet lives on <body>, so it opens from the card view too, where the list (and its toolbar) is hidden.
const vmenuHome = document.getElementById('vmenu')?.parentElement;
function placeVmenu() { const m = $('#vmenu'); if (!m || !vmenuHome) return; if (isPhone()) { if (m.parentElement !== document.body) document.body.append(m); } else if (m.parentElement !== vmenuHome) { m.style.top = ''; vmenuHome.append(m); } }
matchMedia('(max-width:820px)').addEventListener?.('change', () => { st.menu = ''; render(); });
function setView(v) { document.body.dataset.view = v; if (v === 'list') $('#detail').scrollTop = 0; }
const stamp = (ts) => (new Date(ts).toDateString() === new Date().toDateString() ? fmtTime(ts) : `${new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' })} ${fmtTime(ts)}`);
function openDetail() { if (!isPhone() || document.body.dataset.view === 'detail') return; history.pushState({ v: 'd' }, ''); setView('detail'); $('#detail').scrollTop = 0; }
function closeDetail() { if (document.body.dataset.view !== 'detail') return false; setView('list'); if (history.state?.v === 'd') history.back(); return true; } // show the list first: history.back() alone can do nothing on some phones (the owner could not tap List)
// pull down at the top of the list to refresh (phone)
{
  const ind = document.createElement('div'); ind.id = 'ptr'; $('main').prepend(ind);
  let y0 = null, dy = 0;
  let L = null;
  const watch = (el, view) => {
  el.addEventListener('touchstart', (e) => { L = el; y0 = isPhone() && el.scrollTop <= 0 && document.body.dataset.view === view ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0 || L.scrollTop > 0) { dy = 0; ind.style.height = '0'; return; }
    const h = Math.min(dy * 0.5, 70); ind.style.height = h + 'px'; ind.style.transition = 'none';
    ind.textContent = dy > 120 ? '↻ Release to refresh' : '↓ Pull to refresh'; ind.classList.toggle('ready', dy > 120);
  }, { passive: true });
  const end = () => {
    if (y0 == null) return; const go = dy > 120; y0 = null;
    ind.style.transition = 'height .2s'; ind.style.height = go ? '36px' : '0';
    if (go) { ind.textContent = '↻ Refreshing…'; doRefresh(); setTimeout(() => { ind.style.height = '0'; }, 1500); }
  };
  el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  };
  watch($('#list'), 'list'); watch($('#detail'), 'detail');
}
$('#detail').addEventListener('scroll', updateJump, { passive: true, capture: true });
$('#detail').addEventListener('toggle', (e) => { const d = e.target; if (!d.matches?.('details[data-dk]')) return; const k = $('#detail').dataset.id + '|' + d.dataset.dk; if (d.open) openSteps.add(k); else openSteps.delete(k); }, true);
window.addEventListener('popstate', () => setView('list'));
// iPhone: a tap is lost when the layout moves between finger down and finger up (the keyboard closing, the address bar). The back button therefore acts on the first touch, and drops the keyboard first.
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('#send')) e.preventDefault(); /* keep the keyboard open */ });
document.addEventListener('pointerdown', (e) => { const b = e.target.closest?.('[data-back]'); if (!b || e.button) return; e.preventDefault(); document.activeElement?.blur?.(); closeDetail(); }, true);
setView('list');
// ---- time tracking (read only: the lane pushes the state of its time system) ----
// Refresh proposals: one tap or P asks the time lane(s) to re-read every calendar entry; lane to lane, nothing is booked.
async function refreshProposals(lane) { try { const r = await api('/api/time/refresh', { ...(lane ? { lane } : {}), msgId: uuid() }); note(r.skipped?.length && !r.sent?.length ? 'Already asked a moment ago. The lane is working on it.' : `Asked ${(r.sent || []).join(', ')} to re-read the calendars and refresh the proposals.`); } catch (er) { note(er.message); } }
const fmtH = (n) => (Math.round(n * 100) / 100).toString();
// Planned hours for future days: facts the lane pushed, not booked anywhere.
const plannedRows = (b, date) => (b.planned || []).find((d) => d.date === date)?.rows || [];
const plannedH = (b, date) => plannedRows(b, date).reduce((a, r) => a + r.hours, 0);
const plannedTable = (b, date) => { const rows = plannedRows(b, date); return rows.length ? `<table class="tprop plan"><tr><th>Ticket</th><th>Planned</th><th>h</th></tr>${rows.map((r) => `<tr class="${r.fact ? '' : 'guess'}"><td class="th">${r.ticket ? `<span class="tag">${esc(r.ticket)}</span>` : ''}</td><td>${esc(r.activity)}<div class="muted">${esc(r.evidence)}${r.fact ? '' : ' · a guess'}</div></td><td>${fmtH(r.hours)}</td></tr>`).join('')}</table><p class="muted">Planned, not booked. Nothing here is in the time system yet.</p>` : ''; };
const dayName = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
function timeSummary() {
  const today = new Date().toLocaleDateString('sv-SE'); let booked = 0, target = 0; const gaps = [];
  for (const b of st.time || []) for (const d of b.days) {
    const tg = d.target ?? b.target, wd = new Date(d.date + 'T12:00:00').getDay(), hol = !!b.holidays?.[d.date];
    if (d.date === today) { booked += d.booked; target += hol ? 0 : tg; }
    if (d.date <= today && wd > 0 && wd < 6 && !hol && d.booked < tg - 0.01) gaps.push({ date: d.date, missing: Math.round((tg - d.booked) * 100) / 100, today: d.date === today });
  }
  return { booked, target, gaps, today };
}
function renderTimeGap() { // closed cards of a time-billed tab with no booked time
  const g = $('#timegap'); if (!g) return; const n = (st.timeGaps || []).length; g.hidden = !n;
  if (n) { g.textContent = `⏱ ${n} closed card${n === 1 ? '' : 's'} without booked time`; g.title = st.timeGaps.slice(0, 8).map((x) => x.title).join('\n'); }
}
function renderTimeBar() {
  renderTimeGap();
  const b = $('#timebar'); if (!st.time?.length) { b.hidden = true; return; }
  const s = timeSummary(), full = !s.gaps.length;
  b.hidden = false; b.className = full ? 'ok' : 'warn';
  const miss = s.gaps.reduce((a, g) => a + g.missing, 0), days = s.gaps.length;
  b.title = full ? 'All booked' : s.gaps.map((g) => `${dayName(g.date)}: ${fmtH(g.missing)} h missing`).join('\n');
  b.innerHTML = `⏱ <b>${fmtH(s.booked)}/${fmtH(s.target || st.time[0].target)} h</b>` + (full ? ' · all booked' : ` · ${fmtH(miss)} h missing${days > 1 ? ` (${days} days)` : ''}`) + ' <span>▸</span>'; // one line
}
const isWorkday = (b, iso) => { const wd = new Date(iso + 'T12:00:00').getDay(); return wd > 0 && wd < 6 && !(b.holidays && b.holidays[iso]); };
// The current calendar week, Monday to Friday (plus a weekend day only when the lane booked on it). Days the lane has not sent yet count as 0 booked.
// Planned days after the shown week: listed under the bars so they are not hidden in the month view.
const laterPlan = (b, days) => (b.planned || []).filter((d) => d.date > days[days.length - 1].date).slice(0, 8).map((d) => `<button class="act" data-plater="${d.date}" type="button">${esc(dayName(d.date))} <b class="plh">+${fmtH(d.rows.reduce((a, r) => a + r.hours, 0))}</b></button>`).join(' ');
const gapDays = (b, days) => { const today = new Date().toLocaleDateString('sv-SE'); return days.filter((d) => d.date > today && isWorkday(b, d.date) && !((b.plannedFrom && b.plannedTo && d.date >= b.plannedFrom && d.date <= b.plannedTo) || plannedRows(b, d.date).length)); }; // days the lane has not reported on
const wkPlan = (b, days) => days.reduce((a, d) => a + (d.date > new Date().toLocaleDateString('sv-SE') ? plannedH(b, d.date) : 0), 0);
function weekDays(b) {
  const n = new Date(), mon = new Date(n.getFullYear(), n.getMonth(), n.getDate() - ((n.getDay() + 6) % 7)), out = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i), date = dt.toLocaleDateString('sv-SE'), got = b.days.find((x) => x.date === date);
    if (got) out.push(got); else if (i < 5) out.push({ date, booked: 0, target: isWorkday(b, date) ? b.target : 0 });
  }
  return out;
}
function shortDays(b, month) {
  const today = new Date().toLocaleDateString('sv-SE');
  const since = new Date(Date.now() - 14 * 864e5).toLocaleDateString('sv-SE');
  return b.days.filter((d) => d.date <= today && (month ? d.date.startsWith(month) : d.date >= since) && isWorkday(b, d.date) && d.booked < (d.target ?? b.target) - 0.01).map((d) => d.date);
}
function startFill(lane, only) {
  const b = st.time.find((x) => x.lane === lane); if (!b) return;
  const dates = only ? [only] : shortDays(b, st.timeMode === 'month' ? st.timeMonth : null);
  if (!dates.length) { note('Nothing short: all days are booked.'); return; }
  confirmAct({ a: 'fillTime', lane, dates, it: { id: 'time:' + lane, title: 'timesheet' }, text: true, needText: false, label: `Ask ${lane} to run its timesheet procedure for ${dates.map(dayName).join(', ')} (nothing is booked until you approve the rows)` });
}
const sentHours = (b) => (b.proposed?.rows || []).filter((r) => b.decisions?.[r.key] === 'yes' && b.sentDec?.[r.key] === 'yes').reduce((a, r) => a + r.hours, 0);
function proposedTable(b) {
  const d = b.decisions || {}, sent = b.sentDec || {}, rows = b.proposed.rows, isSent = (r) => d[r.key] && sent[r.key] === d[r.key];
  const pend = (v) => rows.filter((r) => d[r.key] === v && !isSent(r)), yes = pend('yes').length, no = pend('no').length, done = rows.filter(isSent);
  const body = rows.map((r) => `<tr class="pr ${d[r.key] || ''}${isSent(r) ? ' sent' : ''}"><td>${r.ticket ? `<span class="tag">${esc(r.ticket)}</span>` : '—'}</td><td>${esc(r.activity)}<div class="muted evi">${esc(r.evidence)}</div></td><td class="th">${fmtH(r.hours)}${r.unsure ? ' ?' : ''}</td><td class="pbt">${isSent(r) ? `<span class="psent">${d[r.key] === 'yes' ? '✓ sent, booking' : '✕ sent, dropped'}</span>` : `<button class="pb y ${d[r.key] === 'yes' ? 'on' : ''}" data-pdec="${esc(b.lane)}|${r.key}|yes" aria-label="Accept this row" aria-pressed="${d[r.key] === 'yes'}" type="button">✓</button><button class="pb n ${d[r.key] === 'no' ? 'on' : ''}" data-pdec="${esc(b.lane)}|${r.key}|no" aria-label="Reject this row" aria-pressed="${d[r.key] === 'no'}" type="button">✕</button>`}</td></tr>`).join('');
  const hrs = (list) => fmtH(list.reduce((a, r) => a + r.hours, 0));
  const left = rows.filter((r) => !isSent(r)).length;
  return `<table class="tprop"><tr><th>Ticket</th><th>Activity</th><th>h</th><th></th></tr>${body}</table>
    <div class="pacts">${left ? `<button class="act" data-pall="${esc(b.lane)}|yes" type="button">✓ Accept all</button>` : ''}${yes + no ? `<button class="act y" data-psend="${esc(b.lane)}" type="button">Send to ${esc(b.lane)}: ${yes} accepted (${hrs(pend('yes'))} h), ${no} rejected</button>` : ''}${done.length && !yes && !no ? `<span class="muted sentline">Sent to ${esc(b.lane)}${b.decisionsSent ? ' ' + ago(b.decisionsSent) + ' ago' : ''}: ${done.filter((r) => d[r.key] === 'yes').length} to book (${hrs(done.filter((r) => d[r.key] === 'yes'))} h), ${done.filter((r) => d[r.key] === 'no').length} dropped. The booked hours above update when the lane syncs.</span>` : ''}</div>`;
}
function monthPanel(b) {
  const today = new Date().toLocaleDateString('sv-SE');
  if (!st.timeMonth) st.timeMonth = today.slice(0, 7);
  const [Y, M] = st.timeMonth.split('-').map(Number), first = new Date(Y, M - 1, 1), nDays = new Date(Y, M, 0).getDate();
  const byDate = Object.fromEntries(b.days.map((d) => [d.date, d]));
  const lead = (first.getDay() + 6) % 7; let booked = 0, target = 0, fix = 0, monthTarget = 0; const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div class="mc off"></div>');
  for (let d = 1; d <= nDays; d++) {
    const iso = `${Y}-${String(M).padStart(2, '0')}-${String(d).padStart(2, '0')}`, wd = new Date(Y, M - 1, d).getDay(), rec = byDate[iso];
    const hol = b.holidays?.[iso], tg = hol ? 0 : rec?.target ?? (wd === 0 || wd === 6 ? 0 : b.target), past = iso <= today;
    monthTarget += tg;
    let cls = 'fut', txt = '&nbsp;';
    if (hol) { cls = 'hol'; txt = rec?.booked ? fmtH(rec.booked) : '🎉'; }
    else if (tg === 0) cls = 'off';
    else if (!past && plannedH(b, iso)) { cls = 'plan'; txt = '+' + fmtH(plannedH(b, iso)); }
    else if (past) { const bk = rec?.booked || 0; booked += bk; target += tg; txt = fmtH(bk); cls = bk >= tg - 0.01 ? 'full' : bk > 0 ? 'part' : 'miss'; if (cls !== 'full') fix++; }
    cells.push(`<button class="mc ${cls} ${st.timeDay === iso ? 'sel' : ''}" data-tday="${iso}" ${hol ? `title="${esc(hol)}"` : ''} type="button"><small>${d}</small><b>${txt}</b></button>`);
  }
  const sel = st.timeDay && st.timeDay.startsWith(st.timeMonth) ? byDate[st.timeDay] || { date: st.timeDay, booked: 0 } : null;
  const mname = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), short = shortDays(b, st.timeMonth);
  return `<div class="box"><h4>${laneBtn(b.lane)}${b.system ? ' · ' + esc(b.system) : ''}</h4>
    <div class="mnav"><button class="act" data-mnav="-1" type="button">‹</button><b>${mname}</b><button class="act" data-mnav="1" type="button">›</button></div>
    <div class="muted">Booked <b>${fmtH(booked)} h</b> of ${fmtH(target)} h so far · ${fix ? `<b class="bad">${fix} day${fix > 1 ? 's' : ''} to fix</b>` : 'all booked'} · month target ${fmtH(monthTarget)} h · updated ${ago(b.ts)}${sentHours(b) ? ` · <b class="sentpill">${fmtH(sentHours(b))} h sent to ${esc(b.lane)}, not booked yet</b>` : ''}</div>
    <div class="mcal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => `<div class="mh">${n}</div>`).join('')}${cells.join('')}</div>
    <div class="mleg"><span><i class="lg full"></i>complete</span><span><i class="lg part"></i>partly</span><span><i class="lg miss"></i>missing</span><span><i class="lg hol"></i>holiday</span><span><i class="lg off"></i>off / future</span></div>
    ${sel ? `${plannedRows(b, sel.date).length ? `<h4>Planned for ${esc(dayName(sel.date))} <span class="muted">· not booked</span></h4>${plannedTable(b, sel.date)}` : ''}<div class="mday"><b>${esc(dayName(sel.date))}</b> <span class="muted">· ${b.holidays?.[sel.date] ? '🎉 ' + esc(b.holidays[sel.date]) + ' (holiday)' : `${fmtH(sel.booked)} of ${fmtH(sel.target ?? b.target)} h booked`}</span></div><div class="fillrow"><button class="act y" data-fillday="${esc(b.lane)}|${sel.date}" type="button">⏱ Fill this day</button> ` : '<div class="fillrow">'}${short.length ? `<button class="act" data-fill="${esc(b.lane)}" type="button">Fill all short days (${short.length})</button>` : ''}</div>
    ${b.proposed?.rows?.length ? `<h4>Proposed for ${esc(dayName(b.proposed.date))} <span class="muted">· not booked</span></h4>${proposedTable(b)}` : ''}
    ${b.note ? `<p class="muted">${esc(b.note)}</p>` : ''}</div>`;
}
function timePanel() {
  return `<div class="timep"><div class="tphead"><h3>⏱ Time</h3><span class="seg2"><button data-tmode="week" class="${st.timeMode === 'month' ? '' : 'on'}" type="button">Week</button><button data-tmode="month" class="${st.timeMode === 'month' ? 'on' : ''}" type="button">Month</button></span><button class="act" data-closetime type="button">Close</button></div>` + st.time.map((b) => {
    if (st.timeMode === 'month') return monthPanel(b);
    const days = weekDays(b), tot = days.reduce((a, d) => a + d.booked, 0), tgt = days.reduce((a, d) => a + (d.target ?? b.target), 0);
    const today = new Date().toLocaleDateString('sv-SE');
    return `<div class="box"><h4>${laneBtn(b.lane)}${b.system ? ' · ' + esc(b.system) : ''}</h4><div class="muted">Booked ${fmtH(tot)}${wkPlan(b, days) ? ` + <b class="plh">planned ${fmtH(wkPlan(b, days))}</b>` : ''} of ${fmtH(tgt)} h this week (${esc(dayName(days[0].date))} to ${esc(dayName(days[days.length - 1].date))}) · updated ${ago(b.ts)}</div><div class="fillrow"><button class="act" data-tprefresh="${esc(b.lane)}" type="button" title="Ask the lane to re-read every calendar entry and refresh the proposals (P)">⟳ Refresh proposals <kbd>P</kbd></button>${b.refreshTs ? ` <span class="muted">asked ${ago(b.refreshTs)}</span>` : ''}</div>${shortDays(b).length ? `<div class="fillrow"><button class="act y" data-fill="${esc(b.lane)}" type="button">⏱ Fill timesheet <span class="muted">${shortDays(b).length} day${shortDays(b).length > 1 ? 's' : ''} short</span></button></div>` : ''}
      <div class="tdays">${days.map((d) => { const tg = d.target ?? b.target, pct = Math.min(100, tg ? (d.booked / tg) * 100 : 0), cls = d.booked >= tg - 0.01 ? 'full' : d.date > today ? 'future' : d.booked > 0 ? 'part' : 'miss'; const pl = d.date > today ? plannedH(b, d.date) : 0, ppct = Math.min(100 - pct, tg ? (pl / tg) * 100 : 0); return `<div class="td ${cls} ${d.date === today ? 'today' : ''} ${st.timeDay === d.date ? 'seld' : ''}" data-tday="${d.date}"><div class="bar"><div class="fill" style="height:${pct}%"></div>${pl ? `<div class="planbar" style="height:${ppct}%;bottom:${pct}%"></div>` : ''}</div><small>${esc(new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' }))}</small><b>${fmtH(d.booked)}${pl ? `<span class="plh"> +${fmtH(pl)}</span>` : ''}</b></div>`; }).join('')}</div>${gapDays(b, days).length ? `<div class="later gap" data-tgap>Not reported by the lane yet: ${gapDays(b, days).map((d) => esc(dayName(d.date))).join(', ')}. Press <kbd>P</kbd> to ask.</div>` : ''}${laterPlan(b, days) ? `<div class="later muted">Planned later, not booked: ${laterPlan(b, days)}</div>` : ''}${st.timeDay && days.some((d) => d.date === st.timeDay) && plannedRows(b, st.timeDay).length ? `<h4>Planned for ${esc(dayName(st.timeDay))} <span class="muted">· not booked</span></h4>${plannedTable(b, st.timeDay)}` : ''}
      ${b.proposed?.rows?.length ? `<h4>Proposed for ${esc(dayName(b.proposed.date))} <span class="muted">· from the lane's evidence, not booked</span></h4>${proposedTable(b)}<div class="tot">Total proposed <b>${fmtH(b.proposed.rows.reduce((a, r) => a + r.hours, 0))} h</b></div><p class="muted">Accept or reject each row, then send it to the lane. It books only the accepted ones; desk books nothing.</p>` : '<p class="muted">Nothing proposed right now.</p>'}
      ${b.note ? `<p class="muted">${esc(b.note)}</p>` : ''}</div>`;
  }).join('') + '</div>';
}
// A cause card and the incidents it explains: one summary, not counted as needs-you.
function causeBox(it) {
  const v = it.explainsView, open = st.causeOpen.has(it.id);
  const kinds = v.kinds.slice(0, 5).map((k) => `<div class="gjob"><span>${esc(k.name)}</span><b>${k.n}</b></div>`).join('');
  return `<div class="cbox ${open ? 'open' : ''}"><div class="ctag">EXPLAINS ${v.n} INCIDENT${v.n === 1 ? '' : 'S'} · not counted as “needs you”</div>${kinds}
    <div class="gbtns"><button class="mbtn" data-wrecheck="${esc(it.lane)}" type="button" ${st.recheck_busy ? 'disabled' : ''}>↻ Recheck all</button><button class="mbtn" data-ctoggle="${esc(it.id)}" type="button">${open ? 'Hide' : 'Show'} ${v.n}</button><button class="mbtn" data-cunlink="${esc(it.id)}" type="button">Remove link</button></div></div>`;
}
// One group of related incidents: what they have in common, and actions for all of them at once.
function groupRow(g, open) {
  const span = fmtTime(g.from) === fmtTime(g.to) ? fmtTime(g.from) : `${fmtTime(g.from)} to ${fmtTime(g.to)}`;
  const chips = g.customers.slice(0, 6).map((c) => `<span class="gchip">${esc(c.name)}${c.n > 1 ? ' ' + c.n : ''}</span>`).join('') + (g.customers.length > 6 ? `<span class="gchip">+${g.customers.length - 6}</span>` : '');
  const jobs = g.jobs.slice(0, 4).map((j) => `<div class="gjob"><span>${esc(j.name)}</span><b>${j.n}</b></div>`).join('');
  return `<div class="grp ${open ? 'open' : ''}" data-g="${esc(g.id)}"><div class="gtop"><b class="gpill">${g.size}</b><div class="gt"><div class="gtitle">${esc(g.kind)}: ${g.size} incidents</div><div class="gsub">${laneBtn(g.lane)} · started ${span} · probably one cause</div></div></div>
    ${chips ? `<div class="gchips">${chips}</div>` : ''}${jobs}
    <div class="gbtns"><button class="mbtn" data-wrecheck="${esc(g.lane)}" type="button" ${st.recheck_busy ? 'disabled' : ''}>↻ Recheck all ${g.size}</button><button class="mbtn" data-gask="${esc(g.id)}" type="button">Ask ${esc(g.lane)}</button><button class="mbtn" data-gsolve="${esc(g.id)}" type="button">Solved all</button><button class="mbtn" data-gtoggle="${esc(g.id)}" type="button">${open ? 'Hide' : 'Show'} ${g.size}</button></div></div>`;
}
async function groupSolve(g) {
  if (!confirm(`Mark all ${g.size} incidents as solved?`)) return;
  let ok = 0;
  for (const id of g.members) { try { await api(`/api/items/${encodeURIComponent(id)}/action`, { action: 'solved', note: 'Solved as part of a group of related incidents' }); ok++; } catch { /* keep going */ } }
  note(`${ok} of ${g.size} marked solved`); await load();
}
function groupAsk(g) { // fills the box; nothing is sent until Enter
  const c = $('#cmd'); c.value = `to ${g.lane}: ${g.size} incidents (${g.kind}) started between ${fmtTime(g.from)} and ${fmtTime(g.to)}. Is this one cause? `;
  autoGrow(); c.focus(); c.setSelectionRange(c.value.length, c.value.length);
}
const itemRow = (it, i) => {
  const co = companyOf(it);
  return `<div class="item s-${it.status} ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}
      <div class="ibody">${alertChip(it)}<div class="stl"><span class="st s-${it.status}">${it.sending ? 'Sending…' : it.status === 'snoozed' ? 'Snoozed until ' + fmtDay(it.snoozedUntil) : (it.backlog ? 'Backlog' : sentence(STATUS[it.status]))}</span><span class="stx">${it.standing ? '<span class="pin" title="Standing thread: stays open">📌</span>' : ''}${it.wrap ? `<span class="wc ${it.wrap.bad ? 'bad' : it.wrap.ok === it.wrap.total ? 'done' : ''}" title="Wrap-up check">${it.wrap.bad ? '✗' : '✓'}${it.wrap.ok}/${it.wrap.total}</span>` : ''}${iconRow(it)}</span></div><div class="title">${hg(it)}${tHtml(it.title)}${linkChips(it, { max: 2 }) ? `<span class="tlk">${linkChips(it, { max: 2 })}</span>` : ''}</div>${it.standing && it.purpose ? `<div class="purpose">${esc(it.purpose)}</div>` : ''}<div class="sub"><b>${nameOrLane(it)}</b>${co?.name ? `<span>· ${esc(co.name)}</span>` : ''}${it.topic ? `<span class="topic">${esc(it.topic)}</span>` : ''}${agentChip(it)}${it.status === 'waiting' && it.blockedOn?.who ? `<span class="wchip" title="Not on you">⏳ ${esc(it.blockedOn.who)}${it.blockedOn.since ? ' · ' + waited(it.blockedOn.since) : ''}</span>` : ''}${it.draft && !it.draftDone && it.status !== 'solved' ? '<span class="dflag" title="A lane left a draft for you to send or edit">✎ draft</span>' : ''}${icon(it.source)}${it.source === 'amux' ? `<span class="muted">${esc(it.id)}${it.person?.assignedTo ? ' · card on ' + esc(it.person.assignedTo) : ''}</span>` : ''}${it.resurfaced ? `<span class="back">${it.wokeBy === 'update' ? '↩ new activity while parked' : '↩ back from snooze'}</span>` : ''}${it.foldedCount ? `<span>· ${it.foldedCount} sibling cards folded</span>` : ''}<span class="age">${ago(it.ts)}</span>${cpBtn(i, '')}</div></div></div>`;
};
// Two icons on every open row: check again and dig deeper, sent at once without opening the card.
// Focus page: one top-down list. Needs you first, what the AI is working on, then what waits on others. Walled tabs show a count only.
const STALLED_MS = 15 * 60000;
// Check all: run the review, then close what the owner ticked (one confirm for the batch).
async function runCheck() {
  st.check = { loading: true }; render();
  try { const d = await api('/api/check'); st.check = { ...d, ticked: new Set(d.strong.map((r) => r.id)), confirm: false }; }
  catch (e) { st.check = null; note(e.message); }
  render();
}
async function runCleanup() {
  st.check = { loading: true }; render();
  try { const d = await api('/api/cleanup', {}); st.check = { ...d, ticked: new Set(), confirm: false }; note(d.closedNow.length ? `Clean-up closed ${d.closedNow.length}.` : 'Clean-up: nothing was strong enough to close by itself.'); }
  catch (e) { st.check = null; note(e.message); }
  await load();
}
async function reopenItem(id) {
  try { await api(`/api/items/${encodeURIComponent(id)}/action`, { action: 'reopen' }); note('Reopened.'); const d = await api('/api/check'); st.check = { ...d, ticked: new Set(), confirm: false }; } catch (e) { note(e.message); }
  await load();
}
async function closeChecked() {
  const c = st.check; if (!c?.ticked.size) return;
  if (!c.confirm) { c.confirm = true; render(); return; }
  const ids = [...c.ticked], all = [...c.strong, ...c.likely, ...c.weak]; let ok = 0;
  for (const id of ids) {
    const r = all.find((x) => x.id === id);
    try { await api(`/api/items/${encodeURIComponent(id)}/action`, { action: 'solved', note: `Closed by desk's check of all open items: ${r?.reason || 'looked finished'}. If this is wrong, say so here.` }); ok++; } catch (e) { note(`${id}: ${e.message}`); }
  }
  st.check = null; note(`Closed ${ok} of ${ids.length}.`); await load();
}
document.addEventListener('change', (e) => { const lane = e.target.dataset?.rclane; if (lane && st.recheck?.on) { e.target.checked ? st.recheck.on.add(lane) : st.recheck.on.delete(lane); st.recheck.confirm = false; render(); return; } const id = e.target.dataset?.chk; if (!id || !st.check) return; e.target.checked ? st.check.ticked.add(id) : st.check.ticked.delete(id); st.check.confirm = false; render(); });
// Check all: a local review of every open item. Strong evidence is pre-ticked, the rest is not. Nothing closes without the confirm.
function checkPanel() {
  const c = st.check; if (!c) return '';
  if (c.loading) return '<section class="fsec fcheck"><p class="fempty">Checking all open items…</p></section>';
  const grp = (key, title, hint) => c[key].length ? `<h3 class="fgrp"><span>${title}</span><b>${c[key].length}</b></h3><p class="fhint">${hint}</p>` + c[key].map((r) => `<label class="crow ${key}"><input type="checkbox" data-chk="${esc(r.id)}" ${c.ticked.has(r.id) ? 'checked' : ''}><span><b>${tHtml(r.title)}</b><small>${esc(grpLabel(r.tab || r.lane))} · ${esc(r.reason)}</small></span></label>`).join('') : '';
  const rec = (arr, title, hint) => arr?.length ? `<h3 class="fgrp"><span>${title}</span><b>${arr.length}</b></h3><p class="fhint">${hint}</p>` + arr.map((r) => `<div class="crow done"><span><b>${tHtml(r.title)}</b><small>${esc(grpLabel(r.tab || r.lane))} · ${esc(r.reason)}</small></span><button class="act" data-reopen="${esc(r.id)}" type="button">Reopen</button></div>`).join('') : '';
  const undo = rec(c.closedNow, 'Closed just now', 'The clean-up closed these because the evidence was strong. Reopen undoes it.') + rec((c.recent || []).filter((r) => !c.closedNow?.some((x) => x.id === r.id)), 'Closed by clean-up, last 7 days', 'Reopen puts it back where it was and tells the lane.');
  const n = c.ticked.size, total = c.strong.length + c.likely.length + c.weak.length;
  return `<section class="fsec fcheck"><h2 class="fh"><b>Check all</b><span>${c.checked} open items checked · ${total} suggested</span></h2>` +
    undo +
    (total ? grp('strong', 'Strong: finished', 'Pre-ticked. Every wrap-up point is checked or the lane offers to close.') + grp('likely', 'Likely: the lane says done', 'Not ticked. Read the last message first.') + grp('weak', 'Maybe: no news for a long time', 'Not ticked. Stale only, nothing proves it is finished.') : '<p class="fempty">Nothing looks finished. Everything open still has a reason to be open.</p>') +
    `<div class="fcact">${total ? `<button class="act big y" data-chkclose type="button" ${n ? '' : 'disabled'}>${c.confirm ? `Really close ${n}? Confirm` : `Close ${n} ticked`}</button>` : ''}<button class="act" data-chkx type="button">Done</button></div><p class="fhint">Nothing closes until you confirm. Each close tells the lane in the thread.</p></section>`;
}
// Recheck all: the exact message for every lane is shown first; one confirm sends them all.
function recheckPanel() {
  const r = st.recheck; if (!r) return '';
  if (r.loading) return '<section class="fsec fcheck"><p class="fempty">Preparing the messages…</p></section>';
  if (r.result) return `<section class="fsec fcheck"><h2 class="fh"><b>${r.kind === 'fix' ? 'Fix gaps for all' : 'Recheck all'}</b><span>sent</span></h2><p>Sent ${r.result.sent.length} message${r.result.sent.length === 1 ? '' : 's'}: ${esc(r.result.sent.map((x) => x.lane + ' (' + x.count + ')').join(', ') || 'none')}.</p>${r.result.failed.length ? `<p class="fstall">Not delivered: ${esc(r.result.failed.map((x) => x.lane + ': ' + x.error).join('; '))}</p>` : ''}<p class="fhint">${r.kind === 'fix' ? 'Each lane investigates and answers with options and a recommendation. They show up as option cards for you to approve.' : 'Answers arrive as each lane works through its list. Then Check all or Clean up picks up what is finished.'}</p><div class="fcact"><button class="act" data-rcx type="button">Done</button></div></section>`;
  const p = r.plan, n = p.lanes.filter((l) => r.on.has(l.lane)).length, items = p.lanes.filter((l) => r.on.has(l.lane)).reduce((a, l) => a + l.count, 0);
  const rd = p.round.asked ? `<div class="crow done"><span><b>Last round: ${p.round.answered} of ${p.round.asked} answered</b><small>${p.round.ready} ready to close · ${p.round.crosses} with a cross</small></span></div>` : '';
  return `<section class="fsec fcheck"><h2 class="fh"><b>${r.kind === 'fix' ? 'Fix gaps for all' : 'Recheck all'}</b><span>preview, nothing sent yet</span></h2>${rd}` +
    (p.lanes.length ? `<p class="fhint">${p.lanes.length} lanes, ${p.total} items. At most 10 per lane per round. Skipped: ${p.skipped.decision} waiting for your decision, ${p.skipped.recent} asked in the last 6 hours${p.skipped.unreachable ? `, ${p.skipped.unreachable} on lanes that cannot be messaged` : ''}, standing threads and locked tabs.</p>` +
      p.lanes.map((l) => `<div class="rclane"><label class="crow"><input type="checkbox" data-rclane="${esc(l.lane)}" ${r.on.has(l.lane) ? 'checked' : ''}><span><b>${esc(l.lane)}</b><small>${l.count} item${l.count === 1 ? '' : 's'}${l.of > l.count ? ` of ${l.of}` : ''}: ${esc(l.items.slice(0, 3).map((x) => x.title).join(' · ').slice(0, 110))}</small></span></label><button class="act" data-rctext="${esc(l.lane)}" type="button" aria-expanded="${r.open.has(l.lane)}">${r.open.has(l.lane) ? 'Hide text' : 'Show text'}</button>${r.open.has(l.lane) ? `<pre class="rctext" tabindex="0">${esc(l.text)}</pre>` : ''}</div>`).join('') +
      `<div class="fcact"><button class="act big y" data-rcsend type="button" ${n ? '' : 'disabled'}>${r.confirm ? `Really send ${n}? Confirm` : `Send ${n} message${n === 1 ? '' : 's'} (${items} items)`}</button><button class="act" data-rcx type="button">Cancel</button></div><p class="fhint">Each lane gets the text shown under Show text. Outward messages stay drafts for you.</p>` : '<p class="fempty">Nothing to recheck: every open item was asked recently or is waiting for you.</p><div class="fcact"><button class="act" data-rcx type="button">Done</button></div>') + '</section>';
}
async function openRecheck(kind = 'recheck') {
  st.recheck = { loading: true }; render();
  try { const plan = await api(kind === 'fix' ? '/api/fixgaps' : '/api/recheck'); st.recheck = { kind, plan, on: new Set(plan.lanes.map((l) => l.lane)), open: new Set(), confirm: false }; } catch (e) { st.recheck = null; note(e.message); }
  render();
}
async function sendRecheck() {
  const r = st.recheck; if (!r?.plan) return; const lanes = r.plan.lanes.filter((l) => r.on.has(l.lane)).map((l) => l.lane); if (!lanes.length) return;
  if (!r.confirm) { r.confirm = true; render(); return; }
  st.recheck = { loading: true }; render();
  try { st.recheck = { kind: r.kind, result: await api(r.kind === 'fix' ? '/api/fixgaps' : '/api/recheck', { lanes }) }; } catch (e) { st.recheck = null; note(e.message); }
  await load();
}
function agoMs(ms) { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; }
function receiptText(o) {
  const tail = o.answered ? ` · answered ${new Date(o.answered).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ' · no reply yet';
  if (o.via !== 'broker') return ' · via amux' + tail;
  if (!o.seq) return ' · via broker · delivered to its inbox' + tail; // sent before desk kept receipts
  const r = o.receipt, hm = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (r?.acked) return ` · via broker · ✓ read${r.ackedAt ? ' ' + hm(r.ackedAt) : ''}${tail}`;
  return ` · via broker · stored${r?.socketAt ? ', delivered to its socket ' + hm(r.socketAt) : ''} · not read yet${o.answered ? tail : ''}`;
}
function peerLine(o) {
  const p = o.peer; if (!p) return '';
  if (p.online) return `<div class="peer on">● ${laneBtn(o.lane)} is online now${p.activity ? ': ' + esc(p.activity.status + (p.activity.task ? ', ' + p.activity.task : '')) : ''}. It reads this on its next poll.</div>`;
  return `<div class="peer off">○ ${laneBtn(o.lane)} is offline${p.lastSeen ? ', last seen ' + agoMs(p.lastSeen) : ''}${p.activity ? ' (' + esc(p.activity.status) + ')' : ''}. ${o.wakeable ? 'A wake hook is set: the broker asked something to start it.' : 'No wake hook is set, so it reads this when someone opens a session.'}</div>`;
}
function focusHtml() {
  const g = focusGroups(st.items), at = (it) => st.items.indexOf(it), now = Date.now();
  const sess = (st.focus?.working || []).filter((w) => !g.working.some((it) => (it.awaitingInfo?.lane || it.awaiting || it.lane) === w.lane));
  const nWork = g.working.length + sess.length, wall = (id, label) => st.tabCounts[id] ? `<span class="fwall">${label} · ${st.tabCounts[id]} need${st.tabCounts[id] === 1 ? 's' : ''} you</span>` : '';
  const sec = (cls, title, note, body) => `<section class="fsec ${cls}"><h2 class="fh"><b>${title}</b><span>${note}</span></h2>${body}</section>`;
  const needRow = (it) => { const i = at(it); return `<div class="item frow s-needs ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}<div class="ibody"><div class="title">${hg(it)}${tHtml(it.title)}</div><div class="sub"><b>${nameOrLane(it)}</b>${it.draft && !it.draftDone ? '<span class="dflag">✎ draft</span>' : ''}${it.options?.list?.length && it.options.done == null ? '<span class="topic">options to pick</span>' : ''}${it.proposal ? '<span class="topic">proposal</span>' : ''}<span class="fidle">waiting for you ${ago(it.ts)}</span></div></div></div>`; };
  const workRow = (it) => { const i = at(it), inf = it.awaitingInfo || {}, stale = inf.since && now - (inf.steps?.at(-1)?.ts || inf.since) > STALLED_MS;
    return `<div class="item frow s-replied ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}<div class="ibody"><div class="title">${hg(it)}${tHtml(it.title)}</div><div class="sub"><b>${esc(it.awaiting || it.lane)}</b><span>${inf.since ? 'running ' + ago(inf.since) : 'you replied ' + ago(it.ts)}</span>${stale ? '<span class="fstall">⚠ no news for ' + ago(inf.since) + ': stalled?</span>' : ''}</div>${inf.activity ? `<div class="flive"><span class="dots"><i></i><i></i><i></i></span> ${esc(inf.activity)}</div>` : ''}</div></div>`; };
  const sessRow = (w) => { const quiet = w.since && now - w.since > STALLED_MS; return `<div class="item frow s-replied"><span class="av"><span class="p">${esc(w.lane[0].toUpperCase())}</span></span><div class="ibody"><div class="title">${laneBtn(w.lane)} is working</div><div class="sub"><span>last activity ${w.since ? ago(w.since) + ' ago' : 'unknown'}</span>${quiet ? '<span class="fstall">⚠ quiet for a while: stalled?</span>' : ''}</div></div></div>`; };
  const recentRow = (it) => { const i = at(it), chip = it.status === 'needs' ? ['needs you', 'n'] : isWorking(it) ? ['AI working', 'w'] : ['waiting', 'o']; return `<div class="item frow frecent ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}<div class="ibody"><div class="title">${hg(it)}${tHtml(it.title)}</div><div class="sub"><b>${nameOrLane(it)}</b><span class="rchip ${chip[1]}">${chip[0]}</span>${agentChip(it)}<span class="age">worked on ${ago(it.touched)}</span></div></div></div>`; };
  const readyRow = (it) => { const i = at(it); return `<div class="item frow frecent ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}<div class="ibody"><div class="title">${hg(it)}${tHtml(it.title)}</div><div class="sub"><b>${nameOrLane(it)}</b><span class="rchip w">ready to check</span>${agentChip(it)}<span class="age">${ago(it.ts)}</span></div><div class="muted">${esc(it.ready)}</div></div></div>`; };
  const waitRow = (it) => { const i = at(it); return `<div class="item frow s-waiting ${i === st.sel ? 'sel' : ''}" data-i="${i}">${avatar(it)}<div class="ibody"><div class="title">${hg(it)}${tHtml(it.title)}</div><div class="sub">${it.blockedOn?.who ? `<span class="wchip">⏳ ${esc(it.blockedOn.who)}${it.blockedOn.since ? ' · ' + waited(it.blockedOn.since) : ''}</span>` : `<b>${nameOrLane(it)}</b>`}<span class="age">${ago(it.ts)}</span></div></div></div>`; };
  const grouped = (arr, fn, key) => grpSplit(arr).map((x) => `<h3 class="fgrp"><span>${esc(grpLabel(x.key))}${isCustTab(x.key) ? ' <small class="fcust">customer</small>' : ''}</span><b>${x.items.length}</b></h3>` + shown(x.items, fn, 3, key + ':' + x.key)).join('');
  const list = (arr, fn, n, key) => focusBy() ? grouped(arr, fn, key) : shown(arr, fn, n, key);
  const shown = (arr, fn, n, key) => { arr = focusBy() ? arr : custFirst(arr); const open = st.focusOpen?.[key]; return arr.slice(0, open ? arr.length : n).map(fn).join('') + (arr.length > n ? `<button class="fmore" data-fmore="${key}" type="button">${open ? 'Show fewer' : `＋ ${arr.length - n} more`}</button>` : ''); };
  const empty = (t) => `<p class="fempty">${t}</p>`;
  return `<div class="fbar"><div class="fpill fcnt" role="status" aria-label="Summary">${g.n.ready ? `<button class="fp r" data-fgo="fready" type="button"><i></i>${g.n.ready} to check</button>` : ''}<button class="fp n" data-fgo="fneeds" type="button"><i></i>${g.n.needs} need${g.n.needs === 1 ? 's' : ''} you</button><button class="fp w" data-fgo="fwork" type="button"><i></i>${g.n.working + sess.length} AI working</button><button class="fp o" data-fgo="fwait" type="button">${g.n.waiting} waiting</button><button class="fp d" data-fgo="done" type="button"><i></i>${st.focus?.done ?? 0} done</button><button class="ftools" data-ftools type="button" aria-haspopup="true" aria-expanded="false">⋯ Tools</button></div><div class="fpill fact"><button class="fchk fmob" data-recent type="button">⟲ Recent cards</button><button class="fchk" data-cleanup type="button">🧹 Clean up</button><button class="fchk" data-recheck type="button">↻ Recheck all</button><button class="fchk" data-fixgaps type="button">🛠 Fix gaps</button><button class="fchk" data-check type="button">✔ Check all${st.focus?.closable ? ` · ${st.focus.closable} can close` : ''}</button><button class="fby" data-fby type="button" aria-pressed="${focusBy()}">${focusBy() ? '☰ By customer' : '☰ Flat'}</button></div></div>` +
    recheckPanel() + checkPanel() +
    (g.recent.length ? sec('fnow', 'Working on', 'what you touched last · tap to switch', g.recent.map(recentRow).join('')) : '') +
    (g.closeReady.length ? sec('fclose', `Ready to close (${g.closeReady.length})`, 'wrap-up is done · untick what stays open', closeReadyBox(g.closeReady, at)) : '') +
    (g.ready.length ? sec('fready', 'Ready to check', 'the lane answered or finished · open it to clear it', g.ready.map(readyRow).join('')) : '') +
    sec('fneeds', 'Do these first', g.needs.length ? 'the AI is idle until you do · longest wait first' : '', g.needs.length ? list(g.needs, needRow, 12, 'needs') : empty(g.n.needs ? 'The ones that need you are in Working on above.' : 'Nothing needs you. The AI keeps going.')) +
    sec('fwork', 'AI is working', nWork ? 'live' : '', nWork ? list(g.working, workRow, 4, 'work') + sess.map(sessRow).join('') : empty('No lane is working right now.')) +
    (g.waiting.length ? sec('fwait', 'Waiting on others', 'not on you', list(g.waiting, waitRow, 3, 'wait')) : '') +
    (g.ongoing.length ? sec('fongo', 'Ongoing', 'standing threads', g.ongoing.map(waitRow).join('')) : '') +
    ((st.walls || []).some((w) => wall(w.id, w.label)) ? sec('fwalls', 'Locked tabs', 'count only', `<div class="fwalls">${(st.walls || []).map((w) => wall(w.id, w.label)).join('')}</div>`) : '');
}
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
// Every card is fixed to one dedicated subagent: solid when the lane confirmed it, outlined while it is only assigned.
const agentChip = (it) => it.agent ? `<span class="agent ${it.agent.confirmed ? 'on' : ''}" title="${it.agent.confirmed ? 'The lane confirmed this card runs in its own subagent' : 'Assigned: the lane has not confirmed its subagent yet'}">🤖 ${esc(it.agent.name)}${it.agent.confirmed ? '' : ' · assigned'}</span>` : '';
const alertChip = (it) => { const a = it.alert; if (!a) return ''; const m = Math.round((a.dueAt - Date.now()) / 60000); return `<div class="achip ${a.tier} ${a.acked ? 'ack' : ''}"><b>CUSTOMER · ${a.tier}</b> ${it.source === 'monitor' ? `open for ${fmtDur(Date.now() - it.ts)}` : a.breached ? `SLA breached ${-m} min ago` : `reply due in ${m} min`}${a.acked ? ' · acknowledged' : ''}</div>`; };
function alertBar() {
  const hot = st.allItems.filter((x) => x.alert && x.alert.tier === 'P1' && !x.alert.acked), el = $('#alertbar');
  if (!hot.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<span class="pulse"></span><div><b>${hot.length} customer item${hot.length > 1 ? 's' : ''} need${hot.length > 1 ? '' : 's'} you now.</b> ${hot.slice(0, 2).map((x) => esc((x.company?.name || x.tab || x.lane) + ': ' + x.title.slice(0, 50))).join(' · ')}</div><button class="act" data-alertack type="button" title="Stops this red banner. The timer keeps running and nothing is sent to anyone. Key: Shift+A">Acknowledge all <kbd>A</kbd></button><button class="act y" data-alertopen type="button" title="Key: Shift+O">Open first <kbd>O</kbd></button>`;
}
// ---- Tab groups: a bar of groups, then the tabs of the current group ----
const GRP_KEY = 'desk.grpTab';
const lastTabs = () => { try { return JSON.parse(localStorage.getItem(GRP_KEY) || '{}'); } catch { return {}; } };
const tabGroups = () => buildGroups(tabList().filter((t) => t.id !== 'focus' && t.id !== 'all'), st.tabGroups);
function curGroup() { const gs = tabGroups(); return groupOf(gs, st.tab) || gs.find((g) => g.id === st.grp) || gs[0] || null; }
function goTab(id) { const g = groupOf(tabGroups(), id); if (g) { st.grp = g.id; const m = lastTabs(); m[g.id] = id; try { localStorage.setItem(GRP_KEY, JSON.stringify(m)); } catch { /* private mode */ } } st.tab = id; st.sel = 0; load(); }
const goGroup = (g) => { const t = groupTarget(g, lastTabs()[g.id]); if (t) goTab(t.id); };
// A tab's icon: the company logo where the tab has one, else the drawn icon.
const tabIco = (t, cls = '') => t.iconOnly && t.domain ? logoTile(t.domain, 'tl ' + cls) : ico(t.icon || 'hash', cls);
const tabOfItem = (it) => st.tabs.find((t) => t.id === (it.wall || it.tab)) || st.tabs.find((t) => (t.lanes || []).includes(it.lane)) || null;
const tabBtn = (t, kb) => `<button class="tab ${t.id === st.tab ? 'on' : ''}${t.iconOnly ? ' tico' : ''}" data-tab="${t.id}"${t.iconOnly ? ` title="${esc(t.label)}" aria-label="${esc(t.label)}"` : ''}><kbd>${kb}</kbd>${t.iconOnly && t.domain ? logoTile(t.domain, 'tl') : esc(t.label)}${st.tabCounts[t.id] && !t.locked ? `<b>${st.tabCounts[t.id]}</b>` : ''}</button>`;
function tabsBar() {
  const gs = tabGroups(), cur = curGroup();
  const chip = (g) => { const n = groupCount({ tabs: g.tabs.filter((t) => !t.locked) }, st.tabCounts); return `<button class="tab gchip ${cur && g.id === cur.id && st.tab !== 'focus' && st.tab !== 'all' ? 'on' : ''}" data-group="${esc(g.id)}" title="${esc(g.label)}">${esc(g.label)}${n ? `<b>${n}</b>` : ''}</button>`; };
  return `<div class="tabrow g1">${tabBtn({ id: 'focus', label: 'Focus' }, 'g 0')}${gs.map(chip).join('')}${tabBtn({ id: 'all', label: 'All' }, 'g .')}</div>${cur && st.tab !== 'focus' && st.tab !== 'all' ? `<div class="tabrow g2" aria-label="${esc(cur.label)} tabs">${cur.tabs.map((t) => tabBtn(t, t.key ? 'g ' + t.key : '·')).join('')}</div>` : ''}`;
}
// Rebuild a row only when its html changed, and keep every sideways scroll inside it where the finger left it.
const SIDE = '.tabrow, .fbar, .seg, .srclist';
function setKeep(el, html) {
  if (!el || el.dataset.kept === html) return false;
  const pos = [el.scrollLeft, ...[...el.querySelectorAll(SIDE)].map((x) => x.scrollLeft)];
  el.innerHTML = html; el.dataset.kept = html;
  const all = [...el.querySelectorAll(SIDE)];
  if (pos[0]) el.scrollLeft = pos[0];
  all.forEach((x, i) => { if (pos[i + 1]) x.scrollLeft = pos[i + 1]; });
  return true;
}
let lastActiveTab = '';
function render() {
  alertBar(); if (typeof drawAgents === 'function') drawAgents();
  const tabs = tabList();
  setKeep($('#tabs'), tabsBar());
  const actKey = st.tab + '|' + (curGroup()?.id || '');
  if (actKey !== lastActiveTab) { lastActiveTab = actKey; document.querySelectorAll('#tabs .tab.on').forEach((el) => el.scrollIntoView({ inline: 'nearest', block: 'nearest' })); } // the active chip and tab come into view only when they change, never on a data refresh
  const hasKinds = st.allItems.some((i) => i.kind);
  const MORE = FILTERS.filter(([id]) => !PRIMARY.includes(id)), moreOn = MORE.some(([id]) => id === st.filter);
  setKeep($('#chips'), `<div class="seg">${FILTERS.filter(([id]) => PRIMARY.includes(id)).map(([id, label]) => `<button class="sgb ${st.filter === id ? 'on' : ''}" data-f="${id}">${label}</button>`).join('')}<span class="mwrap"><button class="sgb ${moreOn ? 'on' : ''}" data-menu="more" title="More filters">${moreOn ? esc(FILTERS.find(([id]) => id === st.filter)[1]) + ' ▾' : '⋯'}</button>${st.menu === 'more' ? `<div class="menu l">${MORE.map(([id, label]) => `<button class="mi ${st.filter === id ? 'on' : ''}" data-f="${id}">${label}</button>`).join('')}</div>` : ''}</span></div>`);
  setKeep($('#kinds'), hasKinds ? `<div class="seg">${KINDS.map(([id, label]) => `<button class="sgb ${st.kind === id ? 'on' : ''}" data-k="${id}">${id === '' ? 'All' : label}</button>`).join('')}</div>` : '');
  $('#vmenu').hidden = st.menu !== 'view';
  placeVmenu();
  if (st.menu === 'view' && isPhone()) { const btn = [...document.querySelectorAll('[data-menu=view]')].find((b) => b.offsetParent !== null), g = (btn || $('#vmenu').parentElement).getBoundingClientRect(); $('#vmenu').style.top = Math.round(g.bottom + 4) + 'px'; } // phones: a sheet across the screen, below the gear
  renderTimeBar();
  const srcs = st.sources, bad = srcs.filter((x) => x.stale || x.refreshing).length, amuxBad = st.amux && st.amux !== 'ok', newest = srcs.reduce((m, x) => Math.max(m, x.ts || 0), 0);
  const onFocus = st.tab === 'focus', detailOpen = st.srcOpen || (!onFocus && amuxBad); // stale sources are already named in the summary line: the list opens on a tap, not by itself
  $('#chips').hidden = onFocus; $('#kinds').hidden = onFocus; // Focus has no filters: it is always "what needs you"
  const oneLane = new Set(srcs.map((x) => x.lane)).size === 1;
  $('#nudgeAll')?.classList.toggle('spin', !!(st.nudgeBusy || nudgeLive().length)); nudgeWatch();
  $('#sources').innerHTML = (st.dryRun ? '<div class="banner">dry-run: actions are recorded but nothing is sent</div>' : '') +
    (srcs.length || amuxBad ? `<button class="srcsum ${bad || amuxBad ? 'warn' : ''}" data-srcs type="button" title="Show each source">${srcSummary(srcs, bad, amuxBad, newest)} <span>${detailOpen ? '▴' : '▾'}</span></button>` : '') +
    srcs.filter((x) => x.source === 'monitor' && st.tab !== 'focus').map((x) => `<div class="wrow"><span>${icon('monitor')}${laneBtn(x.lane)} · ${st.recheck_busy === x.lane ? 'reading the monitor…' : 'checked ' + fmtTime(x.ts) + (x.note ? ' · ' + esc(x.note) : '')}${x.stale ? ' (stale)' : ''}</span><button class="mbtn" data-wrecheck="${esc(x.lane)}" type="button" ${st.recheck_busy ? 'disabled' : ''}>↻ Recheck now</button></div>`).join('') +
    (detailOpen ? nudgeRow() + '<div class="srclist">' + srcs.map((s) => `<span class="src ${s.stale ? 'stale' : ''} ${s.refreshing ? 'refreshing' : ''}" title="${esc((s.note || (s.lane + ' reports ' + s.source)) + ' · ' + (s.refreshing ? 'asked ' + fmtTime(s.asked) + ', waiting' : 'checked ' + fmtTime(s.ts)) + (s.stale && !s.refreshing ? ' (stale)' : ''))}">${icon(s.source)}${oneLane ? '' : laneBtn(s.lane) + ' · '}${esc(s.source)}${s.refreshing ? ' · waiting…' : (newest - (s.ts || 0) > 600000 ? ' · ' + fmtTime(s.ts) : '')}</span>`).join('') + '</div>' : '');
  let last = '', html = ''; const seenGrp = new Set();
  if (st.tab === 'focus') html = focusHtml(); else
  st.items.forEach((it, i) => {
    if (it.explainedBy && st.filter !== 'waiting' && !st.causeOpen.has(it.explainedBy)) return; // folded under its cause card
    const g = it.group && st.groups[it.group], gOpen = g && (st.grpOpen.has(g.id));
    if (g && !gOpen && seenGrp.has(g.id)) return; // a collapsed group's other members stay hidden
    const vipTop = it.vip && it.status === 'needs';
    const dl = it.standing ? 'ONGOING' : vipTop ? 'VIP UNREADS' : dayLabel(it.ts);
    if (dl !== last) { html += `<div class="day">${dl}</div>`; last = dl; }
    if (g && !seenGrp.has(g.id)) { seenGrp.add(g.id); html += groupRow(g, gOpen); if (!gOpen) return; } // collapsed: the group row stands for all of its members, the first one included
    html += itemRow(it, i) + (it.explainsView ? causeBox(it) : '');
  });
  // Rebuild the list only when it changed, and never move the scroll position on a data refresh: only a real change of selection, tab or filter may scroll.
  const L = $('#list'), keepList = L.scrollTop, view = `${st.tab}|${st.filter}|${st.kind}`, selId = st.items[st.sel]?.id;
  // Sent from desk: compact. One live status line per lane, then one line per message (tap to read all of it), newest four.
  const obRows = (st.outbox || []).slice(0, 4), obLanes = [...new Set(obRows.map((o) => o.lane))];
  const ob = obLanes.map((l) => { const mine = obRows.filter((o) => o.lane === l); return `<div class="outg">${mine.map((o) => `<details class="outb"><summary><b>${esc(new Date(o.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</b>${receiptText(o)} <span class="ot">${esc(o.text)}</span></summary><div class="obt">${esc(o.text)}</div></details>`).join('')}${peerLine({ ...mine[0], lane: l })}</div>`; }).join('') + ((st.outbox || []).length > 4 ? `<p class="muted">${(st.outbox || []).length - 4} older sent messages not shown.</p>` : '');
  const nBack = st.items.filter((i) => i.backlog).length, bl = nBack ? `<div class="day">${nBack} in backlog, listed last</div>` : '';
  const listHtml = sweepBox() + bl + (ob ? `<div class="day">SENT FROM DESK</div>${ob}` : '') + (html || '<p class="muted">Nothing here. Sources above show when each was last checked.</p>');
  if (listHtml !== lastListHtml) { setKeep($('#timeline'), listHtml); lastListHtml = listHtml; L.scrollTop = keepList; }
  if (view !== lastView) { L.scrollTop = 0; lastView = view; lastSelId = selId; }
  else if (selId !== lastSelId) { lastSelId = selId; if (!isPhone() || document.body.dataset.view !== 'detail') $('#timeline .sel')?.scrollIntoView({ block: 'nearest' }); }
  const cur = st.items[st.sel]; $('#bktitle').textContent = cur ? (cur.person?.name || shownLane(cur)) + ' · ' + String(cur.title).replace(/[`*]/g, '') : ''; $('#backbar').hidden = false;
  if (!noteTimer && !st.compose) $('#cmd').placeholder = defaultPh();
  renderDetail();
}
async function renderDetail() {
  let it = st.items[st.sel];
  const el = $('#detail'), mySeq = ++detailSeq;
  if (!it && st.timeOpen && st.time?.length) { el.innerHTML = `<div class="dctx">${timePanel()}</div>`; lastDetailHtml = ''; lastStable = ''; lastTy = ''; return; }
  if (it && st.unsent?.[it.id] && !$('#cmd').value) { const u = st.unsent[it.id]; delete st.unsent[it.id]; $('#cmd').value = u.text; if (u.images?.length) { st.imgs = u.images.map((id) => ({ id, url: '/api/upload/' + id })); renderAttach(); } autoGrow(); note('Your unsent text is back in the box.'); }
  if (!it) { el.innerHTML = '<p class="muted">Select an item (j / k).</p>'; if (!noteTimer && !st.compose) $('#cmd').placeholder = defaultPh(); return; }
  let extra = { card: null, thread: [] };
  // Ask only for what changed: when the thread is the one we already hold, the server answers without it.
  const held = (st.dcache ||= {})[it.id];
  try {
    extra = await api(`/api/items/${encodeURIComponent(it.id)}${held ? '?have=' + encodeURIComponent(held.key) : ''}`);
    if (extra.same && held) { extra.item.messages = held.messages; extra.thread = held.thread; }
    else if (extra.item) st.dcache[it.id] = { key: extra.key, messages: extra.item.messages, thread: extra.thread };
    if (extra.item) it = { ...it, ...extra.item }; // the list carries a slim copy; the card endpoint has the whole item (thread, checklist, wrap-up points)
  } catch { /* keep basic */ }
  if (st.items[st.sel]?.id !== it.id || mySeq !== detailSeq) return;
  const co = companyOf(it);
  // One feed, newest first: Slack/mail messages and what the owner did in desk.
  const msgs = it.messages || [];
  const ec = st.echo[it.id]; if (ec && !it.sending && (extra.thread || []).some((t) => t.ts >= ec.ts - 2000)) { delete st.echo[it.id]; }
  const mine = msgs.find((m) => m.me && m.avatar)?.avatar;
  // Claude-style conversation: the lane's words are plain text on the page (name + time above), the owner's are right-hand bubbles.
  const SYS_BAD = /NOT SENT|has not (read|answered)|not answered|failed|error|refused|could not/i; // only real problems stay red
  const laneMsg = (who, avatarObj, ts, text, { sec, topic, steps, approve } = {}) => `<div class="m from"${sec ? ` data-sec="${sec}"` : ''}><div class="mh">${msgAvatar(avatarObj)}<b>${esc(who)}</b><small>${ts ? stamp(ts) : ''}</small>${topic ? `<span class="topic">${topic}</span>` : ''}${sec ? cpBtn(st.sel, sec) : ''}</div>${stepsHtml(steps, sec || 'm')}<div class="b md">${md(readable(text))}</div>${approve ? `<div class="apprrow"><button class="act y" data-approvemsg="${esc(approve)}" type="button">✓ Approve: ${esc(approve.length > 70 ? approve.slice(0, 69) + '…' : approve)}</button></div>` : ''}</div>`;
  const meMsg = (ts, text, { topic, sec } = {}) => `<div class="m me"${sec ? ` data-sec="${sec}"` : ''}><div class="b md">${md(text)}</div><div class="mf"><small>${ts ? stamp(ts) : 'sending…'}</small>${topic ? `<span class="topic">${topic}</span>` : ''}</div></div>`;
  // The "working" box is one line: dots, the action, the time and the start of the command. Tap it to see the whole command (progressive disclosure, no screen space wasted).
  const liveHtml = (it, inf) => {
    const parts = String(inf.activity || '').split(' · '), el = /^(\d+m\s*)?\d+s$/.test(parts[parts.length - 1]) ? parts.pop() : '';
    const main = parts.join(' · '), ix = main.indexOf(': '), head = ix > 0 ? main.slice(0, ix) : main, cmd = ix > 0 ? main.slice(ix + 2) : '';
    const line = `<span class="dots"><i></i><i></i><i></i></span><span class="lhd">${esc(head || 'working on it…')}</span>${el ? `<span class="lel">${esc(el)}</span>` : ''}${cmd ? `<code class="lcmd">${esc(cmd)}</code>` : ''}`;
    return cmd ? `<details class="live lvd" data-dk="lv"><summary>${line}</summary><code class="lfull">${esc(cmd)}</code></details>` : `<div class="live lvd"><div class="lsum">${line}</div></div>`;
  };
  const stepsHtml = (steps, key = 'm') => {
    if (!steps?.length) return '';
    const tools = {}; for (const s of steps) { const t = s.tool || 'step'; tools[t] = (tools[t] || 0) + 1; }
    const sum = Object.entries(tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => n > 1 ? `${t} ×${n}` : t).join(', ');
    const span = steps.length > 1 && steps.at(-1).ts && steps[0].ts ? ' · ' + dur(steps.at(-1).ts - steps[0].ts) : '';
    return `<details class="steps" data-dk="${key}"><summary>${steps.length} step${steps.length === 1 ? '' : 's'} · ${esc(sum)}${span}</summary>${steps.map((s) => s.text ? `<div class="st1">${esc(s.text)}</div>` : `<div class="st1"><b>${esc(s.tool)}</b> <code>${esc(s.arg)}</code>${s.result ? `<span class="res">${esc(s.result)}</span>` : ''}</div>`).join('')}</details>`;
  };
  const feed = [
    ...msgs.map((m, i) => { const ts = m.ts || it.ts - (msgs.length - i) * 1000; return { ts, html: m.me ? meMsg(m.ts, m.text, { sec: m.ts ? 'msg-' + m.ts : '' }) : laneMsg(m.who, m, m.ts, m.text, { sec: m.ts ? 'msg-' + m.ts : '', approve: i === msgs.length - 1 && (it.approvedTs || 0) < (m.ts || it.ts) && it.status !== 'solved' ? proposalOf(m.text) : null }) }; }),
    ...(st.echo[it.id] ? [{ ts: st.echo[it.id].ts, html: meMsg(0, st.echo[it.id].text) }] : []),
    ...(extra.thread || []).map((t) => (t.system || (t.who === 'desk' && !t.captured)) ? ({ ts: t.ts, html: `<div class="sysnote${SYS_BAD.test(t.text || '') ? '' : ' info'}"><b>desk</b> <small>${stamp(t.ts)}</small> ${esc(t.text)}</div>` })
      : (t.captured || (t.who !== st.owner && !t.me)) ? ({ ts: t.ts, html: laneMsg(t.who, { who: t.who }, t.ts, t.text, { sec: 'msg-' + t.ts, topic: t.captured ? 'answer' : '', steps: t.steps }) })
      : ({ ts: t.ts, html: meMsg(t.ts, t.text, { topic: 'desk' + (t.dryRun ? ' · dry-run' : '') }) })),
  ].sort((x, y) => (newestFirst ? y.ts - x.ts : x.ts - y.ts));
  if (it.awaiting) { const inf = it.awaitingInfo || {}; feed[newestFirst ? 'unshift' : 'push']({ ts: Infinity, html: `<!--ty--><div class="m from typing"><div class="mh">${msgAvatar({ who: it.awaiting })}<b>${esc(it.awaiting)}</b><small>asked ${ago(inf.since || Date.now())}</small></div>${liveHtml(it, inf)}${stepsHtml(inf.steps, 'live')}</div><!--/ty-->` }); }
  // A long thread draws only the newest part: 300+ messages cost about 350 ms per redraw on a slow device.
  const SHOW = 40, all = (st.older ||= {})[it.id], hidden = all || feed.length <= SHOW ? 0 : feed.length - SHOW;
  const shown = hidden ? (newestFirst ? feed.slice(0, SHOW) : feed.slice(-SHOW)) : feed;
  const sc0 = scroller(el), sameItem = el.dataset.id === it.id, keepTop = sameItem ? sc0.scrollTop : 0, keepCtx = sameItem ? (el.querySelector('.dctx')?.scrollTop || 0) : 0, wasNearBottom = sameItem && sc0.scrollHeight - sc0.scrollTop - sc0.clientHeight < 160; el.dataset.id = it.id;
  const feedSig = feed.length + '|' + (feed.at(-1)?.html.length || 0) + '|' + (feed[0]?.html.length || 0);
  const hchips = `${agentChip(it)}${linkChips(it, { max: 4, hand: true }) ? `<span class="tlk">${linkChips(it, { max: 4, hand: true })}</span>` : ''}${iconRow(it, { links: true })}`;
  let html = `<div class="dctx"><div class="hd hd2">${avatar(it, 'big')}<div class="hdt"><div class="tline"><h2>${hg(it)}${tHtml(it.title)}</h2><span class="st s-${it.status}">${it.backlog ? 'BACKLOG' : STATUS[it.status]}</span></div><div class="meta">${(it.person?.name || shownLane(it)) === it.source ? '' : `${laneLink(it)}·`}${co?.name ? `<span>${esc(co.name)}</span>·` : ''}${icon(it.source)}${!it.person?.name && shownLane(it) === it.source ? laneLink(it, it.kind ? ' ' + esc(it.kind) : '') : `<span>${esc(it.source)}${it.kind ? ' ' + esc(it.kind) : ''}</span>`}·<span>${ago(it.ts)}</span>${it.topic ? `<span class="topic">${esc(it.topic)}</span>` : ''}${it.source === 'amux' ? `<span class="muted">${esc(it.id)}</span>` : ''}${it.standing ? `<details class="box standing pinpop" data-sec="standing" data-dk="standing"><summary title="Standing thread: ${it.purpose ? esc(it.purpose) : 'no purpose written yet'}" aria-label="Standing thread">📌</summary><div class="pur"><b>Standing:</b> ${it.purpose ? esc(it.purpose) : '<span class="muted">No purpose written yet. It is sent to the lane with every message, so it never loses what this thread is for.</span>'}<div class="pbtn"><button class="act" data-a="purpose" type="button">${it.purpose ? 'Edit purpose' : 'Write purpose'}</button></div></div></details>` : ''}</div></div><div class="hchips">${hchips}</div>${cpBtn(st.sel, 'head')}</div>
    ${dupCard(it)}${draftCard(it, true)}
    ${optionsBox(it)}${blockedCard(it)}
    ${it.status === 'snoozed' ? `<div class="box">💤 Snoozed until <b>${fmtDay(it.snoozedUntil)}</b>. It comes back to Open then.</div>` : ''}
    ${it.proposal ? `<div class="propline"><b>Proposal</b> ${esc(it.proposal)}</div>` : ''}
    <div class="actwrap"><div class="tier">${canDecide(it) ? 'Decide' : 'Respond'}</div>
    ${it.timeTracked && it.status === 'solved' && !it.standing && !it.timeOk ? '<div class="acts a1 timeacts"><button class="act big" data-a="timeask" type="button">⏱ <span class="lg">Ask for time rows</span><span class="sh">Time rows</span></button><button class="act big y" data-a="timebooked" type="button">✓ <span class="lg">Time booked</span><span class="sh">Booked</span></button></div>' : ''}
    <div class="acts a1">${(it.draft && !it.draftDone) || !canDecide(it) ? '' : `<button class="act big y${yesLabel(it).length > 5 ? ' wide' : ''}" data-a="yes"><kbd>y</kbd>${yesLabel(it)}</button><button class="act big n" data-a="no"><kbd>n</kbd>No</button>`}<button class="act big" data-a="reply"><kbd>r</kbd>Reply</button>${it.standing || it.wrap ? '' : it.closeOffer ? '<button class="act big y" data-a="close"><kbd>c</kbd>✓ Close it</button><button class="act big s-notyet" data-a="notyet">Not yet</button>' : `<button class="act big w" title="Ask the lane to check: solved, documented, related issues updated, time booked" data-a="wrap"><kbd>c</kbd>${it.wrap?.askedTs || it.wrap?.bad ? '✓ Re-check' : '✓ Wrap up'}</button>`}</div>
    <div class="tier">Ask the lane</div>
    <div class="acts a2">${it.alert || it.source === 'monitor' ? '<button class="act y s-fix" data-a="fixnow" title="Tell the lane to investigate and fix this right now">🛠 Investigate &amp; fix now</button>' : ''}<button class="act s-ask" data-a="ask"><kbd>a</kbd>Ask</button><button class="act s-status" title="Ask the lane where it stands and what it needs from you" data-a="status"><kbd>t</kbd>Status</button>${['replied', 'waiting'].includes(it.status) && !it.standing && nudgeItemLive(it) ? '<button class="act s-nudge busy" disabled type="button"><i class="spinner"></i> <span class="lg">Checking for replies…</span><span class="sh">Checking…</span></button>' : ['replied', 'waiting'].includes(it.status) && !it.standing ? '<button class="act s-nudge" title="Ask the lane to look in Slack, chat and mail for a new reply to this item. Read-only, nothing is sent." data-nudge-item="1" type="button">✉ <span class="lg">Check for replies</span><span class="sh">Replies</span> <kbd>F</kbd></button>' : ''}<button class="act s-process" data-a="process"><kbd>p</kbd>Process</button><button class="act s-dig" data-a="dig"><kbd>d</kbd>Dig deeper</button>
      <span class="mwrap"><button class="act" data-menu="acts" title="More actions">⋯ More</button>${st.menu === 'acts' ? `<div class="menu l">${it.closeOffer ? '<button class="mi sec s-notyet" data-a="notyet">Not yet</button>' : ''}<button class="mi sec s-ask" data-a="ask"><kbd>a</kbd>Ask</button><button class="mi sec s-status" data-a="status"><kbd>t</kbd>Status</button><button class="mi sec s-process" data-a="process"><kbd>p</kbd>Process</button><button class="mi sec s-dig" data-a="dig"><kbd>d</kbd>Dig deeper</button><button class="mi" data-a="snooze"><kbd>s</kbd>Snooze${it.revisit && it.revisit > Date.now() ? ' to ' + fmtDay(it.revisit) : ''}</button>${!it.wall ? `<button class="mi" data-a="moveto"><kbd>v</kbd>${it.source === 'amux' ? 'Move to another lane…' : 'Move to another tab…'}</button>` : ''}${it.alert && !it.alert.acked ? '<button class="mi" data-a="ack">Acknowledge customer alert</button>' : ''}<button class="mi" data-a="rename">Rename…</button><button class="mi" data-a="link">Link a repo or issue…</button><button class="mi" data-a="pin"><kbd>w</kbd>${it.standing ? 'Stop keeping open' : '📌 Keep open'}</button><button class="mi" data-a="solved"><kbd>e</kbd>${it.standing ? 'Reset status' : 'Solved'}</button>${it.link ? `<button class="mi" data-a="open"><kbd>o</kbd>Open source ↗</button>` : ''}</div>` : ''}</span></div></div>
    ${wrapBox(it)}${it.question && !it.standing ? `<details class="box why" data-sec="why" data-dk="why"><summary><b>Why it needs you</b><span class="muted sp">${esc(String(it.question).replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').slice(0, 200))}</span></summary><div class="md">${md(it.question)}</div></details>` : ''}
    ${it.recApplied ? `<details class="box recdone" data-sec="rec" data-dk="rec"><summary><b>✓ Recommendation applied</b><span class="muted sp">${esc(it.lane)} is on it · tap to read it</span></summary><div class="md">${md(`**Recommendation:** ${it.nextAction}`)}</div></details>` : it.nextAction || it.unblocks ? `<div class="box md cmp" data-sec="rec">${cpBtn(st.sel, 'rec')}<div class="cl clamp" data-cl="rec">${md([it.nextAction ? `**Recommendation:** ${it.nextAction}` : '', it.unblocks ? `**Unblocks:** ${it.unblocks}` : ''].filter(Boolean).join('\n\n'))}</div>${it.nextAction && it.status !== 'solved' && !it.recPassive ? `<button class="act apply" title="Tell the lane: yes, do your recommendation" data-a="apply"><kbd>x</kbd>Apply recommendation</button>` : ''}</div>` : ''}
    ${extra.card?.desc ? `<div class="box md cardbox cmp" data-sec="card">${cpBtn(st.sel, 'card')}<h4>CARD</h4><div class="cl clamp" data-cl="card">${md(extra.card.desc.slice(0, 8000))}</div></div>` : ''}</div><div class="dchat">
    ${feed.length ? `<div class="box" data-sec="activity">${cpBtn(st.sel, 'activity')}<h4>CONVERSATION · ${newestFirst ? 'NEWEST FIRST' : 'OLDEST FIRST'} <button class="flip" data-flip type="button">⇅</button></h4><div class="chatl">${shown.map((f) => f.html).join('')}${hidden ? `<button class="act older" data-older type="button">Show ${hidden} older message${hidden === 1 ? '' : 's'}</button>` : ''}</div></div>` : ''}</div>`;
  if (st.timeOpen && st.time?.length) html = `<div class="dctx">${timePanel()}</div>` + html.slice(html.indexOf('<div class="dchat">'));
  // While a lane works, only its live line changes (timer, current action). Patch that one element instead of rebuilding the page,
  // which made the screen flicker and cut a touch scroll short on a phone.
  const TY = /<!--ty-->([\s\S]*?)<!--\/ty-->/, tyNow = (html.match(TY) || [])[1] || '', stable = html.replace(TY, '<!--ty-->');
  const tyEl = sameItem && tyNow && lastTy && lastStable === stable ? el.querySelector('.m.typing') : null;
  if (tyEl) {
    if (tyNow !== lastTy) {
      const noEl = (x) => x.replace(/<span class="lel">[^<]*<\/span>/, '');
      if (noEl(tyNow) === noEl(lastTy)) { const l = tyEl.querySelector('.lel'), m = tyNow.match(/<span class="lel">([^<]*)<\/span>/); if (l && m) l.textContent = new DOMParser().parseFromString(m[1], 'text/html').body.textContent; }
      else {
        const t = document.createElement('template'); t.innerHTML = tyNow; const n = t.content.firstElementChild;
        n.querySelectorAll('details[data-dk]').forEach((d) => { if (openSteps.has(it.id + '|' + d.dataset.dk) || tyEl.querySelector(`details[data-dk="${d.dataset.dk}"]`)?.open) d.open = true; });
        tyEl.replaceWith(n);
      }
    }
    lastDetailHtml = html;
  } else if (!sameItem || lastDetailHtml !== html) {
    el.innerHTML = html; lastDetailHtml = html;
    el.querySelectorAll('h4').forEach((h) => h.setAttribute('aria-level', '3')); // box titles sit under the item title (h2): no skipped heading level
    el.querySelectorAll('details[data-dk]').forEach((d) => { if (openSteps.has(it.id + '|' + d.dataset.dk)) d.open = true; }); // a rebuild must not undo what you opened
    el.querySelectorAll('.cl.clamp').forEach((c) => { if (openSteps.has(it.id + '|more-' + c.dataset.cl)) { c.classList.remove('clamp'); c.insertAdjacentHTML('afterend', '<button class="lnk" data-more="1" type="button">less</button>'); } else if (c.scrollHeight > c.clientHeight + 2) c.insertAdjacentHTML('afterend', '<button class="lnk" data-more="1" type="button">more</button>'); }); // long notes show a few lines, with more / less
  }
  lastStable = stable; lastTy = tyNow;
  const sc = scroller(el); if (keepTop) sc.scrollTop = keepTop; if (keepCtx) { const c = el.querySelector('.dctx'); if (c) c.scrollTop = keepCtx; }
  // follow the conversation like a chat: stay glued to the newest message if you were already at the end, or just sent something
  const changed = sameItem && el.dataset.sig !== feedSig; el.dataset.sig = feedSig;
  if (!newestFirst && changed && (wasNearBottom || st.echo[it.id])) sc.scrollTop = sc.scrollHeight;
  updateJump();
}
const isSlackDraft = (it) => /slack/i.test(it.draftVia || '');
function draftBody(it) {
  if (!isSlackDraft(it) || st.rawDraft) return `<pre class="rawdraft">${esc(it.draft)}</pre>`;
  return `<div class="rawdraft fmt">${slackMd(it.draft)}</div>`;
}
function lintLine(it) {
  if (!/slack/i.test(it.draftVia || '')) return `<div class="dlint muted">${it.draft.length} characters</div>`;
  const h = slackLint(it.draft);
  return `<div class="dlint ${h.length ? 'warn' : 'ok'}">${it.draft.length} characters${h.length ? ' · ' + h.map(esc).join(' · ') : ' · fits Slack style'}</div>`;
}
// Issue correlation: a suggestion only. Merge and Not the same are the owner's taps; nothing merges by itself.
function dupCard(it) {
  if (!it.dup && !(it.rel || []).length) return '';
  const d = it.dup, rel = (it.rel || []).map((x) => `<a href="#${encodeURIComponent(x.id)}" class="dl">${esc(x.title)}</a>`).join(' · ');
  return `<div class="box dup" data-sec="dup">${d ? `<div class="dh"><b>Possible duplicate of</b> <a href="#${encodeURIComponent(d.id)}" class="dl">${esc(d.title)}</a> <span class="muted">${esc(d.reason)}</span></div><div class="dact"><button type="button" class="btn ok" data-dup-merge="${esc(it.id)}|${esc(d.id)}">Merge into it</button><button type="button" class="btn" data-dup-no="${esc(it.id)}|${esc(d.id)}">Not the same</button></div>` : ''}${rel ? `<div class="muted drel">Related: ${rel}</div>` : ''}</div>`;
}
function draftCard(it) {
  if (!it.draft) return '';
  const to = it.draftTo || it.draftVia ? `<span class="to">to <b>${esc(it.draftTo || '?')}</b>${it.draftVia ? ' · ' + esc(it.draftVia) : ''}</span>` : '';
  if (it.draftDone) {
    const d = it.draftDone, label = { approved: 'Approved', denied: 'Denied', edited: 'Approved with edits' }[d.how] || 'Handled';
    const den = d.how === 'denied';
    return `<details class="draft done ${den ? 'den' : 'ok'}" data-dk="draft"><summary><b>${den ? '✕ Denied, not sent' : '✓ ' + label + ', handed to the lane'}</b> <span class="muted">${stamp(d.ts)}</span> ${to}</summary><div class="muted">Draft from ${esc(it.lane)}, kept as a record:</div><pre class="rawdraft">${esc(it.draft)}</pre></details>`;
  }
  const miss = !it.draftTo || !it.draftVia;
  const route = `<div class="droute"><span><em>To</em> ${it.draftTo ? `<b>${esc(it.draftTo)}</b>` : '<b class="bad">not stated</b>'}</span><span><em>Where</em> ${it.draftVia ? `<b>${esc(it.draftVia)}</b>` : '<b class="bad">not stated</b>'}</span><span class="muted">not sent</span></div>`;
  const warn = miss ? `<div class="dwarn">The lane did not say who this goes to or where, so this may be a note for you, not the message itself. <button class="act" data-a="exact" type="button">Ask for the exact message</button></div>` : '';
  return `<div class="draft" data-sec="draft">${cpBtn(st.sel, 'draft')}<div class="dh"><b>DRAFT from ${esc(it.lane)}</b>${it.draftTs ? `<span class="muted" title="The text of this draft last changed"> · updated ${fmtTime(it.draftTs)}</span>` : ''}<span class="muted">${isSlackDraft(it) ? (st.rawDraft ? '· raw characters' : '· as Slack will show it') : '· exactly this text, as typed'}</span>${isSlackDraft(it) ? `<button class="rawtog" data-rawtoggle type="button">${st.rawDraft ? 'Show as in Slack' : 'Show raw characters'}</button>` : ''}</div>${route}${warn}${draftBody(it)}${lintLine(it)}<div class="dacts"><button class="act y" data-a="yes"><kbd>y</kbd>Approve &amp; send</button><button class="act" data-a="edit"><kbd>m</kbd>Modify</button><button class="act n" data-a="no"><kbd>n</kbd>Deny</button></div></div>`;
}
let laneNames = null;
async function startNew() {
  if (!laneNames) { try { laneNames = (await api('/api/lanes')).lanes; } catch { laneNames = []; } }
  const cur = st.items[st.sel], tabL = st.tabs.find((t) => t.id === st.tab)?.lanes || [];
  const herdrProj = cur?.source === 'herdr' ? String(cur.ref || cur.title || '').split('-').slice(0, 2).join('-') : ''; // a herdr session card: its project is the first two parts of the session name
  const def = [st.compose?.lane, herdrProj, cur?.routeLane, cur?.lane, ...tabL, localStorage.getItem('desk.newLane')].find((l) => l && laneNames.includes(l)) || laneNames[0] || '';
  st.compose = { lane: def };
  st.pending = null;
  const c = $('#confirm'); c.hidden = false;
  c.innerHTML = `<b>New thread</b> to <select id="nlane">${laneNames.map((l) => `<option${l === def ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select> <span class="muted">· the first line becomes the title · <button class="act y" data-newsend type="button"><kbd>Enter</kbd> Send</button> <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button></span>`;
  $('#nlane').addEventListener('change', (e) => { st.compose.lane = e.target.value; $('#cmd').placeholder = `Write the first message to ${e.target.value}…`; });
  $('#cmd').placeholder = `Write the first message to ${def}…`; $('#cmd').focus();
}
async function sendNew(text, images) {
  const lane = $('#nlane')?.value || st.compose?.lane, title = '';
  localStorage.setItem('desk.newLane', lane);
  const r = await api('/api/new', { lane, text, title, images, msgId: st.cmdId ||= uuid() }); st.cmdId = null;
  st.compose = null; $('#confirm').hidden = true; $('#cmd').placeholder = defaultPh();
  st.imgs = []; renderAttach(); $('#cmd').value = ''; autoGrow();
  st.tab = r.tab || st.tab; st.filter = 'open'; st.kind = ''; await load();
  const i = st.items.findIndex((x) => x.id === r.id); if (i >= 0) { st.sel = i; render(); openDetail(); }
}
document.addEventListener('click', (e) => { if (e.target.closest('#newbtn, #newbtn2')) startNew(); });
const wideMQ = matchMedia('(min-width: 821px)');
const threeMQ = matchMedia('(min-width: 1500px)');
function scroller(el) { return wideMQ.matches && threeMQ.matches && !document.documentElement.classList.contains('two') ? (el.querySelector('.dchat') || el) : el; }
function startAction(a) {
  const it = st.items[st.sel]; if (!it) return;
  if (a === 'yes' && it.wrap && !it.standing && it.wrap.ok === it.wrap.total && !(it.draft && !it.draftDone) && !canDecide(it)) a = 'close'; // the box shows [y] Close it when every wrap-up point is ticked
  if ((a === 'yes' || a === 'no') && !canDecide(it) && !(it.draft && !it.draftDone)) { note('Nothing to decide on this item. r replies, a asks the lane.'); return; }
  if (a === 'fixnow') return confirmAct({ a, it, text: true, needText: false, label: `Tell ${it.routeLane || it.lane} to investigate and fix this now (read-only checks first; anything outward or destructive comes back to you before it happens)` });
  if (a === 'unblock') { if (it.status !== 'waiting') { note('Unblock is for items that are waiting on others.'); return; } return confirmAct({ a, it, text: true, needText: false, label: `Ask ${it.routeLane || it.lane} to find a way around the wait` }); }
  if (a === 'wrap' && it.standing) return;
  if (a === 'wrap' && it.closeOffer && !it.wrap?.bad) a = 'close';
  if (a === 'fixit') return confirmAct({ a, it, text: true, needText: false, label: 'Ask the lane to fix the open wrap-up points' });
  if (a === 'closeany') return confirmAct({ a, it, text: true, needText: true, label: 'Close anyway: write why' });
  if (a === 'notyet') { api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'notyet' }).then(load).catch((e) => note(e.message)); return; }
  if (a === 'timeask') return confirmAct({ a, it, text: true, needText: false, label: `Ask ${it.routeLane || it.lane} to propose the time rows for this closed card` });
  if (a === 'timebooked') return confirmAct({ a, it, text: true, needText: false, label: 'Mark the time of this closed card as booked' });
  if (a === 'moveto') return moveMenu(it);
  if (a === 'ack') { api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'ack' }).then(load).catch((e) => note(e.message)); return; }
  if (a === 'rename') return confirmAct({ a: 'rename', it, text: true, needText: false, prefill: it.title || '', label: it.origTitle ? `Rename this card (empty = back to "${it.origTitle.slice(0, 60)}")` : 'Rename this card (empty = keep the original)' });
  if (a === 'link') return confirmAct({ a: 'link', it, text: true, needText: true, label: 'Link a GitHub, GitLab or Linear URL to this item' });
  if (a === 'open') { if (it.link) window.open(it.link, '_blank', 'noopener'); return; }
  if (a === 'snooze') return snoozeMenu(it);
  if (a === 'pin') { if (it.standing) return confirmAct({ a: 'pin', it, text: false, needText: false, label: 'Remove the pin? The thread can then be closed and drop out of the list' }); return confirmAct({ a: 'pin', it, text: true, needText: false, multiline: true, label: 'Keep this open as a standing thread (optional: what it is for)' }); }
  if (a === 'purpose') return confirmAct({ a: 'purpose', it, text: true, needText: false, multiline: true, prefill: it.purpose || '', label: 'Save what this standing thread is for' });
  if (a === 'exact') return confirmAct({ a, it, text: true, needText: false, label: `Ask ${it.routeLane || it.lane} for the exact message` });
  if (a === 'edit') { if (!it.draft) return; return confirmAct({ a: 'send', it, text: true, needText: true, multiline: true, prefill: it.draft, label: `Send the edited text to ${it.draftTo || it.routeLane || it.lane}` }); }
  const needText = ['reply', 'ask'].includes(a);
  const label = { wrap: 'Ask for the wrap-up check (solved, documented, related, time)', close: 'Close it (wrap-up checked)', yes: yesConfirmLabel(it), no: 'Send NO', reply: 'Send reply', ask: 'Ask', process: 'Hand over to lane to process', status: 'Ask for a status update', apply: 'Apply the recommendation', dig: 'Mark dig deeper', solved: 'Mark solved' }[a];
  confirmAct({ a, it, text: true, needText, prefill: a === 'reply' ? it.draft || '' : '', label: `${label} to ${it.routeLane || it.lane}${it.source === 'amux' ? ' for ' + it.id : ''}` });
  if (a === 'dig') runPending(); // dig deeper sends at once, like Status
  if (a === 'wrap') runPending(); // the wrap-up check sends at once too
  if (a === 'close') runPending(); // a finished wrap-up only needs an acknowledgement: no confirm, Undo for 10 s
  if (a === 'status') runPending(); // a status question is harmless: it sends at once, no Confirm
  if (a === 'yes' && it.draft && !it.draftDone) runPending(); // Approve & send on a draft: no second confirm; Modify (edit) and Deny (no) keep their box
}
function snoozeOptions(it) {
  const d = (days, h = 8) => { const x = new Date(); x.setDate(x.getDate() + days); x.setHours(h, 0, 0, 0); return x.getTime(); };
  const monday = (() => { const x = new Date(); x.setDate(x.getDate() + ((8 - x.getDay()) % 7 || 7)); x.setHours(8, 0, 0, 0); return x.getTime(); })();
  const now = Date.now(); const eve = new Date(); eve.setHours(18, 0, 0, 0);
  const opts = [['1', '1 hour', now + 3600e3], ['2', 'this evening', eve.getTime() > now + 36e5 ? eve.getTime() : d(1, 8)], ['3', 'tomorrow 08:00', d(1)], ['4', 'in 3 days', d(3)], ['5', 'next Monday', monday]];
  if (it.revisit && it.revisit > now) opts.unshift(['0', 'lane suggests', it.revisit]);
  return opts;
}
const WR = { true: ['✓', 'ok'], false: ['✗', 'no'], null: ['…', 'q'] };
// the owner can fold the wrap-up box away to free screen space. It stays folded for this state of the check and opens again
// by itself when the lane answers a re-check (the state key changes), or on tap.
const wrapKey = (w) => `${w.askedTs}:${w.ok}:${w.bad}:${w.pending}`;
const wrapFolded = () => { try { return JSON.parse(localStorage.getItem('desk.wrapFold') || '{}'); } catch { return {}; } };
// "Not on you": what blocks a waiting item, how long, and the Unblock button (the lane then answers with option cards).
const waited = (ts) => { const m = Math.max(0, Date.now() - ts) / 60000; return m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };
function blockedCard(it) {
  if (it.standing || it.status !== 'waiting') return '';
  const b = it.blockedOn, chips = [];
  if (b?.since) chips.push(`waiting ${waited(b.since)}`); if (b?.how) chips.push(esc(b.how));
  if (b?.lastCheck) chips.push(`checked ${ago(b.lastCheck)} ago`); if (b?.nextCheck) chips.push(`next check ${fmtDay(b.nextCheck)}`);
  const mw = it.mustWait ? `<div class="mw">Must wait: ${esc(it.mustWait.why || 'no way around it found')} · next check ${fmtDay(it.mustWait.until)}</div>` : '';
  const line = b?.who || b?.what ? `<div class="bline">${b?.who ? `<b class="bw">${esc(b.who)}</b>` : ''}${b?.what ? `<span class="muted">${esc(b.what)}</span>` : ''}</div>` : '';
  return `<div class="box blocked" data-sec="blocked"><div class="bhead"><span class="bt">Not on you</span><span class="calm">✓ leave this alone</span><button class="act unb" data-a="unblock"><kbd>u</kbd>🔓 Unblock</button></div>${line}${chips.length ? `<div class="bchips">${chips.map((c) => `<span>${c}</span>`).join('')}</div>` : ''}${mw}</div>`;
}
// The lane's answer to Unblock: options with one Approve each. Settled: folds to one line.
function optionsBox(it) {
  const o = it.options; if (!o?.list?.length) return '';
  if (o.done != null) { const x = o.list[o.done]; return `<details class="box recdone" data-sec="options" data-dk="options"><summary><b>✓ Option ${o.done + 1} approved</b><span class="muted sp">${esc(x?.label || '')} · tap to see the options</span></summary>${o.list.map((x2, i) => `<div class="opt${i === o.done ? ' on' : ''}"><b>${i + 1}. ${esc(x2.label)}</b>${x2.detail ? `<p>${esc(x2.detail)}</p>` : ''}</div>`).join('')}</details>`; }
  return `<div class="box optbox" data-sec="options"><div class="bt">🔓 Ways around the wait</div>${o.list.map((x, i) => `<div class="opt${x.recommended ? ' rec' : ''}"><div class="oh"><b>${i + 1}. ${esc(x.label)}</b>${x.recommended ? '<span class="tag">RECOMMENDED</span>' : ''}</div>${x.detail ? `<p>${esc(x.detail)}</p>` : ''}<div class="bchips">${x.effort ? `<span>${esc(x.effort)}</span>` : ''}${x.risk ? `<span>risk ${esc(x.risk)}</span>` : ''}<span>${x.outward ? 'outward: draft first' : 'no outward message'}</span></div><button class="act ${x.recommended ? 'y' : ''}" data-opt="${i}" type="button">Approve option ${i + 1}</button></div>`).join('')}</div>`;
}
function wrapBox(it) {
  const w = it.wrap; if (!w || it.standing) return '';
  if (wrapFolded()[it.id] === wrapKey(w)) return `<div class="box wrapbox mini ${w.bad ? 'bad' : ''}"><span>Wrap-up check <span class="muted">${w.ok} of ${w.total} OK${w.bad ? ' · ' + w.bad + ' open' : ''}</span></span><button class="act" data-wrapfold="show" type="button">Show</button></div>`;
  const rows = w.points.map((p) => { const [g, c] = p.na ? ['n/a', 'na'] : WR[String(p.ok)]; return `<div class="wr ${c}"><span class="wi">${g}</span><div><b>${esc(p.label)}</b>${p.ok === null && !p.note ? `<small>${w.askedTs ? 'waiting for ' + esc(it.lane) : 'not checked'}</small>` : p.note ? `<small>${esc(p.note)}</small>` : ''}</div></div>`; }).join('');
  const done = w.ok === w.total, head = done ? 'all OK' : `${w.ok} of ${w.total} OK${w.bad ? ' · ' + w.bad + ' open' : w.pending ? ' · ' + w.pending + ' waiting' : ''}`;
  const btns = done ? `<button class="act y" data-a="close"><kbd>y</kbd> Acknowledge and close</button><button class="act s-notyet" data-a="notyet">Not yet</button>`
    : `<button class="act" disabled>Close it</button>${w.bad ? '<button class="act" data-a="fixit">Fix it first</button>' : ''}<button class="act" data-a="wrap"><kbd>c</kbd>Re-check</button><button class="act" data-a="closeany">Close anyway…</button>`;
  return `<div class="box wrapbox ${done ? 'done' : w.bad ? 'bad' : ''}"><h4>Wrap-up check <span class="muted">${head}</span><button class="flip wfold" data-wrapfold="hide" type="button" title="Hide this box until the next re-check" aria-label="Hide wrap-up check">Hide</button></h4>${rows}<div class="wacts">${btns}</div></div>`;
}
function moveMenu(it) {
  if (it.wall) return note('Cards of a locked tab never move to another lane or tab.');
  if (it.source !== 'amux') { st.pending = { a: 'moveto', it, to: null, q: '', msgId: uuid(), tabMode: true, lanes: st.tabs.filter((t) => !t.locked && t.id !== (it.tab || it.lane)).map((t) => ({ lane: t.id, label: t.label, open: '' })) }; return renderMove(); } // pushed items: only desk's own tab routing changes, nobody is told
  st.pending = { a: 'moveto', it, to: null, q: '', msgId: uuid(), lanes: (st.lanes || []).filter((l) => l.lane !== it.lane) };
  renderMove();
}
function moveMatches(p) { const q = p.q.trim().toLowerCase(); return p.lanes.filter((l) => !q || l.lane.includes(q) || (l.label || '').toLowerCase().includes(q)); }
async function renderMove(focus = true) {
  const p = st.pending, c = $('#confirm'); c.hidden = false;
  if (p.to && p.tabMode) { p.texts = p.texts || {}; c.innerHTML = `Move <b>${esc(p.it.title.slice(0, 80))}</b> to the <b>${esc(p.to)}</b> tab? Only desk's view changes; no lane is told. <button class="act y" data-confirm type="button"><kbd>Enter</kbd> Move</button> <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button><button class="act" data-mvback type="button">Other tab</button>`; return; }
  if (p.to) {
    if (!p.texts) { try { p.texts = await api(`/api/items/${encodeURIComponent(p.it.id)}/action`, { action: 'moveto', to: p.to, preview: true }); } catch (e) { p.err = e.message; } }
    c.innerHTML = `Move <b>${esc(p.it.id)}</b> from ${esc(p.it.lane)} to <b>${esc(p.to)}</b>? <button class="act y" data-confirm type="button"><kbd>Enter</kbd> Move</button> <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button><button class="act" data-mvback type="button">Other lane</button>${p.err ? `<div style="color:var(--needs)">${esc(p.err)}</div>` : p.texts ? `<div class="muted">${esc(p.it.lane)} is told:</div><div class="mvtxt">${esc(p.texts.old)}</div><div class="muted">${esc(p.to)} is told:</div><div class="mvtxt">${esc(p.texts.new)}</div>` : '<div class="muted">…</div>'}`;
    return;
  }
  const m = moveMatches(p);
  c.innerHTML = `Move <b>${esc(p.it.id)}</b> from ${esc(p.it.lane)} to… <kbd>Enter</kbd> pick first <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button><input id="mvq" placeholder="type to filter lanes" value="${esc(p.q)}" autocomplete="off" data-bwignore="true" data-lpignore="true" data-1p-ignore="true" data-form-type="other"><div class="mvlist">${m.map((l, i) => `<button class="act ${i === 0 ? 'y' : ''}" data-mv="${esc(l.lane)}" type="button">${esc(l.label || l.lane)} <span class="muted">${l.open === '' ? '' : l.open + ' open'}</span></button>`).join('') || '<span class="muted">no lane matches</span>'}</div>`;
  if (focus) c.querySelector('#mvq').focus();
}
function snoozeMenu(it) {
  const opts = snoozeOptions(it);
  const def = opts[0][0] === '0' ? opts[0] : opts.find((o) => o[0] === '3');
  st.pending = { a: 'snooze', it, until: def[2], msgId: uuid(), opts };
  renderSnooze();
}
function renderSnooze() {
  const p = st.pending; const c = $('#confirm'); c.hidden = false;
  c.innerHTML = `Snooze "${esc(p.it.title.slice(0, 60))}": ${p.opts.map(([k, label, t]) => `<button class="act ${t === p.until ? 'y' : ''}" data-until="${t}"><kbd>${k}</kbd>${label} <span class="muted">${fmtDay(t)}</span></button>`).join(' ')} <input type="date" id="sdate" class="sdate"> click an option or press its number to snooze · <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button>`;
}
function confirmAct(p) {
  st.pending = { ...p, msgId: uuid() };
  const c = $('#confirm'); c.hidden = false;
  c.innerHTML = `${esc(p.label)}? <button class="act y" data-confirm type="button"><kbd>${p.multiline ? 'Ctrl/⌘+Enter' : 'Enter'}</kbd> Confirm</button> <button class="act" data-cancel type="button"><kbd>⌘.</kbd> Cancel</button>${p.text ? (p.multiline ? '<textarea id="ctext" rows="7" placeholder="the exact text to send">' + esc(p.prefill || '') + '</textarea>' : '<input id="ctext" placeholder="' + (p.needText ? 'your text or paste an image' : 'optional note, paste an image, dictate or type') + '" value="' + esc(p.prefill || '') + '">') + '<button id="cclip" type="button" aria-label="Attach image" title="Attach image">📎</button>' : ''}`;
  (c.querySelector('#ctext') || c.querySelector('input') || document.body).focus();
}
async function runPending() {
  const p = st.pending; if (!p || p.busy) return;
  if (p.a === 'moveto') {
    if (!p.to) { const f = moveMatches(p)[0]; if (f) { p.to = f.lane; p.texts = null; renderMove(); } return; }
    if (!p.texts) return;
    p.busy = true; $('#confirm').insertAdjacentHTML('beforeend', '<div class="muted">moving…</div>');
    if (p.tabMode) { try { await api(`/api/items/${encodeURIComponent(p.it.id)}/action`, { action: 'movetab', tab: p.to }); if (st.pending === p) cancelPending(); note(`Moved to the ${p.to} tab.`); load(); } catch (e) { p.busy = false; $('#confirm').insertAdjacentHTML('beforeend', `<div style="color:var(--needs)">${esc(e.message)}</div>`); } return; }
    try { const r = await api(`/api/items/${encodeURIComponent(p.it.id)}/action`, { action: 'moveto', to: p.to, msgId: p.msgId }); if (st.pending === p) cancelPending(); note(`${p.it.id} moved to ${r.to}.${r.notTold ? ' Could not tell: ' + r.notTold.join('; ') : ' Both lanes were told.'}`); await load(); }
    catch (e) { p.busy = false; $('#confirm').insertAdjacentHTML('beforeend', `<div style="color:var(--needs)">${esc(e.message)}</div>`); }
    return;
  }
  const text = $('#ctext')?.value || '';
  if (p.a === 'decideTime') {
    p.busy = true; $('#confirm').insertAdjacentHTML('beforeend', '<div class="muted">sending…</div>');
    try { const r = await api('/api/time/decisions/send', { lane: p.lane, text, msgId: p.msgId }); if (st.pending === p) cancelPending(); note(r.pending ? 'Handed to amux; the lane takes it when it is free.' : `Told ${p.lane} what to book.`); await load(); }
    catch (e) { p.busy = false; $('#confirm').insertAdjacentHTML('beforeend', `<div style="color:var(--needs)">${esc(e.message)}</div>`); }
    return;
  }
  if (p.a === 'fillTime') {
    p.busy = true; $('#confirm').insertAdjacentHTML('beforeend', '<div class="muted">sending…</div>');
    try { const r = await api('/api/time/fill', { lane: p.lane, dates: p.dates, text, msgId: p.msgId }); if (st.pending === p) cancelPending(); note(r.pending ? 'Handed to amux; the lane takes it when it is free.' : `Asked ${p.lane} to prepare the timesheet. Its proposal will appear here.`); await load(); }
    catch (e) { p.busy = false; $('#confirm').insertAdjacentHTML('beforeend', `<div style="color:var(--needs)">${esc(e.message)}</div>`); }
    return;
  }
  const images = imgIds();
  if (st.imgs.some((m) => !m.id && !m.err)) { note('Image still uploading…'); return; }
  offerLearn(text);
  if (p.needText && !text.trim() && !images.length) return;
  p.busy = true; if (!['snooze', 'pin', 'purpose', 'link', 'rename'].includes(p.a)) st.echo[p.it.id] = { text: ((['ask', 'reply', 'dig', 'process', 'status', 'apply', 'send', 'exact', 'unblock', 'option', 'fixnow'].includes(p.a) || text) ? (text || (images.length ? '' : ({ status: 'Status update, please.', apply: 'Apply the recommendation.', unblock: 'Find a way to unblock this.', fixnow: 'Investigate and fix this now.', option: 'Approve option ' + ((p.index ?? 0) + 1) + '.', exact: 'Show me the exact message, please.' })[p.a] || p.a)) : p.a.toUpperCase()) + images.map((i) => `\n\n![image](/api/upload/${i})`).join(''), ts: Date.now() };
  $('#confirm').insertAdjacentHTML('beforeend', '<div class="muted">sending…</div>');
  try {
    const r = await api(`/api/items/${encodeURIComponent(p.it.id)}/action`, { action: p.a, text, images, msgId: p.msgId, ...(p.a === 'snooze' ? { until: p.until } : {}), ...(p.a === 'option' ? { index: p.index } : {}) });
    if (p.a === 'close') showUndo([p.it]);
    noteRecent(p.it); st.imgs = []; renderAttach(); if (st.pending === p) cancelPending(); // the user may have moved on and opened another box
    if (r.pending) note('Handed to amux. The lane is busy, so it will take it when it can (item shows SENDING…).');
    await load();
  } catch (e) { delete st.echo[p.it.id]; render(); p.busy = false; if (st.pending === p) $('#confirm').insertAdjacentHTML('beforeend', `<div style="color:var(--needs)">${esc(e.message)}</div>`); else note(`Could not send to ${p.it.lane} (${String(p.it.title).slice(0, 40)}): ${e.message}`); }
}
var noteTimer = 0;
st.imgs = [];
function renderAttach() {
  const a = $('#attach'); a.hidden = !st.imgs.length;
  const ready = st.imgs.filter((m) => m.id).length;
  a.innerHTML = (ready ? `<span class="atthint">${ready} file${ready > 1 ? 's' : ''} ready: add a line if you want, then <kbd>Enter</kbd> sends ${ready > 1 ? 'them' : 'it'} into the chat</span>` : '') + st.imgs.map((m, i) => `<span class="th${m.err ? ' err' : ''}">${m.err ? `<b class="fth bad" title="${esc(m.err)}">⚠ ${esc(m.name)}: ${esc(m.err)}</b>` : m.url ? (m.name ? `<b class="fth">📎 ${esc(m.name)}</b>` : `<img src="${esc(m.url)}" alt="">`) : '<i>…</i>'}<button type="button" data-rmimg="${i}" aria-label="Remove image">×</button></span>`).join('');
}
// Anything the paperclip takes may also be pasted, also a PDF pasted from WhatsApp or Files on a phone.
const attachable = (x) => !!x && (x.type.startsWith('image/') || /^application\/(pdf|json|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)$/.test(x.type) || /^text\/(plain|csv|markdown)$/.test(x.type) || /\.(pdf|csv|txt|md|json|xlsx|xls)$/i.test(x.name || ''));
const filesOf = (cd) => { if (!cd) return []; let fs = [...(cd.files || [])]; if (!fs.length) fs = [...(cd.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean); return fs; };
const pastedFiles = (e) => filesOf(e.clipboardData || e.dataTransfer).filter(attachable);
// When a paste carries something we cannot take, say what arrived, so it is visible why (iOS sometimes hands over only a name).
const pasteWhy = (e) => { const cd = e.clipboardData || e.dataTransfer; if (!cd) return 'no clipboard data'; const fs = filesOf(cd), types = [...(cd.types || [])].join(', ') || 'nothing', txt = (cd.getData?.('text/plain') || '').trim(); return `Paste gave ${fs.length ? fs.map((f) => (f.name || 'file') + ' (' + (f.type || '?') + ')').join(', ') : 'no file'}; types: ${types}${txt ? '; text: ' + txt.slice(0, 60) : ''}`; };
function onPaste(e) { const fs = pastedFiles(e); if (fs.length) { e.preventDefault(); addImages(fs); return; } const cd = e.clipboardData; if (cd && !(cd.types || []).length && !filesOf(cd).length) { st.imgs.push({ url: '', id: '', err: 'iOS gave desk nothing to paste. It does not hand a file from another app (a PDF from WhatsApp) to a web page. Save it first: WhatsApp > Share > Save to Files, then tap the paperclip here and pick it from Files', name: 'Paste' }); renderAttach(); return; } if (cd && (filesOf(cd).length || [...(cd.types || [])].some((t) => t === 'Files' || t.startsWith('application/')))) { st.imgs.push({ url: '', id: '', err: pasteWhy(e) + '. Use the paperclip to attach it.', name: 'Paste' }); renderAttach(); } }
async function addImages(files) {
  const all = [...files].filter(attachable);
  const room = Math.max(0, 20 - st.imgs.length); if (all.length > room) note(`Max 20 files per message: ${all.length - room} not added`);
  for (const f of all.slice(0, room)) {
    const m = { url: '', id: '' }; st.imgs.push(m); renderAttach();
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream', 'x-filename': encodeURIComponent(f.name || '') }, body: f });
      const j = await r.json(); if (!r.ok) throw new Error(j.error || 'upload failed');
      m.id = j.id; m.url = j.url; if (!f.type.startsWith('image/')) m.name = f.name || j.id;
    } catch (e) { m.err = e.message; m.name = f.name || 'file'; note(e.message); }
    renderAttach();
  }
}
const imgIds = () => st.imgs.filter((m) => m.id).map((m) => m.id);
$('#cmd').addEventListener('paste', onPaste);
// iOS: the keyboard's "Paste from <app>" suggestion can arrive as beforeinput with a dataTransfer instead of a paste event.
$('#cmd').addEventListener('beforeinput', (e) => { if (e.inputType !== 'insertFromPaste' && e.inputType !== 'insertFromDrop') return; const fs = pastedFiles(e); if (fs.length) { e.preventDefault(); addImages(fs); } else if (e.dataTransfer && [...(e.dataTransfer.types || [])].some((t) => t === 'Files' || t.startsWith('application/'))) { st.imgs.push({ url: '', id: '', err: pasteWhy(e) + '. Use the paperclip to attach it.', name: 'Paste' }); renderAttach(); } });
$('#composer').addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
$('#composer').addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addImages(e.dataTransfer.files); } });
document.addEventListener('paste', (e) => { if (e.target?.id !== 'ctext') return; const fs = pastedFiles(e); if (fs.length) { e.preventDefault(); addImages(fs); } });
$('#confirm').addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
$('#confirm').addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addImages(e.dataTransfer.files); } });
$('#confirm').addEventListener('click', (e) => { if (e.target.closest('#cclip')) $('#file').click(); });
$('#clip').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', (e) => { addImages(e.target.files); e.target.value = ''; });
$('#attach').addEventListener('click', (e) => { const b = e.target.closest('[data-rmimg]'); if (b) { st.imgs.splice(+b.dataset.rmimg, 1); renderAttach(); } });
const autoGrow = () => { const c = $('#cmd'); c.style.height = 'auto'; c.style.height = Math.min(c.scrollHeight, 140) + 'px'; };
$('#cmd').addEventListener('input', autoGrow);
const wallLane = (tab) => Object.entries(st.wallLanes || {}).find(([, w]) => w === tab)?.[0]; // the locked tabs have no lane list, but an empty one still writes to its lane
const tabLane = () => (st.items[st.sel] ? null : st.tabs.find((t) => t.id === st.tab)?.lanes?.[0] || wallLane(st.tab) || null); // an empty tab still has a lane to write to
const defaultPh = () => { const c = st.items[st.sel]; const tl = tabLane(); return c ? `Message ${c.routeLane || c.lane}…` : tl ? `Message ${tl}…` : 'to <lane>: message'; };
function toast(t) { let b = document.getElementById('toast'); if (!b) { b = document.createElement('div'); b.id = 'toast'; b.setAttribute('role', 'status'); b.setAttribute('aria-live', 'polite'); document.body.appendChild(b); } b.textContent = t; b.classList.add('on'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('on'), 6000); }
function note(t) { const c = $('#cmd'); c.placeholder = t; clearTimeout(noteTimer); noteTimer = setTimeout(() => { noteTimer = 0; c.placeholder = defaultPh(); }, 8000); }
function cancelPending() { if (st.compose) { st.compose = null; $('#cmd').placeholder = defaultPh(); } st.pending = null; $('#confirm').hidden = true; $('#cmd').blur(); document.activeElement?.blur(); }

// Esc exits Safari full screen on macOS, so cancel/close also answers to the Mac standard ⌘. (Ctrl+. elsewhere) and Ctrl+[.
const isCancel = (e) => e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === '.') || (e.ctrlKey && e.key === '[');
// Focus mode (Z): hide the tab bar and the list, keep only the card and the composer. Remembered; Esc or Z leaves.
let zen = localStorage.getItem('desk.zen') === '1';
const closeTools = () => document.getElementById('tsheet')?.remove();
const applyZen = () => { document.documentElement.classList.toggle('zen', zen); document.querySelectorAll('[data-zen]').forEach((b) => b.setAttribute('aria-pressed', String(zen))); };
const toggleZen = (on) => { zen = on === undefined ? !zen : !!on; localStorage.setItem('desk.zen', zen ? '1' : '0'); applyZen(); };
applyZen();
// Left sidebar on/off (desktop): hides only the list, tabs and the red bar stay.
const applySide = () => document.documentElement.classList.toggle('nolist', localStorage.getItem('desk.hideList') === '1');
function toggleSide() { if (isPhone()) return; const on = localStorage.getItem('desk.hideList') !== '1'; localStorage.setItem('desk.hideList', on ? '1' : '0'); applySide(); note(on ? 'Left sidebar hidden. B shows it again.' : 'Left sidebar shown.'); }
applySide();
// After a message went out, leave the box on desktop so the navigation keys (j, k, r, a, ...) work again at once. Phones keep the keyboard for a follow-up.
function leaveBox() { if (matchMedia('(min-width:821px)').matches && document.activeElement?.id === 'cmd') document.activeElement.blur(); }
document.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.shiftKey && window.deskDictation?.active()) window.deskDictation.stopForEnter();
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (isCancel(e) && st.menu) { e.preventDefault(); st.menu = ''; render(); return; }
  if (isCancel(e) && $('#dictpanel') && !$('#dictpanel').hidden) { e.preventDefault(); $('#dictpanel').hidden = true; return; }
  if (isCancel(e) && zen && !document.getElementById('lightbox') && !st.pending && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) { e.preventDefault(); toggleZen(false); return; }
  if (isCancel(e)) { e.preventDefault(); document.getElementById('lightbox')?.remove(); $('#help').hidden = true; if (st.pending || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) cancelPending(); else closeDetail(); return; }
  if (st.pending?.a === 'snooze' && /^[0-5]$/.test(e.key) && document.activeElement?.tagName !== 'INPUT') { const o = st.pending.opts.find((x) => x[0] === e.key); if (o) { e.preventDefault(); st.pending.until = o[2]; runPending(); } return; }
  // A confirm box above the composer must not swallow Enter or the Send button of the composer itself (it sends the typed message; the confirm stays open).
  if (e.key === 'Enter' && st.pending && e.target?.id !== 'cmd') { if (e.target?.tagName === 'TEXTAREA' && !(e.metaKey || e.ctrlKey)) return; e.preventDefault(); return runPending(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#cmd').focus(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); return openSwitcher(); } // quick switch
  if (typing && document.activeElement.id === 'cmd' && e.key === 'Enter') {
    if (e.shiftKey) return; // Shift+Enter = new line
    e.preventDefault(); const text = $('#cmd').value.trim(); const images = imgIds(); if (!text && !images.length) return; { const tn = !images.length && themeCommand(text); if (tn) { $('#cmd').value = ''; autoGrow(); note(tn); return; } } if (st.imgs.some((m) => !m.id && !m.err)) { note('Image still uploading…'); return; }
    // One send at a time per card, not one for the whole page: you can write to the next card while the first is still going out.
    const cur = st.items[st.sel], bkey = st.compose ? 'new' : cur ? cur.id : 'cmd'; st.busy ||= new Set(); if (st.busy.has(bkey)) return; st.busy.add(bkey); offerLearn($('#cmd').value);
    if (st.compose) { try { await sendNew(text, images); leaveBox(); } catch (er) { note(er.message); } finally { st.busy.delete(bkey); } return; }
    const sid = bkey + '|' + text, mid = ((st.sendIds ||= {})[sid] ||= uuid()); // same card and text = same send (a retry is never delivered twice); another card gets its own id
    const toCmd = /^\s*to\s+[\w-]+\s*:/i.test(text);
    try {
      if (!toCmd && cur) { // chat: a plain message goes to the lane of the item on screen, as a reply
        st.echo[cur.id] = { text: text + images.map((i) => /\.(png|jpg|gif|webp)$/.test(i) ? `\n\n![image](/api/upload/${i})` : `\n\n[📎 file](/api/upload/${i})`).join(''), ts: Date.now() }; st.imgs = []; renderAttach(); $('#cmd').value = ''; autoGrow(); render();
        const r = await api(`/api/items/${encodeURIComponent(cur.id)}/action`, { action: 'reply', text, images, msgId: mid }); delete st.sendIds[sid];
        if (r.pending) note('Handed to amux, the lane is busy: delivered when it takes it.');
        await load();
      } else { const r = await api('/api/command', { text: !toCmd && tabLane() ? `to ${tabLane()}: ${text}` : text, images, msgId: mid }); delete st.sendIds[sid]; st.imgs = []; renderAttach(); $('#cmd').value = ''; autoGrow(); note(r.pending ? 'Handed to amux, the lane is busy: delivered when it takes it.' : 'sent'); }
      leaveBox();
    } catch (er) {
      const same = !cur || st.items[st.sel]?.id === cur.id;
      if (cur) { delete st.echo[cur.id]; if (same) { $('#cmd').value = text; if (images.length) { st.imgs = images.map((id) => ({ id, url: '/api/upload/' + id })); renderAttach(); } autoGrow(); } else (st.unsent ||= {})[cur.id] = { text, images }; render(); }
      note(same ? er.message : `Could not send to ${cur.lane} (${String(cur.title).slice(0, 40)}): ${er.message}. Your text is kept: open that card to get it back.`);
    } finally { st.busy.delete(bkey); }
    return;
  }
  if ((['PageDown', 'PageUp', 'Home', 'End'].includes(e.key) && !e.shiftKey || e.key === ' ' && !typing && !document.activeElement?.closest('button,summary,a,[role=button]')) && !e.ctrlKey && !e.metaKey && !e.altKey && !document.getElementById('lightbox') && $('#help')?.hidden !== false) {
    const cmd = document.activeElement?.id === 'cmd' ? document.activeElement : null;
    const own = cmd && cmd.scrollHeight > cmd.clientHeight + 1; // a long message keeps its own paging
    const other = typing && !cmd;
    const box = [$('#detail'), $('#detail .dchat')].find((el) => el && el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY));
    if (box && !own && !other && !(cmd && (e.key === 'Home' || e.key === 'End'))) {
      e.preventDefault();
      const top = e.key === 'Home' ? 0 : e.key === 'End' ? box.scrollHeight : box.scrollTop + ((e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) ? 1 : -1) * box.clientHeight * 0.85;
      box.scrollTo({ top, behavior: 'smooth' }); return;
    }
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (ibx.open) { if (inboxKey(e)) e.preventDefault(); return; } // the panel owns the keys while it is open
  if (e.key === 'i') { e.preventDefault(); return openInbox(true); } // notifications: n is taken (No on a card)
  if (e.key === 'P') { e.preventDefault(); return refreshProposals(); } // refresh the timesheet proposals from every calendar entry
  if (e.key === 'T') { e.preventDefault(); if (st.timeOpen) { st.timeOpen = false; render(); return; } if (st.time?.length) { st.timeOpen = true; render(); openDetail(); } return; } // the Time panel
  const tabs = tabList();
  const gotoTab = (n) => { const t = tabs[(n + tabs.length) % tabs.length]; st.tab = t.id; st.sel = 0; load(); };
  const tabIdx = Math.max(0, tabs.findIndex((t) => t.id === st.tab));
  const move = (n) => { st.sel = Math.max(0, Math.min(st.items.length - 1, n)); render(); };
  if (e.key === 'b') { e.preventDefault(); return toggleSide(); } // hide / show the left sidebar
  if (e.key === 'A') { e.preventDefault(); return alertAckAll(); } // red bar: acknowledge all
  if (e.key === 'O') { e.preventDefault(); return alertOpenFirst(); } // red bar: open the first customer item
  if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); return gotoTab(tabIdx + 1); }
  if (e.key === 'ArrowLeft' || e.key === 'h' || e.key === 'Tab' && e.shiftKey) { e.preventDefault(); return gotoTab(tabIdx - 1); }
  if (e.key === 'H' || e.key === 'L') { e.preventDefault(); return moveTab(e.key === 'H' ? -1 : 1); }
  if (e.key === 'ArrowDown') { e.preventDefault(); return move(st.sel + 1); }
  if (e.key === 'ArrowUp') { e.preventDefault(); return move(st.sel - 1); }
  if (e.key === 'g') { e.preventDefault(); return openGo(); } // g then one letter; the first item is Home
  if (e.key === 'Home') { e.preventDefault(); return move(0); }
  if (e.key === 'G' || e.key === 'End') { e.preventDefault(); return move(st.items.length - 1); }
  if (e.key === ']' || e.key === '[') { const i = FILTERS.findIndex(([id]) => id === st.filter); st.filter = FILTERS[(i + (e.key === ']' ? 1 : FILTERS.length - 1)) % FILTERS.length][0]; st.sel = 0; load(); return; }
  if (e.key === 'M') { e.preventDefault(); cycleMode(); return note(`Mode: ${mode}`); } // Shift+M cycles auto / light / dark
  if (e.key === 'V') { e.preventDefault(); cycleTheme(); return note(`Theme: ${theme}`); } // Shift+V cycles the theme
  if (e.key === 'R') { e.preventDefault(); return doRefresh(); }
  if (e.key === 'F') { e.preventDefault(); const it = st.items[st.sel]; return it && ['replied', 'waiting'].includes(it.status) && !it.standing ? doNudge({ itemId: it.id }) : doNudge({ global: true }); } // check for replies: this card, or every lane when the card is not waiting
  if (e.key === 'Q') { e.preventDefault(); return doNudge({ global: true }); } // check all lanes and cards for replies
  const map = Object.fromEntries(Object.entries(ACTION_KEYS).map(([a, k]) => [k, a]));
  if (map[e.key]) { e.preventDefault(); return startAction(map[e.key]); }
  if (e.key === 'j') move(st.sel + 1);
  else if (e.key === 'k') move(st.sel - 1);
  else if (e.key === 'f') { const i = FILTERS.findIndex(([id]) => id === st.filter); st.filter = FILTERS[(i + 1) % FILTERS.length][0]; st.sel = 0; load(); }
  else if (e.key === '`') { e.preventDefault(); flipRecent(); }
  else if (e.key === 'z') { e.preventDefault(); toggleZen(); }
  else if (e.key === '+' || e.key === '=') bumpSize(1);
  else if (e.key === '-') bumpSize(-1);
  else if (e.key === 'N') { e.preventDefault(); startNew(); }
  else if (e.key === '/') { e.preventDefault(); $('#cmd').focus(); }
  else if (e.key === '?') { const h = $('#help'); h.hidden = !h.hidden; h.innerHTML = `<div>${KEYS.map(([k, d]) => `<p><kbd>${k}</kbd> ${d}</p>`).join('')}<p class="muted">Dictation: the 🎙 button or your system dictation; Enter sends what is in the box.</p><p class="muted">desk v${esc(st.version || '?')}</p></div>`; }
});
document.addEventListener('input', (e) => { if (e.target.id === 'mvq' && st.pending?.a === 'moveto') { st.pending.q = e.target.value; const pos = e.target.selectionStart; renderMove(); const i = $('#mvq'); i.setSelectionRange(pos, pos); } });
document.addEventListener('change', (e) => { if (e.target.id === 'sdate' && st.pending?.a === 'snooze' && e.target.value) { const [y, m, d] = e.target.value.split('-').map(Number); st.pending.until = new Date(y, m - 1, d, 8, 0).getTime(); runPending(); } });
const srcName = (x) => `${x.lane} (${x.source})`;
// Recheck now: read the monitor again right away and say what changed.
async function doWatchRecheck(lane) {
  if (st.recheck_busy) return;
  st.recheck_busy = lane; render();
  try {
    const r = await api('/api/watch/recheck', { lane });
    note(`${lane}: ${r.open} open${r.resolved ? `, ${r.resolved} newly resolved` : ', none newly resolved'}`);
  } catch (e) { note('Recheck failed: ' + e.message); }
  st.recheck_busy = null; await load();
}
// One line: sources grouped by lane, "northwind: desk, issue", the time of the last check at the end.
const srcGroups = (arr) => { const g = new Map(); for (const x of arr) g.set(x.lane, [...(g.get(x.lane) || []), x.source]); return [...g].map(([l, k]) => k.length > 3 ? `${laneBtn(l)}: ${k.length} sources` : `${laneBtn(l)}: ${esc(k.join(', '))}`).join('; '); };
function srcSummary(srcs, bad, amuxBad, newest) {
  const refr = srcs.filter((x) => x.refreshing), stale = srcs.filter((x) => x.stale && !x.refreshing), kinds = [...new Set(srcs.map((x) => x.source))];
  const amux = amuxBad ? 'amux: ' + esc(st.amux) + ' · ' : '';
  const checked = newest ? ' · ' + fmtTime(newest) : '';
  if (refr.length) return `↻ ${amux}${srcGroups(refr)}…${checked}`;
  if (stale.length) return `● ${amux}Not reporting: ${srcGroups(stale)}${checked}`;
  return `● ${amux}All fresh · ${esc(kinds.join(', ') || 'no sources')}${checked}`;
}
async function saveTabOrder(body) {
  try { const r = await api('/api/taborder', body); st.tabOrder = r.tabOrder || []; render(); } catch (e) { note(e.message); }
}
async function moveTab(dir) {
  const ids = tabList().map((t) => t.id).filter((x) => x !== 'focus'), i = ids.indexOf(st.tab), j = i + dir;
  if (st.tab === 'focus') return note('Focus is always the first tab.');
  if (i < 0 || j < 0 || j >= ids.length) return note(`${tabList()[i + 1]?.label || 'Tab'} is already ${dir < 0 ? 'first' : 'last'}.`);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  st.tabOrder = ids; render(); // show it at once, the server confirms
  await saveTabOrder({ order: ids });
  note(`${tabList()[j + 1].label} is now tab ${j + 2}.`);
}
const NUDGE_LIVE_MS = 90000; // how long a check shows as running
const nudgeLive = () => Object.entries(st.nudges || {}).filter(([, v]) => Date.now() - v.ts < NUDGE_LIVE_MS).map(([lane, v]) => ({ lane, ...v }));
const nudgeItemLive = (it) => nudgeLive().some((v) => v.lane === (it.routeLane || it.lane) && (v.ids || []).includes(it.id));
let nudgeTimer = 0;
function nudgeWatch() { clearTimeout(nudgeTimer); const l = nudgeLive(); if (!l.length) return; const left = Math.min(...l.map((v) => v.ts + NUDGE_LIVE_MS - Date.now())); nudgeTimer = setTimeout(() => { const all = Object.values(st.nudges || {}), nw = all.reduce((m, v) => m + (v.replies || 0), 0); render(); note(nw ? `Check for replies finished: ${nw} new.` : 'Check for replies finished: nothing new yet.'); nudgeWatch(); }, Math.max(500, left + 300)); }
function nudgeRow() {
  const n = Object.entries(st.nudges || {}).sort((a, b) => b[1].ts - a[1].ts), last = n[0]?.[1];
  const sum = last ? ` <span class="muted">asked ${fmtTime(last.ts)}: ${n.reduce((m, [, v]) => m + v.replies, 0)} new of ${n.reduce((m, [, v]) => m + v.asked, 0)} waiting</span>` : '';
  const live = nudgeLive(), liveTxt = st.nudgeBusy || live.length ? ` <span class="nudging"><i class="spinner"></i>checking ${live.length ? esc(live.map((v) => v.lane).join(', ')) : '…'}</span>` : sum;
  return `<div class="wrow nudgerow"><span>✉ Replies${liveTxt}</span>${[['slack', 'Slack'], ['chat', 'Chat'], ['mail', 'Mail'], ['', 'All']].map(([c, l]) => `<button class="mbtn" data-nudge="${c}" type="button" ${st.nudgeBusy ? 'disabled' : ''}>${l}</button>`).join('')}<button class="mbtn" data-nudgeauto="1" type="button" title="Weekdays 08:00 to 18:00, every 2 h, cards waiting more than 4 h">Auto: ${st.nudgeAuto ? 'on' : 'off'}</button></div>`;
}
async function doNudge({ channel = '', itemId = '', global = false } = {}) {
  if (st.nudgeBusy) return; st.nudgeBusy = true; toast('Asking the lanes for new replies…'); render();
  try {
    const r = await api('/api/nudge', { scope: itemId ? 'item' : 'tab', tab: global || st.tab === 'focus' ? 'all' : st.tab, itemId: itemId || undefined, channels: channel ? [channel] : [], msgId: uuid() });
    if (r.fast) { const w = st.sweep; note(w?.ts ? `Plan agenda from the last sweep, ${agoMs(w.ts)}. Use Sweep now for a full sweep; it runs in the background.` : 'No sweep yet. Use Sweep now to ask the plan lane.'); await load(); return; } // the Plan tab answers from the last sweep in a moment
    const asked = r.lanes.filter((l) => !l.error && !l.skipped), skipped = r.lanes.filter((l) => l.skipped), failed = r.lanes.filter((l) => l.error);
    const msg = failed.length ? `Could not ask ${failed.map((l) => l.lane).join(', ')}: ${failed[0].error}` : asked.length ? `Checking for replies: asked ${asked.map((l) => `${l.lane} (${l.count})`).join(', ')}${skipped.length ? `, ${skipped.length} more already running` : ''}. Read-only, nothing is sent.` : `Still checking: ${skipped.map((l) => l.lane).join(', ')} were asked moments ago. Wait for the result here.`;
    note(msg); toast(msg);
    await load();
  } catch (e) { note(e.message); } finally { st.nudgeBusy = false; render(); }
}
// The plan lane's last full sweep: the agenda Refresh answers from, with its age. The sweep itself runs on the lane's schedule or when asked here.
function sweepBox() {
  const w = st.sweep; if (st.tab !== 'plan' || !w) return '';
  const asked = w.askedTs && w.askedTs > (w.ts || 0), btn = asked ? `<span class="muted">sweeping… asked ${fmtTime(w.askedTs)}</span>` : '<button class="act" data-sweepask type="button" title="Ask the plan lane for a full source sweep now. It runs in the background.">⟳ Sweep now</button>';
  if (w.missing || w.broken || !w.ts) return `<div class="day">PLAN AGENDA</div><div class="sweepbox"><div>${w.broken ? 'The sweep file cannot be read.' : 'No sweep yet.'} The plan lane writes it after each sweep.</div><div class="fillrow">${btn}</div></div>`;
  const old = Date.now() - w.ts > 26 * 3600e3, dn = (d) => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const chips = (w.sources || []).map((x) => `<span class="src ${x.status === 'ok' ? '' : 'stale'}" title="${esc(x.name)} ${esc(x.status)}, checked ${fmtTime(x.ts)}">${esc(x.name)}${x.status === 'ok' ? '' : ' · ' + esc(x.status)}</span>`).join('');
  const calls = (w.calls || []).map((c) => `<li>${esc(dn(c.date))} ${esc(c.start || '')}${c.end ? '–' + esc(c.end) : ''} · ${c.online ? 'online' : 'onsite'} · ${esc(c.name || '')}</li>`).join('');
  return `<div class="day">PLAN AGENDA</div><div class="sweepbox"><div><b>Swept ${esc(agoMs(w.ts))}</b>${old ? ' <b class="bad">(older than a day)</b>' : ''} · ${w.range?.from ? esc(dn(w.range.from)) + ' to ' + esc(dn(w.range.to || w.range.from)) : 'range unknown'} · ${(w.calls || []).length} call${(w.calls || []).length === 1 ? '' : 's'}</div>${chips ? `<div class="srclist">${chips}</div>` : ''}${calls ? `<details><summary>Calls</summary><ul class="sweepcalls">${calls}</ul></details>` : ''}<div class="fillrow">${btn}</div></div>`;
}
async function doRefresh() {
  if (st.refreshBusy) return; st.refreshBusy = true;
  try {
    const r = await api('/api/refresh', { tab: st.tab === 'focus' ? 'all' : st.tab, msgId: uuid() });
    const asked = r.lanes.filter((l) => !l.error && !l.skipped).map((l) => l.lane), skipped = r.lanes.filter((l) => l.skipped).map((l) => l.lane), failed = r.lanes.filter((l) => l.error);
    note(failed.length ? `Could not ask ${failed.map((l) => l.lane).join(', ')}: ${failed[0].error}` : asked.length ? `Asked ${asked.map((l) => { const k = st.sources.filter((x) => x.lane === l).map((x) => x.source); return k.length ? `${l} (${k.join(', ')})` : l; }).join(', ')} to re-check their sources. Each shows "refreshing…" until it reports back.` : `${skipped.join(', ')} was just asked.`);
    await load();
  } catch (e) { note(e.message); } finally { st.refreshBusy = false; }
}
fetch('/healthz').then((r) => r.json()).then((h) => { st.version = h.version; }).catch(() => {});
document.addEventListener('click', async (e) => {
  const cp = e.target.closest('[data-cp]');
  if (cp) {
    e.stopPropagation(); const [idx, sec] = cp.dataset.cp.split('|'); const it = st.items[Number(idx)]; if (!it) return;
    try { await copyText(refText(it, sec, location.origin)); cp.classList.add('done'); cp.textContent = '✓'; setTimeout(() => { cp.classList.remove('done'); cp.textContent = '⧉'; }, 1400); note(`Copied a reference to ${sec ? 'this box' : 'this item'}: paste it anywhere (a lane can open the link or read the id).`); }
    catch { note('Could not copy here: select the title and copy it instead.'); }
    return;
  }
  if (e.target.closest('[data-rawtoggle]')) { st.rawDraft = !st.rawDraft; renderDetail(); return; }
  const wf = e.target.closest('[data-wrapfold]');
  if (wf) { const it = st.items[st.sel]; if (it?.wrap) { const m = wrapFolded(); if (wf.dataset.wrapfold === 'hide') m[it.id] = wrapKey(it.wrap); else delete m[it.id]; localStorage.setItem('desk.wrapFold', JSON.stringify(m)); renderDetail(); } return; }
  if (e.target.closest('[data-older]')) { const cur = st.items[st.sel]; if (cur) { (st.older ||= {})[cur.id] = true; renderDetail(); } return; }
  if (e.target.closest('[data-flip]')) { newestFirst = !newestFirst; localStorage.setItem('desk.newestFirst', newestFirst ? '1' : '0'); renderDetail(); return; }
  if (e.target.closest('#jump')) { const d = scroller($('#detail')); d.scrollTo({ top: d.scrollHeight, behavior: 'smooth' }); return; }
  const sh = e.target.closest('[data-share]');
  if (sh) { shareFile(sh.dataset.share).then((how) => { if (how === 'link') note('This phone cannot share the file itself, so the link was shared.'); if (how === 'download') note('Sharing is not available here, so the file was downloaded.'); }).catch((err) => note(err.message)); return; }
  const zi = e.target.closest('img.zoomable');
  if (zi) { openLightbox(zi); return; }
  const cc = e.target.closest('[data-copycode]');
  if (cc) { try { await copyText(cc.closest('.code').querySelector('code').textContent); cc.textContent = 'copied'; cc.classList.add('done'); setTimeout(() => { cc.textContent = 'copy'; cc.classList.remove('done'); }, 1400); } catch { cc.textContent = 'select + copy'; } return; }
  if (e.target.closest('[data-back]')) { closeDetail(); return; }
  const sp = e.target.closest('[data-step]'); if (sp) { st.sel = Math.max(0, Math.min(st.items.length - 1, st.sel + Number(sp.dataset.step))); render(); $('#detail').scrollTop = 0; return; }
  const mb = e.target.closest('[data-menu]');
  if (mb) { st.menu = st.menu === mb.dataset.menu ? '' : mb.dataset.menu; render(); return; }
  if (e.target.closest('#timegap')) { const x = st.timeGaps?.[0]; if (x) openItem(x.id); return; }
  if (e.target.closest('#timebar')) { st.timeOpen = true; const ti = st.items.findIndex((i) => /timesheet|time tracking/i.test(`${i.title} ${i.topic || ''}`)); if (ti >= 0) st.sel = ti; render(); openDetail(); return; }
  const tm = e.target.closest('[data-tmode]'); if (tm) { st.timeMode = tm.dataset.tmode; render(); return; }
  const mn = e.target.closest('[data-mnav]'); if (mn) { const [Y, M] = (st.timeMonth || new Date().toLocaleDateString('sv-SE').slice(0, 7)).split('-').map(Number); const d = new Date(Y, M - 1 + Number(mn.dataset.mnav), 1); st.timeMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; st.timeDay = null; render(); return; }
  const td = e.target.closest('[data-tday]'); if (td) { st.timeDay = td.dataset.tday; render(); return; }
  const fd = e.target.closest('[data-fillday]'); if (fd) { const [ln, dt] = fd.dataset.fillday.split('|'); startFill(ln, dt); return; }
  if (e.target.closest('[data-confirm]')) { runPending(); return; } // phones have no Enter key: a visible button
  const ob = e.target.closest('[data-opt]');
  if (ob) { const it = st.items[st.sel], i = Number(ob.dataset.opt), x = it?.options?.list?.[i]; if (x) confirmAct({ a: 'option', index: i, it, text: true, needText: false, label: `Approve option ${i + 1}: ${x.label}${x.outward ? ' (anything outward comes back as a draft)' : ''}` }); return; }
  { const tb = e.target.closest('[data-ftools]'), sh = document.getElementById('tsheet'); // phone Tools sheet: its own element on the page, so a re-render or the sticky chip row cannot lose or clip it
    if (tb) { const fact = document.querySelector('.fbar .fact'); if (!fact) return; closeTools(); const d = document.createElement('div'); d.id = 'tsheet'; const br = tb.getBoundingClientRect(); d.style.setProperty('--tsx', Math.max(8, Math.min(br.left, innerWidth - 336)) + 'px'); d.style.setProperty('--tsy', (br.bottom + 6) + 'px'); d.innerHTML = '<div class="tback" data-tclose></div><div class="tpanel" role="menu">' + fact.innerHTML + '</div>'; document.body.appendChild(d); return; }
    if (sh && (e.target.closest('[data-tclose]') || e.target.closest('#tsheet button'))) closeTools(); }
  if (e.target.closest('[data-zen]')) { toggleZen(); return; }
  if (e.target.closest('#send')) { const c = $('#cmd'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return; } // iPhone: Enter is not always delivered as a key, so a button sends too
  if (e.target.closest('[data-newsend]')) { const c = $('#cmd'); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return; }
  if (e.target.closest('[data-cancel]')) { const dp = $('#dictpanel'); if (dp && !dp.hidden && e.target.closest('#dictpanel')) { dp.hidden = true; return; } cancelPending(); return; }
  const ap = e.target.closest('[data-approvemsg]'); if (ap) { const it = st.items[st.sel]; if (it && !ap.disabled) { ap.disabled = true; ap.textContent = 'Approving…'; api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'approve', text: ap.dataset.approvemsg, msgId: uuid() }).then(load).catch((er) => { ap.disabled = false; note(er.message); }); } return; }
  if (e.target.closest('#dictbtn')) { openDictPanel(); return; }
  if (e.target.closest('#tabreset')) { saveTabOrder({ reset: true }).then(() => note('Tab order reset.')); return; }
  const dd = e.target.closest('[data-dictdel]'); if (dd) { saveDict({ from: dd.dataset.dictdel, remove: true }).catch((er) => note(er.message)); return; }
  const lr = e.target.closest('[data-learn]'); if (lr) { const bar = $('#learn'), fx = bar?._fixes || [], w = lr.dataset.learn; const pick = w === 'all' ? fx : w === 'no' ? [] : [fx[Number(w)]]; Promise.all(pick.filter(Boolean).map((f) => saveDict(f))).then(() => { if (pick.length) note(`Remembered ${pick.length} fix${pick.length > 1 ? 'es' : ''}.`); }).catch((er) => note(er.message)); if (w === 'all' || w === 'no') { clearTimeout(bar?._t); bar?.remove(); } else lr.remove(); return; }
  const pl = e.target.closest('[data-plater]'); if (pl) { st.timeMode = 'month'; st.timeMonth = pl.dataset.plater.slice(0, 7); st.timeDay = pl.dataset.plater; render(); return; }
  const pr = e.target.closest('[data-tprefresh]'); if (pr) { refreshProposals(pr.dataset.tprefresh); return; }
  const fb = e.target.closest('[data-fill]'); if (fb) { startFill(fb.dataset.fill); return; }
  const sendTime = (ln, only) => api('/api/time/decisions/send', { lane: ln, only, msgId: uuid() }).then((r) => { note(r.pending ? 'Handed to amux; the lane books it when it is free.' : `Told ${ln} to book it.`); return load(); }).catch((x) => note(x.message));
  const pd = e.target.closest('[data-pdec]'); if (pd) { const [ln, key, v] = pd.dataset.pdec.split('|'), b = st.time.find((x) => x.lane === ln), cur = b?.decisions?.[key]; api('/api/time/decide', { lane: ln, key, value: cur === v ? null : v }).then(() => cur !== v && v === 'yes' ? sendTime(ln, [key]) : load()).catch((x) => note(x.message)); return; } // approve books at once
  const pa = e.target.closest('[data-pall]'); if (pa) { const [ln, v] = pa.dataset.pall.split('|'); api('/api/time/decide', { lane: ln, all: true, value: v || null }).then(() => v === 'yes' ? sendTime(ln) : load()).catch((x) => note(x.message)); return; }
  const ps = e.target.closest('[data-psend]'); if (ps) { sendTime(ps.dataset.psend); return; }
  if (e.target.closest('[data-closetime]')) { st.timeOpen = false; render(); return; }
  if (e.target.closest('[data-srcs]')) { st.srcOpen = !st.srcOpen; render(); return; }
  if (st.menu && !e.target.closest('#vmenu')) { st.menu = ''; render(); }
  const ct = e.target.closest('[data-ctoggle]'); if (ct) { const id = ct.dataset.ctoggle; st.causeOpen.has(id) ? st.causeOpen.delete(id) : st.causeOpen.add(id); render(); return; }
  const cu = e.target.closest('[data-cunlink]'); if (cu) { api(`/api/items/${encodeURIComponent(cu.dataset.cunlink)}/action`, { action: 'unexplain' }).then(load).catch((er) => note(er.message)); return; }
  const gt = e.target.closest('[data-gtoggle]'); if (gt) { const id = gt.dataset.gtoggle; st.grpOpen.has(id) ? st.grpOpen.delete(id) : st.grpOpen.add(id); render(); return; }
  const gs = e.target.closest('[data-gsolve]'); if (gs) { const g = st.groups[gs.dataset.gsolve]; if (g) groupSolve(g); return; }
  const ga = e.target.closest('[data-gask]'); if (ga) { const g = st.groups[ga.dataset.gask]; if (g) groupAsk(g); return; }
  const wr = e.target.closest('[data-wrecheck]');
  if (wr) { doWatchRecheck(wr.dataset.wrecheck); return; }
  if (e.target.closest('[data-sweepask]')) { api('/api/sweep/ask', { msgId: uuid() }).then((r) => { note(r.skipped ? 'The sweep is already running.' : 'Asked the plan lane for a full sweep. It runs in the background; the age above updates when it is done.'); return load(); }).catch((er) => note(er.message)); return; }
  if (e.target.closest('[data-refresh]')) { doRefresh(); return; }
  if (e.target.closest('[data-nudgeauto]')) { api('/api/nudge/auto', { on: !st.nudgeAuto }).then(load).catch((er) => note(er.message)); return; }
  if (e.target.closest('#nudgeAll')) { doNudge({ global: true }); return; }
  const nb = e.target.closest('[data-nudge]'); if (nb) { doNudge({ channel: nb.dataset.nudge }); return; }
  if (e.target.closest('[data-nudge-item]')) { const it = st.items[st.sel]; if (it) doNudge({ itemId: it.id }); return; }
  if (e.target.closest('[data-lk]')) return; // a link chip opens its page, it does not select the card
  const ul = e.target.closest('[data-unlink]'); if (ul) { const it = st.items[st.sel]; if (it) api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'unlink', text: ul.dataset.unlink }).then(load).catch((er) => note(er.message)); return; }
  const mv = e.target.closest('[data-mv]'); if (mv && st.pending?.a === 'moveto') { st.pending.to = mv.dataset.mv; st.pending.texts = null; renderMove(); return; }
  if (e.target.closest('[data-mvback]') && st.pending?.a === 'moveto') { Object.assign(st.pending, { to: null, texts: null, err: null }); renderMove(); return; }
  const u = e.target.closest('[data-until]'); if (u && st.pending?.a === 'snooze') { st.pending.until = Number(u.dataset.until); runPending(); return; }
  const moreBtn = e.target.closest('[data-more]'); if (moreBtn) { const pr = moreBtn.previousElementSibling, k = $('#detail').dataset.id + '|more-' + pr.dataset.cl; if (pr.classList.toggle('clamp')) { openSteps.delete(k); moreBtn.textContent = 'more'; } else { openSteps.add(k); moreBtn.textContent = 'less'; } return; }
  const go = e.target.closest('[data-fgo]'); if (go) {
    const k = go.dataset.fgo;
    if (k === 'done') { st.tab = 'all'; st.filter = 'solved'; st.sel = 0; load(); return; } // the solved list, newest first
    const el = document.querySelector('.' + k); if (el) { el.style.scrollMarginTop = (($('.fcnt')?.offsetHeight || 48) + 10) + 'px'; el.scrollIntoView({ block: 'start' }); el.focus?.({ preventScroll: true }); } else note('Nothing in that section right now.');
    return;
  }
  const chk = e.target.closest('[data-check]'); if (chk) { runCheck(); return; }
  if (e.target.closest('[data-recheck]')) { openRecheck(); return; }
  if (e.target.closest('[data-fixgaps]')) { openRecheck('fix'); return; }
  if (e.target.closest('[data-rcx]')) { st.recheck = null; render(); return; }
  if (e.target.closest('[data-rcsend]')) { sendRecheck(); return; }
  const rt = e.target.closest('[data-rctext]'); if (rt && st.recheck?.open) { const o = st.recheck.open, k = rt.dataset.rctext; o.has(k) ? o.delete(k) : o.add(k); render(); return; }
  if (e.target.closest('[data-cleanup]')) { runCleanup(); return; }
  const ro = e.target.closest('[data-reopen]'); if (ro) { reopenItem(ro.dataset.reopen); return; }
  if (e.target.closest('[data-chkx]')) { st.check = null; render(); return; }
  if (e.target.closest('[data-chkclose]')) { closeChecked(); return; }
  const fby = e.target.closest('[data-fby]'); if (fby) { localStorage.setItem('desk.focusBy', focusBy() ? 'flat' : 'by'); st.items = focusOrder(st.items); render(); return; }
  const fm = e.target.closest('[data-fmore]'); if (fm) { st.focusOpen = { ...st.focusOpen, [fm.dataset.fmore]: !st.focusOpen?.[fm.dataset.fmore] }; render(); return; }
  const gl = e.target.closest('[data-golane]'); if (gl) { e.preventDefault(); st.timeOpen = false; if (gl.dataset.golane === st.tab) { st.filter = 'open'; st.sel = 0; if (isPhone()) setView('list'); const L = $('#list'); if (L) L.scrollTop = 0; load(); } else goTab(gl.dataset.golane); return; } // already in that lane: back to its list, newest first
  const t = e.target.closest('[data-tab],[data-group],[data-f],[data-k],[data-i],[data-a]'); if (!t) { if (e.target.id === 'help') $('#help').hidden = true; return; }
  if (t.dataset.tab) { st.timeOpen = false; goTab(t.dataset.tab); }
  else if (t.dataset.k !== undefined) { st.kind = t.dataset.k; st.sel = 0; load(); }
  else if (t.dataset.f) { st.filter = t.dataset.f; st.sel = 0; load(); }
  else if (t.dataset.group) { const g = tabGroups().find((x) => x.id === t.dataset.group); if (g) goGroup(g); }
  else if (t.dataset.i) { st.sel = Number(t.dataset.i); st.timeOpen = false; render(); openDetail(); const it = st.items[st.sel]; noteRecent(it); if (it?.ready) api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'seen' }).then(load).catch(() => {}); } // opening it is looking at it: it leaves Ready to check
  else if (t.dataset.a) startAction(t.dataset.a);
});
let es = null;
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
window.addEventListener('pageshow', checkVersion); window.addEventListener('online', checkVersion); setInterval(checkVersion, 180000);
// A page that has been open since before an update keeps running old code (a phone app that was suspended and resumed never reconnects, so it never noticed).
// Checked when the app comes back to the foreground and every few minutes. It reloads by itself only when that cannot lose anything: nothing typed, nothing waiting for a confirm. Otherwise it says so.
const nothingToLose = () => !st.pending && !($('#cmd')?.value || '').trim() && !st.imgs?.length && !document.querySelector('#confirm:not([hidden]) textarea, #confirm:not([hidden]) input');
function checkVersion() {
  fetch('/healthz', { cache: 'no-store' }).then((r) => r.json()).then((h) => {
    if (!st.version) { st.version = h.version; return; }
    if (h.version === st.version) return;
    if (nothingToLose()) { location.reload(); return; }
    if ($('#newver')) return;
    document.body.insertAdjacentHTML('afterbegin', `<div id="newver">desk updated to v${esc(h.version)} (this page is v${esc(st.version)}). <button class="act y" id="newverbtn" type="button">Reload now</button></div>`);
    $('#newverbtn').onclick = () => location.reload();
  }).catch(() => {});
}
// ---- personal dictation word list ----
st.dict = [];
const loadDict = () => fetch('/api/dict').then((r) => r.json()).then((d) => { st.dict = d.dict || []; renderDictPanel(); }).catch(() => {});
const saveDict = (body) => fetch('/api/dict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json()).then((d) => { if (d.dict) { st.dict = d.dict; renderDictPanel(); } else throw new Error(d.error || 'failed'); });
function renderDictPanel() {
  const p = $('#dictpanel'); if (!p || p.hidden) return;
  p.innerHTML = `<div class="dphead"><b>Dictation words</b><button class="act" data-cancel type="button"><kbd>⌘.</kbd> Close</button></div><p class="muted">Whenever dictation writes the left word, desk puts the right one. Whole words, any capitalisation.</p>
    <form id="dictform"><input id="dfrom" placeholder="it hears" autocomplete="off" data-bwignore="true" data-lpignore="true" data-1p-ignore="true" data-form-type="other" autocapitalize="off"><span>→</span><input id="dto" placeholder="you mean" autocomplete="off" data-bwignore="true" data-lpignore="true" data-1p-ignore="true" data-form-type="other" autocapitalize="off"><button class="act y" type="submit">Add</button></form>
    <div class="dlist">${st.dict.length ? st.dict.map((e) => `<div class="drow"><span>${esc(e.from)}</span><span>→</span><b>${esc(e.to)}</b><button class="x" data-dictdel="${esc(e.from)}" type="button" aria-label="Remove">✕</button></div>`).join('') : '<p class="muted">Nothing yet.</p>'}</div>`;
  $('#dictform').onsubmit = (ev) => { ev.preventDefault(); const f = $('#dfrom').value, t = $('#dto').value; if (f.trim() && t.trim()) saveDict({ from: f, to: t }).catch((e) => note(e.message)); };
}
function openDictPanel() { let p = $('#dictpanel'); if (!p) { document.body.insertAdjacentHTML('beforeend', '<div id="dictpanel" hidden></div>'); p = $('#dictpanel'); } st.menu = ''; render(); p.hidden = false; loadDict(); renderDictPanel(); $('#dfrom')?.focus(); }
// "Remember this fix?": after you send dictated text you edited, offer the changed words.
function offerLearn(sent) {
  const b = st.dictBox; st.dictBox = null;
  if (!b || Date.now() - b.ts > 10 * 60000 || !sent) return;
  const tail = sent.startsWith(b.base) ? sent.slice(b.base.length) : sent;
  const fixes = diffFixes(b.heard, tail, st.dict);
  $('#learn')?.remove();
  if (!fixes.length) return;
  document.body.insertAdjacentHTML('beforeend', `<div id="learn"><b>Remember this fix?</b> ${fixes.map((f, i) => `<button class="act" data-learn="${i}" type="button">${esc(f.from)} → <b>${esc(f.to)}</b></button>`).join(' ')} <button class="act y" data-learn="all" type="button">Remember all</button> <button class="act" data-learn="no" type="button">No</button></div>`);
  const bar = $('#learn'); bar._fixes = fixes; bar._t = setTimeout(() => bar.remove(), 30000);
}
const hotAlerts = () => st.allItems.filter((y) => y.alert && y.alert.tier === 'P1' && !y.alert.acked);
async function alertAckAll() { const h = hotAlerts(); if (!h.length) return; for (const x of h) await api(`/api/items/${encodeURIComponent(x.id)}/action`, { action: 'ack' }).catch(() => {}); note(`${h.length} acknowledged`); load(); }
async function alertOpenFirst() {
  const x = hotAlerts()[0]; if (!x) return;
  const cur = st.items[st.sel];
  if (cur && cur.id === x.id && (!isPhone() || document.body.dataset.view === 'detail')) { const d = $('#detail'); if (d) d.scrollTop = 0; return note('This item is already open. Acknowledge all stops the red bar.'); } // nothing to do, but say so instead of looking broken
  st.tab = x.tab || x.lane || 'all'; st.filter = 'open'; st.kind = '';
  try { await load(); } catch { return note('Could not load the item, try again'); }
  let i = st.items.findIndex((y) => y.id === x.id);
  if (i < 0) { st.filter = 'all'; try { await load(); } catch { /* keep the note below */ } i = st.items.findIndex((y) => y.id === x.id); }
  if (i < 0) return note('The item is not in this list any more');
  st.sel = i; render();
  if (isPhone()) { if (document.body.dataset.view !== 'detail') openDetail(); const d = $('#detail'); if (d) d.scrollTop = 0; }
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-alertack]')) alertAckAll();
  if (e.target.closest('[data-alertopen]')) alertOpenFirst();
});
function live() {
  if (es) es.close();
  es = new EventSource('/api/stream');
  es.onopen = () => { $('#live').textContent = '● live'; $('#live').className = 'ok'; $('#dot').className = 'ok'; load().catch(() => {}); checkVersion(); };
  es.onmessage = (e) => { let ty = ''; try { ty = JSON.parse(e.data).type; } catch { /* plain message */ } if (ty === 'theme') loadOmarchy(); load().catch(() => {}); loadInbox(); };
  es.onerror = () => { $('#live').textContent = '● reconnecting'; $('#live').className = 'bad'; $('#dot').className = 'bad'; };
}
// phones suspend the stream in the background: come back fresh
const wake = () => { if (document.visibilityState === 'hidden') return; if (!es || es.readyState !== 1) live(); else load().catch(() => {}); };
document.addEventListener('visibilitychange', wake); window.addEventListener('pageshow', wake); window.addEventListener('online', wake);
setInterval(() => { if (document.visibilityState === 'visible' && (!es || es.readyState !== 1)) live(); }, 15000);
setInterval(() => { if (document.visibilityState === 'visible' && st.outbox?.length && !st.pending && !st.compose) load(); }, 15000); // live peer status for messages that wait for an answer
// Never depend on the stream alone (iOS drops it silently): poll fast while something is in flight, slowly otherwise.
let tick = 0;
setInterval(() => {
  if (document.visibilityState !== 'visible') return; tick++;
  const busy = st.items.some((i) => i.sending || i.awaiting) || Object.keys(st.echo).length;
  if (busy || tick % 5 === 0) load().catch(() => {});
}, 2000);
async function openRef() {
  const r = parseRef(location.hash); if (!r) return;
  try {
    const x = await api(`/api/items/${encodeURIComponent(r.id)}`);
    st.tab = x.item?.tab || (x.item?.wall) || 'all'; st.filter = ['solved', 'snoozed'].includes(x.item?.status) ? x.item.status : 'open'; st.kind = ''; st.sel = 0; await load(); // stay on Open; only a finished or snoozed card needs its own list
    const i = st.items.findIndex((it) => it.id === r.id); if (i >= 0) { st.sel = i; noteRecent(st.items[i]); render(); openDetail(); }
    if (r.sec) setTimeout(() => { const el = document.querySelector(`#detail [data-sec="${CSS.escape(r.sec)}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2200); } }, 400);
  } catch { note('That reference does not match an item desk knows.'); }
}
window.addEventListener('hashchange', openRef);
// ---- Acknowledge finished wrap-ups: one tap closes, an Undo bar reopens for 10 s ----
st.closeOff = new Set();
function closeReadyBox(items, at) {
  const on = items.filter((x) => !st.closeOff.has(x.id));
  return `<div class="closebox">${items.map((it) => { const i = at(it); return `<div class="crow ${st.closeOff.has(it.id) ? 'off' : ''}"><label class="ctick"><input type="checkbox" data-closetick="${esc(it.id)}" ${st.closeOff.has(it.id) ? '' : 'checked'} aria-label="Close ${esc(String(it.title))}"></label><div class="cbody" data-i="${i}"><b>${tHtml(it.title)}</b><span class="muted">${esc(shownLane(it))} · ${it.wrap.ok} of ${it.wrap.total} OK${it.wrap.points?.[0]?.note ? ' · ' + esc(String(it.wrap.points[0].note).slice(0, 80)) : ''}</span></div></div>`; }).join('')}<button class="act big y closeall" data-closeall type="button" ${on.length ? '' : 'disabled'}>Acknowledge and close ${on.length}</button></div>`;
}
function showUndo(its) {
  document.getElementById('undobar')?.remove();
  const bar = document.createElement('div'); bar.id = 'undobar';
  bar.innerHTML = `<span>Closed ${its.length === 1 ? '“' + esc(String(its[0].title).slice(0, 50)) + '”' : its.length + ' cards'}</span><button class="act" data-undoclose type="button">Undo</button>`;
  document.body.appendChild(bar); bar._ids = its.map((x) => x.id);
  clearTimeout(showUndo.t); showUndo.t = setTimeout(() => bar.remove(), 10000);
}
document.addEventListener('click', async (e) => {
  const u = e.target.closest('[data-undoclose]');
  if (u) { const bar = u.closest('#undobar'), ids = bar?._ids || []; bar?.remove(); for (const id of ids) { try { await api(`/api/items/${encodeURIComponent(id)}/action`, { action: 'reopen' }); } catch (err) { note(err.message); } } note(ids.length > 1 ? `Reopened ${ids.length} cards.` : 'Reopened.'); await load(); return; }
  const all = e.target.closest('[data-closeall]');
  if (all) {
    const g = focusGroups(st.allItems || st.items), its = g.closeReady.filter((x) => !st.closeOff.has(x.id)); if (!its.length) return;
    all.disabled = true; const done = [];
    for (const it of its) { try { await api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: 'close', text: '', images: [], msgId: uuid() }); done.push(it); } catch (err) { note(`Could not close “${String(it.title).slice(0, 40)}”: ${err.message}`); } }
    if (done.length) showUndo(done); await load(); return;
  }
});
document.addEventListener('change', (e) => { const c = e.target.closest?.('[data-closetick]'); if (!c) return; if (c.checked) st.closeOff.delete(c.dataset.closetick); else st.closeOff.add(c.dataset.closetick); render(); });
// ---- Go to a tab: g, then one letter; the hint strip lists them ----
const go = { open: false };
function goRender() {
  const box = document.getElementById('gohint'); if (!box) return;
  const gs = tabGroups(), keyed = (t) => t.key ? `<span class="goitem"><kbd>${esc(t.key)}</kbd>${tabIco(t, 'gi')}${esc(t.label)}${st.tabCounts[t.id] && !t.locked ? `<b>${st.tabCounts[t.id]}</b>` : ''}</span>` : '';
  box.innerHTML = `<div class="gogroups">${gs.map((g) => `<div class="gogroup gg-${esc(g.id)}"><h5>${ico(g.icon)}${esc(g.label)}</h5><div>${g.tabs.map(keyed).join('')}</div></div>`).join('')}<div class="gogroup"><h5>${ico('layers')}Elsewhere</h5><div><span class="goitem"><kbd>0</kbd>${ico('target', 'gi')}Focus</span><span class="goitem"><kbd>.</kbd>${ico('layers', 'gi')}All</span></div></div></div><div class="gofoot muted">press a letter to go · <kbd>Esc</kbd> or <kbd>g</kbd> closes</div>`;
}
function openGo() {
  let box = document.getElementById('gohint');
  if (!box) { box = document.createElement('div'); box.id = 'gohint'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  go.open = true; box.hidden = false; goRender();
}
function closeGo() { go.open = false; const b = document.getElementById('gohint'); if (b) b.hidden = true; }
document.addEventListener('keydown', (e) => {
  if (!go.open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) { closeGo(); return; } // a real shortcut: let it through
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (isCancel(e) || e.key === 'g') { stop(); return closeGo(); }
  if (e.key === '0') { stop(); closeGo(); return goTab('focus'); }
  if (e.key === '.') { stop(); closeGo(); return goTab('all'); }
  const t = tabGroups().flatMap((g) => g.tabs).find((x) => x.key && x.key === e.key.toLowerCase());
  stop(); if (t) { closeGo(); goTab(t.id); } // any other key changes nothing; the strip stays
}, true);
document.addEventListener('click', (e) => { if (go.open && !e.target.closest('#gohint')) closeGo(); });
// ---- Quick switch between recent cards: Ctrl/Cmd+J palette, ` flips to the previous card ----
const RECENT_KEY = 'desk.recent';
const getRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
function noteRecent(it) { if (!it || !it.id || it.source === 'new') return; try { localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(getRecent(), { id: it.id, title: it.title, lane: it.lane, wall: it.wall }))); } catch { /* storage may be blocked */ } }
function openItem(id) { const h = '#' + encodeURIComponent(id); if (location.hash === h) openRef(); else location.hash = h; }
function flipRecent() {
  const cur = st.items[st.sel]; noteRecent(cur);
  const t = flipTarget(getRecent(), cur?.id);
  if (!t) return note('No earlier card yet. Open two cards and the flip key switches between them.');
  noteRecent(t); openItem(t.id);
}
const qs = { open: false, q: '', sel: 0, all: [], t: 0 };
// With a query of 2+ letters the server's full-text rows (every message of every card) are used as soon as they arrive; until then the instant local match.
const qsRows = () => (qs.q.trim().length >= 2 && qs.srv && qs.srv.q === qs.q.trim()) ? qs.srv.rows : paletteRows(getRecent(), qs.all, qs.q, 12, st.items[st.sel]?.id || ''); // the open card is not offered when the box is empty
let qsTimer = 0;
function qsSearch() {
  clearTimeout(qsTimer); const q = qs.q.trim(); if (q.length < 2) { qs.srv = null; return; }
  qsTimer = setTimeout(async () => { try { const r = await api(`/api/search?q=${encodeURIComponent(q)}`); if (qs.q.trim() === q) { qs.srv = { q, rows: r.rows || [] }; qs.sel = 0; qsRender(); } } catch { /* the local match stays */ } }, 150);
}
const qsMark = (text, words) => { let h = esc(text); for (const w of (words || []).filter((x) => x.length > 0)) h = h.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`); return h; };
function qsRender() {
  const box = document.getElementById('qs'); if (!box) return;
  const rows = qsRows(); qs.sel = Math.min(qs.sel, Math.max(0, rows.length - 1));
  box.querySelector('.qslist').innerHTML = (qs.q.trim() ? '' : `<div class="qshd">RECENT</div>`) + (rows.length ? rows.map((it, i) => `<div class="qsrow ${i === qs.sel ? 'sel' : ''}" data-qi="${i}">${(() => { const t = tabOfItem(it); return t ? `<span class="qsico gg-${esc(groupOf(tabGroups(), t.id)?.id || '')}">${techOf(it, 1)[0] ? techIco(techOf(it, 1)[0]) : tabIco(t)}</span>` : ''; })()}<div class="qst"><b>${tHtml(it.title)}</b><span class="muted">${esc(shownLane(it))}</span>${it.snippet ? `<span class="qssn">${qsMark(it.snippet.text, it.words)}</span>` : ''}</div><span class="st s-${it.status}">${esc(({ needs: 'Needs you', replied: 'Replied', dig: 'Dig deeper', waiting: 'Waiting', solved: 'Solved', snoozed: 'Snoozed' })[it.status] || it.status || '')}</span><span class="qsact"><button class="ra" data-qa="status" data-qi="${i}" type="button" title="Check again (Shift+Enter)" aria-label="Check again">Check</button><button class="ra" data-qa="dig" data-qi="${i}" type="button" title="Dig deeper (Ctrl/⌘+Enter)" aria-label="Dig deeper">Dig</button></span>${!qs.q.trim() && i < 9 ? `<kbd>${i + 1}</kbd>` : ''}</div>`).join('') : `<div class="muted qsnone">${qs.q.trim() ? 'No card matches.' : 'Nothing yet. Open or act on a card and it shows up here.'}</div>`);
  box.querySelector('.qsrow.sel')?.scrollIntoView({ block: 'nearest' });
}
async function openSwitcher() {
  if (qs.open) return closeSwitcher();
  let box = document.getElementById('qs');
  if (!box) { box = document.createElement('div'); box.id = 'qs'; box.innerHTML = '<div class="qsbox" role="dialog" aria-label="Quick switch"><input class="qsin" type="search" name="desk-card-search" data-bwignore="true" data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder="Jump to a card…" autocomplete="off" enterkeyhint="go"><div class="qslist"></div><div class="qsft muted"><kbd>↑↓</kbd> move <kbd>⏎</kbd> open <kbd>⇧⏎</kbd> check again <kbd>Ctrl/⌘⏎</kbd> dig <kbd>1-9</kbd> pick <kbd>Esc</kbd> close</div></div>'; document.body.appendChild(box); }
  Object.assign(qs, { open: true, q: '', sel: 0 }); box.hidden = false; const inp = box.querySelector('.qsin'); inp.value = ''; inp.focus();
  noteRecent(st.items[st.sel]); qsRender();
  if (Date.now() - qs.t > 5000) { // the shared list plus the locked tabs (the walled lanes): the switcher is the owner's own tool and lists them on every tab (his decision)
    try {
      const tabsToRead = ['all', ...(st.tabs || []).filter((t) => t.locked).map((t) => t.id)];
      const lists = await Promise.all(tabsToRead.map((id) => api(`/api/items?tab=${encodeURIComponent(id)}&status=all`).then((r) => r.items || []).catch(() => [])));
      const seen = new Set(); qs.all = lists.flat().filter((i) => !seen.has(i.id) && seen.add(i.id)); qs.t = Date.now(); qsRender();
    } catch { /* keep the old list */ }
  }
}
function closeSwitcher() { qs.open = false; const b = document.getElementById('qs'); if (b) b.hidden = true; }
async function qsAsk(i, kind) {
  const it = qsRows()[i]; if (!it) return;
  try { await api(`/api/items/${encodeURIComponent(it.id)}/action`, { action: kind, text: '', images: [], msgId: uuid() }); noteRecent(it); qs.flash = `${kind === 'status' ? 'Check again' : 'Dig deeper'} sent: ${String(it.title).slice(0, 40)}`; }
  catch (err) { qs.flash = `Could not send: ${err.message}`; }
  qsRender(); const ft = document.querySelector('#qs .qsft'); if (ft && qs.flash) { ft.dataset.old = ft.dataset.old || ft.innerHTML; ft.textContent = qs.flash; clearTimeout(qsAsk.t); qsAsk.t = setTimeout(() => { if (ft.dataset.old) ft.innerHTML = ft.dataset.old; delete ft.dataset.old; }, 2500); }
}
function qsGo(i) { const it = qsRows()[i]; if (!it) return; closeSwitcher(); noteRecent(it); openItem(it.id); }
document.addEventListener('keydown', (e) => {
  if (!qs.open) return;
  const rows = qsRows(); const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j')) { stop(); closeSwitcher(); }
  else if (e.key === 'ArrowDown') { stop(); qs.sel = Math.min(rows.length - 1, qs.sel + 1); qsRender(); }
  else if (e.key === 'ArrowUp') { stop(); qs.sel = Math.max(0, qs.sel - 1); qsRender(); }
  else if (e.key === 'Enter' && e.shiftKey) { stop(); qsAsk(qs.sel, 'status'); }
  else if (e.key === 'Enter' && (e.altKey || e.ctrlKey || e.metaKey)) { stop(); qsAsk(qs.sel, 'dig'); }
  else if (e.key === 'Enter') { stop(); qsGo(qs.sel); }
  else if (/^[1-9]$/.test(e.key) && !qs.q.trim() && !e.ctrlKey && !e.metaKey && !e.altKey) { stop(); qsGo(Number(e.key) - 1); }
  else e.stopPropagation(); // typing in the box must not trigger the desk shortcuts
}, true);
document.addEventListener('input', (e) => { if (e.target.classList?.contains('qsin')) { qs.q = e.target.value; qs.sel = 0; qsSearch(); qsRender(); } });
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-recent]')) return openSwitcher();
  const qa = e.target.closest('[data-qa]'); if (qa) { e.stopPropagation(); return qsAsk(Number(qa.dataset.qi), qa.dataset.qa); }
  const row = e.target.closest('.qsrow'); if (row) return qsGo(Number(row.dataset.qi));
  if (qs.open && !e.target.closest('.qsbox')) closeSwitcher();
});
loadDict();
load().then(live).then(openRef);

// Text size (desktop only; phones keep their own scaling): 100/110/125/140 %, remembered on this device.
const SIZES = [100, 110, 125, 140];
// Three panes need 1500 CSS px of room; when the text size shrinks the room below that, fall back to two panes.
function fitPanes() { document.documentElement.classList.toggle('two', innerWidth / (SIZES[sizeIx] / 100) < 1500); }
addEventListener('resize', fitPanes);
let sizeIx = SIZES.indexOf(+localStorage.getItem('desk.size')); if (sizeIx < 0) sizeIx = 1;
function applySize() { document.documentElement.style.setProperty('--z', SIZES[sizeIx] / 100); fitPanes(); const b = document.getElementById('size'); if (b) b.textContent = 'A' + (sizeIx === 1 ? '' : ' ' + SIZES[sizeIx] + '%'); localStorage.setItem('desk.size', SIZES[sizeIx]); }
function bumpSize(d) { sizeIx = Math.max(0, Math.min(SIZES.length - 1, sizeIx + d)); applySize(); }
document.getElementById('size')?.addEventListener('click', () => { sizeIx = (sizeIx + 1) % SIZES.length; applySize(); });
applySize();
// Desktop panes: widths are remembered; drag the dividers to change them.
(function panes() {
  const root = document.documentElement, KEY = 'desk.panes';
  let w = { list: 400, ctx: 440 }; try { Object.assign(w, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* defaults */ }
  const apply = () => { root.style.setProperty('--w-list', w.list + 'px'); root.style.setProperty('--w-ctx', w.ctx + 'px'); };
  apply();
  const mk = (k) => { const d = document.createElement('div'); d.className = 'rz rz-' + k; d.title = 'Drag to resize'; document.body.append(d);
    d.addEventListener('pointerdown', (e) => { e.preventDefault(); d.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = w[k], sc = (document.querySelector('.rz-list').getBoundingClientRect().left / w.list) || 1; // drag distance is in screen pixels, widths in zoomed CSS pixels
      const mv = (m) => { w[k] = Math.max(k === 'list' ? 300 : 340, Math.min(k === 'list' ? 640 : 760, w0 + (m.clientX - x0) / sc)); apply(); };
      const up = () => { d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up); localStorage.setItem(KEY, JSON.stringify(w)); };
      d.addEventListener('pointermove', mv); d.addEventListener('pointerup', up); });
    d.addEventListener('dblclick', () => { w[k] = k === 'list' ? 400 : 440; apply(); localStorage.setItem(KEY, JSON.stringify(w)); }); };
  mk('list'); mk('ctx');
})();

// Dictation: the browser's own speech recognition fills the box live; the OS dictation (macOS, iOS, Linux) works in every text box anyway. Nothing is sent.
// ---- Inbox: everything that waits for the owner, tap only. Approve / Go / Proceed, and No. Same panel on desktop (popover) and phone (bottom sheet).
const ibx = { open: false, data: null, chip: 'now', menu: null, busy: new Set(), html: '', down: false, dirty: false, err: '', selId: null, openedAt: 0, closeT: null, answered: 0 };
const wallTab = () => ((st.walls || []).some((w) => w.id === st.tab) ? st.tab : 'all');
let ibxTimer = 0;
function loadInbox() { clearTimeout(ibxTimer); ibxTimer = setTimeout(async () => { try { ibx.data = await api('/api/inbox?tab=' + wallTab()); paintBell(); if (ibx.open) paintInbox(); } catch { /* next tick */ } }, 250); }
function paintBell() {
  const c = ibx.data?.counts || { now: 0, total: 0 }, w = Object.entries(ibx.data?.walled || {}).reduce((n, [, v]) => n + v, 0), b = $('#bellN');
  b.hidden = !(c.now || c.total || w); b.textContent = c.now || c.total || w; b.className = c.now ? 'red' : 'grey';
  $('#bell').setAttribute('aria-label', c.now ? `Needs you now: ${c.now} unblock running work` : `Waiting for you: ${c.total + w}`);
  document.title = (c.now ? `(${c.now}) ` : '') + 'desk';
}
const inboxAgo = (t) => { const m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
const TAG = { deletes: 'deletes something', sends: 'sends outward' };
function paintInbox() {
  const d = ibx.data; if (!d) return;
  const ev = d.events, show = ibx.chip === 'all' ? ev : ev.filter((e) => e.group === ibx.chip);
  // Auto close: nothing left to approve (all answered, or nothing waited at all) and no locked tab has items: the panel goes away by itself, after a short moment so the result is seen.
  const emptyAll = !ev.length && !Object.values(d.walled || {}).some((n) => n > 0) && !ibx.err;
  if (emptyAll && !ibx.closeT) ibx.closeT = setTimeout(() => { ibx.closeT = null; if (ibx.open && !ibx.data?.events.length && !ibx.err) openInbox(false); }, ibx.busy.size || Date.now() - ibx.answered < 5000 ? 700 : 1200);
  else if (!emptyAll && ibx.closeT) { clearTimeout(ibx.closeT); ibx.closeT = null; }
  if (!show.some((e) => e.id === ibx.selId)) ibx.selId = show[0]?.id ?? null; // the first row is the one the keys act on
  const chip = (id, label, n) => `<button type="button" class="ichip${ibx.chip === id ? ' on' : ''}" data-ichip="${id}">${label} <span>${n}</span></button>`;
  const row = (e) => {
    const busy = ibx.busy.has(e.id), KH = { yes: 'y', no: 'n', dig: 'd', open: 'o' }, btn = (cls, label, a) => `<button type="button" class="ibtn ${cls}" data-iact="${a}" data-iid="${esc(e.id)}"${busy ? ' disabled' : ''}>${esc(label)}${KH[a] ? ` <kbd>${KH[a]}</kbd>` : ''}</button>`;
    const kindLabel = { prompt: 'Approval', draft: 'Draft', plan: 'Plan', question: 'Question', pick: 'Choice', needs: 'Needs you', close: 'Ready to close' }[e.kind];
    return `<div class="iev ${e.group === 'now' ? 'hot' : ''}${ibx.selId === e.id ? ' sel' : ''}" data-id="${esc(e.id)}"><div class="ik"><b class="k-${e.kind}">● ${kindLabel}</b> · ${esc(e.lane)} · ${inboxAgo(e.since)}${e.tag ? ` · <em class="tag-${e.tag}">${TAG[e.tag]}</em>` : ''}${e.blocking && e.kind !== 'prompt' ? ' · <em>blocking</em>' : ''}</div>
      ${e.title && e.kind !== 'prompt' ? `<div class="it">${esc(e.title)}</div>` : ''}<div class="il">${esc(e.line)}</div>${e.unblocks ? `<div class="iu">Unblocks: ${esc(e.unblocks)}</div>` : ''}
      ${e.cmd ? `<details><summary>Details</summary><pre>${esc(e.cmd)}</pre></details>` : ''}
      <div class="ibtns">${e.yes && (e.kind !== 'prompt' || e.canYes) ? btn('go', e.yes, 'yes') : ''}${e.no ? btn('no', e.no, 'no') : ''}${e.itemId ? btn('open', 'Dig deeper', 'dig') : ''}${e.itemId ? btn('open', 'Open', 'open') : ''}${e.itemId ? btn('more', '⋯', 'more') : ''}</div>
      ${ibx.menu === e.id ? `<div class="imenu">${btn('open', 'Snooze 1 day', 'snooze')}${btn('open', e.blocking ? 'Not blocking' : 'Mark as blocking', 'blocking')}${btn('open', 'Not needed', 'dismiss')}</div>` : ''}</div>`;
  };
  const walled = Object.entries(d.walled || {}).map(([w, n]) => `<button type="button" class="iwall" data-iwall="${w}">${esc((st.walls || []).find((x) => x.id === w)?.label || w)}: ${n} waiting · open the locked tab</button>`).join('');
  const html = `<div class="ihead"><b>Needs you now</b><button type="button" class="ibtn open" data-iclose aria-label="Close">✕</button></div>
    ${ibx.err ? `<div class="ierr" role="alert">${esc(ibx.err)}</div>` : ''}<div class="ichips">${chip('now', 'Unblocks now', d.counts.now)}${chip('missed', 'Missed', d.counts.missed)}${chip('all', 'All', d.counts.total)}</div>
    ${ibx.chip === 'missed' && show.length > 1 ? `<button type="button" class="ibtn open iclear" data-iclear>Not needed: all ${show.length} missed</button>` : ''}
    <div class="ilist">${show.map(row).join('') || '<p class="muted">Nothing waits for you here.</p>'}${walled}</div>`;
  if (html === ibx.html) return; // same picture: do not rebuild it under a finger
  if (ibx.down) { ibx.dirty = true; return; } // a press is in progress: paint after it, so the tap lands on the button it started on
  ibx.html = html; $('#inbox').innerHTML = html; $('#inbox .iev.sel')?.scrollIntoView({ block: 'nearest' });
}
// Keyboard: i opens or closes the panel; inside it j/k move, y/Enter = the green button, n = No / Not yet, d = Dig deeper, o = Open, s = snooze a day.
function inboxShown() { const d = ibx.data; return !d ? [] : ibx.chip === 'all' ? d.events : d.events.filter((e) => e.group === ibx.chip); }
function inboxKey(e) {
  if (e.key === 'i') { openInbox(false); return true; }
  const rows = inboxShown(), i = rows.findIndex((x) => x.id === ibx.selId);
  if (e.key === 'j' || e.key === 'ArrowDown') { if (rows.length) { ibx.selId = rows[Math.min(rows.length - 1, i + 1)].id; paintInbox(); } return true; }
  if (e.key === 'k' || e.key === 'ArrowUp') { if (rows.length) { ibx.selId = rows[Math.max(0, i - 1)].id; paintInbox(); } return true; }
  const act = { y: 'yes', Enter: 'yes', n: 'no', x: 'no', d: 'dig', o: 'open', s: 'snooze' }[e.key]; if (!act) return false;
  if (e.key === 'Enter' && document.activeElement?.closest('#inbox button')) return false; // Enter on a focused button presses that button
  if (Date.now() - ibx.openedAt < 400 || !ibx.selId) return true; // a stray key right after opening never answers anything
  if (act === 'snooze') { const ev = rows[i]; if (ev?.itemId) { ibx.menu = ibx.selId; paintInbox(); document.querySelector(`#inbox [data-iid="${CSS.escape(ibx.selId)}"][data-iact="snooze"]`)?.click(); } return true; }
  document.querySelector(`#inbox [data-iid="${CSS.escape(ibx.selId)}"][data-iact="${act}"]`)?.click(); return true;
}
function openInbox(on = !ibx.open) { ibx.open = on; $('#inbox').hidden = !on; if (on) { ibx.openedAt = Date.now(); ibx.chip = ibx.data?.counts.now ? 'now' : ibx.data?.counts.missed ? 'missed' : 'all'; paintInbox(); loadInbox(); } }
$('#bell').addEventListener('click', () => openInbox());
$('#inbox').addEventListener('pointerdown', () => { ibx.down = true; });
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { if (!ibx.down) return; ibx.down = false; if (ibx.dirty) { ibx.dirty = false; setTimeout(() => ibx.open && paintInbox(), 350); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ibx.open) openInbox(false); });
$('#inbox').addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.iclose !== undefined) return openInbox(false);
  if (t.dataset.ichip) { ibx.chip = t.dataset.ichip; return paintInbox(); }
  if (t.dataset.iwall) { openInbox(false); return goTab(t.dataset.iwall); }
  if (t.dataset.iclear !== undefined) { const ids = ibx.data.events.filter((x) => x.group === 'missed' && x.itemId).map((x) => x.itemId); try { await api('/api/inbox/dismiss', { ids }); note(`${ids.length} cleared from the inbox (the cards stay).`); } catch (er) { ibx.err = 'Not cleared: ' + er.message; paintInbox(); } return loadInbox(); }
  const id = t.dataset.iid, a = t.dataset.iact; if (!id || !a) return; const ev = ibx.data.events.find((x) => x.id === id); if (!ev) return;
  if (a === 'more') { ibx.menu = ibx.menu === id ? null : id; return paintInbox(); }
  if (a === 'open') { openInbox(false); return openItem(ev.itemId); }
  ibx.busy.add(id); ibx.answered = Date.now(); ibx.err = ''; const before = ibx.data; // answer at once: the row leaves the list, and comes back with the reason if the send fails
  ibx.data = { ...ibx.data, events: ibx.data.events.filter((x) => x.id !== id) }; ibx.menu = null; ibx.down = false; paintInbox();
  try {
    if (ev.kind === 'prompt') await api('/api/inbox/prompt', { lane: ev.lane, hash: ev.hash, answer: a });
    else if (a === 'snooze') await api(`/api/items/${encodeURIComponent(ev.itemId)}/action`, { action: 'snooze', hours: 24 });
    else if (a === 'dismiss') await api('/api/inbox/dismiss', { ids: [ev.itemId] });
    else await api(`/api/items/${encodeURIComponent(ev.itemId)}/action`, { action: ev.kind === 'close' ? (a === 'yes' ? 'close' : a === 'no' ? 'notyet' : a) : a }); // a finished wrap-up: Close / Not yet are the existing close and notyet actions
    ibx.menu = null;
  } catch (er) { ibx.err = `${a === 'dig' ? 'Dig deeper' : ev.yes && a === 'yes' ? ev.yes : a === 'no' ? 'No' : 'That'} did not go through: ${er.message}`; ibx.data = before; paintInbox(); }
  finally { ibx.busy.delete(id); loadInbox(); load().catch(() => {}); }
});
// ---- Customer agents: the pill in the toolbar of a customer tab, and its panel ----
const AG = { list: [], open: null };
async function loadAgents() { try { const d = await api('/api/agent/status'); AG.list = d.agents || []; } catch { AG.list = []; } drawAgents(); }
// The sheet sits between the tab bar and the message box, so neither is covered and both stay tappable.
function placeAgentPanel(panel) { const nav = $('#tabs')?.getBoundingClientRect(), foot = document.querySelector('footer')?.getBoundingClientRect(); panel.style.setProperty('--agtop', Math.round(nav ? nav.bottom : 56) + 'px'); panel.style.setProperty('--agbot', Math.round(foot ? Math.max(0, innerHeight - foot.top) : 0) + 'px'); }
window.addEventListener('resize', () => { if (AG.open) drawAgents(); });
function drawAgents() {
  const t = st.tabs.find((x) => x.id === st.tab), mine = agentsForTab(AG.list, t);
  const pill = $('#agentpill'), panel = $('#agentpanel'); if (!pill || !panel) return;
  const ph = mine.map((a) => agentPill(a)).join(''); if (pill.dataset.h !== ph) { pill.dataset.h = ph; pill.innerHTML = ph; }
  const open = mine.find((a) => a.profile === AG.open), html = open ? agentPanel(open) : '';
  panel.hidden = !open;
  // Draw only when something changed, and keep the scroll position: a refresh every few seconds must never throw the reader back to the top.
  if (panel.dataset.h !== html) { const sc = panel.querySelector('.agentp')?.scrollTop || 0, same = panel.dataset.open === (AG.open || ''); panel.dataset.h = html; panel.dataset.open = AG.open || ''; panel.innerHTML = html; if (open && same) { const n = panel.querySelector('.agentp'); if (n) n.scrollTop = sc; } }
  if (open) placeAgentPanel(panel);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && AG.open) { AG.open = null; drawAgents(); } });
document.addEventListener('click', async (e) => {
  if (AG.open && !e.target.closest('.agentp') && !e.target.closest('[data-agent-open]')) { AG.open = null; drawAgents(); } // a tap anywhere else closes the sheet and still does what it was aimed at
  const o = e.target.closest('[data-agent-open]'); if (o) { AG.open = AG.open === o.dataset.agentOpen ? null : o.dataset.agentOpen; return drawAgents(); }
  if (e.target.closest('[data-agent-close]')) { AG.open = null; return drawAgents(); }
  const dm = e.target.closest('[data-dup-merge],[data-dup-no]');
  if (dm) { const merge = dm.dataset.dupMerge !== undefined, [a, o] = String(merge ? dm.dataset.dupMerge : dm.dataset.dupNo).split('|'); dm.disabled = true;
    try { await api(merge ? '/api/dup/merge' : '/api/dup/notsame', merge ? { id: a, into: o } : { id: a, other: o }); if (merge) openItem(o); await load(); } catch { dm.disabled = false; } return; }
  const b = e.target.closest('[data-agent-act]'); if (b) { const name = b.closest('[data-agent]').dataset.agent; await fetch(`/api/agent/${name}/${b.dataset.agentAct}`, { method: 'POST' }); setTimeout(loadAgents, b.dataset.agentAct === 'run' ? 1500 : 100); }
});
setInterval(() => { if (document.visibilityState === 'visible') loadAgents(); }, 20000); loadAgents();
setInterval(() => { if (document.visibilityState === 'visible') loadInbox(); }, 20000); loadInbox();

(function dictation() {
  const mic = document.getElementById('mic'); if (!mic) return;
  const target = () => document.getElementById('ctext') || document.getElementById('cmd');
  const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>'; // plain line icon, drawn inline so it looks the same on every device
  const STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  const set = (cls, label) => { mic.className = cls; mic.innerHTML = label === '🎙' ? MIC : STOP; mic.title = label === '🎙' ? 'Dictate (tap to start, tap to stop)' : 'Listening: tap to stop, Enter sends'; mic.setAttribute('aria-label', label === '🎙' ? 'Dictate' : 'Stop dictation'); };
  // Layer 1: the browser's own speech recognition (Safari, Chrome): words appear live in the box, no server needed. Audio goes to the browser vendor.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; let sr = null;
  const liveDictation = () => {
    if (!window.isSecureContext) { note('Microphone needs https (your desk address).'); return; }
    const el = target(), base = el.value + (el.value && !/\s$/.test(el.value) ? ' ' : '');
    sr = new SR(); sr.continuous = true; sr.interimResults = true; sr.lang = localStorage.getItem('desk.lang') || 'en-US';
    let finalTxt = '', failed = false;
    sr.onresult = (e) => { let interim = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) finalTxt += r[0].transcript; else interim += r[0].transcript; } const heard = (finalTxt + interim).replace(/^\s+/, ''); st.dictBox = { base, heard, ts: Date.now() }; el.value = base + applyDict(heard, st.dict); el.dispatchEvent(new Event('input')); };
    sr.onerror = (e) => { failed = true; note(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'Microphone or speech recognition not allowed. Check the browser permission and Settings > Siri & Dictation.' : e.error === 'no-speech' ? 'Heard nothing. Try again closer to the mic.' : 'Dictation stopped: ' + e.error); };
    sr.onend = () => { sr = null; set('', '🎙'); el.focus(); };
    try { sr.start(); set('rec', '⏹ listening · Enter sends'); el.focus(); } catch (e) { sr = null; note('Dictation could not start: ' + e.message); }
  };
  // Enter while listening: stop listening (abort: no late words overwrite the box) and let Enter send what is in the box.
  window.deskDictation = { active: () => !!sr, stopForEnter: () => { const el = target(); try { sr?.abort(); } catch { /* already stopped */ } sr = null; set('', '🎙'); el.focus(); } };
  mic.addEventListener('click', async () => {
    if (sr) { sr.stop(); return; }
    if (SR) { liveDictation(); return; }
    note('This browser has no speech recognition. Use your system dictation (macOS and iOS: the mic key or fn twice; Linux: your dictation tool).');
  });
})();

// ---- notifications (Web Push). The message carries only counts, never item text.
const push = {
  ok: () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  why() {
    if (!window.isSecureContext) return 'Needs the https address (your desk address), not the internal one.';
    if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) return 'On iPhone and iPad: Share, then Add to Home Screen, and open desk from there.';
    return 'This browser cannot show notifications.';
  },
  quiet: () => { try { return JSON.parse(localStorage.getItem('desk.quiet') || '{}'); } catch { return {}; } },
  async reg() { return navigator.serviceWorker.register('/sw.js'); },
  async sub() { const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; },
  async ui() {
    const b = $('#pushbtn'), t = $('#pushtest'), n = $('#pushnote'), q = $('#pushquiet'); if (!b) return;
    const say = (s) => { n.hidden = !s; n.textContent = s || ''; };
    if (!push.ok()) { b.textContent = 'n/a'; b.disabled = true; t.hidden = q.hidden = true; say(push.why()); return; }
    if (Notification.permission === 'denied') { b.textContent = 'blocked'; b.disabled = true; t.hidden = q.hidden = true; say('Blocked in the browser settings for this site. Allow notifications there, then reload.'); return; }
    b.disabled = false; const on = !!(await push.sub()) && Notification.permission === 'granted';
    b.textContent = on ? 'turn off' : 'turn on'; t.hidden = q.hidden = !on;
    const qq = push.quiet(); $('#qfrom').value = qq.from || ''; $('#qto').value = qq.to || '';
    say(on ? 'You get one notification when something new needs you. It shows a count only; the text stays in desk.' : '');
  },
  async post(sub) { const q = push.quiet(); return fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), quietFrom: q.from || null, quietTo: q.to || null, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }) }); },
  async on() {
    const perm = await Notification.requestPermission(); // from the tap, as the browser requires
    if (perm !== 'granted') { note('Notifications were not allowed.'); return push.ui(); }
    const reg = await push.reg(); await navigator.serviceWorker.ready;
    const { publicKey } = await (await fetch('/api/push/key')).json();
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const r = await push.post(sub); if (!r.ok) throw new Error((await r.json()).error || 'could not save the subscription');
    note('Notifications are on for this device.'); push.ui();
  },
  async off() { const s = await push.sub(); if (s) { await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: s.endpoint }) }); await s.unsubscribe(); } note('Notifications are off for this device.'); push.ui(); },
};
document.addEventListener('click', async (e) => {
  if (e.target.closest('#pushbtn')) { try { (await push.sub()) && Notification.permission === 'granted' ? await push.off() : await push.on(); } catch (er) { note(er.message); push.ui(); } return; }
  if (e.target.closest('#pushtest')) { const s = await push.sub(); if (s) { await fetch('/api/push/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: s.endpoint }) }); note('Test sent. It should arrive in a moment.'); } }
});
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'qfrom' && e.target.id !== 'qto') return;
  localStorage.setItem('desk.quiet', JSON.stringify({ from: $('#qfrom').value, to: $('#qto').value }));
  const s = await push.sub(); if (s) await push.post(s);
});
push.ui(); if (push.ok()) push.reg().catch(() => {});


// Footer height for the layout: the list runs down beside the message box, the card stops above it.
(function footerHeight() { const f = document.querySelector('footer'); if (!f || !('ResizeObserver' in window)) return; const set = () => document.documentElement.style.setProperty('--fh', f.offsetHeight + 'px'); new ResizeObserver(set).observe(f); set(); })();

