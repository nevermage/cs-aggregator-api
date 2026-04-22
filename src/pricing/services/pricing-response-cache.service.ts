import { Injectable } from '@nestjs/common';

type CacheEntry = {
  value: unknown;
  expiresAt: number;
};

@Injectable()
export class PricingResponseCacheService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs = Number(
    process.env.PRICING_RESPONSE_CACHE_TTL_MS ?? '30000',
  );

  get<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) {
      return null;
    }

    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return null;
    }

    return entry.value as T;
  }

  hasFreshValue(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) {
      return false;
    }

    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return false;
    }

    return true;
  }

  set(key: string, value: unknown): void {
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
    this.cleanupExpiredIfNeeded();
  }

  private cleanupExpiredIfNeeded(): void {
    if (this.cache.size < 500) {
      return;
    }

    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
  }
}
