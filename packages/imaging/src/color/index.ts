/**
 * Color conversion utilities for print imaging.
 *
 * Provides ICC profile inspection and Profile ID calculation for PDF/X-4
 * colour management paths.
 */

export {
  ICC_COLOR_SPACE_OFFSET,
  inspectIccProfile,
  getIccProfileId,
  getIccColorSpaceChannelCount,
  hasIccTag,
  isPdfx4OutputIntentProfileClass,
  type IccProfileInfo,
} from './icc-profile.js';
export {
  labD50ToSrgb,
  srgbToLabD50,
  deltaE2000,
  applyTintToRgb,
  blendSubtractiveInksToRgb,
  type RgbColor,
  type LabToSrgbResult,
  type TintedInk,
} from './lab-conversion.js';
export {
  IccTransformError,
  transformLabToCmykWithIcc,
  transformCmykToLabWithIcc,
  transformRgbPlanesToCmykWithIcc,
  transformLabPlanesToCmykWithIcc,
  clearIccTransformCache,
  type IccTransformIntent,
  type IccTransformOptions,
  type IccTransformErrorCode,
  type RgbPlanes,
  type LabPlanes,
  type CmykPlanes,
} from './icc-transform.js';
