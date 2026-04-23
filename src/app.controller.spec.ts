import { Test, TestingModule } from '@nestjs/testing';
import { PricingController } from './pricing/pricing.controller';
import { PriceFinderService } from './pricing/services/price-finder.service';

describe('PricingController', () => {
  let controller: PricingController;
  const priceFinderService = {
    findPopularSteamVsDmarketOpportunities: jest.fn(),
  };

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [PricingController],
      providers: [
        { provide: PriceFinderService, useValue: priceFinderService },
      ],
    }).compile();

    controller = app.get<PricingController>(PricingController);
    priceFinderService.findPopularSteamVsDmarketOpportunities.mockReset();
  });

  it('throws on non-positive target amount', async () => {
    await expect(controller.findPopularSteamVsDmarket('0')).rejects.toThrow(
      'targetSteamAmountUsd',
    );
  });

  it('passes validated params for popular endpoint to service', async () => {
    priceFinderService.findPopularSteamVsDmarketOpportunities.mockResolvedValue(
      {
        items: [],
      },
    );

    const response = await controller.findPopularSteamVsDmarket(
      '12.35',
      '200',
      '15',
      '20',
    );

    expect(response).toEqual({ items: [] });
    expect(
      priceFinderService.findPopularSteamVsDmarketOpportunities,
    ).toHaveBeenCalledWith({
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 200,
      steamFeePercent: 15,
      maxPriceBufferPercent: 20,
    });
  });

  it('applies default steamScanLimit', async () => {
    priceFinderService.findPopularSteamVsDmarketOpportunities.mockResolvedValue(
      {
        items: [],
      },
    );

    await controller.findPopularSteamVsDmarket('12.35');

    expect(
      priceFinderService.findPopularSteamVsDmarketOpportunities,
    ).toHaveBeenCalledWith({
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 10,
      steamFeePercent: 15,
      maxPriceBufferPercent: 15,
    });
  });

  it('throws on invalid maxPriceBufferPercent', async () => {
    await expect(
      controller.findPopularSteamVsDmarket('12.35', '10', '15', '120'),
    ).rejects.toThrow('maxPriceBufferPercent');
  });
});
