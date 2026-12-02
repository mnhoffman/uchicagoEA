/**
 * Posts to HTML cards, and swapping the cards into the page between marker
 * comments. Pure. Every value from Slack is escaped; only http(s) URLs are
 * ever put in an href or src.
 */
'use strict';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeUrl(url) {
  const s = String(url || '').trim();
  try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? s : ''; } catch (e) { return ''; }
}

/** '2026-12-02' -> 'Dec 2, 2026' (no time zones involved). */
function niceDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1] : '';
}

function card(p) {
  const link = p.link || null;
  const href = link ? safeUrl(link.url) : '';
  const img = link ? safeUrl(link.image) : '';
  const out = ['<article class="rw-card">'];
  const ext = ' target="_blank" rel="noopener"';
  if (href && img) {
    out.push('  <a class="rw-card__media" href="' + esc(href) + '"' + ext + ' tabindex="-1" aria-hidden="true"><img src="' + esc(img)
      + '" loading="lazy" alt="" onerror="this.parentNode.remove()"></a>');
  }
  out.push('  <div class="rw-card__body">');
  if (link) {
    const title = esc(link.title);
    out.push('    <h3 class="rw-card__title">' + (href ? '<a href="' + esc(href) + '"' + ext + '>' + title + '</a>' : title) + '</h3>');
    if (link.site) out.push('    <p class="rw-card__site">' + esc(link.site) + '</p>');
  }
  if (p.caption) out.push('    <p class="rw-card__caption">' + esc(p.caption).replace(/\n/g, '<br>') + '</p>');
  const date = niceDate(p.date);
  out.push('    <p class="rw-card__by">' + esc(p.byline) + (date ? ' · ' + date : '') + '</p>');
  out.push('  </div>', '</article>');
  return out.join('\n');
}

function renderCards(posts) {
  if (!posts || !posts.length) return '<p class="rw-empty">Nothing here yet.</p>';
  return posts.map(card).join('\n');
}

function replaceBlocks(page, blocks) {
  let out = page;
  for (const key of ['read', 'wrote']) {
    const start = '<!-- slack:' + key + ':start -->', end = '<!-- slack:' + key + ':end -->';
    const a = out.indexOf(start), b = out.indexOf(end, a + start.length);
    if (a < 0 || b < 0) throw new Error('markers missing: ' + key);
    out = out.slice(0, a + start.length) + '\n' + blocks[key] + '\n' + out.slice(b);
  }
  return out;
}

module.exports = { renderCards, replaceBlocks, niceDate };
