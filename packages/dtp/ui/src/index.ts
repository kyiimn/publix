/**
 * @publix/dtp-ui — Shared DTP admin UI package.
 *
 * Shared dept/user CRUD dialogs and their table columns, plus the formatting
 * and submit-error helpers, consumed by `apps/dtp/layout` (company self-service
 * admin) and `apps/dtp/system` (system bootstrap console).
 *
 * @module @publix/dtp-ui
 */

// ── Shared lib helpers ────────────────────────────────────────────────────
export * from './lib';

// ── Dept / User CRUD composites ────────────────────────────────────────────
export * from './components/dept';
export * from './components/user';
