import test from 'node:test';
import assert from 'node:assert/strict';
import { md } from '../public/md.js';

test('escapes raw HTML and scripts, inline and block', () => {
  for (const src of ['<script>alert(1)</script> <img src=x onerror=alert(1)>', '<div onclick="x()">hi</div>', 'a <b>b</b> c', '<iframe src="//evil"></iframe>']) {
    const h = md(src);
    assert.ok(!/<(script|img|iframe|div|b)[\s>]/.test(h), h);
  }
  assert.ok(md('<script>alert(1)</script>').includes('&lt;script&gt;'));
});
test('only http(s)/mailto links; javascript: and data: stay text', () => {
  assert.ok(md('[x](javascript:alert(1))').indexOf('<a ') < 0);
  assert.ok(md('[x](data:text/html;base64,AAAA)').indexOf('<a ') < 0);
  assert.match(md('[ok](https://example.com/a?b=1&c=2)'), /<a href="https:\/\/example\.com\/a\?b=1&amp;c=2"[^>]*rel="noopener noreferrer"/);
  assert.match(md('see https://example.com now'), /<a href="https:\/\/example\.com"/);
  assert.match(md('<https://example.com/x>'), /<a href="https:\/\/example\.com\/x"/);
  assert.ok(md('[a "quoted" title](https://e.com "t\\" onmouseover=\\"x")').indexOf('onmouseover=') < 0 || md('[a](https://e.com "t\\" onmouseover=\\"x")').includes('&quot;'));
});
test('headings, emphasis, inline code, lists, nested lists, task lists, strikethrough', () => {
  const h = md('## Title\n\n**Bold** *it* _it2_ __b2__ ~~gone~~ and `a**b**c`\n\n- one\n  - nested\n- two\n\n1. first\n2. second\n\n- [x] done\n- [ ] todo');
  assert.match(h, /<h4>Title<\/h4>/); assert.match(h, /<strong>Bold<\/strong>/); assert.match(h, /<em>it<\/em>/); assert.match(h, /<em>it2<\/em>/); assert.match(h, /<strong>b2<\/strong>/);
  assert.match(h, /<del>gone<\/del>/); assert.match(h, /<code>a\*\*b\*\*c<\/code>/);
  assert.match(h, /<li>one\s*<ul>\s*<li>nested<\/li>/); assert.match(h, /<ol>\s*<li>first<\/li>/);
  assert.match(h, /☑/); assert.match(h, /☐/); assert.ok(!h.includes('<input'));
});
test('tables: alignment, inline markup, escaping, scroll wrapper', () => {
  const h = md('| Item | Cost |\n|---|---:|\n| **DNS** | 5 |\n| <b>x</b> | 7 |');
  assert.match(h, /<div class="tbl"><table>/); assert.match(h, /<th>Item<\/th>/); assert.match(h, /<th align="right">Cost<\/th>/);
  assert.match(h, /<td><strong>DNS<\/strong><\/td>/); assert.ok(!h.includes('<b>'));
});
test('code fences: literal content, language label, copy button', () => {
  const h = md('```js\n<b>x</b> **y**\n```');
  assert.match(h, /<span>js<\/span>/); assert.match(h, /data-copycode/); assert.match(h, /<pre><code>&lt;b&gt;x&lt;\/b&gt; \*\*y\*\*\n<\/code><\/pre>|<pre><code>&lt;b&gt;x&lt;\/b&gt; \*\*y\*\*<\/code><\/pre>/);
});
test('images go through desk proxy; non-http images and handlers are refused', () => {
  const h = md('![a "cat"](https://example.com/c.png?a=1&b=2)');
  assert.match(h, /<img class="zoomable" src="\/api\/img\?u=https%3A%2F%2Fexample\.com%2Fc\.png%3Fa%3D1%26b%3D2"/); assert.match(h, /alt="a &quot;cat&quot;"/);
  for (const bad of ['![x](javascript:alert(1))', '![x](data:image/png;base64,AAAA)', '![x](file:///etc/passwd)', '![x](//evil.com/a.png)']) assert.ok(!md(bad).includes('<img'), bad);
});
test('blockquote, hr, plain multi-line text keeps line breaks', () => {
  assert.match(md('line one\nline two'), /<p>line one<br>line two<\/p>/);
  assert.match(md('> quoted'), /<blockquote>/); assert.match(md('a\n\n---\n\nb'), /<hr>/);
});

