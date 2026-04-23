# CS2 Steam/DMarket Price Aggregator

NestJS API that compares CS2 prices between Steam Market and DMarket.

Main scenario:
- takes target Steam balance amount (net),
- fetches popular Steam items in that target range and above,
- checks cheapest same-title offers on DMarket,
- returns all matched items (within scan limit), sorted by profit percent descending.

## Install

```bash
npm install
```

## Run

Create local env file from template:

```bash
cp .env.dist .env
```

Then start:

```bash
npm run start:dev
```

Server default: `http://localhost:3000`

## Endpoint

`GET /pricing/popular-steam-vs-dmarket`

Query params:
- `targetSteamAmountUsd` (required): desired net amount on Steam balance in USD.
- `steamScanLimit` (optional, default `10`, max `500`): max Steam items to scan while searching eligible candidates.
- `steamFeePercent` (optional, default `15`): fallback fee if Steam seller proceeds are absent in response.
- `maxPriceBufferPercent` (optional, default `15`, max `100`): allowed overshoot above target Steam proceeds.
- `progressRunId` (optional): if set, backend emits live progress events to WebSocket room with the same id.

Example:

```bash
curl "http://localhost:3000/pricing/popular-steam-vs-dmarket?targetSteamAmountUsd=10"
```

## Environment variables

You can configure via shell env or `.env` loader of your choice.

- `PORT` - app port (default `3000`)
- `CORS_ORIGIN` - comma-separated allowed origins for HTTP + WS CORS (default `http://localhost:5173`)
- `STEAM_APP_ID` - Steam app id (default `730`)
- `STEAM_TIMEOUT_MS` - Steam request timeout (default `8000`)
- `STEAM_MIN_DELAY_MS` - minimal delay between Steam requests (default `1200`)
- `STEAM_MAX_RETRIES` - retry count for Steam 429/network errors (default `2`)
- `STEAM_RETRY_BASE_DELAY_MS` - base retry delay in ms (default `1500`)
- `STEAM_POPULAR_SEARCH_CACHE_TTL_MS` - cache TTL for Steam popular search pages (default `45000`)
- `STEAM_ITEM_NAMEID_CACHE_TTL_MS` - cache TTL for parsed Steam `item_nameid` (default `600000`)
- `STEAM_ORDERBOOK_CACHE_TTL_MS` - cache TTL for Steam order book metrics (default `60000`)
- `DMARKET_API_BASE_URL` - DMarket API URL (default `https://api.dmarket.com`)
- `DMARKET_GAME_ID` - DMarket game id for CS2 (default `a8db`)
- `DMARKET_TIMEOUT_MS` - DMarket request timeout (default `9000`)
- `DMARKET_TITLE_SEARCH_LIMIT` - max items requested from DMarket per title lookup (default `20`)
- `DMARKET_USE_AUTH` - `true`/`false`, send `X-Api-Key` when `true` (default `false`)
- `DMARKET_API_KEY` - your DMarket API key
- `DMARKET_MIN_DELAY_MS` - minimal delay between DMarket requests (default `120` auth / `600` public)
- `DMARKET_MAX_RETRIES` - retry count for DMarket `429` (default `2`)
- `DMARKET_RETRY_BASE_DELAY_MS` - base retry delay in ms for DMarket `429` (default `1000`)
- `DMARKET_CACHE_TTL_MS` - cache TTL for successful DMarket title lookups (default `120000`)
- `DMARKET_NEGATIVE_CACHE_TTL_MS` - cache TTL for empty DMarket title lookups (default `30000`)
- `PRICING_RESPONSE_CACHE_TTL_MS` - cache TTL for full endpoint response cache (default `30000`)
- `RATE_LIMIT_WINDOW_MS` - incoming request window for endpoint limit (default `60000`)
- `RATE_LIMIT_MAX_REQUESTS` - max calls per IP during window (default `10`)

## Tests

```bash
npm run test
npm run test:e2e
```

## Live progress (WebSocket)

Namespace: `/pricing-progress`

Client flow:
1. Connect to namespace.
2. Emit `pricing.subscribe` with `{ runId }`.
3. Call REST endpoint with `progressRunId=runId`.
4. Receive `pricing.progress` events.

Progress event payload:

```json
{
  "runId": "abc123",
  "phase": "dmarketComparison",
  "status": "active",
  "message": "DMarket comparison in progress (42%).",
  "percent": 42,
  "timestamp": "2026-04-23T12:00:00.000Z"
}
```

## Notes

- Steam and DMarket response schemas may change; parser is intentionally defensive.
- Steam request is made with price range filter + popularity sorting (`popular desc`), then validated locally.
- `steamSellerProceedsUsd` is estimated from `sellPrice` and `steamFeePercent`.
- Steam order book (`itemordershistogram`) is included in response for liquidity analysis, but does not filter out items.
- Candidate filter is based on expected Steam proceeds range: from `targetSteamAmountUsd` to `target * (1 + maxPriceBufferPercent/100)`.
- Response `items` are sorted by `comparison.profitPercent` from higher to lower.
- DMarket title lookups are cached in memory to reduce 429 risk.
- DMarket requests are queued/throttled and retried on `429`.
- Steam calls are throttled and cached to reduce 429 risk.
