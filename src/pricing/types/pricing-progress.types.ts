export type PricingProgressPhase =
  | 'init'
  | 'steamScan'
  | 'dmarketComparison'
  | 'finalize'
  | 'done'
  | 'error';

export type PricingProgressStatus = 'pending' | 'active' | 'done' | 'error';

export type PricingProgressPayload = {
  phase: PricingProgressPhase;
  status: PricingProgressStatus;
  message: string;
  percent?: number;
};

export type PricingProgressEvent = PricingProgressPayload & {
  runId: string;
  timestamp: string;
};
