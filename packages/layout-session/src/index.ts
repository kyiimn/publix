/**
 * @publix/layout-session — shared real-time editing WS and agent MCP core.
 *
 * Extracted from `apps/cts/api` (D6 / Phase A):
 * - `session/` — `LayoutSessionHub`, WS gateway (host injects auth/ownership/limit/audit)
 * - `mcp/` — stateless MCP server core: session tools, injected editor catalog,
 *   prompts, session resources; hosts register product-specific tools
 * - `oauth/` — OAuth 2.1 authorization-server core (host injects store/quota/
 *   session-probe/audit adapters)
 * - `http/` — shared pre-auth rate limiter
 *
 * This package must never import a product DB, product DTO, or product package.
 *
 * @module @publix/layout-session
 */

export * from './session/index.js';
export * from './mcp/index.js';
export * from './oauth/index.js';
export * from './http/index.js';
