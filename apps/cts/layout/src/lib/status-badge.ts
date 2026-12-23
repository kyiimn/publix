import * as React from 'react';
import { Badge } from '@publix/ui';

/**
 * Semantic {@link Badge} variant type, derived from the shared component.
 */
export type StatusBadgeVariant = React.ComponentProps<typeof Badge>['variant'];

/**
 * Maps each status value to a semantic Badge variant, mirroring the palette
 * colors previously held in the DTO `*_STATUS_STYLES` maps (blue/indigo →
 * info, green → success, red → destructive, amber → warning, neutral →
 * secondary).
 */
const STATUS_BADGE_VARIANTS: Record<string, StatusBadgeVariant> = {
  INIT: 'secondary',
  EDIT: 'info',
  PRESS: 'success',
  PRESS_PDF_GEN: 'warning',
  PDF: 'info',
  PDF_GEN: 'info',
  TIFF: 'info',
  TIFF_GEN: 'info',
  COMPLETE: 'success',
  ERROR: 'destructive',
  PRINTING: 'warning',
  SUCCESS: 'success',
};

/**
 * Resolve the semantic Badge variant for a status value.
 *
 * @param status - The status string (e.g. `"COMPLETE"`, `"ERROR"`, `"INIT"`).
 * @returns The {@link Badge} variant for the status; `"secondary"` for unknown or neutral values.
 */
export function getStatusBadgeVariant(status: string): StatusBadgeVariant {
  return STATUS_BADGE_VARIANTS[status] ?? 'secondary';
}
