import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    cleanText,
    describeFetchError,
    fetchWithRetry,
    DAILY_CANDIDATE_LIMIT,
    interleaveBySource,
    keepLatestReleases,
    MAX_PENDING_CANDIDATES,
    harvestFromSources,
    isAgenticCommerceNews,
    isB2cCliMinorRelease,
    isMinorRelease,
    isStorefrontSearchPost,
    RSS_SOURCES,
    isEnglish,
    isSfccRelated,
    loadRejectedUrls,
    mergeCandidates,
    normalizeCandidate,
    parseAtomEntries,
    parseGithubReleases,
    parseRssItems,
    recordRejection,
    stripFeedFooter,
    rejectedPathFor,
    runHarvestCli,
    slugify,
} from '../scripts/harvest-rss-sources.js';

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().replace('.000', '');

test('slugify generates valid slugs', () => {
    assert.equal(slugify('PWA Kit v3.5.0 Release!'), 'pwa-kit-v3-5-0-release');
    assert.equal(slugify('Salesforce & AI: The Future'), 'salesforce-ai-the-future');
    assert.match(slugify('Test Title'), /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test('cleanText strips CDATA and HTML tags', () => {
    assert.equal(cleanText('<![CDATA[<b>Hello</b> &amp; World]]>'), 'Hello & World');
    assert.equal(cleanText('<p>Article text with <a href="#">link</a></p>'), 'Article text with link');
    assert.equal(cleanText('&#65;&#66;&#67; and &#x44;&#x45;'), 'ABC and DE');
});

test('parseAtomEntries parses Atom XML entries', () => {
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>PWA Kit Releases</title>
  <entry>
    <id>tag:github.com,2008:Repository/123/v3.5.0</id>
    <updated>2026-08-20T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/SalesforceCommerceCloud/pwa-kit/releases/tag/v3.5.0"/>
    <title>v3.5.0 Release</title>
    <content type="html">&lt;p&gt;Performance improvements for Retail React App.&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/123/v3.5.1-nightly</id>
    <updated>2026-08-21T10:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/SalesforceCommerceCloud/pwa-kit/releases/tag/v3.5.1-nightly"/>
    <title>v3.5.1-nightly</title>
    <content type="html">Nightly test build</content>
  </entry>
</feed>`;

    const entries = parseAtomEntries(atomXml);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].title, 'v3.5.0 Release');
    assert.equal(entries[0].url, 'https://github.com/SalesforceCommerceCloud/pwa-kit/releases/tag/v3.5.0');
    assert.equal(entries[0].publishedAt, '2026-08-20T10:00:00Z');
    assert.match(entries[0].summary, /Performance improvements/);
});

test('freshness uses the article date and Atom alternate link, never the fetch date', () => {
    const entry = parseAtomEntries('<entry><title>Example</title><link rel="self" href="https://example.com/api"/>'
        + '<link href="https://example.com/post?a=1&amp;b=2" rel="alternate"/>'
        + '<updated>2026-12-01T00:00:00Z</updated><published>2026-11-01T00:00:00Z</published></entry>')[0];
    assert.equal(entry.url, 'https://example.com/post?a=1&b=2');
    assert.equal(entry.publishedAt, '2026-11-01T00:00:00Z');
    const undated = '<title>Example</title><link>https://example.com/post</link>';
    assert.deepEqual(parseAtomEntries('<entry>' + undated + '</entry>'), []);
    assert.deepEqual(parseRssItems('<item>' + undated + '</item>'), []);
    assert.deepEqual(parseRssItems('<item>' + undated + '<pubDate>bad</pubDate></item>'), []);
});

test('parseRssItems parses RSS 2.0 XML items', () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Salesforce Developers</title>
    <item>
      <title>Building Headless Commerce with PWA Kit and B2C Commerce</title>
      <link>https://developer.salesforce.com/blogs/2026/08/pwa-kit-headless</link>
      <pubDate>Mon, 18 Aug 2026 12:00:00 GMT</pubDate>
      <description><![CDATA[Learn how to configure SCAPI and PWA Kit for maximum speed.]]></description>
      <category>Commerce</category>
      <category>Developer Tools</category>
    </item>
  </channel>
</rss>`;

    const items = parseRssItems(rssXml);
    assert.equal(items.length, 1);
    assert.equal(items[0].title, 'Building Headless Commerce with PWA Kit and B2C Commerce');
    assert.equal(items[0].url, 'https://developer.salesforce.com/blogs/2026/08/pwa-kit-headless');
    assert.deepEqual(items[0].categories, ['Commerce', 'Developer Tools']);
    assert.match(items[0].summary, /Learn how to configure SCAPI/);
});

test('normalizeCandidate forms valid candidate shape', () => {
    const candidate = normalizeCandidate(
        {
            title: 'Composable Storefront Guide',
            url: 'https://example.com/guide',
            publishedAt: '2026-08-20T00:00:00Z',
            summary: 'Comprehensive overview of composable architecture.',
        },
        { name: 'Salesforce Developers', url: 'https://developer.salesforce.com/blogs' },
        ['sfcc', 'pwa-kit'],
    );

    assert.equal(candidate.type, 'article');
    assert.equal(candidate.title, 'Composable Storefront Guide');
    assert.equal(candidate.url, 'https://example.com/guide');
    assert.deepEqual(candidate.tags, ['sfcc', 'pwa-kit']);
    assert.equal(candidate.cta.label, 'Read update');
});

test('normalizeCandidate uses the source item type', () => {
    const candidate = normalizeCandidate(
        { title: 'Retailers Add Agent Checkout', url: 'https://example.com/news', publishedAt: '2026-11-20T00:00:00Z' },
        { name: 'Digital Commerce 360', url: 'https://www.digitalcommerce360.com/', itemType: 'news' },
    );

    assert.equal(candidate.type, 'news');
});

test('mergeCandidates deduplicates by URL and ID', () => {
    const existing = [
        { id: 'item-1', url: 'https://example.com/1', title: 'Item 1' },
    ];
    const incoming = [
        { id: 'item-1', url: 'https://example.com/1', title: 'Item 1' },
        { id: 'item-2', url: 'https://example.com/2', title: 'Item 2' },
    ];
    const knownUrls = new Set(['https://example.com/already-in-feed']);

    const result = mergeCandidates(existing, incoming, knownUrls);
    assert.equal(result.additions.length, 1);
    assert.equal(result.additions[0].id, 'item-2');
    assert.equal(result.candidates.length, 2);
});

test('harvestFromSources fetches mock feeds and drops filtered and expired entries', async () => {
    const mockAtom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>v3.6.0</title>
    <link href="https://example.com/v3.6.0"/>
    <updated>${daysAgo(30)}</updated>
    <content>Release notes for v3.6.0</content>
  </entry>
  <entry>
    <title>v3.6.1-nightly</title>
    <link href="https://example.com/nightly"/>
    <updated>${daysAgo(29)}</updated>
    <content>Nightly build</content>
  </entry>
  <entry>
    <title>v3.5.0</title>
    <link href="https://example.com/v3.5.0"/>
    <updated>${daysAgo(61)}</updated>
    <content>Too old for the extension window</content>
  </entry>
</feed>`;

    const mockFetch = async () => ({
        ok: true,
        text: async () => mockAtom,
    });

    const sources = [{
        name: 'PWA Kit',
        url: 'https://github.com/SalesforceCommerceCloud/pwa-kit',
        feedUrl: 'https://example.com/releases.atom',
        type: 'atom',
        tags: ['pwa-kit'],
        filter: (entry) => !entry.url.includes('nightly'),
    }];

    const candidates = await harvestFromSources(sources, mockFetch);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].title, 'v3.6.0');
});

test('isEnglish identifies English content and rejects non-English or localized URLs', () => {
    assert.equal(isEnglish({ title: 'New Storefront Features', url: 'https://example.com/features' }), true);
    assert.equal(isEnglish({ title: '日本語タイトル', url: 'https://example.com/post' }), false);
    assert.equal(isEnglish({ title: 'English Title', url: 'https://developer.salesforce.com/blogs/2026/09/post-jp' }), false);
    assert.equal(isEnglish({ title: 'English Title', summary: '概要説明', url: 'https://example.com/post' }), false);
    assert.equal(isEnglish(null), false);
});

test('isEnglish rejects Latin-script languages and accepts English with Japanese terms', () => {
    for (const entry of [
        { title: 'Nuevas funciones de comercio para tiendas', summary: 'Descubre las novedades para tus clientes.' },
        { title: 'Découvrez les nouvelles fonctionnalités du commerce', summary: 'Cette mise à jour améliore la recherche dans votre boutique.' },
        { title: 'Neue Funktionen für den Handel', summary: 'Diese Veröffentlichung verbessert die Suche in Ihrem Online-Shop.' },
    ]) assert.equal(isEnglish({ ...entry, url: 'https://example.com/post' }), false);
    assert.equal(isEnglish({
        title: 'Support Japanese text (日本語) in storefront search',
        summary: 'This release adds Japanese search support.',
        url: 'https://example.com/search',
    }), true);
    assert.equal(isEnglish({ title: 'v3.6.0', summary: 'Release notes', url: 'https://example.com/v3.6.0' }), true);
    assert.equal(isEnglish({ title: 'Commerce release', url: 'https://example.com/post?lang=ja' }), false);
});

test('rejected URLs block a candidate from being harvested again', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'discover-rejected-'));
    try {
        const rejectedPath = rejectedPathFor(join(directory, 'harvested-candidates.json'));
        await recordRejection(rejectedPath, 'https://example.com/off-topic');
        const knownUrls = await loadRejectedUrls(rejectedPath);
        const entry = { id: 'off-topic', title: 'Off topic', url: 'https://example.com/off-topic' };

        assert.equal(mergeCandidates([], [entry], knownUrls).additions.length, 0);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('isSfccRelated keeps B2C Commerce posts and drops general Salesforce or small-business posts', () => {
    const keep = [
        { title: 'Stop Credential Stuffing with B2C Commerce eCDN', summary: '', url: 'https://developer.salesforce.com/blogs/2026/10/stop-credential-stuffing-with-b2c-commerce-ecdn' },
        { title: 'Peak-Ready Precision: The October 2026 B2C Commerce Release', summary: '', url: 'https://www.salesforce.com/blog/b2c-commerce-october-26-release/' },
        { title: 'Turn TikTok Scrolls into Sales', summary: '', url: 'https://www.salesforce.com/blog/commerce-cloud-tiktok-integration/' },
        { title: 'Bot Mitigation in the Age of AI Crawlers', summary: 'Protect your storefront from scrapers.', url: 'https://www.salesforce.com/blog/bot-mitigation-strategy/' },
    ];
    const drop = [
        { title: 'Agentforce Voice for Agent Script: Route Real Phone Calls to Your Agent', summary: 'Omni-Channel routing', url: 'https://developer.salesforce.com/blogs/2026/10/agentforce-voice' },
        { title: 'Pro-Code Chunking of Data 360 Search Indexes for Agentforce', summary: '', url: 'https://developer.salesforce.com/blogs/2026/09/pro-code-chunking' },
        { title: '25 Online Business Ideas For All Your Commerce Needs', summary: 'turn a spare evening into a real storefront', url: 'https://www.salesforce.com/blog/small-business/online-business-ideas-for-commerce/' },
        // The host name and the "agentic storefront" brand do not count as SFCC terms.
        { title: '5 AI SEO Rules: What to Keep', summary: 'How agentic storefronts change search.', url: 'https://agenticstorefront.com/blog/five-ai-seo-rules/' },
    ];

    for (const entry of keep) assert.equal(isSfccRelated(entry), true, entry.title);
    for (const entry of drop) assert.equal(isSfccRelated(entry), false, entry.title);
});

test('harvestFromSources reports failed and empty sources', async () => {
    const sources = ['Down', 'Empty', 'Broken'].map((name) => ({
        name, url: `https://example.com/${name}`, feedUrl: `https://example.com/${name}`, type: 'rss',
    }));
    const responses = {
        Down: async () => new Response('', { status: 503 }),
        Empty: async () => new Response('<rss><channel></channel></rss>'),
        Broken: async () => { throw new Error('socket hang up'); },
    };
    const failures = [];
    const fetchImpl = (url) => responses[url.split('/').pop()]();

    assert.deepEqual(await harvestFromSources(sources, fetchImpl, failures, 0), []);
    assert.deepEqual(failures, ['Down: HTTP 503', 'Empty: no entries parsed', 'Broken: socket hang up']);
});

