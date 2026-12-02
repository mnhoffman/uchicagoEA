const test = require('node:test');
const assert = require('node:assert');
const { history, usersInfo, isPublicGoogleDoc, isGoogleDocUrl } = require('../net.js');

const json = (body, init) => new Response(JSON.stringify(body), Object.assign({ status: 200, headers: { 'content-type': 'application/json' } }, init || {}));
const noSleep = () => Promise.resolve();

/** A fake fetch that answers from a list of handlers in order and records every call. */
function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init: init || {} });
    const r = responses[calls.length - 1];
    if (!r) throw new Error('unexpected call ' + url);
    return typeof r === 'function' ? r(url, init) : r;
  };
  fn.calls = calls;
  return fn;
}

test('history follows next_cursor across pages and sends the bearer token', async () => {
  const f = fakeFetch([
    json({ ok: true, messages: [{ ts: '3.0' }, { ts: '2.0' }], response_metadata: { next_cursor: 'abc=' } }),
    json({ ok: true, messages: [{ ts: '1.0' }, { ts: '1.5', thread_ts: '1.0' }], response_metadata: { next_cursor: '' } })
  ]);
  const msgs = await history('xoxb-T', 'C1', '1700000000.000000', f, noSleep);
  assert.deepStrictEqual(msgs.map(m => m.ts), ['3.0', '2.0', '1.0'], 'thread replies dropped');
  assert.strictEqual(f.calls.length, 2);
  const u1 = new URL(f.calls[0].url), u2 = new URL(f.calls[1].url);
  assert.strictEqual(u1.origin + u1.pathname, 'https://slack.com/api/conversations.history');
  assert.strictEqual(u1.searchParams.get('channel'), 'C1');
  assert.strictEqual(u1.searchParams.get('oldest'), '1700000000.000000');
  assert.strictEqual(u1.searchParams.get('limit'), '200');
  assert.strictEqual(u1.searchParams.get('cursor'), null);
  assert.strictEqual(u2.searchParams.get('cursor'), 'abc=');
  assert.strictEqual(f.calls[0].init.headers.Authorization, 'Bearer xoxb-T');
});

test('429 waits Retry-After and retries; ok:false ratelimited too; gives up after 3 tries with an error', async () => {
  const waits = [];
  const sleep = ms => { waits.push(ms); return Promise.resolve(); };
  const f = fakeFetch([
    new Response('', { status: 429, headers: { 'Retry-After': '7' } }),
    json({ ok: false, error: 'ratelimited' }),
    json({ ok: true, messages: [{ ts: '1.0' }] })
  ]);
  assert.deepStrictEqual((await history('t', 'C1', '0', f, sleep)).map(m => m.ts), ['1.0']);
  assert.strictEqual(waits[0], 7000);
  assert.ok(waits[1] >= 1000, 'no Retry-After: still waits');

  const always = fakeFetch([1, 2, 3, 4].map(() => () => new Response('', { status: 429, headers: { 'Retry-After': '1' } })));
  await assert.rejects(history('t', 'C1', '0', always, noSleep), /rate ?limit/i);
  assert.strictEqual(always.calls.length, 3);
});

test('ok:false (for example not_in_channel, invalid_auth) throws with the Slack error name', async () => {
  await assert.rejects(history('t', 'C1', '0', fakeFetch([json({ ok: false, error: 'not_in_channel' })]), noSleep), /not_in_channel/);
  await assert.rejects(usersInfo('t', ['U1'], fakeFetch([json({ ok: false, error: 'invalid_auth' })]), noSleep), /invalid_auth/);
  await assert.rejects(history('t', 'C1', '0', fakeFetch([new Response('oops', { status: 500 })]), noSleep), /500/);
});

