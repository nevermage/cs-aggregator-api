import { Injectable, Logger } from '@nestjs/common';

type SteamSearchResponse = {
  success?: boolean;
  total_count?: number;
  pagesize?: number;
  results?: unknown[];
};

type SteamSearchResult = {
  hash_name?: unknown;
  name?: unknown;
  sell_price?: unknown;
  sale_price?: unknown;
  sale_price_text?: unknown;
  sell_listings?: unknown;
};

type SteamSearchPageCache = {
  value: SteamPopularItemPage;
  expiresAt: number;
};

type SteamItemNameIdCache = {
  value: number | null;
  expiresAt: number;
};

type SteamOrderBookCache = {
  value: SteamOrderBookMetrics | null;
  expiresAt: number;
};

export type SteamPopularItem = {
  hashName: string;
  title: string;
  sellPriceUsdCents: number;
  sellerProceedsUsdCents: number | null;
  popularityScore: number;
};

export type SteamPopularItemPage = {
  items: SteamPopularItem[];
  totalCount: number;
  pageSize: number;
};

type SteamOrderHistogramResponse = {
  success?: number;
  highest_buy_order?: unknown;
  lowest_sell_order?: unknown;
  buy_order_graph?: unknown[];
  sell_order_graph?: unknown[];
};

export type SteamOrderBookMetrics = {
  highestBuyUsdCents: number;
  lowestSellUsdCents: number;
  spreadPercent: number;
  buyDepthNearTop: number;
  sellDepthNearTop: number;
  bidToAskDepthRatio: number;
  sellabilityScore: number;
};

type SteamPopularSearchParams = {
  start: number;
  minPriceUsdCents: number;
  maxPriceUsdCents: number;
};

@Injectable()
export class SteamMarketService {
  private readonly logger = new Logger(SteamMarketService.name);
  private readonly appId = Number(process.env.STEAM_APP_ID ?? '730');
  private readonly requestTimeoutMs = Number(
    process.env.STEAM_TIMEOUT_MS ?? '8000',
  );
  private readonly minDelayMs = Number(
    process.env.STEAM_MIN_DELAY_MS ?? '1200',
  );
  private readonly maxRetries = Number(process.env.STEAM_MAX_RETRIES ?? '2');
  private readonly retryBaseDelayMs = Number(
    process.env.STEAM_RETRY_BASE_DELAY_MS ?? '1500',
  );
  private readonly popularSearchCacheTtlMs = Number(
    process.env.STEAM_POPULAR_SEARCH_CACHE_TTL_MS ?? '45000',
  );
  private readonly itemNameIdCacheTtlMs = Number(
    process.env.STEAM_ITEM_NAMEID_CACHE_TTL_MS ?? '600000',
  );
  private readonly orderBookCacheTtlMs = Number(
    process.env.STEAM_ORDERBOOK_CACHE_TTL_MS ?? '60000',
  );

  private readonly popularSearchCache = new Map<string, SteamSearchPageCache>();
  private readonly itemNameIdCache = new Map<string, SteamItemNameIdCache>();
  private readonly orderBookCache = new Map<string, SteamOrderBookCache>();
  private readonly popularSearchInFlight = new Map<
    string,
    Promise<SteamPopularItemPage>
  >();
  private readonly orderBookInFlight = new Map<
    string,
    Promise<SteamOrderBookMetrics | null>
  >();
  private requestQueue: Promise<void> = Promise.resolve();
  private lastRequestAt = 0;

  async getPopularCs2ItemsPage(
    params: SteamPopularSearchParams,
  ): Promise<SteamPopularItemPage> {
    const safeParams: SteamPopularSearchParams = {
      start: Math.max(0, Math.floor(params.start)),
      minPriceUsdCents: Math.max(0, Math.floor(params.minPriceUsdCents)),
      maxPriceUsdCents: Math.max(0, Math.floor(params.maxPriceUsdCents)),
    };
    const key = `popular:${safeParams.start}:${safeParams.minPriceUsdCents}:${safeParams.maxPriceUsdCents}`;
    const cached = this.popularSearchCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const inFlight = this.popularSearchInFlight.get(key);
    if (inFlight) {
      return inFlight;
    }

    const task = this.runThrottled(async () => {
      const page = await this.fetchPopularItemsPageWithRetry(safeParams);
      this.popularSearchCache.set(key, {
        value: page,
        expiresAt: Date.now() + this.popularSearchCacheTtlMs,
      });
      return page;
    });
    this.popularSearchInFlight.set(key, task);

    try {
      return await task;
    } finally {
      this.popularSearchInFlight.delete(key);
    }
  }

