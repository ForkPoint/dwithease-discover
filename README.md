# DWithEase Discover

DWithEase Discover is the DWithEase news engine for ecommerce and Salesforce B2C Commerce (SFCC) updates. It brings commerce news, technical articles, release notes, and useful tools into one light public page.

## Public links

- [Discover](https://discover.dwithease.com/)
- [Live feed](https://discover.dwithease.com/feed-live.json): the last 60 days, read by the extension
- [Archive feed](https://discover.dwithease.com/feed-archive.json): every published item, shown on the Discover site
- [Development feed](https://discover.dwithease.com/feed-dev.json)
- [RSS 2.0 feed](https://discover.dwithease.com/rss.xml)
- [Atom 1.0 feed](https://discover.dwithease.com/atom.xml)
- [Interactive API reference](https://discover.dwithease.com/schema.html)
- [JSON Schema](https://discover.dwithease.com/feed.schema.json)
- [OpenAPI document](https://discover.dwithease.com/openapi.json)
- [Source registry](https://discover.dwithease.com/sources.json)
- [DWithEase](https://dwithease.com/)

## Editorial sources

See [SOURCES.md](SOURCES.md) for the full source list and curation rules.

## Feed format

Both public endpoints use the current JSON format:

```json
{
  "locale": "en",
  "updatedAt": "2026-09-01T12:00:00Z",
  "items": []
}
```

Each item has a stable slug ID, a type, an HTTPS URL, source details, a publication date, tags, and a CTA. Editorial items use `article` or `news`. Promotions also include a dated campaign and one or more placements.

`source.icon` is an optional HTTPS URL for the source logo. Curation and promotion add
this URL from `sources.json`, so consumers can render icons from the feed alone. Older
feeds without this field remain valid. Unknown sources use the publisher's fallback SVG.

The development feed contains the curation corpus. The live feed remains empty until that corpus is approved. Validate both files before publication:

```sh
npm run validate:feed -- feed-live.json feed-dev.json
```

### Publishing schedule

`feed-dev.json` acts as the publish queue. Every weekday at 08:00 UTC, the `Publish queued feed items` workflow moves the 3 oldest unpublished editorial items to `feed-archive.json`, rebuilds `feed-live.json` from the archive's last 60 days, regenerates `rss.xml` and `atom.xml` from the archive, commits to `main`, and deploys the site. That is about 15 items a week, which clears the backlog before queued items pass the 60-day limit. On days with nothing to publish, the run still drops items that have aged out of `feed-live.json`.

`feed-archive.json` is the record of everything published, so an item that ages out of `feed-live.json` is never published again. The Discover site shows the archive by default. Add `?feed=live` to see what the extension receives, or `?feed=dev` to see the queue.

If the push fails because `main` moved, the job rebuilds the batch from the newest `main` and tries again, up to 3 times. When any scheduled job (harvest, publish, or deploy) fails, it opens an `Automation failed: <workflow>` issue, or comments on the open one.

The harvest jobs rebuild their bot branch from `main` on every run and carry over candidates from an unmerged PR. The RSS harvest adds at most 3 new candidates per run and pauses while 15 wait for review, so the review PR grows gradually. A source that returns an error or no entries fails the run after the PR is updated.

Stable PWA Kit releases and Storefront Next `x.y.0` releases skip review: the RSS harvest job queues them in `feed-dev.json` on `main`. Every weekday at 07:00 UTC, the `Curation reminder` workflow opens a `Curation needed` issue when candidates or bot PRs have waited longer than 3 days, or when the publish queue is empty. It closes the issue when the backlog is clear.

The extension keeps at most 20 Discover items and hides items whose `publishedAt` is older than 60 days. A delayed article still shows as unread, but an article older than 60 days never appears. `npm run curate -- --accept` warns when an article is older than 46 days.

The workflow publishes 3 items per run. Set the `FEED_PUBLISH_LIMIT` repository variable to change this. To publish one batch locally:

```sh
npm run promote:feed -- --limit 1
```

## UX authoring guidance

Use the preferred length when possible. The raw maximum counts the original JSON string before trimming.

| Field | Preferred length | Raw maximum |
| --- | ---: | ---: |
| Title | 70 characters | 120 characters |
| Summary | 150 characters | 280 characters |
| CTA label | 24 characters | 32 characters |
| Image alt text | 100 characters | 160 characters |

The page does not clamp text. Write complete copy that fits within these limits.
