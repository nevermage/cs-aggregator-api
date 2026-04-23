export type PricingQueryDto = {
  targetSteamAmountUsd?: unknown;
  steamScanLimit?: unknown;
  steamFeePercent?: unknown;
  maxPriceBufferPercent?: unknown;
  progressRunId?: unknown;
};

export type ParsedPricingQueryDto = {
  targetSteamAmountUsd: number;
  steamScanLimit: number;
  steamFeePercent: number;
  maxPriceBufferPercent: number;
  progressRunId?: string;
};
