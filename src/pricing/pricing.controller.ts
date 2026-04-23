import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SimpleRateLimitGuard } from './guards/simple-rate-limit.guard';
import { PricingProgressGateway } from './gateways/pricing-progress.gateway';
import { PricingResponseCacheService } from './services/pricing-response-cache.service';
import { PriceFinderService } from './services/price-finder.service';
import type {
  PricingProgressEvent,
  PricingProgressPayload,
} from './types/pricing-progress.types';
import { buildPricingRequestCacheKey } from './utils/pricing-cache-key.util';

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
    @Req()
    request: {
      originalUrl?: string;
      path?: string;
      query?: Record<string, unknown>;
    },
    @Query('targetSteamAmountUsd') targetSteamAmountUsd: string,
    @Query('steamScanLimit') steamScanLimit?: string,
    @Query('steamFeePercent') steamFeePercent?: string,
    @Query('maxPriceBufferPercent') maxPriceBufferPercent?: string,
    @Query('progressRunId') progressRunId?: string,
  ) {
    const targetUsd = Number(targetSteamAmountUsd);
    const parsedSteamScanLimit =
      steamScanLimit === undefined ? 10 : Number(steamScanLimit);
    const parsedSteamFeePercent =
      steamFeePercent === undefined ? 15 : Number(steamFeePercent);
    const parsedMaxPriceBufferPercent =
      maxPriceBufferPercent === undefined ? 15 : Number(maxPriceBufferPercent);

    if (!Number.isFinite(targetUsd) || targetUsd <= 0) {
      throw new BadRequestException(
        'Query param "targetSteamAmountUsd" must be a positive number.',
      );
    }

    if (
      !Number.isFinite(parsedSteamScanLimit) ||
      parsedSteamScanLimit < 10 ||
      parsedSteamScanLimit > 500
    ) {
      throw new BadRequestException(
        'Query param "steamScanLimit" must be a number between 10 and 500.',
      );
    }

    if (
      !Number.isFinite(parsedSteamFeePercent) ||
      parsedSteamFeePercent < 0 ||
      parsedSteamFeePercent > 30
    ) {
      throw new BadRequestException(
        'Query param "steamFeePercent" must be a number between 0 and 30.',
      );
    }

    if (
      !Number.isFinite(parsedMaxPriceBufferPercent) ||
      parsedMaxPriceBufferPercent < 0 ||
      parsedMaxPriceBufferPercent > 100
    ) {
      throw new BadRequestException(
        'Query param "maxPriceBufferPercent" must be a number between 0 and 100.',
      );
    }

    const normalizedProgressRunId = normalizeProgressRunId(progressRunId);
    this.emitProgress(normalizedProgressRunId, {
      phase: 'init',
      status: 'active',
      message: 'Request started.',
    });

    const cacheKey = buildPricingRequestCacheKey(request);
    const cached =
      this.pricingResponseCacheService.get<
        Awaited<
          ReturnType<
            PriceFinderService['findPopularSteamVsDmarketOpportunities']
          >
        >
      >(cacheKey);
    if (cached !== null) {
      this.emitProgress(normalizedProgressRunId, {
        phase: 'done',
        status: 'done',
        message: 'Completed from cache.',
      });
      return cached;
    }

    try {
      const result =
        await this.priceFinderService.findPopularSteamVsDmarketOpportunities({
          targetSteamAmountUsd: targetUsd,
          steamScanLimit: Math.floor(parsedSteamScanLimit),
          steamFeePercent: parsedSteamFeePercent,
          maxPriceBufferPercent: parsedMaxPriceBufferPercent,
          onProgress: (payload) =>
            this.emitProgress(normalizedProgressRunId, payload),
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

function normalizeProgressRunId(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) {
    return null;
  }

  return /^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : null;
}
