import { Test, TestingModule } from '@nestjs/testing';
import { PricingController } from './pricing/pricing.controller';
import { PricingProgressGateway } from './pricing/gateways/pricing-progress.gateway';
import { PriceFinderService } from './pricing/services/price-finder.service';
import { PricingResponseCacheService } from './pricing/services/pricing-response-cache.service';
import type { ParsedPricingQueryDto } from './pricing/dto/pricing-query.dto';
import type { PricingRequestContext } from './pricing/types/pricing-request.types';
import type { PricingResponse } from './pricing/types/pricing-response.types';

describe('PricingController', () => {
  let controller: PricingController;

  const priceFinderService = {
    findPopularSteamVsDmarketOpportunities: jest.fn(),
  };

  const pricingResponseCacheService = {
    get: jest.fn(),
    set: jest.fn(),
  };

  const pricingProgressGateway = {
    emitProgress: jest.fn(),
  };

  const request: PricingRequestContext = {
    path: '/pricing/popular-steam-vs-dmarket',
    query: {
      targetSteamAmountUsd: '12.35',
      steamScanLimit: '200',
      steamFeePercent: '15',
      maxPriceBufferPercent: '20',
      progressRunId: 'run_123',
    },
  };

  const query: ParsedPricingQueryDto = {
    targetSteamAmountUsd: 12.35,
    steamScanLimit: 200,
    steamFeePercent: 15,
    maxPriceBufferPercent: 20,
    progressRunId: 'run_123',
  };

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [PricingController],
      providers: [
        { provide: PriceFinderService, useValue: priceFinderService },
        {
          provide: PricingResponseCacheService,
          useValue: pricingResponseCacheService,
        },
        { provide: PricingProgressGateway, useValue: pricingProgressGateway },
      ],
    }).compile();

    controller = app.get<PricingController>(PricingController);

    priceFinderService.findPopularSteamVsDmarketOpportunities.mockReset();
    pricingResponseCacheService.get.mockReset();
    pricingResponseCacheService.set.mockReset();
    pricingProgressGateway.emitProgress.mockReset();
  });

  it('returns cached response and skips service call', async () => {
    const cachedResponse = createPricingResponse();
    pricingResponseCacheService.get.mockReturnValue(cachedResponse);

    const response = await controller.findPopularSteamVsDmarket(request, query);

    expect(response).toEqual(cachedResponse);
    expect(priceFinderService.findPopularSteamVsDmarketOpportunities).not.toHaveBeenCalled();
    expect(pricingResponseCacheService.set).not.toHaveBeenCalled();

    expect(pricingProgressGateway.emitProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        runId: 'run_123',
        phase: 'init',
        status: 'active',
        message: 'Request started.',
      }),
    );

    expect(pricingProgressGateway.emitProgress).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        runId: 'run_123',
        phase: 'done',
        status: 'done',
        message: 'Completed from cache.',
      }),
    );
  });

  it('calls service and caches result on cache miss', async () => {
    const serviceResponse = createPricingResponse();
    pricingResponseCacheService.get.mockReturnValue(null);
    priceFinderService.findPopularSteamVsDmarketOpportunities.mockResolvedValue(
      serviceResponse,
    );

    const response = await controller.findPopularSteamVsDmarket(request, query);

    expect(response).toEqual(serviceResponse);
    expect(priceFinderService.findPopularSteamVsDmarketOpportunities).toHaveBeenCalledWith({
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 200,
      steamFeePercent: 15,
      maxPriceBufferPercent: 20,
      onProgress: expect.any(Function),
    });
    expect(pricingResponseCacheService.set).toHaveBeenCalledTimes(1);

    expect(pricingProgressGateway.emitProgress).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        runId: 'run_123',
        phase: 'init',
        status: 'active',
        message: 'Request started.',
      }),
    );

    expect(pricingProgressGateway.emitProgress).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        runId: 'run_123',
        phase: 'done',
        status: 'done',
        message: 'Processing completed.',
      }),
    );
  });

  it('emits error progress and rethrows', async () => {
    pricingResponseCacheService.get.mockReturnValue(null);
    priceFinderService.findPopularSteamVsDmarketOpportunities.mockRejectedValue(
      new Error('boom'),
    );

    await expect(
      controller.findPopularSteamVsDmarket(request, query),
    ).rejects.toThrow('boom');

    expect(pricingResponseCacheService.set).not.toHaveBeenCalled();
    expect(pricingProgressGateway.emitProgress).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        runId: 'run_123',
        phase: 'error',
        status: 'error',
        message: 'Search failed while processing external market data.',
      }),
    );
  });
});

function createPricingResponse(): PricingResponse {
  return {
    request: {
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 200,
      steamFeePercent: 15,
      maxPriceBufferPercent: 20,
    },
    marketContext: {
      scannedSteamItems: 0,
      steamPagesFetched: 0,
      candidateSteamItemsFound: 0,
      sellabilityChecked: 0,
      sellabilityWithOrderBook: 0,
      minSteamSellerProceedsNeededUsd: 12.35,
      maxSteamSellerProceedsAllowedUsd: 14.82,
    },
    bestByProfit: null,
    items: [],
  };
}
