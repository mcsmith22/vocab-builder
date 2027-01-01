import { describe, expect, it } from 'vitest';
import type { Lexeme, LexiconManifest, LexiconShardRef, PartOfSpeech, Tier } from '../domain/types';
import {
  LexemeSchema,
  LexiconManifestSchema,
  LexiconShardRefSchema,
  PartOfSpeechSchema,
  PlacementProbesSchema,
  RawLexiconManifestSchema,
  RawShardLexemeSchema,
  RawShardSchema,
  TierSchema,
  isSafeRelativeLexiconPath,
  isValidShardId,
  toDomainLexeme,
  toDomainManifest,
  toDomainPartOfSpeech,
  type PlacementProbes,
  type RawLexiconManifest,
  type RawShardLexeme,
} from './schema';

const SHA_1 = 'a'.repeat(64);
const SHA_2 = 'b'.repeat(64);

function makeRawManifest(overrides: Partial<RawLexiconManifest> = {}): RawLexiconManifest {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+0123456789ab',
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
        zipfMax: 6.9,
        sha256: SHA_1,
        bytes: 512,
        gzipBytes: 256,
      },
      {
        tier: 2,
        id: 'tier-02',
        url: 'shards/tier-02.json',
        wordCount: 1,
        rankStart: 3,
        rankEnd: 3,
        zipfMin: 5.4,
        zipfMax: 5.4,
        sha256: SHA_2,
        bytes: 256,
        gzipBytes: 128,
      },
    ],
    ...overrides,
  };
}

function makeRawLexeme(overrides: Partial<RawShardLexeme> = {}): RawShardLexeme {
  return {
    lexemeId: 'perspicacious__adj',
    lemma: 'perspicacious',
    normalizedLemma: 'perspicacious',
    pos: 'adj',
    zipf: 3.2154,
    rank: 1,
    tier: 1,
    definition: 'Having a ready insight into and understanding of things.',
    examples: ['A perspicacious critic spotted the flaw immediately.'],
    domains: ['literature'],
    registers: ['formal'],
    tags: ['formal', 'literature'],
    roots: ['lat-spec'],
    ipa: '/ˌpɜːspɪˈkeɪʃəs/',
    ...overrides,
  };
}

function makeRawProbes(overrides: Partial<PlacementProbes> = {}): PlacementProbes {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+0123456789ab',
    totalProbes: 2,
    probesPerTier: { '1': 1, '2': 1 },
    probes: [
      {
        lexemeId: 'perspicacious__adj',
        lemma: 'perspicacious',
        pos: 'adj',
        tier: 1,
        rank: 1,
        zipf: 3.2154,
        definition: 'Having a ready insight into and understanding of things.',
        shardUrl: 'shards/tier-01.json',
      },
      {
        lexemeId: 'alacrity__noun',
        lemma: 'alacrity',
        pos: 'noun',
        tier: 2,
        rank: 3,
        zipf: 2.95,
        definition: 'Brisk and cheerful readiness.',
        shardUrl: 'shards/tier-02.json',
      },
    ],
    ...overrides,
  };
}

