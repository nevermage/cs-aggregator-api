import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { ParsedPricingQueryDto } from './dto/pricing-query.dto';
import { PricingProgressGateway } from './gateways/pricing-progress.gateway';
import { SimpleRateLimitGuard } from './guards/simple-rate-limit.guard';
import { PricingQueryPipe } from './pipes/pricing-query.pipe';
import { PriceFinderService } from './services/price-finder.service';
import { PricingResponseCacheService } from './services/pricing-response-cache.service';
import type {
  PricingProgressEvent,
  PricingProgressPayload,
} from './types/pricing-progress.types';
import type { PricingRequestContext } from './types/pricing-request.types';
import type { PricingResponse } from './types/pricing-response.types';
import { buildPricingRequestCacheKey } from './utils/pricing-cache-key.util';
import { normalizeProgressRunId } from './utils/progress-run-id.util';

@Controller('pricing')
export class PricingController {
  constructor(
    private readonly priceFinderService: PriceFinderService,
    private readonly pricingResponseCacheService: PricingResponseCacheService,
    private readonly pricingProgressGateway: PricingProgressGateway,
  ) {}

  @Get('popular-steam-vs-dmarket')
  @UseGuards(SimpleRateLimitGuard)
  async findPopularSteamVsDmarket(
    @Req() request: PricingRequestContext,
    @Query(PricingQueryPipe) query: ParsedPricingQueryDto,
  ): Promise<PricingResponse> {
    const normalizedProgressRunId = normalizeProgressRunId(query.progressRunId);

    this.emitProgress(normalizedProgressRunId, {
      phase: 'init',
      status: 'active',
      message: 'Request started.',
    });

    const cacheKey = buildPricingRequestCacheKey(request);
    const cached = this.pricingResponseCacheService.get<PricingResponse>(cacheKey);

    if (cached !== null) {
      this.emitProgress(normalizedProgressRunId, {
        phase: 'done',
        status: 'done',
        message: 'Completed from cache.',
      });
      return cached;
    }

    try {
      const result = await this.priceFinderService.findPopularSteamVsDmarketOpportunities({
        targetSteamAmountUsd: query.targetSteamAmountUsd,
        steamScanLimit: query.steamScanLimit,
        steamFeePercent: query.steamFeePercent,
        maxPriceBufferPercent: query.maxPriceBufferPercent,
        onProgress: (payload) => this.emitProgress(normalizedProgressRunId, payload),
      });

      this.pricingResponseCacheService.set(cacheKey, result);

      this.emitProgress(normalizedProgressRunId, {
        phase: 'done',
        status: 'done',
        message: 'Processing completed.',
      });

      return result;
    } catch (error) {
      this.emitProgress(normalizedProgressRunId, {
        phase: 'error',
        status: 'error',
        message: 'Search failed while processing external market data.',
      });
      throw error;
    }
  }

  private emitProgress(
    runId: string | null,
    payload: PricingProgressPayload,
  ): void {
    if (runId === null) {
      return;
    }

    const event: PricingProgressEvent = {
      runId,
      ...payload,
      timestamp: new Date().toISOString(),
    };

    this.pricingProgressGateway.emitProgress(event);
  }
}
