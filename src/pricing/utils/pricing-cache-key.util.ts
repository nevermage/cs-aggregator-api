type RequestQuery = Record<string, unknown>;

type RequestWithQuery = {
  originalUrl?: string;
  path?: string;
  query?: RequestQuery;
};

export function buildPricingRequestCacheKey(
  request: RequestWithQuery,
): string {
  const routePath = getRoutePath(request);
  const query = request.query ?? {};
  const keys = Object.keys(query).sort();
  const serialized = new URLSearchParams();

  for (const key of keys) {
    const value = query[key];
    if (Array.isArray(value)) {
      for (const part of value) {
        serialized.append(key, String(part));
      }
      continue;
    }

    if (value !== undefined && value !== null) {
      serialized.set(key, String(value));
    }
  }

  return `GET:${routePath}?${serialized.toString()}`;
}

function getRoutePath(request: RequestWithQuery): string {
  if (request.path && request.path.length > 0) {
    return request.path;
  }

  const originalUrl = request.originalUrl;
  if (!originalUrl || originalUrl.length === 0) {
    return '/pricing/popular-steam-vs-dmarket';
  }

  const queryIndex = originalUrl.indexOf('?');
  if (queryIndex === -1) {
    return originalUrl;
  }

  return originalUrl.slice(0, queryIndex);
}
