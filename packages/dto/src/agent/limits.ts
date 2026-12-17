/** Maximum character count returned by a single `layout.text.charRects` call. */
export const MAX_CHAR_RECT_RANGE = 500;

/** Default character window size when `end` is omitted in `layout.text.charRects`. */
export const DEFAULT_CHAR_RECT_RANGE = 200;


/**
 * Special value of a company MCP connection limit — MCP is disabled.
 * Consent approval, MCP requests, and layout session registration are blocked.
 */
export const MCP_LIMIT_DISABLED = -1 as const;

/**
 * Special value of a company MCP connection limit — unlimited (column default).
 */
export const MCP_LIMIT_UNLIMITED = 0 as const;
