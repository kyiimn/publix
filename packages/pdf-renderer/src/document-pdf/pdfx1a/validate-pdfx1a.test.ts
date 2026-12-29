import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  cmyk,
} from 'pdf-lib';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { ICC_REGISTRY_URL } from '../pdfx4/types.js';
import { repairIndirectLengthStreamsForPdfLib } from '../pdfx/validate-helpers.js';
import { stampPdfx1a } from './stamp-pdfx1a.js';
import {
  formatPdfx1aViolations,
  validatePdfx1a,
  type Pdfx1aViolation,
} from './validate-pdfx1a.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc');
const ICC_BYTES = new Uint8Array(readFileSync(resolve(ICC_DIR, 'ISOcoated_v2_eci.icc')));
const STAMPED_AT = new Date('2026-12-24T03:04:05Z');
const TRAILER_ID = '<0123456789abcdef0123456789abcdef>';

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'validate-pdfx1a-'));
  tempDirs.push(dir);
  return dir;
};

const ruleIds = (violations: readonly Pdfx1aViolation[]): string[] => violations.map((v) => v.ruleId);

/** Accesses pdf-lib's private Info dict to inject PDF/X-1a identification keys. */
type InfoDictAccess = { getInfoDict: () => PDFDict };
const infoOf = (doc: PDFDocument): PDFDict => (doc as unknown as InfoDictAccess).getInfoDict();

const makeX1aPdfBytes = async (options: {
  trimBox?: boolean;
  content?: string;
  iccBytes?: Uint8Array;
  x1aVersion?: '2001' | '2003';
  mutateInfo?: (info: PDFDict) => void;
  mutateOutputIntent?: (oi: PDFDict) => void;
  onDoc?: (doc: PDFDocument) => void | Promise<void>;
} = {}): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([200, 100]);
  if (options.trimBox !== false) page.setTrimBox(0, 0, 200, 100);
  page.drawRectangle({ x: 5, y: 5, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
  if (options.content !== undefined) {
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(Buffer.from(options.content, 'latin1'))));
  }
  doc.setTitle('job-uid');
  doc.setProducer('publix-test');
  doc.setCreator('publix-test');
  doc.setCreationDate(STAMPED_AT);
  doc.setModificationDate(STAMPED_AT);
  const info = infoOf(doc);
  info.set(PDFName.of('Trapped'), PDFName.of('False'));
  if (options.x1aVersion === '2003') {
    info.set(PDFName.of('GTS_PDFXVersion'), PDFString.of('PDF/X-1a:2003'));
  } else {
    info.set(PDFName.of('GTS_PDFXVersion'), PDFString.of('PDF/X-1:2001'));
    info.set(PDFName.of('GTS_PDFXConformance'), PDFString.of('PDF/X-1a:2001'));
  }
  options.mutateInfo?.(info);

  const iccStream = doc.context.stream(options.iccBytes ?? ICC_BYTES, { N: PDFNumber.of(4) });
  const iccRef = doc.context.register(iccStream);
  const oi = doc.context.obj({
    Type: 'OutputIntent',
    S: 'GTS_PDFX',
    OutputConditionIdentifier: PDFString.of('ISO Coated v2 (ECI)'),
    OutputCondition: PDFString.of('ISO Coated v2 (ECI)'),
    DestOutputProfile: iccRef,
  });
  options.mutateOutputIntent?.(oi);
  const oiArray = PDFArray.withContext(doc.context);
  oiArray.push(doc.context.register(oi));
  doc.catalog.set(PDFName.of('OutputIntents'), oiArray);
  await options.onDoc?.(doc);

  const saved = await doc.save({ useObjectStreams: false });
  let text = Buffer.from(saved).toString('latin1');
  text = text.replace('%PDF-1.7', '%PDF-1.3');
  const trailerStart = text.indexOf('trailer');
  const startxref = text.indexOf('startxref', trailerStart);
  const trailerDict = text.slice(trailerStart, startxref);
  const lastClose = trailerDict.lastIndexOf('>>');
  const updated = `${trailerDict.slice(0, lastClose)}/ID [${TRAILER_ID} ${TRAILER_ID}] ${trailerDict.slice(lastClose)}`;
  return Buffer.from(`${text.slice(0, trailerStart)}${updated}${text.slice(startxref)}`, 'latin1');
};

const validateBytes = async (
  bytes: Uint8Array,
  options?: Parameters<typeof validatePdfx1a>[1],
): Promise<Awaited<ReturnType<typeof validatePdfx1a>>> => {
  const dir = await tempDir();
  const filePath = join(dir, 'validate.pdf');
  await writeFile(filePath, bytes);
  return validatePdfx1a(filePath, options);
};

const withHeader = (bytes: Uint8Array, header: string): Uint8Array =>
  Buffer.from(Buffer.from(bytes).toString('latin1').replace('%PDF-1.3', header), 'latin1');

const ascii85Encode = (input: Uint8Array): Buffer => {
  const out: string[] = [];
  for (let i = 0; i < input.length; i += 4) {
    const chunk = input.subarray(i, Math.min(i + 4, input.length));
    let value = 0;
    for (let j = 0; j < 4; j += 1) {
      value = value * 256 + (j < chunk.length ? (chunk[j] ?? 0) : 0);
    }
    const chars: string[] = [];
    for (let k = 0; k < 5; k += 1) {
      chars.unshift(String.fromCharCode((value % 85) + 33));
      value = Math.floor(value / 85);
    }
    out.push(...(chunk.length < 4 ? chars.slice(0, chunk.length + 1) : chars));
  }
  return Buffer.from(`${out.join('')}~>`, 'latin1');
};

