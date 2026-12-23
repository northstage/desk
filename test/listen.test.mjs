import test from 'node:test';
import assert from 'node:assert/strict';
import { extractReply, extractSteps } from '../server/listen.mjs';

const H = [
  '❯ earlier question', '', '⏺ old answer', '',
  '❯ [desk] Owner, on tasks:globex:workday-account "Globex created": What is this workday?',
  '  Answer in desk, not only in your terminal: push this item again', '',
  '⏺ Bash(cd ~/src && do thing)', '  ⎿  output line', '     more output', '',
  '⏺ Workday is a cloud HR system.', '', '  What this mail is:', '  - It matches onboarding.', '',
  '✻ Cogitated for 13s', '────────────────', '❯ ',
].join('\n');

test('extractReply keeps the lane prose after our message, drops tool calls and chrome', () => {
  const r = extractReply('\x1b[1m' + H, '[desk] Owner, on tasks:globex:workday-account');
  assert.equal(r.found, true); assert.equal(r.done, true);
  assert.equal(r.text, 'Workday is a cloud HR system.\n\nWhat this mail is:\n- It matches onboarding.');
});
test('extractReply: not done while the lane is still writing, nothing found for an unknown marker', () => {
  const r = extractReply(H.split('❯ \n')[0].replace(/✻.*\n/, '').replace(/─+\n?/, '').replace(/❯ $/, ''), '[desk] Owner, on tasks:globex:workday-account');
  assert.equal(r.done, false); assert.match(r.text, /Workday is a cloud/);
  assert.equal(extractReply(H, '[desk] Owner, on nope').found, false);
});

test('extractSteps lists the tool calls after our message with their results, never timers', () => {
  const h = '❯ old\n⏺ Bash(old)\n❯ [desk] Owner, on X "t": q\n\n⏺ Bash(ls -la)\n  ⎿  total 4\n⏺ mcp__playwright__browser_click(button)\n  ⎿  clicked\n✢ Working… (4s)\n⏺ Done.\n❯ ';
  assert.deepEqual(extractSteps(h, '[desk] Owner, on X'), [{ tool: 'Bash', arg: 'ls -la', result: 'total 4' }, { tool: 'playwright › browser_click', arg: 'button', result: 'clicked' }]);
  assert.deepEqual(extractSteps(h, '[desk] Owner, on nope'), []);
});

test('a terminal waiting at a permission prompt is detected, normal screens are not', async () => {
  const { blockedPrompt } = await import('../server/listen.mjs');
  const stuck = ['● I am working.', '✻ Waiting for 1 background agent to finish', '', ' Bash command · from the general-purpose agent', ' Pull logs since 10 Dec', ' │ cd ~ && kubectl logs x > /tmp/x; rm -f /tmp/x │', '', ' This shell -c script runs rm and could not be checked', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and always allow access to /tmp from this project', '   3. No'].join('\n');
  const b = blockedPrompt(stuck); assert.ok(b); assert.match(b.cmd, /rm -f \/tmp\/x|could not be checked/); assert.match(b.ask, /Do you want to proceed/);
  assert.equal(blockedPrompt('● All done.\n\n❯ \n'), null);
  assert.equal(blockedPrompt('Do you want to proceed? asked the user in prose, no menu below'), null);
});