describe('src/lexicon/schema (E02-REQ-16, INV-7)', () => {
  it('validates shard.py manifest shape and adapts cleanly to DomainTypes.LexiconManifest', () => {
    const raw = makeRawManifest();
    const parsed = RawLexiconManifestSchema.safeParse(raw);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const domainManifest: LexiconManifest = toDomainManifest(parsed.data);
    expect(domainManifest).toEqual({
      schemaVersion: 1,
      lexiconVersion: '1.0.0+0123456789ab',
      generatedAt: '',
      totalLemmas: 3,
      probesPath: 'placement-probes.json',
      attributionPath: 'ATTRIBUTION.md',
      tiers: [
        {
          id: 'tier-01',
          index: 1,
          label: 'Tier 1',
          minRank: 1,
          maxRank: 2,
          wordCount: 2,
          shardPath: 'shards/tier-01.json',
        },
        {
          id: 'tier-02',
          index: 2,
          label: 'Tier 2',
          minRank: 3,
          maxRank: 3,
          wordCount: 1,
          shardPath: 'shards/tier-02.json',
        },
      ] satisfies Tier[],
      shards: [
        {
          tierId: 'tier-01',
          path: 'shards/tier-01.json',
          wordCount: 2,
          sha256: SHA_1,
          gzipBytes: 256,
        },
        {
          tierId: 'tier-02',
          path: 'shards/tier-02.json',
          wordCount: 1,
          sha256: SHA_2,
          gzipBytes: 128,
        },
      ] satisfies LexiconShardRef[],
    });

    expect(LexiconManifestSchema.safeParse(domainManifest).success).toBe(true);
    expect(TierSchema.safeParse(domainManifest.tiers[0]).success).toBe(true);
    expect(LexiconShardRefSchema.safeParse(domainManifest.shards[0]).success).toBe(true);
  });

  it('rejects malformed or inconsistent manifests', () => {
    expect(RawLexiconManifestSchema.safeParse(makeRawManifest({ lexiconVersion: '' })).success).toBe(
      false,
    );
    expect(
      RawLexiconManifestSchema.safeParse(makeRawManifest({ lexiconVersion: '   ' })).success,
    ).toBe(false);
    expect(
      RawLexiconManifestSchema.safeParse(makeRawManifest({ schemaVersion: 'v1-beta' })).success,
    ).toBe(false);
    expect(RawLexiconManifestSchema.safeParse(makeRawManifest({ totalLemmas: 99 })).success).toBe(
      false,
    );
    expect(RawLexiconManifestSchema.safeParse(makeRawManifest({ tierCount: 5 })).success).toBe(
      false,
    );

    // Non-increasing tier order
    const base = makeRawManifest();
    const reversed = makeRawManifest({
      shards: [base.shards[1]!, base.shards[0]!],
    });
    expect(RawLexiconManifestSchema.safeParse(reversed).success).toBe(false);

    // Invalid SHA-256 digest
    const badSha = makeRawManifest({
      shards: [{ ...base.shards[0]!, sha256: 'NOT-HEX' }, base.shards[1]!],
    });
    expect(RawLexiconManifestSchema.safeParse(badSha).success).toBe(false);

    // Shard id/tier mismatch
    const badId = makeRawManifest({
      shards: [{ ...base.shards[0]!, id: 'tier-09' }, base.shards[1]!],
    });
    expect(RawLexiconManifestSchema.safeParse(badId).success).toBe(false);

    // Path traversal inside manifest paths
    expect(
      RawLexiconManifestSchema.safeParse(
        makeRawManifest({ placementProbesPath: '../secret.json' }),
      ).success,
    ).toBe(false);
    expect(
      RawLexiconManifestSchema.safeParse(
        makeRawManifest({
          shards: [{ ...base.shards[0]!, url: 'https://evil.example/tier-01.json' }, base.shards[1]!],
        }),
      ).success,
    ).toBe(false);
  });

  it('validates shard.py lexeme entries, maps intj/part POS, and satisfies DomainTypes.Lexeme', () => {
    const rawAdj = makeRawLexeme();
    const rawIntj = makeRawLexeme({
      lexemeId: 'alas__intj',
      lemma: 'alas',
      normalizedLemma: 'alas',
      pos: 'intj',
      rank: 2,
      examples: [],
      domains: [],
      registers: [],
      tags: [],
      roots: [],
      ipa: null,
    });
    const rawPart = makeRawLexeme({
      lexemeId: 'not__part',
      lemma: 'not',
      normalizedLemma: 'not',
      pos: 'part',
      rank: 3,
      examples: [],
      ipa: null,
    });

    const shardResult = RawShardSchema.safeParse([rawAdj, rawIntj, rawPart]);
    expect(shardResult.success).toBe(true);

    const domainAdj: Lexeme = toDomainLexeme(rawAdj, '1.0.0+0123456789ab');
    expect(domainAdj).toEqual({
      id: 'perspicacious__adj',
      lemma: 'perspicacious',
      pos: 'adj',
      frequencyRank: 1,
      zipf: 3.2154,
      tierId: 'tier-01',
      definitions: ['Having a ready insight into and understanding of things.'],
      example: 'A perspicacious critic spotted the flaw immediately.',
      ipa: '/ˌpɜːspɪˈkeɪʃəs/',
      registers: ['formal'],
      domains: ['literature'],
      roots: ['lat-spec'],
      lexiconVersion: '1.0.0+0123456789ab',
    });
    expect(LexemeSchema.safeParse(domainAdj).success).toBe(true);

    const domainIntj = toDomainLexeme(rawIntj, '1.0.0+0123456789ab');
    expect(domainIntj.pos).toBe('interj' satisfies PartOfSpeech);
    expect('example' in domainIntj).toBe(false);
    expect(LexemeSchema.safeParse(domainIntj).success).toBe(true);

    expect(toDomainPartOfSpeech('part')).toBe('other' satisfies PartOfSpeech);
    expect(PartOfSpeechSchema.safeParse('interj').success).toBe(true);
    expect(PartOfSpeechSchema.safeParse('intj').success).toBe(false);
  });

  it('rejects INV-7 violations and duplicate lexemeIds in shards and domain LexemeSchema', () => {
    expect(RawShardLexemeSchema.safeParse(makeRawLexeme({ lemma: '   ' })).success).toBe(false);
    expect(RawShardLexemeSchema.safeParse(makeRawLexeme({ lexemeId: '' })).success).toBe(false);
    expect(RawShardLexemeSchema.safeParse(makeRawLexeme({ definition: '  \n\t ' })).success).toBe(
      false,
    );
    expect(
      RawShardLexemeSchema.safeParse({ ...makeRawLexeme(), pos: 'unknown_pos' }).success,
    ).toBe(false);
    expect(
      RawShardLexemeSchema.safeParse(makeRawLexeme({ zipf: Number.POSITIVE_INFINITY })).success,
    ).toBe(false);
    expect(RawShardLexemeSchema.safeParse(makeRawLexeme({ rank: 0 })).success).toBe(false);

    // Duplicate lexemeId inside a shard
    const dupShard = [makeRawLexeme({ rank: 1 }), makeRawLexeme({ rank: 2 })];
    expect(RawShardSchema.safeParse(dupShard).success).toBe(false);

    // Empty shard rejected
    expect(RawShardSchema.safeParse([]).success).toBe(false);

    // Domain LexemeSchema INV-7 checks
    const validDomain = toDomainLexeme(makeRawLexeme(), '1.0.0+abc');
    expect(LexemeSchema.safeParse({ ...validDomain, lemma: '' }).success).toBe(false);
    expect(LexemeSchema.safeParse({ ...validDomain, definitions: [] }).success).toBe(false);
    expect(LexemeSchema.safeParse({ ...validDomain, definitions: ['  '] }).success).toBe(false);
    expect(LexemeSchema.safeParse({ ...validDomain, pos: 'bogus' }).success).toBe(false);
  });

  it('validates placement-probes.json and catches count/duplicate/INV-7 errors', () => {
    expect(PlacementProbesSchema.safeParse(makeRawProbes()).success).toBe(true);

    expect(
      PlacementProbesSchema.safeParse(makeRawProbes({ totalProbes: 3 })).success,
    ).toBe(false);
    expect(
      PlacementProbesSchema.safeParse(makeRawProbes({ probesPerTier: { '1': 2, '2': 2 } })).success,
    ).toBe(false);

    const probes = makeRawProbes();
    expect(
      PlacementProbesSchema.safeParse({
        ...probes,
        probes: [probes.probes[0]!, probes.probes[0]!],
      }).success,
    ).toBe(false);
    expect(
      PlacementProbesSchema.safeParse({
        ...probes,
        probes: [{ ...probes.probes[0]!, definition: '' }, probes.probes[1]!],
      }).success,
    ).toBe(false);
    expect(
      PlacementProbesSchema.safeParse({
        ...probes,
        probes: [{ ...probes.probes[0]!, shardUrl: '/abs/tier-01.json' }, probes.probes[1]!],
      }).success,
    ).toBe(false);
  });

  it('validates safe relative paths and shard ids strictly', () => {
    expect(isSafeRelativeLexiconPath('shards/tier-01.json')).toBe(true);
    expect(isSafeRelativeLexiconPath('placement-probes.json')).toBe(true);
    expect(isSafeRelativeLexiconPath('../tier-01.json')).toBe(false);
    expect(isSafeRelativeLexiconPath('shards/../tier-01.json')).toBe(false);
    expect(isSafeRelativeLexiconPath('/vocab-builder/lexicon/manifest.json')).toBe(false);
    expect(isSafeRelativeLexiconPath('shards\\tier-01.json')).toBe(false);
    expect(isSafeRelativeLexiconPath('shards/tier-01.json?v=1')).toBe(false);
    expect(isSafeRelativeLexiconPath('https://example.com/tier-01.json')).toBe(false);

    expect(isValidShardId('tier-01')).toBe(true);
    expect(isValidShardId('tier-15')).toBe(true);
    expect(isValidShardId('tier-100')).toBe(true);
    expect(isValidShardId('tier-00')).toBe(false);
    expect(isValidShardId('tier-1')).toBe(false);
    expect(isValidShardId('../tier-01')).toBe(false);
    expect(isValidShardId('tier-01.json')).toBe(false);
  });
});
