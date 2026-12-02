#!/usr/bin/env node
/**
 * Reading & Writing sync: Slack -> assets/data/reading-writing.json -> reading-writing/index.html.
 *
 *   SLACK_BOT_TOKEN=xoxb-... node tools/slack-posts/sync.js
 *
 * Everything is computed first; files are written only at the end, and only
 * when their content differs. Any error (Slack, Google, missing markers,
 * config) exits non-zero having written nothing.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { toPost, isHidden } = require('./posts.js');
const { merge } = require('./archive.js');
const { history, usersInfo, isPublicGoogleDoc, isGoogleDocUrl } = require('./net.js');
const { renderCards, replaceBlocks } = require('./render.js');

const PAGE = 'reading-writing/index.html';
const ARCHIVE = 'assets/data/reading-writing.json';
const CONFIG = 'tools/slack-posts/config.json';
const WINDOW_DAYS = 89;          // Slack's free plan shows 90 days; stay a day inside it
const CHANNELS = ['read', 'wrote'];

/** 'YYYY-MM-DD' -> Slack ts string for midnight in Chicago that day, or '' if malformed. */
function sinceToTs(since) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(since || ''));
  if (!m) return '';
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  for (const offset of [5, 6]) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), offset);
    const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
    if (parts.year + '-' + parts.month + '-' + parts.day === since && parts.hour === '00') return String(ms / 1000);
  }
  return '';
}

function readConfig(root) {
  const c = JSON.parse(fs.readFileSync(path.join(root, CONFIG), 'utf8'));
  const sinceTs = sinceToTs(c.since);
  if (!sinceTs || !c.channels || !c.channels.read || !c.channels.wrote) throw new Error('config: set since and channel IDs in ' + CONFIG);
  return { sinceTs, channels: c.channels, graceHours: Number(c.graceHours) || 24, minWords: Number(c.minWords) || 40 };
}

/** Remove every Slack link token pointing at `url`, so the next pick moves on. */
function withoutLink(msg, url) {
  const text = String(msg.text || '').replace(/<([^<>@#!][^<>]*)>/g, (raw, inner) => (inner.split('|')[0] === url ? '' : raw));
  return Object.assign({}, msg, { text });
}

/** toPost, but a Google Doc a logged-out visitor cannot open does not count as the post's link. */
async function publicPost(msg, key, users, cfg, fetchImpl) {
  let m = msg;
  for (let i = 0; i < 10; i++) {
    const p = toPost(m, key, users, { minWords: cfg.minWords });
    if (!p || !p.link || !isGoogleDocUrl(p.link.url) || await isPublicGoogleDoc(p.link.url, fetchImpl)) return p;
    m = withoutLink(m, p.link.url);
  }
  return null;
}

async function run({ root, token, nowMs, fetchImpl, sleep }) {
  const cfg = readConfig(root);
  if (!token) throw new Error('SLACK_BOT_TOKEN is not set');
  const pagePath = path.join(root, PAGE), archivePath = path.join(root, ARCHIVE);
  const pageBefore = fs.readFileSync(pagePath, 'utf8');
  const archiveText = fs.readFileSync(archivePath, 'utf8');
  const archive = JSON.parse(archiveText);

  const windowStartTs = String(Math.max(Number(cfg.sinceTs), nowMs / 1000 - WINDOW_DAYS * 86400));
  const byChannel = {};
  for (const key of CHANNELS) byChannel[key] = await history(token, cfg.channels[key], windowStartTs, fetchImpl, sleep);

  const ids = [];
  for (const key of CHANNELS) for (const m of byChannel[key]) {
    ids.push(m.user);
    for (const x of String(m.text || '').matchAll(/<@([A-Z0-9]+)/g)) ids.push(x[1]);
  }
  const users = await usersInfo(token, ids, fetchImpl, sleep);

  const fetched = { posts: [], hiddenIds: [], seenIds: [], windowStartTs };
  for (const key of CHANNELS) for (const m of byChannel[key]) {
    const id = key + ':' + m.ts;
    fetched.seenIds.push(id);
    if (isHidden(m)) { fetched.hiddenIds.push(id); continue; }
    const p = await publicPost(m, key, users, cfg, fetchImpl);
    if (p) fetched.posts.push(p);
  }

  const result = merge(archive, fetched, { nowMs, graceHours: cfg.graceHours, sinceTs: cfg.sinceTs });
  const posts = result.archive.posts;
  const page = replaceBlocks(pageBefore, {
    read: renderCards(posts.filter(p => p.channel === 'read')),
    wrote: renderCards(posts.filter(p => p.channel === 'wrote'))
  });
  const archiveOut = JSON.stringify(result.archive, null, 2) + '\n';

  const beforeIds = new Set((archive.posts || []).map(p => p.id)), afterIds = new Set(posts.map(p => p.id));
  const writeArchive = archiveOut !== archiveText, writePage = page !== pageBefore;
  if (writeArchive) fs.writeFileSync(archivePath, archiveOut);
  if (writePage) fs.writeFileSync(pagePath, page);
  return {
    changed: writeArchive || writePage,
    published: [...afterIds].filter(id => !beforeIds.has(id)).length,
    removed: [...beforeIds].filter(id => !afterIds.has(id)).length
  };
}

module.exports = { run, sinceToTs };

if (require.main === module) {
  run({ root: path.resolve(__dirname, '../..'), token: process.env.SLACK_BOT_TOKEN, nowMs: Date.now(),
    fetchImpl: fetch, sleep: ms => new Promise(r => setTimeout(r, ms)) })
    .then(r => console.log('Reading & Writing sync: ' + (r.changed ? 'updated' : 'no changes') + ' (' + r.published + ' new, ' + r.removed + ' removed)'))
    .catch(e => { console.error('Reading & Writing sync failed: ' + e.message); process.exit(1); });
}
