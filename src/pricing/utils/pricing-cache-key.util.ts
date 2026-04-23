type RequestQuery = Record<string, unknown>;

type RequestWithQuery = {
  originalUrl?: string;
  path?: string;
  query?: RequestQuery;
};

export function buildPricingRequestCacheKey(request: RequestWithQuery): string {
  const routePath = getRoutePath(request);
  const query = request.query ?? {};
  const keys = Object.keys(query).sort();
  const serialized = new URLSearchParams();
  const excludedKeys = new Set(['progressRunId']);

  for (const key of keys) {
    if (excludedKeys.has(key)) {
      continue;
    }

    const value = query[key];
    if (Array.isArray(value)) {
      for (const part of value) {
        const serializedValue = serializeQueryValue(part);
        if (serializedValue !== null) {
          serialized.append(key, serializedValue);
        }
      }
      continue;
    }

    const serializedValue = serializeQueryValue(value);
    if (serializedValue !== null) {
      serialized.set(key, serializedValue);
    }
  }

  return `GET:${routePath}?${serialized.toString()}`;
}

function serializeQueryValue(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return null;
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
