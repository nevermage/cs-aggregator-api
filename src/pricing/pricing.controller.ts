import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SimpleRateLimitGuard } from './guards/simple-rate-limit.guard';
import { PricingResponseCacheService } from './services/pricing-response-cache.service';
import { PriceFinderService } from './services/price-finder.service';
import { buildPricingRequestCacheKey } from './utils/pricing-cache-key.util';

@Controller('pricing')
export class PricingController {
  constructor(
    private readonly priceFinderService: PriceFinderService,
    private readonly pricingResponseCacheService: PricingResponseCacheService,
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

    const cacheKey = buildPricingRequestCacheKey(request);
    const cached =
      this.pricingResponseCacheService.get<Awaited<ReturnType<PriceFinderService['findPopularSteamVsDmarketOpportunities']>>>(
        cacheKey,
      );
    if (cached !== null) {
      return cached;
    }

    const result = await this.priceFinderService.findPopularSteamVsDmarketOpportunities({
      targetSteamAmountUsd: targetUsd,
      steamScanLimit: Math.floor(parsedSteamScanLimit),
      steamFeePercent: parsedSteamFeePercent,
      maxPriceBufferPercent: parsedMaxPriceBufferPercent,
    });
    this.pricingResponseCacheService.set(cacheKey, result);

    return result;
  }
}