test('own uploaded images render, other relative paths do not', async () => {
  const { md } = await import('../public/md.js');
  assert.match(md('![x](/api/upload/0123456789abcdef0123.png)'), /<img[^>]+src="\/api\/upload\/0123456789abcdef0123\.png\?w=900"[^>]+data-full="\/api\/upload\/0123456789abcdef0123\.png"/);
  assert.doesNotMatch(md('![x](/api/upload/../../etc/passwd)'), /<img/);
});

test('slackMd shows code, blocks, bold, links and mentions the way Slack does, and stays safe', async () => {
  const { slackMd } = await import('../public/md.js');
  const h = slackMd('@OdyX thanks. In `login`: *bold* and _it_ <https://x.io/a?b=1&c=2|the MR> <@U123ABC> ~old~\n```\na < b\nrun()\n```\n> quoted');
  assert.match(h, /<code>login<\/code>/); assert.match(h, /<b>bold<\/b>/); assert.match(h, /<i>it<\/i>/); assert.match(h, /<s>old<\/s>/);
  assert.match(h, /<a href="https:\/\/x\.io\/a\?b=1&amp;c=2"[^>]*>the MR<\/a>/); assert.match(h, /smention">@U123ABC/);
  assert.match(h, /<pre class="scode">a &lt; b\nrun\(\)<\/pre>/); assert.match(h, /squote">quoted/);
  const x = slackMd('<script>alert(1)</script> `<b>x</b>` <javascript:alert(1)|click> <https://ok.io|<img src=x onerror=1>>');
  assert.doesNotMatch(x, /<script|<img|href="javascript/i); assert.match(x, /<code>&lt;b&gt;x&lt;\/b&gt;<\/code>/);
  assert.match(slackMd('snake_case_name and 2*3*4 stay'), /snake_case_name and 2\*3\*4 stay/);
});

test('readable breaks one long block into short paragraphs without changing the words, and leaves structured text alone', async () => {
  const { readable } = await import('../public/md.js');
  const long = 'Renamed to timesheet (title and topic); this is now our thread for timesheet updates. Status read just now from Timesheet (read only): booked 60.25 h, all still draft. Missing: Wed 9 Dec 0.75 h (7.25 of 8 booked) and Thu 10 Dec 8 h (today, nothing booked yet). Today\'s evidence to map once you confirm: Basile call 10:30-11:00, bitwarden-sync disk and bwclef, Icinga go-live (SSH-736), e.g. the quota call. Nothing booked. Say \'draft it\' and I push the entries here for your Yes; real hours are what you tell me.';
  const out = readable(long);
  assert.ok(out.split('\n\n').length >= 3, 'several paragraphs');
  assert.equal(out.replace(/\*\*/g, '').replace(/\n\n/g, ' '), long, 'same words');
  assert.match(out, /\*\*Status read just now from Timesheet \(read only\):\*\* booked/);
  assert.ok(!/e\.g\.\n\n/.test(out), 'no split after e.g.');
  assert.equal(readable('short text. two.'), 'short text. two.');
  const own = long.slice(0, 150) + '\n- a\n- b\n' + long.slice(150); assert.equal(readable(own), own);
});

test('proposalOf finds a proposal that waits for a Yes, and nothing else', async () => {
  const { proposalOf } = await import('../public/md.js');
  const t = '**Proposal for the description:** one line each for SSH-743 and the repo link, plus the mapping. I create issues for T4, T6, T7 in `k8s-infra` (private) only on your Yes.';
  assert.match(proposalOf(t), /^one line each for SSH-743.*T4, T6, T7 in k8s-infra \(private\)$/);
  assert.equal(proposalOf('Done. Nothing needed from you.'), null);
  assert.equal(proposalOf('Proposal: do X.'), null, 'a proposal that does not wait for a yes gets no button');
});
test('thumbnail width follows the screen so pictures stay sharp (#170)', async () => {
  const { thumbWidth } = await import('../public/md.js');
  assert.equal(thumbWidth(), 900);
  assert.equal(thumbWidth(390, 1), 900);
  assert.equal(thumbWidth(390, 3), 1200);
  assert.equal(thumbWidth(1440, 1), 1200);
  assert.equal(thumbWidth(1440, 2), 1600);
  assert.equal(thumbWidth(1920, 2), 1600);
});
