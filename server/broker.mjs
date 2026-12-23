// Broker transport: cloud Claude sessions can only be reached through the broker.
// Desk holds its own broker identity (token from DESK_BROKER_TOKEN, never logged).
export class Broker {
  constructor(base, token) { this.base = base.replace(/\/$/, '') + '/api/v1'; this.token = token; }
  get enabled() { return !!this.token; }
  async api(method, p, body) {
    const r = await fetch(this.base + p, {
      method, headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'user-agent': 'desk/1' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch { /* */ }
    if (!r.ok) throw new Error(`broker ${method} ${p} -> ${r.status} ${(j && (j.error?.code || j.error)) || text.slice(0, 120)}`);
    return j;
  }
  // Real time: hold the broker WebSocket. A frame only says "something arrived"; the caller then reads the inbox. Reconnects with backoff; polling stays as the fallback.
  watch(names) { this.watched = [...new Set([...(this.watched || []), ...names])].slice(0, 50); this.sendWatch(); }
  sendWatch() { try { if (this.ws && this.ws.readyState === 1 && this.watched?.length) this.ws.send(JSON.stringify({ type: 'watch', agents: this.watched })); } catch { /* reconnect resends */ } }
  status(seq) { return this.api('GET', `/messages/${encodeURIComponent(seq)}/status`); }
  listen(onFrame) {
    if (!this.enabled || typeof WebSocket === 'undefined') return;
    let delay = 1000, timer = null, beat = null; this.live = false;
    const again = () => { this.live = false; clearInterval(beat); if (timer) return; timer = setTimeout(() => { timer = null; connect(); }, delay); delay = Math.min(delay * 2, 60000); };
    const connect = () => {
      let ws; try { ws = new WebSocket(this.base.replace(/^http/, 'ws') + '/ws', { headers: { authorization: `Bearer ${this.token}`, 'user-agent': 'desk/1' } }); } catch { return again(); }
      this.ws = ws;
      ws.onopen = () => { delay = 1000; this.live = true; this.sendWatch(); clearInterval(beat); beat = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 25000); };
      ws.onmessage = (e) => { let f = null; try { f = JSON.parse(String(e.data)); } catch { return; } if (f && f.type) { try { onFrame(f); } catch { /* keep listening */ } } };
      ws.onclose = again; ws.onerror = () => { try { ws.close(); } catch { /* */ } again(); };
    };
    connect();
  }
  send(agent, text) { return this.api('POST', `/agents/${encodeURIComponent(agent)}/messages`, { body: text }); }
  inbox(limit = 50) { return this.api('GET', `/inbox?limit=${limit}`).then((j) => j.messages || []); }
  ack(upto) { return this.api('POST', '/inbox/ack', { upto }); }
  where(agent) { return this.api('GET', `/agents/${encodeURIComponent(agent)}/location`); }
  presence(agent) { return this.api('GET', `/agents/${encodeURIComponent(agent)}/presence`); }
}
