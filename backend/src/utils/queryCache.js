/**
 * Fitur 115: Penyimpanan sementara (cache) hasil kueri berat dengan TTL dan invalidasi otomatis.
 */
class QueryCache {
  constructor() {
    this.store = new Map();
    this.stats = { hits: 0, misses: 0, invalidations: 0 };
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.stats.misses += 1;
      return null;
    }
    this.stats.hits += 1;
    return entry.value;
  }

  set(key, value, ttlMs = 30000) {
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs, cachedAt: Date.now() });
  }

  invalidatePrefix(prefix) {
    let removed = 0;
    for (const k of this.store.keys()) {
      if (k.startsWith(prefix)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    this.stats.invalidations += removed;
    return removed;
  }

  clear() {
    this.stats.invalidations += this.store.size;
    this.store.clear();
  }

  getStats() {
    return { ...this.stats, size: this.store.size };
  }
}

module.exports = new QueryCache();
