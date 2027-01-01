import { z } from 'zod';
import type {
  Lexeme,
  LexiconManifest,
  LexiconShardRef,
  PartOfSpeech,
  Tier,
  TierStatus,
} from '../domain/types';

/**
 * Zod v4 runtime schemas for Vocab Builder static lexicon artifacts.
 *
 * Bridges two contracts without altering either owner:
 * 1. Wire JSON emitted offline by `scripts/lexicon/shard.py` (`Raw*Schema`,
 *    `PlacementProbeSchema`, `PlacementProbesSchema`).
 * 2. Canonical `DomainTypes` defined in `src/domain/types.ts` (`LexemeSchema`,
 *    `TierSchema`, `LexiconShardRefSchema`, `LexiconManifestSchema`).
 *
 * Enforces INV-7 at runtime: rejects entries lacking a non-empty headword,
 * supported part of speech, or non-empty definition.
 */

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SEMVER_LIKE_REGEX = /^\d+(?:\.\d+)*$/;
const TIER_ID_REGEX = /^tier-(\d{2,})$/;

const nonEmptyTrimmedString = z.string().trim().min(1);
const finiteNumber = z.number().finite();
const positiveInt = z.number().int().min(1);
const nonNegativeInt = z.number().int().min(0);

/**
 * Ensures a manifest-supplied asset path stays relative to the lexicon base
 * directory (no absolute paths, schemes, backslashes, or `..` traversal).
 */
export function isSafeRelativeLexiconPath(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) return false;
  if (trimmed.includes('\\') || trimmed.includes('?') || trimmed.includes('#')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;

  const segments = trimmed.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

const safeRelativePath = nonEmptyTrimmedString.refine(isSafeRelativeLexiconPath, {
  message: 'Path must be a safe relative lexicon path without traversal or URL scheme.',
});

/**
 * Exact canonical POS tags emitted by `scripts/lexicon/models.py` (`VALID_POS`).
 */
export const RAW_POS_VALUES = [
  'noun',
  'verb',
  'adj',
  'adv',
  'prep',
  'conj',
  'pron',
  'det',
  'num',
  'intj',
  'part',
] as const;

export const RawPartOfSpeechSchema = z.enum(RAW_POS_VALUES);
export type RawPartOfSpeech = z.infer<typeof RawPartOfSpeechSchema>;

/**
 * Canonical POS union matching `DomainTypes.PartOfSpeech` (`src/domain/types.ts`).
 */
export const DOMAIN_POS_VALUES = [
  'noun',
  'verb',
  'adj',
  'adv',
  'prep',
  'conj',
  'pron',
  'det',
  'interj',
  'num',
  'other',
] as const;

export const PartOfSpeechSchema: z.ZodType<PartOfSpeech> = z.enum(DOMAIN_POS_VALUES);

const RAW_TO_DOMAIN_POS: Record<RawPartOfSpeech, PartOfSpeech> = {
  noun: 'noun',
  verb: 'verb',
  adj: 'adj',
  adv: 'adv',
  prep: 'prep',
  conj: 'conj',
  pron: 'pron',
  det: 'det',
  num: 'num',
  intj: 'interj',
  part: 'other',
};

/**
 * Maps Python ETL POS tags (`intj`, `part`) onto `DomainTypes.PartOfSpeech`
 * (`interj`, `other`) while preserving all nine shared tags verbatim.
 */
export function toDomainPartOfSpeech(pos: RawPartOfSpeech): PartOfSpeech {
  return RAW_TO_DOMAIN_POS[pos];
}

export function formatTierId(tier: number): string {
  return `tier-${String(tier).padStart(2, '0')}`;
}

export function parseTierNumber(tierId: string): number | null {
  const match = TIER_ID_REGEX.exec(tierId);
  const digits = match?.[1];
  if (digits === undefined) return null;
  const parsed = Number.parseInt(digits, 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export function isValidShardId(tierId: string): boolean {
  return parseTierNumber(tierId) !== null;
}

function parseSchemaMajor(schemaVersion: string): number {
  const majorSegment = schemaVersion.trim().split('.')[0];
  if (majorSegment === undefined) return 0;
  return Number.parseInt(majorSegment, 10);
}

// ---------------------------------------------------------------------------
// Wire schemas matching `scripts/lexicon/shard.py` output verbatim
// ---------------------------------------------------------------------------

export const LexiconCoverageSchema = z.object({
  withExamples: nonNegativeInt,
  withDomains: nonNegativeInt,
  withRegisters: nonNegativeInt,
  withTags: nonNegativeInt,
  withRoots: nonNegativeInt,
});
export type LexiconCoverage = z.infer<typeof LexiconCoverageSchema>;

export const RawLexiconShardSchema = z
  .object({
    tier: positiveInt,
    id: nonEmptyTrimmedString.regex(TIER_ID_REGEX, {
      message: 'Shard id must match tier-NN format.',
    }),
    url: safeRelativePath,
    wordCount: nonNegativeInt,
    rankStart: positiveInt,
    rankEnd: positiveInt,
    zipfMin: finiteNumber,
    zipfMax: finiteNumber,
    sha256: nonEmptyTrimmedString.regex(SHA256_HEX_REGEX, {
      message: 'sha256 must be a 64-character lowercase hex digest.',
    }),
    bytes: nonNegativeInt,
    gzipBytes: nonNegativeInt,
  })
  .superRefine((shard, ctx) => {
    const expectedId = formatTierId(shard.tier);
    if (shard.id !== expectedId) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: `Shard id "${shard.id}" does not match tier ${shard.tier} (expected "${expectedId}").`,
      });
    }
    if (shard.rankStart > shard.rankEnd) {
      ctx.addIssue({
        code: 'custom',
        path: ['rankStart'],
        message: `Shard rankStart (${shard.rankStart}) cannot exceed rankEnd (${shard.rankEnd}).`,
      });
    }
    if (shard.zipfMin > shard.zipfMax) {
      ctx.addIssue({
        code: 'custom',
        path: ['zipfMin'],
        message: `Shard zipfMin (${shard.zipfMin}) cannot exceed zipfMax (${shard.zipfMax}).`,
      });
    }
  });
