import { isPdfOutputIntentPresetId, type PdfOutputIntentPresetId } from '@publix/dto';
import { PDFX4_OUTPUT_INTENT_PRESETS, resolvePdfx4IccDir } from '@publix/pdf-renderer';
import { join } from 'node:path';
import type { PrintControlTarget } from './print-control.js';

/** `colorType`별 TIFF 변환에 사용할 ICC 프로파일 경로. */
export type TiffIccPaths = {
  inputCmykIccPath: string;
  outputIccProfile: string;
};

/**
 * Resolves the ICC directory and profile files for TIFF conversion.
 *
 * Uses `PDFX4_ICC_DIR` when set, otherwise the package-local `icc/` directory.
 * The selected PDF/X OutputIntent preset (default: WAN-IFRA newspaper26v5)
 * determines the CMYK profile; GRAY mode keeps the existing WAN-IFRA grayscale
 * output profile.
 *
 * @param target - PrintControl target carrying the optional OutputIntent preset.
 * @param colorType - TIFF color mode (`GRAY` or CMYK for everything else).
 * @returns Resolved input CMYK and output ICC profile paths.
 * @throws {Error} When a non-empty OutputIntent preset ID is unknown.
 */
export const resolveTiffIccPaths = (
  target: PrintControlTarget,
  colorType: PrintControlTarget['colorType'],
): TiffIccPaths => {
  const rawPresetId = target.output?.pdfx4OutputIntent?.trim() ?? '';
  let presetId: PdfOutputIntentPresetId;
  if (rawPresetId === '') {
    presetId = 'wan-ifra-newspaper26v5';
  } else if (isPdfOutputIntentPresetId(rawPresetId)) {
    presetId = rawPresetId;
  } else {
    throw new Error(
      `Unknown PDF/X-4 output intent preset for TIFF generation: "${rawPresetId}" (uid=${target.uid})`,
    );
  }
  const iccDir = process.env.PDFX4_ICC_DIR?.trim()
    || resolvePdfx4IccDir({ packageName: '@publix/cts-pdf-gen', fromUrl: import.meta.url });
  const definition = PDFX4_OUTPUT_INTENT_PRESETS[presetId];
  return {
    inputCmykIccPath: join(iccDir, definition.fileName),
    outputIccProfile: colorType === 'GRAY'
      ? join(iccDir, 'WAN-IFRAnewspaper26v5_gr.icc')
      : join(iccDir, definition.fileName),
  };
};
