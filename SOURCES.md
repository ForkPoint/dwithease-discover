# Discover feed sources

This file records the inputs for `feed-dev.json`.

`sources.json` maps each canonical source URL to checked-in SVG icons under `assets/sources/`: `icon` for light surfaces and `iconDark` for dark ones. Both are required, and only SVG images are accepted. The page shows `iconDark` when the Dark theme is chosen, or when the theme follows the system and the system is dark. `iconDark` may point to the same file as `icon` when the logo already has its own background or bright colours. Dark marks on a transparent background need a lighter `-dark.svg` copy, such as `retailpace-dark.svg`. Check each new icon on the dark card before adding it. A source without `iconDark` still gets a white tile in dark mode as a fallback. The page uses the local fallback icon when a feed source has no exact URL match. Every feed source and every harvested source needs an entry, so the registry can list harvested sources before their first item is published.

## Curation rules

- Fetch public HTML, RSS, or Atom with a normal HTTP request.
- Use small regular expressions to read titles, links, dates, and summaries.
- Keep up to 5 recent commerce items from each editorial source.
- Keep links to source pages. Do not copy full article text.
- Remove duplicate URLs and duplicate item IDs.
- Sort editorial items by `publishedAt`, newest first.
- Give SFCC practitioners first priority. Keep broader ecommerce stories when they help someone build or run a storefront.
- Use `framework-updates` for version announcements and release reviews covering B2C Commerce, PWA Kit, Storefront Next, Commerce SDKs, B2C CLI and Next.js. Keep setup guides, performance tips and migration tutorials under their product topics.
- Review the pending harvest PR alongside the unpublished queue in chat. Group recommendations by decision and show the source, age, title and relevance of each item. Apply approved picks and individual overrides.
- Summarize the practical impact in one sentence. Flag breaking changes with `breaking-change` and releases with `release-notes`. Use `news` for time-sensitive coverage so it returns to review after 14 days.
- Only stable PWA Kit and Storefront Next `x.y.0` releases skip review. When their notes lack a clear change description, give the project, version and official release link.
- The RSS harvester skips posts with missing or invalid dates and posts older than 60 days.
- Candidates arrive gradually. Each run adds at most 3 new review candidates, newest first and one source at a time, and adds none while 15 candidates already wait for review. Posts held back are picked up on a later run while they are still in their source's feed.
- Each review source has an `addedAt` date in `scripts/harvest-rss-sources.js`. The harvester skips posts published before it, so a new source does not flood review with its backlog. Set it to the day you add the source.
- `npm run curate -- --reject <id>` records the URL in `rejected-candidates.json`. The RSS harvester skips these URLs, so rejected items do not return.

## Editorial sources

