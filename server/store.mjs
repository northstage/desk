import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({ overrides: {}, intake: {}, heartbeats: {}, threads: {}, refresh: {}, nudge: {}, slackUsers: {}, time: {}, kb: {}, push: { subs: [], seen: null, vapid: null }, tabOrder: [], dict: null, brokerCursor: 0, sent: [] });

export class Store {
  constructor(dir) {
    this.file = dir ? path.join(dir, 'state.json') : null;
    this.s = EMPTY();
    if (this.file) {
      fs.mkdirSync(dir, { recursive: true });
      this.dir = dir; this.backups = path.join(dir, 'backups');
      this.s = this.load();
    }
  }
  // a missing file is a first run; an empty or unreadable one is a crash. Move it aside and fall back to the newest valid rolling backup, never start empty over it.
  load() {
    const read = (f) => ({ ...EMPTY(), ...JSON.parse(fs.readFileSync(f, 'utf8')) });
    if (!fs.existsSync(this.file)) return EMPTY();
    try { return read(this.file); } catch (e) {
      const aside = `${this.file}.corrupt-${Date.now()}`;
      fs.renameSync(this.file, aside);
      console.error(`desk: ${this.file} unreadable (${e.message}), moved to ${aside}`);
      const names = fs.existsSync(this.backups) ? fs.readdirSync(this.backups).filter((n) => /^state-.*\.json$/.test(n)).sort().reverse() : [];
      for (const n of names) { try { const s = read(path.join(this.backups, n)); console.error(`desk: restored from ${n}`); return s; } catch { /* try the next one */ } }
      throw new Error(`desk: state unreadable and no valid backup in ${this.backups}; refusing to start empty (file kept as ${aside})`);
    }
  }
  // At most one copy an hour, the last 24 kept.
  rollingBackup(json) {
    const hour = new Date().toISOString().slice(0, 13).replace(/[-:T]/g, '');
    const f = path.join(this.backups, `state-${hour}.json`);
    if (fs.existsSync(f)) return;
    fs.mkdirSync(this.backups, { recursive: true });
    fs.writeFileSync(f, json);
    for (const n of fs.readdirSync(this.backups).filter((x) => /^state-.*\.json$/.test(x)).sort().slice(0, -24)) fs.unlinkSync(path.join(this.backups, n));
  }
  ver = 0;
  // Changes are collected and written once a second (the state file is over a megabyte and used to be rewritten on every small change).
  // Tests and shutdown call flush(); a crash loses at most the last second.
  save() {
    this.ver++;
    if (!this.file) return;
    this.dirty = true;
    if (this.delay === 0) return this.flush();
    if (!this.timer) { this.timer = setTimeout(() => this.flush(), this.delay ?? 1000); this.timer.unref?.(); }
  }
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    const tmp = this.file + '.tmp';
    const json = JSON.stringify(this.s);
    const fd = fs.openSync(tmp, 'w'); try { fs.writeSync(fd, json); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
    try { const dfd = fs.openSync(path.dirname(this.file), 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } } catch { /* directory fsync is best effort */ }
    try { this.rollingBackup(json); } catch (e) { console.error('desk: rolling backup failed', e.message); }
  }
  override(id, patch) { this.s.overrides[id] = { ...(this.s.overrides[id] || {}), ...patch }; this.save(); }
  thread(id, entry) { (this.s.threads[id] ||= []).push({ ts: Date.now(), ...entry }); this.s.threads[id] = this.s.threads[id].slice(-100); this.save(); }
  logSent(rec) { this.s.sent.push({ ts: Date.now(), ...rec }); this.s.sent = this.s.sent.slice(-200); this.save(); }
}
