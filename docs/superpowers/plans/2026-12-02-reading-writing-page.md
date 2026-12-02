# Reading & Writing page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public page, uchicagoea.org/reading-writing/, that fills itself every hour from the #stuff-you-read and #stuff-you-wrote Slack channels.

**Architecture:** An hourly GitHub Actions job runs a dependency-free Node script. The script reads both channels through a Slack bot token, merges what it finds into a JSON archive in the repo (applying the publish rules), renders the post cards between marker comments in `reading-writing/index.html`, and commits and pushes to `main` only when something changed. GitHub Pages deploys as usual.

**Tech Stack:** Node 20 on the Actions runner (built-in `fetch`, `node:test`, no npm dependencies); Slack Web API; GitHub Actions; the existing static HTML and CSS.

**Spec:** `docs/superpowers/specs/2026-12-02-reading-writing-page-design.md`

## Global Constraints

- No npm dependencies. Node built-ins only. Locally Node 24; on Actions `actions/setup-node` with `node-version: 20`.
- No em dashes anywhere (copy, comments in HTML, commit messages for the page).
- Design system per `CLAUDE.md`: Fraunces headings with bold teal `<em>` accent words, Nunito Sans body, cream background, wave crest behind the interior page title, buttons 10px rounded squares.
- CSS lives only in `css/styles.css`. If it changes, bump `styles.css?v=9` to `v=10` on **every** page.
- New page cloned from `reading-groups/index.html`; fix title, metas, canonical, active states.
- Nav link "Reading & Writing" goes under the **About Us** dropdown (after "The Broader Movement", before "Contact") in BOTH the header `ed-nav` and the mobile `sidebar` on all 13 nav pages, plus the new page itself, plus `board-src/edit.html` if it carries the nav (re-encrypt with `python3 tools/encrypt_board_page.py --password-file ../board-page-password.txt`). Add the URL to `sitemap.xml`.
- Privacy: published data carries no emails, no Slack user IDs, no photos, no phone numbers. Byline is first name plus last initial ("Alice C."); fallback "A member".
- Publish rules (from the spec, exact values): grace period **24 hours**; hide on any `:lock:` reaction; ignore messages before `since` (launch date); #stuff-you-read needs a link; #stuff-you-wrote needs a link or a text-only post of at least **40 words**; uploaded files ignored; non-public Google Docs/Drive links dropped.
- Work on branch `reading-writing-page`; nothing reaches `main` (which deploys) until Task 7.

## Review Focus

1. **Slack rate limits (HTTP 429 or `ratelimited`)**: the client waits `Retry-After` seconds and retries (up to 3 times); if it still fails, the run fails with nothing written. Test in Task 3.
2. **Non-article links**: a message whose only links are Slack-internal (`*.slack.com`), `mailto:`, or non-http(s) is treated as having no link. Test in Task 1.
3. **Hostile text**: `<script>`, quotes and `&` in captions or preview titles are escaped; a `javascript:` URL never becomes an `href`. Test in Task 4.
4. **Markers missing after an /edit/ save**: if the page lacks either marker pair, the sync throws and leaves the page untouched instead of appending or clobbering. Test in Task 4.
5. **Push race and Pages trigger**: the workflow does `git pull --rebase` before pushing (retry once), and Task 7 confirms that a push from the job actually starts a Pages deploy (fallback in Task 7).

---

## File Structure

- `tools/slack-posts/posts.js`: pure. One Slack message to one post (or null): filters, link choice, caption cleanup, byline.
- `tools/slack-posts/archive.js`: pure. Merges fetched posts into the archive under the publish rules.
- `tools/slack-posts/net.js`: Slack API client and Google Doc public check, both taking an injected `fetch`.
- `tools/slack-posts/render.js`: pure. Posts to card HTML; replaces the marker blocks in the page.
- `tools/slack-posts/sync.js`: CLI entry. Reads config, env, archive, page; wires the above; writes files.
- `tools/slack-posts/config.json`: `{ "since": "", "channels": { "read": "", "wrote": "" }, "graceHours": 24, "minWords": 40 }` (since and channel IDs filled at launch).
- `tools/slack-posts/slack-app-manifest.yml`: the Slack app definition.
- `tools/slack-posts/test/*.test.js`: `node --test tools/slack-posts/test/`.
- `assets/data/reading-writing.json`: the archive, `{ "posts": [] }` at start.
- `reading-writing/index.html`: the page.
- `.github/workflows/reading-writing.yml`: the hourly job.
- Modified: `css/styles.css`, all nav pages, `sitemap.xml`, `README.md`, `CLAUDE.md`.

