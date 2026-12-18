import { access, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

import { buildSourceRegistry } from '../assets/feed-model.js';

const [registryPath = 'sources.json', ...requestedFeedPaths] = process.argv.slice(2);
const feedPaths = requestedFeedPaths.length
    ? requestedFeedPaths
    : ['feed-live.json', 'feed-archive.json', 'feed-dev.json'];
const pageUrl = 'https://discover.dwithease.com/';

try {
    const rawRegistry = JSON.parse(await readFile(registryPath, 'utf8'));
    const registryUrl = new URL(basename(registryPath), pageUrl).href;
    const registry = buildSourceRegistry(rawRegistry, registryUrl, pageUrl);
    const feedSources = new Map();

    for (const feedPath of feedPaths) {
        const feed = JSON.parse(await readFile(feedPath, 'utf8'));
        if (!Array.isArray(feed.items)) throw new TypeError(`${basename(feedPath)} has no items array`);
        for (const { source } of feed.items) {
            if (feedSources.has(source.url) && feedSources.get(source.url) !== source.name) {
                throw new TypeError(`Source name mismatch for ${source.url}`);
            }
            feedSources.set(source.url, source.name);
        }
    }

    // The registry may also list harvested sources that have no published item yet.
    const registeredNames = new Map(rawRegistry.sources.map((source) => [source.url, source.name]));
    for (const [url, name] of feedSources) {
        if (registeredNames.get(url) !== name) {
            throw new TypeError(`Missing source registry entry for ${url}`);
        }
    }

    for (const source of rawRegistry.sources) {
        if (!source.icon.endsWith('.svg')) {
            throw new TypeError(`Source icon must be an SVG image: ${source.icon}`);
        }
        await access(resolve(dirname(registryPath), source.icon));
        // Every source needs a dark icon that reads on the dark card. It may be the same file as
        // the light icon when that logo already has its own background or bright colours.
        if (typeof source.iconDark !== 'string' || !source.iconDark.endsWith('.svg')) {
            throw new TypeError(`Source dark icon must be an SVG image: ${source.name}`);
        }
        await access(resolve(dirname(registryPath), source.iconDark));
    }

    console.log(`${basename(registryPath)}: valid`);
} catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${basename(registryPath)}: ${message}`);
    process.exitCode = 1;
}