export type RawLexiconShard = z.infer<typeof RawLexiconShardSchema>;

export const RawLexiconManifestSchema = z
  .object({
    schemaVersion: nonEmptyTrimmedString.regex(SEMVER_LIKE_REGEX, {
      message: 'schemaVersion must be a numeric dotted version string (e.g. "1.0.0").',
    }),
    lexiconVersion: nonEmptyTrimmedString,
    basePath: nonEmptyTrimmedString,
    shardSize: positiveInt,
    tierCount: positiveInt,
    totalLemmas: nonNegativeInt,
    placementProbesPath: safeRelativePath,
    attributionPath: safeRelativePath,
    wordnetEnabled: z.boolean(),
    coverage: LexiconCoverageSchema,
    shards: z.array(RawLexiconShardSchema).min(1),
    generatedAt: nonEmptyTrimmedString.optional(),
  })
  .superRefine((manifest, ctx) => {
    if (manifest.tierCount !== manifest.shards.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['tierCount'],
        message: `tierCount (${manifest.tierCount}) must equal shards.length (${manifest.shards.length}).`,
      });
    }

    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    let previousTier = 0;
    let totalWordCount = 0;

    for (let index = 0; index < manifest.shards.length; index += 1) {
      const shard = manifest.shards[index];
      if (shard === undefined) continue;

      if (shard.tier <= previousTier) {
        ctx.addIssue({
          code: 'custom',
          path: ['shards', index, 'tier'],
          message: `Shard tiers must be strictly increasing (got ${shard.tier} after ${previousTier}).`,
        });
      }
      previousTier = shard.tier;

      if (seenIds.has(shard.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['shards', index, 'id'],
          message: `Duplicate shard id "${shard.id}".`,
        });
      }
      seenIds.add(shard.id);

      if (seenUrls.has(shard.url)) {
        ctx.addIssue({
          code: 'custom',
          path: ['shards', index, 'url'],
          message: `Duplicate shard url "${shard.url}".`,
        });
      }
      seenUrls.add(shard.url);

      totalWordCount += shard.wordCount;
    }

    if (manifest.totalLemmas !== totalWordCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['totalLemmas'],
        message: `totalLemmas (${manifest.totalLemmas}) must equal sum of shard wordCount (${totalWordCount}).`,
      });
    }
  });
export type RawLexiconManifest = z.infer<typeof RawLexiconManifestSchema>;

