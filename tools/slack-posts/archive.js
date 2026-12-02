/**
 * Merge what Slack returned this run into the published archive. Pure.
 *
 * Rules (see the design doc):
 * - a post goes public only once it is graceHours old, and only if it is on or after `since`;
 * - a 🔒 post (hiddenIds) is removed, never flagged;
 * - an archived post Slack could still show us (ts >= windowStartTs, or seen this run) that is not
 *   among this run's publishable posts was deleted, hidden, or stopped qualifying: removed;
 * - an archived post older than Slack's window is kept as it is;
 * - otherwise this run's copy wins (edits flow through).
 */
'use strict';

const num = ts => Number(ts);
const newestFirst = (a, b) => num(b.ts) - num(a.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function merge(archive, fetched, opts) {
  const before = (archive && archive.posts) || [];
  const hidden = new Set(fetched.hiddenIds || []);
  const seen = new Set(fetched.seenIds || []);
  const windowStart = num(fetched.windowStartTs);
  const since = num(opts.sinceTs);
  const ripeBefore = opts.nowMs / 1000 - opts.graceHours * 3600;

  const publishable = new Map();
  for (const p of fetched.posts || []) {
    if (hidden.has(p.id)) continue;
    if (num(p.ts) < since || num(p.ts) > ripeBefore) continue;
    publishable.set(p.id, p);
  }

  const out = new Map();
  for (const p of before) {
    if (hidden.has(p.id)) continue;
    const visibleToSlack = num(p.ts) >= windowStart || seen.has(p.id);
    if (visibleToSlack && !publishable.has(p.id)) continue;
    out.set(p.id, p);
  }
  for (const [id, p] of publishable) out.set(id, p);

  const posts = [...out.values()].sort(newestFirst);
  return { archive: { posts }, changed: JSON.stringify(posts) !== JSON.stringify(before) };
}

module.exports = { merge };
