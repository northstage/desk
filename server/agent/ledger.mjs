// Ledger of seen items (#172): one small file per source item, claimed atomically (create with flag wx), so two runs never handle the same item twice.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
export class Ledger {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  file(key) { return path.join(this.dir, sha(key) + '.json'); }
  get(key) { try { return JSON.parse(fs.readFileSync(this.file(key), 'utf8')); } catch { return null; } }
  // { created: true } only for the process that wrote the file first.
  claim(key, fields = {}) {
    const row = { key: String(key).slice(0, 400), state: 'new', firstSeen: Date.now(), lastSeen: Date.now(), ...fields };
    try { fs.writeFileSync(this.file(key), JSON.stringify(row), { flag: 'wx', mode: 0o600 }); return { created: true, row }; }
    catch (e) { if (e.code === 'EEXIST') return { created: false, row: this.get(key) }; throw e; }
  }
  update(key, fields) {
    const cur = this.get(key); if (!cur) return null;
    const next = { ...cur, ...fields, lastSeen: Date.now() };
    const tmp = this.file(key) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 }); fs.renameSync(tmp, this.file(key));
    return next;
  }
  list() { return fs.readdirSync(this.dir).filter((n) => n.endsWith('.json')).map((n) => { try { return JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8')); } catch { return null; } }).filter(Boolean); }
  counts() { const c = {}; for (const r of this.list()) c[r.state] = (c[r.state] || 0) + 1; return c; }
}
export const fingerprint = (x) => sha(typeof x === 'string' ? x : JSON.stringify(x));
