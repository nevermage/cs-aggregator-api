import type {
  SteamOrderBookMetrics,
  SteamPopularItem,
} from './integrations/steam-market.service';
import type { OrderBookView, SteamItemView } from './types/pricing-response.types';

export function findMaxSteamProceedsForRange(
  minProceedsUsdCents: number,
  maxPriceBufferPercent: number,
): number {
  return Math.ceil(minProceedsUsdCents * (1 + maxPriceBufferPercent / 100));
}

export function calcSteamSellerProceeds(
  grossPriceUsdCents: number,
  feePercent: number,
): number {
  const multiplier = Math.max(0, 1 - feePercent / 100);
  return Math.floor(grossPriceUsdCents * multiplier);
}

export function getEstimatedSteamNet(
  steamItem: SteamPopularItem,
  steamFeePercent: number,
): number {
  return calcSteamSellerProceeds(steamItem.sellPriceUsdCents, steamFeePercent);
}

export function buildSteamItemView(
  steamItem: SteamPopularItem,
  steamFeePercent: number,
): SteamItemView {
  const steamNetUsdCents = getEstimatedSteamNet(steamItem, steamFeePercent);
  return {
    title: steamItem.title,
    hashName: steamItem.hashName,
    popularityScore: steamItem.popularityScore,
    steamSellPriceUsd: centsToUsd(steamItem.sellPriceUsdCents),
    steamSellerProceedsUsd: centsToUsd(steamNetUsdCents),
  };
}

export function mapOrderBookView(
  orderBook: SteamOrderBookMetrics | null,
): OrderBookView | null {
  if (!orderBook) {
    return null;
  }

  return {
    highestBuyUsd: centsToUsd(orderBook.highestBuyUsdCents),
    lowestSellUsd: centsToUsd(orderBook.lowestSellUsdCents),
    spreadPercent: orderBook.spreadPercent,
    buyDepthNearTop: orderBook.buyDepthNearTop,
    sellDepthNearTop: orderBook.sellDepthNearTop,
    bidToAskDepthRatio: orderBook.bidToAskDepthRatio,
    sellabilityScore: orderBook.sellabilityScore,
  };
}

export function calculateProfitPercent(
  profitUsdCents: number,
  baseDmarketPriceUsdCents: number,
): number | null {
  if (baseDmarketPriceUsdCents <= 0) {
    return null;
  }

  return Number(
    ((profitUsdCents / baseDmarketPriceUsdCents) * 100).toFixed(2),
  );
}

export function usdToCents(value: number): number {
  return Math.round(value * 100);
}

export function centsToUsd(cents: number): number {
  return Number((cents / 100).toFixed(2));
}
