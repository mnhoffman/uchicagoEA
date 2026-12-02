const test = require('node:test');
const assert = require('node:assert');
const { toPost, byline, cleanCaption, isHidden, pickLink } = require('../posts.js');

const USERS = {
  U1: { profile: { first_name: 'Alice', last_name: 'Cai' } },
  U2: { real_name: 'Will Kyle', profile: {} },
  U3: { profile: {} }
};
const OPTS = { minWords: 40 };
const words = n => Array.from({ length: n }, (_, i) => 'word' + i).join(' ');

test('read: link post becomes a card with Slack preview and own words as caption', () => {
  const msg = { ts: '1765000000.000100', user: 'U1', text: 'Great piece on moral weights <https://example.org/a|example.org/a>',
    attachments: [{ from_url: 'https://example.org/a', title: 'Moral Weights', service_name: 'Example', text: 'Desc', image_url: 'https://example.org/i.png' }] };
  const p = toPost(msg, 'read', USERS, OPTS);
  assert.deepStrictEqual(p.link, { url: 'https://example.org/a', title: 'Moral Weights', site: 'Example', description: 'Desc', image: 'https://example.org/i.png' });
  assert.strictEqual(p.caption, 'Great piece on moral weights');
  assert.strictEqual(p.byline, 'Alice C.');
  assert.strictEqual(p.id, 'read:1765000000.000100');
  assert.strictEqual(p.channel, 'read');
  assert.strictEqual(p.ts, '1765000000.000100');
  assert.strictEqual(p.date, '2025-12-05');   // 05:46 UTC is still Dec 5 in Chicago
});

test('read: text without a link is skipped; wrote: 40+ words of text is kept, short chatter skipped', () => {
  assert.strictEqual(toPost({ ts: '1765000000.1', user: 'U1', text: 'anyone read the new 80k post?' }, 'read', USERS, OPTS), null);
  assert.strictEqual(toPost({ ts: '1765000000.1', user: 'U1', text: words(60) }, 'read', USERS, OPTS), null, 'read needs a link');
  const essay = toPost({ ts: '1765000000.2', user: 'U2', text: words(40) }, 'wrote', USERS, OPTS);
  assert.ok(essay);
  assert.strictEqual(essay.link, null);
  assert.strictEqual(essay.caption, words(40));
  assert.strictEqual(toPost({ ts: '1765000000.3', user: 'U2', text: words(39) }, 'wrote', USERS, OPTS), null);
  assert.strictEqual(toPost({ ts: '1765000000.4', user: 'U2', text: 'love this!' }, 'wrote', USERS, OPTS), null);
  const linked = toPost({ ts: '1765000000.5', user: 'U2', text: 'my new post <https://me.substack.com/p/x>' }, 'wrote', USERS, OPTS);
  assert.strictEqual(linked.link.url, 'https://me.substack.com/p/x');
});

test('skips joins, bot posts, thread broadcasts (any subtype) and upload-only messages', () => {
  const link = '<https://example.org/a>';
  for (const subtype of ['channel_join', 'bot_message', 'thread_broadcast', 'channel_topic']) {
    assert.strictEqual(toPost({ ts: '1765000000.1', user: 'U1', subtype, text: link }, 'read', USERS, OPTS), null, subtype);
  }
  assert.strictEqual(toPost({ ts: '1765000000.1', bot_id: 'B1', text: link }, 'read', USERS, OPTS), null, 'bot_id');
  assert.strictEqual(toPost({ ts: '1765000000.1', user: 'U1', text: '', files: [{ name: 'essay.pdf' }] }, 'wrote', USERS, OPTS), null);
  // a link next to an upload still counts; the file itself is ignored
  const p = toPost({ ts: '1765000000.1', user: 'U1', text: 'see ' + link, files: [{ name: 'x.pdf' }] }, 'read', USERS, OPTS);
  assert.strictEqual(p.link.url, 'https://example.org/a');
});

test('Slack-internal, mailto and non-http links do not count as links', () => {
  const t = s => toPost({ ts: '1765000000.1', user: 'U1', text: s }, 'read', USERS, OPTS);
  assert.strictEqual(t('see <https://uchicago-ea.slack.com/archives/C1/p123>'), null);
  assert.strictEqual(t('mail me <mailto:a@uchicago.edu|a@uchicago.edu>'), null);
  assert.strictEqual(t('<javascript:alert(1)|click>'), null);
  assert.strictEqual(t('<ftp://example.org/x>'), null);
  // the first real link wins even after an internal one
  assert.strictEqual(t('<https://x.slack.com/archives/C1> and <https://example.org/b>').link.url, 'https://example.org/b');
  assert.strictEqual(pickLink({ text: 'no links here' }), null);
});

