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