### Shared shapes

```js
// Post (what the archive stores and the renderer reads)
{ id: "read:1733150000.123456",   // channel key + Slack ts
  channel: "read" | "wrote",
  ts: "1733150000.123456",
  date: "2026-12-02",              // America/Chicago
  byline: "Alice C.",
  caption: "plain text, may contain \n",
  link: null | { url, title, site, description, image } }   // image may be ""
```

---

### Task 1: One Slack message to one post

**Files:**
- Create: `tools/slack-posts/posts.js`
- Test: `tools/slack-posts/test/posts.test.js`

**Interfaces:**
- Produces: `toPost(msg, channelKey, users, opts) -> Post | null`, `byline(user) -> string`, `cleanCaption(text, users, linkUrl) -> string`, `isHidden(msg) -> boolean`, `pickLink(msg) -> {url, title, site, description, image} | null`. `users` is `{ U123: { real_name, profile: { first_name, last_name, real_name } } }`. `opts` is `{ minWords }`.

- [ ] **Step 1: Write the failing tests**

```js
test('read: link post becomes a card with Slack preview and own words as caption', () => {
  const msg = { ts: '1765000000.000100', user: 'U1', text: 'Great piece on moral weights <https://example.org/a|example.org/a>',
    attachments: [{ from_url: 'https://example.org/a', title: 'Moral Weights', service_name: 'Example', text: 'Desc', image_url: 'https://example.org/i.png' }] };
  const p = toPost(msg, 'read', { U1: { profile: { first_name: 'Alice', last_name: 'Cai' } } }, { minWords: 40 });
  assert.deepStrictEqual(p.link, { url: 'https://example.org/a', title: 'Moral Weights', site: 'Example', description: 'Desc', image: 'https://example.org/i.png' });
  assert.strictEqual(p.caption, 'Great piece on moral weights');
  assert.strictEqual(p.byline, 'Alice C.');
  assert.strictEqual(p.id, 'read:1765000000.000100');
  assert.strictEqual(p.date, '2025-12-05');   // 05:46 UTC is still Dec 5 in Chicago
});
test('read: text without a link is skipped; wrote: 40+ words of text is kept, short chatter skipped', () => {});
test('skips joins, bot posts, thread broadcasts (any subtype) and upload-only messages', () => {});
test('Slack-internal, mailto and non-http links do not count as links', () => {});   // Review Focus 2
test('no preview: title and site fall back to the hostname', () => {});
test('caption: mentions become first names, channel refs #name, <!here> removed, &amp; &lt; &gt; decoded', () => {});
test('byline: first name + last initial; real_name fallback; "A member" when nothing', () => {});
test('isHidden: any lock reaction', () => {
  assert.strictEqual(isHidden({ reactions: [{ name: 'lock', count: 1 }] }), true);
  assert.strictEqual(isHidden({ reactions: [{ name: 'heart', count: 2 }] }), false);
});
```

Fill the bodies of the stub tests with concrete messages and `assert` calls for exactly the behavior in each name.

- [ ] **Step 2: Run, expect failure**

Run: `node --test tools/slack-posts/test/` . Expected: FAIL, `Cannot find module '../posts.js'`.

- [ ] **Step 3: Implement `posts.js`**

