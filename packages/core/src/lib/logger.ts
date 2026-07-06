/**
 * Shared logger utility for the @paper-gen/core package.
 *
 * Provides structured logging with named contexts and level-based filtering.
 * Debug messages are suppressed in production.
 *
 * @example
 * ```typescript
 * // Named logger — recommended for any class or module
 * import { createLogger } from '@paper-gen/core';
 * const logger = createLogger('UserService');
 * logger.log('User created', { id: user.id });
 *
 * // Default logger — for one-off scripts or simple entry points
 * import { logger } from '@paper-gen/core';
 * logger.error('Payment failed', error);
 * ```
 */

/** Log level priorities for filtering. */
const LOG_LEVEL_PRIORITY = {
  debug: 0,
  log: 1,
  warn: 2,
  error: 3,
} as const;

/** Supported log levels. */
type LogLevel = keyof typeof LOG_LEVEL_PRIORITY;

/**
 * Resolves the current log level from NODE_ENV.
 * Returns 'debug' in development/test, 'log' in production.
 *
 * @returns The resolved {@link LogLevel}.
 */
const resolveLogLevel = (): LogLevel => {
  const env = process.env['NODE_ENV'];
  if (env === 'production') return 'log';
  return 'debug';
};

const CURRENT_LEVEL = resolveLogLevel();

/**
 * Checks whether a message at the given level should be emitted.
 *
 * @param level - The log level to check.
 * @returns `true` if the message should be emitted.
 */
const shouldLog = (level: LogLevel): boolean =>
  LOG_LEVEL_PRIORITY[level] >= LOG_LEVEL_PRIORITY[CURRENT_LEVEL];

/**
 * Formats a log message with optional structured data.
 *
 * @param context - The logger context name (e.g. 'UserService').
 * @param level - The log level.
 * @param message - The log message.
 * @param data - Optional structured data to attach.
 * @returns Formatted log arguments array.
 */
const formatMessage = (
  context: string,
  level: LogLevel,
  message: string,
  data?: unknown,
): unknown[] => {
  const prefix = `[${context}]`;
  if (data !== undefined) {
    return [prefix, message, data];
  }
  return [prefix, message];
};

/**
 * Creates a named logger instance for a specific module or feature.
 *
 * @param context - A descriptive name for the logger (e.g. 'UserService', 'AuthMiddleware').
 * @returns A logger instance with debug, log, warn, and error methods.
 *
 * @example
 * ```typescript
 * const logger = createLogger('PaymentService');
 * logger.debug('Processing payment', { orderId: '123' });
 * logger.log('Payment completed', { amount: 99.99 });
 * logger.warn('Retry attempt', { attempt: 2, maxRetries: 3 });
 * logger.error('Payment gateway timeout', error);
 * ```
 */
export const createLogger = (context: string): { debug: (message: string, data?: unknown) => void; log: (message: string, data?: unknown) => void; warn: (message: string, data?: unknown) => void; error: (message: string, data?: unknown) => void } => {
  return {
    /**
     * Logs a debug-level message. Suppressed in production.
     *
     * @param message - The debug message.
     * @param data - Optional structured data for debugging context.
     */
    debug: (message: string, data?: unknown): void => {
      if (shouldLog('debug')) {
        console.debug(...formatMessage(context, 'debug', message, data));
      }
    },

    /**
     * Logs a normal lifecycle event.
     *
     * @param message - The log message.
     * @param data - Optional structured data.
     */
    log: (message: string, data?: unknown): void => {
      if (shouldLog('log')) {
        console.log(...formatMessage(context, 'log', message, data));
      }
    },

    /**
     * Logs a warning for unexpected but recoverable situations.
     *
     * @param message - The warning message.
     * @param data - Optional structured data.
     */
    warn: (message: string, data?: unknown): void => {
      if (shouldLog('warn')) {
        console.warn(...formatMessage(context, 'warn', message, data));
      }
    },

    /**
     * Logs an error for exceptions or unrecoverable failures.
     *
     * @param message - The error message.
     * @param data - Optional error object or structured data.
     */
    error: (message: string, data?: unknown): void => {
      if (shouldLog('error')) {
        console.error(...formatMessage(context, 'error', message, data));
      }
    },
  };
};

/** Default logger instance for one-off scripts or simple entry points. */
export const logger = createLogger('app');