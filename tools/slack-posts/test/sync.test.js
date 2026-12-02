const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, sinceToTs } = require('../sync.js');

const REPO = path.resolve(__dirname, '../../..');
const NOW = Date.UTC(2027, 0, 20, 18, 0, 0);
const ago = h => (NOW / 1000 - h * 3600).toFixed(6);
const noSleep = () => Promise.resolve();
const CONFIG = { since: '2027-01-01', channels: { read: 'CREAD', wrote: 'CWROTE' }, graceHours: 24, minWords: 40 };

function tempRoot(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-sync-'));
  fs.mkdirSync(path.join(root, 'reading-writing'));
  fs.mkdirSync(path.join(root, 'tools/slack-posts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'assets/data'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'reading-writing/index.html'), path.join(root, 'reading-writing/index.html'));
  fs.writeFileSync(path.join(root, 'tools/slack-posts/config.json'), JSON.stringify(config || CONFIG));
  fs.writeFileSync(path.join(root, 'assets/data/reading-writing.json'), '{ "posts": [] }\n');
  return root;
}
const read = (root, f) => fs.readFileSync(path.join(root, f), 'utf8');
const PAGE = 'reading-writing/index.html', ARCHIVE = 'assets/data/reading-writing.json';

const MESSAGES = {
  CREAD: [
    { ts: ago(30), user: 'U1', text: 'Worth your time, thanks <@U2> <https://example.org/a>',
      attachments: [{ from_url: 'https://example.org/a', title: 'Moral Weights', service_name: 'Example', image_url: 'https://example.org/i.png' }] },
    { ts: ago(40), user: 'U2', text: 'secret draft <https://example.org/locked>', reactions: [{ name: 'lock', count: 1 }] },
    { ts: ago(50), user: 'U1', text: 'my doc <https://docs.google.com/document/d/private/edit>' },
    { ts: ago(2), user: 'U1', text: 'too new <https://example.org/new>' },
    { ts: ago(60), user: 'U1', subtype: 'channel_join', text: '<@U1> has joined the channel' }
  ],
  CWROTE: [
    { ts: ago(45), user: 'U2', text: 'Draft essay <https://docs.google.com/document/d/public/edit>' }
  ]
};
const USERS = {
  U1: { id: 'U1', profile: { first_name: 'Alice', last_name: 'Cai', email: 'alice@uchicago.edu', phone: '555' } },
  U2: { id: 'U2', real_name: 'Will Kyle', profile: { email: 'will@uchicago.edu' } }
};

function slackFetch(messages, calls) {
  return async (url, init) => {
    calls && calls.push(String(url));
    const u = new URL(url);
    const ok = body => new Response(JSON.stringify(Object.assign({ ok: true }, body)), { status: 200 });
    if (u.hostname === 'slack.com') {
      assert.strictEqual(init.headers.Authorization, 'Bearer xoxb-test');
      if (u.pathname === '/api/conversations.history') return ok({ messages: messages[u.searchParams.get('channel')] || [] });
      if (u.pathname === '/api/users.info') return ok({ user: USERS[u.searchParams.get('user')] });
    }
    if (u.hostname === 'docs.google.com') {
      if (u.pathname.includes('/private/')) return new Response('', { status: 302, headers: { Location: 'https://accounts.google.com/ServiceLogin' } });
      return new Response('<html>doc</html>', { status: 200 });
    }
    throw new Error('unexpected fetch ' + url);
  };
}
const opts = (root, extra) => Object.assign({ root, token: 'xoxb-test', nowMs: NOW, fetchImpl: slackFetch(MESSAGES), sleep: noSleep }, extra || {});

test('end to end: publishes an old-enough link post, skips a locked one, a private Doc, a too-new one; writes page and archive', async () => {
  const root = tempRoot();
  const r = await run(opts(root));
  assert.deepStrictEqual(r, { changed: true, published: 2, removed: 0 });
  const archive = JSON.parse(read(root, ARCHIVE));
  assert.deepStrictEqual(archive.posts.map(p => p.id), ['read:' + ago(30), 'wrote:' + ago(45)]);
  assert.strictEqual(archive.posts[0].caption, 'Worth your time, thanks Will');
  assert.strictEqual(archive.posts[1].link.url, 'https://docs.google.com/document/d/public/edit');
  assert.ok(read(root, ARCHIVE).endsWith('}\n') && read(root, ARCHIVE).includes('\n  "posts": ['), '2-space JSON, trailing newline');
  const page = read(root, PAGE);
  assert.match(page, /<!-- slack:read:start -->\n<article class="rw-card">[\s\S]*Moral Weights[\s\S]*<!-- slack:read:end -->/);
  assert.match(page, /<!-- slack:wrote:start -->\n<article class="rw-card">[\s\S]*Will K\.[\s\S]*<!-- slack:wrote:end -->/);
  for (const leak of ['locked', 'private', 'too new', 'alice@', 'will@', 'U1', 'U2', '555', 'Cai']) {
    assert.ok(!page.includes(leak) && !read(root, ARCHIVE).includes(leak), 'no ' + leak);
  }
  assert.strictEqual(page.includes('Nothing here yet.'), false);
});

test('second run with the same Slack data changes nothing (no file writes)', async () => {
  const root = tempRoot();
  await run(opts(root));
  const before = [PAGE, ARCHIVE].map(f => fs.statSync(path.join(root, f)).mtimeMs + ':' + read(root, f));
  await new Promise(r => setTimeout(r, 15));
  const r = await run(opts(root));
  assert.deepStrictEqual(r, { changed: false, published: 0, removed: 0 });
  assert.deepStrictEqual([PAGE, ARCHIVE].map(f => fs.statSync(path.join(root, f)).mtimeMs + ':' + read(root, f)), before);
});

test('a post deleted or locked later is removed; a post removed from the archive by hand leaves the page too', async () => {
  const root = tempRoot();
  await run(opts(root));
  const locked = JSON.parse(JSON.stringify(MESSAGES));
  locked.CREAD[0].reactions = [{ name: 'lock', count: 1 }];
  const r = await run(opts(root, { fetchImpl: slackFetch(locked) }));
  assert.deepStrictEqual(r, { changed: true, published: 0, removed: 1 });
  assert.ok(!read(root, PAGE).includes('Moral Weights'));
  // by hand: drop the remaining post from the JSON; the next run re-renders the page from the archive
  // (the post is outside Slack's window here, so Slack cannot bring it back)
  const far = { since: '2026-01-01', channels: CONFIG.channels, graceHours: 24, minWords: 40 };
  const root2 = tempRoot(far);
  const oldPost = { id: 'read:1760000000.000000', channel: 'read', ts: '1760000000.000000', date: '2025-10-09', byline: 'Alice C.', caption: 'old', link: null };
  fs.writeFileSync(path.join(root2, ARCHIVE), JSON.stringify({ posts: [oldPost] }));
  await run(opts(root2, { fetchImpl: slackFetch({}) }));
  assert.ok(read(root2, PAGE).includes('Alice C.'));
  fs.writeFileSync(path.join(root2, ARCHIVE), '{ "posts": [] }\n');
  const r2 = await run(opts(root2, { fetchImpl: slackFetch({}) }));
  assert.strictEqual(r2.changed, true);
  assert.ok(read(root2, PAGE).includes('Nothing here yet.') && !read(root2, PAGE).includes('Alice C.'));
});

test('a Slack error leaves page and archive byte-for-byte unchanged and rejects', async () => {
  const root = tempRoot();
  const before = [PAGE, ARCHIVE].map(f => read(root, f));
  const failing = async url => String(url).includes('users.info')
    ? new Response(JSON.stringify({ ok: false, error: 'invalid_auth' }), { status: 200 })
    : slackFetch(MESSAGES)(url, { headers: { Authorization: 'Bearer xoxb-test' } });
  await assert.rejects(run(opts(root, { fetchImpl: failing })), /invalid_auth/);
  assert.deepStrictEqual([PAGE, ARCHIVE].map(f => read(root, f)), before);
  // markers gone (say, an editor save): also rejects without touching anything
  fs.writeFileSync(path.join(root, PAGE), before[0].replace('<!-- slack:wrote:end -->', ''));
  const broken = read(root, PAGE);
  await assert.rejects(run(opts(root)), /markers missing: wrote/);
  assert.strictEqual(read(root, PAGE), broken);
  assert.strictEqual(read(root, ARCHIVE), before[1]);
});

test('empty since or channel IDs in config: rejects with "config: set since and channel IDs"', async () => {
  for (const bad of [{ since: '' }, { channels: { read: 'C1', wrote: '' } }, { since: 'Dec 5' }]) {
    const root = tempRoot(Object.assign({}, CONFIG, bad));
    await assert.rejects(run(opts(root)), /config: set since and channel IDs/);
  }
  await assert.rejects(run(opts(tempRoot(), { token: '' })), /SLACK_BOT_TOKEN/);
});

test('since is midnight in Chicago; the Slack window starts at the later of since and 89 days ago', async () => {
  assert.strictEqual(sinceToTs('2027-01-01'), String(Date.UTC(2027, 0, 1, 6) / 1000));   // CST
  assert.strictEqual(sinceToTs('2027-07-01'), String(Date.UTC(2027, 6, 1, 5) / 1000));   // CDT
  const calls = [];
  await run(opts(tempRoot(), { fetchImpl: slackFetch(MESSAGES, calls) }));
  const oldest = calls.filter(u => u.includes('conversations.history')).map(u => new URL(u).searchParams.get('oldest'));
  assert.deepStrictEqual(oldest, [sinceToTs('2027-01-01'), sinceToTs('2027-01-01')]);
  const calls2 = [];
  await run(opts(tempRoot(Object.assign({}, CONFIG, { since: '2026-01-01' })), { fetchImpl: slackFetch(MESSAGES, calls2) }));
  const o2 = new URL(calls2.find(u => u.includes('conversations.history'))).searchParams.get('oldest');
  assert.strictEqual(Number(o2), NOW / 1000 - 89 * 86400);
});
