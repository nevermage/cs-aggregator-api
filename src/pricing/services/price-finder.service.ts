import { Injectable, Logger } from '@nestjs/common';
import { DmarketService } from '../integrations/dmarket.service';
import {
  SteamMarketService,
  type SteamPopularItem,
} from '../integrations/steam-market.service';
import {
  buildSteamItemView,
  calculateProfitPercent,
  centsToUsd,
  findMaxSteamProceedsForRange,
  getEstimatedSteamNet,
  mapOrderBookView,
  usdToCents,
} from '../pricing.calculator';
import type { PricingProgressPayload } from '../types/pricing-progress.types';
import type { ComparedItem, PricingResponse } from '../types/pricing-response.types';

export type FindPopularParams = {
  targetSteamAmountUsd: number;
  steamScanLimit: number;
  steamFeePercent: number;
  maxPriceBufferPercent: number;
  onProgress?: (payload: PricingProgressPayload) => void;
};

type SelectedSteamItems = {
  items: SteamPopularItem[];
  scanned: number;
  pagesFetched: number;
};

type SteamRange = {
  targetSteamAmountUsdCents: number;
  minSteamProceedsUsdCents: number;
  maxSteamProceedsUsdCents: number;
};

type ComparisonSummary = {
  comparedItems: ComparedItem[];
  sellabilityChecked: number;
  sellabilityWithOrderBook: number;
};

@Injectable()
export class PriceFinderService {
  private readonly logger = new Logger(PriceFinderService.name);

  constructor(
    private readonly dmarketService: DmarketService,
    private readonly steamMarketService: SteamMarketService,
  ) {}

