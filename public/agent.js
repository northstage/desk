// Customer agent pill and panel (#172). Pure string builders, so the tests can run them without a browser.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const hhmm = (ms, tz = 'Europe/Zurich') => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
const dayName = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(new Date(ms));
const STEP = { sources: 'checking sources', agent: 'working on a request' };

// One line for the pill: { cls, label, detail }.
export function pillText(a, now = Date.now()) {
  const next = a.next ? ((new Date(a.next).toDateString() === new Date(now).toDateString()) ? hhmm(a.next, a.tz) : `${dayName(a.next, a.tz)} ${hhmm(a.next, a.tz)}`) : null;
  if (a.state === 'working') return { cls: 'run', label: 'Working', detail: STEP[a.step] || 'working' };
  if (a.state === 'paused') return { cls: 'warn', label: 'Paused by you', detail: '' };
  if (a.state === 'problem') { const bad = (a.sources || []).find((s) => s.ok === false); return { cls: 'err', label: 'Problem', detail: bad ? `${bad.label} failed` : (a.stepError || 'a source failed') }; }
  if (a.state === 'off') return { cls: 'off', label: 'Off hours', detail: next ? `resumes ${next}` : '' };
  if (a.held > 0 && a.state === 'idle') return { cls: 'warn', label: 'Check the cards', detail: `${a.held} new items held back` };
  return { cls: 'idle', label: 'Idle', detail: next ? `next check ${next}` : '' };
}
export const pillHtml = (a, now) => { const p = pillText(a, now); return `<button type="button" class="apill ${p.cls}" data-agent-open="${esc(a.profile)}" title="Customer agent: ${esc(a.profile)}"><span class="adot"></span><b>${esc(p.label)}</b>${p.detail ? ` <span class="muted">${esc(p.detail)}</span>` : ''}</button>`; };

const KIND = { quiet: 'q', worked: 'w', failed: 'f', capped: 'f', working: 'n' };
export function barHtml(a) {
  const total = Math.round(((Number(a.hours.end.slice(0, 2)) * 60 + Number(a.hours.end.slice(3))) - (Number(a.hours.start.slice(0, 2)) * 60 + Number(a.hours.start.slice(3)))) / a.hours.everyMin) + 1;
  const bars = (a.today || []).filter((r) => KIND[r.kind]).map((r) => `<i class="${KIND[r.kind]}" title="${esc(hhmm(r.ts, a.tz))} ${esc(r.kind)}"></i>`);
  while (bars.length < total) bars.push('<i class="x"></i>');
  return `<div class="abar">${bars.slice(0, total).join('')}</div>`;
}
const meter = (n, max) => `<div class="ameter"><b style="width:${Math.min(100, Math.round((n / Math.max(1, max)) * 100))}%"></b></div>`;
export function panelHtml(a, now = Date.now()) {
  const p = pillText(a, now), checksMax = Math.round((((Number(a.hours.end.slice(0, 2)) * 60 + Number(a.hours.end.slice(3))) - (Number(a.hours.start.slice(0, 2)) * 60 + Number(a.hours.start.slice(3)))) / a.hours.everyMin)) + 1;
  const quiet = (a.today || []).filter((r) => r.kind === 'quiet').length;
  const src = (a.sources || []).map((s) => `<div class="arow"><span class="adot ${s.ok === false ? 'err' : s.ok ? 'idle' : 'off'}"></span><b>${esc(s.label)}</b><span class="sp"></span><span class="muted small">${s.ok === false ? esc(s.error || 'failed') : s.ts ? `checked ${hhmm(s.ts, a.tz)} · ${s.new || 0} new${s.changed ? `, ${s.changed} changed` : ''}` : 'not checked yet'}</span></div>`).join('');
  const log = (a.log || []).map((l) => `<div class="arow"><span class="muted small">${esc(hhmm(Date.parse(l.ts) || 0, a.tz))}</span><span class="badge ${l.decision === 'deny' ? 'b-need' : ''}">${esc(l.decision === 'deny' ? 'blocked' : l.action || 'note')}</span>${esc(l.decision === 'deny' ? `${l.rule}: ${l.reason}` : l.action === 'card' ? `${l.kind === 'changed' ? 'Follow-up on' : 'Opened card for'} ${l.ref || ''}` : l.action === 'dispatch' ? 'Agent worked on a card' : l.action === 'capped' ? `Daily cap of ${l.cap} reached` : l.action === 'ai' ? (l.error ? `AI run failed: ${l.error}` : `AI worked on a card${l.draft ? ', draft waits for you' : ', notes added'}`) : '')}</div>`).join('') || '<div class="muted small">Nothing yet.</div>';
  const led = Object.entries(a.ledger || {}).map(([k, v]) => `${v} ${esc(k)}`).join(' · ') || 'empty';
  return `<div class="agentp" data-agent="${esc(a.profile)}"><div class="ahead"><b>Agent · ${esc(a.profile)}</b><span class="apill ${p.cls}"><span class="adot"></span><b>${esc(p.label)}</b>${p.detail ? ` <span class="muted">${esc(p.detail)}</span>` : ''}</span><span class="sp"></span>${a.state === 'paused' ? '<button type="button" class="btn" data-agent-act="resume">Resume</button>' : '<button type="button" class="btn" data-agent-act="pause">Pause</button>'}<button type="button" class="btn pri" data-agent-act="run">Run now</button><button type="button" class="btn" data-agent-close>Close</button></div>`
    + `<div class="agrid"><div class="box"><h4>Today, ${esc(a.hours.start)} to ${esc(a.hours.end)}, one bar per check</h4>${barHtml(a)}<div class="small muted">quiet checks use no model · blue = worked · red = failed</div></div>`
    + `<div class="box"><h4>Budget today</h4><div class="arow"><span>Agent runs</span>${meter(a.runsToday, a.cap)}<b>${a.runsToday} of ${a.cap}</b></div><div class="arow"><span>Checks</span>${meter(a.checksToday, checksMax)}<b>${a.checksToday} of ${checksMax}</b></div><div class="small muted">${quiet} quiet checks used no model. At the cap the agent stops and says so.</div><div class="small muted">Ledger: ${led}</div></div>`
    + `<div class="box"><h4>Sources</h4>${src}</div><div class="box"><h4>Activity log</h4>${log}</div></div></div>`;
}

// Which agents belong to the tab on screen: by lane, or by the tab's id (tabs of walled lanes do not list their lanes to the browser).
export const agentsForTab = (agents, tab) => agents.filter((a) => (tab?.lanes || []).includes(a.lane) || tab?.id === (a.tab || a.lane));
