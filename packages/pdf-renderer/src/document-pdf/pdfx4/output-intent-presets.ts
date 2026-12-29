/**
 * PDF/X-4 OutputIntent presets and host-side ICC loader.
 *
 * Preset IDs/labels come from `@publix/dto`; ICC filenames, registry
 * identifiers and file loading live here. The renderer never reads files
 * itself — hosts call {@link loadPdfx4OutputIntent} and pass the bytes.
 *
 * @module pdfx4/output-intent-presets
 */

import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@publix/core';
import {
  formatErrorMessage,
  isPdfOutputIntentPresetId,
  PDF_OUTPUT_INTENT_PRESET_LABELS,
  type PdfOutputIntentPresetId,
} from '@publix/dto';
import { getIccProfileId, getStandardSrgbIccProfile } from '@publix/imaging';
import { isEnoentError } from '../classic-xref-reader.js';
import { assertValidPdfx4OutputIntent } from './stamp-pdfx4.js';
import { ICC_REGISTRY_URL, type OutputIntentColorSpace, type Pdfx4OutputIntent } from './types.js';

const logger = createLogger('OutputIntentPresets');

/** Maximum parent directory levels walked when locating the host package root. */
const MAX_PACKAGE_ROOT_SEARCH_DEPTH = 8;

/**
 * Type guard checking whether a parsed JSON value is an object that may carry a `name` field.
 *
 * @param value - Unknown parsed value.
 * @returns True when `value` is a non-null object.
 * @throws This function does not throw.
 */
const hasPackageName = (value: unknown): value is { name?: unknown } =>
  typeof value === 'object' && value !== null;

/** Definition of one OutputIntent preset (file + ICC registry metadata). */
export type Pdfx4OutputIntentPresetDefinition = {
  id: PdfOutputIntentPresetId;
  /** ICC filename inside `PDFX4_ICC_DIR` / app `icc/` directory. */
  fileName: string;
  outputConditionIdentifier: string;
  outputCondition: string;
  registryName?: typeof ICC_REGISTRY_URL;
  info?: string;
  /** Expected OutputIntent colour space family (validated against the ICC header). */
  colorSpace: OutputIntentColorSpace;
  /** Expected ICC Profile ID of the shipped profile (misplacement guard). */
  expectedProfileId?: string;
  /** Use the deterministic built-in sRGB profile when the ICC file is absent. */
  fallbackToStandardSrgb?: boolean;
};

/** All OutputIntent presets keyed by ID (must cover every dto preset ID). */
export const PDFX4_OUTPUT_INTENT_PRESETS: Readonly<Record<PdfOutputIntentPresetId, Pdfx4OutputIntentPresetDefinition>> = {
  'wan-ifra-newspaper26v5': {
    id: 'wan-ifra-newspaper26v5',
    fileName: 'WAN-IFRAnewspaper26v5.icc',
    outputConditionIdentifier: 'WAN-IFRAnewspaper26v5',
    outputCondition: PDF_OUTPUT_INTENT_PRESET_LABELS['wan-ifra-newspaper26v5'],
    info: 'WAN-IFRA newspaper printing condition (newspaper26v5)',
    colorSpace: 'CMYK',
    expectedProfileId: '32359b033c207fdda891709ea3b9ccc8',
  },
  'wan-ifra-newspaper26v5-gray': {
    id: 'wan-ifra-newspaper26v5-gray',
    fileName: 'WAN-IFRAnewspaper26v5_gr.icc',
    outputConditionIdentifier: 'WAN-IFRAnewspaper26v5_gr',
    outputCondition: PDF_OUTPUT_INTENT_PRESET_LABELS['wan-ifra-newspaper26v5-gray'],
    registryName: ICC_REGISTRY_URL,
    info: 'WAN-IFRA Newspaper 26v5 Grayscale',
    colorSpace: 'Gray',
    expectedProfileId: '9221a968c1e23ee3430d28ccab4aa866',
  },
  fogra39: {
    id: 'fogra39',
    fileName: 'ISOcoated_v2_eci.icc',
    outputConditionIdentifier: 'FOGRA39',
    outputCondition: PDF_OUTPUT_INTENT_PRESET_LABELS.fogra39,
    registryName: ICC_REGISTRY_URL,
    colorSpace: 'CMYK',
    expectedProfileId: 'e798cc1d9f659a6155ac35ad9ac383bb',
  },
  'japan-color-2001-coated': {
    id: 'japan-color-2001-coated',
    fileName: 'JapanColor2001Coated.icc',
    outputConditionIdentifier: 'JC200103',
    outputCondition: PDF_OUTPUT_INTENT_PRESET_LABELS['japan-color-2001-coated'],
    registryName: ICC_REGISTRY_URL,
    colorSpace: 'CMYK',
    expectedProfileId: '4cb167869183b59bbad20fb90ccf3e0c',
  },
  'srgb-iec61966-2-1': {
    id: 'srgb-iec61966-2-1',
    fileName: 'sRGB_IEC61966-2-1.icc',
    outputConditionIdentifier: 'sRGB IEC61966-2.1',
    outputCondition: PDF_OUTPUT_INTENT_PRESET_LABELS['srgb-iec61966-2-1'],
    registryName: ICC_REGISTRY_URL,
    info: 'sRGB IEC61966-2.1',
    colorSpace: 'RGB',
    fallbackToStandardSrgb: true,
  },
};

