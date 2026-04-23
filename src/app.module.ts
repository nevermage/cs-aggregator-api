import { Module } from '@nestjs/common';
import { SimpleRateLimitGuard } from './pricing/guards/simple-rate-limit.guard';
import { PricingController } from './pricing/pricing.controller';
import { PricingProgressGateway } from './pricing/gateways/pricing-progress.gateway';
import { DmarketService } from './pricing/services/dmarket.service';
import { PriceFinderService } from './pricing/services/price-finder.service';
import { PricingResponseCacheService } from './pricing/services/pricing-response-cache.service';
import { SteamMarketService } from './pricing/services/steam-market.service';

@Module({
  controllers: [PricingController],
  providers: [
    PriceFinderService,
    DmarketService,
    SteamMarketService,
    PricingResponseCacheService,
    SimpleRateLimitGuard,
    PricingProgressGateway,
  ],
})
export class AppModule {}
