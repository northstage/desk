import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.mjs';
import { Amux } from './amux.mjs';
import { Broker } from './broker.mjs';
import { createHerdr } from './herdr.mjs';
import { HERDR_PROJECTS } from './config.mjs';
import { runsOnReader, setRoute } from './runs-on.mjs';
import { Store } from './store.mjs';
import { createAgents } from './agent/index.mjs';
import { startWatchers } from './watchers.mjs';

import { configFile, loadConfig } from './config.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const password = env.DESK_PASSWORD;
const noAuth = env.DESK_AUTH === 'off';
if (!password && !noAuth && env.DESK_DEV !== '1') { console.error('DESK_PASSWORD is required, or set DESK_AUTH=off for an internal-only run.'); process.exit(2); }
const tabsCfg = JSON.parse(fs.readFileSync(env.DESK_TABS || configFile('tabs'), 'utf8'));
const tabs = tabsCfg.tabs, tabGroups = tabsCfg.groups || [];
const timeTabs = (() => { try { return loadConfig('timetracking').tabs || {}; } catch { return {}; } })(); // tabs billed by time
const techReg = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'config/tech.json'), 'utf8')).tech || []; } catch { return []; } })(); // technology and topic icons
const amux = new Amux(env.AMUX_URL || 'https://localhost:8824', env.AMUX_TOKEN || '');
const broker = new Broker(env.BROKER_URL || 'https://broker.example.com', env.DESK_BROKER_TOKEN || '');
const store = new Store(env.DESK_DATA || path.join(root, 'data'));
const runsOnFile = path.join(env.DESK_DATA || path.join(root, 'data'), 'runs-on.json');
const runsOn = runsOnReader(runsOnFile);
const setRunsOn = (lane, entry) => setRoute(runsOnFile, lane, entry);
let herdr = null; const appRef = {};
if (env.DESK_HERDR_HOST && env.DESK_HERDR_KEY) herdr = createHerdr({ projects: () => [...HERDR_PROJECTS, ...Object.values(runsOn()).filter((r) => r.transport === 'herdr').map((r) => r.project)], host: env.DESK_HERDR_HOST, key: env.DESK_HERDR_KEY, upsert: (b) => appRef.app.upsertIntake(b), kick: () => appRef.app.pollHerdr() });
const agents = createAgents({ profilesDir: env.DESK_AGENT_PROFILES || path.join(env.DESK_DATA || path.join(root, 'data'), 'agent-profiles'), dataDir: env.DESK_DATA || path.join(root, 'data'), root }); // customer agents (#172)
const app = createApp({ agents, herdr, runsOn, setRunsOn,
  amux, broker, store, tabs, tabGroups, techReg, timeTabs, sweepFile: env.DESK_SWEEP_FILE || null, publicDir: path.join(root, 'public'), password, noAuth, intakeToken: env.DESK_INTAKE_TOKEN || '',
  omarchyFile: env.DESK_OMARCHY_FILE ?? path.join(process.env.HOME || '', '.local/state/omarchy/current/theme/colors.toml'), // follows the Omarchy desktop theme when that file exists
  uploadDir: path.join(env.DESK_DATA || path.join(root, 'data'), 'uploads'),
  dryRun: env.DESK_DRY_RUN === '1', amuxOff: env.DESK_AMUX === 'off', brokerLanes: (env.DESK_BROKER_LANES || '').split(',').map((s) => s.trim()).filter(Boolean),
});
if (env.DESK_AMUX !== 'off') amux.watch((ev) => { if (ev.type !== 'hello') app.refreshSoon(); }, (s) => { if (s === 'down') app.setAmuxState('error: amux events down'); });
appRef.app = app;
await app.refresh();
if (herdr) { app.pollHerdr(); setInterval(app.pollHerdr, (Number(env.DESK_HERDR_POLL_S) || 20) * 1000); }
setInterval(app.refresh, 30000);
setInterval(() => { try { agents.tick(); } catch (e) { console.error('agent tick:', e.message); } }, 30000); // starts a customer agent check when a slot of its business hours is reached (#172)
setInterval(() => app.autoRefreshTick().catch((e) => console.error('auto refresh:', e.message)), 30 * 60e3); // desk asks the time lane to cover the next working day
setInterval(() => app.nudgeSummaryTick(), 60000); // one push when a check for replies found news
setInterval(() => app.autoNudgeTick().catch((e) => console.error('auto nudge:', e.message)), 10 * 60e3); // optional, off by default
setInterval(() => app.autoWrapTick().catch((e) => console.error('auto wrap-up:', e.message)), 120000); // desk asks for the wrap-up of cards the lane called done
setInterval(app.scanPrompts, (Number(env.DESK_PROMPT_SCAN_S) || 12) * 1000); // lane terminals waiting at a permission prompt
broker.watch((env.DESK_BROKER_WATCH || '').split(',').map((x) => x.trim()).filter(Boolean)); // acme moved to herdr; name a lane here to listen to it again broker.listen((f) => app.brokerFrame(f)); // seconds, not 20 s; the interval below stays as the fallback
setInterval(app.pollBroker, (Number(env.DESK_BROKER_POLL_S) || 20) * 1000);
app.server.listen(Number(env.PORT) || 8080, env.HOST || '0.0.0.0', () => console.log('desk listening', env.PORT || 8080, env.DESK_DRY_RUN === '1' ? '(dry-run)' : ''));
startWatchers({ app, env });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { try { store.flush(); } finally { process.exit(0); } }); // the state is written once a second; write the rest on the way out
process.on('exit', () => { try { store.flush(); } catch { /* nothing to do */ } });
setInterval(() => app.broadcast(), 60000); // lets snoozed items come back on time without a reload
