/**
 * @publix/ui — Shared UI framework package.
 *
 * Single source of truth for shadcn/ui components (Base UI backend),
 * TanStack Table data-table components, shared hooks, and the `cn()`
 * class-composition helper. Consumed by `apps/cts/layout` and
 * `apps/cts/system`.
 *
 * @module @publix/ui
 */

// ── UI components (shadcn/ui, Base UI backend) ────────────────────────────
export * from './components/ui/alert';
export * from './components/ui/alert-dialog';
export * from './components/ui/badge';
export * from './components/ui/breadcrumb';
export * from './components/ui/button';
export * from './components/ui/button-group';
export * from './components/ui/calendar';
export * from './components/ui/card';
export * from './components/ui/checkbox';
export * from './components/ui/cmyk-color-picker';
export * from './components/ui/collapsible';
export * from './components/ui/command';
export * from './components/ui/context-menu';
export * from './components/ui/date-picker';
export * from './components/ui/date-time-picker';
export * from './components/ui/dialog';
export * from './components/ui/dropdown-menu';
export * from './components/ui/icon-combo';
export * from './components/ui/input';
export * from './components/ui/input-group';
export * from './components/ui/kbd';
export * from './components/ui/label';
export * from './components/ui/opacity-input';
export * from './components/ui/padding-visualizer';
export * from './components/ui/pane-sash';
export * from './components/ui/popover';
export * from './components/ui/radio-group';
export * from './components/ui/select';
export * from './components/ui/separator';
export * from './components/ui/sheet';
export * from './components/ui/sidebar';
export * from './components/ui/skeleton';
export * from './components/ui/slider';
export * from './components/ui/split-pane-bar';
export * from './components/ui/style-toggle-button';
export * from './components/ui/switch';
export * from './components/ui/table';
export * from './components/ui/tabs';
export * from './components/ui/textarea';
export * from './components/ui/time-picker';
export * from './components/ui/toast';
export * from './components/ui/toggle';
export * from './components/ui/toggle-group';
export * from './components/ui/tooltip';
export * from './components/ui/unit-input';

// ── Ribbon (MS Office-style ribbon primitives) ─────────────────────────────
export * from './components/ribbon';

// ── Data table (TanStack Table) ────────────────────────────────────────────
export * from './components/data-table';
export type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';

// ── Hooks ──────────────────────────────────────────────────────────────────
export * from './hooks/use-crud-row-menu';
export * from './hooks/use-debounced-search';
export * from './hooks/use-mobile';
export * from './hooks/use-select-default';
export * from './hooks/use-unsaved-changes-guard';

// ── Utilities ──────────────────────────────────────────────────────────────
export * from './lib/cmyk-to-rgb';
export * from './lib/utils';

// ── Contexts ───────────────────────────────────────────────────────────────
export * from './contexts/density-context';
export * from './contexts/route-search-memory-context';

// ── Layout ─────────────────────────────────────────────────────────────────
export * from './components/layout/app-shell';
export * from './components/layout/panel-resizer';

// ── Logo ───────────────────────────────────────────────────────────────────
export * from './components/Logo';