  async findPopularSteamVsDmarketOpportunities(
    params: FindPopularParams,
  ): Promise<PricingResponse> {
    const reportProgress = this.createProgressReporter(params.onProgress);

    this.logger.log(
      `Started request target=${params.targetSteamAmountUsd} steamScanLimit=${params.steamScanLimit} fee=${params.steamFeePercent}% maxBuffer=${params.maxPriceBufferPercent}%`,
    );

    reportProgress({
      phase: 'init',
      status: 'active',
      message: 'Preparing request parameters.',
    });

    const steamRange = this.resolveSteamRange(
      params.targetSteamAmountUsd,
      params.maxPriceBufferPercent,
    );

    this.logger.log(
      `Resolved Steam proceeds range min=${centsToUsd(steamRange.minSteamProceedsUsdCents)} max=${centsToUsd(steamRange.maxSteamProceedsUsdCents)}`,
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
      minSteamProceedsUsdCents: steamRange.minSteamProceedsUsdCents,
      maxSteamProceedsUsdCents: steamRange.maxSteamProceedsUsdCents,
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

    reportProgress({
      phase: 'dmarketComparison',
      status: 'active',
      message: 'Comparing Steam candidates with DMarket prices.',
      percent: 0,
    });

    const comparisonSummary = await this.compareCandidates({
      selectedSteamItems,
      steamFeePercent: params.steamFeePercent,
      targetSteamAmountUsdCents: steamRange.targetSteamAmountUsdCents,
      reportProgress,
    });

    if (selectedSteamItems.items.length === 0) {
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

    const response = this.buildResponse({
      params,
      steamRange,
      selectedSteamItems,
      comparisonSummary,
    });

    this.logger.log(
      `Completed request: compared=${response.items.length}, withDmarket=${response.items.filter((item) => item.comparison !== null).length}`,
    );

    reportProgress({
      phase: 'finalize',
      status: 'done',
      message: 'Response ready.',
    });

    return response;
  }

  private createProgressReporter(
    onProgress: FindPopularParams['onProgress'],
  ): (payload: PricingProgressPayload) => void {
    return (payload: PricingProgressPayload) => {
      onProgress?.(payload);
    };
  }

  private resolveSteamRange(
    targetSteamAmountUsd: number,
    maxPriceBufferPercent: number,
  ): SteamRange {
    const targetSteamAmountUsdCents = usdToCents(targetSteamAmountUsd);
    const minSteamProceedsUsdCents = targetSteamAmountUsdCents;
    const maxSteamProceedsUsdCents = findMaxSteamProceedsForRange(
      minSteamProceedsUsdCents,
      maxPriceBufferPercent,
    );

    return {
      targetSteamAmountUsdCents,
      minSteamProceedsUsdCents,
      maxSteamProceedsUsdCents,
    };
  }

  private async compareCandidates(params: {
    selectedSteamItems: SelectedSteamItems;
    steamFeePercent: number;
    targetSteamAmountUsdCents: number;
    reportProgress: (payload: PricingProgressPayload) => void;
  }): Promise<ComparisonSummary> {
    const comparedItems: ComparedItem[] = [];
    const totalCandidates = params.selectedSteamItems.items.length;

    let lastDmarketPercent = 0;
    const emitDmarketPercent = (processed: number) => {
      const currentPercent = Math.floor((processed / totalCandidates) * 100);
      if (currentPercent > lastDmarketPercent) {
        lastDmarketPercent = currentPercent;
        params.reportProgress({
          phase: 'dmarketComparison',
          status: 'active',
          message: `DMarket comparison in progress (${currentPercent}%).`,
          percent: currentPercent,
        });
      }
    };

    let sellabilityChecked = 0;
    let sellabilityWithOrderBook = 0;

    for (let index = 0; index < totalCandidates; index += 1) {
      const steamItem = params.selectedSteamItems.items[index];
      this.logger.log(`DMarket compare ${index + 1}/${totalCandidates}: ${steamItem.title}`);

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
        emitDmarketPercent(index + 1);
        continue;
      }

      const steamNetUsdCents = getEstimatedSteamNet(
        steamItem,
        params.steamFeePercent,
      );
      const profitUsdCents =
        steamNetUsdCents - cheapestDmarketItem.dmarketPriceUsdCents;

      comparedItems.push({
        steamItem: buildSteamItemView(steamItem, params.steamFeePercent),
        orderBook: mapOrderBookView(orderBook),
        dmarket: {
          itemId: cheapestDmarketItem.itemId,
          priceUsd: centsToUsd(cheapestDmarketItem.dmarketPriceUsdCents),
        },
        comparison: {
          profitUsd: centsToUsd(profitUsdCents),
          profitPercent: calculateProfitPercent(
            profitUsdCents,
            cheapestDmarketItem.dmarketPriceUsdCents,
          ),
          targetReached: steamNetUsdCents >= params.targetSteamAmountUsdCents,
        },
      });

      emitDmarketPercent(index + 1);
    }

    return {
      comparedItems,
      sellabilityChecked,
      sellabilityWithOrderBook,
    };
  }

  private buildResponse(params: {
    params: FindPopularParams;
    steamRange: SteamRange;
    selectedSteamItems: SelectedSteamItems;
    comparisonSummary: ComparisonSummary;
  }): PricingResponse {
    const sortedItems = [...params.comparisonSummary.comparedItems].sort((a, b) => {
      const aProfitPercent = a.comparison?.profitPercent ?? Number.NEGATIVE_INFINITY;
      const bProfitPercent = b.comparison?.profitPercent ?? Number.NEGATIVE_INFINITY;
      return bProfitPercent - aProfitPercent;
    });

    const bestWithComparison = sortedItems.find(
      (item) => item.comparison !== null,
    );

    const bestByProfit =
      bestWithComparison && bestWithComparison.comparison
        ? {
            title: bestWithComparison.steamItem.title,
            profitUsd: bestWithComparison.comparison.profitUsd,
            profitPercent: bestWithComparison.comparison.profitPercent,
          }
        : null;

    return {
      request: {
        targetSteamAmountUsd: centsToUsd(params.steamRange.targetSteamAmountUsdCents),
        steamScanLimit: params.params.steamScanLimit,
        steamFeePercent: params.params.steamFeePercent,
        maxPriceBufferPercent: params.params.maxPriceBufferPercent,
      },
      marketContext: {
        scannedSteamItems: params.selectedSteamItems.scanned,
        steamPagesFetched: params.selectedSteamItems.pagesFetched,
        candidateSteamItemsFound: params.selectedSteamItems.items.length,
        sellabilityChecked: params.comparisonSummary.sellabilityChecked,
        sellabilityWithOrderBook: params.comparisonSummary.sellabilityWithOrderBook,
        minSteamSellerProceedsNeededUsd: centsToUsd(
          params.steamRange.minSteamProceedsUsdCents,
        ),
        maxSteamSellerProceedsAllowedUsd: centsToUsd(
          params.steamRange.maxSteamProceedsUsdCents,
        ),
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
  }): Promise<SelectedSteamItems> {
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
