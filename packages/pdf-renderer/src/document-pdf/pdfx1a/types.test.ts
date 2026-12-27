import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PDFX1A_VERSION,
  GTS_PDFX_CONFORMANCE_PDFX1A,
  GTS_PDFX_VERSION_PDFX1,
  GTS_PDFX_VERSION_PDFX1A_2003,
  PDFX1A_2003_PDF_HEADER_VERSION,
  PDFX1A_FLATTEN_TIMEOUT_MS,
  PDFX1A_PDF_HEADER_VERSION,
  PDFX1A_VERSIONS,
  PDFX1A_VERSION_SPECS,
  resolvePdfx1aVersionSpec,
  type Pdfx1aFlattenOptions,
  type Pdfx1aOptions,
  type Pdfx1aVersion,
  type PdfxProfile,
} from '../../index.js';

describe('pdfx1a types — 공개 배럴 계약', () => {
  it('ISO 15930-1/4 식별 문자열과 헤더 상수를 고정한다', () => {
    expect(PDFX1A_VERSIONS).toEqual(['2001', '2003']);
    expect(DEFAULT_PDFX1A_VERSION).toBe('2001');
    expect(PDFX1A_PDF_HEADER_VERSION).toBe('%PDF-1.3');
    expect(PDFX1A_2003_PDF_HEADER_VERSION).toBe('%PDF-1.4');
    expect(GTS_PDFX_VERSION_PDFX1).toBe('PDF/X-1:2001');
    expect(GTS_PDFX_CONFORMANCE_PDFX1A).toBe('PDF/X-1a:2001');
    expect(GTS_PDFX_VERSION_PDFX1A_2003).toBe('PDF/X-1a:2003');
    expect(PDFX1A_FLATTEN_TIMEOUT_MS).toBe(600_000);
    expect(resolvePdfx1aVersionSpec()).toEqual(PDFX1A_VERSION_SPECS['2001']);
    expect(resolvePdfx1aVersionSpec('2001').enforceExactHeaderVersion).toBe(true);
    expect(resolvePdfx1aVersionSpec('2001').enforceMaxCatalogPdfVersion).toBe(true);
    expect(resolvePdfx1aVersionSpec('2001').requireA2B1Tag).toBe(true);
    expect(resolvePdfx1aVersionSpec('2003').allowOutputIntentInfo).toBe(true);
    expect(resolvePdfx1aVersionSpec('2003').enforceExactHeaderVersion).toBe(false);
    expect(resolvePdfx1aVersionSpec('2003').enforceMaxCatalogPdfVersion).toBe(false);
    expect(resolvePdfx1aVersionSpec('2003').requireA2B1Tag).toBe(false);
    expect(() => resolvePdfx1aVersionSpec('2004' as Pdfx1aVersion)).toThrow(/unsupported version/);
  });

  it('타입이 배럴을 통해 노출된다 (컴파일 시점 검사)', () => {
    const flatten: Pdfx1aFlattenOptions = { dpi: 300, quality: 100 };
    const profile: PdfxProfile = 'pdfx1a';
    const options: Pdfx1aOptions = {
      outputIntent: {
        outputConditionIdentifier: 'ISO Coated v2 (ECI)',
        iccProfile: new Uint8Array(0),
      },
      documentTitle: 'title',
      flatten,
    };
    expect(flatten.dpi).toBe(300);
    expect(profile).toBe('pdfx1a');
    expect(options.documentTitle).toBe('title');
  });
});
