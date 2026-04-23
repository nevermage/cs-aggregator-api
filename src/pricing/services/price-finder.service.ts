import { Injectable, Logger } from '@nestjs/common';
import { DmarketService } from './dmarket.service';
import {
  SteamMarketService,
  SteamOrderBookMetrics,
  SteamPopularItem,
} from './steam-market.service';
import type { PricingProgressPayload } from '../types/pricing-progress.types';

type FindPopularParams = {
  targetSteamAmountUsd: number;
  steamScanLimit: number;
  steamFeePercent: number;
  maxPriceBufferPercent: number;
  onProgress?: (payload: PricingProgressPayload) => void;
};

type SteamItemView = {
  title: string;
  hashName: string;
  popularityScore: number;
  steamSellPriceUsd: number;
  steamSellerProceedsUsd: number;
};

type ComparedItem = {
  steamItem: SteamItemView;
  orderBook: {
    highestBuyUsd: number;
    lowestSellUsd: number;
    spreadPercent: number;
    buyDepthNearTop: number;
    sellDepthNearTop: number;
    bidToAskDepthRatio: number;
    sellabilityScore: number;
  } | null;
  dmarket: { itemId: string; priceUsd: number } | null;
  comparison: {
    profitUsd: number;
    profitPercent: number | null;
    targetReached: boolean;
  } | null;
};

@Injectable()
export class PriceFinderService {
  private readonly logger = new Logger(PriceFinderService.name);

  constructor(
    private readonly dmarketService: DmarketService,
    private readonly steamMarketService: SteamMarketService,
  ) {}

