/**
 * Ink plan resolution and artwork rewriter barrel (WU-SC03-01 / WU-SC03-06).
 *
 * @module document-pdf/ink-plan
 */

export { InkAliasCycleError, resolveInkPlan } from './resolve-ink-plan.js';
export { collectPlacedArtworks, type CollectPlacedArtworksInput } from './collect-placed-artworks.js';
export type {
  PlacedArtworkSpotSummary,
  CanonicalSeparationDef,
  ResolveInkPlanInput,
  ResolvedInkPlan,
} from './resolve-ink-plan.js';
export { rewriteArtworkSpots } from './artwork-spot-rewriter.js';
export type {
  ArtworkSpotRewriteOptions,
  ArtworkSpotRewriteResult,
} from './artwork-spot-rewriter.js';
export { runWithIccProfilePath } from './icc-profile-temp.js';
export { mergeInkManagers } from './merge-ink-manager.js';
export * from './process-colorants.js';
