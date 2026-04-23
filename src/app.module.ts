import { Module } from '@nestjs/common';
import { DmarketService } from './pricing/integrations/dmarket.service';
import { SteamMarketService } from './pricing/integrations/steam-market.service';
import { SimpleRateLimitGuard } from './pricing/guards/simple-rate-limit.guard';
import { PricingQueryPipe } from './pricing/pipes/pricing-query.pipe';
import { PricingController } from './pricing/pricing.controller';
import { PricingProgressGateway } from './pricing/gateways/pricing-progress.gateway';
import { PriceFinderService } from './pricing/services/price-finder.service';
import { PricingResponseCacheService } from './pricing/services/pricing-response-cache.service';

@Module({
  controllers: [PricingController],
  providers: [
    PriceFinderService,
    DmarketService,
    SteamMarketService,
    PricingResponseCacheService,
    SimpleRateLimitGuard,
    PricingProgressGateway,
    PricingQueryPipe,
  ],
})
export class AppModule {}