  async getOrderBookMetrics(
    marketHashName: string,
  ): Promise<SteamOrderBookMetrics | null> {
    const normalizedName = marketHashName.trim();
    if (!normalizedName) {
      return null;
    }

    const cacheKey = normalizedName;
    const cached = this.orderBookCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const inFlight = this.orderBookInFlight.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const task = this.runThrottled(async () => {
      const itemNameId = await this.getItemNameId(normalizedName);
      if (itemNameId === null) {
        return null;
      }

      const url = new URL(
        'https://steamcommunity.com/market/itemordershistogram',
      );
      url.searchParams.set('country', 'US');
      url.searchParams.set('language', 'english');
      url.searchParams.set('currency', '1');
      url.searchParams.set('item_nameid', String(itemNameId));

      const response = await fetch(url, {
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      if (!response.ok) {
        return null;
      }

      const body = (await response.json()) as SteamOrderHistogramResponse;
      if (body.success !== 1) {
        return null;
      }

      const highestBuy = toNonNegativeInt(body.highest_buy_order);
      const lowestSell = toNonNegativeInt(body.lowest_sell_order);
      if (highestBuy === null || lowestSell === null || lowestSell < 1) {
        return null;
      }

      const spreadPercent = Number(
        (((lowestSell - highestBuy) / lowestSell) * 100).toFixed(2),
      );
      const buyDepthNearTop = calcDepthNearTop(
        body.buy_order_graph,
        highestBuy,
        0.01,
      );
      const sellDepthNearTop = calcDepthNearTop(
        body.sell_order_graph,
        lowestSell,
        0.01,
      );
      const bidToAskDepthRatio =
        sellDepthNearTop > 0
          ? Number((buyDepthNearTop / sellDepthNearTop).toFixed(4))
          : 0;
      const sellabilityScore = calcSellabilityScore(
        spreadPercent,
        bidToAskDepthRatio,
      );

      return {
        highestBuyUsdCents: highestBuy,
        lowestSellUsdCents: lowestSell,
        spreadPercent,
        buyDepthNearTop,
        sellDepthNearTop,
        bidToAskDepthRatio,
        sellabilityScore,
      };
    });

    const wrappedTask = task
      .then((value) => {
        this.orderBookCache.set(cacheKey, {
          value,
          expiresAt: Date.now() + this.orderBookCacheTtlMs,
        });
        return value;
      })
      .finally(() => {
        this.orderBookInFlight.delete(cacheKey);
      });

    this.orderBookInFlight.set(cacheKey, wrappedTask);
    return wrappedTask;
  }

  private async fetchPopularItemsPageWithRetry(
    params: SteamPopularSearchParams,
  ): Promise<SteamPopularItemPage> {
    const url = new URL('https://steamcommunity.com/market/search/render/');
    url.searchParams.set('norender', '1');
    url.searchParams.set('query', '');
    url.searchParams.set('start', String(params.start));
    url.searchParams.set('count', '10');
    url.searchParams.set('search_descriptions', '0');
    url.searchParams.set('sort_column', 'popular');
    url.searchParams.set('sort_dir', 'desc');
    url.searchParams.set('appid', String(this.appId));
    // Steam accepts different key styles in different deployments; send both.
    url.searchParams.set('price_min', String(params.minPriceUsdCents));
    url.searchParams.set('price_max', String(params.maxPriceUsdCents));
    url.searchParams.set('priceMin', String(params.minPriceUsdCents));
    url.searchParams.set('priceMax', String(params.maxPriceUsdCents));

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });

        if (response.status === 429) {
          if (attempt >= this.maxRetries) {
            this.logger.warn(
              `Steam popular search throttled with 429 at start=${params.start}.`,
            );
            return { items: [], totalCount: 0, pageSize: 10 };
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
          this.logger.warn(
            `Steam popular search failed at start=${params.start}: ${response.status}`,
          );
          return { items: [], totalCount: 0, pageSize: 10 };
        }

        const body = (await response.json()) as SteamSearchResponse;
        if (!body.success || !Array.isArray(body.results)) {
          return { items: [], totalCount: 0, pageSize: 10 };
        }

        const parsedItems = body.results
          .map((raw) => parseSteamPopularItem(raw))
          .filter((item): item is SteamPopularItem => item !== null);

        return {
          items: parsedItems,
          totalCount: toNonNegativeInt(body.total_count) ?? 0,
          pageSize: toPositiveInt(body.pagesize) ?? 10,
        };
      } catch (error) {
        if (attempt >= this.maxRetries) {
          this.logger.warn(
            `Steam popular search request failed at start=${params.start}: ${(error as Error).message}`,
          );
          return { items: [], totalCount: 0, pageSize: 10 };
        }

        await sleep(this.retryBaseDelayMs * (attempt + 1));
      }
    }

