/**
 * @publix/dto — product-neutral DTO contracts.
 *
 * Shared by product DTO packages (e.g. `@publix/cts-dto`) and framework
 * consumers (e.g. `@publix/layout-editor`): layout op schemas, session
 * messages, batch apply results, and document summaries. No React, no host
 * domain. Product DTO packages import from here; this package must never
 * import a product package.
 *
 * @module @publix/dto
 */

export * from "./agent/layout-op.schema.js";
export * from "./agent/layout-session.schema.js";
export * from "./agent/layout-op.response.js";
export * from "./agent/summary.response.js";
export * from "./agent/limits.js";
export * from "./agent/tool-catalog.js";
export * from "./agent/mcp-tool.schema.js";
export * from "./agent/remote-catalog.js";
export * from "./agent/oauth-scopes.js";
export * from "./book/index.js";
export * from "./agent/book-op.schema.js";
export * from "./pdf-output-intent.js";
