import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('the global click handler claims data-tab/f/k/i/a: no other element may reuse those attributes', () => {
  const claimed = ['data-tab', 'data-f', 'data-k', 'data-i', 'data-a'];
  // each claimed attribute is only emitted by its own chips/rows/buttons, never by e.g. <details>
  for (const m of src.matchAll(/<details[^>]*>/g)) for (const a of claimed) assert.ok(!new RegExp(`\\b${a}=`).test(m[0]), `${a} on ${m[0]}`);
});
test('the open detail view is rebuilt only when its content changed, and open <details> are remembered', () => {
  assert.match(src, /lastDetailHtml !== html/);
  assert.match(src, /openSteps\.has\(/); assert.match(src, /openSteps\.add\(/);
});

test('a data refresh never scrolls the list: only a changed selection, tab or filter may', () => {
  const calls = [...src.matchAll(/#timeline \.sel'\)\?\.scrollIntoView/g)]; assert.equal(calls.length, 1);
  assert.ok(src.indexOf('selId !== lastSelId') < calls[0].index && calls[0].index - src.indexOf('selId !== lastSelId') < 200, 'only inside the selection-changed branch');
  assert.match(src, /selId !== lastSelId/); assert.match(src, /listHtml !== lastListHtml/);
});

const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
test('colours live in the three palette lines at the top; the rest of the stylesheet uses variables', () => {
  const body = css.split('\n').slice(3).join('\n');
  const hex = (body.match(/#[0-9a-fA-F]{3,8}\b/g) || []).filter((h) => h.toLowerCase() !== '#fff' && ![5, 9].includes(h.length));
  assert.deepEqual(hex, [], 'hard-coded colour outside the palette lines');
});
test('light and dark palettes define the same variables, auto follows the system and can be overridden', () => {
  const [dark, auto, light] = css.split('\n');
  const names = (l) => [...l.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort().join();
  assert.equal(names(dark), names(auto));
  assert.equal(names(dark), names(light));
  assert.match(auto, /prefers-color-scheme:light/);
  assert.match(light, /data-mode=light/);
  assert.match(src, /desk\.mode/);
});

test('the composer takes pasted, dropped and attached images', () => {
  assert.match(src, /addEventListener\('paste'/);
  assert.match(src, /\/api\/upload/);
  assert.match(src, /images,/);
});

test('the Reply/Ask confirm box takes images too and sends them with the action', () => {
  assert.match(src, /id="cclip"/);
  assert.match(src, /e\.target\?\.id !== 'ctext'/);
  assert.match(src, /action: p\.a, text, images/);
});

test('the detail is split into a context part and a conversation part, with its own scroller on desktop', () => {
  assert.match(src, /class="dctx"/);
  assert.match(src, /class="dchat"/);
  assert.match(src, /function scroller/);
  assert.match(css, /min-width:1500px/);
});

test('a lane draft is a card with Approve, Modify and Deny, placed above the action row; settled drafts collapse', () => {
  const i = src.indexOf('${draftCard(it, true)}'), j = src.indexOf('<div class="tier">${canDecide');
  assert.ok(i > 0 && j > i, 'draft card must come before the action row');
  assert.match(src, /data-a="edit"><kbd>m<\/kbd>Modify/);
  assert.match(src, /draft done/);
});

test('the draft card shows the raw text, who/where, and warns when the lane did not say', () => {
  assert.match(src, /class="rawdraft"/);
  assert.match(src, /not stated/);
  assert.match(src, /data-a="exact"/);
  assert.doesNotMatch(src.slice(src.indexOf('function draftCard')), /md\(it\.draftView/);
});

test('New thread button and key exist and the composer sends a new thread while composing', () => {
  assert.match(src, /async function startNew/);
  assert.match(src, /\/api\/new/);
  assert.match(src, /e\.key === 'N'/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="newbtn"/);
});

test('the attach button lets the file picker choose PDF and text files, not only images', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="file" type="file" accept="[^"]*\.pdf[^"]*\.csv/);
});

test('multi-file attach: several files at once, up to 20, with a notice for the overflow', () => {
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /type="file"[^>]*multiple/);
  assert.match(src, /Max 20 files per message/);
});

test('a chosen file shows a hint that Enter sends it into the chat', () => {
  assert.match(src, /atthint/); assert.match(src, /sends \$\{ready > 1/);
});

test('a refused upload stays visible as a red chip with the reason, and does not block sending', () => {
  assert.match(src, /m\.err = e\.message/); assert.match(src, /class="fth bad"/); assert.match(src, /!m\.id && !m\.err/);
});

test('desktop text size: control, keys, remembered setting, zoom only above the phone breakpoint, divider drag corrected', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="size"/);
  assert.match(src, /SIZES = \[100, 110, 125, 140\]/); assert.match(src, /desk\.size/); assert.match(src, /e\.key === '\+'/);
  assert.match(css, /@media\(min-width:821px\)\{body\{zoom:var\(--z\)/);
  assert.match(src, /\/ sc\)\)/);
  assert.doesNotMatch(css, /font(-size)?:(9|10|11|11\.5)px/, 'nothing under 12px');
});

test('three panes only when the zoomed width still has 1500 CSS px', () => {
  assert.match(src, /function fitPanes/); assert.match(src, /< 1500/);
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /html:not\(\.two\) #detail\{display:grid/);
});

test('v0.8 toolbar: three primary filters, the rest in a menu, kinds row, view menu keeps its controls, actions in tiers', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const id of ['chips', 'kinds', 'newbtn', 'viewbtn', 'vmenu', 'size', 'theme', 'themePick', 'live', 'dot']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(src, /PRIMARY = \['open', 'needs', 'waiting'\]/);
  assert.match(src, /data-menu="more"/); assert.match(src, /data-menu="acts"/); assert.match(html, /data-menu="view"/);
  assert.match(src, /class="tier">\$\{canDecide\(it\) \? 'Decide' : 'Respond'\}/); assert.match(src, /class="tier">Ask the lane/);
  assert.match(src, /isCancel\(e\) && st\.menu/);
  // every action still has a button with its key, inside the menu or not
  for (const a of ['snooze', 'solved', 'open']) assert.match(src, new RegExp(`class="mi" data-a="${a}"><kbd>`));
});

test('phone toolbar fits: refresh icon is hidden there (pull to refresh stays)', () => {
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /#tb \.ib\[data-refresh\]\{display:none\}/);
});

test('list items are soft cards: status above the title, age on the meta line, copy on hover only', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(src, /<span class="st s-\$\{it\.status\}">[^]*?<div class="title">/);
  assert.match(src, /class="age"/); assert.match(src, /sentence\(STATUS/);
  assert.match(css, /#timeline \.item\.sel\{outline:0;box-shadow:0 0 0 2px/);
  assert.match(css, /#timeline \.item \.sub \.cp\{margin-left:2px;opacity:0/);
});

test('standing threads: ongoing group, pin marker, purpose box, menu entries and no echo for local actions', () => {
  assert.match(src, /it\.standing \? 'ONGOING'/); assert.match(src, /class="pin"/); assert.match(src, /class="purpose"/);
  assert.match(src, /data-a="pin"><kbd>w<\/kbd>/); assert.match(src, /'Reset status' : 'Solved'/);
  assert.match(src, /\['snooze', 'pin', 'purpose', 'link', 'rename'\]/);
});

test('time strip and panel exist, are read only and per tab', () => {
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="timebar"/);
  assert.match(src, /function timePanel/); assert.match(src, /function renderTimeBar/); assert.match(src, /st\.timeOpen = false/);
  assert.match(src, /desk books nothing/);
});

test('fill timesheet button exists in the time panel', () => {
  assert.match(src, /data-fill=/); assert.match(src, /Fill timesheet/); assert.match(src, /'\/api\/time\/fill'/);
});

test('time panel replaces only the middle pane and keeps the thread on the right', () => {
  assert.match(src, /html\.slice\(html\.indexOf\('<div class="dchat">'\)\)/);
});

test('month view and approve label exist', () => {
  assert.match(src, /function monthPanel/); assert.match(src, /data-tmode=/); assert.match(src, /data-tday=/); assert.match(src, /data-mnav=/);
  assert.match(fs.readFileSync(new URL('../public/keys.js', import.meta.url), 'utf8'), /return 'Approve';/);
});

test('holidays are skipped as missing days and shown on the month grid', () => {
  assert.match(src, /isWorkday\(b, d\.date\)/); assert.match(src, /cls = 'hol'/);
});

test('cancel works without Esc (Esc exits Safari full screen): Cmd+. and Ctrl+[ and a Cancel button', () => {
  assert.match(src, /const isCancel = /); assert.match(src, /e\.key === '\.'/); assert.match(src, /e\.key === '\['/);
  assert.doesNotMatch(src, /<kbd>Esc<\/kbd> cancel/); assert.match(src, /data-cancel/);
});

test('dictation: browser speech recognition only fills the box; no server-side transcription any more', () => {
  assert.match(src, /webkitSpeechRecognition/); assert.match(src, /interimResults = true/);
  assert.doesNotMatch(src, /\/api\/dictate|MediaRecorder/);
  const block = src.slice(src.indexOf('function dictation()'));
  assert.doesNotMatch(block, /\/action|\/api\/command/);
});

test('Enter while dictating stops listening first, so it sends what is in the box', () => {
  assert.match(src, /window\.deskDictation\?\.active\(\)\) window\.deskDictation\.stopForEnter\(\)/); assert.match(src, /sr\?\.abort\(\)/);
  assert.ok(src.indexOf('stopForEnter();') < src.indexOf("document.activeElement.id === 'cmd' && e.key === 'Enter'"), 'before the send branch');
});

test('an open page offers a reload when desk was updated', () => {
  assert.match(src, /function checkVersion/); assert.match(src, /id="newver"/); assert.match(src, /checkVersion\(\); \};/);
});

test('a proposal inside a lane message gets an Approve button that hides after approval', () => {
  assert.match(src, /data-approvemsg/); assert.match(src, /proposalOf\(m\.text\)/); assert.match(src, /it\.approvedTs/);
});

test('dictation word list: applied while dictating, editable in the view menu, learns from edits', () => {
  assert.match(src, /applyDict\(heard, st\.dict\)/); assert.match(src, /function offerLearn/); assert.match(src, /data-learn=/); assert.match(src, /id="dictpanel"|'#dictpanel'/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="dictbtn"/);
});

test('only the newest load and detail render win; no second Yes/No beside a pending draft card', () => {
  assert.match(src, /seq !== loadSeq\) return/); assert.match(src, /mySeq !== detailSeq\) return/);
  assert.match(src, /\(it\.draft && !it\.draftDone\) \|\| !canDecide\(it\) \? ''/);
});

test('topic icon row on cards and in the detail', () => {
  assert.match(src, /iconRow\(it\)/); assert.match(src, /iconRow\(it, \{ links: true \}\)/);
});

test('stamp() is a page-level helper, usable by every renderer', () => {
  assert.match(src, /^const stamp = /m);
});

test('card icons sit on the status line and never wrap', () => {
  assert.match(src, /<div class="stl">[\s\S]*<span class="stx">[\s\S]*iconRow\(it\)/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.stx\{display:flex[^}]*flex:none/); assert.match(css, /\.stx \.icons\{[^}]*flex-wrap:nowrap/);
});

test('All is the last tab; item pane scrolls as one below 1500px', () => {
  assert.match(src, /\{ id: 'all', label: 'All' \}\], ord/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /#detail\{padding:0;overflow:auto;display:block/); assert.match(css, /#detail \.dctx\{padding:14px 18px;overflow:visible;max-height:none\}/);
});

test('desktop density: one action row, clamped purpose with more/less', () => {
  assert.match(src, /<div class="actwrap">/); assert.match(src, /<details class="box standing pinpop"[^>]*data-dk="standing"/);
});

test('wrap up / close it buttons and one-line actions', () => {
  assert.match(src, /data-a="wrap"/); assert.match(src, /data-a="close"/); assert.match(src, /data-a="notyet"/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.actwrap\{flex-wrap:nowrap/); assert.match(css, /@container \(max-width:580px\)/);
});

test('new thread: one writing place, hint survives re-render', () => {
  assert.doesNotMatch(src, /id="ntitle"/);
  assert.match(src, /!noteTimer && !st\.compose\) \$\('#cmd'\)\.placeholder = defaultPh\(\)/);
});

test('long notes are clamped with more / less and the choice survives a re-render', () => {
  assert.match(src, /data-cl="rec"/); assert.match(src, /'\|more-'/);
});

test('no revisit banner box: the Yes label and the Snooze menu item carry the date', () => {
  assert.doesNotMatch(src, /revisitBanner\(it\)/);
  assert.match(src, /Snooze\$\{it\.revisit/);
});

test('why box is one closed line; refresh summary names lane and source', () => {
  assert.match(src, /<details class="box why"[^>]*data-dk="why"/); assert.match(src, /function srcSummary/); assert.match(src, /srcGroups\(refr\)/);
});

import { execFileSync } from 'node:child_process';
test('every browser script parses as an ES module (a syntax error would blank the whole page)', () => {
  for (const f of fs.readdirSync(new URL('../public/', import.meta.url)).filter((n) => n.endsWith('.js'))) {
    const code = fs.readFileSync(new URL('../public/' + f, import.meta.url), 'utf8');
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--input-type=module', '--check'], { input: code, stdio: ['pipe', 'pipe', 'pipe'] }), `public/${f} has a syntax error`);
  }
});

test('Shift+H / Shift+L move tabs, reset lives in the view menu', () => {
  assert.match(src, /e\.key === 'H' \|\| e\.key === 'L'/); assert.match(src, /async function moveTab/);
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /id="tabreset"/);
});

test('move to another lane: menu entry, key v, two-step picker', () => {
  assert.match(src, /data-a="moveto"><kbd>v<\/kbd>/); assert.match(src, /function moveMenu/); assert.match(src, /p\.a === 'moveto'/);
});

test('link icons: beside the title on cards and in the detail, icons do not select the card', () => {
  assert.match(src, /class="tlk"/); assert.match(src, /linkChips\(it, \{ max: 4, hand: true \}\)/); assert.match(src, /closest\('\[data-lk\]'\)\) return/);
});

test('wrap-up box: rows, close only when done, fix it, close anyway', () => {
  assert.match(src, /function wrapBox/); assert.match(src, /data-a="fixit"/); assert.match(src, /data-a="closeany"/); assert.match(src, /class="act" disabled>Close it/);
});

test('standing threads do not show the "Why it needs you" box', () => {
  assert.match(src, /it\.question && !it\.standing \? `<details class="box why"/);
});

test('responsive audit fixes stay in the stylesheet', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media\(max-width:380px\)\{#tb\{flex-wrap:wrap\}/); assert.match(css, /#confirm \.muted\{white-space:normal\}/);
  assert.match(css, /\.lk\.ic svg/); assert.match(css, /overflow-wrap:anywhere/);
});

test('action row wraps instead of overlapping in tight columns; wrap box replaces the top wrap button', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /@container \(max-width:470px\)\{\.actwrap\{flex-wrap:wrap\}/); assert.match(src, /it\.standing \|\| it\.wrap \? ''/);
});

test('back to list shows the list first; long Yes label gets two columns on phones', () => {
  assert.match(src, /setView\('list'\); if \(history\.state\?\.v === 'd'\) history\.back\(\)/);
  assert.match(fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'), /\.acts\.a1 \.act\.wide\{grid-column:span 2\}/);
});

test('confirm bars have a tappable Confirm button (phones have no Enter key)', () => {
  assert.match(src, /data-confirm type="button"><kbd>\$\{p\.multiline/);
  assert.match(src, /if \(e\.target\.closest\('\[data-confirm\]'\)\) \{ runPending\(\)/);
  assert.match(src, /data-newsend/);
});

test('notifications: service worker shows counts only, settings row, manifest linked', () => {
  const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(sw, /addEventListener\('push'/); assert.match(sw, /notificationclick/); assert.doesNotMatch(sw, /d\.title|d\.text|d\.body/, 'the payload has no item text to show');
  assert.match(html, /id="pushbtn"/); assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.equal(JSON.parse(fs.readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')).display, 'standalone');
});

test('the microphone is an inline line icon, restored after dictation, not a system emoji', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<button id="mic"[^>]*><svg/); assert.match(html, /<button id="clip"[^>]*><svg/); assert.match(html, /<button id="send"[^>]*><svg/);
  assert.match(src, /mic\.innerHTML = label === '🎙' \? MIC : STOP/);
});

test('List button acts on pointerdown and drops the keyboard (iPhone lost taps)', () => {
  assert.match(src, /addEventListener\('pointerdown', \(e\) => \{ const b = e\.target\.closest\?\.\('\[data-back\]'\)/); assert.match(src, /document\.activeElement\?\.blur\?\.\(\); closeDetail\(\)/);
});

test('an old page finds out about a new version when it returns to the foreground, and reloads only when nothing can be lost', () => {
  assert.match(src, /addEventListener\('visibilitychange', \(\) => \{ if \(document\.visibilityState === 'visible'\) checkVersion\(\)/);
  assert.match(src, /if \(nothingToLose\(\)\) \{ location\.reload\(\); return; \}/); assert.match(src, /setInterval\(checkVersion/);
});

test('Yes and No only render when there is something to decide; the keys explain themselves otherwise', () => {
  assert.match(src, /\(it\.draft && !it\.draftDone\) \|\| !canDecide\(it\) \? ''/);
  assert.match(src, /Nothing to decide on this item\. r replies, a asks the lane\./);
});

test('accessibility basics found by axe: one h1, landmarks, no skipped heading level, visible text inside the accessible name', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<header><h1 class="sr">desk<\/h1><\/header>/); assert.equal((html.match(/<h1[ >]/g) || []).length, 1, 'exactly one level-one heading');
  assert.match(html, /<div id="backbar"[^>]*role="navigation" aria-label="[^"]+"/);
  // an aria-label on a button replaces its visible text; if both exist the label must contain the text (WCAG 2.5.3), so text buttons carry no aria-label
  for (const m of html.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>([^<]+)<\/button>/g)) { const vis = m[2].replace(/[^\p{L}\p{N} ]/gu, '').trim().toLowerCase(); if (vis) assert.ok(m[1].toLowerCase().includes(vis), `aria-label "${m[1]}" must contain the visible text "${vis}"`); }
  assert.match(src, /querySelectorAll\('h4'\)\.forEach\(\(h\) => h\.setAttribute\('aria-level', '3'\)\)/);
});

test('keyboard help: every action key is listed once, and no key is promised twice', async () => {
  const { ACTION_KEYS } = await import('../public/keys.js');
  const list = src.match(/const KEYS = \[([\s\S]*?)\];\nconst KINDS/)[1];
  const keys = [...list.matchAll(/\['([^']+)',/g)].map((m) => m[1]);
  const single = keys.flatMap((k) => k.split(/\s+(?:\/|or)\s+/).map((x) => x.replace(/\s*\(.*?\)\s*/g, '').trim())).filter((x) => /^[A-Za-z]$/.test(x));
  const dup = single.filter((k, i) => single.indexOf(k) !== i); assert.deepEqual(dup, [], 'a key is listed for two things: ' + dup);
  for (const [action, k] of Object.entries(ACTION_KEYS)) assert.ok(single.includes(k), `key ${k} (${action}) is missing from the help`);
  // and the key handler agrees with the help: the plain letter used for "new thread" must not be an action key
  const m = src.match(/else if \(e\.key === '(.)'\) \{ e\.preventDefault\(\); startNew\(\); \}/); assert.ok(m, 'new thread key exists'); assert.ok(!Object.values(ACTION_KEYS).includes(m[1]), 'new thread key collides with an action key');
});

test('wrap-up box can be folded away and comes back when the check changes', () => {
  assert.match(src, /const wrapKey = \(w\) =>/); assert.match(src, /data-wrapfold=\"hide\"/); assert.match(src, /wrapFolded\(\)\[it\.id\] === wrapKey\(w\)/);
});

test('an applied recommendation folds to one line and drops the Apply button', () => {
  assert.match(src, /it\.recApplied \? `<details class=\"box recdone\"/);
});

test('a Send button sits beside the message box and sends through the same Enter path', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<\/textarea><button id="send" type="button" aria-label="Send message"/);
  assert.match(src, /closest\('#send'\)[\s\S]{0,160}key: 'Enter'/);
});

