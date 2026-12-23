// Grouping of related incident cards. Cards from one monitor that share a kind and start close together
// usually have one cause, so desk shows them as one group. Pure: no store, no clock.
const MIN = 60000;

// "SWISS OLYMPIC Nightly Cleanup: Missed heartbeat" -> name "SWISS OLYMPIC Nightly Cleanup", kind "Missed heartbeat".
export function splitTitle(title) {
  const t = String(title || ''), i = t.lastIndexOf(': ');
  return i > 0 ? { name: t.slice(0, i).trim(), kind: t.slice(i + 2).trim() || 'incident' } : { name: t.trim(), kind: 'incident' };
}

// Job = the trailing words most members share (at least two) ("Nightly Cleanup"); customer = what is left in front.
export function splitNames(names) {
  const words = names.map((n) => n.split(/\s+/).filter(Boolean)), count = new Map();
  for (const w of words) for (let i = 1; i < w.length; i++) { const s = w.slice(i).join(' '); count.set(s, (count.get(s) || 0) + 1); }
  return words.map((w) => {
    let best = null; // the trailing words most members share; on a tie the longer one ("Nightly Cleanup", not "Cleanup")
    for (let i = 1; i < w.length; i++) { const s = w.slice(i).join(' '), n = count.get(s); if (n >= 2 && (!best || n > best.n)) best = { i, s, n }; }
    return best ? { customer: w.slice(0, best.i).join(' '), job: best.s } : { customer: w.join(' '), job: '' };
  });
}

const tally = (arr) => { const m = new Map(); for (const x of arr) if (x) m.set(x, (m.get(x) || 0) + 1); return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)); };

// items: the open list of one view. Returns { items (copies with `group` = id where grouped), groups: { id: summary } }.
export function groupIncidents(items, { gapMin = 20, min = 3 } = {}) {
  const by = new Map();
  for (const it of items) {
    if (it.source !== 'monitor' || it.standing || it.status === 'solved' || it.status === 'snoozed' || it.explainedBy) continue; // explained incidents already sit under their cause
    const { kind } = splitTitle(it.title), k = `${it.tab || it.lane}|${kind.toLowerCase()}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(it);
  }
  const groups = {}, of = new Map();
  for (const [k, arr] of by) {
    arr.sort((a, b) => a.ts - b.ts);
    const split = new Map(splitNames(arr.map((x) => splitTitle(x.title).name)).map((p, i) => [arr[i].id, p])); // shared jobs are found across every incident of this kind, not only inside one group
    const runs = []; let run = [];
    for (const it of arr) { if (run.length && it.ts - run[run.length - 1].ts > gapMin * MIN) { runs.push(run); run = []; } run.push(it); }
    if (run.length) runs.push(run);
    for (const r of runs) {
      if (r.length < min) continue;
      const id = `grp:${k}:${r[0].ts}`, parts = r.map((x) => split.get(x.id));
      groups[id] = { id, size: r.length, kind: splitTitle(r[0].title).kind, lane: r[0].lane, tab: r[0].tab || null, from: r[0].ts, to: r[r.length - 1].ts, members: r.map((x) => x.id), customers: tally(parts.map((p) => p.customer)), jobs: tally(parts.map((p) => p.job)) };
      for (const x of r) of.set(x.id, id);
    }
  }
  return { items: items.map((it) => (of.has(it.id) ? { ...it, group: of.get(it.id) } : it)), groups };
}

// Cause cards. A card that says what it explains (explains: { source, since, kind? }) folds the matching open
// incidents of its tab under itself. Folded incidents are "waiting on the cause": they stop counting as needs-you and stop alerting.
// Unexplained incidents stay as they are. off(id) = the cause link was removed by hand.
const isOpen = (x) => x.status !== 'solved' && x.status !== 'snoozed' && !x.standing;
export function cleanExplains(e) {
  if (!e || typeof e !== 'object') return null;
  const since = Number(e.since) || Date.parse(e.since) || 0;
  const not = (Array.isArray(e.not) ? e.not : []).map((x) => String(x).toLowerCase().slice(0, 60)).filter(Boolean).slice(0, 10); // titles containing one of these are never explained (an expiring certificate is not caused by an outage)
  return { source: String(e.source || 'monitor').slice(0, 20), since, kind: e.kind ? String(e.kind).slice(0, 60) : null, not };
}
export function applyCauses(items, off = () => false) {
  const causes = items.filter((c) => c.explains && isOpen(c) && !off(c.id)), by = new Map(), info = new Map();
  for (const c of causes) {
    const tab = c.tab || c.lane, kind = c.explains.kind ? c.explains.kind.toLowerCase() : null;
    const hit = items.filter((m) => m.id !== c.id && !by.has(m.id) && m.source === c.explains.source && (m.tab || m.lane) === tab && isOpen(m) && !m.explains && m.ts >= (c.explains.since || 0) && (!kind || m.title.toLowerCase().includes(kind)) && !(c.explains.not || []).some((x) => m.title.toLowerCase().includes(x)));
    for (const m of hit) by.set(m.id, c.id);
    info.set(c.id, { n: hit.length, members: hit.map((m) => m.id), kinds: tally(hit.map((m) => splitTitle(m.title).kind)), since: c.explains.since || null });
  }
  return items.map((it) => {
    if (by.has(it.id)) return { ...it, status: 'waiting', alert: null, explainedBy: by.get(it.id) };
    if (info.has(it.id)) return { ...it, explainsView: info.get(it.id) };
    return it;
  });
}
