/**
 * Reads a positive integer from an environment variable.
 *
 * Environment configuration is resolved at module load, so an invalid value
 * must never crash the process. Missing, empty, non-numeric, or below-`min`
 * values degrade to the documented fallback.
 *
 * @param name - Environment variable name (e.g. `"AGENT_RATE_LIMIT_BURST"`).
 * @param fallback - Value used when the variable is absent or invalid.
 * @param min - Smallest accepted value; anything below it uses `fallback`.
 * @returns The parsed integer, or `fallback`.
 *
 * @example
 * ```typescript
 * const burst = readIntEnv("AGENT_RATE_LIMIT_BURST", 60);
 * ```
 */
export const readIntEnv = (name: string, fallback: number, min = 1): number => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return Math.floor(parsed);
};