/**
 * Published shard entry schema matching `project_shard_lexeme()` in
 * `scripts/lexicon/shard.py`. Enforces INV-7 non-empty headword, POS, and
 * definition checks at runtime.
 */
export const RawShardLexemeSchema = z.object({
  lexemeId: nonEmptyTrimmedString,
  lemma: nonEmptyTrimmedString,
  normalizedLemma: nonEmptyTrimmedString,
  pos: RawPartOfSpeechSchema,
  zipf: finiteNumber,
  rank: positiveInt,
  tier: positiveInt,
  definition: nonEmptyTrimmedString,
  examples: z.array(nonEmptyTrimmedString),
  domains: z.array(nonEmptyTrimmedString),
  registers: z.array(nonEmptyTrimmedString),
  tags: z.array(nonEmptyTrimmedString),
  roots: z.array(nonEmptyTrimmedString),
  ipa: nonEmptyTrimmedString.nullable(),
});
export type RawShardLexeme = z.infer<typeof RawShardLexemeSchema>;

export const RawShardSchema = z
  .array(RawShardLexemeSchema)
  .min(1)
  .superRefine((entries, ctx) => {
    const seenIds = new Set<string>();
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (entry === undefined) continue;
      if (seenIds.has(entry.lexemeId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'lexemeId'],
          message: `Duplicate lexemeId "${entry.lexemeId}" in shard.`,
        });
      }
      seenIds.add(entry.lexemeId);
    }
  });
export type RawShard = z.infer<typeof RawShardSchema>;

/**
 * Placement probe item emitted by `select_placement_probes()` in
 * `scripts/lexicon/shard.py` (`INV-7` enforced on headword, POS, definition).
 */
export const PlacementProbeSchema = z.object({
  lexemeId: nonEmptyTrimmedString,
  lemma: nonEmptyTrimmedString,
  pos: RawPartOfSpeechSchema,
  tier: positiveInt,
  rank: positiveInt,
  zipf: finiteNumber,
  definition: nonEmptyTrimmedString,
  shardUrl: safeRelativePath,
});
export type PlacementProbe = z.infer<typeof PlacementProbeSchema>;

export const PlacementProbesSchema = z
  .object({
    schemaVersion: nonEmptyTrimmedString.regex(SEMVER_LIKE_REGEX, {
      message: 'schemaVersion must be a numeric dotted version string (e.g. "1.0.0").',
    }),
    lexiconVersion: nonEmptyTrimmedString,
    totalProbes: positiveInt,
    probesPerTier: z.record(z.string(), nonNegativeInt),
    probes: z.array(PlacementProbeSchema).min(1),
  })
  .superRefine((payload, ctx) => {
    if (payload.totalProbes !== payload.probes.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['totalProbes'],
        message: `totalProbes (${payload.totalProbes}) must equal probes.length (${payload.probes.length}).`,
      });
    }

    const seenIds = new Set<string>();
    let perTierSum = 0;
    for (const [tierKey, count] of Object.entries(payload.probesPerTier)) {
      if (!/^[1-9]\d*$/.test(tierKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['probesPerTier', tierKey],
          message: `Invalid tier key "${tierKey}" in probesPerTier.`,
        });
      }
      perTierSum += count;
    }

    if (perTierSum !== payload.probes.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['probesPerTier'],
        message: `Sum of probesPerTier (${perTierSum}) must equal probes.length (${payload.probes.length}).`,
      });
    }

    for (let index = 0; index < payload.probes.length; index += 1) {
      const probe = payload.probes[index];
      if (probe === undefined) continue;
      if (seenIds.has(probe.lexemeId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['probes', index, 'lexemeId'],
          message: `Duplicate probe lexemeId "${probe.lexemeId}".`,
        });
      }
      seenIds.add(probe.lexemeId);
    }
  });
export type PlacementProbes = z.infer<typeof PlacementProbesSchema>;

// ---------------------------------------------------------------------------
// Canonical DomainTypes-aligned schemas (`src/domain/types.ts`)
// ---------------------------------------------------------------------------

export const TierStatusSchema: z.ZodType<TierStatus> = z.enum([
  'locked',
  'active',
  'skipped_by_placement',
  'completed',
]);

export const TierSchema: z.ZodType<Tier> = z.object({
  id: nonEmptyTrimmedString,
  index: positiveInt,
  label: nonEmptyTrimmedString,
  minRank: positiveInt,
  maxRank: positiveInt,
  wordCount: nonNegativeInt,
  shardPath: safeRelativePath,
  status: TierStatusSchema.optional(),
});