  async findPopularSteamVsDmarketOpportunities(params: FindPopularParams) {
    const reportProgress = (payload: PricingProgressPayload) => {
      params.onProgress?.(payload);
    };

    this.logger.log(
      `Started request target=${params.targetSteamAmountUsd} steamScanLimit=${params.steamScanLimit} fee=${params.steamFeePercent}% maxBuffer=${params.maxPriceBufferPercent}%`,
    );

    reportProgress({
      phase: 'init',
      status: 'active',
      message: 'Preparing request parameters.',
    });

    const targetSteamAmountUsdCents = usdToCents(params.targetSteamAmountUsd);
    const minSteamProceedsUsdCents = targetSteamAmountUsdCents;
    const maxSteamProceedsUsdCents = findMaxSteamProceedsForRange(
      minSteamProceedsUsdCents,
      params.maxPriceBufferPercent,
    );
    this.logger.log(
      `Resolved Steam proceeds range min=${centsToUsd(minSteamProceedsUsdCents)} max=${centsToUsd(maxSteamProceedsUsdCents)}`,
    );
    reportProgress({
      phase: 'init',
      status: 'done',
      message: 'Request parameters prepared.',
    });

    reportProgress({
      phase: 'steamScan',
      status: 'active',
      message: 'Scanning Steam items by popularity.',
    });
    const selectedSteamItems = await this.collectPopularSteamItemsInPriceRange({
      minSteamProceedsUsdCents,
      maxSteamProceedsUsdCents,
      steamScanLimit: params.steamScanLimit,
      steamFeePercent: params.steamFeePercent,
    });
    this.logger.log(
      `Steam scan completed: pages=${selectedSteamItems.pagesFetched}, scanned=${selectedSteamItems.scanned}, candidates=${selectedSteamItems.items.length}`,
    );
    reportProgress({
      phase: 'steamScan',
      status: 'done',
      message: `Steam scan completed with ${selectedSteamItems.items.length} candidates.`,
    });

    const comparedItems: ComparedItem[] = [];
    const totalCandidates = selectedSteamItems.items.length;
    reportProgress({
      phase: 'dmarketComparison',
      status: 'active',
      message: 'Comparing Steam candidates with DMarket prices.',
      percent: 0,
    });

    let lastDmarketPercent = 0;
    const emitDmarketPercent = (processed: number) => {
      const currentPercent = Math.floor((processed / totalCandidates) * 100);
      if (currentPercent > lastDmarketPercent) {
        lastDmarketPercent = currentPercent;
        reportProgress({
          phase: 'dmarketComparison',
          status: 'active',
          message: `DMarket comparison in progress (${currentPercent}%).`,
          percent: currentPercent,
        });
      }
    };

    let sellabilityChecked = 0;
    let sellabilityWithOrderBook = 0;
    for (let i = 0; i < totalCandidates; i += 1) {
      const steamItem = selectedSteamItems.items[i];
      this.logger.log(
        `DMarket compare ${i + 1}/${totalCandidates}: ${steamItem.title}`,
      );
      const orderBook = await this.steamMarketService.getOrderBookMetrics(
        steamItem.hashName,
      );
      sellabilityChecked += 1;
      if (orderBook !== null) {
        sellabilityWithOrderBook += 1;
      }

      const cheapestDmarketItem =
        await this.dmarketService.getCheapestCs2ItemByTitle(steamItem.title);

      if (!cheapestDmarketItem) {
        comparedItems.push({
          steamItem: buildSteamItemView(steamItem, params.steamFeePercent),
          orderBook: mapOrderBookView(orderBook),
          dmarket: null,
          comparison: null,
        });
        emitDmarketPercent(i + 1);
        continue;
      }

      const steamNetUsdCents = getEstimatedSteamNet(
        steamItem,
        params.steamFeePercent,
      );
      const profitUsdCents =
        steamNetUsdCents - cheapestDmarketItem.dmarketPriceUsdCents;
      const profitPercent =
        cheapestDmarketItem.dmarketPriceUsdCents > 0
          ? Number(
              (
                (profitUsdCents / cheapestDmarketItem.dmarketPriceUsdCents) *
                100
              ).toFixed(2),
            )
          : null;

      comparedItems.push({
        steamItem: buildSteamItemView(steamItem, params.steamFeePercent),
        orderBook: mapOrderBookView(orderBook),
        dmarket: {
          itemId: cheapestDmarketItem.itemId,
          priceUsd: centsToUsd(cheapestDmarketItem.dmarketPriceUsdCents),
        },
        comparison: {
          profitUsd: centsToUsd(profitUsdCents),
          profitPercent,
          targetReached: steamNetUsdCents >= targetSteamAmountUsdCents,
        },
      });
      emitDmarketPercent(i + 1);
    }

    if (totalCandidates === 0) {
      reportProgress({
        phase: 'dmarketComparison',
        status: 'active',
        message: 'No candidates to compare on DMarket.',
        percent: 100,
      });
    }
    reportProgress({
      phase: 'dmarketComparison',
      status: 'done',
      message: 'DMarket comparison completed.',
      percent: 100,
    });

    reportProgress({
      phase: 'finalize',
      status: 'active',
      message: 'Finalizing and sorting opportunities.',
    });

    const sortedItems = comparedItems.sort((a, b) => {
      const aProfitPercent =
        a.comparison?.profitPercent ?? Number.NEGATIVE_INFINITY;
      const bProfitPercent =
        b.comparison?.profitPercent ?? Number.NEGATIVE_INFINITY;
      return bProfitPercent - aProfitPercent;
    });

    const bestWithComparison = sortedItems.find(
      (item) => item.comparison !== null,
    );
    const bestByProfit = bestWithComparison
      ? {
          title: bestWithComparison.steamItem.title,
          profitUsd: bestWithComparison.comparison!.profitUsd,
          profitPercent: bestWithComparison.comparison!.profitPercent,
        }
      : null;

    this.logger.log(
      `Completed request: compared=${sortedItems.length}, withDmarket=${sortedItems.filter((item) => item.comparison !== null).length}`,
    );
    reportProgress({
      phase: 'finalize',
      status: 'done',
      message: 'Response ready.',
    });

    return {
      request: {
        targetSteamAmountUsd: centsToUsd(targetSteamAmountUsdCents),
        steamScanLimit: params.steamScanLimit,
        steamFeePercent: params.steamFeePercent,
        maxPriceBufferPercent: params.maxPriceBufferPercent,
      },
      marketContext: {
        scannedSteamItems: selectedSteamItems.scanned,
        steamPagesFetched: selectedSteamItems.pagesFetched,
        candidateSteamItemsFound: selectedSteamItems.items.length,
        sellabilityChecked,
        sellabilityWithOrderBook,
        minSteamSellerProceedsNeededUsd: centsToUsd(minSteamProceedsUsdCents),
        maxSteamSellerProceedsAllowedUsd: centsToUsd(maxSteamProceedsUsdCents),
      },
      bestByProfit,
      items: sortedItems,
    };
  }

