// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import {
  LexiconLoader,
  createLexiconLoader,
  joinLexiconUrl,
  resolveDefaultLexiconBaseUrl,
} from './loader';
import type { PlacementProbes, RawLexiconManifest, RawShardLexeme } from './schema';

const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);

function makeManifest(): RawLexiconManifest {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+deadbeef1234',
    basePath: '/vocab-builder/lexicon/',
    shardSize: 5000,
    tierCount: 2,
    totalLemmas: 3,
    placementProbesPath: 'placement-probes.json',
    attributionPath: 'ATTRIBUTION.md',
    wordnetEnabled: false,
    coverage: {
      withExamples: 2,
      withDomains: 1,
      withRegisters: 1,
      withTags: 2,
      withRoots: 1,
    },
    shards: [
      {
        tier: 1,
        id: 'tier-01',
        url: 'shards/tier-01.json',
        wordCount: 2,
        rankStart: 1,
        rankEnd: 2,
        zipfMin: 6.1,
        zipfMax: 6.8,
        sha256: SHA_1,
        bytes: 400,
        gzipBytes: 200,
      },
      {
        tier: 2,
        id: 'tier-02',
        url: 'shards/tier-02.json',
        wordCount: 1,
        rankStart: 3,
        rankEnd: 3,
        zipfMin: 5.2,
        zipfMax: 5.2,
        sha256: SHA_2,
        bytes: 200,
        gzipBytes: 100,
      },
    ],
  };
}

function makeTier1Shard(): RawShardLexeme[] {
  return [
    {
      lexemeId: 'ubiquitous__adj',
      lemma: 'ubiquitous',
      normalizedLemma: 'ubiquitous',
      pos: 'adj',
      zipf: 6.8,
      rank: 1,
      tier: 1,
      definition: 'Present, appearing, or found everywhere.',
      examples: ['Smartphones have become ubiquitous.'],
      domains: [],
      registers: ['formal'],
      tags: ['formal'],
      roots: ['lat-ubi'],
      ipa: '/juːˈbɪkwɪtəs/',
    },
    {
      lexemeId: 'alas__intj',
      lemma: 'alas',
      normalizedLemma: 'alas',
      pos: 'intj',
      zipf: 6.1,
      rank: 2,
      tier: 1,
      definition: 'Used to express grief, pity, or concern.',
      examples: [],
      domains: [],
      registers: ['literary'],
      tags: ['literary'],
      roots: [],
      ipa: null,
    },
  ];
}

