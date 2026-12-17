import { createLogger } from "@publix/core";
import type { OAuthStore } from "./oauth.ports.js";

const logger = createLogger("OAuthSweep");

/** Rows removed by one sweep pass. */
export type SweepResult = {
  codes: number;
  tokens: number;
};

/** Authorization codes are kept one hour past expiry (debug window). */
const CODE_RETENTION_MS = 60 * 60_000;

/** Token pairs are kept fourteen days past access expiry (max refresh lifetime). */
const TOKEN_RETENTION_MS = 14 * 24 * 60 * 60_000;

/** Default sweep interval. */
const SWEEP_INTERVAL_MS = 60 * 60_000;

let timer: NodeJS.Timeout | null = null;

/**
 * Deletes expired authorization codes and long-dead token rows.
 *
 * Codes are single-use and short-lived, so any row past its retention window is
 * garbage. Tokens are removed once both their access and refresh lifetimes have
 * elapsed, which keeps the refresh-reuse detection window intact while it can
 * still matter.
 *
 * @param store - Persistence port for the OAuth tables.
 * @param now - Clock override for deterministic tests.
 * @returns Deleted row counts per table.
 * @throws {Error} When the delete statements fail (caller decides how to handle).
 *
 * @example
 * ```typescript
 * const { codes, tokens } = await sweepExpiredCredentials(store);
 * ```
 */
export const sweepExpiredCredentials = async (
  store: Pick<OAuthStore, "code" | "token">,
  now: Date = new Date(),
): Promise<SweepResult> => {
  const codeCutoff = new Date(now.getTime() - CODE_RETENTION_MS);
  const tokenCutoff = new Date(now.getTime() - TOKEN_RETENTION_MS);

  const [codes, tokens] = await Promise.all([
    store.code.deleteMany({ where: { expiresAt: { lt: codeCutoff } } }),
    store.token.deleteMany({ where: { accessExpiresAt: { lt: tokenCutoff } } }),
  ]);

  return { codes: codes.count, tokens: tokens.count };
};

/**
 * Starts the hourly sweep timer. Idempotent; the timer is `unref`ed so it never
 * keeps the process alive.
 *
 * @param store - Persistence port for the OAuth tables.
 * @param intervalMs - Sweep interval in milliseconds.
 * @returns Nothing.
 *
 * @example
 * ```typescript
 * startOAuthSweep(store);
 * ```
 */
export const startOAuthSweep = (
  store: Pick<OAuthStore, "code" | "token">,
  intervalMs: number = SWEEP_INTERVAL_MS,
): void => {
  if (timer !== null) return;
  timer = setInterval(() => {
    void sweepExpiredCredentials(store)
      .then(({ codes, tokens }) => {
        if (codes > 0 || tokens > 0) {
          logger.log("Swept expired OAuth rows", { codes, tokens });
        }
      })
      .catch((error: unknown) => {
        logger.warn("OAuth sweep failed", { error });
      });
  }, intervalMs);
  timer.unref();
};

/**
 * Stops the sweep timer (used by tests and graceful shutdown).
 *
 * @returns Nothing.
 */
export const stopOAuthSweep = (): void => {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
};
