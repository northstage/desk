// Watchers: desk itself polls a customer's monitoring (read only) and turns what is firing into cards.
// Better Stack Uptime for initech first. The token comes from the environment, never from the repo.
const DAY = 864e5;

// One incident from the Better Stack v2 API -> a desk intake item.
export function incidentToItem(inc, lane) {
  const a = inc.attributes || {};
  return {
    source: 'monitor', lane, ref: `bs-${inc.id}`, status: 'needs', urgency: 'urgent',
    title: `${a.name || 'Monitor'}: ${a.cause || a.status || 'incident'}`.slice(0, 200),
    body: [a.cause && `Cause: ${a.cause}`, a.url && `Checked: ${a.url}`, a.started_at && `Started: ${a.started_at}`, a.status && `Status: ${a.status}`, a.call && 'Someone is being called', a.regions && `Regions: ${[].concat(a.regions).join(', ')}`].filter(Boolean).join('\n'),
    link: a.url && /^https?:\/\//.test(a.url) ? a.url : undefined,
    ts: Date.parse(a.started_at) || Date.now(),
  };
}

// Reads ongoing incidents. complete = true only when every page inside the window was read, so a failed or cut-short read never closes cards.
export async function pollBetterStack({ fetchFn = fetch, token, base = 'https://uptime.betterstack.com', lane = 'initech', now = Date.now(), maxPages = 10 }) {
  const open = []; let url = `${base}/api/v2/incidents?per_page=50`, pages = 0, complete = false;
  while (url && pages < maxPages) {
    const res = await fetchFn(url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`betterstack ${res.status}`);
    const j = await res.json(); pages++;
    let older = false;
    for (const inc of j.data || []) {
      const a = inc.attributes || {}, started = Date.parse(a.started_at) || 0;
      if (started && now - started > 30 * DAY) { older = true; continue; }
      if (!a.resolved_at && !/resolved/i.test(String(a.status || ''))) open.push(incidentToItem(inc, lane));
    }
    url = older ? null : j.pagination?.next || null;
    if (!url) complete = true;
  }
  return { open, complete };
}

export function startWatchers({ app, env = process.env, fetchFn = fetch, log = console }) {
  const timers = [];
  if (env.DESK_BETTERSTACK_TOKEN) {
    const lane = env.DESK_BETTERSTACK_LANE || 'initech';
    let running = null;
    const read = async () => {
      const r = await pollBetterStack({ fetchFn, token: env.DESK_BETTERSTACK_TOKEN, lane });
      return { complete: r.complete, ...app.ingestMonitor({ lane, source: 'monitor', items: r.open, complete: r.complete }) };
    };
    const run = () => running || (running = read().finally(() => { running = null; })); // one read at a time: a button press shares the read already running
    const tick = () => run().catch((e) => { log.error?.('watcher betterstack:', e.message); app.watcherFailed?.({ lane, source: 'monitor', error: e.message }); });
    tick(); timers.push(setInterval(tick, (Number(env.DESK_WATCH_POLL_S) || 120) * 1000));
    app.setWatchRunner?.((l) => { if (l !== lane) throw new Error(`no watcher for ${l}`); return run(); });
  }
  return () => timers.forEach(clearInterval);
}
