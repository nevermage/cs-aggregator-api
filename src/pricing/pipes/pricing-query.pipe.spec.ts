import { PricingQueryPipe } from './pricing-query.pipe';

describe('PricingQueryPipe', () => {
  const pipe = new PricingQueryPipe();

  it('throws on non-positive target amount', () => {
    expect(() => pipe.transform({ targetSteamAmountUsd: '0' })).toThrow(
      'Query param "targetSteamAmountUsd" must be a positive number.',
    );
  });

  it('applies defaults when optional params are absent', () => {
    const result = pipe.transform({
      targetSteamAmountUsd: '12.35',
    });

    expect(result).toEqual({
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 10,
      steamFeePercent: 15,
      maxPriceBufferPercent: 15,
      progressRunId: undefined,
    });
  });

  it('keeps validation boundaries and floors steamScanLimit', () => {
    const result = pipe.transform({
      targetSteamAmountUsd: '12.35',
      steamScanLimit: '200.9',
      steamFeePercent: '15',
      maxPriceBufferPercent: '20',
      progressRunId: 'run_123',
    });

    expect(result).toEqual({
      targetSteamAmountUsd: 12.35,
      steamScanLimit: 200,
      steamFeePercent: 15,
      maxPriceBufferPercent: 20,
      progressRunId: 'run_123',
    });
  });

  it('throws on invalid maxPriceBufferPercent', () => {
    expect(() =>
      pipe.transform({
        targetSteamAmountUsd: '12.35',
        steamScanLimit: '10',
        steamFeePercent: '15',
        maxPriceBufferPercent: '120',
      }),
    ).toThrow(
      'Query param "maxPriceBufferPercent" must be a number between 0 and 100.',
    );
  });
});
