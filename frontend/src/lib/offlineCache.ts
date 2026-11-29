import {
  sha256Hex,
  validateChunkPayload,
  validateOsintSnapshotManifest,
  type OsintChunkDomain,
  type OsintChunkPayload,
  type OsintChunkReference,
  type OsintChunkRetrievalSummary,
  type OsintSnapshotManifest,
} from "@/lib/osintSnapshotChunks";
import {
  createEmptyLastKnownGoodCacheProvenance,
  emptyCacheEvictionSummary,
  type LastKnownGoodCacheEvictionSummary,
  type LastKnownGoodCacheProvenance,
} from "@/lib/lastKnownGoodCacheTypes";

/**
 * Validated last-known-good publication cache.
 *
 * The cache is intentionally generation-coherent: individual domain chunks are written as
 * immutable artifacts, but a generation becomes visible only after every canonical chunk in
 * its manifest has passed byte-count, SHA-256, metadata checksum, schema, and semantic
 * validation. A partially written or corrupted later generation therefore cannot displace
 * the previous validated generation.
 *
 * It is also deliberately narrow. Only static public OSINT publication artifacts under
 * `data/osint/` are cacheable. Operator state, watch rules, queries, credentials, live-feed
 * responses, and any URL containing secret-shaped path material are outside the cache by
 * construction. This is a read-only continuity mechanism — not offline write support and
 * not synchronization.
 */
export const LKG_ARTIFACT_SCHEMA_VERSION = "godseye-last-known-good-artifact/v2";
export const LKG_LEGACY_ARTIFACT_SCHEMA_VERSION = "godseye-last-known-good-artifact/v1";
export const LKG_GENERATION_SCHEMA_VERSION = "godseye-last-known-good-generation/v1";
export const LKG_POINTER_SCHEMA_VERSION = "godseye-last-known-good-pointer/v1";
export const LKG_CACHE_DB_NAME = "godseye-intelligence-continuity";
export const LKG_CACHE_DB_VERSION = 1;
export const LKG_CACHE_MAX_TOTAL_BYTES = 12 * 1024 * 1024;
export const LKG_CACHE_MAX_ARTIFACT_BYTES = 4 * 1024 * 1024;
export const LKG_CACHE_MAX_GENERATIONS = 2;
export const LKG_CACHE_FRESH_MS = 90 * 60 * 1000;
export const LKG_CACHE_EXPIRES_MS = 36 * 60 * 60 * 1000;

const ARTIFACT_STORE = "artifacts";
const META_STORE = "meta";
const ACTIVE_POINTER_KEY = "active-generation";
const MANIFEST_CACHE_PATH = "data/osint/manifest.json";

export interface LastKnownGoodArtifactRecord {
  schemaVersion: typeof LKG_ARTIFACT_SCHEMA_VERSION;
  artifactId: string;
  kind: "manifest" | "domain-chunk";
  domain: OsintChunkDomain | null;
  path: string;
  bytes: number;
  /** SHA-256 of the exact payload bytes. For domain chunks this must equal the manifest hash. */
  sha256: string;
  /** SHA-256 over canonical cache metadata plus exact payload bytes; detects metadata tampering. */
  checksum: string;
  payloadText: string;
  /** Client-side successful network retrieval time for this artifact. */
  retrievedAtMs: number;
  /** Publication/source cursor timestamp carried by the manifest. */
  sourceRetrievedAt: string;
  cachedAtMs: number;
  snapshotGeneratedAt: string;
  publicationSha256: string;
  freshUntilMs: number;
  expiresAtMs: number;
  sourceRetrieval: OsintChunkRetrievalSummary | null;
}

interface LastKnownGoodGenerationRecord {
  schemaVersion: typeof LKG_GENERATION_SCHEMA_VERSION;
  id: string;
  publicationSha256: string;
  snapshotGeneratedAt: string;
  artifactIds: string[];
  artifactCount: number;
  bytes: number;
  cachedAtMs: number;
  activatedAtMs: number;
  freshUntilMs: number;
  expiresAtMs: number;
  checksum: string;
}

interface LastKnownGoodActivePointer {
  schemaVersion: typeof LKG_POINTER_SCHEMA_VERSION;
  id: typeof ACTIVE_POINTER_KEY;
  publicationSha256: string;
  updatedAtMs: number;
}

export interface LastKnownGoodStorage {
  getMeta(key: string): Promise<unknown>;
  putMeta(key: string, value: unknown): Promise<void>;
  deleteMeta(key: string): Promise<void>;
  allMeta(): Promise<Array<{ key: string; value: unknown }>>;
  getArtifact(key: string): Promise<unknown>;
  putArtifact(key: string, value: unknown): Promise<void>;
  deleteArtifact(key: string): Promise<void>;
  allArtifacts(): Promise<Array<{ key: string; value: unknown }>>;
}

export interface MemoryLastKnownGoodStorage extends LastKnownGoodStorage {
  meta: Map<string, unknown>;
  artifacts: Map<string, unknown>;
}

export interface CacheableSnapshotChunkInput {
  reference: OsintChunkReference;
  payloadText: string;
  retrievedAtMs: number;
}

export interface CacheableSnapshotInput {
  manifestText: string;
  manifestRetrievedAtMs: number;
  chunks: CacheableSnapshotChunkInput[];
}

export interface CacheLimits {
  maxTotalBytes: number;
  maxArtifactBytes: number;
  maxGenerations: number;
}

export interface LoadedCachedChunk {
  reference: OsintChunkReference;
  payload: OsintChunkPayload;
  payloadText: string;
  retrievedAtMs: number;
}

export interface LastKnownGoodLoadResult {
  status: "hit" | "empty" | "expired" | "corrupt" | "unavailable";
  manifest: OsintSnapshotManifest | null;
  chunks: LoadedCachedChunk[];
  provenance: LastKnownGoodCacheProvenance;
}

export interface LastKnownGoodSaveResult {
  saved: boolean;
  alreadyCached: boolean;
  error: string | null;
  provenance: LastKnownGoodCacheProvenance;
}

