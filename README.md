# swizec.com

The site and blog for swizec.com, built with [TimberJS](https://timberjs.com) (Vite + React Server Components) and lots of homegrown shenanigans. Deploys to Vercel.

## Everyday commands

```bash
pnpm dev        # dev server on :3000
pnpm build      # production build into .vercel/output
pnpm article    # after writing a post: fix images, index for related-articles,
                # render newsletter assets, refresh image manifest, commit/push,
                # then create a ConvertKit (Kit) draft with title + rendered HTML
pnpm images     # regenerate lib/image-manifest.json after adding/changing images
pnpm newsletter # render the latest article and create/reuse its Kit draft
pnpm newsletter:preview # render the latest article locally without creating a draft
```

`pnpm article` uses the blog post with the latest `published` date. To select a
specific post (or disambiguate two posts on the same date), run:

```bash
pnpm article "Publish my article" --article pages/blog/my-article/index.mdx
pnpm newsletter pages/blog/my-article/index.mdx
pnpm newsletter:preview pages/blog/my-article/index.mdx
```

`pnpm newsletter` runs just newsletter preparation and Kit draft creation. It
accepts the same optional article path as `pnpm newsletter:preview` and skips
image downloading, indexing, committing, and pushing. Any generated images and the
article's `newsletter-assets.json` still need to be committed and deployed
before their public image URLs work. Repeated runs reuse an existing broadcast
without overwriting edits in Kit.

Set `CONVERTKIT_APIKEY_V4` in `.env.local` (the same v4 key used by signup forms).
The script also reads `.env`, `.env.development`, and mode-specific local files;
existing shell environment variables take precedence. Kit uses your account's
email template **29838**, or `CONVERTKIT_EMAIL_TEMPLATE_ID` when set. Drafts are
private and unscheduled; review and send them in Kit.

The newsletter keeps `[name|Friend]` personalization and renders `[sparkjoy|slug]`
as clickable feedback links with subscriber attribution. Images link to the
article unless they already have a link; Twitter, YouTube, and Bluesky embeds
link to their source posts or videos. YouTube embeds use
YouTube's thumbnail; social embeds try techletter.app's screenshot Lambda.
That Lambda currently lacks Bluesky support, so Bluesky falls back to a
blog-hosted Takumi image of the public post, including attached media.
Fenced code and HTML code blocks use the blog's Shiki highlighting and Takumi
to create PNGs under the article's `img/newsletter/` directory. Body images and code PNGs are
listed in `newsletter-assets.json`, committed with the article, and copied by
the production build to article-relative URLs such as
`https://swizec.com/blog/my-article/img/photo.png` and
`https://swizec.com/blog/my-article/img/newsletter/code-<hash>.png`. Those
URLs become available when the production deployment finishes. Old code images
remain deployed so previously sent newsletters keep working.
Rendering emoji or CJK text may download Twemoji images or Google Fonts on the
first render; the resulting PNGs are cached locally and deployed with the post.

The command prints a local HTML preview in `.cache/newsletters/` and a Kit
broadcast link. As before, all preparation steps run even if an earlier one
fails. Image-download failures print a warning and continue with the existing
image URLs; they do not block publishing or draft creation. Other preparation
failures and recovery hints are reported before git is skipped.
If indexing, rendering, committing, or pushing fails, no draft
is created. If Kit fails after the push, rerun the same command: it finds an
existing broadcast by article URL without duplicating it or overwriting edits
made in Kit. On a feature branch it pushes that branch; the email's production
image URLs become available after the branch is merged and deployed.

Run `pnpm test:newsletter` for rendering, asset deployment, pipeline ordering,
and mocked Kit API tests. `pnpm test:markdown` covers blog/RSS rendering.

The MDX plugin exports each blog post's unique sources and citation order.
On desktop, the browser measures line positions when the layout changes.
The source list scrolls with the article and fades under the book banners.
Reduced-motion preferences disable the fade. The full list appears below the
newsletter signup on every screen size.

Internal source titles come from the content index. The sidebar and footer
share a server promise for title lookups, with bounded requests and an
in-memory cache. Only the title text waits for metadata. PDF references use
document metadata or a prominent heading on the first page, including local
`/pdfs/` links. PDF downloads are limited to 4 MiB and share the source lookup
deadline. Unavailable titles fall back to the authored link text. Builds do not
crawl external sources.
`pnpm test:markdown` also checks reference numbering and source-title resolution.

## Layout

- `pages/` — all content as MDX (blog posts, standalone pages, collections)
- `app/` — timber routes; `app/[...slug]/page.tsx` serves everything in `pages/`
- `components/`, `lib/` — site chrome and shared logic
- `mdx-plugins/` — remark plugins: URL embeds, responsive images, inline code highlighting
- `scripts/` — build steps (asset copying, image manifest) and ops runbooks
- `bin/` — bun scripts used by `pnpm article`
- `static/` — legacy assets served at their original URLs (`/wp-content/`, `/pdfs/`)

## Feeds

`/rss.xml` and `/categories/<slug>/rss.xml` carry the newest 50 published
items in full, with stable article IDs across feeds. The renderer shares
the article's Vite asset imports and replaces interactive embeds with links.
Use `pnpm test:markdown` to check this against the feed fixtures.

## Later posts that link here

Link to an earlier article anywhere in the new post's prose. The earlier post
automatically lists newer articles that cite it, newest first. Posts over ten
years old also highlight the latest citation near the byline. Compilation
extracts links without executing MDX or visiting their destinations. The
server resolves legacy redirects and hides future posts and duplicates.

## Link checks

Run `pnpm links` from the repository root. This checks static MDX links,
images, and redirects offline. It can't see links computed by components or
validate fragment IDs. New internal misses fail the check. The JSON report
also shows old missing targets in `scripts/known-missing-links.json`, scoped
to individual source files. Remove entries as their targets are restored.

The Check links workflow runs offline for PRs. On master, scheduled and
manual runs also check up to 50 external URLs in a rotating daily batch.
Download the `link-report` artifact or run
`pnpm --silent links --external --limit 50 --json` to reproduce a batch.
Only 404 and 410 count as missing. Confirm findings before editing a post.
These external checks never gate publishing or run during a site build.

## Archived references

Use `node scripts/find-snapshot.mjs URL YYYY-MM-DD` with a public URL and
an article's publication date. This only asks the Wayback availability index
for an existing capture. Inspect the result before adding it to
`lib/archived-links.ts`. For external sources, key it by citing article and
original URL so later citations can use different versions. Readers get a
dated link under References, plus [Robust Links](https://robustlinks.org/spec/)
attributes on the source links. No archive calls run at build or render time.

The separate `retiredPaths` list is for lost local pages and media only.
Remove an entry when restoring the original. The proxy uses a temporary
redirect and drops incoming query strings. Playback depends on Wayback.

## Social embeds

`pnpm article` tries to save text from Swizec's public X and Bluesky embeds
in `social-posts.json` beside each article. For an older post, run
`node scripts/archive-social-posts.mjs pages/blog/<slug>/index.mdx`.
Existing copies are kept. Quotes, replies and media aren't archived. Service
failures warn and let publication proceed. Saved embeds render their text and
original links without a server-side provider request. Browser widgets can
still upgrade them.

## Reading list

Add an entry to `readingSelections` in `lib/reading.ts` with a stable ID,
the destination, author and title, the citing essay's slug and a short quote
from that essay. Its publication date determines the order. The permalink
is `/reading#<id>`. The separate feed at `/reading/rss.xml` opens the originals
and keeps bookmarks out of the main feed.

## Sharing an essay

`pnpm share [pages/blog/<slug>/index.mdx]` prints a draft and a Bluesky
composer link. It uses the most recent article by default and sends nothing.
Review and post once the article is live.

Publish the essay, wait for its URL to work and share it. The next
`pnpm article` run automatically checks for earlier shares, including
Swizec's latest 100 public Bluesky feed items. It commits new links in
`pages/blog/syndication.json` with that essay. They appear as visible
`u-syndication` links when the next essay deploys.

An optional `pnpm syndication` refresh updates the local index between
essays. For older Bluesky shares use `pnpm syndication --pages 10`
(maximum 20 pages).

Both commands can also check X and LinkedIn. Enable each separately in your
local `.env.local` file. No credentials are needed to build or serve the site.

- Set `SYNDICATION_X_BEARER_TOKEN` to an X app bearer token to enable
  [paid search](https://docs.x.com/x-api/getting-started/pricing). Each
  refresh uses [full-archive search](https://docs.x.com/x-api/posts/search-all-posts)
  to check the 10 newest matches from the last 30 days. It looks for
  @Swizec posts linking to swizec.com and verifies the public author.
  Overlapping searches on different days can incur repeat charges.
- Set `SYNDICATION_LINKEDIN_ACCESS_TOKEN`, `LINKEDIN_PERSON_URN`
  (`urn:li:person:<id>`) and `LINKEDIN_VERSION` (supported `YYYYMM`) to
  check the latest 100 posts. LinkedIn restricts personal post reads to
  [approved apps with `r_member_social`](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api).

For a free offline backfill, unpack your [X archive](https://help.x.com/en/managing-your-account/how-to-download-your-x-archive)
or [LinkedIn export](https://www.linkedin.com/help/linkedin/answer/a1645616)
outside the repo. Use either option or both together.

```sh
pnpm syndication --x-archive /path/to/x/data --linkedin-csv /path/to/Shares.csv
git diff -- pages/blog/syndication.json
```

An import skips all network requests. Review the URLs before committing,
especially for X where the archive cannot confirm current visibility.
LinkedIn rows must say Public or Anyone. Ambiguous visibility such as
`MEMBER_NETWORK` and unexpanded short links can leave no matches.

A match links one article on its publication day or within the following
30 UTC days. This compares the share date to the article date, even when
importing an older archive. Only social permalinks go in the index. The index keeps
older matches, even for later deletions. Remove stale links there. A failed
provider emits a warning and leaves publishing and other providers running.

Add a `syndication` array of public post URLs to an essay's frontmatter to
override matches for those networks. X and Twitter count as the same
network. Use `syndication: []` to suppress them all.

## Private Webmention pilot

The receiver is off by default. To start measuring, set `POSTGRES_URL` for
the intended database and run `pnpm webmentions --setup` once. Deploy with
that database and `WEBMENTION_ENABLED=1` to advertise `/webmention` on
published articles. Unset the flag and redeploy to stop receiving.

Run `pnpm webmentions` against the same database to see active source/article
pairs verified in the last 30 days, distinct articles and source hosts.
An old article can receive new mentions. Old backlinks are only counted if
someone sends or resends a notification and the source still links here.
A 202 response means queued for verification. A removed link or a 410 on
recheck removes that pair. The report counts unique pairs, so retries
refresh the timestamp without inflating the count.

The database keeps the source hostname, a digest of its URL, the canonical
article URL and timestamps. The 30-day window filters the report and does
not delete older pairs. Request limits use hashed client keys in ten-minute
windows. There is no public mention list or outbound sender.

`pnpm test:webmentions` uses a disposable local cluster and requires
`initdb`, `postgres` and `psql` on PATH.
