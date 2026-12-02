# The pages Google is shown

On 2026-12-02 Search Console showed 0 pages of shield.the-horizons-innovation.com in Google's index and 567 not
indexed, 409 of them "Crawled - currently not indexed". No manual action, no technical block: the home page's live
test says it can be indexed. Google crawls the host and decides not to keep it. The host holds about 1,000 pages,
most of them made by generators (prices by prefecture and price point, daily articles, labour rates by prefecture,
card pages), and pages on other subjects (agents, MCP, nursing care, English). horizonshield.dev and yakumo-corp.jp,
with fewer pages, are indexed.

So from 2026-12-03 Google is shown only the core: the pages in `core.json`, listed in `sitemap-google.xml`.

- Content pages outside the core carry `<meta name="googlebot" content="noindex">`. Their `robots` meta stays
  `index,follow`, so Bing (and ChatGPT search behind it), Copilot, Perplexity, Claude and the other crawlers see them
  as before. The page gate (`tools/pagecheck/validate.py` v1.5.0) allows exactly this and nothing wider: the bot is
  `googlebot`, the value is `noindex`, the page is a content page (qa, aeo, faq, blog, souba) and not in the core.
- robots.txt leaves out of Googlebot's crawl the directories whose pages generators rewrite (`/blog/`, `/roumu/`,
  `/hacker/c/`, `/verify-directory/`) and the pages of registered experiments that are not in the core: those pages
  are not edited while the experiments run. When an experiment is read, its pages move from robots.txt to the meta.
- `/yakumo/` and `/care/` (member pages) are not changed.

`sitemap-google.xml` is submitted in Search Console only. It is not in robots.txt, so Bing keeps reading the same
sitemaps as before.

## Commands

```
python3 tools/google_core/google_core.py build      # write sitemap-google.xml from core.json
python3 tools/google_core/google_core.py check      # what CI runs (.github/workflows/google-core.yml)
python3 tools/google_core/google_core.py selftest
```

`check` fails when a core page is missing, carries noindex, has a canonical to another URL, or is left out of
Googlebot's crawl, or when `sitemap-google.xml` does not list exactly the core pages. It also counts the pages outside
the core and names those Google can still index (a new page from a generator, for example); `--strict` fails on them.

## Changing the core

Add or remove the path in `core.json` (undecoded, as the URL path reads), take the googlebot meta off the page (or
put it on), run `build`, then `check`. Grow the core once Google starts to keep the pages it has: a few pages at a
time, the ones people and AI answers already use.