describe('validatePdfx1a — 최종 PDF/X-1a:2001 검증기', () => {
  it('올바른 최소 PDF/X-1a:2001 파일은 passed true다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes());
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('formatPdfx1aViolations는 ruleId, message, objectRef를 포맷한다', () => {
    const msg = formatPdfx1aViolations([
      { ruleId: 'V-HEADER', message: 'bad header' },
      { ruleId: 'R-X1A-TRANSPARENCY', message: 'bad transparency', objectRef: 'Catalog' },
    ]);
    expect(msg).toBe('Pdfx1a validation failed: V-HEADER: bad header; R-X1A-TRANSPARENCY: bad transparency (Catalog)');
  });

  it('헤더가 1.4면 V-HEADER 위반이다', async () => {
    const report = await validateBytes(withHeader(await makeX1aPdfBytes(), '%PDF-1.4'));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-HEADER');
  });

  it('Info의 GTS_PDFXVersion·GTS_PDFXConformance·Trapped·Title 오류는 V-INFO 위반이다', async () => {
    const wrongVersion = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => info.set(PDFName.of('GTS_PDFXVersion'), PDFString.of('PDF/X-1a:2001')),
    }));
    expect(ruleIds(wrongVersion.violations)).toContain('V-INFO');
    expect(wrongVersion.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('GTS_PDFXVersion'))).toBe(true);

    const noConformance = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => info.delete(PDFName.of('GTS_PDFXConformance')),
    }));
    expect(noConformance.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('GTS_PDFXConformance'))).toBe(true);

    const trappedUnknown = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => info.set(PDFName.of('Trapped'), PDFName.of('Unknown')),
    }));
    expect(trappedUnknown.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Trapped'))).toBe(true);

    const noTitle = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => info.delete(PDFName.of('Title')),
    }));
    expect(noTitle.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Title'))).toBe(true);
  });

  it('카탈로그 /Metadata는 R-X1A-CATALOG 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream(Buffer.from('x', 'latin1'))));
      },
    }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('R-X1A-CATALOG');
  });

  it('OutputIntent에 /Info가 있으면 V-CATALOG-OI 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => oi.set(PDFName.of('Info'), PDFString.of('extra')),
    }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-CATALOG-OI');
  });

  it('A2B1 태그가 없는 ICC 프로파일은 V-ICC 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      iccBytes: makeMinimalIcc('prtr', 'CMYK'),
    }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-ICC');
  });

  it('X1A-F04: ICC v4 DestOutputProfile은 V-ICC 위반이다', async () => {
    const iccV4 = new Uint8Array(ICC_BYTES);
    iccV4[8] = 0x04;
    iccV4[9] = 0x20;
    iccV4[10] = 0x00;
    iccV4[11] = 0x00;
    const report = await validateBytes(await makeX1aPdfBytes({ iccBytes: iccV4 }));
    expect(report.passed).toBe(false);
    expect(report.violations.some((v) => v.ruleId === 'V-ICC' && v.message.includes('ICC v2'))).toBe(true);
  });

  it('TrimBox가 없는 파일은 V-BOXES 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({ trimBox: false }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-BOXES');
  });

  it('콘텐츠의 rg·ri는 R-X1A-OPERATOR 위반이다', async () => {
    const rgReport = await validateBytes(await makeX1aPdfBytes({ content: '1 0 0 rg' }));
    expect(ruleIds(rgReport.violations)).toContain('R-X1A-OPERATOR');

    const riReport = await validateBytes(await makeX1aPdfBytes({ content: '/RelativeColorimetric ri' }));
    expect(ruleIds(riReport.violations)).toContain('R-X1A-OPERATOR');
  });

  it('ExtGState /BM /Multiply는 R-X1A-TRANSPARENCY 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        if (page === undefined) return;
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        const extGState = doc.context.obj({});
        extGState.set(PDFName.of('GS1'), doc.context.obj({ BM: 'Multiply' }));
        resources.set(PDFName.of('ExtGState'), extGState);
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(Buffer.from('/GS1 gs', 'latin1'))));
      },
    }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('R-X1A-TRANSPARENCY');
  });

  it('ICCBased 색공간은 R-X1A-CS-ALLOW 위반이다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        if (page === undefined) return;
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        const iccStream = doc.context.stream(ICC_BYTES, { N: PDFNumber.of(4) });
        const iccRef = doc.context.register(iccStream);
        const csArr = PDFArray.withContext(doc.context);
        csArr.push(PDFName.of('ICCBased'));
        csArr.push(iccRef);
        const csDict = doc.context.obj({});
        csDict.set(PDFName.of('CS1'), csArr);
        resources.set(PDFName.of('ColorSpace'), csDict);
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(Buffer.from('/CS1 cs', 'latin1'))));
      },
    }));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('R-X1A-CS-ALLOW');
  });

  it('qpdfCheck는 기본 비활성, true 통과, 비정상 종료·ENOENT를 검증한다', async () => {
    const filePath = join(await tempDir(), 'v.pdf');
    await writeFile(filePath, await makeX1aPdfBytes());

    const okExec = async (): Promise<unknown> => undefined;
    const defaultReport = await validatePdfx1a(filePath, { qpdfExecFile: okExec });
    expect(defaultReport.passed).toBe(true);

    const okReport = await validatePdfx1a(filePath, { qpdfCheck: true, qpdfExecFile: okExec });
    expect(okReport.passed).toBe(true);

    const failExec = async (): Promise<unknown> => {
      const error = new Error('boom') as Error & { code: number; stdout: string };
      error.code = 2;
      error.stdout = 'qpdf: bad file';
      throw error;
    };
    const failReport = await validatePdfx1a(filePath, { qpdfCheck: true, qpdfExecFile: failExec });
    expect(ruleIds(failReport.violations)).toContain('V-QPDF-CHECK');

    const enoentExec = async (): Promise<unknown> => {
      const error = new Error('spawn qpdf ENOENT') as Error & { code: string; syscall: string };
      error.code = 'ENOENT';
      error.syscall = 'spawn';
      throw error;
    };
    const enoentReport = await validatePdfx1a(filePath, { qpdfCheck: true, qpdfExecFile: enoentExec });
    expect(ruleIds(enoentReport.violations)).not.toContain('V-QPDF-CHECK');
  });

  it('qpdfCheck: false 및 기본값은 PDFX1A_QPDF_CHECK env를 무시하고 qpdfExecFile을 호출하지 않는다', async () => {
    const filePath = join(await tempDir(), 'v-noqpdf.pdf');
    await writeFile(filePath, await makeX1aPdfBytes());
    const spy = vi.fn(async (): Promise<unknown> => undefined);
    const prev = process.env['PDFX1A_QPDF_CHECK'];
    process.env['PDFX1A_QPDF_CHECK'] = 'true';
    try {
      const rDefault = await validatePdfx1a(filePath, { qpdfExecFile: spy });
      expect(rDefault.passed).toBe(true);
      expect(spy).not.toHaveBeenCalled();

      const rFalse = await validatePdfx1a(filePath, { qpdfCheck: false, qpdfExecFile: spy });
      expect(rFalse.passed).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env['PDFX1A_QPDF_CHECK'];
      else process.env['PDFX1A_QPDF_CHECK'] = prev;
    }
  });

  it('stampPdfx1a 실제 라운드트립 결과를 validatePdfx1a가 passed: true로 통과시킨다', async () => {
    const dir = await tempDir();
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 100]);
    page.setTrimBox(0, 0, 200, 100);
    page.drawRectangle({ x: 5, y: 5, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const rawPath = join(dir, 'raw.pdf');
    const stampedPath = join(dir, 'stamped.pdf');
    await writeFile(rawPath, await doc.save({ useObjectStreams: false }));
    await stampPdfx1a({
      inputPath: rawPath,
      outputPath: stampedPath,
      outputIntent: {
        outputConditionIdentifier: 'JC200103',
        outputCondition: 'Japan Color 2001 Coated',
        registryName: ICC_REGISTRY_URL,
        iccProfile: ICC_BYTES,
      },
      documentTitle: 'round-trip',
      producer: 'publix',
      creator: 'publix-test',
      stampedAt: STAMPED_AT,
    });
    const report = await validatePdfx1a(stampedPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    // Cross-edition negative control: 2001 file validated as 2003 accepts the
    // %PDF-1.3 header (ISO 15930-4 §5) but fails V-INFO for GTS_PDFXVersion.
    const cross2001As2003 = await validatePdfx1a(stampedPath, { version: '2003' });
    expect(cross2001As2003.passed).toBe(false);
    expect(ruleIds(cross2001As2003.violations)).not.toContain('V-HEADER');
    expect(ruleIds(cross2001As2003.violations)).toContain('V-INFO');

    // 2003 round-trip passes as 2003 and fails as 2001 (V-HEADER, V-INFO, V-CATALOG-OI).
    const stamped2003Path = join(dir, 'stamped2003.pdf');
    await stampPdfx1a({
      inputPath: rawPath,
      outputPath: stamped2003Path,
      outputIntent: {
        outputConditionIdentifier: 'JC200103',
        outputCondition: 'Japan Color 2001 Coated',
        info: 'Japan Color 2001 Coated',
        registryName: ICC_REGISTRY_URL,
        iccProfile: ICC_BYTES,
      },
      documentTitle: 'round-trip-2003',
      producer: 'publix',
      creator: 'publix-test',
      stampedAt: STAMPED_AT,
      version: '2003',
    });
    const report2003 = await validatePdfx1a(stamped2003Path, { version: '2003' });
    expect(report2003.violations).toEqual([]);
    expect(report2003.passed).toBe(true);

    const cross2003As2001 = await validatePdfx1a(stamped2003Path, { version: '2001' });
    expect(cross2003As2001.passed).toBe(false);
    expect(ruleIds(cross2003As2001.violations)).toContain('V-HEADER');
    expect(ruleIds(cross2003As2001.violations)).toContain('V-INFO');
    expect(ruleIds(cross2003As2001.violations)).toContain('V-CATALOG-OI');
  });

  it('Page/Form/Image /Group, /SMask, /AIS, /FontFile3 OpenType, /ShadingType 4를 모두 위반으로 잡는다', async () => {
    // Page /Group
    const pageGroup = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        page.node.set(PDFName.of('Group'), doc.context.obj({ S: 'Transparency' }));
      },
    }));
    expect(ruleIds(pageGroup.violations)).toContain('R-X1A-TRANSPARENCY');

    // Form /Group
    const formGroup = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const form = doc.context.stream(Buffer.from('q Q', 'latin1'), {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 10, 10],
          Group: doc.context.obj({ S: 'Transparency' }),
        });
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('XObject'), doc.context.obj({ F1: doc.context.register(form) }));
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(Buffer.from('/F1 Do', 'latin1'))));
      },
    }));
    expect(ruleIds(formGroup.violations)).toContain('R-X1A-TRANSPARENCY');

    // Image /Group
    const imageGroup = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const img = doc.context.stream(Buffer.from([0, 0, 0, 255]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceCMYK',
          BitsPerComponent: 8,
          Group: doc.context.obj({ S: 'Transparency' }),
        });
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('XObject'), doc.context.obj({ Im1: doc.context.register(img) }));
      },
    }));
    expect(ruleIds(imageGroup.violations)).toContain('R-X1A-TRANSPARENCY');

    // Image /SMask
    const imageSmask = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const smask = doc.context.register(doc.context.stream(Buffer.from([128]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceGray',
          BitsPerComponent: 8,
        }));
        const img = doc.context.stream(Buffer.from([0, 0, 0, 255]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceCMYK',
          BitsPerComponent: 8,
          SMask: smask,
        });
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('XObject'), doc.context.obj({ Im1: doc.context.register(img) }));
      },
    }));
    expect(ruleIds(imageSmask.violations)).toContain('R-X1A-TRANSPARENCY');

    // ExtGState /AIS
    const aisReport = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('ExtGState'), doc.context.obj({ GS1: doc.context.obj({ AIS: false }) }));
      },
    }));
    expect(ruleIds(aisReport.violations)).toContain('R-X1A-TRANSPARENCY');

    // /FontFile3 /Subtype /OpenType
    const otfReport = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const ff3 = doc.context.register(doc.context.stream(Buffer.from('OTTO', 'latin1'), { Subtype: 'OpenType' }));
        const fd = doc.context.register(doc.context.obj({
          Type: 'FontDescriptor',
          FontName: 'TestOTF',
          Flags: 32,
          FontBBox: [0, 0, 100, 100],
          ItalicAngle: 0,
          Ascent: 80,
          Descent: -20,
          CapHeight: 70,
          StemV: 50,
          FontFile3: ff3,
        }));
        const font = doc.context.register(doc.context.obj({
          Type: 'Font',
          Subtype: 'TrueType',
          BaseFont: 'TestOTF',
          FontDescriptor: fd,
        }));
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('Font'), doc.context.obj({ F1: font }));
      },
    }));
    expect(ruleIds(otfReport.violations)).toContain('R-X1A-FONT-OPENTYPE');

    // /ShadingType 4
    const shReport = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('Shading'), doc.context.obj({
          Sh1: doc.context.obj({ ShadingType: 4, ColorSpace: 'DeviceCMYK' }),
        }));
      },
    }));
    expect(ruleIds(shReport.violations)).toContain('R-X1A-SHADING');
  });

  it('직접/간접 /BitsPerComponent 16, LZWDecode, CCITTFaxDecode 8-bit, DestOutputProfile ASCII85Decode를 위반으로 잡는다', async () => {
    // Direct BPC 16
    const bpcDirect = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const img = doc.context.stream(Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceCMYK',
          BitsPerComponent: 16,
        });
        (page.node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('XObject'), doc.context.obj({ Im1: doc.context.register(img) }));
      },
    }));
    expect(ruleIds(bpcDirect.violations)).toContain('R-X1A-IMAGE');

    // Indirect BPC 16
    const bpcIndirect = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const bpcRef = doc.context.register(PDFNumber.of(16));
        const img = doc.context.stream(Buffer.from([0, 0, 0, 0, 0, 0, 0, 0]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceCMYK',
          BitsPerComponent: bpcRef,
        });
        (page.node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('XObject'), doc.context.obj({ Im1: doc.context.register(img) }));
      },
    }));
    expect(ruleIds(bpcIndirect.violations)).toContain('R-X1A-IMAGE');

    // LZWDecode on Form XObject
    const lzwReport = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const form = doc.context.stream(Buffer.from('x', 'latin1'), {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 10, 10],
          Filter: 'LZWDecode',
        });
        (page.node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('XObject'), doc.context.obj({ F1: doc.context.register(form) }));
      },
    }));
    expect(ruleIds(lzwReport.violations)).toContain('R-X1A-FILTER');

    // CCITTFaxDecode 8-bit on Image XObject
    const ccitt8 = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const img = doc.context.stream(Buffer.from([0]), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          ColorSpace: 'DeviceGray',
          BitsPerComponent: 8,
          Filter: 'CCITTFaxDecode',
        });
        (page.node.get(PDFName.of('Resources')) as PDFDict).set(PDFName.of('XObject'), doc.context.obj({ Im1: doc.context.register(img) }));
      },
    }));
    expect(ruleIds(ccitt8.violations)).toContain('R-X1A-FILTER');

    // DestOutputProfile ASCII85Decode
    const a85Oi = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        const doc = oi.context;
        const a85Stream = doc.stream(Buffer.from('~>', 'latin1'), { N: 4, Filter: 'ASCII85Decode' });
        oi.set(PDFName.of('DestOutputProfile'), doc.register(a85Stream));
      },
    }));
    expect(ruleIds(a85Oi.violations)).toContain('R-X1A-FILTER');
  });

  it('RegistryName이 있고 DestOutputProfile이 없으면 통과하고, /Type /WrongType이면 V-CATALOG-OI 위반이다', async () => {
    const regOnly = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('RegistryName'), PDFString.of(ICC_REGISTRY_URL));
        oi.set(PDFName.of('OutputConditionIdentifier'), PDFString.of('JC200103'));
        oi.delete(PDFName.of('DestOutputProfile'));
      },
    }));
    expect(regOnly.violations).toEqual([]);
    expect(regOnly.passed).toBe(true);

    // Absent RegistryName & DestOutputProfile -> exactly ONE DestOutputProfile violation (no duplicate)
    const missingBoth = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.delete(PDFName.of('DestOutputProfile'));
      },
    }));
    const destViolations = missingBoth.violations.filter((v) => v.message.includes('DestOutputProfile'));
    expect(destViolations).toHaveLength(1);

    // Wrong /Type on OutputIntent
    const wrongType = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('Type'), PDFName.of('WrongType'));
      },
    }));
    expect(wrongType.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('/Type'))).toBe(true);
  });

  it('간접 /Names << /JavaScript ... >>와 간접 /Version /1.4를 R-X1A-CATALOG 위반으로 잡는다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const namesRef = doc.context.register(doc.context.obj({
          JavaScript: doc.context.obj({ Names: [] }),
        }));
        doc.catalog.set(PDFName.of('Names'), namesRef);
        doc.catalog.set(PDFName.of('Version'), doc.context.register(PDFName.of('1.4')));
      },
    }));
    const catalogViolations = report.violations.filter((v) => v.ruleId === 'R-X1A-CATALOG');
    expect(catalogViolations.some((v) => v.message.includes('/JavaScript'))).toBe(true);
    expect(catalogViolations.some((v) => v.message.includes('/Version'))).toBe(true);
  });

  it('간접 /Names << /EmbeddedFiles ... >>도 R-X1A-CATALOG 위반이다 (WU-12-12)', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const namesRef = doc.context.register(doc.context.obj({
          EmbeddedFiles: doc.context.obj({ Names: [] }),
        }));
        doc.catalog.set(PDFName.of('Names'), namesRef);
      },
    }));
    const catalogViolations = report.violations.filter((v) => v.ruleId === 'R-X1A-CATALOG');
    expect(catalogViolations.some((v) => v.message.includes('/EmbeddedFiles'))).toBe(true);
  });

  it('OutputIntent/Info/Header/Catalog 예외 분기를 빠짐없이 검증한다', async () => {
    // Missing OutputIntents array
    const noOi = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => { doc.catalog.delete(PDFName.of('OutputIntents')); },
    }));
    expect(ruleIds(noOi.violations)).toContain('V-CATALOG-OI');

    // Empty OutputIntents array
    const emptyOi = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => { doc.catalog.set(PDFName.of('OutputIntents'), PDFArray.withContext(doc.context)); },
    }));
    expect(ruleIds(emptyOi.violations)).toContain('V-CATALOG-OI');

    // Wrong RegistryName and invalid identifier
    const badReg = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('RegistryName'), PDFString.of('http://bad.example'));
      },
    }));
    expect(ruleIds(badReg.violations)).toContain('V-CATALOG-OI');

    const badIdWithReg = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('RegistryName'), PDFString.of(ICC_REGISTRY_URL));
        oi.set(PDFName.of('OutputConditionIdentifier'), PDFString.of('FOGRA39L'));
      },
    }));
    expect(ruleIds(badIdWithReg.violations)).toContain('V-CATALOG-OI');

    // Empty OutputConditionIdentifier
    const emptyId = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('OutputConditionIdentifier'), PDFString.of('   '));
      },
    }));
    expect(ruleIds(emptyId.violations)).toContain('V-CATALOG-OI');

    // Missing OutputCondition without RegistryName
    const noOc = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => { oi.delete(PDFName.of('OutputCondition')); },
    }));
    expect(ruleIds(noOc.violations)).toContain('V-CATALOG-OI');

    // Non-stream DestOutputProfile & wrong /N
    const nonStreamProfile = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => { oi.set(PDFName.of('DestOutputProfile'), oi.context.obj({ N: 4 })); },
    }));
    expect(ruleIds(nonStreamProfile.violations)).toContain('V-ICC');

    const badN = await validateBytes(await makeX1aPdfBytes({
      mutateOutputIntent: (oi) => {
        const s = oi.context.stream(ICC_BYTES, { N: PDFNumber.of(3) });
        oi.set(PDFName.of('DestOutputProfile'), oi.context.register(s));
      },
    }));
    expect(ruleIds(badN.violations)).toContain('V-ICC');

    // Corrupt ICC bytes
    const corruptIcc = await validateBytes(await makeX1aPdfBytes({
      iccBytes: Buffer.from('not-an-icc-profile', 'latin1'),
    }));
    expect(ruleIds(corruptIcc.violations)).toContain('V-ICC');

    // Info missing dates / invalid dates / missing Producer & Creator warnings
    const badInfo = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => {
        info.set(PDFName.of('CreationDate'), PDFString.of('bad-date'));
        info.delete(PDFName.of('ModDate'));
        info.delete(PDFName.of('Producer'));
        info.delete(PDFName.of('Creator'));
      },
    }));
    expect(badInfo.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('CreationDate'))).toBe(true);
    expect(badInfo.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('ModDate'))).toBe(true);

    const noCreationDate = await validateBytes(await makeX1aPdfBytes({
      mutateInfo: (info) => {
        info.delete(PDFName.of('CreationDate'));
        info.set(PDFName.of('ModDate'), PDFString.of('not-a-date'));
      },
    }));
    expect(noCreationDate.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('CreationDate'))).toBe(true);
    expect(noCreationDate.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('ModDate'))).toBe(true);

    // Non-PDF / broken xref file
    const broken = await validateBytes(Buffer.from('%PDF-1.3\ngarbage\n', 'latin1'));
    expect(broken.passed).toBe(false);
    expect(ruleIds(broken.violations)).toContain('V-XREF');

    // OutputIntent non-dict item & dangling ref
    const badOiItems = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const arr = PDFArray.withContext(doc.context);
        arr.push(PDFNumber.of(42));
        doc.catalog.set(PDFName.of('OutputIntents'), arr);
      },
    }));
    expect(ruleIds(badOiItems.violations)).toContain('V-CATALOG-OI');

    // Non-Catalog root
    const wrongRoot = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => { doc.catalog.set(PDFName.of('Type'), PDFName.of('NotCatalog')); },
    }));
    expect(ruleIds(wrongRoot.violations)).toContain('V-CATALOG');

    // Dangling refs for /Names, /Version, /DestOutputProfile, /OutputConditionIdentifier, /Trapped
    const danglingReport = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        const fakeRef = doc.context.nextRef();
        doc.catalog.set(PDFName.of('Names'), fakeRef);
        doc.catalog.set(PDFName.of('Version'), doc.context.nextRef());
      },
      mutateOutputIntent: (oi) => {
        oi.set(PDFName.of('OutputConditionIdentifier'), oi.context.nextRef());
        oi.set(PDFName.of('DestOutputProfile'), oi.context.nextRef());
      },
      mutateInfo: (info) => {
        info.set(PDFName.of('Title'), info.context.nextRef());
        info.set(PDFName.of('Trapped'), info.context.nextRef());
      },
    }));
    expect(danglingReport.violations.some((v) => v.ruleId === 'R-X1A-CATALOG' && v.message.includes('/Names'))).toBe(true);
    expect(danglingReport.violations.some((v) => v.ruleId === 'R-X1A-CATALOG' && v.message.includes('/Version'))).toBe(true);
    expect(danglingReport.violations.some((v) => v.ruleId === 'V-ICC' && v.message.includes('cannot be resolved'))).toBe(true);
    expect(danglingReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Title'))).toBe(true);
    expect(danglingReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Trapped'))).toBe(true);

    // Missing trailer /Info completely
    const basePdf = Buffer.from(await makeX1aPdfBytes()).toString('latin1');
    const noInfoPdf = basePdf.replace(/\/Info \d+ 0 R\s*/, '');
    const noInfoReport = await validateBytes(Buffer.from(noInfoPdf, 'latin1'));
    expect(noInfoReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('missing'))).toBe(true);
  });

  it('X1A-H01: 2003은 %PDF-1.3 헤더와 Catalog /Version /1.5를 거부하지 않는다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      onDoc: (doc) => {
        doc.catalog.set(PDFName.of('Version'), doc.context.register(PDFName.of('1.5')));
      },
    }), { version: '2003' });
    expect(ruleIds(report.violations)).not.toContain('V-HEADER');
    expect(ruleIds(report.violations)).not.toContain('R-X1A-CATALOG');
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const report2001 = await validateBytes(await makeX1aPdfBytes({
      onDoc: (doc) => {
        doc.catalog.set(PDFName.of('Version'), doc.context.register(PDFName.of('1.5')));
      },
    }));
    expect(ruleIds(report2001.violations)).toContain('R-X1A-CATALOG');
  });

  it('X1A-H02: 2003은 OutputIntent /Info 부재와 A2B1 없는 ICC를 허용하고 빈 /Info는 거부한다', async () => {
    const noInfo = await validateBytes(await makeX1aPdfBytes({ x1aVersion: '2003' }), { version: '2003' });
    expect(noInfo.violations).toEqual([]);
    expect(noInfo.passed).toBe(true);

    const emptyInfo = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      mutateOutputIntent: (oi) => oi.set(PDFName.of('Info'), PDFString.of('')),
    }), { version: '2003' });
    expect(ruleIds(emptyInfo.violations)).toContain('V-CATALOG-OI');

    const validInfo = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      mutateOutputIntent: (oi) => oi.set(PDFName.of('Info'), PDFString.of('ISO Coated v2 (ECI)')),
    }), { version: '2003' });
    expect(validInfo.violations).toEqual([]);
    expect(validInfo.passed).toBe(true);

    const noA2B1 = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      iccBytes: makeMinimalIcc('prtr', 'CMYK'),
    }), { version: '2003' });
    expect(noA2B1.violations).toEqual([]);
    expect(noA2B1.passed).toBe(true);

    const noA2B12001 = await validateBytes(await makeX1aPdfBytes({
      iccBytes: makeMinimalIcc('prtr', 'CMYK'),
    }));
    expect(ruleIds(noA2B12001.violations)).toContain('V-ICC');
  });

  it('X1A-H02: 2003에서 GTS_PDFXConformance 존재는 V-INFO 오류가 아니다', async () => {
    const report = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      mutateInfo: (info) => info.set(PDFName.of('GTS_PDFXConformance'), PDFString.of('PDF/X-1a:2001')),
    }), { version: '2003' });
    expect(report.violations.filter((v) => v.ruleId === 'V-INFO' && v.message.includes('GTS_PDFXConformance'))).toEqual([]);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('X1A-H03: 2003은 중립 투명도 키·ASCII85/ASCIIHexDecode·ri를 허용하고 위반을 거부한다', async () => {
    const neutralResources = (doc: PDFDocument, gs: Record<string, string | number | boolean>): void => {
      const page = doc.getPages()[0]!;
      const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
      resources.set(PDFName.of('ExtGState'), doc.context.obj({ GS1: doc.context.obj(gs) }));
    };
    const allowed = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      content: '/GS1 gs /RelativeColorimetric ri',
      onDoc: (doc) => neutralResources(doc, { CA: 1, ca: 1, BM: 'Normal', SMask: 'None' }),
    }), { version: '2003' });
    expect(allowed.violations).toEqual([]);
    expect(allowed.passed).toBe(true);

    const rejected2001 = await validateBytes(await makeX1aPdfBytes({
      content: '/GS1 gs /RelativeColorimetric ri',
      onDoc: (doc) => neutralResources(doc, { CA: 1, ca: 1, BM: 'Normal', SMask: 'None' }),
    }));
    expect(ruleIds(rejected2001.violations)).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(rejected2001.violations)).toContain('R-X1A-OPERATOR');

    const badBm = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      content: '/GS1 gs',
      onDoc: (doc) => neutralResources(doc, { BM: 'Multiply' }),
    }), { version: '2003' });
    expect(ruleIds(badBm.violations)).toContain('R-X1A-TRANSPARENCY');

    const badCa = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      content: '/GS1 gs',
      onDoc: (doc) => neutralResources(doc, { ca: 0.5 }),
    }), { version: '2003' });
    expect(ruleIds(badCa.violations)).toContain('R-X1A-TRANSPARENCY');

    const badGroup = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      onDoc: (doc) => {
        doc.getPages()[0]!.node.set(PDFName.of('Group'), doc.context.obj({ S: 'Transparency' }));
      },
    }), { version: '2003' });
    expect(ruleIds(badGroup.violations)).toContain('R-X1A-TRANSPARENCY');

    const nonTransparencyGroup = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      onDoc: (doc) => {
        doc.getPages()[0]!.node.set(PDFName.of('Group'), doc.context.obj({ S: 'Normal' }));
      },
    }), { version: '2003' });
    expect(nonTransparencyGroup.violations).toEqual([]);
    expect(nonTransparencyGroup.passed).toBe(true);

    const ascii85Profile = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      mutateOutputIntent: (oi) => {
        const doc = oi.context;
        const stream = doc.stream(ascii85Encode(ICC_BYTES), { N: PDFNumber.of(4), Filter: 'ASCII85Decode' });
        oi.set(PDFName.of('DestOutputProfile'), doc.register(stream));
      },
    }), { version: '2003' });
    expect(ascii85Profile.violations).toEqual([]);
    expect(ascii85Profile.passed).toBe(true);

    const jbig2 = await validateBytes(await makeX1aPdfBytes({
      x1aVersion: '2003',
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const raw = doc.context.stream(Buffer.from('x', 'latin1'), { Filter: 'JBIG2Decode' });
        page.node.set(PDFName.of('Contents'), doc.context.register(raw));
      },
    }), { version: '2003' });
    expect(ruleIds(jbig2.violations)).toContain('R-X1A-FILTER');
  });

  it('X1A-H04: 2003은 BleedBox 존재 시 ViewerPreferences 키를 MediaBox/BleedBox로 제한한다', async () => {
    const withPrefs = (prefs: Record<string, string>, withBleed = true) => makeX1aPdfBytes({
      x1aVersion: '2003',
      onDoc: (doc) => {
        if (withBleed) doc.getPages()[0]!.setBleedBox(0, 0, 200, 100);
        doc.catalog.set(PDFName.of('ViewerPreferences'), doc.context.obj(prefs));
      },
    });
    const valid = await validateBytes(await withPrefs({ ViewArea: 'MediaBox', ViewClip: 'BleedBox' }), { version: '2003' });
    expect(valid.violations).toEqual([]);
    expect(valid.passed).toBe(true);

    const invalid = await validateBytes(await withPrefs({ PrintArea: 'TrimBox' }), { version: '2003' });
    expect(invalid.violations).toContainEqual(expect.objectContaining({
      ruleId: 'R-X1A-CATALOG',
      message: 'ViewerPreferences /PrintArea must be MediaBox or BleedBox when BleedBox is present (ISO 15930-4 §6.17)',
    }));

    const noBleed = await validateBytes(await withPrefs({ PrintClip: 'TrimBox' }, false), { version: '2003' });
    expect(noBleed.violations).toEqual([]);
    expect(noBleed.passed).toBe(true);
  });

  it('Flate 스트림이 0x0d(\\r)로 끝나고 바로 endstream이 이어져도 간접 /Length로 바이트를 보존한다', async () => {
    // Payload whose zlib output ends with 0x0d immediately before `endstream`.
    const plain = Buffer.from('q 0 0 11 10 re f Q\n', 'latin1');
    const flate = deflateSync(plain);
    expect(flate[flate.length - 1]).toBe(0x0d);

    const parts: Buffer[] = [];
    const offsets: number[] = [];
    const push = (chunk: string | Buffer): void => {
      parts.push(typeof chunk === 'string' ? Buffer.from(chunk, 'latin1') : chunk);
    };
    const pos = (): number => parts.reduce((sum, b) => sum + b.length, 0);
    push('%PDF-1.3\n%\xE2\xE3\xCF\xD3\n');
    const addObj = (n: number, ...body: Array<string | Buffer>): void => {
      offsets[n] = pos();
      push(`${n} 0 obj\n`);
      for (const b of body) push(b);
      push('\nendobj\n');
    };
    addObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    addObj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /TrimBox [0 0 100 100] /Contents 4 0 R >>');
    addObj(4, '<< /Length 5 0 R /Filter /FlateDecode >>\nstream\n', flate, 'endstream');
    addObj(5, String(flate.length));
    const xrefStart = pos();
    push('xref\n0 6\n0000000000 65535 f \n');
    for (let i = 1; i <= 5; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size 6 /Root 1 0 R /ID [${TRAILER_ID} ${TRAILER_ID}] >>\nstartxref\n${xrefStart}\n%%EOF\n`);
    const bytes = Buffer.concat(parts);

    const loaded = await PDFDocument.load(bytes, { updateMetadata: false });
    const before = loaded.getPage(0).node.lookup(PDFName.of('Contents')) as PDFRawStream;
    expect(before.contents.byteLength).toBe(flate.length - 1);

    const repaired = repairIndirectLengthStreamsForPdfLib(loaded, bytes);
    expect(repaired).toBe(1);
    const after = loaded.getPage(0).node.lookup(PDFName.of('Contents')) as PDFRawStream;
    expect(after.contents.byteLength).toBe(flate.length);
    expect(inflateSync(after.contents).toString('latin1')).toBe('q 0 0 11 10 re f Q\n');
  });
});

describe('PDF/X-1a DeviceN attributes', () => {
  const makeDeviceNPdf = async (forbiddenKeys: boolean): Promise<Uint8Array> =>
    makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const fnRef = doc.context.register(doc.context.obj({
          FunctionType: 2,
          Domain: [0, 1],
          N: 1,
          C0: [0, 0, 0, 0],
          C1: [0, 1, 0, 0],
        }));
        const sep = doc.context.obj(['Separation', 'SpotA', 'DeviceCMYK', fnRef]);
        const colorants = doc.context.obj({ SpotA: sep });
        const attrs = forbiddenKeys
          ? doc.context.obj({
              Colorants: colorants,
              Subtype: 'NChannel',
              Process: doc.context.obj({
                ColorSpace: 'DeviceCMYK',
                Components: ['Cyan', 'Magenta', 'Yellow', 'Black'],
              }),
              MixingHints: doc.context.obj({ PrintingOrder: ['SpotA'] }),
            })
          : doc.context.obj({ Colorants: colorants });
        const dnRef = doc.context.register(doc.context.obj([
          'DeviceN',
          ['SpotA'],
          'DeviceCMYK',
          fnRef,
          attrs,
        ]));
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('ColorSpace'), doc.context.obj({ CS1: dnRef }));
      },
    });

  it('reports R-X1A-DEVICEN-NCHANNEL for /Subtype /NChannel, /Process, and /MixingHints', async () => {
    const report = await validateBytes(await makeDeviceNPdf(true), {
      spotColorPolicy: 'preserve',
    });
    const violations = report.violations.filter(
      (v) => v.ruleId === 'R-X1A-DEVICEN-NCHANNEL',
    );
    expect(violations).toHaveLength(3);
    expect(violations.map((v) => v.message).join(' ')).toMatch(/NChannel/);
    expect(violations.map((v) => v.message).join(' ')).toMatch(/Process/);
    expect(violations.map((v) => v.message).join(' ')).toMatch(/MixingHints/);
  });

  it('accepts PDF 1.3-compatible DeviceN attributes containing only /Colorants', async () => {
    const report = await validateBytes(await makeDeviceNPdf(false), {
      spotColorPolicy: 'preserve',
    });
    expect(ruleIds(report.violations)).not.toContain('R-X1A-DEVICEN-NCHANNEL');
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('reports R-X1A-DEVICEN-NCHANNEL for forbidden PDF 1.6 keys in convert-to-process mode too', async () => {
    const report = await validateBytes(await makeDeviceNPdf(true), {
      spotColorPolicy: 'convert-to-process',
    });
    const violations = report.violations.filter(
      (v) => v.ruleId === 'R-X1A-DEVICEN-NCHANNEL',
    );
    expect(violations).toHaveLength(3);
    expect(report.passed).toBe(false);
  });

  it('reports R-X1A-DEVICEN-NCHANNEL for DeviceN nested inside Indexed in convert-to-process mode', async () => {
    const bytes = await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const fnRef = doc.context.register(doc.context.obj({
          FunctionType: 2,
          Domain: [0, 1],
          N: 1,
          C0: [0, 0, 0, 0],
          C1: [0, 1, 0, 0],
        }));
        const sep = doc.context.obj(['Separation', 'SpotA', 'DeviceCMYK', fnRef]);
        const attrs = doc.context.obj({
          Colorants: doc.context.obj({ SpotA: sep }),
          Subtype: 'NChannel',
          Process: doc.context.obj({
            ColorSpace: 'DeviceCMYK',
            Components: ['Cyan', 'Magenta', 'Yellow', 'Black'],
          }),
          MixingHints: doc.context.obj({ PrintingOrder: ['SpotA'] }),
        });
        const dn = doc.context.obj([
          'DeviceN',
          ['SpotA'],
          'DeviceCMYK',
          fnRef,
          attrs,
        ]);
        const indexedRef = doc.context.register(
          doc.context.obj(['Indexed', dn, 1, PDFString.of('00')]),
        );
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('ColorSpace'), doc.context.obj({ CS1: indexedRef }));
      },
    });
    const report = await validateBytes(bytes, {
      spotColorPolicy: 'convert-to-process',
    });
    const violations = report.violations.filter(
      (v) => v.ruleId === 'R-X1A-DEVICEN-NCHANNEL',
    );
    expect(violations).toHaveLength(3);
    expect(report.passed).toBe(false);
  });

  it('allows explicit PDF null for DeviceN /Process and /MixingHints attributes', async () => {
    const bytes = await makeX1aPdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0]!;
        const fnRef = doc.context.register(doc.context.obj({
          FunctionType: 2,
          Domain: [0, 1],
          N: 1,
          C0: [0, 0, 0, 0],
          C1: [0, 1, 0, 0],
        }));
        const sep = doc.context.obj(['Separation', 'SpotA', 'DeviceCMYK', fnRef]);
        const attrs = doc.context.obj({
          Colorants: doc.context.obj({ SpotA: sep }),
          Process: null,
          MixingHints: null,
        });
        const dnRef = doc.context.register(doc.context.obj([
          'DeviceN',
          ['SpotA'],
          'DeviceCMYK',
          fnRef,
          attrs,
        ]));
        const resources = page.node.get(PDFName.of('Resources')) as PDFDict;
        resources.set(PDFName.of('ColorSpace'), doc.context.obj({ CS1: dnRef }));
      },
    });
    const report = await validateBytes(bytes, {
      spotColorPolicy: 'convert-to-process',
    });
    expect(ruleIds(report.violations)).not.toContain('R-X1A-DEVICEN-NCHANNEL');
  });

  it('reports R-X1A-DEVICEN-NCHANNEL for inline image DeviceN attributes in convert-to-process mode', async () => {
    const inline = [
      'BI /W 1 /H 1 /BPC 8 /CS [/DeviceN [/SpotA] /DeviceCMYK',
      '<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>',
      '<< /Subtype /NChannel /Process << /ColorSpace /DeviceCMYK >>',
      '/MixingHints << /PrintingOrder [/SpotA] >> >>]',
      'ID \u0000 EI',
    ].join(' ');
    const bytes = await makeX1aPdfBytes({ content: inline });
    const report = await validateBytes(bytes, {
      spotColorPolicy: 'convert-to-process',
    });
    const violations = report.violations.filter(
      (v) => v.ruleId === 'R-X1A-DEVICEN-NCHANNEL',
    );
    expect(violations).toHaveLength(3);
    expect(report.passed).toBe(false);
  });
});
