/**
 * One Slack message to one post for the Reading & Writing page, or null when
 * it should not appear. Pure: no network, no files.
 *
 * Post: { id, channel, ts, date, byline, caption, link: null | { url, title, site, description, image } }
 */
'use strict';

const CHICAGO_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' });
const TOKEN = /<([^<>]+)>/g;

function str(v) { return v === null || v === undefined ? '' : String(v); }

/** Slack escapes &, < and > in message text and preview fields. &amp; last. */
function unescapeSlack(s) { return str(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); }

/** Slack's <...> tokens that are links: { url, label, raw }, with entities decoded. */
function linkTokens(text) {
  const out = [];
  for (const m of str(text).matchAll(TOKEN)) {
    const inner = m[1];
    if (/^[@#!]/.test(inner)) continue;          // mentions, channels, <!here>
    const bar = inner.indexOf('|');
    out.push({ url: unescapeSlack(bar < 0 ? inner : inner.slice(0, bar)), label: bar < 0 ? '' : unescapeSlack(inner.slice(bar + 1)), raw: m[0] });
  }
  return out;
}

/** A link's visible words worth keeping: not Slack's auto-label (the URL or domain itself). */
function keptLabel(label) {
  const l = str(label).trim();
  if (!l || (!/\s/.test(l) && /[./]/.test(l))) return '';
  return l;
}

/** A link that can go on a public page: http(s), and not back into Slack itself. */
function isArticleUrl(url) {
  let u;
  try { u = new URL(url); } catch (e) { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  return !/(^|\.)slack\.com$/i.test(u.hostname);
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch (e) { return ''; }
}

/** The first article link in the message with Slack's preview for it, or null. */
function pickLink(msg) {
  const first = linkTokens(msg && msg.text).find(t => isArticleUrl(t.url));
  if (!first) return null;
  const url = first.url;
  const a = ((msg && msg.attachments) || []).find(x => x && (unescapeSlack(x.from_url) === url || unescapeSlack(x.original_url) === url)) || {};
  const host = hostOf(url);
  return { url, title: unescapeSlack(a.title).trim() || host, site: unescapeSlack(a.service_name).trim() || host,
    description: unescapeSlack(a.text).trim(), image: str(a.image_url || a.thumb_url).trim() };
}

function firstName(user) {
  if (!user) return '';
  const p = user.profile || {};
  const n = str(p.first_name).trim() || str(user.real_name || p.real_name).trim().split(/\s+/)[0] || '';
  return n.includes('@') ? '' : n;
}

/** "Alice C." from the Slack profile; "A member" when it has no name. */
function byline(user) {
  if (!user) return 'A member';
  const p = user.profile || {};
  let first = str(p.first_name).trim(), last = str(p.last_name).trim();
  if (!first) {
    const parts = str(user.real_name || p.real_name).trim().split(/\s+/).filter(Boolean);
    first = parts[0] || '';
    last = last || (parts.length > 1 ? parts[parts.length - 1] : '');
  }
  if (!first || first.includes('@') || last.includes('@')) return 'A member';
  return last ? first + ' ' + last[0].toUpperCase() + '.' : first;
}

/**
 * The poster's own words as plain text: bare links removed (hyperlinked words kept), mentions as
 * first names, Slack formatting (*bold*, _italic_, ~strike~, `code`, > quotes) and :emoji: codes
 * removed, entities decoded.
 */
function cleanCaption(text, users, linkUrl) {
  let s = str(text).replace(TOKEN, (raw, inner) => {
    if (inner[0] === '@') return firstName(users && users[inner.slice(1).split('|')[0]]);
    if (inner[0] === '#') { const name = inner.split('|')[1]; return name ? '#' + name : ''; }
    if (inner[0] === '!') return '';
    const bar = inner.indexOf('|');
    return bar < 0 ? '' : keptLabel(unescapeSlack(inner.slice(bar + 1)));
  });
  s = s.replace(/^&gt;\s?/gm, '')                                   // block quotes (escaped by Slack)
    .replace(/```([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1$2')
    .replace(/(^|[^\w~])~(?=\S)([^~\n]*?\S)~(?![\w~])/g, '$1$2')
    .replace(/:(?:[+-]1|(?=[a-z0-9_+'-]*[a-z])[a-z0-9_+'-]+):/gi, ' ');
  s = unescapeSlack(s);
  return s.split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/ +([,.!?;:])(?=\s|$)/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

function isHidden(msg) {
  return ((msg && msg.reactions) || []).some(r => r && r.name === 'lock');
}

function wordCount(s) { return str(s).split(/\s+/).filter(Boolean).length; }

/** opts: { minWords } (text-only posts in #stuff-you-wrote need at least this many words). */
function toPost(msg, channelKey, users, opts) {
  if (!msg || (msg.subtype && msg.subtype !== 'file_share') || msg.bot_id || !msg.ts) return null;
  const link = pickLink(msg);
  const caption = cleanCaption(msg.text, users, link ? link.url : '');
  if (!link) {
    if (channelKey !== 'wrote' || wordCount(caption) < Number((opts && opts.minWords) || 40)) return null;
  }
  return { id: channelKey + ':' + msg.ts, channel: channelKey, ts: str(msg.ts),
    date: CHICAGO_DATE.format(new Date(Number(msg.ts) * 1000)), byline: byline(users && users[msg.user]),
    caption, link };
}

module.exports = { toPost, byline, cleanCaption, isHidden, pickLink, isArticleUrl };
