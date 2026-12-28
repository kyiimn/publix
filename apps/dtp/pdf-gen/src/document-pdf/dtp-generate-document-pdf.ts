import { generateDocumentPdf, type DocumentPdfResult, type Pdfx1aOptions, type Pdfx4Options, type PrintMarksOptions } from "@publix/pdf-renderer";
import type { InkManagerConfig } from "@publix/core";
import type { DocumentData } from "layout-element/engine";
import { DtpPdfResourceProvider } from "./dtp-pdf-resource.provider.js";

export type DtpDocumentPdfInput = {
  companyUid: string;
  titleUid?: string | null;
  pageData: DocumentData;
  printMarks?: PrintMarksOptions;
  pdfx?: Pdfx4Options;
  pdfx1a?: Pdfx1aOptions;
  /** Spot-colour handling policy, merged into `pdfx`/`pdfx1a` when not already set. */
  spotColorPolicy?: 'preserve' | 'convert-to-process';
  /** Document-level Ink Manager config forwarded as `inkManager`. */
  inkManagerConfig?: InkManagerConfig;
  /** Render crop/bleed marks in the registration colour space (`/Separation /All`). */
  useRegistrationMarks?: boolean;
};

type SpotColorPolicyCarrier = {
  spotColorPolicy?: 'preserve' | 'convert-to-process';
};

/**
 * Merges the wrapper-level `spotColorPolicy` into `pdfx`/`pdfx1a` options when
 * the option is provided and does not already carry its own `spotColorPolicy`.
 *
 * @param options - Target PDF/X options (or `undefined`).
 * @param policy - Wrapper-level spot-colour policy (or `undefined`).
 * @returns The input options unchanged when no merge applies, otherwise a copy with `spotColorPolicy` set.
 */
const mergeSpotColorPolicy = <T extends SpotColorPolicyCarrier>(
  options: T | undefined,
  policy: 'preserve' | 'convert-to-process' | undefined,
): T | undefined => {
  if (policy === undefined || options === undefined || options.spotColorPolicy !== undefined) {
    return options;
  }
  return { ...options, spotColorPolicy: policy };
};

/**
 * Generates a DTP document PDF by resolving company/title resources and
 * delegating rendering (and optional PDF/X-4 or PDF/X-1a:2001 stamping/validation) to
 * `@publix/pdf-renderer`.
 *
 * @param input - Document rendering input including optional `printMarks`, `pdfx`, and `pdfx1a`.
 * @returns Generated temporary PDF path and rendered page count.
 * @throws {Error} When resource resolution, rendering, or PDF/X-4 / PDF/X-1a validation fails.
 */
export const generateDtpDocumentPdf = async (
  input: DtpDocumentPdfInput,
): Promise<DocumentPdfResult> => {
  const provider = new DtpPdfResourceProvider(input.companyUid, input.titleUid ?? null);
  const printMarks = input.useRegistrationMarks !== undefined
    ? { ...(input.printMarks ?? {}), useRegistrationColorSpace: input.useRegistrationMarks }
    : input.printMarks;
  const pdfx = mergeSpotColorPolicy(input.pdfx, input.spotColorPolicy);
  const pdfx1a = mergeSpotColorPolicy(input.pdfx1a, input.spotColorPolicy);
  return generateDocumentPdf({
    pageData: input.pageData,
    provider,
    enableExternalArtworkSpots: true,
    ...(printMarks !== undefined && { printMarks }),
    ...(pdfx !== undefined && { pdfx }),
    ...(pdfx1a !== undefined && { pdfx1a }),
    ...(input.inkManagerConfig !== undefined && { inkManager: input.inkManagerConfig }),
  });
};
