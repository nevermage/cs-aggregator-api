const PROGRESS_RUN_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const PROGRESS_RUN_ID_MAX_LENGTH = 120;

export function normalizeProgressRunId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > PROGRESS_RUN_ID_MAX_LENGTH) {
    return null;
  }

  return PROGRESS_RUN_ID_PATTERN.test(trimmed) ? trimmed : null;
}