    return { items: [], totalCount: 0, pageSize: 10 };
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
      this.cleanupExpiredCache();
    }
  }

  private cleanupExpiredCache(): void {
    const totalCacheSize =
      this.popularSearchCache.size +
      this.itemNameIdCache.size +
      this.orderBookCache.size;
    if (totalCacheSize < 500) {
      return;
    }

    const now = Date.now();
    for (const [key, value] of this.popularSearchCache.entries()) {
      if (value.expiresAt <= now) {
        this.popularSearchCache.delete(key);
      }
    }
    for (const [key, value] of this.itemNameIdCache.entries()) {
      if (value.expiresAt <= now) {
        this.itemNameIdCache.delete(key);
      }
    }
    for (const [key, value] of this.orderBookCache.entries()) {
      if (value.expiresAt <= now) {
        this.orderBookCache.delete(key);
      }
    }
  }

  private async getItemNameId(marketHashName: string): Promise<number | null> {
    const cached = this.itemNameIdCache.get(marketHashName);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const url = `https://steamcommunity.com/market/listings/${this.appId}/${encodeURIComponent(
      marketHashName,
    )}`;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      if (!response.ok) {
        return null;
      }

      const html = await response.text();
      const match = html.match(/Market_LoadOrderSpread\(\s*(\d+)/);
      const itemNameId = match ? Number(match[1]) : NaN;
      const parsed = Number.isFinite(itemNameId) ? itemNameId : null;
      this.itemNameIdCache.set(marketHashName, {
        value: parsed,
        expiresAt: Date.now() + this.itemNameIdCacheTtlMs,
      });

      return parsed;
    } catch {
      return null;
    }
  }
}

export function parsePriceToCents(priceText: string): number | null {
  const normalized = priceText.replace(/[^\d.,]/g, '');
  if (!normalized) {
    return null;
  }

  const lastDot = normalized.lastIndexOf('.');
  const lastComma = normalized.lastIndexOf(',');
  const decimalSeparatorIndex = Math.max(lastDot, lastComma);

  let numericText: string;
  if (decimalSeparatorIndex >= 0) {
    const integerPart = normalized
      .slice(0, decimalSeparatorIndex)
      .replace(/[.,]/g, '');
    const fractionPart = normalized
      .slice(decimalSeparatorIndex + 1)
      .replace(/[.,]/g, '');
    numericText = `${integerPart}.${fractionPart}`;
  } else {
    numericText = normalized.replace(/[.,]/g, '');
  }

  const parsed = Number(numericText);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  return Math.round(parsed * 100);
}

function parseSteamPopularItem(raw: unknown): SteamPopularItem | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }

  const item = raw as SteamSearchResult;
  const hashName =
    asNonEmptyString(item.hash_name) ?? asNonEmptyString(item.name);
  const title = asNonEmptyString(item.name) ?? asNonEmptyString(item.hash_name);
  const sellPrice = toNonNegativeInt(item.sell_price);
  const sellerProceeds = toNonNegativeInt(item.sale_price);
  const popularity = toNonNegativeInt(item.sell_listings) ?? 0;

  if (!hashName || !title || sellPrice === null) {
    return null;
  }

  const parsedSellerProceeds =
    sellerProceeds ??
    parsePriceToCents(asNonEmptyString(item.sale_price_text) ?? '');

  return {
    hashName,
    title,
    sellPriceUsdCents: sellPrice,
    sellerProceedsUsdCents: parsedSellerProceeds,
    popularityScore: popularity,
  };
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function toNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }

  return null;
}

function toPositiveInt(value: unknown): number | null {
  const parsed = toNonNegativeInt(value);
  if (parsed === null || parsed < 1) {
    return null;
  }

  return parsed;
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

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }

  await new Promise((resolve) => setTimeout(resolve, ms));
}

function calcDepthNearTop(
  graph: unknown[] | undefined,
  referencePriceUsdCents: number,
  percentWindow: number,
): number {
  if (!Array.isArray(graph) || graph.length === 0) {
    return 0;
  }

  const low = referencePriceUsdCents * (1 - percentWindow);
  const high = referencePriceUsdCents * (1 + percentWindow);
  let depth = 0;

  for (const point of graph) {
    if (!Array.isArray(point) || point.length < 2) {
      continue;
    }

    const rawPrice = point[0];
    const rawQty = point[1];
    const price =
      typeof rawPrice === 'number'
        ? Math.round(rawPrice * 100)
        : typeof rawPrice === 'string'
          ? Math.round(Number(rawPrice) * 100)
          : NaN;
    const qty =
      typeof rawQty === 'number'
        ? rawQty
        : typeof rawQty === 'string'
          ? Number(rawQty.replace(/,/g, ''))
          : NaN;

    if (!Number.isFinite(price) || !Number.isFinite(qty)) {
      continue;
    }

    if (price >= low && price <= high) {
      depth += qty;
    }
  }

  return Number(depth.toFixed(2));
}

function calcSellabilityScore(
  spreadPercent: number,
  bidToAskDepthRatio: number,
): number {
  const spreadScore = clamp(100 - spreadPercent * 20, 0, 100);
  const depthScore = clamp(bidToAskDepthRatio * 100, 0, 100);
  return Math.round(spreadScore * 0.7 + depthScore * 0.3);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
