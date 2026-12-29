import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { francAll } from 'franc-min';

// Terms that tie a post to Salesforce B2C Commerce (SFCC), not to Salesforce in general.
const SFCC_KEYWORDS = [
    'b2c commerce',
    'b2c-commerce',
    'commerce cloud',
    'commerce-cloud',
    'sfcc',
    'sfra',
    'pwa kit',
    'pwa-kit',
    'composable storefront',
    'storefront',
    'ecdn',
    'scapi',
    'ocapi',
    'managed runtime',
]

// Terms that tie general ecommerce news to agentic or AI-driven commerce, the scope of the news sources.
const AGENTIC_COMMERCE_KEYWORDS = [
    'agentic',
    'agentforce',
    'ai agent',
    'shopping agent',
    'ai shopping',
    'ai purchases',
    'ai-powered commerce',
    'conversational commerce',
    'commerce protocol',
    'chatgpt',
    'salesforce',
    'commerce cloud',
]

// WordPress feeds append "The post <title> appeared first on <site>." to every description.
export function stripFeedFooter(text) {
    return text.replace(/\s*The post .+ appeared first on .+$/i, '').trim();
}

export function slugify(text) {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 100).replace(/-$/, '') || 'candidate-item';
}

export function cleanText(text) {
    if (!text) return '';
    return text
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

export function parseAtomEntries(xmlString) {
    const entries = [];
    const entryBlocks = xmlString.match(/<entry[\s\S]*?<\/entry>/gi) || [];

    for (const block of entryBlocks) {
        const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const links = block.match(/<link\b[^>]*\bhref=["'][^"']+["'][^>]*>/gi) ?? [];
        const alternate = links.find(link => /\brel=["']alternate["']/i.test(link))
            ?? links.find(link => !/\brel=/i.test(link));
        const linkMatch = alternate?.match(/\bhref=["']([^"']+)["']/i) ?? block.match(/<link>([^<]+)<\/link>/i);
        const updatedMatch = block.match(/<published\b[^>]*>([\s\S]*?)<\/published>/i)
            ?? block.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i);
        const summaryMatch = block.match(/<(?:summary|content)[^>]*>([\s\S]*?)<\/(?:summary|content)>/i);

        const title = cleanText(titleMatch ? titleMatch[1] : '');
        const url = cleanText(linkMatch?.[1]);
        const publishedAt = updatedMatch?.[1].trim();
        if (!Number.isFinite(Date.parse(publishedAt))) continue;
        const rawSummary = cleanText(summaryMatch ? summaryMatch[1] : '');
        const summary = rawSummary.slice(0, 260) || title;

        if (title && url) {
            entries.push({ title, url, publishedAt, summary });
        }
    }

    return entries;
}

export function parseRssItems(xmlString) {
    const items = [];
    const itemBlocks = xmlString.match(/<item[\s\S]*?<\/item>/gi) || [];

    for (const block of itemBlocks) {
        const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch = block.match(/<(?:pubDate|dc:date)[^>]*>([\s\S]*?)<\/(?:pubDate|dc:date)>/i);
        const descMatch = block.match(/<(?:description|content:encoded)[^>]*>([\s\S]*?)<\/(?:description|content:encoded)>/i);
        const categoryMatches = [...block.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/gi)].map((m) => cleanText(m[1]));

        const title = cleanText(titleMatch ? titleMatch[1] : '');
        const url = linkMatch ? cleanText(linkMatch[1]) : '';
        const timestamp = Date.parse(cleanText(dateMatch?.[1]));
        if (!Number.isFinite(timestamp)) continue;
        const publishedAt = new Date(timestamp).toISOString();
        const rawSummary = stripFeedFooter(cleanText(descMatch ? descMatch[1] : ''));
        const summary = rawSummary.slice(0, 260) || title;

        if (title && url) {
            items.push({
                title,
                url,
                publishedAt,
                summary,
                categories: categoryMatches,
            });
        }
    }

    return items;
}

export function stripMarkdown(text) {
    return (text || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/:[a-z0-9_+-]+:/g, ' ')
        .replace(/[#*_`>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Reads the GitHub Releases API, which lists stable releases that the Atom feed pushes out with nightly builds.
export function parseGithubReleases(jsonText) {
    const releases = JSON.parse(jsonText);
    if (!Array.isArray(releases)) return [];
    return releases
        .filter((release) => !release.draft && !release.prerelease && release.html_url && release.published_at)
        .map((release) => {
            const name = cleanText(release.name || release.tag_name);
            const version = release.tag_name?.match(/\d+\.\d+\.\d+/)?.[0];
            const title = version && !name.includes(version) ? `${version} ${name}` : name;
            return {
                title,
                url: release.html_url,
                publishedAt: new Date(release.published_at).toISOString(),
                summary: stripMarkdown(release.body).slice(0, 260) || title,
            };
        });
}

export function matchesKeywords(text, keywords = SFCC_KEYWORDS) {
    const lower = text.toLowerCase();
    return keywords.some((kw) => lower.includes(kw));
}

export function isSfccRelated(entry) {
    // Small-business posts reuse commerce words but are not about the platform.
    if (entry.url.includes('/small-business/')) return false;
    // Match the URL path only: a host such as agenticstorefront.com says nothing about the post.
    const path = URL.canParse(entry.url) ? new URL(entry.url).pathname : entry.url;
    const text = `${entry.title} ${entry.summary ?? ''} ${path} ${(entry.categories || []).join(' ')}`;
    // "Agentic storefront" is a product and blog name, not a sign of SFCC content.
    return matchesKeywords(text.replace(/agentic[\s-]storefronts?/gi, ''));
}

// For trade-press feeds: keep agentic and AI commerce news, drop earnings, logistics, and general retail stories.
export function isAgenticCommerceNews(entry) {
    const text = `${entry.title} ${entry.summary ?? ''}`;
    return matchesKeywords(text, AGENTIC_COMMERCE_KEYWORDS);
}

// Keeps x.y.0 releases. Patch releases are too frequent and too small for the feed.
export function isMinorRelease(entry) {
    return /\d+\.\d+\.0$/.test(decodeURIComponent(entry.url));
}

// The B2C tooling repo tags every package; only the CLI release covers the whole toolchain.
export function isB2cCliMinorRelease(entry) {
    return /@salesforce\/b2c-cli@\d+\.\d+\.0$/.test(decodeURIComponent(entry.url));
}

// Search posts that matter to storefront teams: AI search, crawling, structured data, and shopping.
const STOREFRONT_SEARCH_KEYWORDS = [
    'ai search',
    'ai mode',
    'ai overviews',
    'generative ai',
    'crawl',
    'googlebot',
    'cdn',
    'structured data',
    'merchant',
    'shopping',
    'product',
    'ecommerce',
    'core web vitals',
]

export function isStorefrontSearchPost(entry) {
    return matchesKeywords(`${entry.title} ${entry.summary ?? ''}`, STOREFRONT_SEARCH_KEYWORDS);
}

// Title-only agent commerce check for high-volume feeds where summaries mention AI in passing.
const AGENT_COMMERCE_TITLE = /agentic|ai agents?|shopping agents?|agent-led|ai shopping|agent payments|x402/i;

export function hasAgentCommerceTitle(entry) {
    return AGENT_COMMERCE_TITLE.test(entry.title);
}

// Real non-English text scores English near 0.65; misread English scores above 0.9.
const ENGLISH_MIN_SCORE = 0.85;

export function isEnglish(entry) {
    if (!entry) return false;
    try {
        const url = new URL(entry.url);
        if (/(?:-|\/)(?:jp|ja|cn|zh|ko|es|fr|de|pt|ru)(?:$|\/)/i.test(url.pathname)) return false;
        for (const key of ['lang', 'language', 'locale']) {
            const language = url.searchParams.get(key);
            if (language && !/^en(?:[-_]|$)/i.test(language)) return false;
        }
    } catch {
        // Text-only entries can still be checked before URL validation.
    }
    const fields = [cleanText(entry.title || ''), cleanText(entry.summary || '')];
    for (const text of fields) {
        const latinLetters = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
        const otherLetters = text.match(/(?!\p{Script=Latin})\p{Letter}/gu)?.length ?? 0;
        // Allow foreign terms in English text, but reject predominantly foreign scripts.
        if (otherLetters > latinLetters) return false;
    }
    // Short release names do not provide enough text for reliable detection.
    const scores = francAll([...new Set(fields)].join(' '), { minLength: 40 });
    if (scores[0][0] === 'und') return true;
    // Short English text can score slightly higher as French or Spanish, so accept close runners-up.
    const english = scores.find(([language]) => language === 'eng');
    return (english?.[1] ?? 0) >= ENGLISH_MIN_SCORE;
}

const NEXT_RELEASE_TITLE = /^next\.js \d+\.\d+$/i;

export function withFrameworkTopic(tags, sourceName, title) {
    if (tags.includes('framework-updates') || tags.includes('nightly')) return tags;
    const isRelease = FRAMEWORK_RELEASE_SOURCES.has(sourceName)
        || (sourceName === 'Next.js' && NEXT_RELEASE_TITLE.test(title))
        || (tags.includes('sfcc') && (
            /^B2C Commerce \d+\.\d+\b/i.test(title)
            || /\bB2C Commerce\b.*\brelease\b/i.test(title)
        ));
    return isRelease && tags.length < 8 ? [...tags, 'framework-updates'] : tags;
}

export function normalizeCandidate(entry, source, defaultTags = ['sfcc', 'commerce']) {
    return {
        id: slugify(`${source.name}-${entry.title}`),
        type: source.itemType ?? 'article',
        title: entry.title.slice(0, 120),
        summary: (entry.summary || entry.title).slice(0, 280),
        url: entry.url,
        source: {
            name: source.name,
            url: source.url,
        },
        publishedAt: entry.publishedAt,
        tags: withFrameworkTopic(defaultTags, source.name, entry.title),
        cta: {
            label: 'Read update',
        },
    };
}

// Rejections live beside the candidates file so the harvester can skip them on later runs.
export function rejectedPathFor(candidatesPath) {
    return join(dirname(candidatesPath), 'rejected-candidates.json');
}

export async function loadRejectedUrls(filePath) {
    const parsed = await readJson(filePath, { urls: [] });
    if (!Array.isArray(parsed.urls)) throw new Error(`Invalid rejection list: ${filePath}`);
    return new Set(parsed.urls);
}

export async function recordRejection(filePath, url) {
    const urls = await loadRejectedUrls(filePath);
    urls.add(url);
    await writeFile(filePath, `${JSON.stringify({ urls: [...urls].sort() }, null, 2)}\n`);
}

export function mergeCandidates(existingCandidates = [], newEntries = [], knownUrls = new Set()) {
    existingCandidates = existingCandidates.filter(item => !knownUrls.has(item.url));
    const seenUrls = new Set([...knownUrls]);
    const seenIds = new Set(existingCandidates.map((c) => c.id));
    existingCandidates.forEach((c) => seenUrls.add(c.url));

    const additions = [];
    for (const item of newEntries) {
        if (!seenUrls.has(item.url) && !seenIds.has(item.id)) {
            seenUrls.add(item.url);
            seenIds.add(item.id);
            additions.push(item);
        }
    }

    return {
        additions,
        candidates: [...additions, ...existingCandidates],
    };
}

// The extension hides items whose publishedAt is older than this, so older items are never harvested.
export const EXTENSION_WINDOW_DAYS = 60;

// Review candidates arrive gradually: at most this many new ones per run, and none while
// the review list already holds MAX_PENDING_CANDIDATES.
export const DAILY_CANDIDATE_LIMIT = 3;
export const MAX_PENDING_CANDIDATES = 15;

// Newest first, taking one item from each source in turn, so one busy source cannot fill the day.
export function interleaveBySource(candidates) {
    const groups = new Map();
    const newestFirst = [...candidates].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    for (const candidate of newestFirst) {
        const name = candidate.source?.name ?? '';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(candidate);
    }
    const queues = [...groups.values()];
    const ordered = [];
    while (queues.some((queue) => queue.length > 0)) {
        for (const queue of queues) {
            if (queue.length > 0) ordered.push(queue.shift());
        }
    }
    return ordered;
}

export const RSS_SOURCES = [
    {
        name: 'PWA Kit Releases',
        url: 'https://github.com/SalesforceCommerceCloud/pwa-kit/releases.atom',
        feedUrl: 'https://api.github.com/repos/SalesforceCommerceCloud/pwa-kit/releases?per_page=30',
        type: 'github-releases',
        tags: ['pwa-kit', 'release-notes', 'sfcc', 'framework-updates'],
        filter: (entry) => !entry.url.includes('nightly') && !entry.title.toLowerCase().includes('nightly'),
        titlePrefix: 'PWA Kit ',
        // Official SFCC releases skip review and go straight to the publish queue.
        autoAccept: true,
    },
    {
        name: 'Salesforce Developers Blog',
        addedAt: '2026-09-17',
        url: 'https://developer.salesforce.com/blogs/feed',
        feedUrl: 'https://developer.salesforce.com/blogs/feed',
        type: 'rss',
        tags: ['sfcc', 'developer-tools', 'salesforce'],
        filter: isSfccRelated,
    },
    {
        name: 'Salesforce Commerce Blog',
        addedAt: '2026-09-16',
        url: 'https://www.salesforce.com/blog/category/ecommerce/',
        feedUrl: 'https://www.salesforce.com/blog/category/ecommerce/feed/',
        type: 'rss',
        tags: ['sfcc', 'strategy', 'ecommerce'],
        filter: isSfccRelated,
    },
    {
        // Every post covers SFCC, so no term filter.
        name: 'Rhino Inquisitor',
        addedAt: '2026-11-10',
        url: 'https://rhino-inquisitor.com/archive/',
        feedUrl: 'https://rhino-inquisitor.com/index.xml',
        type: 'rss',
        tags: ['sfcc', 'developer-tools'],
    },
    {
        name: 'ForkPoint',
        addedAt: '2026-11-10',
        url: 'https://forkpoint.com/articles/',
        feedUrl: 'https://forkpoint.com/rss.xml',
        type: 'rss',
        tags: ['sfcc', 'strategy'],
        filter: isSfccRelated,
    },
    {
        name: 'Agentic Storefront',
        addedAt: '2026-11-10',
        url: 'https://agenticstorefront.com/categories/agentic-commerce/',
        feedUrl: 'https://agenticstorefront.com/rss.xml',
        type: 'rss',
        tags: ['sfcc', 'agentic-commerce'],
        filter: isSfccRelated,
    },
    {
        // The commerce topic covers only commerce, so no term filter.
        name: 'Salesforce News',
        addedAt: '2026-12-03',
        url: 'https://www.salesforce.com/news/topics/commerce/',
        feedUrl: 'https://www.salesforce.com/news/topics/commerce/feed/',
        type: 'rss',
        itemType: 'news',
        tags: ['commerce', 'salesforce'],
    },
    {
        name: 'Digital Commerce 360',
        addedAt: '2026-12-03',
        url: 'https://www.digitalcommerce360.com/topic/technology/',
        feedUrl: 'https://www.digitalcommerce360.com/topic/technology/feed/',
        type: 'rss',
        itemType: 'news',
        tags: ['ecommerce', 'agentic-commerce'],
        filter: isAgenticCommerceNews,
    },
    {
        name: 'Storefront Next Releases',
        addedAt: '2026-12-07',
        url: 'https://github.com/SalesforceCommerceCloud/storefront-next-template/releases',
        feedUrl: 'https://api.github.com/repos/SalesforceCommerceCloud/storefront-next-template/releases?per_page=30',
        type: 'github-releases',
        tags: ['storefront-next', 'release-notes', 'sfcc', 'framework-updates'],
        filter: isMinorRelease,
        titlePrefix: 'Storefront Next ',
        // Official SFCC template releases skip review and go straight to the publish queue.
        autoAccept: true,
    },
    {
        name: 'Commerce SDK Isomorphic Releases',
        addedAt: '2026-12-07',
        url: 'https://github.com/SalesforceCommerceCloud/commerce-sdk-isomorphic/releases',
        feedUrl: 'https://api.github.com/repos/SalesforceCommerceCloud/commerce-sdk-isomorphic/releases?per_page=30',
        type: 'github-releases',
        tags: ['scapi', 'release-notes', 'sfcc', 'framework-updates'],
        filter: isMinorRelease,
        titlePrefix: 'Commerce SDK Isomorphic ',
    },
    {
        name: 'Commerce SDK Releases',
        addedAt: '2026-12-07',
        url: 'https://github.com/SalesforceCommerceCloud/commerce-sdk/releases',
        feedUrl: 'https://api.github.com/repos/SalesforceCommerceCloud/commerce-sdk/releases?per_page=30',
        type: 'github-releases',
        tags: ['scapi', 'release-notes', 'sfcc', 'framework-updates'],
        filter: isMinorRelease,
        titlePrefix: 'Commerce SDK ',
    },
    {
        name: 'B2C Developer Tooling Releases',
        addedAt: '2026-12-07',
        url: 'https://github.com/SalesforceCommerceCloud/b2c-developer-tooling/releases',
        feedUrl: 'https://api.github.com/repos/SalesforceCommerceCloud/b2c-developer-tooling/releases?per_page=60',
        type: 'github-releases',
        tags: ['developer-tools', 'release-notes', 'sfcc', 'framework-updates'],
        filter: isB2cCliMinorRelease,
        // Release names list every package; the tag carries the CLI version.
        formatTitle: (entry) => `B2C CLI ${decodeURIComponent(entry.url).match(/b2c-cli@([\d.]+)$/)[1]}`,
    },
    {
        name: 'Universal Commerce Protocol Releases',
        addedAt: '2026-12-07',
        url: 'https://github.com/Universal-Commerce-Protocol/ucp/releases',
        feedUrl: 'https://api.github.com/repos/Universal-Commerce-Protocol/ucp/releases?per_page=30',
        type: 'github-releases',
        tags: ['agentic-commerce', 'ucp', 'release-notes'],
        formatTitle: (entry) => `Universal Commerce Protocol ${entry.title.replace(/^Release\s+/i, '')}`,
    },
    {
        name: 'Practical Ecommerce',
        addedAt: '2026-12-07',
        url: 'https://www.practicalecommerce.com/',
        feedUrl: 'https://www.practicalecommerce.com/feed',
        type: 'rss',
        tags: ['ecommerce', 'strategy'],
        // Weekly tool roundups and monthly content-idea lists are listings, not articles.
        filter: (entry) => !/new ecommerce tools|content marketing ideas/i.test(entry.title),
    },
    {
        name: 'Baymard Institute',
        addedAt: '2026-12-07',
        url: 'https://baymard.com/blog',
        feedUrl: 'https://baymard.com/blog/feed.xml',
        type: 'rss',
        tags: ['ecommerce', 'ux', 'research'],
        // "... With Baymard" posts are customer case studies that advertise the service.
        filter: (entry) => !/with baymard/i.test(entry.title),
    },
    {
        name: 'Payments Dive',
        addedAt: '2026-12-07',
        url: 'https://www.paymentsdive.com/',
        feedUrl: 'https://www.paymentsdive.com/feeds/news/',
        type: 'rss',
        itemType: 'news',
        tags: ['payments', 'agentic-commerce'],
        // Paths under /spons/ are sponsored content.
        filter: (entry) => !entry.url.includes('/spons/') && isAgenticCommerceNews(entry),
    },
    {
        name: 'Google Search Central',
        addedAt: '2026-12-07',
        url: 'https://developers.google.com/search/blog',
        feedUrl: 'https://developers.google.com/search/blog/feed.xml',
        type: 'rss',
        tags: ['seo', 'ai-search'],
        filter: isStorefrontSearchPost,
    },
    {
        name: 'Constructor',
        addedAt: '2026-12-07',
        url: 'https://constructor.com/blog',
        feedUrl: 'https://constructor.com/blog/rss.xml',
        type: 'rss',
        tags: ['search', 'agentic-commerce'],
        // Buyer's guides and per-vertical solution pages are vendor marketing.
        filter: (entry) => (isAgenticCommerceNews(entry) || isStorefrontSearchPost(entry))
            && !/buyer.?s guide|best .*platforms|ideal search and discovery solution/i.test(entry.title),
        formatTitle: (entry) => entry.title.replace(/\s*\|\s*Constructor$/i, ''),
    },
    {
        name: 'PaymentsJournal',
        addedAt: '2026-12-07',
        url: 'https://www.paymentsjournal.com/',
        feedUrl: 'https://www.paymentsjournal.com/feed/',
        type: 'rss',
        itemType: 'news',
        tags: ['payments', 'agentic-commerce'],
        // The feed carries about 60 posts a month of general banking news, so match titles only.
        filter: hasAgentCommerceTitle,
    },
    {
        name: 'Next.js',
        addedAt: '2026-12-07',
        url: 'https://nextjs.org/blog',
        feedUrl: 'https://nextjs.org/feed.xml',
        type: 'rss',
        tags: ['nextjs', 'performance', 'storefront'],
        // Keep minor releases and performance posts; security notices are advisories, not articles.
        filter: (entry) => !/security/i.test(entry.title)
            && (NEXT_RELEASE_TITLE.test(entry.title)
                || /javascript|navigation|performance|caching|rendering|bundle|hydration/i.test(entry.title)),
    },
    {
        name: 'Cloudflare',
        addedAt: '2026-12-07',
        url: 'https://blog.cloudflare.com/',
        feedUrl: 'https://blog.cloudflare.com/rss/',
        type: 'rss',
        tags: ['agentic-commerce', 'bots', 'cdn'],
        // Most posts cover security and networking; storefront teams need the agent and bot posts.
        filter: (entry) => /\bagents?\b|\bbots?\b|crawl/i.test(entry.title),
    },
    {
        name: 'Search Engine Journal',
        addedAt: '2026-12-07',
        url: 'https://www.searchenginejournal.com/',
        feedUrl: 'https://www.searchenginejournal.com/feed/',
        type: 'rss',
        tags: ['seo', 'ai-search', 'ecommerce'],
        filter: (entry) => /structured data|shopping|ecommerce|e-commerce|retailer|merchant|product (?:page|feed)|store/i.test(entry.title)
            && !/\[(?:free event|webinar|sponsored)\]/i.test(entry.title)
            && !entry.url.includes('/sponsored'),
        // Titles end with author handles such as "via @sejournal, @MattGSouthern".
        formatTitle: (entry) => entry.title.replace(/\s+via @sejournal.*$/i, ''),
    },
    {
        name: 'Retail Technology Innovation Hub',
        addedAt: '2026-12-18',
        url: 'https://retailtechinnovationhub.com/',
        feedUrl: 'https://retailtechinnovationhub.com/home?format=rss',
        type: 'rss',
        itemType: 'news',
        tags: ['retail', 'agentic-commerce'],
        // Named merchant deployments of agent shopping and AI search; skip weekly roundups.
        filter: (entry) => (hasAgentCommerceTitle(entry) || /\bAI search\b/i.test(entry.title))
            && !/biggest retail technology stories|week in numbers|innovation week/i.test(entry.title),
    },
    {
        name: 'ChannelX',
        addedAt: '2026-12-18',
        url: 'https://channelx.world/',
        feedUrl: 'https://channelx.world/feed/',
        type: 'rss',
        itemType: 'news',
        tags: ['marketplaces', 'agentic-commerce'],
        filter: (entry) => hasAgentCommerceTitle(entry) || /\bAI (?:orders|shopping|does (?:the )?shopping)\b|Alexa Shopping|Agent Gateway/i.test(entry.title),
    },
    {
        name: 'Web Performance Calendar',
        addedAt: '2026-12-18',
        url: 'https://calendar.perfplanet.com/',
        feedUrl: 'https://calendar.perfplanet.com/feed/',
        type: 'rss',
        tags: ['performance', 'core-web-vitals'],
        // Every post is a practitioner write-up on web performance; it publishes daily in December only.
    },
    {
        name: 'Smashing Magazine',
        addedAt: '2026-12-18',
        url: 'https://www.smashingmagazine.com/',
        feedUrl: 'https://www.smashingmagazine.com/feed/',
        type: 'rss',
        tags: ['frontend', 'ux'],
        filter: (entry) => /e-?commerce|checkout|shopping|product (?:page|listing)|core web vitals|\bINP\b|\bLCP\b|performance|cross-browser|form (?:design|validation)/i.test(entry.title)
            && !/wallpapers|^meet /i.test(entry.title),
    },
    {
        name: 'WebKit',
        addedAt: '2026-12-18',
        url: 'https://webkit.org/blog/',
        feedUrl: 'https://webkit.org/feed/',
        type: 'rss',
        tags: ['safari', 'browsers', 'privacy'],
        // Safari feature releases and privacy changes affect storefronts; Technology Preview notes do not.
        filter: (entry) => /WebKit Features in Safari|privacy|payment|passkey|autofill|tracking|identity/i.test(entry.title)
            && !/Technology Preview/i.test(entry.title),
    },
];

const FRAMEWORK_RELEASE_SOURCES = new Set(RSS_SOURCES
    .filter(source => source.tags.includes('framework-updates'))
    .map(source => source.name));

// Retries absorb short network errors and brief 403/5xx responses from busy or rate-limiting
// sites. Each wait is longer than the last: 5 s, then 15 s with the default delay.
export const FETCH_RETRY_DELAY_MS = 5_000;
export const FETCH_RETRIES = 2;

export async function fetchWithRetry(url, options, fetchImpl = fetch, retryDelayMs = FETCH_RETRY_DELAY_MS, retries = FETCH_RETRIES) {
    for (let attempt = 0; ; attempt++) {
        try {
            const res = await fetchImpl(url, options);
            if (res.ok || res.status === 404 || attempt === retries) return res;
        } catch (error) {
            if (attempt === retries) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (2 * attempt + 1)));
    }
}

// Node reports network failures as "fetch failed" and keeps the reason in `cause`.
export function describeFetchError(error) {
    const cause = error?.cause;
    const detail = cause?.code ?? cause?.message;
    return detail ? `${error.message} (${detail})` : error.message;
}

// A release source offers only its newest release: older versions are superseded by it.
function perRunLimit(source) {
    return source.type === 'github-releases' ? 1 : (source.maxPerRun ?? 5);
}

function latestFirst(entries, source) {
    if (source.type !== 'github-releases') return entries;
    return [...entries].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

// Next.js publishes tutorials and releases on the same RSS feed.
export function releaseSeries(item, sources = RSS_SOURCES) {
    const name = item.source?.name;
    if (name === 'Next.js' && (NEXT_RELEASE_TITLE.test(item.title) || item.tags?.includes('framework-updates'))) return name;
    return sources.some(source => source.type === 'github-releases' && source.name === name) ? name : undefined;
}

// Keeps only the newest pending candidate from each release source, so a release that
// arrives while an older one still waits for review replaces it.
export function keepLatestReleases(candidates, sources = RSS_SOURCES, known = []) {
    const newest = new Map();
    for (const candidate of [...known, ...candidates]) {
        const name = releaseSeries(candidate, sources);
        if (!name) continue;
        const current = newest.get(name);
        if (!current || Date.parse(candidate.publishedAt) > Date.parse(current.publishedAt)) newest.set(name, candidate);
    }
    return candidates.filter(candidate => {
        const name = releaseSeries(candidate, sources);
        return !name || newest.get(name) === candidate;
    });
}

// Failed fetches and feeds with no parsable entries are pushed to `failures`
// so the caller can fail the run instead of silently harvesting nothing.
export async function harvestFromSources(sources = RSS_SOURCES, fetchImpl = fetch, failures = [], retryDelayMs = FETCH_RETRY_DELAY_MS) {
    const harvested = [];
    const oldest = Date.now() - EXTENSION_WINDOW_DAYS * 86_400_000;

    for (const source of sources) {
        try {
            const headers = { 'User-Agent': 'DWithEase-Discover-Harvester/1.0' };
            if (source.type === 'github-releases' && process.env.GITHUB_TOKEN) {
                headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
            }
            const res = await fetchWithRetry(source.feedUrl, { headers }, fetchImpl, retryDelayMs);
            if (!res.ok) {
                failures.push(`${source.name}: HTTP ${res.status}`);
                continue;
            }
            const text = await res.text();
            const parse = { atom: parseAtomEntries, 'github-releases': parseGithubReleases }[source.type] ?? parseRssItems;
            const entries = parse(text);
            if (entries.length === 0) {
                failures.push(`${source.name}: no entries parsed`);
                continue;
            }
            // A new source starts from the day it was added, so it does not flood review with its backlog.
            const since = Math.max(oldest, source.addedAt ? Date.parse(source.addedAt) : 0);
            const englishEntries = entries.filter((entry) => isEnglish(entry) && Date.parse(entry.publishedAt) >= since);
            const filtered = source.filter ? englishEntries.filter(source.filter) : englishEntries;
            for (const entry of latestFirst(filtered, source).slice(0, perRunLimit(source))) {
                const title = source.formatTitle
                    ? source.formatTitle(entry)
                    : source.titlePrefix && !entry.title.startsWith(source.titlePrefix)
                        ? `${source.titlePrefix}${entry.title}`
                        : entry.title;
                const candidate = normalizeCandidate({ ...entry, title }, source, source.tags);
                if (source.autoAccept) {
                    // Reuse a complete change description only when the release notes supply one.
                    const sentence = entry.summary.match(/^.{15,240}?[.!?](?=\s|$)/)?.[0];
                    candidate.summary = sentence && /\b(adds?|fix(?:es)?|removes?|changes?|supports?|updates?|improves?)\b/i.test(sentence)
                        ? sentence
                        : `${candidate.title} is available. See the official release notes for changes and upgrade guidance.`;
                }
                harvested.push(candidate);
            }
        } catch (err) {
            failures.push(`${source.name}: ${describeFetchError(err)}`);
        }
    }

    return harvested;
}

export async function readJson(filePath, fallback) {
    try {
        return JSON.parse(await readFile(filePath, 'utf8'));
    } catch (error) {
        if (error.code === 'ENOENT') return fallback;
        throw new Error(`Cannot read ${filePath}: ${error.message}`, { cause: error });
    }
}

async function queueTrustedItems({ feedPath, sources, fetchImpl, knownUrls, feed, published, log, retryDelayMs }) {
    // Imported lazily because curate.js imports this module.
    const { addItemToFeed, normalizeCuratedItem } = await import('./curate.js');
    const failures = [];
    const fetched = await harvestFromSources(sources, fetchImpl, failures, retryDelayMs);
    const items = keepLatestReleases(fetched, sources, [...feed.items, ...published])
        .filter(({ url }) => !knownUrls.has(url));

    if (items.length === 0) {
        log('RSS Harvester: No new trusted items to queue.');
    } else {
        for (const item of items) feed = addItemToFeed(feed, normalizeCuratedItem(item), published);
        await writeFile(feedPath, `${JSON.stringify(feed, null, 2)}\n`);
        log(`RSS Harvester: Queued ${items.length} trusted item(s) in ${feedPath}`);
    }

    if (failures.length > 0) {
        throw new Error(`RSS Harvester: ${failures.length} source(s) failed:\n${failures.join('\n')}`);
    }
    return { additions: items };
}

export async function runHarvestCli(
    args = process.argv.slice(2),
    { sources = RSS_SOURCES, fetchImpl = fetch, log = console.log, retryDelayMs = FETCH_RETRY_DELAY_MS } = {},
) {
    let candidatesPath = 'harvested-candidates.json';
    let previousPath = null;
    let trustedOnly = false;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--previous' && args[i + 1]) previousPath = args[++i];
        else if (args[i] === '--trusted-only') trustedOnly = true;
        else if (!args[i].startsWith('--')) candidatesPath = args[i];
    }

    // Feeds and the rejection list sit beside the candidates file.
    const directory = dirname(candidatesPath);
    const existingData = await readJson(candidatesPath, { candidates: [] });
    const feedPath = join(directory, 'feed-dev.json');
    const feed = await readJson(feedPath, { items: [] });
    const live = await readJson(join(directory, 'feed-live.json'), { items: [] });
    const archive = await readJson(join(directory, 'feed-archive.json'), { items: [] });
    const published = [...archive.items, ...live.items];
    const known = [...feed.items, ...published];
    const knownUrls = new Set(known.map(item => item.url));
    for (const url of await loadRejectedUrls(rejectedPathFor(candidatesPath))) knownUrls.add(url);

    if (trustedOnly) {
        return queueTrustedItems({
            feedPath,
            feed,
            published,
            sources: sources.filter(({ autoAccept }) => autoAccept),
            fetchImpl,
            knownUrls,
            log,
            retryDelayMs,
        });
    }

    // Candidates from an unmerged bot branch are carried over so a rebuilt branch loses nothing.
    const previous = previousPath ? (await readJson(previousPath, { candidates: [] })).candidates ?? [] : [];

    const failures = [];
    const harvestedAt = new Date().toISOString();
    const newCandidates = (await harvestFromSources(sources.filter(({ autoAccept }) => !autoAccept), fetchImpl, failures, retryDelayMs))
        .map((candidate) => ({ ...candidate, harvestedAt }));

    // Reconcile past decisions and superseded releases before counting free slots.
    const pending = mergeCandidates(existingData.candidates, previous, knownUrls);
    pending.candidates = keepLatestReleases(pending.candidates, sources, known);
    const room = Math.max(0, Math.min(DAILY_CANDIDATE_LIMIT, MAX_PENDING_CANDIDATES - pending.candidates.length));
    const fresh = interleaveBySource(mergeCandidates(pending.candidates,
        keepLatestReleases(newCandidates, sources, [...known, ...pending.candidates]), knownUrls).additions);
    // A newer release replaces the pending one from its source, so it does not need free room.
    const waitingReleases = new Set(pending.candidates.map(item => releaseSeries(item, sources)).filter(Boolean));
    const replacements = fresh.filter(item => waitingReleases.has(releaseSeries(item, sources)));
    const others = fresh.filter((candidate) => !replacements.includes(candidate));
    const picked = [...replacements, ...others.slice(0, room)];
    const candidates = keepLatestReleases([...picked, ...pending.candidates], sources);
    const result = {
        additions: [...picked, ...pending.additions].filter((candidate) => candidates.includes(candidate)),
        candidates,
    };

    if (fresh.length > picked.length) {
        log(`RSS Harvester: Held back ${fresh.length - picked.length} new candidate(s): ${pending.candidates.length} already wait for review (limit ${DAILY_CANDIDATE_LIMIT} a day, ${MAX_PENDING_CANDIDATES} waiting).`);
    }
    if (result.additions.length === 0 && candidates.length === existingData.candidates.length) {
        log('RSS Harvester: No new candidate articles found.');
    } else {
        const output = {
            harvestedAt,
            candidates: result.candidates,
        };
        await writeFile(candidatesPath, `${JSON.stringify(output, null, 2)}\n`);
        log(`RSS Harvester: Added ${result.additions.length} new candidates to ${candidatesPath}`);
    }

    if (failures.length > 0) {
        throw new Error(`RSS Harvester: ${failures.length} source(s) failed:\n${failures.join('\n')}`);
    }
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    // No top-level await: the trusted path imports curate.js, which imports this module,
    // and that import cannot finish while this module is still evaluating.
    runHarvestCli().catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
