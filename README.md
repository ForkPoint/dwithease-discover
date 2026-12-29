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

All three JSON feeds use the same format.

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

Validate the development feed, published archive and live window together.

```sh
npm run validate:feed -- feed-live.json feed-archive.json feed-dev.json
```

### Publishing schedule

Every weekday at 08:00 UTC the publisher selects up to three approved items from `feed-dev.json`. Breaking changes go first, followed by releases, current news and guides. Within each group, SFCC coverage takes precedence. Releases and news run newest first, guides oldest first.

When other eligible stories are waiting, at most one `framework-updates` item can publish that day. If only framework updates qualify, they can fill the batch. The next run ranks deferred updates again.

When a source mixes announcements and guides, use `npm run curate -- --accept <id> --type news` for time-sensitive stories or `--type article` for evergreen guides. The interactive edit step also lets you change the type. Accepting without an override preserves the candidate's editorial type.

News older than 14 days waits for editorial review. Run `npm run promote:feed -- --list` to see the order and holds. After review, `npm run promote:feed -- --item <id>` explicitly publishes one item locally, including held news. To retire a queued story, remove its unpublished entry from `feed-dev.json` and record its URL in `rejected-candidates.json`.

The workflow updates `feed-archive.json`, rebuilds `feed-live.json` from the last 60 days, generates RSS and Atom from the full archive and deploys the site. Pages checks both XML files against the archive before uploading. Quiet days still age items out of the live feed. Scheduled retries skip publication if the archive was already updated that UTC day.

`feed-archive.json` is the record of everything published, so an item that ages out of `feed-live.json` is never published again. The Discover site shows the archive by default. Add `?feed=live` to see what the extension receives, or `?feed=dev` to see the queue.

If the push fails because `main` moved, the job rebuilds the batch from the newest `main` and tries again, up to 3 times. When any scheduled job (harvest, publish, or deploy) fails, it opens an `Automation failed: <workflow>` issue, or comments on the open one.

The harvest jobs rebuild their bot branch from `main` on every run and carry over candidates from an unmerged PR. The RSS harvest adds at most 3 new candidates per run and pauses while 15 wait for review, so the review PR grows gradually. A source that returns an error or no entries fails the run after the PR is updated.

The RSS harvest job queues stable PWA Kit releases and Storefront Next `x.y.0` releases directly in `feed-dev.json` on `main`. Every weekday at 07:00 UTC, the `Curation reminder` workflow checks for an empty queue, held news, and items waiting at least three days. It measures each RSS candidate from its own `harvestedAt` timestamp, even when the review PR is much older. Other bot PRs use their creation date. The workflow closes the reminder when the backlog clears.

The extension keeps at most 20 Discover items and hides items whose `publishedAt` is older than 60 days. A delayed article still shows as unread, but an article older than 60 days never appears. `npm run curate -- --accept` warns when an article is older than 46 days.

Set `FEED_PUBLISH_LIMIT` to 1 or 2 to reduce the default batch. Preview a batch locally with the following command.

```sh
npm run promote:feed -- --dry-run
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