| Source | Source URL | Method | Cycle result on 2026-09-01 |
| --- | --- | --- | --- |
| Salesforce News | https://www.salesforce.com/news/topics/commerce/ | RSS | Daily CI harvest from `/news/topics/commerce/feed/` as `news` items. The topic covers only commerce, so no term filter. The old `/stories/category/commerce/feed/` URL returned HTTP 404. |
| Salesforce Commerce Blog | https://www.salesforce.com/blog/category/ecommerce/ | HTML or RSS | Working. The commerce RSS feed also returned HTTP 200. Apply the SFCC term filter and skip `/small-business/` posts. |
| Salesforce Developers Blog | https://developer.salesforce.com/blogs/feed | RSS | Working. Apply the SFCC term filter (B2C Commerce, Commerce Cloud, SFRA, PWA Kit, storefront, eCDN, SCAPI, OCAPI, Managed Runtime). General Salesforce posts are out of scope. |
| PWA Kit Releases | https://api.github.com/repos/SalesforceCommerceCloud/pwa-kit/releases | GitHub Releases API | Working. The Atom feed lists only the 10 newest releases, which are nightly builds, so stable releases never appeared there. The harvester reads the Releases API, skips prereleases and nightly builds, and queues stable releases from the last 60 days straight into `feed-dev.json` without review. |
| Rhino Inquisitor | https://rhino-inquisitor.com/archive/ | RSS | Daily CI harvest from `/index.xml` (`/feed/` only redirects there). Every post covers SFCC, so no term filter. |
| Agentic Storefront | https://agenticstorefront.com/categories/agentic-commerce/ | RSS | Daily CI harvest from `/rss.xml`. Apply the SFCC term filter. The "agentic storefront" brand name does not count as a match. |
| ForkPoint | https://forkpoint.com/articles/ | RSS | Daily CI harvest from `/rss.xml`, which carries real publication dates. Apply the SFCC term filter. |
| Salesforce Ben | https://www.salesforceben.com/category/commerce/ | Manual | Blocked. On 2026-11-10 every page and feed returned HTTP 403 with a JavaScript browser check, so it cannot be harvested automatically. Add posts by hand. |
| Digital Commerce 360 | https://www.digitalcommerce360.com/topic/technology/ | RSS | Daily CI harvest from `/topic/technology/feed/` as `news` items. Apply the agentic commerce filter (agentic, Agentforce, AI agents, AI shopping, ChatGPT, Salesforce, and similar terms). It drops earnings, logistics, and general retail stories. |
| Storefront Next Releases | https://github.com/SalesforceCommerceCloud/storefront-next-template/releases | GitHub Releases API | Daily CI harvest. Keeps monthly `x.y.0` template releases, skips patch releases, and queues them straight into `feed-dev.json` without review, like PWA Kit. |
| Commerce SDK Isomorphic Releases | https://github.com/SalesforceCommerceCloud/commerce-sdk-isomorphic/releases | GitHub Releases API | Daily CI harvest for review. Keeps `x.y.0` releases only. |
| Commerce SDK Releases | https://github.com/SalesforceCommerceCloud/commerce-sdk/releases | GitHub Releases API | Daily CI harvest for review. Keeps `x.y.0` releases only. |
| B2C Developer Tooling Releases | https://github.com/SalesforceCommerceCloud/b2c-developer-tooling/releases | GitHub Releases API | Daily CI harvest for review. The repo tags every package, so keep only `@salesforce/b2c-cli@x.y.0` tags, titled `B2C CLI x.y.0`. The CLI ships a minor release about twice a week; see the newest-release rule below the table. |
| Universal Commerce Protocol Releases | https://github.com/Universal-Commerce-Protocol/ucp/releases | GitHub Releases API | Daily CI harvest for review. Spec releases, a few each year. No filter. |
| Practical Ecommerce | https://www.practicalecommerce.com/ | RSS | Daily CI harvest from `/feed`. Skip the weekly "New Ecommerce Tools" and monthly "Content Marketing Ideas" listings. Reject interviews and generic marketing posts during review. |
| Baymard Institute | https://baymard.com/blog | RSS | Daily CI harvest from `/blog/feed.xml`. Skip "... With Baymard" customer case studies, which advertise the service. |
| Payments Dive | https://www.paymentsdive.com/ | RSS | Daily CI harvest from `/feeds/news/` as `news` items. Apply the agentic commerce filter and skip sponsored posts under `/spons/`. |
| Google Search Central | https://developers.google.com/search/blog | RSS | Daily CI harvest from `/search/blog/feed.xml`. Keep AI search, crawling, CDN, structured data, and shopping posts; skip event and community news. |
| Constructor | https://constructor.com/blog | RSS | Daily CI harvest from `/blog/rss.xml`. Keep agentic commerce and storefront search posts; skip buyer's guides and per-vertical solution pages. The " \| Constructor" title suffix is removed. |
| PaymentsJournal | https://www.paymentsjournal.com/ | RSS | Daily CI harvest from `/feed/` as `news` items. The feed is mostly general banking news, so only titles about agentic commerce, AI or shopping agents, agent payments, or x402 pass. |
| Next.js | https://nextjs.org/blog | RSS | Daily CI harvest from `/feed.xml`. Keep `Next.js x.y` releases and posts about JavaScript size, navigation, performance, caching, rendering, or hydration; skip security notices. |
| Cloudflare | https://blog.cloudflare.com/ | RSS | Daily CI harvest from `/rss/`. Keep only titles about agents, bots, or crawling. |
| Search Engine Journal | https://www.searchenginejournal.com/ | RSS | Daily CI harvest from `/feed/`. Keep titles about structured data, shopping, ecommerce, retailers, merchants, product pages or feeds, and stores; skip events, webinars, and sponsored posts. The "via @sejournal" author suffix is removed. |
| Retail Technology Innovation Hub | https://retailtechinnovationhub.com/ | RSS | Daily CI harvest from `/home?format=rss` as `news` items. Keep titles about agent shopping or AI search; skip weekly roundups. |
| ChannelX | https://channelx.world/ | RSS | Daily CI harvest from `/feed/` as `news` items. Keep titles about agent shopping, AI orders, Alexa Shopping, or agent gateways. |
| Web Performance Calendar | https://calendar.perfplanet.com/ | RSS | Daily CI harvest from `/feed/`, unfiltered. It publishes one practitioner post a day in December only. |
| Smashing Magazine | https://www.smashingmagazine.com/ | RSS | Daily CI harvest from `/feed/`. Keep ecommerce, checkout, product page, performance, Core Web Vitals, cross-browser, and form posts; skip wallpapers and event announcements. |
| WebKit | https://webkit.org/blog/ | RSS | Daily CI harvest from `/feed/`. Keep "WebKit Features in Safari" releases and privacy, payment, passkey, autofill, tracking, and identity posts; skip Technology Preview release notes. |
| Retail Dive, Modern Retail | https://www.retaildive.com/, https://www.modernretail.co/ | Not harvested | Checked on 2026-12-03. Retail business news (earnings, brands) is off topic, and the SFCC term filter falsely matches most Retail Dive posts. |
| Retail TouchPoints, Retail Brew, eMarketer | — | Not harvested | Feeds returned HTTP 403 on 2026-12-03. |
| CXL, Ecommerce Times, Search Engine Land, Finextra | — | Not harvested | Feeds returned HTTP 403 on 2026-12-07. |
| PYMNTS, Internet Retailing, Ecommerce News EU, Nielsen Norman Group, Vercel | — | Not harvested | Checked on 2026-12-07. Mostly general finance, retail business, UX training, or vendor news. |
| Contentful | https://www.contentful.com/blog/ | Not harvested | Checked on 2026-12-18. Most feed items, including the Salesforce Commerce Cloud posts, have no `pubDate` and would be skipped. |
| Salesforce IdeaExchange | https://ideas.salesforce.com/s/insights | Browser | Daily CI harvest. Select Commerce under Recently Delivered. Check the first 10 rows and append new ideas to `salesforce-ideas.json`. The job opens a review PR only when it finds new ideas. Do not add candidates to `feed-dev.json` automatically. Add each selected feed item in a separate PR. |

GitHub release sources and Next.js version announcements offer only their newest matching version. A newer candidate replaces the previous pending version even when the review list is full. Once approved, it supersedes older unpublished versions from that source. The archive retains published releases. Next.js guides remain eligible independently of version announcements.

Salesforce ideas use their unique IdeaExchange ID and idea URL. A single release-notes page can cover several ideas. Review any ambiguous older URL decisions individually.

## Product sources

| Product | URL | Feed use |
| --- | --- | --- |
| Agentic Storefront Audit | https://audit.agenticstorefront.com/ | Promotion |
| CatalogSpark | https://catalogspark.com/ | Promotion |
| RetailPace | https://retailpace.com/ | Promotion |
| IntentFusion | https://intentfusion.com/ | Promotion |

## Current feed corpus

`feed-dev.json` contains approved editorial items and promotions. Run `npm run promote:feed -- --list` for the current queue and review holds.

`feed-archive.json` contains every published editorial item and the storefront tool promotions. `feed-live.json` holds the same promotions and the editorial items from the last 60 days. The publish job rebuilds it from the archive.