  private async collectPopularSteamItemsInPriceRange(params: {
    minSteamProceedsUsdCents: number;
    maxSteamProceedsUsdCents: number;
    steamScanLimit: number;
    steamFeePercent: number;
  }): Promise<{
    items: SteamPopularItem[];
    scanned: number;
    pagesFetched: number;
  }> {
    const selected: SteamPopularItem[] = [];
    const seenNames = new Set<string>();
    let scanned = 0;
    let pagesFetched = 0;
    let start = 0;

    while (scanned < params.steamScanLimit) {
      const page = await this.steamMarketService.getPopularCs2ItemsPage({
        start,
        minPriceUsdCents: params.minSteamProceedsUsdCents,
        maxPriceUsdCents: params.maxSteamProceedsUsdCents,
      });
      pagesFetched += 1;

      if (page.items.length === 0) {
        break;
      }

      for (const item of page.items) {
        scanned += 1;
        if (scanned > params.steamScanLimit) {
          break;
        }

        if (seenNames.has(item.hashName)) {
          continue;
        }
        seenNames.add(item.hashName);

        const priceForRangeCheckUsdCents =
          item.sellerProceedsUsdCents ??
          getEstimatedSteamNet(item, params.steamFeePercent);

        if (priceForRangeCheckUsdCents < params.minSteamProceedsUsdCents) {
          continue;
        }
        if (priceForRangeCheckUsdCents > params.maxSteamProceedsUsdCents) {
          continue;
        }

        selected.push(item);
      }

      this.logger.log(
        `Steam page ${pagesFetched}: scanned=${scanned}/${params.steamScanLimit}, candidates=${selected.length}`,
      );

      if (start + page.pageSize >= page.totalCount) {
        break;
      }

      start += page.pageSize;
    }

    return { items: selected, scanned, pagesFetched };
  }
}

function findMaxSteamProceedsForRange(
  minProceedsUsdCents: number,
  maxPriceBufferPercent: number,
): number {
  return Math.ceil(minProceedsUsdCents * (1 + maxPriceBufferPercent / 100));
}

function calcSteamSellerProceeds(
  grossPriceUsdCents: number,
  feePercent: number,
): number {
  const multiplier = Math.max(0, 1 - feePercent / 100);
  return Math.floor(grossPriceUsdCents * multiplier);
}

function getEstimatedSteamNet(
  steamItem: SteamPopularItem,
  steamFeePercent: number,
): number {
  return calcSteamSellerProceeds(steamItem.sellPriceUsdCents, steamFeePercent);
}

function buildSteamItemView(
  steamItem: SteamPopularItem,
  steamFeePercent: number,
): SteamItemView {
  const steamNetUsdCents = getEstimatedSteamNet(steamItem, steamFeePercent);
  return {
    title: steamItem.title,
    hashName: steamItem.hashName,
    popularityScore: steamItem.popularityScore,
    steamSellPriceUsd: centsToUsd(steamItem.sellPriceUsdCents),
    steamSellerProceedsUsd: centsToUsd(steamNetUsdCents),
  };
}

function mapOrderBookView(orderBook: SteamOrderBookMetrics | null) {
  if (!orderBook) {
    return null;
  }

  return {
    highestBuyUsd: centsToUsd(orderBook.highestBuyUsdCents),
    lowestSellUsd: centsToUsd(orderBook.lowestSellUsdCents),
    spreadPercent: orderBook.spreadPercent,
    buyDepthNearTop: orderBook.buyDepthNearTop,
    sellDepthNearTop: orderBook.sellDepthNearTop,
    bidToAskDepthRatio: orderBook.bidToAskDepthRatio,
    sellabilityScore: orderBook.sellabilityScore,
  };
}

function usdToCents(value: number): number {
  return Math.round(value * 100);
}

function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(2));
}
