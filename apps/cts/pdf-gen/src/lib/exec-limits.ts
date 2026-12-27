/** Minimal logger shape required for invalid-environment warnings. */
export type ExecLimitsLogger = {
  warn: (message: string, data?: unknown) => void;
};

/** Resolved external-process timeout and output-buffer limits. */
export type ExecLimits = {
  timeout: number;
  maxBuffer: number;
};

/**
 * Parses a positive integer environment override, logging a warning and
 * falling back to the default for malformed, zero, or negative values.
 *
 * @param name - Environment variable name.
 * @param defaultValue - Fallback value when the override is absent or invalid.
 * @param logger - Logger used for invalid-value warnings.
 * @returns Positive integer setting value.
 * @throws This function does not throw.
 */
export const parsePositiveIntegerEnv = (
  name: string,
  defaultValue: number,
  logger: ExecLimitsLogger,
): number => {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === '') return defaultValue;
  const parsed = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    logger.warn('Invalid positive integer environment variable; falling back to default', {
      envName: name,
      value: raw,
      defaultValue,
    });
    return defaultValue;
  }
  return parsed;
};

/**
 * Resolves timeout and maxBuffer limits from environment variables.
 *
 * @param input - Environment variable names, defaults, and warning logger.
 * @returns Resolved execFile timeout and maxBuffer values.
 * @throws This function does not throw.
 */
export const resolveExecLimits = (input: {
  timeoutEnv: string;
  maxBufferEnv: string;
  defaultTimeoutMs: number;
  defaultMaxBufferBytes: number;
  logger: ExecLimitsLogger;
}): ExecLimits => ({
  timeout: parsePositiveIntegerEnv(input.timeoutEnv, input.defaultTimeoutMs, input.logger),
  maxBuffer: parsePositiveIntegerEnv(input.maxBufferEnv, input.defaultMaxBufferBytes, input.logger),
});
