const test = require('node:test');
const assert = require('node:assert');
const { merge } = require('../archive.js');

const NOW = Date.UTC(2027, 0, 20, 12, 0, 0);          // fixed clock
const H = 3600;
const tsAgo = hours => (NOW / 1000 - hours * H).toFixed(6);
const SINCE = tsAgo(24 * 30);                          // launch was 30 days ago
const WINDOW = tsAgo(24 * 89);                         // oldest ts Slack still returns
const OPTS = { nowMs: NOW, graceHours: 24, sinceTs: SINCE };

const post = (hours, extra) => Object.assign({ id: 'read:' + tsAgo(hours), channel: 'read', ts: tsAgo(hours),
  date: '2027-01-01', byline: 'Alice C.', caption: 'c', link: null }, extra || {});
const fetched = (posts, more) => Object.assign({ posts, hiddenIds: [], seenIds: posts.map(p => p.id), windowStartTs: WINDOW }, more || {});
const ids = r => r.archive.posts.map(p => p.id);

test('a post younger than 24 hours is not published yet; at 24 hours it is', () => {
  const young = post(23.9), ripe = post(24);
  const r = merge({ posts: [] }, fetched([young, ripe]), OPTS);
  assert.deepStrictEqual(ids(r), [ripe.id]);
  assert.strictEqual(r.changed, true);
  // the young one arrives on a later run, once it has aged
  const later = merge(r.archive, fetched([young, ripe]), Object.assign({}, OPTS, { nowMs: NOW + 0.2 * H * 1000 }));
  assert.deepStrictEqual(ids(later), [young.id, ripe.id]);
});

test('messages before since are never published', () => {
  const old = post(24 * 31), fresh = post(48);
  const r = merge({ posts: [] }, fetched([old, fresh]), OPTS);
  assert.deepStrictEqual(ids(r), [fresh.id]);
  // exactly at since counts as on or after launch
  const atSince = Object.assign(post(0), { id: 'read:' + SINCE, ts: SINCE });
  assert.deepStrictEqual(ids(merge({ posts: [] }, fetched([atSince]), OPTS)), [atSince.id]);
});

test('lock-hidden posts are removed from the archive (not flagged)', () => {
  const a = post(48), b = post(72);
  const r = merge({ posts: [a, b] }, fetched([a, b], { hiddenIds: [a.id] }), OPTS);
  assert.deepStrictEqual(ids(r), [b.id]);
  assert.strictEqual(r.changed, true);
  assert.ok(!JSON.stringify(r.archive).includes(a.id), 'no trace of the hidden post');
  // a hidden post that is not archived yet never gets in
  const c = post(30);
  assert.deepStrictEqual(ids(merge({ posts: [] }, fetched([c], { hiddenIds: [c.id] }), OPTS)), []);
});

test('an archived post inside the fetched window that Slack no longer returns (deleted) is removed', () => {
  const kept = post(48), deleted = post(72);
  const r = merge({ posts: [kept, deleted] }, fetched([kept]), OPTS);
  assert.deepStrictEqual(ids(r), [kept.id]);
  // seen but no longer publishable (say its Google Doc went private): also removed
  const r2 = merge({ posts: [kept, deleted] }, fetched([kept], { seenIds: [kept.id, deleted.id] }), OPTS);
  assert.deepStrictEqual(ids(r2), [kept.id]);
});

test('an archived post older than the window (Slack 90-day limit) is kept as is', () => {
  const ancient = Object.assign(post(24 * 120), { caption: 'from long ago' });
  const recent = post(48);
  const r = merge({ posts: [ancient] }, fetched([recent]), OPTS);
  assert.deepStrictEqual(ids(r), [recent.id, ancient.id], 'newest first');
  assert.deepStrictEqual(r.archive.posts[1], ancient);
});

test('an edited caption replaces the archived one; changed is false when nothing differs', () => {
  const a = post(48), edited = Object.assign({}, a, { caption: 'fixed typo' });
  const r = merge({ posts: [a] }, fetched([edited]), OPTS);
  assert.strictEqual(r.archive.posts[0].caption, 'fixed typo');
  assert.strictEqual(r.changed, true);
  const same = merge(r.archive, fetched([edited]), OPTS);
  assert.strictEqual(same.changed, false);
  assert.deepStrictEqual(same.archive, r.archive);
});

test('compares ts as numbers, and sorts newest first across both channels', () => {
  const w = Object.assign(post(50), { id: 'wrote:' + tsAgo(50), channel: 'wrote' });
  const r = merge({ posts: [] }, fetched([post(100), w, post(30)]), OPTS);
  assert.deepStrictEqual(r.archive.posts.map(p => p.ts), [tsAgo(30), tsAgo(50), tsAgo(100)]);
  // "9.5" vs "10.1": string order would get this wrong
  const tiny = { posts: [{ id: 'read:9.5', channel: 'read', ts: '9.5' }, { id: 'read:10.1', channel: 'read', ts: '10.1' }] };
  const t = merge(tiny, { posts: [], hiddenIds: [], seenIds: [], windowStartTs: '100' }, Object.assign({}, OPTS, { sinceTs: '0' }));
  assert.deepStrictEqual(t.archive.posts.map(p => p.ts), ['10.1', '9.5']);
});
