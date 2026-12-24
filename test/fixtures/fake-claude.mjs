// Stand-in for the Claude launcher in tests: records its arguments and prompt, answers like `claude -p --output-format json`.
import fs from 'node:fs';
let prompt = ''; for await (const c of process.stdin) prompt += c;
fs.writeFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args: process.argv.slice(2), prompt, cwd: process.cwd(), profile: process.env.AGENT_PROFILE }));
if (process.env.FAKE_CLAUDE_EXIT) process.exit(Number(process.env.FAKE_CLAUDE_EXIT));
console.log(JSON.stringify({ result: 'Here you go: ' + JSON.stringify({ notes: 'Retention is 30 days for dailies.', draft: process.env.FAKE_CLAUDE_NODRAFT ? null : { text: 'Daily backups are kept 30 days.', to: 'Sam', via: 'slack thread' } }), total_cost_usd: 0.02, num_turns: 3 }));
