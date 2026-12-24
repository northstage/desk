// The customer agents of this desk (#172): loads the profiles, starts the checks on their schedule, answers the pill and the panel.
// The schedule lives here (a 30 s tick), so no cron or outside scheduler is needed; a check is a child process of tools/agent-run.mjs.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadProfiles } from './profile.mjs';
import { createRunner } from './runner.mjs';
import { hoursState, slotsOfDay } from './hours.mjs';

export function createAgents({ profilesDir, dataDir, root, launch, now = () => new Date() }) {
  let profiles = [];
  try { profiles = loadProfiles(profilesDir); } catch (e) { console.error('agent profiles:', e.message); }
  for (const p of profiles) p.stateDir = path.join(dataDir, 'agent', p.name);
  const runners = new Map(profiles.map((p) => [p.name, createRunner({ profile: p, intake: async () => ({}), now })]));
  const lastSlot = new Map();
  const start = launch || ((name, force) => { const c = spawn(process.execPath, [path.join(root, 'tools/agent-run.mjs'), name, ...(force ? ['--now'] : [])], { cwd: root, detached: true, stdio: 'ignore', env: { ...process.env, DESK_URL: process.env.DESK_URL || `http://${!process.env.HOST || process.env.HOST === '0.0.0.0' ? '127.0.0.1' : process.env.HOST}:${process.env.PORT || 8080}`, DESK_DATA: dataDir } }); c.unref(); });
  return {
    profiles: () => profiles.map((p) => p.name),
    status: () => profiles.map((p) => runners.get(p.name).status()),
    control(name, action) {
      const r = runners.get(name); if (!r) return false;
      if (action === 'pause') r.pause(); else if (action === 'resume') r.resume(); else if (action === 'run') start(name, true); else return false;
      return true;
    },
    // Called every 30 s: start a check when the clock reaches a slot of the profile.
    tick() {
      const t = now();
      for (const p of profiles) {
        const hs = hoursState(p, t); if (!hs.open || !slotsOfDay(p).includes(hs.z.min)) continue;
        const tag = `${hs.z.date}T${hs.z.min}`; if (lastSlot.get(p.name) === tag) continue;
        lastSlot.set(p.name, tag); start(p.name, false);
      }
    },
  };
}
