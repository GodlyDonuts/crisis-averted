/**
 * Serializable provenance for the browser's validated last-known-good intelligence cache.
 * This type module is deliberately dependency-free so the snapshot runtime can expose cache
 * provenance without importing the IndexedDB implementation (which itself imports snapshot
 * validators).
 */
export type LastKnownGoodCacheStatus =
  | "unavailable"
  | "checking"
  | "empty"
  | "writing"
  | "ready"
  | "used"
  | "rejected"
  | "write-error";

export type LastKnownGoodFreshness = "fresh" | "stale" | "expired" | "unknown";

export interface LastKnownGoodCacheEvictionSummary {
  evictedGenerationCount: number;
  evictedArtifactCount: number;
  evictedBytes: number;
  reasons: string[];
}

export interface LastKnownGoodCacheProvenance {
  storage: "indexeddb" | "unavailable";
  schemaVersion: string;
  status: LastKnownGoodCacheStatus;
  /** True when the currently displayed chunk bytes came from this cache. */
  used: boolean;
  /** True only after byte count, artifact SHA-256, generation checksum, schema, manifest,
   *  chunk count, and payload semantic validation all passed. */
  integrityValidated: boolean;
  checksumValidated: boolean;
  publicationSha256: string | null;
  snapshotGeneratedAt: string | null;
  /** Latest client-side network retrieval timestamp represented in the cached generation. */
  retrievedAtMs: number | null;
  /** Time at which the complete generation was atomically activated in IndexedDB. */
  cachedAtMs: number | null;
  activatedAtMs: number | null;
  /** Exact age of cache activation at the time this provenance object was computed. */
  cacheAgeMs: number | null;
  freshUntilMs: number | null;
  expiresAtMs: number | null;
  freshness: LastKnownGoodFreshness;
  artifactCount: number;
  bytes: number;
  maxBytes: number;
  maxArtifactBytes: number;
  generationCount: number;
  maxGenerations: number;
  artifactHashes: Record<string, string>;
  eviction: LastKnownGoodCacheEvictionSummary;
  migration: {
    performed: boolean;
    detail: string | null;
  };
  /** Set when a live manifest fetch cryptographically confirms that the cached publication
   *  is still the current publication cursor. This does not erase the byte provenance;
   *  it simply means the validated cache is also current. */
  verifiedAgainstLivePublicationAtMs: number | null;
  issues: string[];
  writeError: string | null;
  /** The cache is a read-only continuity artifact. It is not a queue, sync protocol, or
   *  offline write/store-and-forward mechanism. */
  readOnly: true;
  offlineWriteSyncSupported: false;
  containsSecretsOrPersonalizedState: false;
}

export function emptyCacheEvictionSummary(): LastKnownGoodCacheEvictionSummary {
  return {
    evictedGenerationCount: 0,
    evictedArtifactCount: 0,
    evictedBytes: 0,
    reasons: [],
  };
}

export function createEmptyLastKnownGoodCacheProvenance(
  status: LastKnownGoodCacheStatus = "empty",
  schemaVersion = "godseye-last-known-good-artifact/v2",
): LastKnownGoodCacheProvenance {
  return {
    storage: "indexeddb",
    schemaVersion,
    status,
    used: false,
    integrityValidated: false,
    checksumValidated: false,
    publicationSha256: null,
    snapshotGeneratedAt: null,
    retrievedAtMs: null,
    cachedAtMs: null,
    activatedAtMs: null,
    cacheAgeMs: null,
    freshUntilMs: null,
    expiresAtMs: null,
    freshness: "unknown",
    artifactCount: 0,
    bytes: 0,
    maxBytes: 0,
    maxArtifactBytes: 0,
    generationCount: 0,
    maxGenerations: 0,
    artifactHashes: {},
    eviction: emptyCacheEvictionSummary(),
    migration: { performed: false, detail: null },
    verifiedAgainstLivePublicationAtMs: null,
    issues: [],
    writeError: null,
    readOnly: true,
    offlineWriteSyncSupported: false,
    containsSecretsOrPersonalizedState: false,
  };
}
