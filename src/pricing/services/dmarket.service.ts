import { Injectable, Logger } from '@nestjs/common';

type DmarketApiResponse = {
  objects?: unknown[];
  items?: unknown[];
};

type CachedDmarketLookup = {
  value: DmarketItem | null;
  expiresAt: number;
};

export type DmarketItem = {
  itemId: string;
  title: string;
  dmarketPriceUsdCents: number;
};

@Injectable()
export class DmarketService {
  private readonly logger = new Logger(DmarketService.name);
  private readonly baseUrl =
    process.env.DMARKET_API_BASE_URL ?? 'https://api.dmarket.com';
  private readonly gameId = process.env.DMARKET_GAME_ID ?? 'a8db';
  private readonly requestTimeoutMs = Number(
    process.env.DMARKET_TIMEOUT_MS ?? '9000',
  );
  private readonly titleSearchLimit = clampInt(
    process.env.DMARKET_TITLE_SEARCH_LIMIT,
    20,
    1,
    100,
  );
  private readonly useAuth = process.env.DMARKET_USE_AUTH === 'true';
  private readonly apiKey = process.env.DMARKET_API_KEY ?? '';
  private readonly minDelayMs = Number(
    process.env.DMARKET_MIN_DELAY_MS ?? (this.useAuth ? '120' : '600'),
  );
  private readonly maxRetries = Number(process.env.DMARKET_MAX_RETRIES ?? '2');
  private readonly retryBaseDelayMs = Number(
    process.env.DMARKET_RETRY_BASE_DELAY_MS ?? '1000',
  );
  private readonly cacheTtlMs = Number(
    process.env.DMARKET_CACHE_TTL_MS ?? '120000',
  );
  private readonly negativeCacheTtlMs = Number(
    process.env.DMARKET_NEGATIVE_CACHE_TTL_MS ?? '30000',
  );
  private hasWarnedMissingApiKey = false;
  private readonly cache = new Map<string, CachedDmarketLookup>();
  private readonly inFlight = new Map<string, Promise<DmarketItem | null>>();
  private requestQueue: Promise<void> = Promise.resolve();
  private lastRequestAt = 0;

  async getCheapestCs2ItemByTitle(title: string): Promise<DmarketItem | null> {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      return null;
    }

    const cacheKey = normalizedTitle.toLowerCase();
    const cached = this.getCached(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const inFlight = this.inFlight.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const task = this.runThrottled(() =>
      this.fetchCheapestCs2ItemByTitleWithRetry(normalizedTitle),
    )
      .then((result) => {
        this.storeCache(cacheKey, result);
        return result;
      })
      .finally(() => {
        this.inFlight.delete(cacheKey);
        this.cleanupExpiredCache();
      });
    this.inFlight.set(cacheKey, task);

    return task;
  }