function makeProbes(): PlacementProbes {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+deadbeef1234',
    totalProbes: 1,
    probesPerTier: { '1': 1 },
    probes: [
      {
        lexemeId: 'ubiquitous__adj',
        lemma: 'ubiquitous',
        pos: 'adj',
        tier: 1,
        rank: 1,
        zipf: 6.8,
        definition: 'Present, appearing, or found everywhere.',
        shardUrl: 'shards/tier-01.json',
      },
    ],
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('LexiconLoader (E02-REQ-17..21, INV-2, INV-7)', () => {
  it('joins /vocab-builder/lexicon/ subpath URLs without double slashes', () => {
    expect(joinLexiconUrl('/vocab-builder/lexicon', '/manifest.json')).toBe(
      '/vocab-builder/lexicon/manifest.json',
    );
    expect(joinLexiconUrl('/vocab-builder/lexicon/', 'shards/tier-01.json')).toBe(
      '/vocab-builder/lexicon/shards/tier-01.json',
    );
    expect(resolveDefaultLexiconBaseUrl()).toMatch(/\/lexicon\/$/);
  });

  it('fetches only manifest and requested tier-01 shard under /vocab-builder/lexicon/ (E02-REQ-17)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === '/vocab-builder/lexicon/manifest.json') return jsonResponse(makeManifest());
      if (url === '/vocab-builder/lexicon/shards/tier-01.json') return jsonResponse(makeTier1Shard());
      return new Response('Not Found', { status: 404 });
    });

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const manifestRes = await loader.loadManifest();
    expect(manifestRes.ok).toBe(true);
    if (!manifestRes.ok) return;
    expect(manifestRes.value.lexiconVersion).toBe('1.0.0+deadbeef1234');
    expect(manifestRes.value.totalLemmas).toBe(3);

    const shardRes = await loader.loadShard('tier-01');
    expect(shardRes.ok).toBe(true);
    if (!shardRes.ok) return;
    expect(shardRes.value).toHaveLength(2);
    expect(shardRes.value[0]?.id).toBe('ubiquitous__adj');
    expect(shardRes.value[0]?.lexiconVersion).toBe('1.0.0+deadbeef1234');
    expect(shardRes.value[1]?.pos).toBe('interj');

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/vocab-builder/lexicon/manifest.json',
      '/vocab-builder/lexicon/shards/tier-01.json',
    ]);
  });

  it('deduplicates concurrent in-flight shard fetches and caches valid shard responses (E02-REQ-18)', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>(() => pending.promise);

    const loader = new LexiconLoader({
      baseUrl: '/vocab-builder/lexicon',
      fetchImpl: fetchMock,
    });

    const call1 = loader.loadShard('tier-01');
    const call2 = loader.loadShard('tier-01');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    pending.resolve(jsonResponse(makeTier1Shard()));
    const [res1, res2] = await Promise.all([call1, call2]);
    const res3 = await loader.loadShard('tier-01');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(res3.ok).toBe(true);
    if (!res1.ok || !res2.ok || !res3.ok) return;

    expect(res1.value).toEqual(res2.value);
    expect(res2.value).toEqual(res3.value);
    expect(res1.value).toBe(res2.value);
    expect(res2.value).toBe(res3.value);
  });

  it('fetches, validates, and caches placement-probes.json once per session (E02-REQ-19)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe('/vocab-builder/lexicon/placement-probes.json');
      return jsonResponse(makeProbes());
    });

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const [first, second] = await Promise.all([
      loader.loadPlacementProbes(),
      loader.loadPlacementProbes(),
    ]);
    const third = await loader.loadPlacementProbes();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third.ok).toBe(true);
    if (!first.ok || !third.ok) return;
    expect(first.value.totalProbes).toBe(1);
    expect(third.value).toBe(first.value);
  });

  it('returns typed error envelopes on network rejection and HTTP 404/500 without touching localStorage (E02-REQ-20)', async () => {
    const localStorageGet = vi.fn(() => {
      throw new Error('localStorage must never be accessed');
    });
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: localStorageGet,
    });

    try {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(new Response('Missing', { status: 404 }))
        .mockResolvedValueOnce(new Response('Boom', { status: 500 }));

      const loader = createLexiconLoader({
        baseUrl: '/vocab-builder/lexicon/',
        fetchImpl: fetchMock,
      });

      const netErr = await loader.loadManifest();
      expect(netErr.ok).toBe(false);
      if (!netErr.ok) {
        expect(netErr.error.code).toBe('NETWORK_ERROR');
        expect(netErr.error.url).toBe('/vocab-builder/lexicon/manifest.json');
      }

      const err404 = await loader.loadShard('tier-01');
      expect(err404.ok).toBe(false);
      if (!err404.ok) {
        expect(err404.error.code).toBe('HTTP_ERROR');
        expect(err404.error.status).toBe(404);
      }

      const err500 = await loader.loadPlacementProbes();
      expect(err500.ok).toBe(false);
      if (!err500.ok) {
        expect(err500.error.code).toBe('HTTP_ERROR');
        expect(err500.error.status).toBe(500);
      }

      expect(localStorageGet).not.toHaveBeenCalled();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('rejects malformed JSON, missing lexiconVersion, and INV-7 missing definition without caching invalid payloads (E02-REQ-21)', async () => {
    const missingDefShard = makeTier1Shard();
    missingDefShard[0] = { ...missingDefShard[0]!, definition: '   ' };

    const missingVersionManifest = makeManifest();
    delete (missingVersionManifest as Partial<RawLexiconManifest>).lexiconVersion;

    const fetchMock = vi
      .fn<typeof fetch>()
      // Manifest attempt 1: malformed JSON
      .mockResolvedValueOnce(new Response('{not json', { status: 200 }))
      // Manifest attempt 2: missing lexiconVersion
      .mockResolvedValueOnce(jsonResponse(missingVersionManifest))
      // Manifest attempt 3: valid
      .mockResolvedValueOnce(jsonResponse(makeManifest()))
      // Shard attempt 1: INV-7 blank definition
      .mockResolvedValueOnce(jsonResponse(missingDefShard))
      // Shard attempt 2: valid
      .mockResolvedValueOnce(jsonResponse(makeTier1Shard()));

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const m1 = await loader.loadManifest();
    expect(m1.ok).toBe(false);
    if (!m1.ok) expect(m1.error.code).toBe('PARSE_ERROR');

    const m2 = await loader.loadManifest();
    expect(m2.ok).toBe(false);
    if (!m2.ok) expect(m2.error.code).toBe('SCHEMA_ERROR');

    const m3 = await loader.loadManifest();
    expect(m3.ok).toBe(true);

    const s1 = await loader.loadShard('tier-01');
    expect(s1.ok).toBe(false);
    if (!s1.ok) expect(s1.error.code).toBe('SCHEMA_ERROR');

    const s2 = await loader.loadShard('tier-01');
    expect(s2.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('rejects invalid shard ids, unknown shards against loaded manifest, and mismatched shard tier numbers', async () => {
    const wrongTierShard = makeTier1Shard().map((item) => ({ ...item, tier: 2 }));
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(makeManifest()))
      .mockResolvedValueOnce(jsonResponse(wrongTierShard));

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const badId = await loader.loadShard('../secret');
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.error.code).toBe('INVALID_SHARD_ID');

    await loader.loadManifest();
    const missing = await loader.loadShard('tier-99');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe('SHARD_NOT_FOUND');

    const mismatch = await loader.loadShard('tier-01');
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error.code).toBe('SCHEMA_ERROR');
  });

  it('does not let an in-flight response repopulate cache after clearCache()', async () => {
    const firstPending = deferred<Response>();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => firstPending.promise)
      .mockResolvedValueOnce(jsonResponse(makeTier1Shard()));

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const staleReq = loader.loadShard('tier-01');
    loader.clearCache();

    // Immediate post-clear request must issue a fresh fetch instead of joining staleReq.
    const freshReq = loader.loadShard('tier-01');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    firstPending.resolve(jsonResponse(makeTier1Shard()));
    await staleReq;

    const freshRes = await freshReq;
    expect(freshRes.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache invalid placement-probes.json responses (E02-REQ-21)', async () => {
    const badProbes = makeProbes();
    badProbes.probes[0] = { ...badProbes.probes[0]!, definition: '   ' };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(badProbes))
      .mockResolvedValueOnce(jsonResponse(makeProbes()));

    const loader = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });

    const first = await loader.loadPlacementProbes();
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('SCHEMA_ERROR');

    const second = await loader.loadPlacementProbes();
    expect(second.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps src/lexicon/ free of react, dexie, and localStorage references', () => {
    const lexiconDir = join(process.cwd(), 'src', 'lexicon');
    const files = readdirSync(lexiconDir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .map((name) => join(lexiconDir, name))
      .filter((filePath) => statSync(filePath).isFile());

    expect(files.length).toBeGreaterThan(0);

    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      const ast = ts.createSourceFile(filePath, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

      const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(node.moduleSpecifier.text, `${filePath} imports ${node.moduleSpecifier.text}`).not.toMatch(
            /^(?:react|react-dom|dexie|dexie-react-hooks)(?:\/|$)/,
          );
        }
        if (ts.isIdentifier(node) && node.text === 'localStorage') {
          throw new Error(`${filePath} must not reference localStorage`);
        }
        ts.forEachChild(node, visit);
      };

      visit(ast);
    }
  });
});
