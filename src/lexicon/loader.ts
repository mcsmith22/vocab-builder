import type { z } from 'zod';
import type { Lexeme, LexiconManifest, Result } from '../domain/types';
import {
  PlacementProbesSchema,
  RawLexiconManifestSchema,
  RawShardSchema,
  isSafeRelativeLexiconPath,
  isValidShardId,
  parseTierNumber,
  toDomainManifest,
  toDomainShard,
  type PlacementProbes,
} from './schema';

const DEFAULT_APP_BASE_URL = '/vocab-builder/';
const DEFAULT_LEXICON_SUBDIR = 'lexicon/';
const DEFAULT_MANIFEST_PATH = 'manifest.json';
const DEFAULT_PROBES_PATH = 'placement-probes.json';

export type LexiconErrorCode =
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'PARSE_ERROR'
  | 'SCHEMA_ERROR'
  | 'INVALID_SHARD_ID'
  | 'SHARD_NOT_FOUND';

export interface LexiconError {
  readonly code: LexiconErrorCode;
  readonly message: string;
  readonly url: string;
  readonly status?: number;
  readonly cause?: unknown;
}

export type LexiconResult<T> = Result<T, LexiconError>;

export interface LexiconLoaderOptions {
  /** Base URL serving `manifest.json`, `placement-probes.json`, and `shards/`. */
  baseUrl?: string;
  /** Optional `fetch` override for testing or custom runtimes. */
  fetchImpl?: typeof fetch;
  /** Optional fallback version tag applied if a shard loads before `manifest.json`. */
  lexiconVersion?: string;
}

function ok<T>(value: T): LexiconResult<T> {
  return { ok: true, value };
}

function err<T>(
  code: LexiconErrorCode,
  url: string,
  message: string,
  extra?: { status?: number; cause?: unknown },
): LexiconResult<T> {
  const error: LexiconError = {
    code,
    url,
    message,
    ...(extra?.status !== undefined ? { status: extra.status } : {}),
    ...(extra?.cause !== undefined ? { cause: extra.cause } : {}),
  };
  return { ok: false, error };
}

function ensureTrailingSlash(value: string): string {
  return value.endsWith('/') ? value : `${value}/`;
}

function stripLeadingSlashes(value: string): string {
  return value.replace(/^\/+/, '');
}

/**
 * Joins a base URL (relative subpath like `/vocab-builder/lexicon/` or absolute
 * `https://...` URL) with a validated relative asset path without producing
 * double slashes.
 */
export function joinLexiconUrl(baseUrl: string, relativePath: string): string {
  return `${ensureTrailingSlash(baseUrl)}${stripLeadingSlashes(relativePath)}`;
}

/**
 * Resolves the default lexicon base path from Vite's `import.meta.env.BASE_URL`,
 * falling back to `/vocab-builder/lexicon/` when running outside Vite.
 */
export function resolveDefaultLexiconBaseUrl(): string {
  const envBase =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.BASE_URL === 'string' &&
    import.meta.env.BASE_URL.trim().length > 0
      ? import.meta.env.BASE_URL.trim()
      : DEFAULT_APP_BASE_URL;

  return joinLexiconUrl(envBase, DEFAULT_LEXICON_SUBDIR);
}

function formatZodIssues(error: z.ZodError): string {
  const firstIssues = error.issues.slice(0, 3).map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
  const suffix = error.issues.length > 3 ? ` (+${error.issues.length - 3} more)` : '';
  return `${firstIssues.join('; ')}${suffix}`;
}

/**
 * Lazy-loading, in-memory cached client for static lexicon artifacts served
 * under `/vocab-builder/lexicon/` (INV-2, INV-7, OKR-1, OKR-2).
 *
 * - Zero React, Dexie, or `localStorage` dependencies.
 * - Deduplicates concurrent in-flight fetches for manifest, shards, and probes.
 * - Never caches failed HTTP, JSON, or Zod validation results.
 */
export class LexiconLoader {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly fallbackLexiconVersion: string;

  private manifestCache: LexiconManifest | null = null;
  private manifestInFlight: Promise<LexiconResult<LexiconManifest>> | null = null;

  private probesCache: PlacementProbes | null = null;
  private probesInFlight: Promise<LexiconResult<PlacementProbes>> | null = null;

  private readonly shardCache = new Map<string, Lexeme[]>();
  private readonly shardsInFlight = new Map<string, Promise<LexiconResult<Lexeme[]>>>();

  private cacheGeneration = 0;

  constructor(options: LexiconLoaderOptions = {}) {
    const rawBase = options.baseUrl?.trim();
    this.baseUrl = ensureTrailingSlash(
      rawBase && rawBase.length > 0 ? rawBase : resolveDefaultLexiconBaseUrl(),
    );
    this.fetchImpl = options.fetchImpl;
    this.fallbackLexiconVersion = options.lexiconVersion ?? '';
  }

  async loadManifest(): Promise<LexiconResult<LexiconManifest>> {
    if (this.manifestCache !== null) {
      return ok(this.manifestCache);
    }
    if (this.manifestInFlight !== null) {
      return this.manifestInFlight;
    }

    const generation = this.cacheGeneration;
    const url = joinLexiconUrl(this.baseUrl, DEFAULT_MANIFEST_PATH);

    const request = this.fetchAndValidate(url, RawLexiconManifestSchema, (raw) =>
      ok(toDomainManifest(raw)),
    ).then((result) => {
      if (result.ok && this.cacheGeneration === generation) {
        this.manifestCache = result.value;
      }
      return result;
    });

    this.manifestInFlight = request;
    try {
      return await request;
    } finally {
      if (this.manifestInFlight === request) {
        this.manifestInFlight = null;
      }
    }
  }