test('not on you card and unblock options: card only on waiting items, one Approve per option, key u explained', () => {
  assert.match(src, /function blockedCard\(it\) \{\n  if \(it\.standing \|\| it\.status !== 'waiting'\) return '';/);
  assert.match(src, /data-opt="\$\{i\}"/); assert.match(src, /Unblock is for items that are waiting on others\./);
  assert.match(src, /\['u', 'unblock:/);
});

test('Focus is the first tab and the default landing page, with its three sections', () => {
  const app = src;
  assert.match(src, /tab: 'focus', filter: 'open'/);
  assert.match(src, /const focus = \{ id: 'focus', label: 'Focus' \}[\s\S]*return \[focus, \.\.\./);
  for (const h of ['Do these first', 'AI is working', 'Waiting on others', 'Locked tabs']) assert.ok(app.includes(h), h);
  assert.match(src, /fpill/);
});

test('Focus groups by customer and puts customer tabs first', () => {
  assert.match(src, /const isCustTab = /);
  assert.match(src, /custFirst\(arr\)/);
  assert.match(src, /data-fby/);
});

test('Check all: button, panel and a confirm step before anything closes', () => {
  assert.match(src, /data-check/); assert.match(src, /data-chkclose/);
  assert.match(src, /if \(!c\.confirm\) \{ c\.confirm = true/);
});

test('an open Confirm box does not swallow Enter or Send from the composer', () => {
  assert.match(src, /e\.key === 'Enter' && st\.pending && e\.target\?\.id !== 'cmd'/);
});

test('Clean up: button, closed-just-now box with Reopen', () => {
  assert.match(src, /data-cleanup/); assert.match(src, /data-reopen/); assert.match(src, /Closed just now/);
});

test('Recheck all: preview with the full text, a two-step send', () => {
  assert.match(src, /data-recheck/); assert.match(src, /data-rcsend/); assert.match(src, /Show text/);
  assert.match(src, /if \(!r\.confirm\) \{ r\.confirm = true/);
});

test('Focus counters are buttons that jump to their section, and stay pinned', () => {
  for (const k of ['fneeds', 'fwork', 'fwait', 'done']) assert.ok(src.includes(`data-fgo="${k}"`), k);
  assert.match(src, /e\.target\.closest\('\[data-fgo\]'\)/);
  assert.match(src, /class="fpill fcnt"/);
});

test('Fix gaps shares the preview panel with Recheck all', () => {
  assert.match(src, /data-fixgaps/); assert.match(src, /openRecheck\('fix'\)/); assert.match(src, /\/api\/fixgaps/);
});

test('an empty lane tab sends plain messages to its own lane', () => {
  assert.match(src, /const tabLane = \(\) =>/); assert.match(src, /`to \$\{tabLane\(\)\}: \$\{text\}`/);
});

test('sent messages stay visible on the tab (outbox)', () => {
  assert.match(src, /SENT FROM DESK/); assert.match(src, /outbox: d\.outbox/);
});

test('outbox shows live peer status and refreshes while a message waits', () => {
  assert.match(src, /function peerLine/); assert.match(src, /st\.outbox\?\.length/);
});

test('api retries while desk restarts (502/503/504) instead of showing a bare status code', () => {
  assert.match(src, /\[502, 503, 504\]\.includes\(r\.status\)/); assert.match(src, /Desk is restarting/);
});

test('Time week view is the current calendar week, not the last seven days', () => {
  assert.match(src, /function weekDays\(b\)/); assert.match(src, /const days = weekDays\(b\)/); assert.doesNotMatch(src, /b\.days\.slice\(-7\)/);
});

test('y closes an item whose wrap-up check is all OK (same as the Close it button)', () => {
  assert.match(src, /a === 'yes' && it\.wrap && !it\.standing && it\.wrap\.ok === it\.wrap\.total/);
});

test('titles render `code` and **bold**, escaped first', () => {
  assert.match(src, /const tHtml = \(t\) => esc\(t\)/); assert.ok(!/\$\{esc\(it\.title\)\}/.test(src));
});

test('sent block shows read receipts and wake hook state', () => {
  assert.match(src, /function receiptText/); assert.match(src, /No wake hook is set/);
});

test('background sends: per-card busy flag and message id, confirm box of another card is not touched, failed text is kept per card', () => {
  assert.ok(!/st\.cmdBusy/.test(src)); assert.match(src, /st\.busy\.has\(bkey\)/); assert.match(src, /\(st\.sendIds \|\|= \{\}\)\[sid\]/);
  assert.match(src, /if \(st\.pending === p\) cancelPending\(\)/); assert.match(src, /st\.unsent/);
});

test('sent block is compact: one status line per lane, one line per message', () => {
  assert.match(src, /const obRows = \(st\.outbox \|\| \[\]\)\.slice\(0, 4\)/); assert.match(src, /class="outg"/);
});

test('rename is in the More menu and sends no lane message', () => {
  assert.match(src, /data-a="rename">Rename…/); assert.match(src, /\['snooze', 'pin', 'purpose', 'link', 'rename'\]/);
});

test('pushed items can be moved to another tab from the More menu (movetab), amux cards keep lane moves', () => {
  assert.match(src, /Move to another tab…/); assert.match(src, /!t\.locked/); assert.match(src, /tabMode: true/); assert.match(src, /action: 'movetab', tab: p\.to/);
});

test('customer alert banner, chip, pinned sort and ack are wired', () => {
  assert.match(src, /function alertBar\(\)/); assert.match(src, /const alertChip/); assert.match(src, /const aw = \(x\) =>/); assert.match(src, /data-alertack/); assert.match(src, /action: 'ack'/);
});

test('monitor alerts say how long they have been open, not an SLA breach', () => {
  assert.match(src, /it\.source === 'monitor' \? `open for \$\{fmtDur/);
});

test('alert cards have Investigate and fix now, Open first opens the detail on a phone, acknowledge explains itself', () => {
  assert.match(src, /data-a="fixnow"/); assert.match(src, /openDetail\(\); const d = \$\('#detail'\)/); assert.match(src, /Stops this red banner/);
});

test('Focus pins a Working on strip of recently touched cards', () => {
  assert.match(src, /RECENT_WORK_MS/); assert.match(src, /sec\('fnow', 'Working on'/); assert.match(src, /recent: items\.filter\(\(x\) => x\.touched/);
});

test('the lightbox swipes through every picture of the card, with a counter and a close button', () => {
  assert.match(src, /function openLightbox/); assert.match(src, /querySelectorAll\('img\.zoomable'\)/); assert.match(src, /lbstrip/); assert.match(src, /ArrowRight/);
});

test('Share: the viewer and desk-held attachments offer the share sheet with the file, falling back to the link and a download', () => {
  assert.match(src, /async function shareFile/); assert.match(src, /navigator\.canShare\?\.\(\{ files: \[f\] \}\)/); assert.match(src, /navigator\.share\(\{ url:/); assert.match(src, /a\.download/);
  assert.match(src, /class="lbs"/); assert.match(src, /\[data-share\]/);
  const mdsrc = fs.readFileSync(new URL('../public/md.js', import.meta.url), 'utf8'); assert.match(mdsrc, /data-share/);
});

test('Focus has a Ready to check section and chip', () => {
  assert.match(src, /sec\('fready', 'Ready to check'/);
  assert.match(src, /data-fgo="fready"/);
});

test('Working on stays above Ready to check and Do these first', () => {
  const a = src.indexOf("sec('fnow'"), b = src.indexOf("sec('fready'"), c = src.indexOf("sec('fneeds'");
  assert.ok(a > 0 && a < b && b < c);
});

test('Focus shows a card once: Working on takes it out of the lists, and a same-title thread on one lane is folded', () => {
  assert.match(src, /const top = new Set\(g\.recent\.map/);
  assert.match(src, /function dedupeThreads/);
  assert.match(src, /return \[\.\.\.g\.recent, \.\.\.g\.closeReady, \.\.\.g\.ready/);
});

test('every card row shows its subagent chip', () => {
  assert.match(src, /const agentChip = /);
  assert.ok((src.match(/agentChip\(it\)/g) || []).length >= 4);
});

test('focus mode: key z toggles, Esc leaves, it is remembered, and the buttons share one handler', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(src, /e\.key === 'z'[^}]*toggleZen\(\)/);
  assert.match(src, /isCancel\(e\) && zen[\s\S]{0,300}toggleZen\(false\)/);
  assert.match(src, /localStorage\.setItem\('desk\.zen'/); assert.match(src, /localStorage\.getItem\('desk\.zen'\)/);
  assert.match(src, /closest\('\[data-zen\]'\)/);
  assert.ok((html.match(/data-zen/g) || []).length >= 3, 'toolbar, phone back bar and the floating exit button');
  assert.match(css, /html\.zen #tabs/); assert.match(css, /html\.zen #list/); assert.match(css, /html\.zen #zenx/);
  assert.match(src, /\['z', 'focus mode/); // listed in the ? help
});

test('the working box is one line (action, time, start of the command) and opens to the whole command', () => {
  assert.match(src, /const liveHtml = \(it, inf\)/);
  assert.match(src, /\$\{liveHtml\(it, inf\)\}/);
  for (const c of ['lhd', 'lel', 'lcmd', 'lfull']) assert.match(src, new RegExp(`class="${c}"`));
});

test('Recheck now row: monitor sources show last checked, a Recheck now button and the result', () => {
  assert.match(src, /data-wrecheck/);
  assert.match(src, /async function doWatchRecheck[\s\S]{0,400}\/api\/watch\/recheck/);
  assert.match(src, /newly resolved/);
});

test('a collapsed incident group hides every member, the first one too', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /html \+= groupRow\(g, gOpen\); if \(!gOpen\) return;/);
});

test('the red bar has keyboard shortcuts: Shift+A acknowledges all, Shift+O opens the first', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /e\.key === 'A'\) \{ e\.preventDefault\(\); return alertAckAll\(\)/);
  assert.match(js, /e\.key === 'O'\) \{ e\.preventDefault\(\); return alertOpenFirst\(\)/);
  assert.match(js, /\['A \/ O  \(Shift\)'/);
  assert.match(js, /Acknowledge all <kbd>A<\/kbd>/);
});
test('incidents explained by a cause card are left out of Focus', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /dedupeThreads\(all\.filter\(\(x\) => !x\.explainedBy\)\)/);
});

test('key b hides only the left sidebar on desktop, remembered, and the message box follows', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(js, /e\.key === 'b'\) \{ e\.preventDefault\(\); return toggleSide\(\)/);
  assert.match(js, /localStorage\.getItem\('desk\.hideList'\)/);
  assert.match(js, /function toggleSide\(\) \{ if \(isPhone\(\)\) return;/);
  assert.match(js, /\['b', 'hide \/ show the left sidebar only/);
  assert.match(css, /html\.nolist #list,html\.nolist \.rz-list\{display:none\}/);
  assert.match(css, /html\.nolist footer\{margin-left:0/);
  assert.match(css, /html\.nolist:not\(\.two\) footer\{margin-left:var\(--w-ctx\)\}/);
});

test('zen on desktop: one-column grid so the card scrolls inside, box margin reset, room for the exit button', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /html\.zen main\{display:grid;grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /html\.zen footer\{margin-left:0;border-left:0\}/);
  assert.match(css, /html\.zen #detail \.dctx\{padding-right:60px\}/);
  assert.match(css, /html\.zen:not\(\.two\) footer\{margin-left:var\(--w-ctx\)\}/);
  assert.match(css, /html\.zen:not\(\.two\) #detail \.dchat\{padding-right:64px\}/);
});

test('composer: clip, mic and send share the box height, inline icons', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /#composer\{--ch:44px;align-items:stretch\}/);
  assert.match(css, /#clip,#mic,#send\{[^}]*width:var\(--ch\);height:var\(--ch\)/);
  assert.match(css, /@media\(max-width:820px\)\{#composer\{--ch:48px\}/);
});

test('after a send the message box loses focus on desktop so shortcuts work again', () => {
  assert.match(src, /function leaveBox\(\) \{ if \(matchMedia\('\(min-width:821px\)'\)\.matches && document\.activeElement\?\.id === 'cmd'\) document\.activeElement\.blur\(\); \}/);
  assert.equal((src.match(/leaveBox\(\);/g) || []).length, 2);
});

test('sidebar: chip shrinks, list never scrolls sideways, list runs beside the message box', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.agent\{max-width:100%;min-width:0;overflow:hidden;text-overflow:ellipsis\}/);
  assert.match(css, /#list\{overflow-x:hidden\}/);
  assert.match(css, /main\{margin-bottom:calc\(-1 \* var\(--fh,0px\)\)\}/);
  assert.match(css, /#detail\{margin-bottom:var\(--fh,0px\)\}/);
  assert.match(src, /function footerHeight\(\)/);
});

test('no focus ring around the list container, controls keep theirs', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /#timeline:focus,#timeline:focus-visible\{outline:none\}/);
  assert.doesNotMatch(css, /button:focus(-visible)?\{outline:none/);
});

test('conversation column is not capped at 980 px on desktop', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media\(min-width:821px\)\{#detail \.dchat>\.box\{max-width:none\}\}/);
});

test('card header: title first with the status pill, one facts line, chips on the title row', () => {
  assert.match(src, /<div class="hd hd2">\$\{avatar\(it, 'big'\)\}<div class="hdt"><div class="tline"><h2>\$\{hg\(it\)\}\$\{tHtml\(it\.title\)\}<\/h2><span class="st s-\$\{it\.status\}">/);
  assert.match(src, /nm = esc\(it\.person\?\.name \|\| shownLane\(it\)\)/); // the lane name is a link to its tab, a person's name plain text
  assert.match(src, /<span class="who">\$\{nm\}<\/span>/);
  assert.match(src, /data-golane=/);
  assert.match(src, /\(it\.person\?\.name \|\| shownLane\(it\)\) === it\.source \? ''/);
  assert.doesNotMatch(src, /<div class="ttl"><h2>/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.hd2 \.tline h2\{margin:0;font-size:19px/);
  assert.match(css, /\.hd2 \.who\{font-size:12\.5px;font-weight:500;color:var\(--mut\)\}/);
  assert.match(css, /\.actwrap kbd\{display:none\}/);
  assert.match(css, /\.hd2>\.cp\{position:absolute;top:0;right:0/);
});

test('page keys scroll the conversation from any focus; space pages too; a long message keeps its own paging', () => {
  assert.match(src, /\['PageDown', 'PageUp', 'Home', 'End'\]\.includes\(e\.key\)/);
  assert.match(src, /e\.key === ' ' && !typing/);
  assert.match(src, /box\.clientHeight \* 0\.85/);
  assert.match(src, /cmd\.scrollHeight > cmd\.clientHeight \+ 1/);
});

test('standing note is a pin beside the status pill with a popover, not a row', () => {
  assert.match(src, /\$\{it\.standing \? `<details class="box standing pinpop"/); // on the facts line since #68, still a popover
  assert.match(src, /<summary title="Standing thread:/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.hd2 details\.pinpop \.pur\{position:absolute/);
});

test('lane message text is not capped at 76ch on desktop', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /@media\(min-width:821px\)\{\.m\.from \.md>p,\.m\.from \.md>ul,\.m\.from \.md>ol,\.m\.from \.md>blockquote\{max-width:none\}\}/);
});

test('a running timer alone does not broadcast to every open desk', () => {
  const server = fs.readFileSync(new URL('../server/app.mjs', import.meta.url), 'utf8');
  assert.match(server, /act\.replace\(\/ · \(\?:\\d\+m\\s\*\)\?\\d\+s\$\/, ''\)/);
  assert.match(server, /Date\.now\(\) - \(w\.mt \|\| 0\) > 15000/);
});

test('the list carries only the last messages; the open card reads its whole thread from the card endpoint', () => {
  const server = fs.readFileSync(new URL('../server/app.mjs', import.meta.url), 'utf8');
  assert.match(server, /const LIST_MSGS = 6/);
  assert.match(server, /messages: i\.messages\.slice\(-keep\), msgTotal/);
  assert.match(src, /const msgs = it\.messages \|\| \[\];/);
});

test('a long thread draws only the newest 40 messages with a show-older button; markdown is parsed once per text', () => {
  assert.match(src, /const SHOW = 40/);
  assert.match(src, /data-older/);
  assert.match(src, /e\.target\.closest\('\[data-older\]'\)/);
  const mdsrc = fs.readFileSync(new URL('../public/md.js', import.meta.url), 'utf8');
  assert.match(mdsrc, /const mdCache = new Map\(\)/);
});

test('performance round 2: detail by change, slim list, thumbnails, not-modified, one write a second', () => {
  const server = fs.readFileSync(new URL('../server/app.mjs', import.meta.url), 'utf8');
  const store = fs.readFileSync(new URL('../server/store.mjs', import.meta.url), 'utf8');
  const mdsrc = fs.readFileSync(new URL('../public/md.js', import.meta.url), 'utf8');
  assert.match(src, /\?have=/); assert.match(src, /extra\.same && held/);
  assert.match(server, /same: true, key/); assert.match(server, /const slimItem = /); assert.match(server, /delete o\.checklist/);
  assert.match(server, /return jsonTag\(res, req, payload\)/); assert.match(server, /res\.writeHead\(304/);
  assert.match(server, /thumbPng\(/); assert.match(mdsrc, /thumbWidth/); assert.match(mdsrc, /data-full=/);
  assert.match(store, /flush\(\)/); assert.match(store, /this\.delay \?\? 1000/);
});

test('flicker: while a lane works only its live line is patched, not the whole page', () => {
  assert.match(src, /<!--ty--><div class="m from typing">/); assert.match(src, /<!--\/ty-->/);
  assert.match(src, /const tyEl = sameItem && tyNow && lastTy && lastStable === stable/);
  assert.match(src, /l\.textContent = /); assert.match(src, /tyEl\.replaceWith\(n\)/);
  assert.match(src, /lastStable = stable; lastTy = tyNow;/);
});

test('New thread preselects the tab lane and the herdr session project, only lanes on offer', () => {
  const i = src.indexOf('async function startNew'), body = src.slice(i, i + 1400);
  assert.match(body, /tabL/);
  assert.match(body, /herdrProj/);
  assert.match(body, /laneNames\.includes\(l\)/);
});

test('herdr cards show their project, not the lane acme', () => {
  assert.match(src, /const shownLane = \(it\) => it\.source === 'herdr'/);
  assert.ok(!/it\.person\?\.name \|\| it\.lane\b/.test(src), 'rows use shownLane');
});

test('less wasted space: pills and actions share one block, the pin is on the facts line, the copy button is in the corner', () => {
  assert.match(src, /<div class="fbar"><div class="fpill fcnt"/);
  assert.match(css, /\.hd2>\.cp\{position:absolute;top:0;right:0/);
  const meta = src.slice(src.indexOf('<div class="meta">'), src.indexOf('<div class="hchips">'));
  assert.match(meta, /pinpop/);
});

test('no lock icon on tab labels or in the Focus locked-tabs line; the wall stays on the server', () => {
  assert.ok(!src.includes('🔒'));
});

test('customer logos: icon-only tabs and logo tiles on their cards, only for tabs flagged iconOnly', () => {
  assert.match(src, /t\.iconOnly && t\.domain \? logoTile\(t\.domain, 'tl'\)/);
  assert.match(src, /aria-label="\$\{esc\(t\.label\)\}"/);
  assert.match(src, /const iconTabOf = \(it\) => st\.tabs\.find/);
  const tabsJson = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url), 'utf8')).tabs;
  assert.deepEqual(tabsJson.filter((t) => t.iconOnly).map((t) => t.id).sort(), ['globex', 'initech']);
});

test('status lines: hours bar, refresh summary and source rows are one line each', () => {
  assert.match(src, /h missing\$\{days > 1/);
  assert.match(src, /const srcGroups = /);
  assert.match(src, /oneLane \? ''/);
  assert.match(css, /#timebar\{white-space:nowrap/);
  assert.match(css, /\.srclist \.src\{display:inline-flex;[^}]*white-space:nowrap/); // compact chips that wrap, not a full-width row per source
});

test('Status sends at once without a confirm; other actions still confirm', () => {
  assert.match(src, /if \(a === 'status'\) runPending\(\);/);
  assert.ok(!/if \(a === 'reply'\) runPending\(\)/.test(src) && !/if \(a === 'process'\) runPending\(\)/.test(src));
});

test('Approve & send on a draft sends at once; Deny and Modify still confirm', () => {
  assert.match(src, /if \(a === 'yes' && it\.draft && !it\.draftDone\) runPending\(\);/);
  assert.ok(!/if \(a === 'no'\) runPending\(\)/.test(src) && !/if \(a === 'edit'\) runPending\(\)/.test(src));
});

test('a handled draft shows its outcome first and is muted, not an open-draft look', () => {
  assert.match(src, /✕ Denied, not sent/);
  assert.match(src, /handed to the lane'\}<\/b>/);
  assert.doesNotMatch(src, /<summary><b>Draft from \$\{esc\(it\.lane\)\}<\/b> \$\{to\} <span class="muted">· \$\{label\}/);
});

test('quick switch: Ctrl/Cmd+J palette, backtick flip, recent button, walls never recorded', () => {
  assert.match(src, /=== 'j'\) \{ e\.preventDefault\(\); return openSwitcher\(\)/);
  assert.match(src, /e\.key === '`'\) \{ e\.preventDefault\(\); flipRecent\(\)/);
  assert.match(src, /function noteRecent\(it\) \{ if \(!it \|\| !it\.id/); assert.ok(!/visibleRecent/.test(src)); assert.match(src, /filter\(\(t\) => t\.locked\)/); /* the switcher lists locked-tab cards on every tab, Owner's decision */
  assert.match(fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), /data-recent/);
  assert.match(src, /import \{ pushRecent, paletteRows, flipTarget \} from '\.\/recent\.js'/);
});

test('removing a pin asks first', () => {
  assert.match(src, /label: 'Remove the pin\? The thread can then be closed and drop out of the list'/);
});

test('finished wrap-ups: one-tap close with Undo, and a batch Ready to close block in Focus', () => {
  assert.match(src, /if \(a === 'close'\) runPending\(\);/);
  assert.match(src, /if \(p\.a === 'close'\) showUndo\(\[p\.it\]\);/);
  assert.match(src, /Acknowledge and close<\/button><button class="act s-notyet"/);
  assert.match(src, /const finishedWrap = \(x\) => !x\.standing && x\.status !== 'solved'/);
  assert.match(src, /sec\('fclose', `Ready to close/);
  assert.match(src, /data-closeall/);
  assert.match(src, /action: 'reopen'/);
  assert.ok(!/if \(a === 'closeany'\) runPending\(\)/.test(src));
});

test('list rows have no icon line any more; key d still sends at once', () => {
  assert.ok(!/const rowActs/.test(src));
  assert.match(src, /const itemRow = \(it, i\) => \{/);
  assert.ok(!/data-ra="status"/.test(src));
  assert.match(src, /if \(a === 'dig'\) runPending\(\);/);
});

test('the switcher passes the open card so it is not offered', () => {
  assert.match(src, /paletteRows\(getRecent\(\), qs\.all, qs\.q, 12, st\.items\[st\.sel\]\?\.id/);
});

test('quick switcher rows can check again and dig deeper without leaving', () => {
  assert.match(src, /data-qa="status"[^]*>Check<\/button>[^]*data-qa="dig"[^]*>Dig<\/button>/);
  assert.match(src, /e\.key === 'Enter' && e\.shiftKey\) \{ stop\(\); qsAsk\(qs\.sel, 'status'\)/);
  assert.match(src, /e\.key === 'Enter' && \(e\.altKey \|\| e\.ctrlKey \|\| e\.metaKey\)\) \{ stop\(\); qsAsk\(qs\.sel, 'dig'\)/);
  assert.match(src, /closest\('\[data-qa\]'\)/);
});

test('the new-thread button tooltip names the real key, Shift+N', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /start a thread \(Shift\+N\)/);
  assert.match(src, /e\.key === 'N'\) \{ e\.preventDefault\(\); startNew\(\)/);
});

test('the switcher uses the server full-text search with a short pause and shows the matching line', () => {
  assert.match(src, /\/api\/search\?q=/);
  assert.match(src, /qs\.srv\.q === qs\.q\.trim\(\)/);
  assert.match(src, /qssn/);
  assert.match(src, /qsSearch\(\); qsRender\(\)/);
});

test('opening a card by link or from the switcher keeps the Open filter; only solved or snoozed use their own list', () => {
  assert.match(src, /st\.filter = \['solved', 'snoozed'\]\.includes\(x\.item\?\.status\) \? x\.item\.status : 'open'/);
  assert.ok(!/st\.tab = x\.item\?\.tab \|\| \(x\.item\?\.wall\) \|\| 'all'; st\.filter = 'all'/.test(src));
});

test('desk inputs are marked so password managers stay out of the switcher and the composer', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(src, /class="qsin" type="search" name="desk-card-search" data-bwignore="true" data-lpignore="true" data-1p-ignore="true"/);
  assert.match(html, /autocomplete="off" data-bwignore="true"[^>]*><\/textarea>/);
});




test('go to a tab: g opens a hint strip, a letter goes, 0 Focus, . All; digits no longer switch tabs', () => {
  assert.match(src, /import \{ buildGroups, groupOf, groupCount, groupTarget \} from '\.\/groups\.js'/);
  assert.match(src, /setKeep\(\$\('#tabs'\), tabsBar\(\)\)/);
  assert.match(src, /e\.key === 'g'\) \{ e\.preventDefault\(\); return openGo\(\)/);
  assert.match(src, /find\(\(x\) => x\.key && x\.key === e\.key\.toLowerCase\(\)\)/);
  assert.match(src, /if \(e\.key === '0'\) \{ stop\(\); closeGo\(\); return goTab\('focus'\)/);
  assert.ok(!/curGroup\(\)\?\.tabs\[Number\(e\.key\) - 1\]/.test(src), 'digits must not switch tabs');
  assert.ok(!/navLevel/.test(src), 'the Esc level is gone');
});

test('phone tab bar: Focus and All first, active chip scrolled into view, hint strip hidden', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.tabrow\.g1 \.tab\[data-tab=focus\]\{order:-2\}\.tabrow\.g1 \.tab\[data-tab=all\]\{order:-1\}/);
  assert.match(css, /#gohint\{display:none\}/);
  assert.match(src, /querySelectorAll\('#tabs \.tab\.on'\)\.forEach\(\(el\) => el\.scrollIntoView\(\{ inline: 'nearest', block: 'nearest' \}\)\)/);
});

test('icons in the go strip and in the quick switcher rows', () => {
  assert.match(src, /import \{ icon as ico \} from '\.\/icons\.js'/);
  assert.match(src, /\$\{tabIco\(t, 'gi'\)\}/);
  assert.match(src, /class="qsico gg-/);
  assert.match(src, /const tabIco = \(t, cls = ''\) => t\.iconOnly && t\.domain \? logoTile/);
});

test('Ongoing standing threads are sorted by latest activity, newest first', () => {
  assert.match(src, /ongoing: items\.filter\(\(x\) => x\.standing && !x\.ready\)\.sort\(\(a, b\) => Math\.max\(b\.touched \|\| 0, b\.ts \|\| 0\) - Math\.max\(a\.touched \|\| 0, a\.ts \|\| 0\)\)/);
});

test('a tab with avatarIcon draws its icon as the card avatar', () => {
  assert.match(src, /t\.avatarIcon && t\.icon/);
  const cfg = JSON.parse(fs.readFileSync(new URL('../config/tabs.example.json', import.meta.url), 'utf8')).tabs;
  assert.equal(cfg.find((t) => t.id === 'plan').avatarIcon, true);
});

test('Not on you is one compact row: header with the Unblock button, who and what on one line', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(src, /<div class="bhead"><span class="bt">Not on you<\/span><span class="calm">[^<]*<\/span><button class="act unb" data-a="unblock"/);
  assert.match(css, /\.blocked \.act\.unb\{width:auto;margin:0 0 0 auto/);
  assert.ok(!/You can leave this alone/.test(src), 'the long calm line is gone');
});

test('the wrap-up check sends at once, no confirm bar', () => {
  assert.match(src, /if \(a === 'wrap'\) runPending\(\); \/\/ the wrap-up check sends at once too/);
});

test('approving a proposed timesheet row books it at once, no confirm bar', () => {
  assert.match(src, /cur !== v && v === 'yes' \? sendTime\(ln, \[key\]\)/);
  assert.match(src, /v === 'yes' \? sendTime\(ln\) : load\(\)/);
  assert.match(src, /const ps = e\.target\.closest\('\[data-psend\]'\); if \(ps\) \{ sendTime\(ps\.dataset\.psend\)/);
});

test('red system notes are only for problems; a captured desk-lane answer is a normal message', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(src, /\(t\.system \|\| \(t\.who === 'desk' && !t\.captured\)\)/);
  assert.match(src, /const SYS_BAD = \/NOT SENT\|/);
  assert.match(src, /class="sysnote\$\{SYS_BAD\.test\(t\.text \|\| ''\) \? '' : ' info'\}"/);
  assert.match(css, /\.sysnote\.info\{border-color:var\(--line\)/);
});

test('timesheet rows already sent look sent, and hours sent but not booked are shown', () => {
  assert.match(src, /isSent = \(r\) => d\[r\.key\] && sent\[r\.key\] === d\[r\.key\]/);
  assert.match(src, /class="psent"/);
  assert.match(src, /h sent to \$\{esc\(b\.lane\)\}, not booked yet/);
  assert.match(src, /\$\{yes \+ no \? `<button class="act y" data-psend=/);
});

test('lane cards show their technology icon in the avatar tile and in the switcher rows', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(src, /import \{ compileTech, techOf as techOfRaw \} from '\.\/tech\.js'/);
  assert.match(src, /const tk = p\.lane && !p\.avatar \? techOf\(it, 1\)\[0\] : null/);
  assert.match(src, /techOf\(it, 1\)\[0\] \? techIco\(techOf\(it, 1\)\[0\]\) : tabIco\(t\)/);
  assert.match(css, /\.tmask\{display:inline-block;width:58%/);
});

test('the header agent chip keeps clear of the absolutely placed copy button', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.hd2 \.hchips\{margin-right:34px\}/);
});

test('an empty Apply or Northwind tab still writes to its lane, like every other tab', () => {
  const m = src.match(/const wallLane = [^\n]*\nconst tabLane = [^\n]*/); assert.ok(m, 'tabLane and wallLane are defined');
  const mk = (st) => new Function('st', m[0].replace(/\/\/[^\n]*/g, '') + '\nreturn tabLane();')(st);
  const st = (tab, items = []) => ({ items, sel: 0, tab, tabs: [{ id: 'infra', lanes: ['infra'] }], wallLanes: { apply: 'jobsearch', northwind: 'northwind' } });
  assert.equal(mk(st('jobsearch')), 'apply'); assert.equal(mk(st('northwind')), 'northwind'); assert.equal(mk(st('infra')), 'infra');
  assert.equal(mk(st('jobsearch', [{ id: 'x' }])), null, 'with a card open the reply goes through the card');
});

test('inbox: no repaint under a finger, the row answers at once, errors show inside the panel', () => {
  assert.match(src, /if \(html === ibx\.html\) return/); assert.match(src, /if \(ibx\.down\) \{ ibx\.dirty = true; return; \}/);
  assert.match(src, /pointerdown', \(\) => \{ ibx\.down = true; \}/); assert.match(src, /did not go through/);
  assert.match(src, /events: ibx\.data\.events\.filter\(\(x\) => x\.id !== id\)/); assert.doesNotMatch(src.slice(src.indexOf('// ---- Inbox'), src.indexOf('(function dictation')), /note\(er\.message\)/, 'no error hidden in the message box');
});

test('phone header: state chips in one swipe row, rare actions in a Tools sheet', () => {
  assert.match(src, /data-ftools/); assert.match(src, /getElementById\('tsheet'\)/); assert.match(src, /d\.id = 'tsheet'/);
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8'); const i = css.indexOf('Phone header');
  assert.ok(i > 0); const blk = css.slice(i);
  assert.match(blk, /\.fbar\{flex-wrap:nowrap;overflow-x:auto/); assert.match(blk, /#tsheet\{display:block;position:fixed/);
  for (const m of blk.matchAll(/min-height:(\d+)px/g)) assert.ok(Number(m[1]) >= 36, 'top-bar tap target under 36 px');
});

test('inbox: Close and Not yet map to the existing close and notyet actions', () => {
  assert.match(src, /ev\.kind === 'close' \? \(a === 'yes' \? 'close' : a === 'no' \? 'notyet' : a\) : a/);
});

test('keyboard: i opens the notifications panel, its keys are listed in the ? help', () => {
  assert.match(src, /e\.key === 'i'\) \{ e\.preventDefault\(\); return openInbox\(true\)/);
  const keys = src.slice(src.indexOf('const KEYS = ['), src.indexOf('];', src.indexOf('const KEYS = [')));
  assert.match(keys, /\['i', 'notifications/);
  for (const k of ["'j'", "'k'", "y:", "n:", "d:", "o:", "s:"]) assert.ok(src.includes(k), 'handles ' + k);
  assert.match(src, /Date\.now\(\) - ibx\.openedAt < 400/);
});

test('notifications panel closes by itself when nothing is left to approve', () => {
  assert.match(src, /const emptyAll = !ev\.length && !Object\.values\(d\.walled/); assert.match(src, /ibx\.closeT = setTimeout/);
  assert.match(src, /else if \(!emptyAll && ibx\.closeT\) \{ clearTimeout\(ibx\.closeT\)/);
});

test('time panel: planned hours are drawn hatched and kept out of booked; P refreshes, T opens the panel; both are in the help', () => {
  assert.match(src, /class=\"planbar\"/); assert.match(src, /planned \$\{fmtH\(wkPlan/); assert.match(src, /data-tprefresh/);
  assert.match(src, /e\.key === 'P'\) \{ e\.preventDefault\(\); return refreshProposals\(\)/); assert.match(src, /e\.key === 'T'\)/);
  const keys = src.slice(src.indexOf('const KEYS = ['), src.indexOf('];', src.indexOf('const KEYS = [')));
  assert.match(keys, /\['P', 'timesheet/); assert.match(keys, /\['T', 'timesheet/);
});

test('time panel: planned days after the shown week are listed under the bars and open the month', () => {
  assert.match(src, /const laterPlan = /); assert.match(src, /data-plater/); assert.match(src, /st\.timeMode = 'month'; st\.timeMonth = pl\.dataset\.plater/);
});

test('sideways rows keep their scroll on a refresh; the active tab scrolls into view only when it changes', () => {
  assert.match(src, /function setKeep\(el, html\)/); assert.match(src, /el\.dataset\.kept === html/); assert.match(src, /x\.scrollLeft = pos\[i \+ 1\]/);
  assert.match(src, /setKeep\(\$\('#tabs'\), tabsBar\(\)\)/); assert.match(src, /setKeep\(\$\('#chips'\)/); assert.match(src, /setKeep\(\$\('#timeline'\), listHtml\)/);
  assert.match(src, /if \(actKey !== lastActiveTab\)/); assert.doesNotMatch(src, /\$\('#tabs'\)\.innerHTML = tabsBar/);
});

test('time panel: a future workday the lane has not reported on says so and points at P', () => {
  assert.match(src, /const gapDays = /); assert.match(src, /Not reported by the lane yet/); assert.match(src, /data-tgap/);
  assert.match(css, /\.later\.gap\{/);
});

test('paste takes the same files as the paperclip, a PDF from WhatsApp included', () => {
  assert.match(src, /const attachable = /); assert.match(src, /application\\\/\(pdf\|json/); assert.match(src, /const pastedFiles = /); assert.match(src, /i\.kind === 'file'/);
  assert.match(src, /\$\('#cmd'\)\.addEventListener\('paste', onPaste\)/);
  assert.match(src, /e\.target\?\.id !== 'ctext'\) return; const fs = pastedFiles\(e\)/);
  assert.match(src, /const all = \[\.\.\.files\]\.filter\(attachable\)/);
});

test('paste: beforeinput carries files too, and a paste we cannot take says what arrived', () => {
  assert.match(src, /addEventListener\('beforeinput'/); assert.match(src, /insertFromPaste/); assert.match(src, /const pasteWhy = /); assert.match(src, /function onPaste\(e\)/);
  assert.match(src, /Use the paperclip to attach it/); assert.match(src, /\$\('#cmd'\)\.addEventListener\('paste', onPaste\)/);
});

test('the paste trace is gone again', () => {
  assert.doesNotMatch(src, /pasteTrace|\/api\/debug\/paste/);
});

test('an empty paste (iOS hands over no file from another app) says so and names the Save to Files route', () => {
  assert.match(src, /iOS gave desk nothing to paste/); assert.match(src, /WhatsApp > Share > Save to Files/);
  assert.match(src, /!\(cd\.types \|\| \[\]\)\.length && !filesOf\(cd\)\.length/);
});

test('a logo that failed to load is not requested again in the same session', () => {
  assert.match(src, /const badLogos = new Set\(\)/); assert.match(src, /window\.badLogo = /); assert.match(src, /badLogos\.has\(co\.domain\)/); assert.match(src, /badLogos\.has\(domain\) \? /);
});

test('the server remembers a missing icon for an hour', () => {
  const srv = fs.readFileSync(new URL('../server/app.mjs', import.meta.url), 'utf8');
  assert.match(srv, /const none = \(m\) => \{ res\.writeHead\(404[^}]*max-age=3600/); assert.match(srv, /return none\('no icon'\)/); assert.match(srv, /return none\('no image'\)/);
});

test('every lane name goes through the lane-link helpers, never plain text', () => {
  assert.doesNotMatch(src, /<b>\$\{esc\(it\.person\?\.name \|\| shownLane\(it\)\)\}<\/b>/, 'list rows use nameOrLane');
  assert.ok((src.match(/nameOrLane\(it\)/g) || []).length >= 5, 'list and Focus rows link the lane');
  for (const s of ['<h4>${laneBtn(b.lane)}', 'peer on">● ${laneBtn(o.lane)}', '${laneBtn(w.lane)} is working', "laneBtn(s.lane) + ' · '", '${laneBtn(l)}: ${esc(k.join']) assert.ok(src.includes(s), s);
  assert.match(src, /e\.target\.closest\('\[data-golane\]'\)/);
});

test('phones can reach new thread and settings from the card view too', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const bar = html.slice(html.indexOf('id="backbar"'), html.indexOf('</div>', html.indexOf('id="backbar"')));
  assert.match(bar, /id="newbtn2"/); assert.match(bar, /data-menu="view"/);
  assert.match(src, /newbtn, #newbtn2/); assert.match(src, /function placeVmenu/);
  assert.match(css, /#tabs,\.tabrow\{min-width:0;max-width:100%\}/, 'the tab row may shrink: no horizontal scroll from 821 px');
  assert.match(css, /@media\(pointer:coarse\)\{button\.lanelink/, 'lane-name links have a touch hit area');
});

test('collapsed text blocks are clamped by whole lines, not by a fixed height (#171)', () => {
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.cl\.clamp\{[^}]*-webkit-line-clamp:3/);
  assert.doesNotMatch(css, /\.cl\.clamp\{[^}]*max-height/);
  assert.match(css, /\.cl\.clamp :is\(p,ul,ol,li/);
});

test('red alert bar: Open first never looks dead (already open, item missing, load error all say so)', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const f = js.slice(js.indexOf('async function alertOpenFirst()'), js.indexOf('async function alertOpenFirst()') + 1500);
  assert.match(f, /already open/);
  assert.match(f, /not in this list any more/);
  assert.match(f, /Could not load the item/);
});
