import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  StandardFonts,
  cmyk,
  rgb,
} from 'pdf-lib';
import { pdfLibFontkit } from '../fontkit-adapter.js';
import { getIccProfileId } from '@publix/imaging';
import type { RuleViolation } from './rules.js';

const warnSpy = vi.hoisted(() => vi.fn());
vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: warnSpy,
      error: vi.fn(),
    }),
  };
});

import { lintPdfx4ArtworkDocument, lintPdfx4ArtworkFile } from './lint-pdf-doc.js';
import { buildMinimalPfb, buildMinimalTtf } from '../__test__/ttf-fixture.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = resolve(__dirname, '../../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT_BYTES = readFileSync(FONT_PATH);
const ICC_PATH = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc');
const ICC_BYTES = readFileSync(ICC_PATH);
const OUTPUT_INTENT_ID = getIccProfileId(ICC_BYTES);

const lintDoc = async (doc: PDFDocument): Promise<RuleViolation[]> => {
  const bytes = await doc.save({ useObjectStreams: false });
  return lintPdfx4ArtworkFile(bytes, { outputIntentProfileId: OUTPUT_INTENT_ID });
};

const setRawContent = (
  doc: PDFDocument,
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
  content: string,
): void => {
  const stream = doc.context.stream(Buffer.from(content, 'latin1'));
  page.node.set(PDFName.of('Contents'), doc.context.register(stream));
};

const getFirstFontKey = (page: Awaited<ReturnType<PDFDocument['addPage']>>): string | undefined => {
  const resources = page.node.Resources();
  const fonts = resources?.lookup(PDFName.of('Font'), PDFDict);
  if (!fonts) return undefined;
  return [...fonts.keys()][0]?.decodeText();
};

const getFontDict = (
  doc: PDFDocument,
  page: Awaited<ReturnType<PDFDocument['addPage']>>,
): PDFDict | undefined => {
  const resources = page.node.Resources();
  const fonts = resources?.lookup(PDFName.of('Font'), PDFDict);
  if (!fonts) return undefined;
  const firstKey = [...fonts.keys()][0];
  if (!firstKey) return undefined;
  const value = fonts.get(firstKey);
  if (value === undefined) return undefined;
  const resolved = doc.context.lookup(value);
  return resolved instanceof PDFDict ? resolved : undefined;
};

