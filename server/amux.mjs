import https from 'node:https';
import http from 'node:http';

// Talks to the amux API. Self-signed certs are accepted for this one configured URL only.
export class Amux {
  constructor(base, token = '') { this.base = new URL(base); this.token = token; }
  _opts(method, p, headers = {}, timeout = 15000) {
    const mod = this.base.protocol === 'https:' ? https : http;
    if (this.token) headers = { ...headers, authorization: `Bearer ${this.token}` };
    return [mod, {
      method, hostname: this.base.hostname, port: this.base.port, path: p, headers,
      rejectUnauthorized: false, timeout,
    }];
  }
  request(method, p, body, timeout = 15000, extra = {}) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const [mod, o] = this._opts(method, p, { ...extra, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) }, timeout);
      const req = mod.request(o, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
          if (res.statusCode >= 400) return reject(Object.assign(new Error(`amux ${method} ${p} -> ${res.statusCode}: ${text.slice(0, 200)}`), { status: res.statusCode }));
          resolve(json ?? text);
        });
      });
      req.on('timeout', () => req.destroy(new Error('amux timeout')));
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }
  board() { return this.request('GET', '/api/board'); }
  card(id) { return this.request('GET', `/api/board/${encodeURIComponent(id)}`); }
  // Same call as `amux board assign`: PATCH the card's session, attributed to the caller by header.
  assign(id, worker) { return this.request('PATCH', `/api/board/${encodeURIComponent(id)}`, { session: worker }, 15000, { 'x-amux-worker': 'desk' }); }
  peek(lane) { return this.request('GET', `/api/sessions/${encodeURIComponent(lane)}/peek?lines=40`); }
  // Keystrokes into the lane's terminal (the same call as `amux send <lane> --keys`). Used only for one prompt answer the owner tapped.
  keys(lane, key) { return this.request('POST', `/api/workers/${encodeURIComponent(lane)}/keys`, { keys: key }, 20000); }
  sessions() { return this.request('GET', '/api/sessions').catch(() => []); }
  // A send waits on the lane (send lock, running turn, submit check), so it can take minutes. msg_id makes retries idempotent.
  send(lane, text, msgId) { return this.request('POST', `/api/sessions/${encodeURIComponent(lane)}/send`, { text, no_board: true, ...(msgId ? { msg_id: msgId } : {}) }, 180000); }
  // SSE: calls onEvent(obj) per event; reconnects forever.
  watch(onEvent, onState = () => {}) {
    let stopped = false;
    const run = () => {
      if (stopped) return;
      const [mod, o] = this._opts('GET', '/api/events', { accept: 'text/event-stream' });
      delete o.timeout;
      const req = mod.request(o, (res) => {
        onState('live');
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
            for (const line of chunk.split('\n')) {
              if (!line.startsWith('data:')) continue;
              try { onEvent(JSON.parse(line.slice(5))); } catch { /* ignore */ }
            }
          }
        });
        res.on('end', () => { onState('down'); setTimeout(run, 3000); });
      });
      req.on('error', () => { onState('down'); setTimeout(run, 3000); });
      req.end();
      this._req = req;
    };
    run();
    return () => { stopped = true; this._req?.destroy(); };
  }
}