/**
 * Resolves a host app's PDF/X-4 ICC directory from its package root.
 *
 * Walks up from the caller's module URL until a `package.json` with the given
 * package name is found, then returns `<root>/icc`. Falls back to
 * `<cwd>/icc` with a warning when the package root cannot be located.
 *
 * @param options - Host package name and the caller module URL.
 * @returns Absolute path of the host package `icc/` directory.
 * @throws {TypeError} When `fromUrl` is not a valid `file:` URL.
 */
export const resolvePdfx4IccDir = (options: {
  packageName: string;
  fromUrl: string;
}): string => {
  let dir = dirname(fileURLToPath(options.fromUrl));
  for (let depth = 0; depth < MAX_PACKAGE_ROOT_SEARCH_DEPTH; depth++) {
    const packageJsonPath = join(dir, 'package.json');
    if (existsSync(packageJsonPath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
        if (hasPackageName(parsed) && parsed.name === options.packageName) return join(dir, 'icc');
      } catch (error) {
        logger.warn('Ignoring unreadable or malformed package.json while resolving PDF/X-4 ICC dir', {
          packageJsonPath,
          error: formatErrorMessage(error),
        });
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const fallback = join(process.cwd(), 'icc');
  logger.warn('Could not locate host package root for PDF/X-4 ICC dir; falling back to cwd/icc', {
    packageName: options.packageName,
    fromUrl: options.fromUrl,
    fallback,
  });
  return fallback;
};

/**
 * Loads and validates a PDF/X-4 OutputIntent preset ICC profile from disk.
 *
 * @param options - Preset ID and directory containing the ICC file.
 * @returns Validated {@link Pdfx4OutputIntent} with raw ICC bytes.
 * @throws {Error} When the ID is unknown, the file is missing, the ICC is
 *   invalid/not prtr-CMYK, or its Profile ID does not match the preset.
 */
export const loadPdfx4OutputIntent = async (options: {
  presetId: string;
  iccDir: string;
}): Promise<Pdfx4OutputIntent> => {
  if (!isPdfOutputIntentPresetId(options.presetId)) {
    throw new Error(`Unknown PDF/X-4 output intent preset: "${options.presetId}"`);
  }
  const definition = PDFX4_OUTPUT_INTENT_PRESETS[options.presetId];
  const iccPath = join(options.iccDir, definition.fileName);
  let bytes: Buffer;
  try {
    bytes = await readFile(iccPath);
  } catch (error) {
    if (isEnoentError(error) && definition.fallbackToStandardSrgb === true) {
      const fallback = getStandardSrgbIccProfile();
      // ISO 15930-7:2010 §6.4.2.1 requires DestOutputProfile Device Class
      // "prtr". The built-in sRGB matrix/TRC profile is generated as "mntr"
      // for input colour management; patch only the header class for its
      // OutputIntent fallback use (matrix/TRC payload remains sRGB).
      const outputFallback = Buffer.isBuffer(fallback)
        ? Buffer.from(fallback)
        : Buffer.from(fallback);
      outputFallback.write('prtr', 12, 'latin1');
      bytes = outputFallback;
    } else {
      throw new Error(
        isEnoentError(error)
          ? `PDF/X-4 output intent ICC file is missing for preset "${definition.id}": ${iccPath}`
          : `Failed to read PDF/X-4 output intent ICC file for preset "${definition.id}": ${iccPath} (${formatErrorMessage(error)})`,
        { cause: error },
      );
    }
  }
  const iccProfile = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const outputIntent: Pdfx4OutputIntent = {
    outputConditionIdentifier: definition.outputConditionIdentifier,
    outputCondition: definition.outputCondition,
    ...(definition.registryName !== undefined && { registryName: definition.registryName }),
    ...(definition.info !== undefined && { info: definition.info }),
    iccProfile,
    colorSpace: definition.colorSpace,
    iccProfileName: definition.fileName,
  };
  assertValidPdfx4OutputIntent(outputIntent);
  if (definition.expectedProfileId !== undefined) {
    const profileId = getIccProfileId(iccProfile);
    if (profileId.toLowerCase() !== definition.expectedProfileId.toLowerCase()) {
      throw new Error(
        `PDF/X-4 preset "${definition.id}" ICC Profile ID mismatch for ${definition.fileName}: expected ${definition.expectedProfileId}, got ${profileId}`,
      );
    }
  }
  return outputIntent;
};