The first qualifying URL wins. URLs come from Slack's `<url>` / `<url|label>` tokens, matched to `attachments[].from_url` or `original_url` for the preview, using `title`, `service_name`, `text`, `image_url || thumb_url`. The caption removes every `<url...>` token, collapses whitespace per line, and trims. The date is `ts` seconds formatted in `America/Chicago` with `Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' })`. CommonJS `module.exports`.

- [ ] **Step 4: Run, expect pass**

Run: `node --test tools/slack-posts/test/` . Expected: all pass.

- [ ] **Step 5: Commit** `git add tools/slack-posts && git commit -m "Reading & Writing: Slack message to post"`

---

### Task 2: The archive merge (publish rules)

**Files:**
- Create: `tools/slack-posts/archive.js`
- Test: `tools/slack-posts/test/archive.test.js`

**Interfaces:**
- Consumes: Post shape; `isHidden` from Task 1 is applied by the caller, which passes hidden posts as `hiddenIds`.
- Produces: `merge(archive, fetched, opts) -> { archive, changed }`, where:
  - `archive` is `{ posts: Post[] }`;
  - `fetched` is `{ posts: Post[], hiddenIds: string[], seenIds: string[], windowStartTs: string }`. `seenIds` lists every top-level message id fetched, published or not;
  - `opts` is `{ nowMs, graceHours, sinceTs }`.

  Output posts are sorted newest first.

- [ ] **Step 1: Write the failing tests**

```js
test('a post younger than 24 hours is not published yet; at 24 hours it is', () => {});
test('messages before since are never published', () => {});
test('lock-hidden posts are removed from the archive (not flagged)', () => {});
test('an archived post inside the fetched window that Slack no longer returns (deleted) is removed', () => {});
test('an archived post older than the window (Slack 90-day limit) is kept as is', () => {});
test('an edited caption replaces the archived one; changed is false when nothing differs', () => {});
```

Each test builds a tiny archive and fetched set with explicit `ts` values relative to a fixed `nowMs`, and asserts the resulting ids and `changed`.

- [ ] **Step 2: Run, expect failure.** Run `node --test tools/slack-posts/test/` . Expected: `Cannot find module '../archive.js'`.
- [ ] **Step 3: Implement `merge`.** Compare `ts` as numbers. Removal by absence applies only to archived posts with `ts >= windowStartTs`. `changed` comes from a JSON comparison of the before and after post arrays.
- [ ] **Step 4: Run, expect pass.**
- [ ] **Step 5: Commit** `git commit -am "Reading & Writing: archive merge rules"` (add the new files first).

---

### Task 3: Slack client and Google Doc check

**Files:**
- Create: `tools/slack-posts/net.js`
- Test: `tools/slack-posts/test/net.test.js`

**Interfaces:**
- Produces:
  - `history(token, channelId, oldestTs, fetchImpl, sleep) -> Promise<Message[]>`. All pages of `conversations.history` (`limit=200`, `cursor`), top-level messages only.
  - `usersInfo(token, ids, fetchImpl, sleep) -> Promise<{[id]: user}>`. Calls `users.info` once per unique id.
  - `isPublicGoogleDoc(url, fetchImpl) -> Promise<boolean>`
  - `isGoogleDocUrl(url) -> boolean`. Matches `docs.google.com` and `drive.google.com`.

  `sleep(ms)` is injected so tests do not wait.

- [ ] **Step 1: Write the failing tests** (a fake `fetchImpl` returns canned `Response` objects)

```js
test('history follows next_cursor across pages and sends the bearer token', async () => {});
test('429 waits Retry-After and retries; ok:false ratelimited too; gives up after 3 tries with an error', async () => {});  // Review Focus 1
test('ok:false (for example not_in_channel, invalid_auth) throws with the Slack error name', async () => {});
test('Google Doc: 200 without a redirect to accounts.google.com is public; a redirect to accounts.google.com or 401/403 is not', async () => {});
```

- [ ] **Step 2: Run, expect failure.**
- [ ] **Step 3: Implement.**
  - Slack calls are `GET https://slack.com/api/<method>?...` with the header `Authorization: Bearer <token>`.
  - The Doc check uses `fetchImpl(url, { redirect: 'manual' })` and follows up to 5 redirects by hand. It is not public if any hop goes to `accounts.google.com`, or if the final status is not 200.
- [ ] **Step 4: Run, expect pass.**
- [ ] **Step 5: Commit.**

---

### Task 4: The page, the cards and the CSS

**Files:**
- Create: `tools/slack-posts/render.js`, `reading-writing/index.html`
- Modify: `css/styles.css` (append a `/* Reading & Writing */` block)
- Test: `tools/slack-posts/test/render.test.js`

**Interfaces:**
- Consumes: Post shape.
- Produces:
  - `renderCards(posts) -> string`
  - `replaceBlocks(pageHtml, { read: string, wrote: string }) -> string`. Throws `Error('markers missing: read')` or `('... wrote')`.
  - The markers are exactly `<!-- slack:read:start -->`, `<!-- slack:read:end -->`, `<!-- slack:wrote:start -->`, `<!-- slack:wrote:end -->`.

- [ ] **Step 1: Write the failing tests**

```js
test('card: image, title link (new tab, noopener), site, caption with line breaks, byline and date "Dec 2, 2026"', () => {});
test('text-only post renders caption without title or image', () => {});
test('escapes < > & " in every field; javascript: URLs are dropped (no href, no image)', () => {});   // Review Focus 3
test('empty list renders the empty state "Nothing here yet."', () => {});
test('replaceBlocks swaps only between markers and is idempotent; throws when a marker pair is missing', () => {});  // Review Focus 4
```

