export type SteamItemView = {
  title: string;
  hashName: string;
  popularityScore: number;
  steamSellPriceUsd: number;
  steamSellerProceedsUsd: number;
};

export type OrderBookView = {
  highestBuyUsd: number;
  lowestSellUsd: number;
  spreadPercent: number;
  buyDepthNearTop: number;
  sellDepthNearTop: number;
  bidToAskDepthRatio: number;
  sellabilityScore: number;
};

export type ComparedItem = {
  steamItem: SteamItemView;
  orderBook: OrderBookView | null;
  dmarket: { itemId: string; priceUsd: number } | null;
  comparison: {
    profitUsd: number;
    profitPercent: number | null;
    targetReached: boolean;
  } | null;
};

export type PricingResponse = {
  request: {
    targetSteamAmountUsd: number;
    steamScanLimit: number;
    steamFeePercent: number;
    maxPriceBufferPercent: number;
  };
  marketContext: {
    scannedSteamItems: number;
    steamPagesFetched: number;
    candidateSteamItemsFound: number;
    sellabilityChecked: number;
    sellabilityWithOrderBook: number;
    minSteamSellerProceedsNeededUsd: number;
    maxSteamSellerProceedsAllowedUsd: number;
  };
  bestByProfit: {
    title: string;
    profitUsd: number;
    profitPercent: number | null;
  } | null;
  items: ComparedItem[];
};
