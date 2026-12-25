import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FeedSchema } from './feed-schema.ts';
import { generateAtom, generateRss } from './write-syndication.ts';
import { withSourceIcon } from './source-icons.js';
import { EXTENSION_WINDOW_DAYS, RSS_SOURCES, keepLatestReleases, readJson } from './harvest-rss-sources.js';

export function getPromotableItems(devFeed, archive) {
    const publishedUrls = new Set(archive.items.map((i) => i.url));
    const publishedIds = new Set(archive.items.map((i) => i.id).filter(Boolean));

    const queued = devFeed.items.filter((item) => item.type !== 'promotion'
        && !publishedUrls.has(item.url) && !publishedIds.has(item.id));
    return keepLatestReleases(queued, RSS_SOURCES, archive.items);
}

export const NEWS_REVIEW_DAYS = 14;
const MAX_DAILY_ITEMS = 3;

export function needsReview(item, now = Date.now()) {
    return item.type === 'news' && Date.parse(item.publishedAt) < now - NEWS_REVIEW_DAYS * 86_400_000;
}

function priority(item) {
    if (item.tags.includes('breaking-change')) return -1;
    if (item.tags.includes('release-notes') || isFrameworkUpdate(item)) return 0;
    return item.type === 'news' ? 1 : 2;
}

function isFrameworkUpdate(item) {
    return item.tags.includes('framework-updates');
}

function eligibleItems(items, now) {
    return items.filter(item => !needsReview(item, now) && Date.parse(item.publishedAt) <= now);
}

function comparePriority(a, b) {
    const tier = priority(a) - priority(b);
    if (tier) return tier;
    const sfccFirst = Number(b.tags.includes('sfcc')) - Number(a.tags.includes('sfcc'));
    if (sfccFirst) return sfccFirst;
    const oldestFirst = Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
    return priority(a) === 2 ? oldestFirst : -oldestFirst;
}

export function selectBatch(items, limit = MAX_DAILY_ITEMS, now = Date.now()) {
    const ranked = eligibleItems(items, now).sort(comparePriority);
    if (ranked.every(isFrameworkUpdate)) return ranked.slice(0, limit);

    const firstUpdate = ranked.find(isFrameworkUpdate);
    return ranked.filter(item => item === firstUpdate || !isFrameworkUpdate(item)).slice(0, limit);
}

// The extension hides editorial items older than this, so the live feed drops them too.
// feed-archive.json keeps every published item for the Discover site and RSS/Atom.
export const LIVE_WINDOW_DAYS = EXTENSION_WINDOW_DAYS;

export function liveWindow(archiveFeed, now = Date.now()) {
    const cutoff = now - LIVE_WINDOW_DAYS * 86_400_000;
    return {
        ...archiveFeed,
        items: archiveFeed.items.filter((item) => item.type === 'promotion' || Date.parse(item.publishedAt) >= cutoff),
    };
}

function sameItems(left, right) {
    return JSON.stringify(left.items) === JSON.stringify(right.items);
}

export function mergeAndSortFeed(liveFeed, newItems, timestamp = new Date().toISOString()) {
    const promotions = liveFeed.items.filter((i) => i.type === 'promotion');
    const existingEditorial = liveFeed.items.filter((i) => i.type !== 'promotion');

    const liveUrls = new Set(liveFeed.items.map((i) => i.url));
    const liveIds = new Set(liveFeed.items.map((i) => i.id));

    const additions = [];
    for (const item of newItems) {
        if (!liveUrls.has(item.url) && !liveIds.has(item.id)) {
            liveUrls.add(item.url);
            liveIds.add(item.id);
            additions.push(item);
        }
    }

    const combinedEditorial = [...existingEditorial, ...additions];
    combinedEditorial.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

    const updatedFeed = {
        ...liveFeed,
        updatedAt: timestamp,
        items: [...promotions, ...combinedEditorial],
    };

    // Validate using Zod schema
    FeedSchema.parse(updatedFeed);
    return {
        feed: updatedFeed,
        addedCount: additions.length,
        additions,
    };
}