- [ ] **Step 2: Run, expect failure.**
- [ ] **Step 3: Implement `render.js`.** Card markup:
  - `<article class="rw-card">`
  - an optional `<a class="rw-card__media">`, holding `<img loading="lazy" alt="" onerror="this.parentNode.remove()">`
  - `<div class="rw-card__body">`, containing:
    - `h3.rw-card__title > a`
    - `p.rw-card__site`
    - `p.rw-card__caption` (with `\n` turned into `<br>`)
    - `p.rw-card__by` ("Alice C. · Dec 2, 2026")
- [ ] **Step 4: Build the page.**
  - Clone `reading-groups/index.html` into `reading-writing/index.html`. Set the title "Reading & Writing | UChicago Effective Altruism", the meta description, the canonical `https://uchicagoea.org/reading-writing/`, and the active state on About Us > Reading & Writing.
  - Hero: the wave crest with the h1 `What we're <em>reading</em> and <em>writing</em>`, and the intro "Things club members have been reading, and things they've written, shared in our Slack."
  - Two sections: `<h2>Read</h2>` and `<h2>Wrote</h2>`, each holding an empty marker pair with "Nothing here yet." between the markers.
  - Bump `styles.css?v=10` on this page and on every other page.
  - CSS: a responsive grid of `.rw-card`s (1 column on phones, 2 to 3 on desktop), using the existing card look.
- [ ] **Step 5: Run the tests; open the page locally with sample cards.**
  1. Render fixture posts into a scratch copy of the page.
  2. Start the site preview (`.claude/launch.json` in the parent folder, "site-preview", port 8124) and take screenshots at desktop and phone widths.
  3. Expected: matches the site's look, and nothing overflows.
- [ ] **Step 6: Commit.**

---

### Task 5: The sync command

**Files:**
- Create: `tools/slack-posts/sync.js`, `tools/slack-posts/config.json`, `assets/data/reading-writing.json` (`{ "posts": [] }`)
- Test: `tools/slack-posts/test/sync.test.js`

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `run({ root, token, nowMs, fetchImpl, sleep }) -> Promise<{ changed, published, removed }>`
  - CLI: `node tools/slack-posts/sync.js`. It reads `SLACK_BOT_TOKEN`, uses the repo root, and exits non-zero on any error after writing nothing.

- [ ] **Step 1: Write the failing tests** (temp dir with copies of the page, config and archive; fake fetch serving Slack JSON and Doc responses)

```js
test('end to end: publishes an old-enough link post, skips a locked one, a private Doc, a too-new one; writes page and archive', async () => {});
test('second run with the same Slack data changes nothing (no file writes)', async () => {});
test('a Slack error leaves page and archive byte-for-byte unchanged and rejects', async () => {});
test('empty since or channel IDs in config: rejects with "config: set since and channel IDs"', async () => {});
```

- [ ] **Step 2: Run, expect failure.**
- [ ] **Step 3: Implement `run`.**
  - `windowStartTs` is the later of `since` and now minus 89 days. Fetch both channels and collect the user ids.
  - Run `usersInfo`, then `toPost`, then the Doc check on Google links. Drop a non-public Doc link; if it was the only link, the post is null.
  - Run `merge`, then render and replace the blocks.
  - Write the two files only if `changed`. The archive is written with 2-space JSON and a trailing newline.
- [ ] **Step 4: Run, expect pass.**
- [ ] **Step 5: Commit.**

---

### Task 6: Workflow, Slack app, nav, sitemap, docs

**Files:**
- Create: `.github/workflows/reading-writing.yml`, `tools/slack-posts/slack-app-manifest.yml`
- Modify: the 13 nav pages and the new page (nav link), `board-src/edit.html` (then re-encrypt), `sitemap.xml`, `README.md`, `CLAUDE.md`

- [ ] **Step 1: The workflow**
  - Triggers: `schedule: - cron: "23 * * * *"` and `workflow_dispatch`. `permissions: contents: write`. `concurrency: reading-writing` (no overlap).
  - Steps:
    1. checkout
    2. setup-node 20
    3. `node --test tools/slack-posts/test/`
    4. `node tools/slack-posts/sync.js` with `SLACK_BOT_TOKEN: ${{ secrets.SLACK_BOT_TOKEN }}`
    5. If `git status --porcelain` shows changes: commit as `github-actions[bot]` with the message `Reading & Writing: sync from Slack (automated)`, then `git pull --rebase` and `git push`, retrying the pull and push once on failure.
  - If the token secret is unset, the job exits successfully with the notice "SLACK_BOT_TOKEN not set; skipping". This keeps the job quiet before launch.
