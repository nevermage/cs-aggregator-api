import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { PricingResponseCacheService } from '../services/pricing-response-cache.service';
import { buildPricingRequestCacheKey } from '../utils/pricing-cache-key.util';

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

@Injectable()
export class SimpleRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly windowMs = Number(
    process.env.RATE_LIMIT_WINDOW_MS ?? String(60_000),
  );
  private readonly maxRequests = Number(
    process.env.RATE_LIMIT_MAX_REQUESTS ?? String(10),
  );

  constructor(
    private readonly pricingResponseCacheService: PricingResponseCacheService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
      socket?: { remoteAddress?: string };
      originalUrl?: string;
      path?: string;
      query?: Record<string, unknown>;
    }>();
    const cacheKey = buildPricingRequestCacheKey(request);
    if (this.pricingResponseCacheService.hasFreshValue(cacheKey)) {
      return true;
    }

    const key = extractClientKey(request);
    const now = Date.now();

    this.cleanupExpired(now);

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, {
        count: 1,
        resetAt: now + this.windowMs,
      });
      return true;
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      throw new HttpException(
        `Rate limit exceeded. Try again in ${retryAfterSec}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    existing.count += 1;
    return true;
  }

  private cleanupExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

function extractClientKey(request: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}): string {
  const forwardedFor = request.headers?.['x-forwarded-for'];
  if (typeof forwardedFor === 'string' && forwardedFor.length > 0) {
    return forwardedFor.split(',')[0].trim();
  }

  if (Array.isArray(forwardedFor) && forwardedFor.length > 0) {
    return forwardedFor[0];
  }

  return request.ip ?? request.socket?.remoteAddress ?? 'unknown';
}