export async function runPromoteCli(args = process.argv.slice(2), { stdout = process.stdout, now = Date.now() } = {}) {
    let fromPath = 'feed-dev.json';
    let toPath = 'feed-live.json';
    let archivePath = null;
    let rssPath = 'rss.xml';
    let atomPath = 'atom.xml';
    let itemId = null;
    let dryRun = false;
    let listOnly = false;
    let limit = MAX_DAILY_ITEMS;
    let scheduled = false;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--from' && args[i + 1]) fromPath = args[++i];
        else if (args[i] === '--to' && args[i + 1]) toPath = args[++i];
        else if (args[i] === '--archive' && args[i + 1]) archivePath = args[++i];
        else if (args[i] === '--rss' && args[i + 1]) rssPath = args[++i];
        else if (args[i] === '--atom' && args[i + 1]) atomPath = args[++i];
        else if (args[i] === '--item' && args[i + 1]) itemId = args[++i];
        else if (args[i] === '--limit' && args[i + 1]) limit = Number(args[++i]);
        else if (args[i] === '--dry-run') dryRun = true;
        else if (args[i] === '--list') listOnly = true;
        else if (args[i] === '--scheduled') scheduled = true;
    }
    archivePath ??= join(dirname(toPath), 'feed-archive.json');

    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DAILY_ITEMS) {
        throw new Error('--limit must be an integer from 1 to 3');
    }

    const devFeed = JSON.parse(await readFile(fromPath, 'utf8'));
    const liveFeed = JSON.parse(await readFile(toPath, 'utf8'));
    // The archive is the record of everything published. Before it exists, the live feed is that record.
    const archiveFeed = await readJson(archivePath, liveFeed);

    const promotable = getPromotableItems(devFeed, archiveFeed);
    const eligible = eligibleItems(promotable, now);
    const held = promotable.filter(item => !eligible.includes(item));
    let itemsToPromote = selectBatch(eligible, limit, now);

    if (listOnly) {
        stdout.write(`Found ${eligible.length} promotable editorial item(s) in ${fromPath}:\n\n`);
        const remaining = eligible.filter(item => !itemsToPromote.includes(item)).sort(comparePriority);
        [...itemsToPromote, ...remaining].forEach((item, idx) => {
            if (idx === itemsToPromote.length) stdout.write('Remaining queue:\n');
            stdout.write(`[${idx + 1}] ${item.title}\n`);
            stdout.write(`    ID:        ${item.id}\n`);
            stdout.write(`    Published: ${item.publishedAt}\n`);
            stdout.write(`    Source:    ${item.source?.name} (${item.url})\n\n`);
        });
    }
    for (const item of held) {
        const reason = needsReview(item, now) ? 'News needs review' : 'Future publication';
        stdout.write(`${reason}: [${item.id}] ${item.title}\n`);
    }
    if (listOnly) return;

    // A scheduled retry must not consume another batch after a successful push.
    const today = new Date(now);
    const updatedDay = new Date(archiveFeed.updatedAt).toISOString().slice(0, 10);
    if (scheduled && ([0, 6].includes(today.getUTCDay()) || updatedDay === today.toISOString().slice(0, 10))) {
        stdout.write('Outside the weekday publishing window or already published today.\n');
        return;
    }

    if (itemId) {
        // Naming one item explicitly is the editor's reapproval of older news.
        itemsToPromote = promotable.filter((i) => (i.id === itemId || i.url === itemId)
            && Date.parse(i.publishedAt) <= now);
        if (itemsToPromote.length === 0) {
            stdout.write(`No promotable item found with ID or URL "${itemId}".\n`);
            return;
        }
    }

    if (itemsToPromote.length === 0) {
        stdout.write(`No new items to promote from ${fromPath} to ${toPath}.\n`);
        // Items still age out of the live window on days with nothing to publish.
        const trimmed = liveWindow(archiveFeed, now);
        if (!dryRun && !sameItems(trimmed, liveFeed)) {
            const timestamp = new Date(now).toISOString();
            await writeFeeds({ ...trimmed, updatedAt: timestamp }, { ...archiveFeed, updatedAt: timestamp });
            stdout.write(`✓ Dropped items older than ${LIVE_WINDOW_DAYS} days from ${toPath}.\n`);
        }
        return;
    }

    stdout.write(`Promoting ${itemsToPromote.length} item(s) from ${fromPath} to ${toPath}...\n`);
    itemsToPromote.forEach((item) => {
        stdout.write(`  + [${item.id}] ${item.title}\n`);
    });

    if (dryRun) {
        stdout.write('\n[Dry run] No files modified.\n');
        return;
    }

    const { feed: updatedArchive, addedCount } = mergeAndSortFeed(archiveFeed, itemsToPromote, new Date(now).toISOString());
    updatedArchive.items = updatedArchive.items.map(withSourceIcon);
    FeedSchema.parse(updatedArchive);
    await writeFeeds(liveWindow(updatedArchive, now), updatedArchive);

    stdout.write(`\n✓ Successfully promoted ${addedCount} item(s) to ${toPath} and ${archivePath}.\n`);
    stdout.write(`✓ Synchronized ${rssPath} and ${atomPath}.\n`);

    async function writeFeeds(live, archive) {
        FeedSchema.parse(live);
        await writeFile(toPath, `${JSON.stringify(live, null, 2)}\n`);
        await writeFile(archivePath, `${JSON.stringify(archive, null, 2)}\n`);
        // RSS and Atom readers get the full archive, like the Discover site.
        await writeFile(rssPath, generateRss(archive));
        await writeFile(atomPath, generateAtom(archive));
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await runPromoteCli();
}