- [ ] **Step 2: The manifest.**
  - Display name "UChicago EA website"; bot user only; no event subscriptions.
  - Bot scopes: `channels:history`, `channels:read`, `users:read`, `reactions:read`.
- [ ] **Step 3: The nav.**
  - Add `<a href="../reading-writing/">Reading & Writing</a>` (the root `index.html` uses `reading-writing/`) to the About Us dropdown and the mobile sidebar on every nav page.
  - Check: `grep -c 'reading-writing/' <page>` is 2 on each of the 13 pages and on `reading-writing/index.html`.
  - Update `board-src/edit.html` the same way if it contains the nav, then re-encrypt.
  - Add `<url><loc>https://uchicagoea.org/reading-writing/</loc></url>` to `sitemap.xml`.
- [ ] **Step 4: README section "Reading & Writing page (from Slack)"**. It explains:
  - what the page does, the 24-hour wait, and 🔒 to hide;
  - that a 🔒 after the first day removes a post from the page only, while the old copy stays in git history;
  - how to remove an old post by hand: delete its entry from `assets/data/reading-writing.json` and its card from the page, then commit (or ask Claude);
  - how to pause the job (Actions, disable the workflow) and how to rotate the token (Slack app settings, then the GitHub secret).

  In `CLAUDE.md`, add the page to the Nav line plus one line pointing to that README section.
- [ ] **Step 5: Run all tests; commit.**

---

### Task 7: Launch (with Madeleine)

Needs Madeleine as Slack admin and GitHub repo owner. Do each step with her, and check the result before the next one.

- [ ] **Step 1: Create the Slack app.** Go to api.slack.com/apps, choose "Create New App", then "From a manifest", and paste `tools/slack-posts/slack-app-manifest.yml`. Install it to the workspace and copy the Bot User OAuth Token (`xoxb-...`).
- [ ] **Step 2: Add the token to GitHub.** In the repo, open Settings, then Secrets and variables, then Actions, and add a new secret named `SLACK_BOT_TOKEN`. Never paste the token into chat or any file.
- [ ] **Step 3: Invite the bot to both channels.** In each channel, run `/invite @UChicago EA website`. Then copy the channel IDs (channel details, at the bottom) into `config.json`, and set `since` to today in `YYYY-MM-DD` format.
- [ ] **Step 4: Update the channel descriptions and post the announcement.** Description: "From <date>, posts here appear on uchicagoea.org/reading-writing/ after a day. React with 🔒 to keep one off the website."
- [ ] **Step 5: Merge `reading-writing-page` into `main` and push.**
  - Wait about 1 minute for Pages to deploy.
  - Fetch the live page with `?nc=<timestamp>` and grep for `<em>reading</em> and <em>writing</em>`. Also grep the nav for `reading-writing/` on 2 pages. Per `CLAUDE.md`, an HTTP 200 alone does not prove anything.
- [ ] **Step 5b: Make `main` the default branch.** GitHub only runs scheduled workflows, and only shows the "Run workflow" button, for workflows on the default branch, which is still the legacy `clone-uchicagoea-website`. In repo Settings > General > Default branch, switch to `main`. Expected: Actions lists "Reading & Writing sync" with a "Run workflow" button.
- [ ] **Step 6: First real run.**
  - Start the workflow with "Run workflow" in Actions. Expected: it succeeds, with no commit, since nothing is 24 hours old yet.
  - After a test post is a day old, the next hourly run commits it. Confirm that run also started a "pages build and deployment", then fetch the live page and find the post.
  - If pushes from the job do not start a Pages deploy, add a final step that calls `POST /repos/{owner}/{repo}/pages/builds` with the job's token, adding `pages: write` to the permissions. Then confirm again.
- [ ] **Step 7: Check the 🔒.** Add 🔒 to the test post. Expected: the next run removes it from the page and the archive.
- [ ] **Step 8: Check real message shapes.** In the first real run's log, look for Slack 429s, and compare a few real posts on the page against Slack (a link posted with an upload, a hyperlinked phrase, a URL with `&`).
