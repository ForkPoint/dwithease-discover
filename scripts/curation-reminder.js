import { pathToFileURL } from 'node:url';
import { keepLatestReleases, loadRejectedUrls, mergeCandidates, readJson, rejectedPathFor, RSS_SOURCES } from './harvest-rss-sources.js';
import { getPromotableItems, needsReview } from './promote-feed.js';

export const STALE_DAYS = 3;

// Candidates without a harvestedAt stamp predate the stamp and count as waiting.
export function staleCandidates(candidates, nowMs = Date.now(), staleDays = STALE_DAYS) {
    const cutoff = nowMs - staleDays * 86_400_000;
    return candidates.filter(({ harvestedAt }) => !harvestedAt || Date.parse(harvestedAt) <= cutoff);
}

export function queuedItems(devItems = [], archivedItems = []) {
    return getPromotableItems({ items: devItems }, { items: archivedItems });
}

// Returns the issue body, or an empty string when nothing needs attention.
export function reminderBody({ candidates = [], devItems = [], liveItems = [], stalePrs = '', rssPrNumber }, nowMs = Date.now()) {
    const stale = staleCandidates(candidates, nowMs);
    const queued = queuedItems(devItems, liveItems);
    const held = queued.filter(item => needsReview(item, nowMs));
    const queueEmpty = queued.length === 0;
    if (stale.length === 0 && !stalePrs && !queueEmpty && !held.length) return '';

    const sections = [];
    if (queueEmpty) {
        sections.push(candidates.length > 0 || stalePrs
            ? 'The publish queue is empty. Curate the items below so the next publish run has something to send.'
            : 'The publish queue is empty and the harvesters found nothing new. Add articles by hand with `npm run curate`.');
    }
    if (stale.length) {
        sections.push(`${stale.length} of ${candidates.length} candidates have waited at least ${STALE_DAYS} days.`);
    }
    if (held.length) {
        sections.push('News held for a freshness review. Reapprove or retire each item.\n'
            + held.map(item => `- ${item.publishedAt.slice(0, 10)} · ${item.title} (${item.id})`).join('\n'));
    }
    const lines = (queueEmpty ? candidates : stale).map(({ title, id, source, harvestedAt }) => {
        const detail = [source?.name, harvestedAt && 'harvested ' + harvestedAt.slice(0, 10)].filter(Boolean).join(' · ');
        return `- ${title} (${id})${detail ? ' · ' + detail : ''}`;
    }).join('\n');
    if (lines) {
        const location = rssPrNumber ? ` on main and in #${rssPrNumber}` : ' on main';
        sections.push(`Candidates to review${location}:\n${lines}`);
    }
    if (stalePrs) sections.push(`Bot PRs to review:\n${stalePrs}`);
    return `${sections.join('\n\n')}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [candidatesPath = 'harvested-candidates.json', devPath = 'feed-dev.json', livePath = 'feed-archive.json', pendingPath] = process.argv.slice(2);
    const devItems = (await readJson(devPath, { items: [] })).items;
    const liveItems = (await readJson(livePath, { items: [] })).items;
    const known = [...devItems, ...liveItems];
    const handled = await loadRejectedUrls(rejectedPathFor(candidatesPath));
    for (const item of known) handled.add(item.url);
    const main = (await readJson(candidatesPath, { candidates: [] })).candidates;
    const pending = pendingPath ? (await readJson(pendingPath, { candidates: [] })).candidates : [];
    const merged = mergeCandidates(main, pending, handled);
    process.stdout.write(reminderBody({
        candidates: keepLatestReleases(merged.candidates, RSS_SOURCES, known),
        devItems,
        liveItems,
        stalePrs: process.env.STALE_PRS?.trim(),
        rssPrNumber: process.env.RSS_PR_NUMBER,
    }));
}
