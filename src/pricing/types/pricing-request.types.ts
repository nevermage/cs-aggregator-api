export type PricingRequestContext = {
  originalUrl?: string;
  path?: string;
  query?: Record<string, unknown>;
};

export type RateLimitRequestContext = PricingRequestContext & {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
};