describe('lintPdfx4ArtworkFile — 스니펫 린트', () => {
  it('pdf-lib 표준 폰트(미임베드)는 R-FONT-EMBED 위반이다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Hello', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
    const violations = await lintDoc(doc);
    expect(violations.some((v) => v.ruleId === 'R-FONT-EMBED')).toBe(true);
  });

  it('rgb() 그리기는 R-OP-RGB 위반이고 cmyk()는 통과한다', async () => {
    const rgbDoc = await PDFDocument.create();
    const rgbPage = rgbDoc.addPage([100, 100]);
    rgbPage.drawRectangle({ x: 1, y: 1, width: 10, height: 10, color: rgb(1, 0, 0) });
    expect((await lintDoc(rgbDoc)).some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);

    const cmykDoc = await PDFDocument.create();
    const cmykPage = cmykDoc.addPage([100, 100]);
    cmykPage.drawRectangle({ x: 1, y: 1, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    await expect(lintDoc(cmykDoc)).resolves.toEqual([]);
  });

  it('임베드 폰트는 통과하고 pdf-lib 기본 서브셋 태그 없음은 R-FONT-NAME 위반이다', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(pdfLibFontkit);
    const page = doc.addPage([100, 100]);
    const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
    page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
    await expect(lintDoc(doc)).resolves.toEqual([]);

    const badDoc = await PDFDocument.create();
    badDoc.registerFontkit(pdfLibFontkit);
    const badPage = badDoc.addPage([100, 100]);
    const badFont = await badDoc.embedFont(FONT_BYTES, { subset: true });
    badPage.drawText('가', { x: 10, y: 10, font: badFont, size: 12, color: cmyk(0, 0, 0, 1) });
    expect((await lintDoc(badDoc)).some((v) => v.ruleId === 'R-FONT-NAME')).toBe(true);
  });

  it('인라인 이미지 /CS /RGB를 objectRef와 함께 감지한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    setRawContent(doc, page, 'BI /W 1 /H 1 /BPC 8 /CS /RGB ID \x00\x00\x00 EI');
    const violations = await lintDoc(doc);
    expect(violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-INLINE-IMAGE', objectRef: 'Pages/Kids[0]' },
    ]);
  });

  it('타일링 패턴 내부 rg를 objectRef와 함께 감지한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const patternStream = doc.context.stream(Buffer.from('1 0 0 rg 0 0 5 5 re f', 'latin1'), {
      Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 5, 5], XStep: 5, YStep: 5, Resources: {},
    });
    const patternRef = doc.context.register(patternStream);
    page.node.set(PDFName.of('Resources'), doc.context.obj({ Pattern: { P1: patternRef } }));
    setRawContent(doc, page, '/Pattern cs /P1 scn 0 0 10 10 re f');
    const violations = await lintDoc(doc);
    expect(violations.some((v) => v.ruleId === 'R-OP-RGB' && v.objectRef?.includes('Pattern/P1'))).toBe(true);
  });

  it('Type3 CharProcs 내부 rg를 objectRef와 함께 감지한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const procRef = ctx.register(ctx.stream(Buffer.from('1 0 0 rg', 'latin1')));
    const charProcs = PDFDict.withContext(ctx);
    charProcs.set(PDFName.of('a'), procRef);
    const differences = PDFArray.withContext(ctx);
    differences.push(PDFNumber.of(97));
    differences.push(PDFName.of('a'));
    const enc = PDFDict.withContext(ctx);
    enc.set(PDFName.of('Type'), PDFName.of('Encoding'));
    enc.set(PDFName.of('Differences'), differences);
    const fontDict = PDFDict.withContext(ctx);
    fontDict.set(PDFName.of('Type'), PDFName.of('Font'));
    fontDict.set(PDFName.of('Subtype'), PDFName.of('Type3'));
    fontDict.set(PDFName.of('FontBBox'), ctx.obj([0, 0, 100, 100]));
    fontDict.set(PDFName.of('FontMatrix'), ctx.obj([0.001, 0, 0, 0.001, 0, 0]));
    fontDict.set(PDFName.of('CharProcs'), charProcs);
    fontDict.set(PDFName.of('Encoding'), enc);
    fontDict.set(PDFName.of('FirstChar'), PDFNumber.of(97));
    fontDict.set(PDFName.of('LastChar'), PDFNumber.of(97));
    fontDict.set(PDFName.of('Widths'), ctx.obj([500]));
    fontDict.set(PDFName.of('Resources'), PDFDict.withContext(ctx));
    page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: ctx.register(fontDict) } }));
    setRawContent(doc, page, 'BT /F1 12 Tf 0 0 Td (a) Tj ET');
    const violations = await lintDoc(doc);
    expect(violations.some((v) => v.ruleId === 'R-OP-RGB' && v.objectRef?.includes('CharProcs/a'))).toBe(true);
  });

  it('SMask 그룹 내부 rg를 ExtGState 키가 포함된 objectRef와 함께 감지한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const gFormRef = ctx.register(ctx.stream(Buffer.from('1 0 0 rg', 'latin1'), {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Resources: {},
    }));
    const gsDict = ctx.obj({ SMask: { G: gFormRef } });
    page.node.set(PDFName.of('Resources'), ctx.obj({ ExtGState: { GS1: ctx.register(gsDict) } }));
    setRawContent(doc, page, 'q /GS1 gs Q');
    const violations = await lintDoc(doc);
    expect(violations.some((v) => v.ruleId === 'R-OP-RGB' && v.objectRef?.includes('ExtGState/GS1/SMask/G'))).toBe(true);
  });

  it('투명도 그룹 /CS /DeviceRGB를 objectRef와 함께 감지한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const groupDict = ctx.obj({ S: PDFName.of('Transparency'), CS: PDFName.of('DeviceRGB') });
    const formRef = ctx.register(ctx.stream(Buffer.from('0 0 0 1 k 0 0 1 1 re f', 'latin1'), {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10], Group: groupDict, Resources: {},
    }));
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { F1: formRef } }));
    setRawContent(doc, page, '/F1 Do');
    const violations = await lintDoc(doc);
    expect(violations.some((v) => v.ruleId === 'R-CS-DEVICE' && v.objectRef?.includes('XObject/F1/Group/CS'))).toBe(true);
  });

  it('DeviceN은 convert-to-process 모드에서 R-CS-SPOT 위반이다', async () => {
    const devNDoc = await PDFDocument.create();
    const devNPage = devNDoc.addPage([100, 100]);
    const dctx = devNDoc.context;
    const dnArr = dctx.obj([
      PDFName.of('DeviceN'),
      [PDFName.of('Cyan'), PDFName.of('Spot1')],
      PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0, 0, 1], N: 1 },
    ]);
    devNPage.node.set(PDFName.of('Resources'), dctx.obj({ ColorSpace: { DN: dnArr } }));
    expect((await lintDoc(devNDoc)).some((v) => v.ruleId === 'R-CS-SPOT')).toBe(true);
  });

  it('4색 ICCBased가 OutputIntent와 같으면 R-CS-ICC-IDENT 위반이다', async () => {
    const iccDoc = await PDFDocument.create();
    const iccPage = iccDoc.addPage([100, 100]);
    const iccRef = iccDoc.context.register(iccDoc.context.flateStream(ICC_BYTES, { N: 4 }));
    iccPage.node.set(PDFName.of('Resources'), iccDoc.context.obj({ ColorSpace: { ICC4: [PDFName.of('ICCBased'), iccRef] } }));
    const iccId = getIccProfileId(ICC_BYTES);
    const iccViolations = await lintPdfx4ArtworkFile(await iccDoc.save({ useObjectStreams: false }), { outputIntentProfileId: iccId });
    expect(iccViolations.some((v) => v.ruleId === 'R-CS-ICC-IDENT')).toBe(true);
  });

  it('firstPageOnly는 2페이지의 RGB 및 >127바이트 이름을 무시하고 1페이지 >127바이트 이름은 바이트 수와 함께 보고한다 (M9)', async () => {
    const twoPage = await PDFDocument.create();
    const p1 = twoPage.addPage([100, 100]);
    const p2 = twoPage.addPage([100, 100]);
    p1.drawRectangle({ x: 1, y: 1, width: 5, height: 5, color: cmyk(0, 0, 0, 1) });
    p2.drawRectangle({ x: 1, y: 1, width: 5, height: 5, color: rgb(1, 0, 0) });
    p2.node.set(PDFName.of('Resources'), twoPage.context.obj({ ColorSpace: { ['P'.repeat(128)]: PDFName.of('DeviceCMYK') } }));
    await expect(lintDoc(twoPage)).resolves.toEqual([]);

    const longNameDoc = await PDFDocument.create();
    const longNamePage = longNameDoc.addPage([100, 100]);
    longNamePage.node.set(PDFName.of('Resources'), longNameDoc.context.obj({ ColorSpace: { ['N'.repeat(128)]: PDFName.of('DeviceCMYK') } }));
    const violations = await lintDoc(longNameDoc);
    expect(violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.message.includes('128 bytes'))).toBe(true);
  });

  it('PDFHexString은 바이트로 유지되고 skipCatalogActions는 OpenAction을 건너뛴다', async () => {
    const actionDoc = await PDFDocument.create();
    const actionPage = actionDoc.addPage([100, 100]);
    actionPage.node.set(PDFName.of('Resources'), actionDoc.context.obj({
      ColorSpace: {
        HexIdx: [PDFName.of('Indexed'), PDFName.of('DeviceCMYK'), 0, PDFHexString.of('000000ff')],
      },
    }));
    actionDoc.catalog.set(PDFName.of('OpenAction'), actionDoc.context.obj({ S: PDFName.of('GoTo') }));
    await expect(lintDoc(actionDoc)).resolves.toEqual([]);
  });

  it('저장되지 않은 PDFDocument의 flateStream도 직접 린트한다 (H5)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const flate = doc.context.flateStream(Buffer.from('1 0 0 rg 0 0 10 10 re f', 'latin1'));
    page.node.set(PDFName.of('Contents'), doc.context.register(flate));
    const violations = await lintPdfx4ArtworkDocument(doc, { outputIntentProfileId: OUTPUT_INTENT_ID });
    expect(violations.some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
  });

  it('암호화가 아닌 에러 메시지에 "encrypt"가 포함돼도 R-ENCRYPT로 매핑하지 않는다 (M10)', async () => {
    const readerMod = await import('../pdf-buffer-reader.js');
    const loadSpy = vi
      .spyOn(readerMod, 'createPdfBufferDocumentReader')
      .mockRejectedValueOnce(new Error('unexpected encrypt token in xref'));
    try {
      await expect(
        lintPdfx4ArtworkFile(new Uint8Array([1, 2, 3]), { outputIntentProfileId: OUTPUT_INTENT_ID }),
      ).rejects.toThrow('unexpected encrypt token');
    } finally {
      loadSpy.mockRestore();
    }
  });

  it('암호화된 PDF는 R-ENCRYPT 위반을 반환한다 (L1)', async () => {
    const body =
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Filter /Standard /V 1 /R 2 /O (01234567890123456789012345678901) /U (01234567890123456789012345678901) /P -4 >>\nendobj\n';
    const xrefOffset = Buffer.byteLength(body, 'latin1');
    const encryptedBytes = Buffer.from(
      `${body}xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`,
      'latin1',
    );
    const violations = await lintPdfx4ArtworkFile(encryptedBytes, { outputIntentProfileId: OUTPUT_INTENT_ID });
    expect(violations.map((v) => v.ruleId)).toEqual(['R-ENCRYPT']);
  });

  it('임베드 폰트로 CID 0 및 CIDToGIDMap GID 0·미지원 인코딩을 잡는다', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(pdfLibFontkit);
    const page = doc.addPage([100, 100]);
    const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
    page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
    await doc.flush();
    const fontDict = getFontDict(doc, page);
    const descendant = fontDict?.lookup(PDFName.of('DescendantFonts'), PDFArray)?.lookup(0, PDFDict);
    descendant?.set(PDFName.of('CIDToGIDMap'), doc.context.register(doc.context.stream(Buffer.alloc(512))));
    setRawContent(doc, page, `BT /${getFirstFontKey(page) ?? 'F1'} 12 Tf <0000> Tj <0001> Tj ET`);
    const violations = await lintDoc(doc);
    expect(violations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(2);

    const unsupportedDoc = await PDFDocument.create();
    unsupportedDoc.registerFontkit(pdfLibFontkit);
    const page2 = unsupportedDoc.addPage([100, 100]);
    const font2 = await unsupportedDoc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
    page2.drawText('가', { x: 10, y: 10, font: font2, size: 12, color: cmyk(0, 0, 0, 1) });
    await unsupportedDoc.flush();
    getFontDict(unsupportedDoc, page2)?.set(PDFName.of('Encoding'), PDFName.of('Custom-H'));
    setRawContent(unsupportedDoc, page2, `BT /${getFirstFontKey(page2) ?? 'F1'} 12 Tf <0001> Tj ET`);
    expect((await lintDoc(unsupportedDoc)).some((v) => v.ruleId === 'R-FONT-MAPPING')).toBe(true);
  });

  it('preserve 모드에서 Separation은 R-CS-SPOT을 만들지 않고 discouraged 이름은 logger.warn을 남긴다', async () => {
    warnSpy.mockClear();
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sepArray = ctx.obj([
      PDFName.of('Separation'),
      PDFName.of('Red'),
      PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0, 0, 1], N: 1 },
    ]);
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { Spot: sepArray } }));
    const bytes = await doc.save({ useObjectStreams: false });

    const preserve = await lintPdfx4ArtworkFile(bytes, { outputIntentProfileId: OUTPUT_INTENT_ID, spotColorPolicy: 'preserve' });
    expect(preserve.some((v) => v.ruleId === 'R-CS-SPOT')).toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      'PDF/X-4 spot colour warning',
      expect.objectContaining({ name: 'Red' }),
    );

    const convert = await lintPdfx4ArtworkFile(bytes, { outputIntentProfileId: OUTPUT_INTENT_ID });
    expect(convert.some((v) => v.ruleId === 'R-CS-SPOT')).toBe(true);
  });

  it('lintPdfx4ArtworkDocument detects cross-resource R-CS-SPOT-CONSISTENCY conflicts', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep1 = ctx.obj([
      PDFName.of('Separation'),
      PDFName.of('BrandSpot'),
      PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 1, 1, 0], N: 1 },
    ]);
    const sep2 = ctx.obj([
      PDFName.of('Separation'),
      PDFName.of('BrandSpot'),
      PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 0, 0, 0], N: 1 },
    ]);
    page.node.set(PDFName.of('Resources'), ctx.obj({
      ColorSpace: { S1: sep1, S2: sep2 },
    }));
    const violations = await lintPdfx4ArtworkDocument(doc, {
      outputIntentProfileId: OUTPUT_INTENT_ID,
      spotColorPolicy: 'preserve',
    });
    expect(violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
  });

  it('TJ / \' / " 연산자의 실제 코드와 단순 폰트 Differences·maxp.numGlyphs 범위 초과를 end-to-end로 검증한다', async () => {
    // 1. TJ, ', " with CID 0 vs valid CID 1 on embedded CIDFontType2
    const doc = await PDFDocument.create();
    doc.registerFontkit(pdfLibFontkit);
    const page = doc.addPage([100, 100]);
    const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
    page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
    await doc.flush();
    const fontKey = getFirstFontKey(page) ?? 'F1';
    setRawContent(
      doc,
      page,
      `BT /${fontKey} 12 Tf [<0000> -20 <0001>] TJ <0000> ' 0 0 <0000> " ET`,
    );
    const textViolations = await lintDoc(doc);
    expect(textViolations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(3);

    // 2. Simple Type1 font with /Differences mapping code 65 -> /.notdef and 66 -> /B
    const diffDoc = await PDFDocument.create();
    const diffPage = diffDoc.addPage([100, 100]);
    const dctx = diffDoc.context;
    const ffRef = dctx.register(dctx.stream(buildMinimalPfb()));
    const descRef = dctx.register(dctx.obj({
      Type: 'FontDescriptor', FontName: 'DiffFont', Flags: 32, FontFile: ffRef,
    }));
    const enc = dctx.obj({
      Type: 'Encoding',
      BaseEncoding: 'WinAnsiEncoding',
      Differences: [65, PDFName.of('.notdef'), PDFName.of('B')],
    });
    const t1Ref = dctx.register(dctx.obj({
      Type: 'Font', Subtype: 'Type1', BaseFont: 'DiffFont', Encoding: enc, FontDescriptor: descRef,
    }));
    diffPage.node.set(PDFName.of('Resources'), dctx.obj({ Font: { F1: t1Ref } }));
    setRawContent(diffDoc, diffPage, "BT /F1 12 Tf [(A)] TJ (B) ' 0 0 (A) \" ET");
    const diffViolations = await lintDoc(diffDoc);
    expect(diffViolations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(2);

    // 3. maxp.numGlyphs out-of-range check on CIDFontType2 FontFile2
    const maxpDoc = await PDFDocument.create();
    const maxpPage = maxpDoc.addPage([100, 100]);
    const mctx = maxpDoc.context;
    const ttf = Buffer.from(buildMinimalTtf({ numGlyphs: 5 }));
    const ff2Ref = mctx.register(mctx.flateStream(ttf));
    const cidDescRef = mctx.register(mctx.obj({
      Type: 'FontDescriptor', FontName: 'BCDEFG+TinyTT', Flags: 4, FontFile2: ff2Ref,
    }));
    const cidFontRef = mctx.register(mctx.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'BCDEFG+TinyTT',
      CIDToGIDMap: 'Identity', FontDescriptor: cidDescRef,
    }));
    const type0Ref = mctx.register(mctx.obj({
      Type: 'Font', Subtype: 'Type0', BaseFont: 'BCDEFG+TinyTT',
      Encoding: 'Identity-H', DescendantFonts: [cidFontRef],
    }));
    maxpPage.node.set(PDFName.of('Resources'), mctx.obj({ Font: { F1: type0Ref } }));
    setRawContent(maxpDoc, maxpPage, 'BT /F1 12 Tf <0004> Tj <0005> Tj ET');
    const maxpViolations = await lintDoc(maxpDoc);
    expect(maxpViolations.filter((v) => v.ruleId === 'R-NOTDEF')).toHaveLength(1);
    expect(maxpViolations[0]?.message).toContain('numGlyphs 5');
  });

  it('lintPdfx4ArtworkDocument는 preserve 모드에서 DeviceN /Colorants 충돌을 R-CS-SPOT-CONSISTENCY로 보고한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const sep = ctx.obj([
      PDFName.of('Separation'), PDFName.of('Brand'), PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 0, 0, 0], N: 1 },
    ]);
    const dn = ctx.obj([
      PDFName.of('DeviceN'), [PDFName.of('Brand')], PDFName.of('DeviceCMYK'),
      { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 1, 0, 0], N: 1 },
      {
        Colorants: {
          Brand: [
            PDFName.of('Separation'), PDFName.of('Brand'), PDFName.of('DeviceGray'),
            { FunctionType: 2, Domain: [0, 1], C0: [0], C1: [1], N: 1 },
          ],
        },
      },
    ]);
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { Sep1: sep, Dn1: dn } }));
    const violations = await lintPdfx4ArtworkDocument(doc, {
      outputIntentProfileId: OUTPUT_INTENT_ID,
      spotColorPolicy: 'preserve',
    });
    expect(violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
  });

  it('WU-05: 압축된 개체 레벨 /Metadata 스트림을 V-XMP로 보고한다', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
    const metadataRef = doc.context.register(
      doc.context.flateStream(Buffer.from('<x:xmpmeta/>', 'latin1'), { Type: 'Metadata', Subtype: 'XML' }),
    );
    const imageRef = doc.context.register(doc.context.flateStream(Buffer.from([0, 0, 0, 255]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceCMYK',
      Metadata: metadataRef,
    }));
    const resources = page.node.lookup(PDFName.of('Resources'), PDFDict) ?? PDFDict.withContext(doc.context);
    resources.set(PDFName.of('XObject'), doc.context.obj({ Im1: imageRef }));
    page.node.set(PDFName.of('Resources'), resources);
    const violations = await lintDoc(doc);
    expect(violations.some(
      (v) => v.ruleId === 'V-XMP'
        && v.objectRef === 'Pages/Kids[0]/Resources/XObject/Im1/Metadata'
        && v.message.includes('/Filter'),
    )).toBe(true);
  });
});
