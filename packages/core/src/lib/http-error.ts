/**
 * HTTP error with status code for use in service layer.
 *
 * The global Express error handler reads `error.status` (defaults to 500).
 *
 * @param status - HTTP status code (e.g. 404, 422)
 * @param message - Human-readable error message
 * @param code - Optional machine-readable error code (e.g. "DUPLICATE_LOGIN_ID")
 *
 * @example
 * ```ts
 * throw new HttpError(404, "Article not found", ErrorCode.NOT_FOUND);
 * ```
 */
export class HttpError extends Error {
  /**
   * @param status - HTTP status code.
   * @param message - Human-readable error message.
   * @param code - Optional machine-readable error code.
   */
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
