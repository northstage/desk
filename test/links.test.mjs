import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLink, itemLinks, linkChips } from '../public/links.js';

test('parseLink knows GitHub, GitLab (incl. salsa) and Linear, and nothing else', () => {
  assert.deepEqual(['github', '#227'], [parseLink('https://github.com/example-owner/infra/pull/227').kind, parseLink('https://github.com/example-owner/infra/pull/227').short]);
  assert.equal(parseLink('https://github.com/example-owner/teamenv').short, 'teamenv');
  const mr = parseLink('https://salsa.debian.org/debian/eim/-/merge_requests/9');
  assert.equal(mr.kind, 'gitlab'); assert.equal(mr.short, '!9'); assert.match(mr.long, /debian\/eim !9/);
  assert.equal(parseLink('https://gitlab.example.org/g/sub/p/-/issues/4').short, '#4');
  assert.equal(parseLink('https://linear.app/ws/issue/acme-143/some-title').short, 'ACME-143');
  for (const u of ['https://example.com/a/b', 'https://github.com/x', 'javascript:alert(1)', 'nope', 'https://linear.app/ws/projects/x']) assert.equal(parseLink(u), null);
});
test('itemLinks merges card text, pushed and hand links without duplicates; icons escape and cap', () => {
  const it = { question: 'see https://github.com/o/r/pull/1, and https://github.com/o/r/pull/1.', links: ['https://linear.app/t/issue/AB-2'], handLinks: ['https://gitlab.com/g/p/-/merge_requests/3'], messages: [{ text: 'x https://github.com/o/r/issues/9)' }] };
  const l = itemLinks(it); assert.deepEqual(l.map((x) => x.short), ['AB-2', '!3', '#1'], 'the conversation is not scanned');
  assert.equal(l.find((x) => x.short === '!3').hand, true);
  const html = linkChips(it, { max: 2 }); assert.equal((html.match(/data-lk/g) || []).length, 2); assert.match(html, /\+1/); assert.match(html, /<svg/);
  assert.match(linkChips(it, { max: 3, hand: true }), /data-unlink="https:\/\/gitlab\.com/);
  assert.ok(!linkChips({ question: 'https://github.com/o/r"onmouseover="x' }).includes('"onmouseover'));
  assert.equal(linkChips({ question: 'nothing' }), '');
});

test('a backtick or trailing punctuation never ends up in a link; standing threads read only pushed links', () => {
  const l = itemLinks({ question: 'read `github.com/example-owner/teamenv` and github.com/o/r.' });
  assert.deepEqual(l.map((x) => x.url), ['https://github.com/example-owner/teamenv', 'https://github.com/o/r']);
  assert.equal(itemLinks({ standing: true, question: 'github.com/o/r' }).length, 0);
  assert.equal(itemLinks({ standing: true, links: ['https://github.com/o/r'] }).length, 1);
});

test('itemLinks also finds links written without https://', () => {
  const l = itemLinks({ question: 'Have you read github.com/example-owner/teamenv (README) and salsa.debian.org/debian/eim/-/merge_requests/4?' });
  assert.deepEqual(l.map((x) => x.kind + ':' + x.short), ['github:teamenv', 'gitlab:!4']);
});

test('two links of the same kind show their short names so the icons can be told apart', async () => {
  const { linkChips } = await import('../public/links.js');
  const two = linkChips({ links: ['https://github.com/o/r/issues/1', 'https://github.com/o/r/issues/2'] });
  assert.match(two, /<span class="lkn">#1<\/span>/); assert.match(two, /<span class="lkn">#2<\/span>/);
  assert.doesNotMatch(linkChips({ links: ['https://github.com/o/r/issues/1'] }), /lkn/, 'a single link stays icon only');
  assert.doesNotMatch(linkChips({ links: ['https://github.com/o/r/issues/1', 'https://linear.app/t/issue/AB-5'] }), /lkn/, 'different kinds are told apart by the icon');
});
