const test = require('node:test');
const assert = require('node:assert');
const { renderCards, replaceBlocks } = require('../render.js');

const LINKED = { id: 'read:1', channel: 'read', ts: '1', date: '2026-12-02', byline: 'Alice C.', caption: 'Great piece\non moral weights',
  link: { url: 'https://example.org/a', title: 'Moral Weights', site: 'Example', description: 'Desc', image: 'https://example.org/i.png' } };
const TEXT = { id: 'wrote:2', channel: 'wrote', ts: '2', date: '2027-01-09', byline: 'Will K.', caption: 'A short essay.', link: null };

test('card: image, title link (new tab, noopener), site, caption with line breaks, byline and date "Dec 2, 2026"', () => {
  const html = renderCards([LINKED]);
  assert.match(html, /^\s*<article class="rw-card">/);
  assert.match(html, /<a class="rw-card__media" href="https:\/\/example\.org\/a" target="_blank" rel="noopener"[^>]*><img src="https:\/\/example\.org\/i\.png" loading="lazy" alt="" onerror="this\.parentNode\.remove\(\)"><\/a>/);
  assert.match(html, /<h3 class="rw-card__title"><a href="https:\/\/example\.org\/a" target="_blank" rel="noopener">Moral Weights<\/a><\/h3>/);
  assert.match(html, /<p class="rw-card__site">Example<\/p>/);
  assert.match(html, /<p class="rw-card__caption">Great piece<br>on moral weights<\/p>/);
  assert.match(html, /<p class="rw-card__by">Alice C\. · Dec 2, 2026<\/p>/);
  // no preview image: no media block at all
  assert.doesNotMatch(renderCards([Object.assign({}, LINKED, { link: Object.assign({}, LINKED.link, { image: '' }) })]), /rw-card__media/);
  // no caption: no empty caption paragraph
  assert.doesNotMatch(renderCards([Object.assign({}, LINKED, { caption: '' })]), /rw-card__caption/);
});

test('text-only post renders caption without title or image', () => {
  const html = renderCards([TEXT]);
  assert.match(html, /<p class="rw-card__caption">A short essay\.<\/p>/);
  assert.match(html, /Will K\. · Jan 9, 2027/);
  assert.doesNotMatch(html, /rw-card__title|rw-card__media|rw-card__site|<img/);
});

test('escapes < > & " in every field; javascript: URLs are dropped (no href, no image)', () => {
  const evil = '<script>alert("x")</script> & co';
  const html = renderCards([{ id: 'read:3', channel: 'read', ts: '3', date: '2026-12-02', byline: evil, caption: evil,
    link: { url: 'https://e.org/?a=1&b="2"', title: evil, site: evil, description: evil, image: 'https://e.org/i.png?x="y"' } }]);
  assert.doesNotMatch(html, /<script>/);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co'));
  assert.ok(html.includes('href="https://e.org/?a=1&amp;b=&quot;2&quot;"'));
  assert.ok(html.includes('src="https://e.org/i.png?x=&quot;y&quot;"'));

  const js = renderCards([{ id: 'read:4', channel: 'read', ts: '4', date: '2026-12-02', byline: 'A', caption: '',
    link: { url: 'javascript:alert(1)', title: 'Click', site: 's', description: '', image: 'javascript:alert(2)' } }]);
  assert.doesNotMatch(js, /javascript:/i);
  assert.doesNotMatch(js, /href=|<img/);
  assert.match(js, /<h3 class="rw-card__title">Click<\/h3>/);
});

test('empty list renders the empty state "Nothing here yet."', () => {
  assert.strictEqual(renderCards([]).trim(), '<p class="rw-empty">Nothing here yet.</p>');
});

test('replaceBlocks swaps only between markers and is idempotent; throws when a marker pair is missing', () => {
  const page = '<h2>Read</h2>\n<div><!-- slack:read:start -->\nold read\n<!-- slack:read:end --></div>\n<p>static & kept</p>\n'
    + '<div><!-- slack:wrote:start --><!-- slack:wrote:end --></div>';
  const once = replaceBlocks(page, { read: '<b>R</b>', wrote: '<i>W</i>' });
  assert.ok(once.includes('<!-- slack:read:start -->\n<b>R</b>\n<!-- slack:read:end -->'));
  assert.ok(once.includes('<!-- slack:wrote:start -->\n<i>W</i>\n<!-- slack:wrote:end -->'));
  assert.ok(!once.includes('old read'));
  assert.ok(once.startsWith('<h2>Read</h2>\n<div>') && once.includes('<p>static & kept</p>'));
  assert.strictEqual(replaceBlocks(once, { read: '<b>R</b>', wrote: '<i>W</i>' }), once);
  // "$&" and "$1" in content are inserted literally, not as replacement patterns
  assert.ok(replaceBlocks(page, { read: 'costs $& and $1', wrote: '' }).includes('costs $& and $1'));
  assert.throws(() => replaceBlocks(page.replace('<!-- slack:read:end -->', ''), { read: '', wrote: '' }), /markers missing: read/);
  assert.throws(() => replaceBlocks(page.replace('<!-- slack:wrote:start -->', ''), { read: '', wrote: '' }), /markers missing: wrote/);
});
