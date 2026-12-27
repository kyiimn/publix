import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';

const mockConvertArtworkToProbePdf = vi.hoisted(() => vi.fn());
vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    convertArtworkToProbePdf: mockConvertArtworkToProbePdf,
  };
});

import {
  ArtworkColorUndeterminedError,
  ArtworkRgbError,
  findRgbInArtworkDocument,
  findRgbInArtworkFile,
  inspectArtworkFileRgb,
  inspectPdfFileRgb,
} from './find-rgb-in-artwork.js';
import { makeMinimalIcc } from './__test__/icc-fixture.js';

const makePdf = async (
  draw: (doc: PDFDocument, page: Awaited<ReturnType<PDFDocument['addPage']>>) => void | Promise<void>,
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  await draw(doc, page);
  return doc.save({ useObjectStreams: false });
};

const setRawContent = (
  doc: PDFDocument,
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
  content: string,
): void => {
  const stream = doc.context.stream(Buffer.from(content, 'latin1'));
  page.node.set(PDFName.of('Contents'), doc.context.register(stream));
};

describe('findRgbInArtworkFile — RGB 아트워크 감지', () => {
  it('rg 연산자와 DeviceRGB 도형을 반환한다 (M14: filePath 유무 무관 반환)', async () => {
    const bytes = await makePdf((doc, page) => {
      setRawContent(doc, page, '1 0 0 rg 0 0 10 10 re f');
    });
    const findings = await findRgbInArtworkFile(bytes);
    expect(findings.some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);
    const findingsWithPath = await findRgbInArtworkFile(bytes, join(tmpdir(), 'ad-rgb.eps'));
    expect(findingsWithPath).toEqual(findings);
  });

  it('CMYK·Gray는 통과하고 문자열 안의 rg와 둘째 면의 RGB는 통과한다', async () => {
    const bytes = await makePdf((doc, page) => {
      setRawContent(doc, page, '0.1 0.2 0.3 0.4 k 0 0 10 10 re f (rg RG) Tj 0.5 g');
      const page2 = doc.addPage([100, 100]);
      const stream2 = doc.context.stream(Buffer.from('1 0 0 rg', 'latin1'));
      page2.node.set(PDFName.of('Contents'), doc.context.register(stream2));
    });
    await expect(findRgbInArtworkFile(bytes)).resolves.toEqual([]);
  });

  it('RGB ICC 프로파일은 RGB로 감지하고 유효한 Lab ICC는 통과한다', async () => {
    const rgbIcc = makeMinimalIcc('mntr', 'RGB ');
    const rgbBytes = await makePdf(async (doc, page) => {
      const ref = doc.context.register(doc.context.flateStream(rgbIcc, { N: 3 }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { CS1: [PDFName.of('ICCBased'), ref] } }));
      setRawContent(doc, page, '/CS1 cs 0 0 10 10 re f');
    });
    expect((await findRgbInArtworkFile(rgbBytes)).some((f) => f.colorSpace.includes('ICCBased(RGB'))).toBe(true);

    const labIcc = makeMinimalIcc('spac', 'Lab ');
    const labBytes = await makePdf(async (doc, page) => {
      const ref = doc.context.register(doc.context.flateStream(labIcc, { N: 3 }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { CS1: [PDFName.of('ICCBased'), ref] } }));
      setRawContent(doc, page, '/CS1 cs 0 0 10 10 re f');
    });
    await expect(findRgbInArtworkFile(labBytes)).resolves.toEqual([]);
  });

  it('Separation·Indexed(PDFHexString)·CalRGB·DeviceN(alternate + /Colorants)·Pattern·Shading·Group /CS RGB를 감지한다', async () => {
    const sepBytes = await makePdf((doc, page) => {
      const sep = doc.context.obj([
        PDFName.of('Separation'), PDFName.of('Spot1'), PDFName.of('DeviceRGB'),
        { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0], C1: [1, 0, 0], N: 1 },
      ]);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { CS1: sep } }));
      setRawContent(doc, page, '/CS1 cs 0 0 10 10 re f');
    });
    expect((await findRgbInArtworkFile(sepBytes)).some((f) => f.colorSpace.includes('Separation'))).toBe(true);

    const indexedBytes = await makePdf((doc, page) => {
      page.node.set(PDFName.of('Resources'), doc.context.obj({
        ColorSpace: { CS2: [PDFName.of('Indexed'), PDFName.of('DeviceRGB'), 1, PDFHexString.of('000000ffffff')] },
      }));
      setRawContent(doc, page, '/CS2 cs 0 0 10 10 re f');
    });
    expect((await findRgbInArtworkFile(indexedBytes)).some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);

    const calRgbBytes = await makePdf((doc, page) => {
      page.node.set(PDFName.of('Resources'), doc.context.obj({
        ColorSpace: { C1: [PDFName.of('CalRGB'), { WhitePoint: [0.9505, 1, 1.089] }] },
      }));
    });
    expect((await findRgbInArtworkFile(calRgbBytes)).some((f) => f.colorSpace === 'CalRGB')).toBe(true);

    const devNBytes = await makePdf((doc, page) => {
      const dn = doc.context.obj([
        PDFName.of('DeviceN'), [PDFName.of('Cyan'), PDFName.of('Spot1')], PDFName.of('DeviceCMYK'),
        { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0, 0, 1], N: 1 },
        {
          Colorants: {
            Spot1: [PDFName.of('Separation'), PDFName.of('Spot1'), PDFName.of('DeviceRGB'), { FunctionType: 2 }],
          },
        },
      ]);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { DN: dn } }));
    });
    expect((await findRgbInArtworkFile(devNBytes)).some((f) => f.location.includes('Colorants/Spot1'))).toBe(true);

    const patShGroupBytes = await makePdf((doc, page) => {
      const patRef = doc.context.register(doc.context.stream(Buffer.from('1 0 0 rg', 'latin1'), {
        Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 10, 10], XStep: 10, YStep: 10, Resources: {},
      }));
      page.node.set(PDFName.of('Group'), doc.context.obj({ S: PDFName.of('Transparency'), CS: PDFName.of('DeviceRGB') }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({
        Pattern: { P1: patRef },
        Shading: { Sh1: { ShadingType: 2, ColorSpace: PDFName.of('DeviceRGB') } },
      }));
    });
    const psgFindings = await findRgbInArtworkFile(patShGroupBytes);
    expect(psgFindings.some((f) => f.location.includes('Pattern/P1'))).toBe(true);
    expect(psgFindings.some((f) => f.location.includes('Shading/Sh1'))).toBe(true);
    expect(psgFindings.some((f) => f.location.includes('Group/CS'))).toBe(true);
  });

  it('인라인 이미지 RGB와 Form 내부 rg를 감지한다', async () => {
    const inlineBytes = await makePdf((doc, page) => {
      setRawContent(doc, page, 'BI /W 1 /H 1 /BPC 8 /CS /RGB ID \x00\x00\x00 EI');
    });
    expect((await findRgbInArtworkFile(inlineBytes)).some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);

    const formBytes = await makePdf((doc, page) => {
      const formRef = doc.context.register(doc.context.stream(Buffer.from('1 0 0 rg 0 0 5 5 re f', 'latin1'), {
        Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: {},
      }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { F1: formRef } }));
      setRawContent(doc, page, '/F1 Do');
    });
    expect((await findRgbInArtworkFile(formBytes)).some((f) => f.location.includes('F1'))).toBe(true);
  });

  it('판정할 수 없는 ICC/콘텐츠/확정 RGB 혼합은 ArtworkColor: 접두사 오류로 실패한다 (L6/M14)', async () => {
    const badIccBytes = await makePdf(async (doc, page) => {
      const ref = doc.context.register(doc.context.stream(new Uint8Array(40), { N: 3 }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { CS1: [PDFName.of('ICCBased'), ref] } }));
      setRawContent(doc, page, '/CS1 cs 0 0 10 10 re f');
    });
    await expect(findRgbInArtworkFile(badIccBytes)).rejects.toThrow(ArtworkColorUndeterminedError);
    await expect(findRgbInArtworkFile(badIccBytes)).rejects.toThrow('ArtworkColor:');
    await expect(findRgbInArtworkFile(badIccBytes)).rejects.toThrow('R-ARTWORK-COLOR-UNDETERMINED');

    // Both undetermined (bad ICC) AND confirmed RGB (rg operator) preserve confirmed RGB info in message
    const bothBytes = await makePdf((doc, page) => {
      const ref = doc.context.register(doc.context.stream(new Uint8Array(40), { N: 3 }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ ColorSpace: { CS1: [PDFName.of('ICCBased'), ref] } }));
      setRawContent(doc, page, '1 0 0 rg 0 0 10 10 re f');
    });
    await expect(findRgbInArtworkFile(bothBytes)).rejects.toThrow('confirmed RGB also detected');
  });

  it('여러 undetermined 항목을 모두 에러 메시지와 .undetermined 배열에 포함한다 (M8)', async () => {
    const multiUndet = await makePdf((doc, page) => {
      const ref1 = doc.context.register(doc.context.stream(new Uint8Array(40), { N: 3 }));
      const ref2 = doc.context.register(doc.context.stream(new Uint8Array(40), { N: 4 }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({
        ColorSpace: {
          BadA: [PDFName.of('ICCBased'), ref1],
          BadB: [PDFName.of('ICCBased'), ref2],
        },
      }));
    });
    let caught: unknown;
    try {
      await findRgbInArtworkFile(multiUndet);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ArtworkColorUndeterminedError);
    if (caught instanceof ArtworkColorUndeterminedError) {
      expect(caught.undetermined.length).toBeGreaterThanOrEqual(2);
      expect(caught.undetermined.some((entry) => entry.location.includes('BadA'))).toBe(true);
      expect(caught.undetermined.some((entry) => entry.location.includes('BadB'))).toBe(true);
      expect(caught.message).toContain('BadA');
      expect(caught.message).toContain('BadB');
    }
  });

  it('인라인 이미지 DeviceN /Attributes /Colorants 내부 RGB를 감지한다 (M6)', async () => {
    const inlineDevNBytes = await makePdf((doc, page) => {
      setRawContent(
        doc,
        page,
        'BI /W 1 /H 1 /BPC 8 /CS [/DeviceN [/Cyan /SpotRgb] /DeviceCMYK << /FunctionType 2 >> << /Colorants << /SpotRgb [/Separation /SpotRgb /DeviceRGB << /FunctionType 2 >>] >> >>] ID \x00\x00 EI',
      );
    });
    const findings = await findRgbInArtworkFile(inlineDevNBytes);
    expect(findings.some((f) => f.colorSpace.includes('DeviceRGB'))).toBe(true);
  });

  it('ColorSpace 생략 비마스크 Image와 로드 불가 PDF는 R-ARTWORK-COLOR-UNDETERMINED으로 실패한다', async () => {
    const jpxBytes = await makePdf((doc, page) => {
      const imgRef = doc.context.register(doc.context.stream(new Uint8Array([0, 0, 0, 0]), {
        Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, Filter: 'JPXDecode',
      }));
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: imgRef } }));
      setRawContent(doc, page, '/Im1 Do');
    });
    await expect(findRgbInArtworkFile(jpxBytes)).rejects.toThrow(ArtworkColorUndeterminedError);
    await expect(findRgbInArtworkFile(new Uint8Array([0x25, 0x50, 0x44, 0x46]), join(tmpdir(), 'bad.pdf'))).rejects.toThrow('cannot load PDF');
  });

  it('inspectArtworkFileRgb는 PDF/EPS를 검사하고 임시 probe 파일을 정리한다 (T6)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'inspect-rgb-'));
    try {
      const cleanPdf = await makePdf((doc, page) => {
        setRawContent(doc, page, '0 0 0 1 k 0 0 10 10 re f');
      });
      const rgbPdf = await makePdf((doc, page) => {
        setRawContent(doc, page, '1 0 0 rg 0 0 10 10 re f');
      });
      const cleanPath = join(dir, 'clean.pdf');
      const rgbPath = join(dir, 'rgb.pdf');
      const epsCleanPath = join(dir, 'clean.eps');
      const epsRgbPath = join(dir, 'rgb.eps');
      const pngPath = join(dir, 'skip.png');
      await writeFile(cleanPath, cleanPdf);
      await writeFile(rgbPath, rgbPdf);
      await writeFile(epsCleanPath, '%!PS-Adobe-3.0 EPSF-3.0');
      await writeFile(epsRgbPath, '%!PS-Adobe-3.0 EPSF-3.0');
      await writeFile(pngPath, Buffer.from([1, 2, 3]));

      await expect(inspectArtworkFileRgb(cleanPath)).resolves.toBeUndefined();
      await expect(inspectArtworkFileRgb(rgbPath)).rejects.toThrow(ArtworkRgbError);
      await expect(inspectArtworkFileRgb(pngPath)).resolves.toBeUndefined();

      let lastProbePath: string | undefined;
      mockConvertArtworkToProbePdf.mockImplementationOnce(async (_src: string, dst: string) => {
        lastProbePath = dst;
        await writeFile(dst, cleanPdf);
      });
      await expect(inspectArtworkFileRgb(epsCleanPath)).resolves.toBeUndefined();
      expect(lastProbePath).toBeDefined();
      expect((await readdir(dirname(lastProbePath ?? ''))).some((f) => f === basename(lastProbePath ?? ''))).toBe(false);

      lastProbePath = undefined;
      mockConvertArtworkToProbePdf.mockImplementationOnce(async (_src: string, dst: string) => {
        lastProbePath = dst;
        await writeFile(dst, rgbPdf);
      });
      await expect(inspectArtworkFileRgb(epsRgbPath)).rejects.toThrow(ArtworkRgbError);
      expect(lastProbePath).toBeDefined();
      expect((await readdir(dirname(lastProbePath ?? ''))).some((f) => f === basename(lastProbePath ?? ''))).toBe(false);

      // Probe file must also be deleted when findRgbInArtworkFile throws ArtworkColorUndeterminedError.
      lastProbePath = undefined;
      mockConvertArtworkToProbePdf.mockImplementationOnce(async (_src: string, dst: string) => {
        lastProbePath = dst;
        await writeFile(dst, new Uint8Array([0x25, 0x50, 0x44, 0x46]));
      });
      await expect(inspectArtworkFileRgb(epsRgbPath)).rejects.toThrow(ArtworkColorUndeterminedError);
      expect(lastProbePath).toBeDefined();
      expect((await readdir(dirname(lastProbePath ?? ''))).some((f) => f === basename(lastProbePath ?? ''))).toBe(false);

      // Uppercase extensions (.EPS / .PDF) and PDF-compatible .ai files are inspected,
      // while legacy non-PDF .ai files are skipped.
      const upperEpsPath = join(dir, 'UPPER.EPS');
      const upperPdfPath = join(dir, 'UPPER.PDF');
      const pdfAiPath = join(dir, 'vector.ai');
      const legacyAiPath = join(dir, 'legacy.ai');
      await writeFile(upperEpsPath, '%!PS-Adobe-3.0 EPSF-3.0');
      await writeFile(upperPdfPath, rgbPdf);
      await writeFile(pdfAiPath, rgbPdf);
      await writeFile(legacyAiPath, '%!PS-Adobe-3.0\n%%EOF\n');
      await expect(inspectArtworkFileRgb(upperPdfPath)).rejects.toThrow(ArtworkRgbError);
      await expect(inspectArtworkFileRgb(pdfAiPath)).rejects.toThrow(ArtworkRgbError);
      await expect(inspectArtworkFileRgb(legacyAiPath)).resolves.toBeUndefined();
      lastProbePath = undefined;
      mockConvertArtworkToProbePdf.mockImplementationOnce(async (_src: string, dst: string) => {
        lastProbePath = dst;
        await writeFile(dst, rgbPdf);
        throw new Error('gs crash after partial probe');
      });
      await expect(inspectArtworkFileRgb(upperEpsPath)).rejects.toThrow('gs crash after partial probe');
      expect(lastProbePath).toBeDefined();
      expect((await readdir(dirname(lastProbePath ?? ''))).some((f) => f === basename(lastProbePath ?? ''))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('findRgbInArtworkDocument와 inspectPdfFileRgb를 직접 검증한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    setRawContent(doc, page, '0 0 0 1 k 0 0 10 10 re f');
    await expect(findRgbInArtworkDocument(doc)).resolves.toEqual([]);

    // Wrap walkPdfDocument errors as ArtworkColorUndeterminedError
    const brokenDoc = await PDFDocument.create();
    brokenDoc.catalog.delete(PDFName.of('Pages'));
    await expect(findRgbInArtworkDocument(brokenDoc, join(tmpdir(), 'broken.pdf'))).rejects.toThrow(ArtworkColorUndeterminedError);
    await expect(findRgbInArtworkDocument(brokenDoc, join(tmpdir(), 'broken.pdf'))).rejects.toThrow('cannot inspect PDF content');

    const dir = await mkdtemp(join(tmpdir(), 'inspect-pdf-doc-'));
    try {
      const cleanPath = join(dir, 'clean.pdf');
      const rgbPath = join(dir, 'rgb.pdf');
      const badPath = join(dir, 'bad.pdf');
      const cleanPdf = await makePdf((d, p) => {
        setRawContent(d, p, '0 0 0 1 k 0 0 10 10 re f');
      });
      const rgbPdf = await makePdf((d, p) => {
        setRawContent(d, p, '1 0 0 rg 0 0 10 10 re f');
      });
      await writeFile(cleanPath, cleanPdf);
      await writeFile(rgbPath, rgbPdf);
      await writeFile(badPath, new Uint8Array([0x25, 0x50, 0x44, 0x46]));

      const loaded = await inspectPdfFileRgb(cleanPath);
      expect(loaded).toBeInstanceOf(PDFDocument);
      expect(loaded.getPageCount()).toBe(1);
      await expect(inspectPdfFileRgb(rgbPath)).rejects.toThrow(ArtworkRgbError);
      await expect(inspectPdfFileRgb(badPath)).rejects.toThrow(ArtworkColorUndeterminedError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('암호화된 PDF는 ArtworkColorUndeterminedError를 던진다', async () => {
    const encryptedBytes = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Standard /V 1 /R 2 /O (01234567890123456789012345678901) /U (01234567890123456789012345678901) /P -4 >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R >>\nstartxref\n250\n%%EOF',
      'latin1',
    );
    await expect(findRgbInArtworkFile(encryptedBytes, join(tmpdir(), 'encrypted.pdf'))).rejects.toThrow(ArtworkColorUndeterminedError);
  });
});
