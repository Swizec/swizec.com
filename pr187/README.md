# Newsletter publishing evidence for PR #187

Current implementation commit: `908e0366bf99af4496860fb319eda4f1fef6d245`.

The newsletter URLs and browser preview were refreshed for article-relative assets. The unchanged code/Bluesky rendering examples and mocked Kit trace were first captured at `507fc64`.

The images and logs here were generated while validating [PR #187](https://github.com/Swizec/swizec.com/pull/187). They are review artifacts, separate from the implementation branch.

## Pictures

- `email-preview.png`: Chrome screenshot of the actual `renderNewsletter` output in a simple preview shell. Sample subscriber values replace Liquid only in the preview; images use local copies of the generated/real source assets. This is not a screenshot of Kit's editor or an email client.
- `code-unicode.png`: actual Shiki + Takumi output showing syntax colors, emoji, Japanese, Greek, Cyrillic, and Slovenian characters.
- `bluesky.png`: actual Takumi fallback output from a public engineering post already embedded in the blog. See `bluesky-evidence.json` for its source and provenance. Nested quoted posts are preserved.

## What was verified

| Check | Result | Evidence |
| --- | --- | --- |
| Newsletter tests | 83 passed | [Full output](newsletter-tests.txt) |
| Blog/RSS Markdown tests | 22 passed | [Full output](markdown-tests.txt) |
| SparkJoy tests with temporary Postgres | 9 passed | [Full output](sparkjoy-tests.txt) |
| Production build | Exit 0 | [Output excerpt](build-summary.txt) |
| Kit draft fields and pipeline order | Assertions passed with mock shell and HTTP dependencies | [Captured requests and order](kit-evidence.json) |
| Article-relative assets in production output | Original and generated PNGs copied byte-for-byte; filesystem routing precedes the catch-all | [Deployment smoke results](article-url-deploy.json) |
| Article-relative assets in the dev server | HTTP 200 and byte-identical content for PNG/PDF, including encoded filenames | [HTTP smoke results](article-url-smoke.json) |
| SparkJoy links and real YouTube thumbnail | Assertions passed against generated HTML | [Assertions](assertions.txt), [unsampled HTML](newsletter.html) |
| Bluesky public post rendering | Live read-only API data rendered and visually inspected | [Metadata](bluesky-evidence.json) |

The suites share some regression coverage; their counts are per command, not a total of unique tests. Kit draft creation and sending were not exercised against the live account. The live Kit check was read-only authentication/listing, and Twitter capture was checked against a real public post.

The local production build passed with warnings about six missing legacy WordPress assets. Hosted deployment status is tracked separately by the existing PR checks.

## Reproduce the visual fixture

With the implementation branch checked out and dependencies installed, download `fixture.md` and `render-preview.mjs` into the same directory, then run:

```sh
node /path/to/render-preview.mjs /path/to/swizec.com
```

This writes `newsletter.html` with the real Liquid tokens, `email-preview.html` with sample personalization, and generated image files. Open the self-contained `email-preview.html` in a browser. The preview deliberately uses a fixture combining the behaviors under review.

Run the validation commands from the implementation checkout:

```sh
pnpm test:newsletter
pnpm test:markdown
pnpm test:sparkjoy
pnpm build
```