test('runHarvestCli saves results, then fails when a source failed', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'discover-harvest-'));
    try {
        const candidatesPath = join(directory, 'harvested-candidates.json');
        const previousPath = join(directory, 'previous.json');
        const carried = {
            id: 'carried', title: 'Carried B2C Commerce post', url: 'https://example.com/carried',
        };
        await writeFile(previousPath, JSON.stringify({ candidates: [carried] }));
        const source = { name: 'Down', url: 'https://example.com/', feedUrl: 'https://example.com/feed', type: 'rss' };

        await assert.rejects(
            runHarvestCli([candidatesPath, '--previous', previousPath], {
                sources: [source], fetchImpl: async () => new Response('', { status: 500 }), log() {}, retryDelayMs: 0,
            }),
            /1 source\(s\) failed:\nDown: HTTP 500/,
        );
        const saved = JSON.parse(await readFile(candidatesPath, 'utf8'));
        assert.deepEqual(saved.candidates, [carried]);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('isEnglish keeps short English text that the detector scores as French', () => {
    assert.equal(isEnglish({
        title: 'Caching Strategies for PWA Kit Storefronts',
        summary: 'Learn how to tune Managed Runtime caching so your composable storefront pages load faster for shoppers.',
        url: 'https://developer.salesforce.com/blogs/2026/10/pwa-kit-caching',
    }), true);
    assert.equal(isEnglish({
        title: 'Rendimiento de la tienda',
        summary: 'Cómo mejorar el rendimiento de su tienda en línea con almacenamiento en caché y reglas de firewall para compradores.',
        url: 'https://example.com/tienda',
    }), false);
});

// Dates are relative to now so the extension-window filter stays stable over time.
const RECENT = daysAgo(10);
const RELEASES = JSON.stringify([
    { name: 'v3.22.0-nightly-20261104', tag_name: 'v3.22.0-nightly-20261104', prerelease: true, draft: false, html_url: 'https://github.com/o/r/releases/tag/nightly', published_at: daysAgo(1), body: '' },
    { name: 'v3.21.0 (retail-react-app@10.3.0)', tag_name: 'v3.21.0', prerelease: false, draft: false, html_url: 'https://github.com/o/r/releases/tag/v3.21.0', published_at: RECENT, body: 'PWA Kit 3.21.0 adds **delivery estimates** :truck: and [Guest Order Lookup](https://example.com).\n\n## Highlights' },
    { name: 'v3.10.0', tag_name: 'v3.10.0', prerelease: false, draft: false, html_url: 'https://github.com/o/r/releases/tag/v3.10.0', published_at: daysAgo(400), body: 'Old release notes for the PWA Kit storefront.' },
]);

test('parseGithubReleases keeps stable releases and turns markdown into plain text', () => {
    const entries = parseGithubReleases(RELEASES);
    assert.deepEqual(entries.map(({ url }) => url), [
        'https://github.com/o/r/releases/tag/v3.21.0',
        'https://github.com/o/r/releases/tag/v3.10.0',
    ]);
    assert.equal(entries[0].summary, 'PWA Kit 3.21.0 adds delivery estimates and Guest Order Lookup. Highlights');
    assert.equal(entries[0].publishedAt, new Date(RECENT).toISOString());
});

test('runHarvestCli --trusted-only queues recent trusted releases straight into feed-dev.json', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'discover-trusted-'));
    try {
        const feed = { locale: 'en', updatedAt: '2026-10-01T00:00:00Z', items: [] };
        await writeFile(join(directory, 'feed-dev.json'), JSON.stringify(feed));
        const source = {
            name: 'PWA Kit Releases',
            url: 'https://github.com/SalesforceCommerceCloud/pwa-kit/releases.atom',
            feedUrl: 'https://api.github.com/repos/o/r/releases',
            type: 'github-releases',
            tags: ['pwa-kit', 'release-notes', 'sfcc'],
            titlePrefix: 'PWA Kit ',
            autoAccept: true,
        };
        const run = () => runHarvestCli([join(directory, 'harvested-candidates.json'), '--trusted-only'], {
            sources: [source], fetchImpl: async () => new Response(RELEASES), log() {},
        });

        const first = await run();
        const queued = JSON.parse(await readFile(join(directory, 'feed-dev.json'), 'utf8')).items;
        // v3.10.0 is older than the extension window, so only v3.21.0 is queued.
        assert.equal(first.additions.length, 1);
        assert.deepEqual(queued.map(({ title }) => title), ['PWA Kit v3.21.0 (retail-react-app@10.3.0)']);
        assert.equal(queued[0].summary, 'PWA Kit 3.21.0 adds delivery estimates and Guest Order Lookup.');
        assert.equal((await run()).additions.length, 0);
        const release = version => ({
            name: version, html_url: `https://github.com/o/r/releases/tag/${version}`,
            published_at: daysAgo(1), body: 'Maintenance.',
        });
        const updated = await runHarvestCli([join(directory, 'harvested-candidates.json'), '--trusted-only'], {
            sources: [source], fetchImpl: async () => Response.json([release('v3.22.0')]), log() {},
        });
        assert.match(updated.additions[0].summary, /PWA Kit v3\.22\.0 is available/);
        const dev = JSON.parse(await readFile(join(directory, 'feed-dev.json'), 'utf8'));
        assert.deepEqual(dev.items.map(i => i.title), ['PWA Kit v3.22.0']);
        assert.equal((await run()).additions.length, 0);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('the harvester command runs --trusted-only end to end without deadlocking', async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const directory = await mkdtemp(join(tmpdir(), 'discover-cli-'));
    try {
        await writeFile(join(directory, 'feed-dev.json'), JSON.stringify({ locale: 'en', updatedAt: '2026-10-01T00:00:00Z', items: [] }));
        const release = {
            name: 'v9.9.9', tag_name: 'v9.9.9', prerelease: false, draft: false,
            html_url: 'https://github.com/SalesforceCommerceCloud/pwa-kit/releases/tag/v9.9.9',
            published_at: daysAgo(2), body: 'PWA Kit 9.9.9 improves storefront performance for shoppers everywhere.',
        };
        // Replace fetch in the child process so the command runs without the network.
        const stub = `globalThis.fetch = async () => new Response(${JSON.stringify(JSON.stringify([release]))});`;
        const { stdout, stderr } = await promisify(execFile)(process.execPath, [
            '--import', `data:text/javascript,${encodeURIComponent(stub)}`,
            'scripts/harvest-rss-sources.js', join(directory, 'harvested-candidates.json'), '--trusted-only',
        ]);

        assert.doesNotMatch(stderr, /unsettled top-level await/);
        assert.match(stdout, /Queued 1 trusted item/);
        const feed = JSON.parse(await readFile(join(directory, 'feed-dev.json'), 'utf8'));
        assert.equal(feed.items[0].title, 'PWA Kit v9.9.9');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('isAgenticCommerceNews keeps agentic and AI commerce news and drops other retail stories', () => {
    const keep = [
        { title: 'OpenAI launches ChatGPT Wallet for AI purchases through retailer checkouts', summary: '' },
        { title: 'Walmart unveils AI agent shopping controls, spending limits', summary: '' },
        { title: 'Salesforce to acquire Braze for $5.66 billion to expand AI-powered marketing', summary: '' },
        { title: 'ESW Launches Integration With Microsoft Copilot', summary: 'The agentic commerce integration lets shoppers buy in chat.' },
    ];
    const drop = [
        { title: 'Gap Q3 earnings: Online sales rise 3% as holiday outlook weakens', summary: '' },
        { title: 'Asics uses AI-powered drones to recover misplaced inventory 60% faster', summary: '' },
    ];

    for (const entry of keep) assert.equal(isAgenticCommerceNews(entry), true, entry.title);
    for (const entry of drop) assert.equal(isAgenticCommerceNews(entry), false, entry.title);
});

test('release filters keep minor releases and only the B2C CLI tag from the tooling repo', () => {
    const tag = (name) => ({ url: `https://github.com/o/r/releases/tag/${encodeURIComponent(name)}` });

    assert.equal(isMinorRelease(tag('v5.8.0')), true);
    assert.equal(isMinorRelease(tag('v2026.11.0')), true);
    assert.equal(isMinorRelease(tag('v5.8.1')), false);
    assert.equal(isMinorRelease(tag('v2026.9.2')), false);

    assert.equal(isB2cCliMinorRelease(tag('@salesforce/b2c-cli@2.16.0')), true);
    assert.equal(isB2cCliMinorRelease(tag('@salesforce/b2c-cli@2.16.2')), false);
    assert.equal(isB2cCliMinorRelease(tag('b2c-vs-extension@1.11.0')), false);
    assert.equal(isB2cCliMinorRelease(tag('@salesforce/b2c-tooling-sdk@2.17.0')), false);
});

test('isStorefrontSearchPost keeps AI search and crawl posts and drops event news', () => {
    assert.equal(isStorefrontSearchPost({ title: 'How to be heard within the AI search conversation', summary: '' }), true);
    assert.equal(isStorefrontSearchPost({ title: 'Moving to a CDN without overwhelming your origin (or blocking Googlebot)', summary: '' }), true);
    assert.equal(isStorefrontSearchPost({ title: 'Search Central Live in Zurich is back!', summary: '' }), false);
});

test('publication source filters drop listings, case studies, and sponsored posts', () => {
    const filterFor = (name) => RSS_SOURCES.find((source) => source.name === name).filter;
    const practical = filterFor('Practical Ecommerce');
    const baymard = filterFor('Baymard Institute');
    const paymentsDive = filterFor('Payments Dive');

    assert.equal(practical({ title: 'Lessons from AI Shopping Thus Far', url: 'https://www.practicalecommerce.com/a' }), true);
    assert.equal(practical({ title: 'New Ecommerce Tools: December 1, 2026', url: 'https://www.practicalecommerce.com/b' }), false);
    assert.equal(practical({ title: '5 Content Marketing Ideas for January 2027', url: 'https://www.practicalecommerce.com/c' }), false);

    assert.equal(baymard({ title: 'Cart Abandonment Rate: 50 Statistics', url: 'https://baymard.com/blog/a' }), true);
    assert.equal(baymard({ title: 'Online Retailer Doubles Checkout Conversion With Baymard', url: 'https://baymard.com/blog/b' }), false);

    assert.equal(paymentsDive({ title: 'Agentic fraud creeps into holidays', summary: '', url: 'https://www.paymentsdive.com/news/agentic-fraud/1/' }), true);
    assert.equal(paymentsDive({ title: 'When AI agents shop, the payment moment belongs to the customer', summary: '', url: 'https://www.paymentsdive.com/spons/ai-agents-shop/2/' }), false);
    assert.equal(paymentsDive({ title: 'Illinois fights for interchange law', summary: '', url: 'https://www.paymentsdive.com/news/illinois/3/' }), false);
});

test('framework updates cover storefront and SFCC releases separately from how-to articles', () => {
    const examples = [
        ['Next.js', 'Next.js 16.5', true],
        ['Next.js', 'Ship less JavaScript in Next.js', false],
        ['Rhino Inquisitor', 'B2C Commerce 27.1: Fraud Constants, Stock, and Replication', true],
        ['Rhino Inquisitor', 'Large SFCC Code Deploys: 413s, Batching, and the b2c CLI', false],
        ['Salesforce Commerce Blog', 'What’s New in B2C Commerce: The September 2026 Release', true],
        ['Universal Commerce Protocol Releases', 'Universal Commerce Protocol 2026.11.0', false],
    ];
    for (const [name, title, expected] of examples) {
        const source = RSS_SOURCES.find(s => s.name === name);
        const candidate = normalizeCandidate({ title }, source, source.tags);
        assert.equal(candidate.tags.includes('framework-updates'), expected, title);
    }
});

test('harvestFromSources formats release titles and caps items per source', async () => {
    const releases = JSON.stringify(['2.16.0', '2.15.0'].map((version, index) => ({
        name: `Version Packages — b2c-cli ${version},b2c-tooling-sdk ${version}`,
        tag_name: `@salesforce/b2c-cli@${version}`,
        prerelease: false,
        draft: false,
        html_url: `https://github.com/o/r/releases/tag/${encodeURIComponent(`@salesforce/b2c-cli@${version}`)}`,
        published_at: daysAgo(index + 1),
        body: 'CLI changes.',
    })));
    const source = RSS_SOURCES.find(({ name }) => name === 'B2C Developer Tooling Releases');

    const candidates = await harvestFromSources([source], async () => new Response(releases));

    assert.deepEqual(candidates.map(({ title }) => title), ['B2C CLI 2.16.0']);
    assert.ok(candidates[0].tags.includes('framework-updates'));
});

test('research source filters keep agent, performance, and commerce search posts only', () => {
    const source = (name) => RSS_SOURCES.find((entry) => entry.name === name);
    const keeps = (name, title, url = 'https://example.com/post') => source(name).filter({ title, summary: '', url });

    assert.equal(keeps('Constructor', 'Agentic Commerce Optimization: AI-Readable Catalogs | Constructor'), true);
    assert.equal(keeps('Constructor', 'Best Agentic Commerce Platforms: An Enterprise Buyer’s Guide'), false);
    assert.equal(source('Constructor').formatTitle({ title: 'Why Ecommerce Needs Its Own AEO | Constructor' }), 'Why Ecommerce Needs Its Own AEO');

    assert.equal(keeps('PaymentsJournal', 'OpenAI Takes Another Step Toward Agent-Led Shopping'), true);
    assert.equal(keeps('PaymentsJournal', 'FedNow Opens Up Cross-Border Payments'), false);

    assert.equal(keeps('Next.js', 'Next.js 16.5'), true);
    assert.equal(keeps('Next.js', 'Ship less JavaScript in Next.js with your AI agent'), true);
    assert.equal(keeps('Next.js', 'Upcoming Next.js December Security Release'), false);

    assert.equal(keeps('Cloudflare', 'Introducing Search for Agents'), true);
    assert.equal(keeps('Cloudflare', 'Probing DNS at Cloudflare'), false);

    assert.equal(keeps('Search Engine Journal', 'Google Explains Where Structured Data Fits In AI Mode via @sejournal, @MattGSouthern'), true);
    assert.equal(keeps('Search Engine Journal', 'Before You Finalize Your 2027 Search Plan, Join Us [Free Event]'), false);
    assert.equal(keeps('Search Engine Journal', 'Google Is Gradually Sunsetting Classic Explore In Google Trends'), false);
    assert.equal(
        source('Search Engine Journal').formatTitle({ title: 'Google Explains Where Structured Data Fits In AI Mode via @sejournal, @MattGSouthern' }),
        'Google Explains Where Structured Data Fits In AI Mode',
    );
});

test('December 2026 source filters keep agent shopping, performance, and privacy posts only', () => {
    const source = (name) => RSS_SOURCES.find((entry) => entry.name === name);
    const keeps = (name, title) => source(name).filter({ title, summary: '', url: 'https://example.com/post' });

    assert.equal(keeps('Retail Technology Innovation Hub', "Agentic commerce meets made-to-order: how Printful lets sellers create products inside Shopify's AI assistant"), true);
    assert.equal(keeps('Retail Technology Innovation Hub', 'Boots, John Lewis and Asos lead the way as UK brands make major AI search progress in 2026'), true);
    assert.equal(keeps('Retail Technology Innovation Hub', "Pop Mart takes a bite out of the Big Apple: this week's biggest retail technology stories"), false);
    assert.equal(keeps('Retail Technology Innovation Hub', 'Ingka Group announces plans to open more than 200 new Ikea Shops'), false);

    assert.equal(keeps('ChannelX', 'Athena Vooght, Artefact – Who owns the customer when AI does the shopping?'), true);
    assert.equal(keeps('ChannelX', 'Walmart Marketplace Growth and Walmart Agent Gateway for Muse'), true);
    assert.equal(keeps('ChannelX', 'Amazon Autos expands UK marketplace with Nissan, Hendy and Lookers'), false);

    assert.equal(source('Web Performance Calendar').filter, undefined);

    assert.equal(keeps('Smashing Magazine', 'Building A Personal Cross-Browser Testing Checklist From Hard-Won Mistakes'), true);
    assert.equal(keeps('Smashing Magazine', 'A Little Magic In December’s Hustle (2026 Wallpapers Edition)'), false);
    assert.equal(keeps('Smashing Magazine', 'Practical Guide To Naming Things'), false);

    assert.equal(keeps('WebKit', 'Global Privacy Control (GPC) WebKit API'), true);
    assert.equal(keeps('WebKit', 'WebKit Features in Safari 27.3'), true);
    assert.equal(keeps('WebKit', 'Release Notes for Safari Technology Preview 259'), false);
});

test('Storefront Next releases skip review like PWA Kit releases', () => {
    const source = RSS_SOURCES.find(({ name }) => name === 'Storefront Next Releases');
    assert.equal(source.autoAccept, true);
    assert.match(source.addedAt, /^\d{4}-\d{2}-\d{2}$/);
});

test('stripFeedFooter removes the WordPress "appeared first on" line', () => {
    assert.equal(
        stripFeedFooter('Use 2026 holiday fulfillment metrics as benchmarks. The post Learn from Holiday Ecommerce Fulfillment appeared first on Practical Ecommerce .'),
        'Use 2026 holiday fulfillment metrics as benchmarks.',
    );
    assert.equal(stripFeedFooter('A plain summary.'), 'A plain summary.');
});

const rssFeed = (posts) => `<rss><channel>${posts.map(({ title, url, date }) => `<item><title>${title}</title><link>${url}</link><pubDate>${new Date(date).toUTCString()}</pubDate><description>${title} for B2C Commerce storefront teams.</description></item>`).join('')}</channel></rss>`;

test('harvestFromSources skips posts published before the source was added', async () => {
    const source = {
        name: 'New Source', url: 'https://example.com/', feedUrl: 'https://example.com/feed', type: 'rss',
        addedAt: daysAgo(5),
    };
    const feed = rssFeed([
        { title: 'Fresh storefront release notes', url: 'https://example.com/fresh', date: daysAgo(2) },
        { title: 'Older storefront backlog post', url: 'https://example.com/old', date: daysAgo(20) },
    ]);

    const candidates = await harvestFromSources([source], async () => new Response(feed));

    assert.deepEqual(candidates.map(({ url }) => url), ['https://example.com/fresh']);
});

test('every review source records the day it was added', () => {
    for (const source of RSS_SOURCES.filter(({ autoAccept }) => !autoAccept)) {
        assert.match(source.addedAt ?? '', /^\d{4}-\d{2}-\d{2}$/, `${source.name} needs addedAt`);
    }
});

test('interleaveBySource takes the newest post from each source in turn', () => {
    const post = (name, days) => ({ id: `${name}-${days}`, source: { name }, publishedAt: daysAgo(days) });
    const ordered = interleaveBySource([post('A', 1), post('A', 2), post('A', 3), post('B', 4), post('C', 5)]);

    assert.deepEqual(ordered.map(({ id }) => id), ['A-1', 'B-4', 'C-5', 'A-2', 'A-3']);
});

async function runLimitedHarvest(pendingCount) {
    const directory = await mkdtemp(join(tmpdir(), 'discover-limit-'));
    try {
        const candidatesPath = join(directory, 'harvested-candidates.json');
        const pending = Array.from({ length: pendingCount }, (_, index) => ({
            id: `pending-${index}`, title: `Pending ${index}`, url: `https://example.com/pending-${index}`,
        }));
        await writeFile(candidatesPath, JSON.stringify({ candidates: pending }));
        const sources = ['one', 'two'].map((name) => ({
            name, url: `https://${name}.example.com/`, feedUrl: `https://${name}.example.com/feed`, type: 'rss',
        }));
        const fetchImpl = async (url) => {
            const host = new URL(url).hostname;
            return new Response(rssFeed([1, 2, 3].map((days) => ({
                title: `Storefront post ${days} from ${host}`, url: `https://${host}/post-${days}`, date: daysAgo(days),
            }))));
        };
        const logs = [];
        const result = await runHarvestCli([candidatesPath], { sources, fetchImpl, log: (line) => logs.push(line) });
        const saved = JSON.parse(await readFile(candidatesPath, 'utf8')).candidates;
        return { result, saved, logs };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test('runHarvestCli adds at most the daily limit of new candidates, spread across sources', async () => {
    const { result, saved, logs } = await runLimitedHarvest(0);

    assert.equal(result.additions.length, DAILY_CANDIDATE_LIMIT);
    assert.deepEqual(saved.map(({ url }) => url), [
        'https://one.example.com/post-1',
        'https://two.example.com/post-1',
        'https://one.example.com/post-2',
    ]);
    assert.match(logs.join('\n'), /Held back 3 new candidate/);
});

test('runHarvestCli stops adding candidates while the review list is full', async () => {
    const full = await runLimitedHarvest(MAX_PENDING_CANDIDATES);
    assert.equal(full.result.additions.length, 0);
    assert.equal(full.saved.length, MAX_PENDING_CANDIDATES);

    const almostFull = await runLimitedHarvest(MAX_PENDING_CANDIDATES - 1);
    assert.equal(almostFull.result.additions.length, 1);
    assert.equal(almostFull.saved.length, MAX_PENDING_CANDIDATES);
});

test('fetchWithRetry retries network errors and 403s, but not 404s', async () => {
    const respond = (outcomes) => {
        const calls = [];
        const fetchImpl = async (url) => {
            calls.push(url);
            const outcome = outcomes[calls.length - 1];
            if (outcome === 'error') throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
            return new Response('ok', { status: outcome });
        };
        return { calls, fetchImpl };
    };

    const afterErrors = respond(['error', 'error', 200]);
    assert.equal((await fetchWithRetry('https://example.com/feed', {}, afterErrors.fetchImpl, 0)).status, 200);
    assert.equal(afterErrors.calls.length, 3);

    const afterBlock = respond([403, 200]);
    assert.equal((await fetchWithRetry('https://example.com/feed', {}, afterBlock.fetchImpl, 0)).status, 200);
    assert.equal(afterBlock.calls.length, 2);

    const blocked = respond([403, 403, 403]);
    assert.equal((await fetchWithRetry('https://example.com/feed', {}, blocked.fetchImpl, 0)).status, 403);
    assert.equal(blocked.calls.length, 3);

    const down = respond(['error', 'error', 'error']);
    await assert.rejects(fetchWithRetry('https://example.com/feed', {}, down.fetchImpl, 0), (error) => {
        assert.equal(describeFetchError(error), 'fetch failed (ECONNRESET)');
        return true;
    });

    const missing = respond([404]);
    assert.equal((await fetchWithRetry('https://example.com/feed', {}, missing.fetchImpl, 0)).status, 404);
    assert.equal(missing.calls.length, 1);
});

test('keepLatestReleases keeps only the newest pending release from each release source', () => {
    const sources = [{ name: 'CLI Releases', type: 'github-releases' }, { name: 'Blog', type: 'rss' }];
    const candidate = (name, title, date) => ({ title, url: `https://example.com/${title}`, source: { name }, publishedAt: date });
    const kept = keepLatestReleases([
        candidate('CLI Releases', '2.18.0', '2026-12-17T00:00:00Z'),
        candidate('Blog', 'post-1', '2026-12-16T00:00:00Z'),
        candidate('CLI Releases', '2.19.0', '2026-12-23T00:00:00Z'),
        candidate('Blog', 'post-2', '2026-12-15T00:00:00Z'),
    ], sources);

    assert.deepEqual(kept.map(({ title }) => title), ['post-1', '2.19.0', 'post-2']);
});

test('only a Next.js release can replace a pending version in a full review queue', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'discover-next-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = join(dir, 'harvested-candidates.json');
    const source = RSS_SOURCES.find(({ name }) => name === 'Next.js');
    const pending = Array.from({ length: MAX_PENDING_CANDIDATES - 1 }, (_, index) => ({
        id: `guide-${index}`, title: `Caching tip ${index}`, url: `https://nextjs.org/blog/tip-${index}`,
        source: { name: source.name }, publishedAt: daysAgo(1),
    }));
    const older = { id: 'old', title: 'Next.js 16.5', url: 'https://nextjs.org/blog/next-16-5',
        source: { name: source.name }, publishedAt: daysAgo(5) };
    await writeFile(path, JSON.stringify({ candidates: [...pending, older] }));
    const rss = rssFeed([
        { title: 'Improve caching in Next.js', url: 'https://nextjs.org/blog/guide', date: daysAgo(1) },
        { title: 'Next.js 16.6', url: 'https://nextjs.org/blog/next-16-6', date: daysAgo(2) },
    ]);
    const { candidates, additions } = await runHarvestCli([path], {
        sources: [source], fetchImpl: async () => new Response(rss), log() {},
    });
    assert.deepEqual(additions.map(item => item.title), ['Next.js 16.6']);
    assert.deepEqual(candidates, [...additions, ...pending]);
    assert.deepEqual(keepLatestReleases([older, ...pending], [source], additions), pending);
});

test('runHarvestCli replaces a pending release with a newer one, even when the review list is full', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'harvest-releases-'));
    try {
        const candidatesPath = join(directory, 'harvested-candidates.json');
        const source = { name: 'CLI Releases', url: 'https://github.com/o/r/releases', feedUrl: 'https://api.github.com/repos/o/r/releases', type: 'github-releases' };
        const releaseUrl = (version) => `https://github.com/o/r/releases/tag/v${version}`;
        const pending = Array.from({ length: MAX_PENDING_CANDIDATES - 1 }, (_, index) => ({
            id: `pending-${index}`, title: `Pending ${index}`, url: `https://example.com/pending-${index}`, source: { name: 'Blog' },
        }));
        pending.push({ id: 'cli-2-18-0', title: 'v2.18.0', url: releaseUrl('2.18.0'), source: { name: source.name }, publishedAt: daysAgo(6) });
        await writeFile(candidatesPath, JSON.stringify({ candidates: pending }));
        const releases = JSON.stringify(['2.19.0', '2.18.0', '2.17.0'].map((version, index) => ({
            name: `v${version}`, tag_name: `v${version}`, prerelease: false, draft: false,
            html_url: releaseUrl(version), published_at: daysAgo(index * 3 + 1), body: 'Changes.',
        })));

        await runHarvestCli([candidatesPath], { sources: [source], fetchImpl: async () => new Response(releases), log: () => {} });
        const saved = JSON.parse(await readFile(candidatesPath, 'utf8')).candidates;

        const releaseTitles = saved.filter(({ source: { name } }) => name === source.name).map(({ title }) => title);
        assert.deepEqual(releaseTitles, ['v2.19.0']);
        assert.equal(saved.length, MAX_PENDING_CANDIDATES);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
