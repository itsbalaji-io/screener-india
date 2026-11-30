interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  bytes: number;
}

function estimateBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  if (
    value === null ||
    value === undefined ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return 8;
  }
  try {
    const json = JSON.stringify(value);
    return (json?.length ?? 0) * 2 || 64;
  } catch {
    return 1024;
  }
}

export class TtlCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private totalBytes = 0;

  constructor(ttlMs: number, maxEntries = 500, maxBytes = 50 * 1024 * 1024) {
    this.ttlMs = ttlMs;
    this.maxEntries = Math.max(1, maxEntries);
    this.maxBytes = Math.max(1, maxBytes);
  }

  get size(): number {
    return this.store.size;
  }

  get byteSize(): number {
    return this.totalBytes;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key) as CacheEntry<T> | undefined;
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
      return undefined;
    }
    // Refresh recency for LRU ordering
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.data;
  }

  set<T>(key: string, data: T, ttlMs?: number): void {
    const bytes = estimateBytes(data);
    const existing = this.store.get(key);
    if (existing) {
      this.store.delete(key);
      this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
    }

    if (bytes > this.maxBytes) {
      return;
    }

    while (
      this.store.size >= this.maxEntries ||
      (this.store.size > 0 && this.totalBytes + bytes > this.maxBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestEntry = this.store.get(oldestKey);
      this.store.delete(oldestKey);
      if (oldestEntry) {
        this.totalBytes = Math.max(0, this.totalBytes - oldestEntry.bytes);
      }
    }

    this.store.set(key, {
      data,
      expiresAt: Date.now() + (ttlMs ?? this.ttlMs),
      bytes,
    });
    this.totalBytes += bytes;
  }

  delete(key: string): void {
    const existing = this.store.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
      this.store.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
    this.totalBytes = 0;
  }
}
