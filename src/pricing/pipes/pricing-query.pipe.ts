import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import type {
  ParsedPricingQueryDto,
  PricingQueryDto,
} from '../dto/pricing-query.dto';

const DEFAULT_STEAM_SCAN_LIMIT = 10;
const DEFAULT_STEAM_FEE_PERCENT = 15;
const DEFAULT_MAX_PRICE_BUFFER_PERCENT = 15;

@Injectable()
export class PricingQueryPipe
  implements PipeTransform<PricingQueryDto, ParsedPricingQueryDto>
{
  transform(value: PricingQueryDto): ParsedPricingQueryDto {
    const query = value ?? {};

    const targetSteamAmountUsd = Number(query.targetSteamAmountUsd);
    const parsedSteamScanLimit =
      query.steamScanLimit === undefined
        ? DEFAULT_STEAM_SCAN_LIMIT
        : Number(query.steamScanLimit);
    const parsedSteamFeePercent =
      query.steamFeePercent === undefined
        ? DEFAULT_STEAM_FEE_PERCENT
        : Number(query.steamFeePercent);
    const parsedMaxPriceBufferPercent =
      query.maxPriceBufferPercent === undefined
        ? DEFAULT_MAX_PRICE_BUFFER_PERCENT
        : Number(query.maxPriceBufferPercent);

    if (!Number.isFinite(targetSteamAmountUsd) || targetSteamAmountUsd <= 0) {
      throw new BadRequestException(
        'Query param "targetSteamAmountUsd" must be a positive number.',
      );
    }

    if (
      !Number.isFinite(parsedSteamScanLimit) ||
      parsedSteamScanLimit < 10 ||
      parsedSteamScanLimit > 500
    ) {
      throw new BadRequestException(
        'Query param "steamScanLimit" must be a number between 10 and 500.',
      );
    }

    if (
      !Number.isFinite(parsedSteamFeePercent) ||
      parsedSteamFeePercent < 0 ||
      parsedSteamFeePercent > 30
    ) {
      throw new BadRequestException(
        'Query param "steamFeePercent" must be a number between 0 and 30.',
      );
    }

    if (
      !Number.isFinite(parsedMaxPriceBufferPercent) ||
      parsedMaxPriceBufferPercent < 0 ||
      parsedMaxPriceBufferPercent > 100
    ) {
      throw new BadRequestException(
        'Query param "maxPriceBufferPercent" must be a number between 0 and 100.',
      );
    }

    return {
      targetSteamAmountUsd,
      steamScanLimit: Math.floor(parsedSteamScanLimit),
      steamFeePercent: parsedSteamFeePercent,
      maxPriceBufferPercent: parsedMaxPriceBufferPercent,
      progressRunId:
        typeof query.progressRunId === 'string' ? query.progressRunId : undefined,
    };
  }
}
