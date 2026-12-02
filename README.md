# UChicago Effective Altruism — static site

A dependency-free static clone of [uchicagoea.org](https://uchicagoea.org) (originally
built on Squarespace), rebuilt as plain HTML/CSS/JS with all images stored locally.

## Run it

```sh
python3 -m http.server 8734
# then open http://localhost:8734
```

Any static file server works; there is no build step.

## Structure

```
index.html                      Home
about-us/index.html             About Us → UChicago EA (leadership)
about-ea/index.html             About Us → Effective Altruism
intro-fellowship/index.html     Programs → Intro Fellowship
impact-research-groups/index.html
longtermist-reading-group/index.html
contact-us/index.html           Contact (embedded Airtable form)
css/styles.css                  Single shared stylesheet (theme + layout)
js/main.js                      Mobile nav toggle + alumni carousel arrows
assets/images/                  All site images (downloaded from the live site)
assets/favicon.ico
```

## Notes

- **Theme**: colors and type were measured from the live site — accent
  `hsl(189 82% 31%)`, dark accent `hsl(196 58% 25%)`, light accent
  `hsl(184 100% 80%)`; Raleway headings, Merriweather body, Inter Tight buttons.
  Section color schemes mirror Squarespace's themes via the `theme-*` classes
  in `css/styles.css`.
- **Fonts** load from Google Fonts (the only external asset besides the two
  embeds below).
- **Embeds**: the contact form is the live Airtable form
  (`airtable.com/embed/shrmD16AfIWEnvJln`); the About EA page embeds the same
  YouTube video as the original.
- Pages are plain hand-editable HTML — edit content directly in each
  `index.html`.

## Dormant links (not published on the site)

Removed from the site because the club does not actively check them;
kept here in case they come back:

- Slack invite: https://uchicago-ea.slack.com/join/shared_invite/zt-vnp07uq8-zHu8N4hCVEWGdpr_CpUCvg#/shared-invite/email
- Instagram: https://www.instagram.com/uchicago.ea/
- Old Airtable contact form (was embedded on the contact page): https://airtable.com/embed/shrmD16AfIWEnvJln

## Website editor (uchicagoea.org/edit/)

A board-only, in-browser editor for quick text edits. Behind the same
password gate as the board page; publishing additionally requires each
editor's own GitHub personal access token (classic, repo scope) for an
account with collaborator access, stored only in their browser. Saves
commit straight to main, which deploys the site. Source lives in
`board-src/edit.html` (gitignored) and is encrypted by the same script
as the board page.

## Board page (uchicagoea.org/board/)

A password-protected page for board members. The published file
(`board/index.html`) contains only AES-256-GCM-encrypted content; it is
unlocked in the browser with the shared board password. The page is not
linked from the site, not in the sitemap, and marked noindex.

- The plaintext source lives in `board-src/board.html` (gitignored, local
  only). The current content can always be recovered by unlocking the
  live page in a browser.
- To edit the page: update `board-src/board.html`, then run
  `python3 tools/encrypt_board_page.py` (it prompts for the password)
  and commit the regenerated `board/index.html`.
- To change the password: run the same script with the new password.
  Anyone with the old password can still read OLD versions from git
  history, so rotate after removing someone's access and don't treat
  the page as a vault; it is for links and low-stakes notes.

## Reading & Writing page (from Slack)

[uchicagoea.org/reading-writing/](https://uchicagoea.org/reading-writing/)
fills itself from the Slack channels **#stuff-you-read** and
**#stuff-you-wrote**. Nobody needs to touch the page for it to stay alive.

- **What goes up.** Top-level posts made on or after the launch date
  (`since` in `tools/slack-posts/config.json`). In #stuff-you-read a post
  needs a link. In #stuff-you-wrote it needs a link, or at least 40 words
  of its own text. The poster's own words become the caption; the byline
  is first name and last initial. Uploaded files, thread replies and
  join messages are skipped. Google Docs that a logged-out visitor cannot
  open are skipped (make the doc public and it comes in on the next run).
- **The 24-hour wait.** A post appears once it is a day old, so there is
  a day to change your mind.
- **Hiding a post.** React with 🔒 (`:lock:`). Within the first day, the
  post never reaches the website. After that, the next hourly run takes
  it off the page and out of the data file, **but the old copy stays in
  the repo's git history** (the repo is public). Removing the 🔒 brings
  it back. Deleting the message in Slack also takes it off the page.
- **Posts older than 90 days.** Slack's free plan stops showing them, so
  the site keeps its copy and 🔒 no longer reaches them. To remove one by
  hand: delete its entry from `assets/data/reading-writing.json` (and its
  card from `reading-writing/index.html`, or let the next run redraw the
  page), then commit. Or ask Claude.
- **How it runs.** `.github/workflows/reading-writing.yml` runs hourly
  (and from Actions > "Reading & Writing sync" > Run workflow). It runs
  `node tools/slack-posts/sync.js`, which reads Slack through the
  "UChicago EA website" Slack app (`tools/slack-posts/slack-app-manifest.yml`,
  read-only), and commits only when something changed. If Slack fails, the
  run fails (the repo owner gets GitHub's email) and the page stays as it
  was. Scheduled runs only fire from the repo's default branch, which
  must be `main`.
- **Don't edit the cards in /edit/.** The cards sit between
  `<!-- slack:read:start -->` / `end` (and the same for `wrote`) and are
  redrawn every run. The heading and intro around them are fine to edit.
- **Pausing it.** GitHub > Actions > "Reading & Writing sync" > ⋯ >
  Disable workflow.
- **If GitHub emails that the workflow was disabled.** GitHub switches
  off scheduled workflows in public repos after 60 days with no activity.
  The job re-enables itself once a day to prevent that; if the email
  comes anyway, open Actions > "Reading & Writing sync" and click
  "Enable workflow".
- **Rotating the token.** In the Slack app's settings (api.slack.com/apps
  > UChicago EA website > OAuth & Permissions), reinstall or revoke to get
  a new Bot User OAuth Token, then paste it into GitHub > Settings >
  Secrets and variables > Actions > `SLACK_BOT_TOKEN`. Never paste the
  token into a file, a chat, or a commit.
- Tests: `node --test "tools/slack-posts/test/*.test.js"`.
