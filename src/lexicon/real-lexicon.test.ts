// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PlacementProbesSchema,
  RawLexiconManifestSchema,
  RawShardSchema,
  toDomainManifest,
  toDomainShard,
} from './schema.ts';

const lexiconDir = path.resolve(process.cwd(), 'public/lexicon');
const manifestPath = path.join(lexiconDir, 'manifest.json');

describe.skipIf(!fs.existsSync(manifestPath))('published public/lexicon runtime parity', () => {
  it('validates manifest, placement probes, and every shard against Zod v4 schemas', () => {
    const rawManifest = RawLexiconManifestSchema.parse(
      JSON.parse(fs.readFileSync(manifestPath, 'utf8')),
    );
    const domainManifest = toDomainManifest(rawManifest);
    expect(domainManifest.totalLemmas).toBeGreaterThanOrEqual(50_000);
    expect(domainManifest.tiers.length).toBe(rawManifest.shards.length);

    const probes = PlacementProbesSchema.parse(
      JSON.parse(fs.readFileSync(path.join(lexiconDir, rawManifest.placementProbesPath), 'utf8')),
    );
    expect(probes.probes.length).toBeGreaterThanOrEqual(200);

    for (const shardRef of rawManifest.shards) {
      const shardRaw = RawShardSchema.parse(
        JSON.parse(fs.readFileSync(path.join(lexiconDir, shardRef.url), 'utf8')),
      );
      const lexemes = toDomainShard(shardRaw, rawManifest.lexiconVersion);
      expect(lexemes.length).toBe(shardRef.wordCount);
      if (shardRef.tier === 1) {
        expect(lexemes.some((l) => typeof l.ipa === 'string' && l.ipa.length > 0)).toBe(true);
      }
    }
  });
});
