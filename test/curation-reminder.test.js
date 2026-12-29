import test from 'node:test';
import assert from 'node:assert/strict';

import { ageWarning } from '../scripts/curate.js';
import { queuedItems, reminderBody, staleCandidates } from '../scripts/curation-reminder.js';

const NOW = Date.parse('2026-11-10T00:00:00Z');

test('news held for review triggers a reminder even when guides remain', () => {
    const news = { id: 'old', title: 'Market news', type: 'news', url: 'https://a', publishedAt: '2026-10-01T00:00:00Z' };
    const devItems = [news, { type: 'article', url: 'https://b', publishedAt: news.publishedAt }];
    assert.match(reminderBody({ devItems }, NOW), /freshness review[\s\S]*Market news/);
    assert.equal(reminderBody({ devItems, liveItems: [news] }, NOW), '');
});

test('staleCandidates returns candidates that waited longer than 3 days', () => {
    const candidates = [
        { id: 'fresh', harvestedAt: '2026-11-09T00:00:00Z' },
        { id: 'stale', harvestedAt: '2026-11-06T00:00:00Z' },
        { id: 'unstamped' },
    ];
    assert.deepEqual(staleCandidates(candidates, NOW).map(({ id }) => id), ['stale', 'unstamped']);
});

test('ageWarning flags articles close to the extension window', () => {
    assert.equal(ageWarning({ publishedAt: '2026-10-20T00:00:00Z' }, NOW), null);
    assert.match(ageWarning({ publishedAt: '2026-09-20T00:00:00Z' }, NOW), /published 51 days ago.*older than 60 days/);
});

test('queuedItems lists editorial items not yet live', () => {
    const dev = [{ type: 'article', url: 'https://a' }, { type: 'news', url: 'https://b' }, { type: 'promotion', url: 'https://p' }];
    assert.deepEqual(queuedItems(dev, [{ url: 'https://a' }]).map(({ url }) => url), ['https://b']);
});

test('reminderBody stays empty while the queue has items and nothing is stale', () => {
    const body = reminderBody({
        candidates: [{ id: 'fresh', title: 'Fresh', harvestedAt: '2026-11-09T00:00:00Z' }],
        devItems: [{ type: 'article', url: 'https://queued' }],
    }, NOW);
    assert.equal(body, '');
});

test('reminderBody reports an empty queue even when nothing is stale', () => {
    const dry = reminderBody({ candidates: [], devItems: [], liveItems: [] }, NOW);
    assert.match(dry, /queue is empty and the harvesters found nothing new/);

    const waiting = reminderBody({ candidates: [{ id: 'fresh', title: 'Fresh', harvestedAt: '2026-11-09T00:00:00Z' }] }, NOW);
    assert.match(waiting, /queue is empty\. Curate/);
    assert.match(waiting, /- Fresh \(fresh\)/);
});

test('a rolling RSS PR with only fresh candidates does not trigger a reminder', () => {
    const body = reminderBody({
        candidates: [{ id: 'fresh', title: 'Fresh', harvestedAt: '2026-11-09T00:00:00Z' }],
        devItems: [{ type: 'article', url: 'https://queued' }],
        rssPrNumber: '24',
    }, NOW);
    assert.equal(body, '');
});

test('a stale bot PR does not mark new candidates overdue', () => {
    const body = reminderBody({
        candidates: [
            { id: 'old', title: 'Old post', harvestedAt: '2026-11-07T00:00:00Z' },
            { id: 'new', title: 'New post', publishedAt: '2026-10-12T00:00:00Z', harvestedAt: '2026-11-09T00:00:00Z' },
        ],
        devItems: [{ type: 'article', url: 'https://queued' }],
        stalePrs: '- #12 data: harvest ideas',
        rssPrNumber: '24',
    }, NOW);
    assert.match(body, /1 of 2 candidates have waited at least 3 days/);
    assert.match(body, /#24/);
    assert.match(body, /- Old post \(old\).*harvested 2026-11-07/);
    assert.doesNotMatch(body, /New post/);
    assert.match(body, /- #12 data: harvest ideas/);
});