test('no preview: title and site fall back to the hostname', () => {
  const p = toPost({ ts: '1765000000.1', user: 'U1', text: '<https://www.lesswrong.com/posts/abc>' }, 'read', USERS, OPTS);
  assert.deepStrictEqual(p.link, { url: 'https://www.lesswrong.com/posts/abc', title: 'lesswrong.com', site: 'lesswrong.com', description: '', image: '' });
  assert.strictEqual(p.caption, '');
  // thumb_url is used when there is no image_url; original_url matches too
  const q = toPost({ ts: '1765000000.1', user: 'U1', text: '<https://e.org/z>',
    attachments: [{ original_url: 'https://e.org/z', title: 'Z', thumb_url: 'https://e.org/t.png' }] }, 'read', USERS, OPTS);
  assert.deepStrictEqual([q.link.title, q.link.site, q.link.image], ['Z', 'e.org', 'https://e.org/t.png']);
});

test('caption: mentions become first names, channel refs #name, <!here> removed, &amp; &lt; &gt; decoded', () => {
  const c = cleanCaption('<!here> thanks <@U1> &amp; <@U2>, see <#C123|stuff-you-read> &lt;3 &gt; <https://e.org/a|e.org>\n\n  second   line ',
    USERS, 'https://e.org/a');
  assert.strictEqual(c, 'thanks Alice & Will, see #stuff-you-read <3 >\n\nsecond line');
  assert.strictEqual(cleanCaption('hi <@U999>', USERS, ''), 'hi');
});

test('byline: first name + last initial; real_name fallback; "A member" when nothing', () => {
  assert.strictEqual(byline(USERS.U1), 'Alice C.');
  assert.strictEqual(byline(USERS.U2), 'Will K.');
  assert.strictEqual(byline({ profile: { real_name: 'Cher' } }), 'Cher');
  assert.strictEqual(byline(USERS.U3), 'A member');
  assert.strictEqual(byline(undefined), 'A member');
});

test('isHidden: any lock reaction', () => {
  assert.strictEqual(isHidden({ reactions: [{ name: 'lock', count: 1 }] }), true);
  assert.strictEqual(isHidden({ reactions: [{ name: 'heart', count: 2 }] }), false);
  assert.strictEqual(isHidden({}), false);
});

test('review: Slack escapes & < > inside link URLs and preview fields; they are decoded', () => {
  const p = toPost({ ts: '1765000000.1', user: 'U1', text: 'watch from 10s <https://www.youtube.com/watch?v=abc&amp;t=10s>',
    attachments: [{ from_url: 'https://www.youtube.com/watch?v=abc&t=10s', title: 'Tom &amp; Jerry &lt;3', service_name: 'You &amp; Tube', text: 'a &gt; b', thumb_url: 'https://i.ytimg.com/x.jpg' }] }, 'read', USERS, OPTS);
  assert.strictEqual(p.link.url, 'https://www.youtube.com/watch?v=abc&t=10s');
  assert.deepStrictEqual([p.link.title, p.link.site, p.link.description, p.link.image], ['Tom & Jerry <3', 'You & Tube', 'a > b', 'https://i.ytimg.com/x.jpg']);
});

test('review: captions keep hyperlinked words, drop Slack formatting and emoji codes', () => {
  assert.strictEqual(cleanCaption('Loved <https://a.org/x|this essay by Parfit> and <https://b.org/y|the reply> :fire:', USERS, 'https://a.org/x'),
    'Loved this essay by Parfit and the reply');
  assert.strictEqual(cleanCaption('*Must read*: <https://a.org/x>', USERS, 'https://a.org/x'), 'Must read:');
  assert.strictEqual(cleanCaption('_so_ good, ~bad~ `code` see <https://a.org/x|a.org/x> :+1::skin-tone-2:', USERS, ''), 'so good, bad code see');
  assert.strictEqual(cleanCaption('&gt; quoted line\nmine: at 10:30:45 snake_case_name stays', USERS, ''), 'quoted line\nmine: at 10:30:45 snake_case_name stays');
  assert.strictEqual(cleanCaption('2*3*4 = 24 &lt;3', USERS, ''), '2*3*4 = 24 <3');
});

test('review: a name that is an email address never becomes a byline or a mention', () => {
  assert.strictEqual(byline({ real_name: 'alice.cai@uchicago.edu', profile: {} }), 'A member');
  assert.strictEqual(byline({ profile: { first_name: 'a@b.org', last_name: 'X' } }), 'A member');
  assert.strictEqual(cleanCaption('hi <@U9>', { U9: { real_name: 'z@uchicago.edu', profile: {} } }, ''), 'hi');
});

test('review: a link posted together with an upload (subtype file_share) still counts', () => {
  const p = toPost({ ts: '1765000000.1', user: 'U1', subtype: 'file_share', text: 'see <https://example.org/a>', files: [{ name: 'x.pdf' }] }, 'read', USERS, OPTS);
  assert.strictEqual(p.link.url, 'https://example.org/a');
  assert.strictEqual(toPost({ ts: '1765000000.1', user: 'U1', subtype: 'file_share', text: '', files: [{}] }, 'wrote', USERS, OPTS), null);
});
