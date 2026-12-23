// Fixture amux for looking at the UI without real lane data: node test/fixture-amux.mjs
import http from 'node:http';
const n = Math.floor(Date.now() / 1000);
const c = (id, session, status, title, q, ago, extra = {}) => ({ id, session, status, title, ask_question: q, updated: n - ago, tags: [], archived: 0, ...extra });
const cards = [
  c('TASK-536', 'amux', 'needsyou', 'Who may land the crm-tab spec fix?', 'The one-line spec fix is verified on docker.example. May the lane land it?', 600, { ask_unblocks: 'rust green, 8 cards', next_action: 'Land the one-line spec fix.' }),
  c('TASK-537', 'amux', 'needsyou', 'Who may land the crm-tab spec fix?', 'The one-line spec fix is verified on docker.example. May the lane land it?', 900),
  c('CG-12', 'globex', 'needsyou', 'Globex: review the draft SOW', 'Draft SOW is ready for your read.', 2400),
  c('NS-7', 'web', 'needsyou', 'Web project lead: wants a quote this week', 'Inbound via contact form, budget unknown.', 4000, { next_action: 'Reply with a call slot and ask for scope.' }),
  c('TASK-31', 'infra', 'needsyou', 'Do the devports boxes need backups?', 'Zero backup coverage; deliberate?', 7200),
  c('TASK-30', 'infra', 'done', 'Builder adopted the new commit', null, 90000),
  c('NORTHWIND-4', 'northwind', 'needsyou', 'NORTHWIND FIXTURE: must never show in All', 'wall test', 300),
  c('JOB-1', 'apply', 'needsyou', 'JOB FIXTURE: must never show in All', 'wall test', 300),
];
http.createServer((req, res) => {
  if (req.url === '/api/board') return res.end(JSON.stringify(cards));
  if (req.url.startsWith('/api/board/')) return res.end(JSON.stringify({ desc: 'Fixture card description.', log: null }));
  if (req.url === '/api/events') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.write('data: {"type":"hello"}\n\n'); }
  if (req.url === '/api/sessions') return res.end('[]');
  res.statusCode = 404; res.end('{}');
}).listen(9999, '0.0.0.0');