  async loadShard(tierId: string): Promise<LexiconResult<Lexeme[]>> {
    const expectedTier = parseTierNumber(tierId);
    if (!isValidShardId(tierId) || expectedTier === null) {
      const url = joinLexiconUrl(this.baseUrl, `shards/${tierId}.json`);
      return err('INVALID_SHARD_ID', url, `Invalid lexicon shard id "${tierId}".`);
    }

    const cached = this.shardCache.get(tierId);
    if (cached !== undefined) {
      return ok(cached);
    }

    const inFlight = this.shardsInFlight.get(tierId);
    if (inFlight !== undefined) {
      return inFlight;
    }

    const manifestRef = this.manifestCache?.shards.find((shard) => shard.tierId === tierId);
    if (this.manifestCache !== null && manifestRef === undefined) {
      const url = joinLexiconUrl(this.baseUrl, `shards/${tierId}.json`);
      return err(
        'SHARD_NOT_FOUND',
        url,
        `Shard "${tierId}" is not present in loaded manifest ${this.manifestCache.lexiconVersion}.`,
      );
    }

    const relativePath = manifestRef?.path ?? `shards/${tierId}.json`;
    const url = joinLexiconUrl(this.baseUrl, relativePath);
    if (!isSafeRelativeLexiconPath(relativePath)) {
      return err('INVALID_SHARD_ID', url, `Unsafe shard path "${relativePath}".`);
    }

    const generation = this.cacheGeneration;
    const lexiconVersion = this.manifestCache?.lexiconVersion ?? this.fallbackLexiconVersion;

    const request = this.fetchAndValidate(url, RawShardSchema, (rawEntries) => {
      const mismatched = rawEntries.find((entry) => entry.tier !== expectedTier);
      if (mismatched !== undefined) {
        return err<Lexeme[]>(
          'SCHEMA_ERROR',
          url,
          `Shard "${tierId}" contains entry "${mismatched.lexemeId}" with mismatched tier ${mismatched.tier} (expected ${expectedTier}).`,
        );
      }
      return ok(toDomainShard(rawEntries, lexiconVersion));
    }).then((result) => {
      if (result.ok && this.cacheGeneration === generation) {
        this.shardCache.set(tierId, result.value);
      }
      return result;
    });

    this.shardsInFlight.set(tierId, request);
    try {
      return await request;
    } finally {
      if (this.shardsInFlight.get(tierId) === request) {
        this.shardsInFlight.delete(tierId);
      }
    }
  }

  async loadPlacementProbes(): Promise<LexiconResult<PlacementProbes>> {
    if (this.probesCache !== null) {
      return ok(this.probesCache);
    }
    if (this.probesInFlight !== null) {
      return this.probesInFlight;
    }

    const relativePath = this.manifestCache?.probesPath ?? DEFAULT_PROBES_PATH;
    const url = joinLexiconUrl(this.baseUrl, relativePath);
    if (!isSafeRelativeLexiconPath(relativePath)) {
      return err('SCHEMA_ERROR', url, `Unsafe placement probes path "${relativePath}".`);
    }

    const generation = this.cacheGeneration;
    const request = this.fetchAndValidate(url, PlacementProbesSchema, (probes) => ok(probes)).then(
      (result) => {
        if (result.ok && this.cacheGeneration === generation) {
          this.probesCache = result.value;
        }
        return result;
      },
    );

    this.probesInFlight = request;
    try {
      return await request;
    } finally {
      if (this.probesInFlight === request) {
        this.probesInFlight = null;
      }
    }
  }

  /** Clears all cached lexicon payloads and invalidates pending cache writes. */
  clearCache(): void {
    this.cacheGeneration += 1;
    this.manifestCache = null;
    this.manifestInFlight = null;
    this.probesCache = null;
    this.probesInFlight = null;
    this.shardCache.clear();
    this.shardsInFlight.clear();
  }

  private async fetchAndValidate<TSchema extends z.ZodType, TOut>(
    url: string,
    schema: TSchema,
    transform: (parsed: z.output<TSchema>) => LexiconResult<TOut>,
  ): Promise<LexiconResult<TOut>> {
    const fetchFn = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return err('NETWORK_ERROR', url, `Fetch API is unavailable while requesting ${url}.`);
    }

    let response: Response;
    try {
      response = await fetchFn(url);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      return err('NETWORK_ERROR', url, `Network error fetching ${url}: ${detail}`, { cause });
    }

    if (!response.ok) {
      return err(
        'HTTP_ERROR',
        url,
        `HTTP ${response.status} while fetching ${url}.`,
        { status: response.status },
      );
    }

    let rawJson: unknown;
    try {
      if (typeof response.text === 'function') {
        const bodyText = await response.text();
        try {
          rawJson = JSON.parse(bodyText);
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          return err('PARSE_ERROR', url, `Invalid JSON payload from ${url}: ${detail}`, { cause });
        }
      } else {
        rawJson = await response.json();
      }
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      if (cause instanceof SyntaxError) {
        return err('PARSE_ERROR', url, `Invalid JSON payload from ${url}: ${detail}`, { cause });
      }
      return err('NETWORK_ERROR', url, `Failed to read response body from ${url}: ${detail}`, {
        cause,
      });
    }

    const parsed = schema.safeParse(rawJson);
    if (!parsed.success) {
      return err(
        'SCHEMA_ERROR',
        url,
        `Schema validation failed for ${url}: ${formatZodIssues(parsed.error)}`,
        { cause: parsed.error },
      );
    }

    return transform(parsed.data);
  }
}

export function createLexiconLoader(options: LexiconLoaderOptions = {}): LexiconLoader {
  return new LexiconLoader(options);
}