export const LexiconShardRefSchema: z.ZodType<LexiconShardRef> = z.object({
  tierId: nonEmptyTrimmedString,
  path: safeRelativePath,
  wordCount: nonNegativeInt,
  sha256: nonEmptyTrimmedString.regex(SHA256_HEX_REGEX, {
    message: 'sha256 must be a 64-character lowercase hex digest.',
  }),
  gzipBytes: nonNegativeInt.optional(),
});

export const LexiconManifestSchema: z.ZodType<LexiconManifest> = z.object({
  schemaVersion: nonNegativeInt,
  lexiconVersion: nonEmptyTrimmedString,
  generatedAt: z.string(),
  totalLemmas: nonNegativeInt,
  tiers: z.array(TierSchema).min(1),
  shards: z.array(LexiconShardRefSchema).min(1),
  probesPath: safeRelativePath.optional(),
  attributionPath: safeRelativePath.optional(),
});

export const LexemeSchema: z.ZodType<Lexeme> = z.object({
  id: nonEmptyTrimmedString,
  lemma: nonEmptyTrimmedString,
  pos: PartOfSpeechSchema,
  frequencyRank: positiveInt,
  zipf: finiteNumber,
  tierId: nonEmptyTrimmedString,
  definitions: z.array(nonEmptyTrimmedString).min(1),
  example: nonEmptyTrimmedString.optional(),
  registers: z.array(nonEmptyTrimmedString),
  domains: z.array(nonEmptyTrimmedString),
  roots: z.array(nonEmptyTrimmedString),
  lexiconVersion: z.string(),
});

// ---------------------------------------------------------------------------
// Wire-to-domain adapters
// ---------------------------------------------------------------------------

/**
 * Adapts a validated `RawLexiconManifest` emitted by `scripts/lexicon/shard.py`
 * into the canonical `DomainTypes.LexiconManifest` contract.
 *
 * `shard.py` does not emit `generatedAt`, so it defaults to `''` rather than
 * inventing a volatile clock timestamp.
 */
export function toDomainManifest(raw: RawLexiconManifest): LexiconManifest {
  const tiers: Tier[] = raw.shards.map((shard) => ({
    id: shard.id,
    index: shard.tier,
    label: `Tier ${shard.tier}`,
    minRank: shard.rankStart,
    maxRank: shard.rankEnd,
    wordCount: shard.wordCount,
    shardPath: shard.url,
  }));

  const shards: LexiconShardRef[] = raw.shards.map((shard) => ({
    tierId: shard.id,
    path: shard.url,
    wordCount: shard.wordCount,
    sha256: shard.sha256,
    gzipBytes: shard.gzipBytes,
  }));

  return {
    schemaVersion: parseSchemaMajor(raw.schemaVersion),
    lexiconVersion: raw.lexiconVersion,
    generatedAt: raw.generatedAt ?? '',
    totalLemmas: raw.totalLemmas,
    tiers,
    shards,
    probesPath: raw.placementProbesPath,
    attributionPath: raw.attributionPath,
  };
}

/**
 * Adapts a validated `RawShardLexeme` emitted by `scripts/lexicon/shard.py`
 * into the canonical `DomainTypes.Lexeme` contract.
 */
export function toDomainLexeme(raw: RawShardLexeme, lexiconVersion: string): Lexeme {
  const firstExample = raw.examples[0];
  const base: Lexeme = {
    id: raw.lexemeId,
    lemma: raw.lemma,
    pos: toDomainPartOfSpeech(raw.pos),
    frequencyRank: raw.rank,
    zipf: raw.zipf,
    tierId: formatTierId(raw.tier),
    definitions: [raw.definition],
    registers: [...raw.registers],
    domains: [...raw.domains],
    roots: [...raw.roots],
    lexiconVersion,
  };

  if (firstExample !== undefined) {
    base.example = firstExample;
  }
  if (raw.ipa !== null) {
    base.ipa = raw.ipa;
  }

  return base;
}

export function toDomainShard(rawEntries: readonly RawShardLexeme[], lexiconVersion: string): Lexeme[] {
  return rawEntries.map((entry) => toDomainLexeme(entry, lexiconVersion));
}
