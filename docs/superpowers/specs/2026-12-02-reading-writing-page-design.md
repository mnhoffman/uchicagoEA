# Reading & Writing page (from Slack): design

Status: for Madeleine's approval, 2026-12-02. Builder-checked once.

## Intent

A public page on uchicagoea.org that shows what club members are reading and
writing. It fills itself from two Slack channels, **#stuff-you-read** and
**#stuff-you-wrote**: anything posted there appears on the page.

- **Who reads it:** mostly prospective members, deciding whether this is a
  club where people think and share ideas.
- **Who feeds it:** current members, who engage only inside Slack. Nobody
  should have to visit or maintain the page for it to stay alive.
- **Not called** "creative outlet" or anything like it.

## Goals

- Every top-level post in either channel shows up on the page automatically,
  within about an hour.
- A link post shows as a card: the link's title, site, and preview image
  (from Slack's own link preview), with the poster's own words as the caption.
- Members can take a post down themselves, instantly and without asking
  anyone: a 🔒 reaction hides it.
- Posts survive Slack's free-plan limit (Slack only shows the last 90 days of
  messages): once the page has seen a post, the page keeps it.

## Non-goals

- **No comments**, on the page or pulled from Slack threads. Thread replies
  stay in Slack.
- No uploaded files (PDFs, Word docs, images uploaded into Slack). Members
  mostly post links; uploads are skipped.
- No approval step or curation workflow.
- No real-time updates.
- **No backlog.** Only posts made on or after the launch date appear; what
  is already in the channels stays in Slack (Madeleine, 2026-12-02).

## Anti-goals (a failure even if it technically works)

- A post someone hid, or never meant for strangers, stays on the page or in
  the current data file. (Old copies in the repo's git history are accepted;
  see "What Madeleine decided".)
- Prospective members hit locked doors: Google Docs that say "request
  access", broken images, empty cards.
- Personal details leak: emails, Slack user IDs, full names, phone numbers.
- The page looks dead or noisy: chatter like "this is great!" posted as if
  it were writing.
- The board has to remember to do something for the page to work.

## Constraints

- The site is static HTML on GitHub Pages, deployed from `main` of the public
  repo github.com/mnhoffman/uchicagoEA. There is no server. Everything in the
  repo, **including its history**, is public.
- The Slack workspace is on the free plan (90 days of visible history).
- Site conventions (see `CLAUDE.md`): editorial design system (Fraunces
  headings with teal `<em>` accent words, Nunito Sans body, cream page, wave
  crest behind interior page titles), one stylesheet `css/styles.css?v=N`
  (bump N on every page if CSS changes; currently v=9), **no em dashes**,
  buttons are 10px rounded squares.
- New pages: clone `reading-groups/index.html`, fix title, metas, canonical,
  active states. Add the link to the header `ed-nav` dropdown AND the mobile
  `sidebar` on **every** page, plus `sitemap.xml`.
- The board's no-code editor at `/edit/` rewrites whole files when it
  publishes. The generated part of this page must not be hand-edited there,
  and the sync must not break if someone edits the static parts around it.
- Free: GitHub Actions (public repo) and a free Slack app.

## Approaches considered

1. **Scheduled GitHub job writes the page (chosen).** An hourly GitHub
   Actions job reads both channels through a small Slack app, keeps an
   archive file in the repo, and writes the post cards straight into the
   page. Fits the static site, costs nothing, the archive beats the 90-day
   limit, the page loads instantly and search engines see the posts. Costs:
   up to an hour's delay, and an automated commit whenever something changes.
2. **Apps Script fetches live.** A club-Gmail script asks Slack for posts on
   each page view and archives in a spreadsheet. Closer to real time, but
   every visit waits on the script, and the public site depends on a script
   and a spreadsheet.
3. **Slack pushes each post as it happens.** Needs an always-on server to
   receive events; the site has none. Overkill.

Madeleine picked 1.

## What Madeleine decided