type ArtifactValidationStatus = "valid" | "migrated" | "expired" | "corrupt" | "unsupported" | "oversized" | "uncacheable" | "integrity-unavailable";

export interface ArtifactIntegrityValidationResult {
  valid: boolean;
  status: ArtifactValidationStatus;
  record: LastKnownGoodArtifactRecord | null;
  migrated: boolean;
  issues: string[];
}

const DEFAULT_LIMITS: CacheLimits = {
  maxTotalBytes: LKG_CACHE_MAX_TOTAL_BYTES,
  maxArtifactBytes: LKG_CACHE_MAX_ARTIFACT_BYTES,
  maxGenerations: LKG_CACHE_MAX_GENERATIONS,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validSha(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

function validIso(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function finitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function textBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function sha256Text(text: string): Promise<string | null> {
  const encoded = new TextEncoder().encode(text);
  return sha256Hex(encoded.buffer as ArrayBuffer);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(",")}}`;
}

function artifactChecksumMaterial(record: Omit<LastKnownGoodArtifactRecord, "checksum">): string {
  return stableJson({
    schemaVersion: record.schemaVersion,
    artifactId: record.artifactId,
    kind: record.kind,
    domain: record.domain,
    path: record.path,
    bytes: record.bytes,
    sha256: record.sha256,
    retrievedAtMs: record.retrievedAtMs,
    sourceRetrievedAt: record.sourceRetrievedAt,
    cachedAtMs: record.cachedAtMs,
    snapshotGeneratedAt: record.snapshotGeneratedAt,
    publicationSha256: record.publicationSha256,
    freshUntilMs: record.freshUntilMs,
    expiresAtMs: record.expiresAtMs,
    sourceRetrieval: record.sourceRetrieval,
    payloadText: record.payloadText,
  });
}

function generationChecksumMaterial(record: Omit<LastKnownGoodGenerationRecord, "checksum">): string {
  return stableJson({
    schemaVersion: record.schemaVersion,
    id: record.id,
    publicationSha256: record.publicationSha256,
    snapshotGeneratedAt: record.snapshotGeneratedAt,
    artifactIds: [...record.artifactIds].sort(),
    artifactCount: record.artifactCount,
    bytes: record.bytes,
    cachedAtMs: record.cachedAtMs,
    activatedAtMs: record.activatedAtMs,
    freshUntilMs: record.freshUntilMs,
    expiresAtMs: record.expiresAtMs,
  });
}

async function artifactChecksum(record: Omit<LastKnownGoodArtifactRecord, "checksum">): Promise<string | null> {
  return sha256Text(artifactChecksumMaterial(record));
}

async function generationChecksum(record: Omit<LastKnownGoodGenerationRecord, "checksum">): Promise<string | null> {
  return sha256Text(generationChecksumMaterial(record));
}

function artifactKey(publicationSha256: string, artifactId: string): string {
  return `artifact:${publicationSha256}:${artifactId}`;
}

function generationKey(publicationSha256: string): string {
  return `generation:${publicationSha256}`;
}

/**
 * The cacheable artifact surface is intentionally narrower than the manifest validator.
 * A manifest may legally describe a future path layout, but this cache only persists the
 * current static public publication layout. Query strings, parent traversal, credentials,
 * tokens, keys, secrets, and personalized state are not cacheable.
 */
export function isCacheablePublicArtifactPath(path: unknown): path is string {
  if (typeof path !== "string" || path.length === 0) return false;
  if (/[?#]|\.\.|[\u0000-\u001f]/.test(path)) return false;
  if (!/^data\/osint\/(?:manifest\.json|[a-z0-9-]+\.v1\.json)$/.test(path)) return false;
  if (/(secret|token|credential|api[-_]?key|bearer|password)/i.test(path)) return false;
  return true;
}

function normalizeArtifactRecord(raw: unknown, nowMs: number): { record: LastKnownGoodArtifactRecord | null; migrated: boolean; issues: string[] } {
  if (!isObject(raw)) return { record: null, migrated: false, issues: ["artifact record is not an object"] };
  if (raw.schemaVersion === LKG_ARTIFACT_SCHEMA_VERSION) {
    return { record: raw as unknown as LastKnownGoodArtifactRecord, migrated: false, issues: [] };
  }
  if (raw.schemaVersion !== LKG_LEGACY_ARTIFACT_SCHEMA_VERSION) {
    return { record: null, migrated: false, issues: [`unsupported artifact schema ${typeof raw.schemaVersion === "string" ? raw.schemaVersion : "missing"}`] };
  }

  // v1 predates explicit metadata checksums and cache freshness metadata. Migration is
  // deliberately conservative: v1 must still pass exact byte/hash validation, after which
  // a v2 checksum is computed and persisted. If bytes or hashes do not validate, the record
  // is treated as corruption rather than migrated.
  const generatedAt = validIso(raw.snapshotGeneratedAt) ? raw.snapshotGeneratedAt : new Date(0).toISOString();
  const generatedAtMs = Date.parse(generatedAt);
  const artifactId = typeof raw.artifactId === "string" ? raw.artifactId : "unknown";
  const kind = raw.kind === "manifest" ? "manifest" : "domain-chunk";
  const domain = kind === "domain-chunk" && typeof raw.domain === "string" ? raw.domain as OsintChunkDomain : null;
  const withoutChecksum = {
    schemaVersion: LKG_ARTIFACT_SCHEMA_VERSION,
    artifactId,
    kind,
    domain,
    path: typeof raw.path === "string" ? raw.path : "",
    bytes: typeof raw.bytes === "number" ? raw.bytes : -1,
    sha256: typeof raw.sha256 === "string" ? raw.sha256 : "",
    checksum: "",
    payloadText: typeof raw.payloadText === "string" ? raw.payloadText : "",
    retrievedAtMs: typeof raw.retrievedAtMs === "number" ? raw.retrievedAtMs : 0,
    sourceRetrievedAt: validIso(raw.sourceRetrievedAt) ? raw.sourceRetrievedAt : generatedAt,
    cachedAtMs: typeof raw.cachedAtMs === "number" ? raw.cachedAtMs : nowMs,
    snapshotGeneratedAt: generatedAt,
    publicationSha256: typeof raw.publicationSha256 === "string" ? raw.publicationSha256 : "",
    freshUntilMs: generatedAtMs + LKG_CACHE_FRESH_MS,
    expiresAtMs: generatedAtMs + LKG_CACHE_EXPIRES_MS,
    sourceRetrieval: isObject(raw.sourceRetrieval) ? raw.sourceRetrieval as unknown as OsintChunkRetrievalSummary : null,
  } satisfies LastKnownGoodArtifactRecord;
  return {
    record: withoutChecksum,
    migrated: true,
    issues: ["migrated v1 artifact record to v2 freshness/checksum schema"],
  };
}

/** Validate one artifact's schema, cacheability, expiration, exact byte count, payload SHA,
 *  and metadata checksum. Expired artifacts are not migrated or used. */
export async function validateArtifactRecordIntegrity(raw: unknown, nowMs: number, maxArtifactBytes = LKG_CACHE_MAX_ARTIFACT_BYTES): Promise<ArtifactIntegrityValidationResult> {
  const normalized = normalizeArtifactRecord(raw, nowMs);
  if (!normalized.record) {
    return { valid: false, status: "unsupported", record: null, migrated: false, issues: normalized.issues };
  }
  const record = normalized.record;
  const issues = [...normalized.issues];
  if (!validSha(record.sha256) || !validSha(record.publicationSha256)) issues.push("artifact hash metadata malformed");
  if (!validIso(record.snapshotGeneratedAt) || !validIso(record.sourceRetrievedAt)) issues.push("artifact retrieval timestamps malformed");
  if (!finitePositive(record.bytes) || !finitePositive(record.retrievedAtMs) || !finitePositive(record.cachedAtMs)) issues.push("artifact byte or retrieval counters malformed");
  if (!finitePositive(record.freshUntilMs) || !finitePositive(record.expiresAtMs) || record.freshUntilMs > record.expiresAtMs) issues.push("artifact freshness metadata malformed");
  if (!isCacheablePublicArtifactPath(record.path)) issues.push("artifact path is outside the cacheable static public OSINT surface");
  if (record.bytes > maxArtifactBytes) {
    return { valid: false, status: "oversized", record, migrated: normalized.migrated, issues: [...issues, `artifact exceeds ${maxArtifactBytes} byte guardrail`] };
  }
  if (issues.length > normalized.issues.length) {
    return { valid: false, status: "corrupt", record, migrated: normalized.migrated, issues };
  }
  if (record.expiresAtMs <= nowMs) {
    return { valid: false, status: "expired", record, migrated: normalized.migrated, issues: [...issues, "artifact expired"] };
  }
  if (textBytes(record.payloadText) !== record.bytes) {
    return { valid: false, status: "corrupt", record, migrated: normalized.migrated, issues: [...issues, "artifact byte count does not match stored payload"] };
  }
  const payloadHash = await sha256Text(record.payloadText);
  if (!payloadHash) {
    return { valid: false, status: "integrity-unavailable", record, migrated: normalized.migrated, issues: [...issues, "WebCrypto SHA-256 unavailable; cache cannot be validated"] };
  }
  if (payloadHash !== record.sha256) {
    return { valid: false, status: "corrupt", record, migrated: normalized.migrated, issues: [...issues, "artifact payload SHA-256 mismatch"] };
  }
  const expectedChecksum = await artifactChecksum(record);
  if (!expectedChecksum) {
    return { valid: false, status: "integrity-unavailable", record, migrated: normalized.migrated, issues: [...issues, "WebCrypto checksum unavailable"] };
  }
  if (normalized.migrated && !record.checksum) {
    const migratedRecord = { ...record, checksum: expectedChecksum };
    return { valid: true, status: "migrated", record: migratedRecord, migrated: true, issues };
  }
  if (record.checksum !== expectedChecksum) {
    return { valid: false, status: "corrupt", record, migrated: normalized.migrated, issues: [...issues, "artifact metadata checksum mismatch"] };
  }
  return { valid: true, status: normalized.migrated ? "migrated" : "valid", record, migrated: normalized.migrated, issues };
}

async function validateGenerationRecord(raw: unknown, nowMs: number): Promise<{ valid: boolean; expired: boolean; record: LastKnownGoodGenerationRecord | null; issues: string[] }> {
  if (!isObject(raw) || raw.schemaVersion !== LKG_GENERATION_SCHEMA_VERSION) {
    return { valid: false, expired: false, record: null, issues: ["generation schema missing or unsupported"] };
  }
  const record = raw as unknown as LastKnownGoodGenerationRecord;
  const issues: string[] = [];
  if (!validSha(record.publicationSha256) || record.id !== generationKey(record.publicationSha256)) issues.push("generation publication identity malformed");
  if (!validIso(record.snapshotGeneratedAt)) issues.push("generation source timestamp malformed");
  if (!Array.isArray(record.artifactIds) || record.artifactIds.some((id) => typeof id !== "string")) issues.push("generation artifact list malformed");
  if (!finitePositive(record.bytes) || !finitePositive(record.artifactCount) || !finitePositive(record.cachedAtMs) || !finitePositive(record.activatedAtMs)) issues.push("generation counters malformed");
  if (!finitePositive(record.freshUntilMs) || !finitePositive(record.expiresAtMs) || record.freshUntilMs > record.expiresAtMs) issues.push("generation freshness metadata malformed");
  if (issues.length > 0) return { valid: false, expired: false, record, issues };
  if (record.expiresAtMs <= nowMs) return { valid: false, expired: true, record, issues: ["generation expired"] };
  const expected = await generationChecksum(record);
  if (!expected) return { valid: false, expired: false, record, issues: ["WebCrypto checksum unavailable for generation"] };
  if (record.checksum !== expected) return { valid: false, expired: false, record, issues: ["generation metadata checksum mismatch"] };
  return { valid: true, expired: false, record, issues: [] };
}

interface ValidatedArtifactSet {
  manifest: OsintSnapshotManifest;
  manifestSha256: string;
  manifestBytes: number;
  chunks: Array<{
    reference: OsintChunkReference;
    payload: OsintChunkPayload;
    payloadText: string;
    bytes: number;
    sha256: string;
  }>;
}

async function validateSnapshotArtifactSet(manifestText: string, chunks: CacheableSnapshotChunkInput[]): Promise<{ value: ValidatedArtifactSet | null; errors: string[] }> {
  const errors: string[] = [];
  if (!isCacheablePublicArtifactPath(MANIFEST_CACHE_PATH)) errors.push("manifest path is not cacheable");
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestText);
  } catch (error) {
    return { value: null, errors: [`manifest JSON parse failed: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const manifestValidation = validateOsintSnapshotManifest(rawManifest);
  if (!manifestValidation.manifest) return { value: null, errors: manifestValidation.errors.map((error) => `cached manifest invalid: ${error}`) };
  const manifest = manifestValidation.manifest;
  const manifestBytes = textBytes(manifestText);
  const manifestSha256 = await sha256Text(manifestText);
  if (!manifestSha256) return { value: null, errors: ["WebCrypto SHA-256 unavailable; cache validation impossible"] };

  const inputs = new Map<OsintChunkDomain, CacheableSnapshotChunkInput>();
  for (const chunk of chunks) inputs.set(chunk.reference.id, chunk);
  const validatedChunks: ValidatedArtifactSet["chunks"] = [];
  for (const reference of manifest.chunks) {
    if (!isCacheablePublicArtifactPath(reference.path)) {
      errors.push(`chunk ${reference.id} path ${reference.path || "missing"} is outside the cacheable public artifact surface`);
      continue;
    }
    const input = inputs.get(reference.id);
    if (!input) {
      errors.push(`missing cached chunk ${reference.id}`);
      continue;
    }
    const bytes = textBytes(input.payloadText);
    if (bytes !== reference.bytes) errors.push(`chunk ${reference.id} byte-count drift: stored ${bytes}, manifest declares ${reference.bytes}`);
    const hash = await sha256Text(input.payloadText);
    if (!hash) {
      errors.push("WebCrypto SHA-256 unavailable; cache validation impossible");
      continue;
    }
    if (hash !== reference.sha256) errors.push(`chunk ${reference.id} SHA-256 drift between cached bytes and manifest`);
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(input.payloadText);
    } catch (error) {
      errors.push(`chunk ${reference.id} JSON parse failed: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const payloadValidation = validateChunkPayload(parsed, reference, manifest);
    if (!payloadValidation.payload) {
      errors.push(...payloadValidation.errors.map((error) => `cached ${error}`));
      continue;
    }
    validatedChunks.push({ reference, payload: payloadValidation.payload, payloadText: input.payloadText, bytes, sha256: hash });
  }
  if (validatedChunks.length !== manifest.chunks.length) errors.push("cached generation is incomplete");
  if (errors.length > 0) return { value: null, errors: [...new Set(errors)] };
  return {
    value: {
      manifest,
      manifestSha256,
      manifestBytes,
      chunks: validatedChunks,
    },
    errors: [],
  };
}

function freshnessState(nowMs: number, freshUntilMs: number, expiresAtMs: number): "fresh" | "stale" | "expired" {
  if (nowMs >= expiresAtMs) return "expired";
  return nowMs >= freshUntilMs ? "stale" : "fresh";
}

function provenanceFromGeneration({
  generation,
  artifacts,
  nowMs,
  status,
  used,
  integrityValidated,
  limits,
  generationCount,
  eviction,
  migrationPerformed,
  migrationDetail,
  issues,
  writeError,
}: {
  generation: LastKnownGoodGenerationRecord | null;
  artifacts: LastKnownGoodArtifactRecord[];
  nowMs: number;
  status: LastKnownGoodCacheProvenance["status"];
  used: boolean;
  integrityValidated: boolean;
  limits: CacheLimits;
  generationCount: number;
  eviction: LastKnownGoodCacheEvictionSummary;
  migrationPerformed?: boolean;
  migrationDetail?: string | null;
  issues?: string[];
  writeError?: string | null;
}): LastKnownGoodCacheProvenance {
  const artifactHashes: Record<string, string> = {};
  for (const artifact of artifacts) artifactHashes[artifact.artifactId] = artifact.sha256;
  const retrievedAtMs = artifacts.length > 0 ? Math.max(...artifacts.map((artifact) => artifact.retrievedAtMs)) : null;
  return {
    ...createEmptyLastKnownGoodCacheProvenance(status),
    publicationSha256: generation?.publicationSha256 ?? null,
    snapshotGeneratedAt: generation?.snapshotGeneratedAt ?? null,
    retrievedAtMs,
    cachedAtMs: generation?.cachedAtMs ?? null,
    activatedAtMs: generation?.activatedAtMs ?? null,
    cacheAgeMs: generation ? Math.max(0, nowMs - generation.cachedAtMs) : null,
    freshUntilMs: generation?.freshUntilMs ?? null,
    expiresAtMs: generation?.expiresAtMs ?? null,
    freshness: generation ? freshnessState(nowMs, generation.freshUntilMs, generation.expiresAtMs) : "unknown",
    artifactCount: generation?.artifactCount ?? artifacts.length,
    bytes: generation?.bytes ?? artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0),
    maxBytes: limits.maxTotalBytes,
    maxArtifactBytes: limits.maxArtifactBytes,
    generationCount,
    maxGenerations: limits.maxGenerations,
    artifactHashes,
    used,
    integrityValidated,
    checksumValidated: integrityValidated,
    eviction,
    migration: {
      performed: migrationPerformed === true,
      detail: migrationDetail ?? (migrationPerformed ? "legacy cache artifact schema migrated after cryptographic validation" : null),
    },
    issues: issues ?? [],
    writeError: writeError ?? null,
  };
}

async function deleteGenerationArtifacts(storage: LastKnownGoodStorage, generation: LastKnownGoodGenerationRecord | null, publicationSha256?: string): Promise<number> {
  let deleted = 0;
  const artifactIds = generation?.artifactIds ?? [];
  for (const key of artifactIds) {
    await storage.deleteArtifact(key);
    deleted += 1;
  }
  if (generation) await storage.deleteMeta(generation.id);
  else if (publicationSha256) await storage.deleteMeta(generationKey(publicationSha256));
  return deleted;
}

async function pruneCache(storage: LastKnownGoodStorage, nowMs: number, limits: CacheLimits): Promise<{ eviction: LastKnownGoodCacheEvictionSummary; generationCount: number }> {
  const eviction = emptyCacheEvictionSummary();
  const [metaEntries, artifactEntries] = await Promise.all([storage.allMeta(), storage.allArtifacts()]);
  const generations: LastKnownGoodGenerationRecord[] = [];
  for (const entry of metaEntries) {
    if (!entry.key.startsWith("generation:") || !isObject(entry.value)) continue;
    const generation = entry.value as unknown as LastKnownGoodGenerationRecord;
    if (validSha(generation.publicationSha256) && Array.isArray(generation.artifactIds)) generations.push(generation);
  }
  generations.sort((a, b) => b.activatedAtMs - a.activatedAtMs || a.id.localeCompare(b.id));
  const kept = new Set<string>();
  const keptArtifactIds = new Set<string>();
  let keptBytes = 0;
  for (const generation of generations) {
    const expired = finitePositive(generation.expiresAtMs) && generation.expiresAtMs <= nowMs;
    const overGenerationCount = kept.size >= limits.maxGenerations;
    const overByteBudget = keptBytes + generation.bytes > limits.maxTotalBytes;
    if (expired || overGenerationCount || overByteBudget) {
      eviction.evictedGenerationCount += 1;
      eviction.evictedBytes += generation.bytes;
      eviction.reasons.push(expired ? `expired generation ${generation.publicationSha256.slice(0, 12)}` : overGenerationCount ? `generation count guardrail ${generation.publicationSha256.slice(0, 12)}` : `byte budget guardrail ${generation.publicationSha256.slice(0, 12)}`);
      eviction.evictedArtifactCount += await deleteGenerationArtifacts(storage, generation);
      continue;
    }
    kept.add(generation.id);
    keptBytes += generation.bytes;
    for (const artifactId of generation.artifactIds) keptArtifactIds.add(artifactId);
  }
  for (const artifact of artifactEntries) {
    if (!keptArtifactIds.has(artifact.key)) {
      await storage.deleteArtifact(artifact.key);
      eviction.evictedArtifactCount += 1;
      if (isObject(artifact.value) && finitePositive(artifact.value.bytes)) eviction.evictedBytes += artifact.value.bytes;
    }
  }
  const active = await storage.getMeta(ACTIVE_POINTER_KEY);
  if (isObject(active) && typeof active.publicationSha256 === "string" && !kept.has(generationKey(active.publicationSha256))) {
    const newest = generations.find((generation) => kept.has(generation.id));
    if (newest) {
      await storage.putMeta(ACTIVE_POINTER_KEY, {
        schemaVersion: LKG_POINTER_SCHEMA_VERSION,
        id: ACTIVE_POINTER_KEY,
        publicationSha256: newest.publicationSha256,
        updatedAtMs: nowMs,
      } satisfies LastKnownGoodActivePointer);
    } else {
      await storage.deleteMeta(ACTIVE_POINTER_KEY);
    }
  }
  return { eviction, generationCount: kept.size };
}

/**
 * Persist a complete validated generation. The active-generation pointer is updated only
 * after every artifact has been written; failures leave the prior active generation intact.
 */
export async function saveLastKnownGoodSnapshot(
  storage: LastKnownGoodStorage | null,
  input: CacheableSnapshotInput,
  options: Partial<CacheLimits> & { nowMs?: number } = {},
): Promise<LastKnownGoodSaveResult> {
  const nowMs = options.nowMs ?? Date.now();
  const limits = { ...DEFAULT_LIMITS, ...options };
  const emptyProvenance = createEmptyLastKnownGoodCacheProvenance(storage ? "writing" : "unavailable");
  if (!storage) {
    return { saved: false, alreadyCached: false, error: "IndexedDB unavailable", provenance: { ...emptyProvenance, storage: "unavailable", writeError: "IndexedDB unavailable" } };
  }
  const validated = await validateSnapshotArtifactSet(input.manifestText, input.chunks);
  if (!validated.value) {
    const error = `cache write rejected: ${validated.errors.join("; ")}`;
    return {
      saved: false,
      alreadyCached: false,
      error,
      provenance: { ...emptyProvenance, status: "rejected", writeError: error, maxBytes: limits.maxTotalBytes, maxArtifactBytes: limits.maxArtifactBytes, maxGenerations: limits.maxGenerations },
    };
  }

  const artifactInputs = new Map(validated.value.chunks.map((chunk) => [chunk.reference.id, chunk]));
  const inputByDomain = new Map(input.chunks.map((chunk) => [chunk.reference.id, chunk]));
  const generatedAtMs = Date.parse(validated.value.manifest.generatedAt);
  const freshUntilMs = generatedAtMs + LKG_CACHE_FRESH_MS;
  const expiresAtMs = generatedAtMs + LKG_CACHE_EXPIRES_MS;
  const artifacts: LastKnownGoodArtifactRecord[] = [];
  const makeArtifact = (
    artifactId: string,
    kind: "manifest" | "domain-chunk",
    domain: OsintChunkDomain | null,
    path: string,
    payloadText: string,
    bytes: number,
    sha256: string,
    retrievedAtMs: number,
    sourceRetrieval: OsintChunkRetrievalSummary | null,
  ): Omit<LastKnownGoodArtifactRecord, "checksum"> => ({
    schemaVersion: LKG_ARTIFACT_SCHEMA_VERSION,
    artifactId,
    kind,
    domain,
    path,
    bytes,
    sha256,
    payloadText,
    retrievedAtMs,
    sourceRetrievedAt: validated.value!.manifest.generatedAt,
    cachedAtMs: nowMs,
    snapshotGeneratedAt: validated.value!.manifest.generatedAt,
    publicationSha256: validated.value!.manifest.publication.combinedSha256,
    freshUntilMs,
    expiresAtMs,
    sourceRetrieval,
  });

  artifacts.push({
    ...makeArtifact("manifest", "manifest", null, MANIFEST_CACHE_PATH, input.manifestText, validated.value.manifestBytes, validated.value.manifestSha256, input.manifestRetrievedAtMs, null),
    checksum: "",
  });
  for (const reference of validated.value.manifest.chunks) {
    const chunk = artifactInputs.get(reference.id)!;
    const originalInput = inputByDomain.get(reference.id)!;
    artifacts.push({
      ...makeArtifact(reference.id, "domain-chunk", reference.id, reference.path, chunk.payloadText, chunk.bytes, chunk.sha256, originalInput.retrievedAtMs, chunk.payload.retrieval),
      checksum: "",
    });
  }

  const oversized = artifacts.find((artifact) => artifact.bytes > limits.maxArtifactBytes);
  const totalBytes = artifacts.reduce((sum, artifact) => sum + artifact.bytes, 0);
  if (oversized || totalBytes > limits.maxTotalBytes) {
    const error = oversized
      ? `cache write rejected: artifact ${oversized.artifactId} is ${oversized.bytes} bytes, above the ${limits.maxArtifactBytes}-byte single-artifact guardrail`
      : `cache write rejected: generation is ${totalBytes} bytes, above the ${limits.maxTotalBytes}-byte total guardrail`;
    return {
      saved: false,
      alreadyCached: false,
      error,
      provenance: { ...emptyProvenance, status: "rejected", writeError: error, maxBytes: limits.maxTotalBytes, maxArtifactBytes: limits.maxArtifactBytes, maxGenerations: limits.maxGenerations },
    };
  }

  try {
    const publicationSha256 = validated.value.manifest.publication.combinedSha256;
    const generationId = generationKey(publicationSha256);
    const existing = await storage.getMeta(generationId);
    const existingValidation = existing ? await validateGenerationRecord(existing, nowMs) : null;
    if (existingValidation?.valid) {
      const pruned = await pruneCache(storage, nowMs, limits);
      const artifactsExisting = (await Promise.all((existingValidation.record?.artifactIds ?? []).map((id) => storage.getArtifact(id))))
        .filter((value): value is LastKnownGoodArtifactRecord => isObject(value)) as LastKnownGoodArtifactRecord[];
      return {
        saved: true,
        alreadyCached: true,
        error: null,
        provenance: provenanceFromGeneration({
          generation: existingValidation.record,
          artifacts: artifactsExisting,
          nowMs,
          status: "ready",
          used: false,
          integrityValidated: true,
          limits,
          generationCount: pruned.generationCount,
          eviction: pruned.eviction,
        }),
      };
    }

    const artifactsWithChecksums: LastKnownGoodArtifactRecord[] = [];
    for (const artifact of artifacts) {
      const checksum = await artifactChecksum(artifact);
      if (!checksum) throw new Error("WebCrypto SHA-256 unavailable while computing artifact checksum");
      artifactsWithChecksums.push({ ...artifact, checksum });
    }
    const artifactIds = artifactsWithChecksums.map((artifact) => artifactKey(publicationSha256, artifact.artifactId));
    const writtenKeys: string[] = [];
    try {
      for (let index = 0; index < artifactsWithChecksums.length; index += 1) {
        const key = artifactIds[index];
        await storage.putArtifact(key, artifactsWithChecksums[index]);
        writtenKeys.push(key);
      }
    } catch (error) {
      for (const key of writtenKeys) await storage.deleteArtifact(key).catch(() => undefined);
      throw error;
    }

    const generationWithoutChecksum = {
      schemaVersion: LKG_GENERATION_SCHEMA_VERSION,
      id: generationId,
      publicationSha256,
      snapshotGeneratedAt: validated.value.manifest.generatedAt,
      artifactIds,
      artifactCount: artifactsWithChecksums.length,
      bytes: totalBytes,
      cachedAtMs: nowMs,
      activatedAtMs: nowMs,
      freshUntilMs,
      expiresAtMs,
    } satisfies Omit<LastKnownGoodGenerationRecord, "checksum">;
    const checksum = await generationChecksum(generationWithoutChecksum);
    if (!checksum) throw new Error("WebCrypto SHA-256 unavailable while computing generation checksum");
    const generation: LastKnownGoodGenerationRecord = { ...generationWithoutChecksum, checksum };
    await storage.putMeta(generation.id, generation);
    await storage.putMeta(ACTIVE_POINTER_KEY, {
      schemaVersion: LKG_POINTER_SCHEMA_VERSION,
      id: ACTIVE_POINTER_KEY,
      publicationSha256,
      updatedAtMs: nowMs,
    } satisfies LastKnownGoodActivePointer);
    const pruned = await pruneCache(storage, nowMs, limits);
    return {
      saved: true,
      alreadyCached: false,
      error: null,
      provenance: provenanceFromGeneration({
        generation,
        artifacts: artifactsWithChecksums,
        nowMs,
        status: "ready",
        used: false,
        integrityValidated: true,
        limits,
        generationCount: pruned.generationCount,
        eviction: pruned.eviction,
      }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      saved: false,
      alreadyCached: false,
      error: message,
      provenance: { ...emptyProvenance, status: "write-error", writeError: message, maxBytes: limits.maxTotalBytes, maxArtifactBytes: limits.maxArtifactBytes, maxGenerations: limits.maxGenerations },
    };
  }
}

/** Load the newest generation that passes end-to-end validation. Corrupt newer generations
 *  are quarantined and older valid generations remain usable as the actual last known good. */
export async function loadLastKnownGoodSnapshot(
  storage: LastKnownGoodStorage | null,
  options: Partial<CacheLimits> & { nowMs?: number } = {},
): Promise<LastKnownGoodLoadResult> {
  const nowMs = options.nowMs ?? Date.now();
  const limits = { ...DEFAULT_LIMITS, ...options };
  if (!storage) {
    return {
      status: "unavailable",
      manifest: null,
      chunks: [],
      provenance: { ...createEmptyLastKnownGoodCacheProvenance("unavailable"), storage: "unavailable", issues: ["IndexedDB unavailable"] },
    };
  }
  const initialPrune = await pruneCache(storage, nowMs, limits);
  const metaEntries = await storage.allMeta();
  const generationEntries = metaEntries
    .filter((entry) => entry.key.startsWith("generation:"))
    .sort((a, b) => {
      const aTime = isObject(a.value) && finitePositive(a.value.activatedAtMs) ? a.value.activatedAtMs : 0;
      const bTime = isObject(b.value) && finitePositive(b.value.activatedAtMs) ? b.value.activatedAtMs : 0;
      return bTime - aTime || a.key.localeCompare(b.key);
    });
  const activeRaw = await storage.getMeta(ACTIVE_POINTER_KEY);
  const activePublication = isObject(activeRaw) && typeof activeRaw.publicationSha256 === "string" ? activeRaw.publicationSha256 : null;
  generationEntries.sort((a, b) => {
    const aActive = activePublication && a.key === generationKey(activePublication) ? 1 : 0;
    const bActive = activePublication && b.key === generationKey(activePublication) ? 1 : 0;
    return bActive - aActive;
  });

  const issues: string[] = [];
  let sawExpired = false;
  const sawGeneration = generationEntries.length > 0;
  let migrationPerformed = false;
  for (const entry of generationEntries) {
    const generationValidation = await validateGenerationRecord(entry.value, nowMs);
    if (!generationValidation.valid || !generationValidation.record) {
      sawExpired = sawExpired || generationValidation.expired;
      issues.push(...generationValidation.issues.map((issue) => `${entry.key}: ${issue}`));
      if (isObject(entry.value)) await deleteGenerationArtifacts(storage, entry.value as unknown as LastKnownGoodGenerationRecord);
      else await storage.deleteMeta(entry.key);
      continue;
    }
    const generation = generationValidation.record;
    const artifactRecords: LastKnownGoodArtifactRecord[] = [];
    const artifactTexts = new Map<string, string>();
    let generationError: string | null = null;
    for (const artifactId of generation.artifactIds) {
      const raw = await storage.getArtifact(artifactId);
      const validation = await validateArtifactRecordIntegrity(raw, nowMs, limits.maxArtifactBytes);
      if (!validation.valid || !validation.record) {
        generationError = `${artifactId}: ${validation.issues.join("; ") || validation.status}`;
        break;
      }
      if (validation.migrated) {
        migrationPerformed = true;
        await storage.putArtifact(artifactId, validation.record);
      }
      if (artifactKey(generation.publicationSha256, validation.record.artifactId) !== artifactId) {
        generationError = `${artifactId}: artifact identity does not match generation key`;
        break;
      }
      artifactRecords.push(validation.record);
      artifactTexts.set(validation.record.artifactId, validation.record.payloadText);
    }
    if (!generationError) {
      const manifestRecord = artifactRecords.find((artifact) => artifact.kind === "manifest");
      const manifestText = manifestRecord?.payloadText;
      if (!manifestRecord || !manifestText) generationError = "manifest artifact missing";
      else {
        const chunkInputs = validatedChunkInputsFromRecords(generation, artifactRecords);
        const setValidation = await validateSnapshotArtifactSet(manifestText, chunkInputs);
        if (!setValidation.value) generationError = setValidation.errors.join("; ");
        else {
          if (activePublication !== generation.publicationSha256) {
            await storage.putMeta(ACTIVE_POINTER_KEY, {
              schemaVersion: LKG_POINTER_SCHEMA_VERSION,
              id: ACTIVE_POINTER_KEY,
              publicationSha256: generation.publicationSha256,
              updatedAtMs: nowMs,
            } satisfies LastKnownGoodActivePointer);
          }
          const pruned = await pruneCache(storage, nowMs, limits);
          const chunksOut: LoadedCachedChunk[] = setValidation.value.chunks.map((chunk) => ({
            reference: chunk.reference,
            payload: chunk.payload,
            payloadText: chunk.payloadText,
            retrievedAtMs: artifactRecords.find((artifact) => artifact.artifactId === chunk.reference.id)?.retrievedAtMs ?? generation.cachedAtMs,
          }));
          const provenance = provenanceFromGeneration({
            generation,
            artifacts: artifactRecords,
            nowMs,
            status: "used",
            used: true,
            integrityValidated: true,
            limits,
            generationCount: pruned.generationCount,
            eviction: mergeEvictions(initialPrune.eviction, pruned.eviction),
            migrationPerformed,
            issues,
          });
          return { status: "hit", manifest: setValidation.value.manifest, chunks: chunksOut, provenance };
        }
      }
    }
    if (generationError) {
      issues.push(`${entry.key}: ${generationError}`);
      await deleteGenerationArtifacts(storage, generation);
    }
  }

  const finalPrune = await pruneCache(storage, nowMs, limits);
  const status = sawExpired ? "expired" : sawGeneration || issues.length > 0 ? "corrupt" : "empty";
  return {
    status,
    manifest: null,
    chunks: [],
    provenance: {
      ...createEmptyLastKnownGoodCacheProvenance(status === "empty" ? "empty" : "rejected"),
      maxBytes: limits.maxTotalBytes,
      maxArtifactBytes: limits.maxArtifactBytes,
      maxGenerations: limits.maxGenerations,
      generationCount: finalPrune.generationCount,
      eviction: mergeEvictions(initialPrune.eviction, finalPrune.eviction),
      migration: { performed: migrationPerformed, detail: migrationPerformed ? "legacy cache artifact schema migrated after cryptographic validation" : null },
      issues,
    },
  };
}

function validatedChunkInputsFromRecords(generation: LastKnownGoodGenerationRecord, artifacts: LastKnownGoodArtifactRecord[]): CacheableSnapshotChunkInput[] {
  const byDomain = new Map<OsintChunkDomain, LastKnownGoodArtifactRecord>();
  for (const artifact of artifacts) {
    if (artifact.kind === "domain-chunk" && artifact.domain) byDomain.set(artifact.domain, artifact);
  }
  // The caller immediately validates the set against the manifest, so absent domains are
  // discovered there. Reference objects embedded in cached payloads cannot be trusted to
  // reconstruct the manifest; use the artifacts only as byte carriers here.
  return artifacts
    .filter((artifact) => artifact.kind === "domain-chunk" && artifact.domain)
    .map((artifact) => ({
      reference: {
        id: artifact.domain!,
        title: artifact.artifactId,
        schemaVersion: `osint-domain-chunk/${artifact.domain}/v1`,
        path: artifact.path,
        relativePath: artifact.path.replace(/^data\/osint\//, ""),
        bytes: artifact.bytes,
        sha256: artifact.sha256,
        priority: 0,
        critical: false,
        dependencies: [],
        collections: [],
        counts: {},
        recordCounts: {},
        collectionCount: 0,
        sourceIds: [],
        retrieval: artifact.sourceRetrieval ?? {
          earliestRetrievedAt: null,
          latestRetrievedAt: null,
          retrievalStates: [],
          freshnessStates: [],
          preservedOrStale: false,
        },
      } satisfies OsintChunkReference,
      payloadText: artifact.payloadText,
      retrievedAtMs: artifact.retrievedAtMs,
    }))
    .filter((input) => generation.artifactIds.includes(artifactKey(generation.publicationSha256, input.reference.id)));
}

function mergeEvictions(a: LastKnownGoodCacheEvictionSummary, b: LastKnownGoodCacheEvictionSummary): LastKnownGoodCacheEvictionSummary {
  return {
    evictedGenerationCount: a.evictedGenerationCount + b.evictedGenerationCount,
    evictedArtifactCount: a.evictedArtifactCount + b.evictedArtifactCount,
    evictedBytes: a.evictedBytes + b.evictedBytes,
    reasons: [...new Set([...a.reasons, ...b.reasons])],
  };
}

/** Deterministic in-memory storage adapter used by validation harnesses. It implements the
 * same async key/value contract as IndexedDB without pretending to be persistent storage. */
export function createMemoryLastKnownGoodStorage(): MemoryLastKnownGoodStorage {
  const meta = new Map<string, unknown>();
  const artifacts = new Map<string, unknown>();
  return {
    meta,
    artifacts,
    async getMeta(key) { return meta.get(key); },
    async putMeta(key, value) { meta.set(key, structuredClone(value)); },
    async deleteMeta(key) { meta.delete(key); },
    async allMeta() { return [...meta.entries()].map(([key, value]) => ({ key, value: structuredClone(value) })); },
    async getArtifact(key) { return artifacts.get(key); },
    async putArtifact(key, value) { artifacts.set(key, structuredClone(value)); },
    async deleteArtifact(key) { artifacts.delete(key); },
    async allArtifacts() { return [...artifacts.entries()].map(([key, value]) => ({ key, value: structuredClone(value) })); },
  };
}

function openCacheDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(LKG_CACHE_DB_NAME, LKG_CACHE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ARTIFACT_STORE)) db.createObjectStore(ARTIFACT_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
    request.onblocked = () => reject(new Error("IndexedDB cache upgrade blocked by another tab"));
  });
}

async function transact(dbPromise: Promise<IDBDatabase>, storeName: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result: unknown;
    let operationError: unknown = null;
    try {
      const request = operation(store);
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => { operationError = request.error ?? new Error("IndexedDB request failed"); };
    } catch (error) {
      operationError = error;
    }
    transaction.oncomplete = () => {
      if (operationError) reject(operationError);
      else resolve(result);
    };
    transaction.onerror = () => reject(transaction.error ?? operationError ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? operationError ?? new Error("IndexedDB transaction aborted"));
  });
}

async function entriesFromStore(dbPromise: Promise<IDBDatabase>, storeName: string): Promise<Array<{ key: string; value: unknown }>> {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const entries: Array<{ key: string; value: unknown }> = [];
    const transaction = db.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      entries.push({ key: String(cursor.key), value: cursor.value });
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB cursor failed"));
    transaction.oncomplete = () => resolve(entries);
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB read transaction failed"));
  });
}

/** Browser IndexedDB adapter. No data is written until a complete generation has already
 *  passed validation in memory; schema-versioned records are then immutable artifacts. */
export function createIndexedDbLastKnownGoodStorage(factory?: IDBFactory): LastKnownGoodStorage | null {
  const idbFactory = factory ?? (typeof indexedDB === "undefined" ? null : indexedDB);
  if (!idbFactory) return null;
  let dbPromise: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!dbPromise) dbPromise = openCacheDatabase(idbFactory);
    return dbPromise;
  };
  return {
    async getMeta(key) { return transact(open(), META_STORE, "readonly", (store) => store.get(key)); },
    async putMeta(key, value) { await transact(open(), META_STORE, "readwrite", (store) => store.put(value, key)); },
    async deleteMeta(key) { await transact(open(), META_STORE, "readwrite", (store) => store.delete(key)); },
    async allMeta() { return entriesFromStore(open(), META_STORE); },
    async getArtifact(key) { return transact(open(), ARTIFACT_STORE, "readonly", (store) => store.get(key)); },
    async putArtifact(key, value) { await transact(open(), ARTIFACT_STORE, "readwrite", (store) => store.put(value, key)); },
    async deleteArtifact(key) { await transact(open(), ARTIFACT_STORE, "readwrite", (store) => store.delete(key)); },
    async allArtifacts() { return entriesFromStore(open(), ARTIFACT_STORE); },
  };
}