test('usersInfo calls users.info once per unique id and returns the user objects', async () => {
  const f = fakeFetch([
    (url) => json({ ok: true, user: { id: new URL(url).searchParams.get('user'), profile: { first_name: 'A' } } }),
    (url) => json({ ok: true, user: { id: new URL(url).searchParams.get('user'), profile: { first_name: 'B' } } })
  ]);
  const users = await usersInfo('t', ['U1', 'U2', 'U1', undefined], f, noSleep);
  assert.strictEqual(f.calls.length, 2);
  assert.deepStrictEqual(Object.keys(users).sort(), ['U1', 'U2']);
  assert.strictEqual(users.U1.profile.first_name, 'A');
  assert.strictEqual(users.U1.user, undefined, 'unwrapped, not {user: ...}');
});

test('Google Doc: 200 without a redirect to accounts.google.com is public; a redirect to accounts.google.com or 401/403 is not', async () => {
  const DOC = 'https://docs.google.com/document/d/abc/edit';
  const pub = fakeFetch([new Response('<html>', { status: 200 })]);
  assert.strictEqual(await isPublicGoogleDoc(DOC, pub), true);
  assert.strictEqual(pub.calls[0].init.redirect, 'manual');

  const viaHop = fakeFetch([new Response('', { status: 302, headers: { Location: '/document/d/abc/edit?usp=x' } }), new Response('ok', { status: 200 })]);
  assert.strictEqual(await isPublicGoogleDoc(DOC, viaHop), true);
  assert.strictEqual(viaHop.calls[1].url, 'https://docs.google.com/document/d/abc/edit?usp=x', 'relative Location resolved');

  const login = fakeFetch([new Response('', { status: 302, headers: { Location: 'https://accounts.google.com/ServiceLogin?continue=x' } })]);
  assert.strictEqual(await isPublicGoogleDoc(DOC, login), false);
  assert.strictEqual(login.calls.length, 1, 'does not follow into the login page');

  for (const status of [401, 403, 404]) {
    assert.strictEqual(await isPublicGoogleDoc(DOC, fakeFetch([new Response('', { status })])), false, String(status));
  }
  const loop = fakeFetch(Array.from({ length: 10 }, () => new Response('', { status: 302, headers: { Location: DOC } })));
  assert.strictEqual(await isPublicGoogleDoc(DOC, loop), false, 'too many redirects');
  assert.ok(loop.calls.length <= 6);
  // Google having a bad moment is not "private": the run fails and leaves the page as it was
  await assert.rejects(isPublicGoogleDoc(DOC, fakeFetch([new Response('', { status: 503 })])), /503/);
  await assert.rejects(isPublicGoogleDoc(DOC, fakeFetch([() => { throw new TypeError('fetch failed'); }])), /fetch failed/);
});

test('review: Google rate limiting (429, or a hop to google.com/sorry) is unknown, not private: throws', async () => {
  const DOC = 'https://docs.google.com/document/d/abc/edit';
  await assert.rejects(isPublicGoogleDoc(DOC, fakeFetch([new Response('', { status: 429 })])), /429/);
  await assert.rejects(isPublicGoogleDoc(DOC, fakeFetch([
    new Response('', { status: 302, headers: { Location: 'https://www.google.com/sorry/index?continue=x' } }),
    new Response('', { status: 429 })])), /rate limit|sorry|429/i);
});

test('review: usersInfo skips users Slack cannot find (say, an external mention) instead of failing the run', async () => {
  const f = fakeFetch([json({ ok: false, error: 'user_not_found' }), json({ ok: true, user: { id: 'U2', profile: { first_name: 'B' } } })]);
  const users = await usersInfo('t', ['UX', 'U2'], f, noSleep);
  assert.deepStrictEqual(Object.keys(users), ['U2']);
});

test('isGoogleDocUrl matches docs.google.com and drive.google.com only', () => {
  assert.strictEqual(isGoogleDocUrl('https://docs.google.com/document/d/abc/edit'), true);
  assert.strictEqual(isGoogleDocUrl('https://drive.google.com/file/d/abc/view'), true);
  assert.strictEqual(isGoogleDocUrl('https://www.google.com/search?q=docs.google.com'), false);
  assert.strictEqual(isGoogleDocUrl('https://docs.google.com.evil.example/x'), false);
  assert.strictEqual(isGoogleDocUrl('not a url'), false);
});
