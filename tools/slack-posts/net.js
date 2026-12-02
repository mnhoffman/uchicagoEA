/**
 * The only parts that talk to the network: Slack's Web API and a logged-out
 * look at Google Docs links. `fetchImpl` and `sleep` are injected for tests.
 */
'use strict';

const API = 'https://slack.com/api/';
const TRIES = 3;

async function slack(method, params, token, fetchImpl, sleep) {
  const url = new URL(API + method);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  for (let attempt = 1; ; attempt++) {
    const res = await fetchImpl(url.toString(), { headers: { Authorization: 'Bearer ' + token } });
    let wait = 0;
    if (res.status === 429) {
      wait = (Number(res.headers.get('Retry-After')) || 1) * 1000;
    } else {
      if (!res.ok) throw new Error('Slack ' + method + ' failed: HTTP ' + res.status);
      const body = await res.json();
      if (body.ok) return body;
      if (body.error !== 'ratelimited') throw new Error('Slack ' + method + ' failed: ' + body.error);
      wait = 1000 * attempt;
    }
    if (attempt >= TRIES) throw new Error('Slack ' + method + ' failed: rate limited ' + TRIES + ' times');
    await sleep(Math.max(wait, 1000));
  }
}

/** Every top-level message since oldestTs (thread replies dropped). */
async function history(token, channelId, oldestTs, fetchImpl, sleep) {
  const out = [];
  let cursor = '';
  do {
    const body = await slack('conversations.history', { channel: channelId, oldest: oldestTs, limit: 200, cursor }, token, fetchImpl, sleep);
    for (const m of body.messages || []) if (!m.thread_ts || m.thread_ts === m.ts) out.push(m);
    cursor = (body.response_metadata && body.response_metadata.next_cursor) || '';
  } while (cursor);
  return out;
}

/** {id: user} for each unique id, one users.info call each. */
async function usersInfo(token, ids, fetchImpl, sleep) {
  const users = {};
  for (const id of new Set(ids.filter(Boolean))) {
    try {
      users[id] = (await slack('users.info', { user: id }, token, fetchImpl, sleep)).user;
    } catch (e) {
      if (!/: (user_not_found|user_not_visible)$/.test(e.message)) throw e;   // say, an external mention: no name
    }
  }
  return users;
}

function isGoogleDocUrl(url) {
  try { return /^(docs|drive)\.google\.com$/i.test(new URL(url).hostname); } catch (e) { return false; }
}

/**
 * Would a logged-out visitor see this doc? Follows up to 5 redirects by hand.
 * Not public: a hop to accounts.google.com, too many hops, or a final 4xx.
 * Throws on 5xx, 429, a hop to google.com/sorry, or a network error (unknown is not the same as private).
 */
async function isPublicGoogleDoc(url, fetchImpl) {
  let current = url;
  for (let hop = 0; hop <= 5; hop++) {
    const u = new URL(current);
    if (u.hostname.toLowerCase() === 'accounts.google.com') return false;
    if (/(^|\.)google\.com$/i.test(u.hostname) && u.pathname.startsWith('/sorry')) throw new Error('Google Doc check failed: rate limited (google.com/sorry) for ' + url);
    const res = await fetchImpl(current, { redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('Location')) {
      current = new URL(res.headers.get('Location'), current).toString();
      continue;
    }
    if (res.status >= 500 || res.status === 429) throw new Error('Google Doc check failed: HTTP ' + res.status + ' for ' + url);
    return res.status === 200;
  }
  return false;
}

module.exports = { history, usersInfo, isPublicGoogleDoc, isGoogleDocUrl };