- **Everything goes up automatically.** No approval.
- **🔒 hides a post.** (Builder's call below: whose 🔒 counts.)
- **No comments.** When someone posts a link with their own text, that text
  is the caption.
- Audience: prospective members see it; current members engage in Slack.
- **Late hides only remove a post from the page and current files.** A post
  hidden or deleted after it went public stays in the repo's git history; that
  is accepted (once public, copies exist elsewhere anyway). The README and the
  channel descriptions say so plainly. No encryption or history rewriting.
- **Launch-day cutoff, no backlog.** A `since` date in the workflow config;
  messages older than it are never published.
- **Both channels are public.** Madeleine is a Slack workspace admin and can
  install the app, so the build can be tested end to end against real Slack.

## Design

### Slack side (one-time setup, by Madeleine as workspace admin)

- Create a Slack app ("UChicago EA website") from a manifest committed to the
  repo, with bot scopes: `channels:history`, `channels:read`, `users:read`,
  `reactions:read`. Install it to the workspace and invite the bot to both
  channels (they are assumed to be public channels).
- Store the bot token as the GitHub repo secret `SLACK_BOT_TOKEN`. Channel IDs
  go in the workflow file (not secret).
- Update each channel's description: "From <launch date>, posts here appear on
  uchicagoea.org/reading-writing/ after a day. React with 🔒 to keep one off
  the website." And an announcement post in each channel at launch.
- README gets a short section: what the page does, how to hide a post (and
  that a hide after the first day leaves the old copy in git history), how to
  remove one by hand, how to rotate the token, how to pause the job.

### The sync job

- GitHub Actions workflow on a schedule (hourly) plus a manual "Run workflow"
  button. Runs a dependency-free Node script in `tools/`.
- Reads top-level messages from both channels (no thread replies, no join or
  bot messages), with their reactions, edits, and Slack's link previews.
- **Rules for what appears:**
  - Hidden if any 🔒 (`:lock:`) reaction is on it. Removing the 🔒 brings it
    back at the next sync, while Slack still shows the message.
  - Deleted in Slack: removed from the page. Edited in Slack: the page
    updates.
  - #stuff-you-read: only posts containing a link.
  - #stuff-you-wrote: posts with a link, or text-only posts long enough to be
    writing (builder's call on the threshold, aiming to skip chatter).
  - Google Docs/Drive links: fetched once as a logged-out visitor; if the doc
    is not public, that link is dropped (the post is skipped if it was the
    only link). Re-checked on later syncs, so making the doc public brings it
    in.
  - Uploaded files are ignored.
- **Caption:** the poster's text with the URL itself removed, Slack
  formatting turned into plain text or simple HTML, user and channel
  mentions turned into names or removed. Escaped safely (no raw HTML from
  Slack ever reaches the page).
- **Byline:** first name and last initial from the Slack profile, plus the
  date. No emails, Slack IDs, or photos.
- **Grace period:** a new post is published only once it is 24 hours old, so
  a 🔒 or a delete in the first day leaves no trace in the public repo.
  (Builder may tune; see open questions.)
- **Archive:** a JSON file in the repo holds every published post (id from
  Slack's timestamp, channel, byline, caption, link, preview title, site,
  description, image URL, date). Hidden or deleted posts are **removed** from
  the file, not flagged. The job commits only when the page or archive
  actually changed, with an automated commit message, and pushes to `main`.
- Messages older than the launch `since` date are ignored entirely.
- Posts older than 90 days that Slack no longer shows are kept as they are;
  hiding or deleting those has to be done by hand (README explains: delete
  the entry from the JSON, commit; or ask Claude).
- Failure behaviour: if Slack or the token fails, the job fails loudly (the
  repo owner gets GitHub's email) and the page stays as it was. A transient
  Pages deploy failure is retried by the next run's push or an empty commit
  (as in `CLAUDE.md`).

### The page

- URL `/reading-writing/`. Title "What we're *reading* and *writing*" (teal
  accent words). Cloned from `reading-groups/index.html`, with the wave crest
  hero and a one-line intro along the lines of "Things club members have been
  reading, and things they've written, shared in our Slack."
- Two sections, **Read** and **Wrote**, newest first. Simple cards: preview
  image (if any), title linking out (new tab, `rel="noopener"`), site name,
  caption, byline and date.
- The generated cards sit between two marker comments in the page; the sync
  replaces only what is between them.
- Empty state for a section with no posts yet.

## Left to the builder

- Nav placement and label (suggested: under About Us, "Reading & Writing").
- Whose 🔒 counts (suggested: anyone's, since the channels are members only).
- Text-only threshold for #stuff-you-wrote; how many posts the page shows
  (all, or newest N with the rest in the archive); card layout details.
- Whether to read previews from Slack or fetch Open Graph data directly when
  Slack has none.
- Exact schedule minute, file names, script structure, tests.

## Calls I made (Claude) for Madeleine to check

- 24-hour grace period before a post goes public (privacy over freshness).
- Private Google Docs are skipped rather than shown locked.
- Hidden posts are deleted from the archive, not flagged.
- First name and last initial as the byline.
- Text-only posts in #stuff-you-read are skipped (only links count there).