  private async fetchCheapestCs2ItemByTitleWithRetry(
    normalizedTitle: string,
  ): Promise<DmarketItem | null> {
    const url = new URL('/exchange/v1/market/items', this.baseUrl);
    url.searchParams.set('gameId', this.gameId);
    url.searchParams.set('currency', 'USD');
    url.searchParams.set('limit', String(this.titleSearchLimit));
    url.searchParams.set('orderBy', 'price');
    url.searchParams.set('orderDir', 'asc');
    url.searchParams.set('title', normalizedTitle);

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const headers = this.getHeaders();
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });

      if (response.status === 429) {
        if (attempt >= this.maxRetries) {
          this.logger.warn(
            `DMarket throttled title lookup "${normalizedTitle}" with 429.`,
          );
          return null;
        }

        const retryAfterSec = parseRetryAfterSeconds(
          response.headers.get('retry-after'),
        );
        const retryDelayMs = Math.max(
          retryAfterSec * 1000,
          this.retryBaseDelayMs * (attempt + 1),
        );
        await sleep(retryDelayMs);
        continue;
      }

      if (!response.ok) {
        throw new Error(
          `DMarket title search failed (${response.status}): ${await response.text()}`,
        );
      }

      const body = (await response.json()) as DmarketApiResponse;
      const rawItems = Array.isArray(body.objects)
        ? body.objects
        : Array.isArray(body.items)
          ? body.items
          : [];

      for (const raw of rawItems) {
        const parsed = this.parseItem(raw);
        if (!parsed) {
          continue;
        }

        if (isCompatibleMarketTitle(normalizedTitle, parsed.title)) {
          return parsed;
        }
      }

      return null;
    }

    return null;
  }

  private getCached(key: string): DmarketItem | null | undefined {
    const cached = this.cache.get(key);
    if (!cached) {
      return undefined;
    }

    if (cached.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return undefined;
    }

    return cached.value;
  }

  private storeCache(key: string, value: DmarketItem | null): void {
    const ttl = value === null ? this.negativeCacheTtlMs : this.cacheTtlMs;
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
  }

  private cleanupExpiredCache(): void {
    if (this.cache.size < 500) {
      return;
    }

    const now = Date.now();
    for (const [key, value] of this.cache.entries()) {
      if (value.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
  }

  private parseItem(raw: unknown): DmarketItem | null {
    const candidate = asRecord(raw);
    if (!candidate) {
      return null;
    }

    const title =
      getString(candidate, 'title') ??
      getString(candidate, 'marketHashName') ??
      getString(asRecord(candidate.extra), 'name');
    const itemId =
      getString(candidate, 'itemId') ??
      getString(candidate, 'item_id') ??
      getString(candidate, 'id');
    const priceCents = extractUsdPriceCents(candidate);

    if (!title || !itemId || priceCents === null) {
      return null;
    }

    return {
      itemId,
      title,
      dmarketPriceUsdCents: priceCents,
    };
  }

  private getHeaders(): HeadersInit {
    const headers: HeadersInit = { Accept: 'application/json' };
    if (!this.useAuth) {
      return headers;
    }

    if (!this.apiKey) {
      if (!this.hasWarnedMissingApiKey) {
        this.logger.warn(
          'DMARKET_USE_AUTH=true but API key is missing. Request will be sent without auth headers.',
        );
        this.hasWarnedMissingApiKey = true;
      }
      return headers;
    }

    return {
      ...headers,
      'X-Api-Key': this.apiKey,
    };
  }

  private async runThrottled<T>(task: () => Promise<T>): Promise<T> {
    const previousQueue = this.requestQueue;
    let release: () => void = () => undefined;
    this.requestQueue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previousQueue;

    const elapsed = Date.now() - this.lastRequestAt;
    const delayMs = this.minDelayMs - elapsed;
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    try {
      const result = await task();
      this.lastRequestAt = Date.now();
      return result;
    } finally {
      release();
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }

  return value as Record<string, unknown>;
}

function getString(
  value: Record<string, unknown> | null,
  field: string,
): string | null {
  if (!value || typeof value[field] !== 'string') {
    return null;
  }

  return value[field];
}

function extractUsdPriceCents(item: Record<string, unknown>): number | null {
  const fromTopLevel = parsePotentialUsdPrice(item.priceUsd ?? item.priceUSD);
  if (fromTopLevel !== null) {
    return fromTopLevel;
  }

  const price = asRecord(item.price);
  if (!price) {
    return null;
  }

  return (
    parsePotentialUsdPrice(price.USD) ??
    parsePotentialUsdPrice(price.usd) ??
    parsePotentialUsdPrice(price.amount) ??
    parsePotentialUsdPrice(price.amountInUsd)
  );
}

function parsePotentialUsdPrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? value
      : Math.round(Math.max(0, value) * 100);
  }

  if (typeof value === 'string') {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }

    const numeric = Number(normalized);
    if (!Number.isFinite(numeric)) {
      return null;
    }

    return Number.isInteger(numeric)
      ? numeric
      : Math.round(Math.max(0, numeric) * 100);
  }

  return null;
}

function parseRetryAfterSeconds(retryAfterHeader: string | null): number {
  if (!retryAfterHeader) {
    return 0;
  }

  const seconds = Number(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds;
  }

  return 0;
}

type TitleFlags = {
  isStatTrak: boolean;
  isSouvenir: boolean;
};

function isCompatibleMarketTitle(
  steamTitle: string,
  dmarketTitle: string,
): boolean {
  const steamFlags = extractTitleFlags(steamTitle);
  const dmarketFlags = extractTitleFlags(dmarketTitle);
  if (steamFlags.isStatTrak !== dmarketFlags.isStatTrak) {
    return false;
  }
  if (steamFlags.isSouvenir !== dmarketFlags.isSouvenir) {
    return false;
  }

  return (
    normalizeComparableTitle(steamTitle) ===
    normalizeComparableTitle(dmarketTitle)
  );
}

function extractTitleFlags(title: string): TitleFlags {
  const normalized = title.toLowerCase();
  return {
    isStatTrak: /\bstattrak\b/.test(normalized),
    isSouvenir: /\bsouvenir\b/.test(normalized),
  };
}

function normalizeComparableTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[™]/g, '')
    .replace(/\bstattrak\b/g, '')
    .replace(/\bsouvenir\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampInt(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }

  await new Promise((resolve) => setTimeout(resolve, ms));
}
