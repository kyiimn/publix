import { describe, expect, it } from 'vitest';
import {
  MAX_PAGE_CONTENTS_BYTES,
  collectPdfPages,
  walkPdfDocument,
  type PdfNodeReader,
} from './pdf-resource-walker.js';
import type { RuleNode } from './pdfx4/rules.js';
import { makeMinimalIcc } from './__test__/icc-fixture.js';
import { buildMinimalCff, buildMinimalPfb, buildMinimalTtf } from './__test__/ttf-fixture.js';

const ISO_COATED_BYTES = makeMinimalIcc('prtr', 'CMYK');

const name = (value: string): RuleNode => ({ kind: 'name', value });
const num = (value: number): RuleNode => ({ kind: 'number', value });
const dict = (entries: Record<string, RuleNode>): RuleNode => ({ kind: 'dict', entries: new Map(Object.entries(entries)) });
const arr = (items: RuleNode[]): RuleNode => ({ kind: 'array', items });
const ref = (id: string): RuleNode => ({ kind: 'ref', id });
const str = (bytes: Buffer): RuleNode => ({ kind: 'string', bytes });
const stream = (entries: Record<string, RuleNode>, decodedBytes?: Buffer): Extract<RuleNode, { kind: 'stream' }> => ({
  kind: 'stream',
  entries: new Map(Object.entries(entries)),
  ...(decodedBytes !== undefined && { decodedBytes }),
});

const buildMinimalSymbolicTtf = (): Buffer =>
  Buffer.from(buildMinimalTtf({ cmapRecords: [{ platformId: 3, encodingId: 0 }], numGlyphs: 2 }));

type ObjectStore = Map<string, RuleNode>;

const makeReader = (objects: ObjectStore): PdfNodeReader => ({
  resolve: async (node) => {
    if (node.kind !== 'ref') return node;
    const target = objects.get(node.id);
    if (target === undefined) return { kind: 'null', danglingRef: true };
    return target;
  },
  decodeStream: async (node) => {
    if (node.kind !== 'stream') throw new Error('not a stream');
    return node.decodedBytes ?? Buffer.alloc(0);
  },
});

/** Builds a page tree where the first page uses `resources`. */
const buildDocument = (
  objects: ObjectStore,
  pages: Array<{ entries: Record<string, RuleNode>; resources?: RuleNode }>,
): RuleNode => {
  const pageRefs: RuleNode[] = [];
  pages.forEach((page, i) => {
    const pageNum = 10 + i;
    objects.set(`${pageNum} 0 R`, dict(page.entries));
    pageRefs.push(ref(`${pageNum} 0 R`));
  });
  const pagesDict = dict({
    Type: name('Pages'),
    Kids: arr(pageRefs),
    Count: num(pageRefs.length),
    ...(pages[0]?.resources !== undefined && { Resources: pages[0].resources }),
  });
  objects.set('2 0 R', pagesDict);
  return dict({
    Type: name('Catalog'),
    Pages: ref('2 0 R'),
  });
};

describe('pdf-resource-walker — collectPdfPages', () => {
  it('Pages가 없는 카탈로그는 실패한다', async () => {
    const reader = makeReader(new Map());
    await expect(collectPdfPages(reader, dict({ Type: name('Catalog') }))).rejects.toThrow();
  });

  it('Kids 배열의 페이지를 문서 순서대로 수집하고 상속 항목을 병합한다', async () => {
    const objects: ObjectStore = new Map();
    const inheritedResources = dict({ ColorSpace: dict({}) });
    const pagesDict = dict({
      Type: name('Pages'),
      Kids: arr([ref('3 0 R'), ref('4 0 R')]),
      Count: num(2),
      Resources: inheritedResources,
    });
    objects.set('2 0 R', pagesDict);
    objects.set('3 0 R', dict({ Type: name('Page'), MediaBox: arr([num(0), num(0), num(10), num(10)]) }));
    objects.set('4 0 R', dict({ Type: name('Page') }));
    const reader = makeReader(objects);
    const pages = await collectPdfPages(reader, dict({ Type: name('Catalog'), Pages: ref('2 0 R') }));
    expect(pages.length).toBe(2);
    expect(pages[0]?.location).toBe('Pages/Kids[0]');
    expect(pages[0]?.effectiveEntries.has('Resources')).toBe(true);
    expect(pages[1]?.location).toBe('Pages/Kids[1]');
  });

  it('순환 /Kids 트리와 중복 페이지 참조를 명시적 오류로 거부한다', async () => {
    const cycleObjects: ObjectStore = new Map();
    cycleObjects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('3 0 R')]), Count: num(1) }));
    cycleObjects.set('3 0 R', dict({ Type: name('Pages'), Kids: arr([ref('2 0 R')]), Count: num(1) }));
    await expect(collectPdfPages(makeReader(cycleObjects), dict({ Type: name('Catalog'), Pages: ref('2 0 R') })))
      .rejects.toThrow('page tree cycle');

    const dupObjects: ObjectStore = new Map();
    dupObjects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('3 0 R'), ref('3 0 R')]), Count: num(2) }));
    dupObjects.set('3 0 R', dict({ Type: name('Page') }));
    await expect(collectPdfPages(makeReader(dupObjects), dict({ Type: name('Catalog'), Pages: ref('2 0 R') })))
      .rejects.toThrow('Duplicate page reference');
  });
});

describe('pdf-resource-walker — resolveColorSpaceValue', () => {
  const withPage = (resources: RuleNode): { objects: ObjectStore; catalog: RuleNode; reader: PdfNodeReader } => {
    const objects: ObjectStore = new Map();
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    return { objects, catalog, reader: makeReader(objects) };
  };

  it('장치·Cal·Lab·Pattern 색공간을 해석하고 bare CalRGB/CalGray/Lab 이름은 거부한다', async () => {
    const resources = dict({
      ColorSpace: dict({
        CS1: name('DeviceCMYK'),
        CS2: name('DefaultRGB'),
        CS3: arr([name('CalRGB'), dict({ WhitePoint: arr([num(0.9505), num(1), num(1.089)]) })]),
        CS4: arr([name('Lab'), dict({ WhitePoint: arr([num(0.9505), num(1), num(1.089)]) })]),
        CS5: name('Pattern'),
        BareCalRgb: name('CalRGB'),
        BareCalGray: name('CalGray'),
        BareLab: name('Lab'),
      }),
    });
    const { catalog, reader } = withPage(resources);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.filter((v) => v.ruleId === 'R-CS-DEVICE').map((v) => v.objectRef)).toEqual([
      'Pages/Kids[0]/Resources/ColorSpace/CS2',
    ]);
    expect(result.violations.filter((v) => v.ruleId === 'R-CS-UNKNOWN').map((v) => v.objectRef)).toEqual([
      'Pages/Kids[0]/Resources/ColorSpace/BareCalRgb',
      'Pages/Kids[0]/Resources/ColorSpace/BareCalGray',
      'Pages/Kids[0]/Resources/ColorSpace/BareLab',
    ]);
  });

  it('해석 불가능한 색공간 이름/노드를 unknown으로 처리한다', async () => {
    const resources = dict({
      ColorSpace: dict({
        Missing: name('NotRegistered'),
        BadKind: num(1),
      }),
    });
    const { catalog, reader } = withPage(resources);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-CS-UNKNOWN', objectRef: 'Pages/Kids[0]/Resources/ColorSpace/Missing' },
      { ruleId: 'R-CS-UNKNOWN', objectRef: 'Pages/Kids[0]/Resources/ColorSpace/BadKind' },
    ]);
  });

  it('ICCBased: 유효 프로파일·/N 불일치·지원 안 되는 데이터 색공간을 처리한다', async () => {
    const cmykIcc = stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK'));
    const rgbIcc = stream({ N: num(3) }, makeMinimalIcc('mntr', 'RGB '));
    const mismatch = stream({ N: num(3) }, makeMinimalIcc('prtr', 'CMYK'));
    const yccIcc = stream({ N: num(3) }, makeMinimalIcc('spac', 'YCC '));
    const resources = dict({
      ColorSpace: dict({
        Cmyk: arr([name('ICCBased'), ref('20 0 R')]),
        Rgb: arr([name('ICCBased'), ref('21 0 R')]),
        Mismatch: arr([name('ICCBased'), ref('22 0 R')]),
        Ycc: arr([name('ICCBased'), ref('23 0 R')]),
      }),
    });
    const { objects, catalog, reader } = withPage(resources);
    objects.set('20 0 R', cmykIcc);
    objects.set('21 0 R', rgbIcc);
    objects.set('22 0 R', mismatch);
    objects.set('23 0 R', yccIcc);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-CS-UNKNOWN', objectRef: 'Pages/Kids[0]/Resources/ColorSpace/Mismatch' },
      { ruleId: 'R-CS-UNKNOWN', objectRef: 'Pages/Kids[0]/Resources/ColorSpace/Ycc' },
    ]);
  });

  it('Indexed·Pattern·CalRGB/CalGray/Lab 배열 색공간을 해석한다', async () => {
    const resources = dict({
      ColorSpace: dict({
        Idx: arr([name('Indexed'), name('DeviceRGB'), num(1), { kind: 'string', bytes: Buffer.from([0, 0, 0, 255, 255, 255]) }]),
        Pat: arr([name('Pattern'), name('DeviceCMYK')]),
        PatNoBase: arr([name('Pattern')]),
        CalGrayArr: arr([name('CalGray'), dict({ WhitePoint: arr([num(0.9505), num(1), num(1.089)]) })]),
        LabArr: arr([name('Lab'), dict({ WhitePoint: arr([num(0.9505), num(1), num(1.089)]) })]),
      }),
    });
    const { catalog, reader } = withPage(resources);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-CS-DEVICE', objectRef: 'Pages/Kids[0]/Resources/ColorSpace/Idx' },
    ]);
  });

  it('C4: DeviceN /Attributes /Colorants 내부 RGB를 artwork 모드에서 탐지한다', async () => {
    const resources = dict({
      ColorSpace: dict({
        DN: arr([
          name('DeviceN'),
          arr([name('Cyan'), name('SpotRgb')]),
          name('DeviceCMYK'),
          dict({ FunctionType: num(2) }),
          dict({
            Colorants: dict({
              SpotRgb: arr([name('Separation'), name('SpotRgb'), name('DeviceRGB'), dict({ FunctionType: num(2) })]),
            }),
          }),
        ]),
      }),
    });
    const { catalog, reader } = withPage(resources);
    const result = await walkPdfDocument(catalog, reader, { mode: 'artwork' });
    expect(result.rgbFindings).toHaveLength(1);
    expect(result.rgbFindings[0]?.location).toContain('Attributes/Colorants/SpotRgb');
    expect(result.rgbFindings[0]?.colorSpace).toContain('DeviceRGB');
  });

  it('Separation/DeviceN: 누락 조각과 잘못된 이름 배열을 unknown으로 처리한다', async () => {
    const resources = dict({
      ColorSpace: dict({
        SepNoName: arr([name('Separation')]),
        SepNoTint: arr([name('Separation'), name('S1'), name('DeviceCMYK')]),
        DevNNoNames: arr([name('DeviceN')]),
        DevNBadName: arr([name('DeviceN'), arr([num(1)]), name('DeviceCMYK'), name('Identity')]),
        DevNNoTint: arr([name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK')]),
      }),
    });
    const { catalog, reader } = withPage(resources);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.filter((v) => v.ruleId === 'R-CS-UNKNOWN')).toHaveLength(5);
  });
});

describe('pdf-resource-walker — fonts·C1·C3·H1·H7', () => {
  it('Type0 CIDFontType0는 FontFile3만 허용하고 FontFile2 불일치/손상 스트림을 거부한다 (C3)', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({ Font: dict({ Good: ref('30 0 R'), BadSubtype: ref('40 0 R') }) });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    objects.set('30 0 R', dict({
      Type: name('Font'), Subtype: name('Type0'), BaseFont: name('ABCDEF+X'), Encoding: name('Identity-H'),
      DescendantFonts: arr([ref('33 0 R')]),
    }));
    objects.set('33 0 R', dict({ Subtype: name('CIDFontType0'), BaseFont: name('ABCDEF+X'), FontDescriptor: ref('34 0 R') }));
    objects.set('34 0 R', dict({ Flags: num(4), FontName: name('ABCDEF+X'), FontFile3: ref('37 0 R') }));
    objects.set('37 0 R', stream({ Subtype: name('CIDFontType0C'), Length: num(buildMinimalCff().byteLength) }, buildMinimalCff()));

    objects.set('40 0 R', dict({
      Type: name('Font'), Subtype: name('Type0'), BaseFont: name('GHIJKL+Y'), Encoding: name('Identity-H'),
      DescendantFonts: arr([ref('43 0 R')]),
    }));
    objects.set('43 0 R', dict({ Subtype: name('CIDFontType0'), BaseFont: name('GHIJKL+Y'), FontDescriptor: ref('44 0 R') }));
    objects.set('44 0 R', dict({ Flags: num(4), FontName: name('GHIJKL+Y'), FontFile2: ref('45 0 R') }));
    objects.set('45 0 R', stream({ Length: num(4) }, Buffer.from('wrong-key')));

    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations.filter((v) => v.objectRef?.includes('/Good'))).toEqual([]);
    expect(result.violations.filter((v) => v.ruleId === 'R-FONT-EMBED').map((v) => v.objectRef)).toEqual([
      'Pages/Kids[0]/Resources/Font/BadSubtype/DescendantFonts[0]/FontFile2',
      'Pages/Kids[0]/Resources/Font/BadSubtype',
    ]);
  });

  it('C3: 손상된 FontFile2 디코드 실패 시 embedded=false로 처리하고 R-FONT-EMBED를 보고한다', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({ Font: dict({ Corrupt: ref('30 0 R') }) });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    objects.set('30 0 R', dict({
      Type: name('Font'), Subtype: name('TrueType'), BaseFont: name('CorruptTT'),
      FontDescriptor: ref('31 0 R'),
    }));
    objects.set('31 0 R', dict({ Flags: num(4), FontFile2: ref('32 0 R') }));
    objects.set('32 0 R', stream({}, Buffer.from('bad')));
    const base = makeReader(objects);
    const reader: PdfNodeReader = {
      resolve: base.resolve,
      decodeStream: async () => { throw new Error('flate corrupt'); },
    };
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('flate corrupt'))).toBe(true);
  });

  it('단순 폰트의 Encoding dict·유효한 심볼릭 TrueType TTF를 통과시킨다', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({
      Font: dict({
        DiffF: ref('40 0 R'),
        SymF: ref('41 0 R'),
      }),
    });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    objects.set('40 0 R', dict({
      Type: name('Font'), Subtype: name('Type1'), BaseFont: name('Type1Font'),
      Encoding: dict({ BaseEncoding: name('StandardEncoding'), Differences: arr([num(65), name('A'), name('B'), num(70), name('C')]) }),
      FontDescriptor: ref('42 0 R'),
    }));
    objects.set('42 0 R', dict({ Flags: num(32), FontName: name('Type1Font'), FontFile: ref('43 0 R') }));
    objects.set('43 0 R', stream({}, buildMinimalPfb()));
    objects.set('41 0 R', dict({
      Type: name('Font'), Subtype: name('TrueType'), BaseFont: name('SymbolicTT'),
      FontDescriptor: ref('44 0 R'),
    }));
    objects.set('44 0 R', dict({ Flags: num(4), FontName: name('SymbolicTT'), FontFile2: ref('45 0 R') }));
    objects.set('45 0 R', stream({}, buildMinimalSymbolicTtf()));
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations).toEqual([]);
  });

  it('C1: Do 호출 지점의 OPM/op 및 q/Q 깊이를 Form XObject로 전파한다', async () => {
    const objects: ObjectStore = new Map();
    const icc4 = stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK'));
    objects.set('80 0 R', icc4);
    objects.set('81 0 R', dict({ OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: true }, OPM: num(1) }));
    const formContent = '/ICC4 cs 0 0 0 1 scn 0 0 1 1 re f';
    objects.set('82 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from(formContent, 'latin1')));
    const pageContent = 'q /GS1 gs /F1 Do Q';
    objects.set('83 0 R', stream({}, Buffer.from(pageContent, 'latin1')));

    const resources = dict({
      ColorSpace: dict({ ICC4: arr([name('ICCBased'), ref('80 0 R')]) }),
      ExtGState: dict({ GS1: ref('81 0 R') }),
      XObject: dict({ F1: ref('82 0 R') }),
    });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page'), Contents: ref('83 0 R') }, resources }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-CS-ICC-OPM', objectRef: 'Pages/Kids[0]/Resources/XObject/F1' },
    ]);
  });

  it('C1: Do 호출 지점의 q/Q 중첩 깊이를 Form XObject로 전파해 R-STRUCT-LIMIT를 잡는다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('84 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('q Q', 'latin1')));
    const pageContent = `${'q '.repeat(28)}/F1 Do${' Q'.repeat(28)}`;
    objects.set('85 0 R', stream({}, Buffer.from(pageContent, 'latin1')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('85 0 R') },
      resources: dict({ XObject: dict({ F1: ref('84 0 R') }) }),
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations.map((v) => ({ ruleId: v.ruleId, objectRef: v.objectRef }))).toEqual([
      { ruleId: 'R-STRUCT-LIMIT', objectRef: 'Pages/Kids[0]/Resources/XObject/F1' },
    ]);
  });

  it('H7: 다이아몬드 DAG Form XObject는 같은 (gstate, qDepth)에 대해 메모이제이션된다', async () => {
    const objects: ObjectStore = new Map();
    let decodeCount = 0;
    const leaf = stream({ Type: name('XObject'), Subtype: name('Form'), Resources: dict({}) }, Buffer.from('0 0 0 1 k', 'latin1'));
    const mid1 = stream({ Type: name('XObject'), Subtype: name('Form'), Resources: dict({ XObject: dict({ Leaf: ref('90 0 R') }) }) }, Buffer.from('/Leaf Do', 'latin1'));
    const mid2 = stream({ Type: name('XObject'), Subtype: name('Form'), Resources: dict({ XObject: dict({ Leaf: ref('90 0 R') }) }) }, Buffer.from('/Leaf Do', 'latin1'));
    const pageContent = stream({}, Buffer.from('/M1 Do /M2 Do', 'latin1'));
    objects.set('90 0 R', leaf);
    objects.set('91 0 R', mid1);
    objects.set('92 0 R', mid2);
    objects.set('93 0 R', pageContent);
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('93 0 R') },
      resources: dict({ XObject: dict({ M1: ref('91 0 R'), M2: ref('92 0 R') }) }),
    }]);
    const base = makeReader(objects);
    const countingReader: PdfNodeReader = {
      resolve: base.resolve,
      decodeStream: async (node) => {
        if (node === leaf) decodeCount++;
        return base.decodeStream(node);
      },
    };
    const result = await walkPdfDocument(catalog, countingReader, { mode: 'final' });
    expect(result.violations).toEqual([]);
    expect(decodeCount).toBe(1);
  });

  it('ExtGState OP→op 상속, 간접 Font/HT 참조, Page AA, ICCBased Alternate를 검증한다', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({
      ExtGState: dict({ GS1: ref('70 0 R') }),
      ColorSpace: dict({ CS1: arr([name('ICCBased'), ref('73 0 R')]) }),
    });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), AA: dict({ O: dict({ S: name('JavaScript'), JS: { kind: 'string', bytes: Buffer.from('1') } }) }) },
      resources,
    }]);
    objects.set('70 0 R', dict({
      OP: { kind: 'boolean', value: true },
      OPM: num(1),
      Font: arr([ref('71 0 R'), num(12)]),
      HT: ref('72 0 R'),
    }));
    objects.set('71 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('Helvetica') }));
    objects.set('72 0 R', dict({ HalftoneType: num(6) }));
    objects.set('73 0 R', stream({ N: num(4), Alternate: name('DeviceRGB') }, ISO_COATED_BYTES));
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations.some((v) => v.ruleId === 'R-ACTION')).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-HALFTONE')).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-CS-DEVICE')).toBe(true);
  });

  it('이미지 XObject·SMask·Group·셰이딩·패턴 타입2를 처리한다', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({
      XObject: dict({ Img: ref('50 0 R'), Form: ref('51 0 R') }),
      Shading: dict({ Sh1: ref('52 0 R') }),
      Pattern: dict({ Pat2: ref('53 0 R') }),
    });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    objects.set('50 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceCMYK'), Width: num(1), Height: num(1) }, Buffer.from('x', 'latin1')));
    objects.set('51 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('q Q', 'latin1')));
    objects.set('52 0 R', dict({ ShadingType: num(2), ColorSpace: name('DeviceCMYK') }));
    objects.set('53 0 R', dict({ Type: name('Pattern'), PatternType: num(2), Shading: ref('52 0 R') }));
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(result.violations).toEqual([]);
  });
});

describe('pdf-resource-walker — 페이지 콘텐츠·H1·아트워크 연산', () => {
  it('Contents 배열과 firstPageOnly 및 파싱/디코드 오류(H1)를 처리한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('60 0 R', stream({ Length: num(4) }, Buffer.from('0 g\n', 'latin1')));
    objects.set('61 0 R', stream({ Length: num(10) }, Buffer.from('1 0 0 rg\n', 'latin1')));
    objects.set('10 0 R', dict({ Type: name('Page'), Contents: ref('60 0 R') }));
    objects.set('11 0 R', dict({ Type: name('Page'), Contents: ref('61 0 R') }));
    objects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('10 0 R'), ref('11 0 R')]), Count: num(2) }));
    const catalog = dict({ Type: name('Catalog'), Pages: ref('2 0 R') });
    const reader = makeReader(objects);

    expect((await walkPdfDocument(catalog, reader, { mode: 'artwork' })).rgbFindings).toHaveLength(1);
    expect((await walkPdfDocument(catalog, reader, { mode: 'artwork', firstPageOnly: true })).rgbFindings).toEqual([]);

    // Decode failure in final mode reports R-OPERATOR, in artwork mode reports undetermined (H1)
    const throwingReader: PdfNodeReader = {
      resolve: reader.resolve,
      decodeStream: async () => { throw new Error('boom'); },
    };
    expect((await walkPdfDocument(catalog, throwingReader, { mode: 'artwork', firstPageOnly: true })).undetermined).toHaveLength(1);
    expect((await walkPdfDocument(catalog, throwingReader, { mode: 'final', firstPageOnly: true })).violations.some((v) => v.ruleId === 'R-OPERATOR')).toBe(true);
  });

  it('H1: dangling ref는 artwork 모드에서 undetermined, final 모드에서 위반을 보고한다', async () => {
    const objects: ObjectStore = new Map();
    const resources = dict({ XObject: dict({ Missing: ref('999 0 R') }) });
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') }, resources }]);
    const reader = makeReader(objects);
    const artwork = await walkPdfDocument(catalog, reader, { mode: 'artwork' });
    expect(artwork.undetermined.some((u) => u.reason.includes('dangling'))).toBe(true);
    const finalRes = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('dangling'))).toBe(true);
  });

  it('OpenAction/AA/Names/Outlines /A 액션을 R-ACTION으로 검사하고 skipCatalogActions로 건너뛴다', async () => {
    const objects: ObjectStore = new Map();
    const catalog = dict({
      Type: name('Catalog'),
      Pages: ref('2 0 R'),
      OpenAction: dict({ S: name('GoTo') }),
      AA: dict({}),
      Names: ref('50 0 R'),
      Outlines: ref('51 0 R'),
    });
    objects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([]), Count: num(0) }));
    objects.set('50 0 R', dict({ JavaScript: dict({}) }));
    objects.set('51 0 R', dict({ First: ref('52 0 R'), Last: ref('52 0 R') }));
    objects.set('52 0 R', dict({ Title: name('T'), A: dict({ S: name('GoTo') }) }));
    const reader = makeReader(objects);
    const result = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(result.violations.filter((v) => v.ruleId === 'R-ACTION')).toHaveLength(4);
    const skipped = await walkPdfDocument(catalog, reader, { mode: 'final', skipCatalogActions: true });
    expect(skipped.violations).toEqual([]);
  });

  it('artwork 모드에서 Do/sh/인라인 이미지 색공간을 중복 없이 보고한다 (L3)', async () => {
    const objects: ObjectStore = new Map();
    const c = stream({ Length: num(40) }, Buffer.from('0 0 0 1 k 0 0 1 1 re f /Img Do /Sh1 sh BI /W 1 /H 1 /CS /RGB ID \x00\x00\x00 EI', 'latin1'));
    objects.set('60 0 R', c);
    const resources = dict({
      XObject: dict({ Img: ref('61 0 R') }),
      Shading: dict({ Sh1: ref('62 0 R') }),
    });
    objects.set('61 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceRGB') }, Buffer.from('x', 'latin1')));
    objects.set('62 0 R', dict({ ShadingType: num(2), ColorSpace: name('DeviceRGB') }));
    objects.set('10 0 R', dict({ Type: name('Page'), Contents: ref('60 0 R'), Resources: resources }));
    objects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('10 0 R')]), Count: num(1) }));
    const catalog = dict({ Type: name('Catalog'), Pages: ref('2 0 R') });
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'artwork' });
    expect(result.rgbFindings).toHaveLength(3);
  });

  it('H2/H4/H6/H7/L4: 간접 참조·SMask/Mask xobject 규칙·Type3 미참조 Form·다중 gstate 캐싱·final Image ColorSpace 누락·AcroForm /XFA', async () => {
    // H2: indirect OP/op/OPM, indirect SMask /TR, indirect PatternType, indirect font fields
    const objects: ObjectStore = new Map();
    objects.set('100 0 R', { kind: 'boolean', value: true });
    objects.set('101 0 R', num(1));
    objects.set('102 0 R', name('CustomTR'));
    objects.set('103 0 R', dict({
      OP: ref('100 0 R'),
      op: ref('100 0 R'),
      OPM: ref('101 0 R'),
      SMask: dict({ TR: ref('102 0 R') }),
    }));
    objects.set('104 0 R', num(2));
    objects.set('105 0 R', dict({ ShadingType: num(2), ColorSpace: name('DeviceRGB') }));
    objects.set('106 0 R', stream({ Type: name('Pattern'), PatternType: ref('104 0 R'), Shading: ref('105 0 R') }, Buffer.alloc(0)));
    objects.set('107 0 R', name('Type1'));
    objects.set('108 0 R', name('ABCDEF+ClashFont'));
    objects.set('109 0 R', dict({ Type: name('Font'), Subtype: ref('107 0 R'), BaseFont: ref('108 0 R') }));
    objects.set('110 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('ABCDEF+ClashFont') }));
    // H4: Image /SMask with /OPI + non-DeviceGray CS, /Mask stream with /OPI, non-ImageMask Image omitting /ColorSpace
    objects.set('111 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceCMYK'), OPI: dict({}) }, Buffer.from('x')));
    objects.set('112 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), OPI: dict({}) }, Buffer.from('x')));
    objects.set('113 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceCMYK'), SMask: ref('111 0 R'), Mask: ref('112 0 R') }, Buffer.from('x')));
    objects.set('114 0 R', stream({ Type: name('XObject'), Subtype: name('Image') }, Buffer.from('x')));
    // H7: unreferenced Form with RGB inside Type3 font /Resources
    objects.set('115 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('1 0 0 rg', 'latin1')));
    objects.set('116 0 R', stream({}, Buffer.from('0 g', 'latin1')));
    objects.set('117 0 R', dict({
      Type: name('Font'),
      Subtype: name('Type3'),
      CharProcs: dict({ a: ref('116 0 R') }),
      Resources: dict({ XObject: dict({ UnrefForm: ref('115 0 R') }) }),
    }));
    const resources = dict({
      ExtGState: dict({ GS1: ref('103 0 R') }),
      Pattern: dict({ Pat: ref('106 0 R') }),
      Font: dict({ F1: ref('109 0 R'), F2: ref('110 0 R'), T3: ref('117 0 R') }),
      XObject: dict({ ImgWithMasks: ref('113 0 R'), NoCsImg: ref('114 0 R') }),
    });
    const catalog = dict({
      Type: name('Catalog'),
      Pages: ref('2 0 R'),
      AcroForm: dict({ XFA: name('xfa') }),
    });
    objects.set('10 0 R', dict({ Type: name('Page'), Resources: resources }));
    objects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('10 0 R')]), Count: num(1) }));
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(res.violations.some((v) => v.ruleId === 'R-EXTGSTATE' && v.message.includes('SMask /TR'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-CS-DEVICE' && v.objectRef?.includes('Pattern/Pat/Shading'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-FONT-NAME' && v.message.includes('duplicated'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.objectRef?.includes('SMask') && v.message.includes('OPI'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.objectRef?.includes('SMask/ColorSpace'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.objectRef?.includes('Mask') && v.message.includes('OPI'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-CS-UNKNOWN' && v.objectRef?.includes('NoCsImg'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-OP-RGB' && v.objectRef?.includes('UnrefForm'))).toBe(true);
    expect(res.violations.some((v) => v.ruleId === 'R-ACTION' && v.message.includes('XFA'))).toBe(true);

    // H6: multi-gstate Form invocation emits static resource violation only ONCE
    const cacheObjs: ObjectStore = new Map();
    const sharedFormRes = dict({ ColorSpace: dict({ BadRgb: name('DeviceRGB') }) });
    cacheObjs.set('200 0 R', stream({ Type: name('XObject'), Subtype: name('Form'), Resources: sharedFormRes }, Buffer.from('0 0 0 1 k', 'latin1')));
    cacheObjs.set('201 0 R', dict({ OP: { kind: 'boolean', value: true }, OPM: num(1) }));
    cacheObjs.set('202 0 R', stream({}, Buffer.from('/F1 Do q /GS1 gs /F1 Do Q', 'latin1')));
    const cacheCatalog = buildDocument(cacheObjs, [{
      entries: { Type: name('Page'), Contents: ref('202 0 R') },
      resources: dict({ XObject: dict({ F1: ref('200 0 R') }), ExtGState: dict({ GS1: ref('201 0 R') }) }),
    }]);
    const cacheRes = await walkPdfDocument(cacheCatalog, makeReader(cacheObjs), { mode: 'final' });
    expect(cacheRes.violations.filter((v) => v.ruleId === 'R-CS-DEVICE')).toHaveLength(1);
  });

  it('Outlines 형제 순환, SMask /G 그래픽 상태 격리, 비스트림 SMask, /Mask 속성, 간접 >127바이트 이름, 폰트 서브타입/이름 불일치를 검증한다', async () => {
    const objects: ObjectStore = new Map();
    const icc4 = stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK'));
    const longName = 'L'.repeat(128);
    objects.set('300 0 R', icc4);
    objects.set('301 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('/ICC4 cs 0 0 0 1 scn 0 0 1 1 re f', 'latin1')));
    objects.set('302 0 R', dict({
      OP: { kind: 'boolean', value: true },
      op: { kind: 'boolean', value: true },
      OPM: num(1),
      SMask: dict({ G: ref('301 0 R') }),
      HT: ref('303 0 R'),
    }));
    objects.set('303 0 R', dict({ HalftoneType: num(1), [longName]: num(1) }));
    objects.set('304 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      SMask: name('NotAStream'),
      Mask: ref('305 0 R'),
    }, Buffer.from('x')));
    objects.set('305 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceGray') }, Buffer.from('x')));
    objects.set('306 0 R', dict({
      Type: name('Font'),
      Subtype: name('Type0'),
      BaseFont: name('NonSubsetType0'),
      Encoding: name('Identity-H'),
      DescendantFonts: arr([ref('307 0 R'), ref('308 0 R')]),
    }));
    objects.set('307 0 R', dict({
      Subtype: name('CIDFontType0'),
      BaseFont: name('MismatchCid'),
      FontDescriptor: ref('309 0 R'),
    }));
    objects.set('308 0 R', dict({ Subtype: name('CIDFontType0'), BaseFont: name('Extra') }));
    objects.set('309 0 R', dict({ Flags: num(4), FontName: name('MismatchDesc'), FontFile3: ref('310 0 R') }));
    objects.set('310 0 R', stream({ Subtype: name('Type1C') }, buildMinimalCff()));
    objects.set('311 0 R', dict({ Colorants: dict({ [longName]: num(1) }) }));
    objects.set('312 0 R', dict({ FunctionType: num(2), [longName]: num(1) }));
    // Outlines sibling cycle: 321 -> 322 -> 321
    objects.set('320 0 R', dict({ First: ref('321 0 R'), Last: ref('322 0 R') }));
    objects.set('321 0 R', dict({ Title: name('A'), Next: ref('322 0 R') }));
    objects.set('322 0 R', dict({ Title: name('B'), Next: ref('321 0 R') }));

    const pageContent = 'q /GS1 gs /ICC4 cs 0 0 0 1 scn Q';
    objects.set('330 0 R', stream({}, Buffer.from(pageContent, 'latin1')));
    const resources = dict({
      ColorSpace: dict({
        ICC4: arr([name('ICCBased'), ref('300 0 R')]),
        DN: arr([name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), ref('312 0 R'), ref('311 0 R')]),
      }),
      ExtGState: dict({ GS1: ref('302 0 R') }),
      XObject: dict({ Img: ref('304 0 R') }),
      Font: dict({ BadType0: ref('306 0 R') }),
    });
    objects.set('10 0 R', dict({ Type: name('Page'), Contents: ref('330 0 R'), Resources: resources }));
    objects.set('2 0 R', dict({ Type: name('Pages'), Kids: arr([ref('10 0 R')]), Count: num(1) }));
    const catalog = dict({ Type: name('Catalog'), Pages: ref('2 0 R'), Outlines: ref('320 0 R') });

    const finalRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', spotColorPolicy: 'preserve' });
    // Outlines sibling cycle: 321 -> 322 -> 321
    expect(finalRes.violations.some((v) => v.ruleId === 'R-ACTION' && v.message.includes('Cyclic Outline'))).toBe(true);
    // SMask /G runs with independent initial gstate, so caller OP/op/OPM must NOT trigger R-CS-ICC-OPM inside /SMask/G.
    expect(finalRes.violations.some((v) => v.ruleId === 'R-CS-ICC-OPM' && v.objectRef?.includes('SMask/G'))).toBe(false);
    // Non-stream Image /SMask
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('SMask is not a stream'))).toBe(true);
    // Explicit /Mask stream missing /ImageMask true and /BitsPerComponent 1
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('/ImageMask true'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('/BitsPerComponent 1'))).toBe(true);
    // >127-byte names inside indirect /HT, /Attributes, /tintTransform
    expect(finalRes.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/HT'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/Attributes'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/tintTransform'))).toBe(true);
    // FontFile3 /Subtype mismatch, DescendantFonts length !== 1, non-subset FontName/CIDFont BaseFont mismatches
    expect(finalRes.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('exactly 1 entry'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('/FontFile3 /Subtype'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-FONT-NAME' && v.message.includes('CIDFont /BaseFont'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-FONT-NAME' && v.message.includes('FontDescriptor /FontName'))).toBe(true);

    // Artwork mode reports non-stream Image /SMask as undetermined.
    const artworkRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'artwork' });
    expect(artworkRes.undetermined.some((u) => u.reason.includes('SMask is not a stream'))).toBe(true);
  });

  it('ICCBased /Alternate(named Separation) 중복 방지, DeviceN 비dict /Attributes, 간접 Encoding, Form /Resources 생략, Shading /ColorSpace 누락, Image /Mask 비스트림, FontDescriptor 필수 항목 누락을 검증한다', async () => {
    // 1. ICCBased /Alternate referencing a named Separation + deduplication across two CS entries
    const iccObjs: ObjectStore = new Map();
    iccObjs.set('400 0 R', stream({ N: num(4), Alternate: name('NamedSpot') }, ISO_COATED_BYTES));
    const iccCatalog = buildDocument(iccObjs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          NamedSpot: arr([name('Separation'), name('NamedSpot'), name('DeviceRGB'), dict({ FunctionType: num(2) })]),
          Icc1: arr([name('ICCBased'), ref('400 0 R')]),
          Icc2: arr([name('ICCBased'), ref('400 0 R')]),
        }),
      }),
    }]);
    const iccArt = await walkPdfDocument(iccCatalog, makeReader(iccObjs), { mode: 'artwork' });
    // Reported once for NamedSpot and once for Icc1 (NOT duplicated for Icc2)
    expect(iccArt.rgbFindings).toHaveLength(2);
    expect(iccArt.rgbFindings.some((f) => f.location.endsWith('/Icc1'))).toBe(true);
    expect(iccArt.rgbFindings.some((f) => f.location.endsWith('/Icc2'))).toBe(false);

    // 2. DeviceN non-dict /Attributes and /Colorants in artwork mode record undetermined
    const dnObjs: ObjectStore = new Map();
    const dnCatalog = buildDocument(dnObjs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          BadAttr: arr([name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }), num(1)]),
          BadColorants: arr([name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }), dict({ Colorants: name('nope') })]),
        }),
      }),
    }]);
    const dnArt = await walkPdfDocument(dnCatalog, makeReader(dnObjs), { mode: 'artwork' });
    expect(dnArt.undetermined.some((u) => u.reason.includes('/Attributes must be a dictionary'))).toBe(true);
    expect(dnArt.undetermined.some((u) => u.reason.includes('/Colorants must be a dictionary'))).toBe(true);

    // 3. Indirect /BaseEncoding, /Differences, and /Differences[i] in simple font
    const encObjs: ObjectStore = new Map();
    encObjs.set('410 0 R', name('WinAnsiEncoding'));
    encObjs.set('411 0 R', num(65));
    encObjs.set('412 0 R', name('.notdef'));
    encObjs.set('413 0 R', arr([ref('411 0 R'), ref('412 0 R')]));
    encObjs.set('414 0 R', dict({ BaseEncoding: ref('410 0 R'), Differences: ref('413 0 R') }));
    encObjs.set('415 0 R', dict({ Flags: num(32), FontName: name('DiffInd'), FontFile: ref('416 0 R') }));
    encObjs.set('416 0 R', stream({}, buildMinimalPfb()));
    encObjs.set('417 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('DiffInd'), Encoding: ref('414 0 R'), FontDescriptor: ref('415 0 R') }));
    encObjs.set('418 0 R', stream({}, Buffer.from('BT /F1 12 Tf (A) Tj ET', 'latin1')));
    const encCatalog = buildDocument(encObjs, [{
      entries: { Type: name('Page'), Contents: ref('418 0 R') },
      resources: dict({ Font: dict({ F1: ref('417 0 R') }) }),
    }]);
    const encRes = await walkPdfDocument(encCatalog, makeReader(encObjs), { mode: 'final' });
    expect(encRes.violations.some((v) => v.ruleId === 'R-NOTDEF')).toBe(true);

    // 4. Form omitting /Resources does NOT prematurely execute parent unreferenced sibling Form with default gstate
    const formObjs: ObjectStore = new Map();
    const icc4 = stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK'));
    formObjs.set('420 0 R', icc4);
    formObjs.set('421 0 R', dict({ OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: true }, OPM: num(1) }));
    formObjs.set('422 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('0 g', 'latin1')));
    formObjs.set('423 0 R', stream({ Type: name('XObject'), Subtype: name('Form') }, Buffer.from('/ICC4 cs 0 0 0 1 scn 0 0 1 1 re f', 'latin1')));
    formObjs.set('424 0 R', stream({}, Buffer.from('/F1 Do /GS1 gs /F2 Do', 'latin1')));
    const formCatalog = buildDocument(formObjs, [{
      entries: { Type: name('Page'), Contents: ref('424 0 R') },
      resources: dict({
        ColorSpace: dict({ ICC4: arr([name('ICCBased'), ref('420 0 R')]) }),
        ExtGState: dict({ GS1: ref('421 0 R') }),
        XObject: dict({ F1: ref('422 0 R'), F2: ref('423 0 R') }),
      }),
    }]);
    const formRes = await walkPdfDocument(formCatalog, makeReader(formObjs), { mode: 'final' });
    expect(formRes.violations.some((v) => v.ruleId === 'R-CS-ICC-OPM' && v.objectRef?.includes('XObject/F2'))).toBe(true);

    // 5. Shading missing /ColorSpace, invalid Image /Mask (non-stream non-array), FontDescriptor missing /FontName & /Flags
    const miscObjs: ObjectStore = new Map();
    miscObjs.set('430 0 R', dict({ ShadingType: num(2) }));
    miscObjs.set('431 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceCMYK'), Mask: name('BadMask') }, Buffer.from('x')));
    miscObjs.set('432 0 R', dict({ FontFile: ref('433 0 R') }));
    miscObjs.set('433 0 R', stream({}, buildMinimalPfb()));
    miscObjs.set('434 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('NoMeta'), FontDescriptor: ref('432 0 R') }));
    const miscCatalog = buildDocument(miscObjs, [{
      entries: { Type: name('Page') },
      resources: dict({
        Shading: dict({ ShNoCs: ref('430 0 R') }),
        XObject: dict({ ImgBadMask: ref('431 0 R') }),
        Font: dict({ FNoMeta: ref('434 0 R') }),
      }),
    }]);
    const miscFinal = await walkPdfDocument(miscCatalog, makeReader(miscObjs), { mode: 'final' });
    expect(miscFinal.violations.some((v) => v.ruleId === 'R-CS-UNKNOWN' && v.message.includes('/ColorSpace'))).toBe(true);
    expect(miscFinal.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('/Mask must be a stream or array'))).toBe(true);
    expect(miscFinal.violations.some((v) => v.ruleId === 'R-FONT-NAME' && v.message.includes('missing required /FontName'))).toBe(true);
    expect(miscFinal.violations.some((v) => v.ruleId === 'R-FONT-ENCODING' && v.message.includes('missing required /Flags'))).toBe(true);
  });

  it('H1: 공유 ICCBased /Alternate가 서로 다른 Form 스코프의 /Alt를 매핑해도 Form 2 RGB/R-CS-DEVICE를 탐지한다', async () => {
    const objects: ObjectStore = new Map();
    // Shared ICCBased stream whose /Alternate is the resource name /Alt
    objects.set('500 0 R', stream({ N: num(4), Alternate: name('Alt') }, makeMinimalIcc('prtr', 'CMYK')));
    objects.set('501 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceCMYK'),
          SharedIcc: arr([name('ICCBased'), ref('500 0 R')]),
        }),
      }),
    }, Buffer.from('/SharedIcc cs 0 0 0 1 scn', 'latin1')));
    objects.set('502 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceRGB'),
          SharedIcc: arr([name('ICCBased'), ref('500 0 R')]),
        }),
      }),
    }, Buffer.from('/SharedIcc cs 0 0 0 1 scn', 'latin1')));
    objects.set('503 0 R', stream({}, Buffer.from('/F1 Do /F2 Do', 'latin1')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('503 0 R') },
      resources: dict({ XObject: dict({ F1: ref('501 0 R'), F2: ref('502 0 R') }) }),
    }]);

    const finalRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(finalRes.violations.some((v) => v.ruleId === 'R-CS-DEVICE' && v.objectRef?.includes('XObject/F2'))).toBe(true);

    const artRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'artwork' });
    expect(artRes.rgbFindings.some((f) => f.location.includes('XObject/F2'))).toBe(true);
  });

  it('H2: 서로 다른 스코프의 spot alternateSpace 이름 충돌을 잡고 동일 ICC 프로필 별칭은 허용한다', async () => {
    const tint = dict({ FunctionType: num(2), Domain: arr([num(0), num(1)]), C0: arr([num(0)]), C1: arr([num(1)]), N: num(1) });

    // 1. /Alt -> DeviceCMYK vs /Alt -> DeviceGray MUST fail R-CS-SPOT-CONSISTENCY
    const diffObjs: ObjectStore = new Map();
    diffObjs.set('510 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceCMYK'),
          Spot: arr([name('Separation'), name('Brand'), name('Alt'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    diffObjs.set('511 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceGray'),
          Spot: arr([name('Separation'), name('Brand'), name('Alt'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    diffObjs.set('512 0 R', stream({}, Buffer.from('/F1 Do /F2 Do', 'latin1')));
    const diffCatalog = buildDocument(diffObjs, [{
      entries: { Type: name('Page'), Contents: ref('512 0 R') },
      resources: dict({ XObject: dict({ F1: ref('510 0 R'), F2: ref('511 0 R') }) }),
    }]);
    const diffRes = await walkPdfDocument(diffCatalog, makeReader(diffObjs), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(diffRes.violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);

    // 2. /Alt -> ICC A vs /Alt -> ICC B MUST fail R-CS-SPOT-CONSISTENCY
    const diffIccObjs: ObjectStore = new Map();
    diffIccObjs.set('520 0 R', stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK')));
    diffIccObjs.set('521 0 R', stream({ N: num(3) }, makeMinimalIcc('spac', 'Lab ')));
    diffIccObjs.set('522 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: arr([name('ICCBased'), ref('520 0 R')]),
          Spot: arr([name('Separation'), name('Brand'), name('Alt'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    diffIccObjs.set('523 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: arr([name('ICCBased'), ref('521 0 R')]),
          Spot: arr([name('Separation'), name('Brand'), name('Alt'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    diffIccObjs.set('524 0 R', stream({}, Buffer.from('/F1 Do /F2 Do', 'latin1')));
    const diffIccCatalog = buildDocument(diffIccObjs, [{
      entries: { Type: name('Page'), Contents: ref('524 0 R') },
      resources: dict({ XObject: dict({ F1: ref('522 0 R'), F2: ref('523 0 R') }) }),
    }]);
    const diffIccRes = await walkPdfDocument(diffIccCatalog, makeReader(diffIccObjs), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(diffIccRes.violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);

    // 3. /Alt1 and /Alt2 pointing to identical ICC profile bytes MUST agree
    const sameIccObjs: ObjectStore = new Map();
    const iccBytes = makeMinimalIcc('prtr', 'CMYK');
    sameIccObjs.set('530 0 R', stream({ N: num(4), Filter: name('FlateDecode') }, iccBytes));
    sameIccObjs.set('531 0 R', stream({ N: num(4) }, Buffer.from(iccBytes)));
    sameIccObjs.set('532 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt1: arr([name('ICCBased'), ref('530 0 R')]),
          Spot: arr([name('Separation'), name('Brand'), name('Alt1'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    sameIccObjs.set('533 0 R', stream({
      Type: name('XObject'), Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt2: arr([name('ICCBased'), ref('531 0 R')]),
          Spot: arr([name('Separation'), name('Brand'), name('Alt2'), tint]),
        }),
      }),
    }, Buffer.from('0 g', 'latin1')));
    sameIccObjs.set('534 0 R', stream({}, Buffer.from('/F1 Do /F2 Do', 'latin1')));
    const sameIccCatalog = buildDocument(sameIccObjs, [{
      entries: { Type: name('Page'), Contents: ref('534 0 R') },
      resources: dict({ XObject: dict({ F1: ref('532 0 R'), F2: ref('533 0 R') }) }),
    }]);
    const sameIccRes = await walkPdfDocument(sameIccCatalog, makeReader(sameIccObjs), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(sameIccRes.violations.filter((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toEqual([]);
  });

  it('M2: artwork 모드에서 DeviceN /Attributes의 tintTransform 스트림을 디코드하지 않는다', async () => {
    const objects: ObjectStore = new Map();
    const tintStream = stream({ FunctionType: num(4) }, Buffer.from('{ dup }', 'latin1'));
    objects.set('540 0 R', tintStream);
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          DN: arr([
            name('DeviceN'),
            arr([name('Cyan'), name('Spot1')]),
            name('DeviceCMYK'),
            ref('540 0 R'),
            dict({
              Colorants: dict({
                Spot1: arr([name('Separation'), name('Spot1'), name('DeviceCMYK'), ref('540 0 R')]),
              }),
            }),
          ]),
        }),
      }),
    }]);
    const base = makeReader(objects);
    let tintDecodeCalls = 0;
    const reader: PdfNodeReader = {
      resolve: base.resolve,
      decodeStream: async (node) => {
        if (node === tintStream) {
          tintDecodeCalls += 1;
          throw new Error('should not decode tintTransform in artwork mode');
        }
        return base.decodeStream(node);
      },
    };
    const artRes = await walkPdfDocument(catalog, reader, { mode: 'artwork' });
    expect(tintDecodeCalls).toBe(0);
    expect(artRes.undetermined).toEqual([]);
    expect(artRes.rgbFindings).toEqual([]);
  });

  it('M3: Form이 자체 /Resources를 가져도 상속된 부모 Type3 폰트 호출은 호출자 gstate/qDepth를 유지한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('550 0 R', stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK')));
    objects.set('551 0 R', dict({ OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: true }, OPM: num(1) }));
    objects.set('552 0 R', stream({}, Buffer.from('0 0 1 1 re f', 'latin1')));
    objects.set('553 0 R', dict({
      Type: name('Font'),
      Subtype: name('Type3'),
      Encoding: dict({ BaseEncoding: name('WinAnsiEncoding'), Differences: arr([num(97), name('a')]) }),
      CharProcs: dict({ a: ref('552 0 R') }),
    }));
    // Form has its OWN /Resources (no Font subdict) and draws with the inherited Type3 font
    objects.set('554 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({ ColorSpace: dict({ FormCmyk: name('DeviceCMYK') }) }),
    }, Buffer.from('(a) Tj', 'latin1')));
    objects.set('555 0 R', stream({}, Buffer.from('q /GS1 gs /ICC4 cs /T3 12 Tf /F1 Do Q', 'latin1')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('555 0 R') },
      resources: dict({
        ColorSpace: dict({ ICC4: arr([name('ICCBased'), ref('550 0 R')]) }),
        ExtGState: dict({ GS1: ref('551 0 R') }),
        Font: dict({ T3: ref('553 0 R') }),
        XObject: dict({ F1: ref('554 0 R') }),
      }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(res.violations.some((v) => v.ruleId === 'R-CS-ICC-OPM' && v.objectRef?.includes('CharProcs/a'))).toBe(true);
  });

  it('M4: resolveDeref는 순환 간접 참조를 depth overflow와 구분해 보고한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('560 0 R', ref('561 0 R'));
    objects.set('561 0 R', ref('560 0 R'));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({ ColorSpace: dict({ Loop: ref('560 0 R') }) }),
    }]);
    const finalRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(finalRes.violations.some((v) => v.message.includes('cyclic PDF reference'))).toBe(true);
  });

  it('M7: Image /SMask와 /Mask 스트림이 /Subtype /Image가 아니면 final은 R-XOBJECT, artwork는 undetermined를 보고한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('570 0 R', stream({ Type: name('XObject'), Subtype: name('Form'), ColorSpace: name('DeviceGray') }, Buffer.from('x')));
    objects.set('571 0 R', stream({ Type: name('XObject'), Subtype: name('Form'), ImageMask: { kind: 'boolean', value: true }, BitsPerComponent: num(1) }, Buffer.from('x')));
    objects.set('572 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      SMask: ref('570 0 R'),
      Mask: ref('571 0 R'),
    }, Buffer.from('x')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({ XObject: dict({ Img: ref('572 0 R') }) }),
    }]);
    const finalRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('Image /SMask must have /Subtype /Image'))).toBe(true);
    expect(finalRes.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('Image /Mask stream must have /Subtype /Image'))).toBe(true);

    const artRes = await walkPdfDocument(catalog, makeReader(objects), { mode: 'artwork' });
    expect(artRes.undetermined.some((u) => u.reason.includes('Image /SMask must have /Subtype /Image'))).toBe(true);
    expect(artRes.undetermined.some((u) => u.reason.includes('Image /Mask stream must have /Subtype /Image'))).toBe(true);
  });

  it('H1 회귀: final 모드에서 공유 ICCBased /Alternate [/CalRGB]는 단독 CS와 Separation이 공유해도 R-CS-DEVICE를 보고한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('600 0 R', stream({
      N: num(4),
      Alternate: arr([name('CalRGB'), dict({ WhitePoint: arr([num(0.9505), num(1), num(1.089)]) })]),
    }, makeMinimalIcc('prtr', 'CMYK')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          StandaloneIcc: arr([name('ICCBased'), ref('600 0 R')]),
          Brand: arr([name('Separation'), name('Brand'), arr([name('ICCBased'), ref('600 0 R')]), dict({ FunctionType: num(2) })]),
        }),
      }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(res.violations.some((v) => v.ruleId === 'R-CS-DEVICE' && v.objectRef?.includes('/Brand'))).toBe(true);
  });

  it('M3 회귀: Separation [/ICCBased /Alternate /Alt]는 Form 간 서로 다른 /Alt 바인딩 시 R-CS-SPOT-CONSISTENCY를 보고한다', async () => {
    const objects: ObjectStore = new Map();
    const iccBytes = makeMinimalIcc('prtr', 'CMYK');
    objects.set('610 0 R', stream({ N: num(4), Alternate: name('Alt') }, iccBytes));
    objects.set('611 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceCMYK'),
          Brand: arr([name('Separation'), name('Brand'), arr([name('ICCBased'), ref('610 0 R')]), dict({ FunctionType: num(2) })]),
        }),
      }),
    }, Buffer.alloc(0)));
    objects.set('612 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({
        ColorSpace: dict({
          Alt: name('DeviceGray'),
          Brand: arr([name('Separation'), name('Brand'), arr([name('ICCBased'), ref('610 0 R')]), dict({ FunctionType: num(2) })]),
        }),
      }),
    }, Buffer.alloc(0)));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({ XObject: dict({ F1: ref('611 0 R'), F2: ref('612 0 R') }) }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(res.violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
  });

  it('M4 회귀: 인라인 Separation이 스코프별 /Alt를 참조해 상충하면 R-CS-SPOT-CONSISTENCY를 보고한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('620 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({ ColorSpace: dict({ Alt: name('DeviceCMYK') }) }),
    }, Buffer.from('BI /W 1 /H 1 /BPC 8 /CS [/Separation /Brand /Alt << /FunctionType 2 >>] ID \x00 EI', 'latin1')));
    objects.set('621 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Form'),
      Resources: dict({ ColorSpace: dict({ Alt: name('DeviceGray') }) }),
    }, Buffer.from('BI /W 1 /H 1 /BPC 8 /CS [/Separation /Brand /Alt << /FunctionType 2 >>] ID \x00 EI', 'latin1')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({ XObject: dict({ F1: ref('620 0 R'), F2: ref('621 0 R') }) }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(res.violations.some((v) => v.ruleId === 'R-CS-SPOT-CONSISTENCY')).toBe(true);
  });

  it('M5 회귀: 간접 /SMask·/Group·/Encoding·/Outlines·/Contents·/CharProcs 내부의 127바이트 초과 이름을 탐지한다', async () => {
    const tooLong = 'x'.repeat(128);
    const objects: ObjectStore = new Map();
    objects.set('630 0 R', dict({ [tooLong]: name('val') })); // SMask
    objects.set('631 0 R', dict({ Type: name('ExtGState'), SMask: ref('630 0 R') }));
    objects.set('632 0 R', dict({ S: name('Transparency'), [tooLong]: name('val') })); // Group
    objects.set('633 0 R', dict({ BaseEncoding: name('WinAnsiEncoding'), [tooLong]: name('val') })); // Encoding
    objects.set('634 0 R', dict({ Flags: num(32), FontName: name('FEnc'), FontFile: ref('635 0 R') }));
    objects.set('635 0 R', stream({}, buildMinimalPfb()));
    objects.set('636 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('FEnc'), Encoding: ref('633 0 R'), FontDescriptor: ref('634 0 R') }));
    objects.set('637 0 R', dict({ [tooLong]: stream({}, Buffer.from('')) })); // CharProcs
    objects.set('638 0 R', dict({ Type: name('Font'), Subtype: name('Type3'), CharProcs: ref('637 0 R') }));
    objects.set('639 0 R', stream({ [tooLong]: num(1) }, Buffer.alloc(0))); // Contents
    objects.set('640 0 R', dict({ First: ref('641 0 R') })); // Outlines
    objects.set('641 0 R', dict({ [tooLong]: name('val') })); // Outline item
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Group: ref('632 0 R'), Contents: ref('639 0 R') },
      resources: dict({
        ExtGState: dict({ GS1: ref('631 0 R') }),
        Font: dict({ F1: ref('636 0 R'), T3: ref('638 0 R') }),
      }),
    }]);
    if (catalog.kind === 'dict') catalog.entries.set('Outlines', ref('640 0 R'));
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    const limitRefs = res.violations.filter((v) => v.ruleId === 'R-STRUCT-LIMIT').map((v) => v.objectRef ?? '');
    expect(limitRefs.some((r) => r.includes('/SMask'))).toBe(true);
    expect(limitRefs.some((r) => r.includes('/Group'))).toBe(true);
    expect(limitRefs.some((r) => r.includes('/Encoding'))).toBe(true);
    expect(limitRefs.some((r) => r.includes('/CharProcs'))).toBe(true);
    expect(limitRefs.some((r) => r.includes('/Contents'))).toBe(true);
    expect(limitRefs.some((r) => r.includes('Outlines'))).toBe(true);
  });

  it('M6 회귀: Type3 폰트에서 OPM=1/op=true 상태로 글리프 a만 그릴 때 미사용 글리프 b의 ICC4는 R-CS-ICC-OPM 오탐을 내지 않는다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('650 0 R', stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK')));
    objects.set('651 0 R', dict({ OP: { kind: 'boolean', value: true }, op: { kind: 'boolean', value: true }, OPM: num(1) }));
    objects.set('652 0 R', stream({}, Buffer.from('0 0 0 1 k 0 0 1 1 re f', 'latin1'))); // glyph a (safe)
    objects.set('653 0 R', stream({}, Buffer.from('/ICC4 cs 0 0 1 1 re f', 'latin1'))); // glyph b (unused)
    objects.set('654 0 R', dict({
      Type: name('Font'),
      Subtype: name('Type3'),
      Encoding: dict({ BaseEncoding: name('WinAnsiEncoding'), Differences: arr([num(97), name('a'), name('b')]) }),
      CharProcs: dict({ a: ref('652 0 R'), b: ref('653 0 R') }),
    }));
    objects.set('655 0 R', stream({}, Buffer.from('q /GS1 gs /T3 12 Tf (a) Tj Q', 'latin1')));
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('655 0 R') },
      resources: dict({
        ColorSpace: dict({ ICC4: arr([name('ICCBased'), ref('650 0 R')]) }),
        ExtGState: dict({ GS1: ref('651 0 R') }),
        Font: dict({ T3: ref('654 0 R') }),
      }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(res.violations.filter((v) => v.ruleId === 'R-CS-ICC-OPM')).toEqual([]);
  });

  it('L1/L4 회귀: TrueType FontFile3 /OpenType 허용 및 비-name FontName/BaseFont R-FONT-NAME 보고', async () => {
    const objects: ObjectStore = new Map();
    const ttf = buildMinimalSymbolicTtf();
    objects.set('660 0 R', stream({ Subtype: name('OpenType') }, ttf));
    objects.set('661 0 R', dict({ Flags: num(4), FontName: name('OTFont'), FontFile3: ref('660 0 R') }));
    objects.set('662 0 R', dict({ Type: name('Font'), Subtype: name('TrueType'), BaseFont: name('OTFont'), FontDescriptor: ref('661 0 R') }));

    objects.set('663 0 R', stream({ Subtype: name('Type1C') }, buildMinimalCff()));
    objects.set('664 0 R', dict({ Flags: num(4), FontName: num(123), FontFile3: ref('663 0 R') }));
    objects.set('665 0 R', dict({ Type: name('Font'), Subtype: name('TrueType'), BaseFont: num(456), FontDescriptor: ref('664 0 R') }));

    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources: dict({ Font: dict({ GoodOT: ref('662 0 R'), BadOT: ref('665 0 R') }) }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    expect(res.violations.filter((v) => v.objectRef?.includes('/GoodOT'))).toEqual([]);
    expect(res.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.objectRef?.includes('/BadOT'))).toBe(true);
    expect(res.violations.filter((v) => v.ruleId === 'R-FONT-NAME' && v.objectRef?.includes('/BadOT')).length).toBeGreaterThanOrEqual(2);
  });

  it('Track 1 회귀: 간접 Separation >127B 이름, DeviceN /Process RGB, Type0 /ToUnicode·/Encoding, 중복 제거, 폰트 캐싱, 순환 Form/Outline, /Contents 예산, null 금지키', async () => {
    // 1. Indirect Separation with >127-byte name triggers R-STRUCT-LIMIT
    const indObjs: ObjectStore = new Map();
    const longSpot = 'S'.repeat(128);
    indObjs.set('700 0 R', arr([name('Separation'), name(longSpot), name('DeviceCMYK'), dict({ FunctionType: num(2) })]));
    const indCatalog = buildDocument(indObjs, [{
      entries: { Type: name('Page') },
      resources: dict({ ColorSpace: dict({ IndSep: ref('700 0 R') }) }),
    }]);
    const indRes = await walkPdfDocument(indCatalog, makeReader(indObjs), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(indRes.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/IndSep'))).toBe(true);

    // 2. Artwork mode: DeviceN /Attributes /Process /ColorSpace /DeviceRGB and malformed /Process
    const procObjs: ObjectStore = new Map();
    const procCatalog = buildDocument(procObjs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          DnProcRgb: arr([
            name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }),
            dict({ Process: dict({ ColorSpace: name('DeviceRGB') }) }),
          ]),
          DnProcBad: arr([
            name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }),
            dict({ Process: name('NotADict') }),
          ]),
          DnProcNoCs: arr([
            name('DeviceN'), arr([name('Cyan')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }),
            dict({ Process: dict({}) }),
          ]),
        }),
      }),
    }]);
    const procArt = await walkPdfDocument(procCatalog, makeReader(procObjs), { mode: 'artwork' });
    expect(procArt.rgbFindings.some((f) => f.location.includes('/Process/ColorSpace'))).toBe(true);
    expect(procArt.undetermined.some((u) => u.reason.includes('/Process must be a dictionary'))).toBe(true);
    expect(procArt.undetermined.some((u) => u.reason.includes('missing /ColorSpace'))).toBe(true);

    // 3. Type0 /ToUnicode and stream /Encoding run checkNodeNameLimits and runStreamRules
    const t0Objs: ObjectStore = new Map();
    const t0Long = 'T'.repeat(128);
    t0Objs.set('710 0 R', stream({ Filter: name('LZWDecode'), [t0Long]: num(1) }, Buffer.from('cmap')));
    t0Objs.set('711 0 R', stream({ Filter: name('LZWDecode'), [t0Long]: num(1) }, Buffer.from('enc')));
    t0Objs.set('712 0 R', stream({ Subtype: name('CIDFontType0C') }, buildMinimalCff()));
    t0Objs.set('713 0 R', dict({ Flags: num(4), FontName: name('ABCDEF+T0'), FontFile3: ref('712 0 R') }));
    t0Objs.set('714 0 R', dict({ Subtype: name('CIDFontType0'), BaseFont: name('ABCDEF+T0'), FontDescriptor: ref('713 0 R') }));
    t0Objs.set('715 0 R', dict({
      Type: name('Font'), Subtype: name('Type0'), BaseFont: name('ABCDEF+T0'),
      Encoding: ref('711 0 R'), ToUnicode: ref('710 0 R'), DescendantFonts: arr([ref('714 0 R')]),
    }));
    const t0Catalog = buildDocument(t0Objs, [{
      entries: { Type: name('Page') },
      resources: dict({ Font: dict({ F0: ref('715 0 R') }) }),
    }]);
    const t0Res = await walkPdfDocument(t0Catalog, makeReader(t0Objs), { mode: 'final' });
    expect(t0Res.violations.some((v) => v.ruleId === 'R-FILTER' && v.objectRef?.includes('/ToUnicode'))).toBe(true);
    expect(t0Res.violations.some((v) => v.ruleId === 'R-FILTER' && v.objectRef?.includes('/Encoding'))).toBe(true);
    expect(t0Res.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/ToUnicode'))).toBe(true);
    expect(t0Res.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.objectRef?.includes('/Encoding'))).toBe(true);

    // 4. buildInlineCanonicalizer does NOT eagerly decode unused /ColorSpace streams & Colorants ICC runs stream rules once
    const canObjs: ObjectStore = new Map();
    let unusedDecoded = 0;
    const unusedIcc = stream({ N: num(4) }, makeMinimalIcc('prtr', 'CMYK'));
    const colorantIcc = stream({ N: num(4), Filter: name('LZWDecode') }, makeMinimalIcc('prtr', 'CMYK'));
    canObjs.set('720 0 R', unusedIcc);
    canObjs.set('721 0 R', colorantIcc);
    canObjs.set('722 0 R', stream({}, Buffer.from('BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI', 'latin1')));
    const canCatalog = buildDocument(canObjs, [{
      entries: { Type: name('Page'), Contents: ref('722 0 R') },
      resources: dict({
        ColorSpace: dict({
          Unused: arr([name('ICCBased'), ref('720 0 R')]),
          DN: arr([
            name('DeviceN'), arr([name('SpotC')]), name('DeviceCMYK'), dict({ FunctionType: num(2) }),
            dict({ Colorants: dict({ SpotC: arr([name('Separation'), name('SpotC'), arr([name('ICCBased'), ref('721 0 R')]), dict({ FunctionType: num(2) })]) }) }),
          ]),
        }),
      }),
    }]);
    const canBase = makeReader(canObjs);
    const canReader: PdfNodeReader = {
      resolve: async (n) => {
        const r = await canBase.resolve(n);
        if (r === colorantIcc) return { ...r, id: '721 0 R' };
        return r;
      },
      decodeStream: async (s) => {
        if (s === unusedIcc) unusedDecoded += 1;
        return canBase.decodeStream(s);
      },
    };
    const canRes = await walkPdfDocument(canCatalog, canReader, { mode: 'final', spotColorPolicy: 'preserve' });
    // Decoded only once during buildScope (not re-decoded by buildInlineCanonicalizer)
    expect(unusedDecoded).toBe(1);
    expect(canRes.violations.filter((v) => v.ruleId === 'R-FILTER')).toHaveLength(1);

    // 5. Multi-FontFile*, unrecognized subtype, non-symbolic corrupt TrueType, OpenType error label
    const mfObjs: ObjectStore = new Map();
    mfObjs.set('730 0 R', stream({}, buildMinimalPfb()));
    mfObjs.set('731 0 R', stream({}, Buffer.from(buildMinimalTtf({ numGlyphs: 4 }))));
    mfObjs.set('732 0 R', dict({ Flags: num(32), FontName: name('MultiFF'), FontFile: ref('730 0 R'), FontFile2: ref('731 0 R') }));
    mfObjs.set('733 0 R', dict({ Type: name('Font'), Subtype: name('TrueType'), BaseFont: name('MultiFF'), Encoding: name('WinAnsiEncoding'), FontDescriptor: ref('732 0 R') }));
    mfObjs.set('734 0 R', dict({ Flags: num(32), FontName: name('BadSub'), FontFile: ref('730 0 R') }));
    mfObjs.set('735 0 R', dict({ Type: name('Font'), Subtype: name('MMBogus'), BaseFont: name('BadSub'), FontDescriptor: ref('734 0 R') }));
    mfObjs.set('736 0 R', stream({ Subtype: name('OpenType') }, Buffer.from(buildMinimalTtf({ cmapRecords: [{ platformId: 3, encodingId: 1 }] }))));
    mfObjs.set('737 0 R', dict({ Flags: num(4), FontName: name('OtBad'), FontFile3: ref('736 0 R') }));
    mfObjs.set('738 0 R', dict({ Subtype: name('CIDFontType2'), BaseFont: name('OtBad'), FontDescriptor: ref('737 0 R') }));
    mfObjs.set('739 0 R', dict({ Type: name('Font'), Subtype: name('Type0'), BaseFont: name('OtBad'), Encoding: name('Identity-H'), DescendantFonts: arr([ref('738 0 R')]) }));
    const mfCatalog = buildDocument(mfObjs, [{
      entries: { Type: name('Page') },
      resources: dict({ Font: dict({ Mf: ref('733 0 R'), Bs: ref('735 0 R'), Ot: ref('739 0 R') }) }),
    }]);
    const mfRes = await walkPdfDocument(mfCatalog, makeReader(mfObjs), { mode: 'final' });
    expect(mfRes.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('multiple font program'))).toBe(true);
    expect(mfRes.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('Unrecognized font subtype'))).toBe(true);
    expect(mfRes.violations.some((v) => v.ruleId === 'R-FONT-EMBED' && v.message.includes('lacks a valid SFNT cmap'))).toBe(true);
    expect(mfRes.violations.some((v) => v.ruleId === 'R-FONT-MAPPING' && v.message.includes('FontFile3 /OpenType'))).toBe(true);

    // 6. Shared indirect font across two scopes emits violations only ONCE
    const shFontObjs: ObjectStore = new Map();
    shFontObjs.set('740 0 R', dict({ Type: name('Font'), Subtype: name('Type1'), BaseFont: name('UnembeddedShared') }));
    shFontObjs.set('741 0 R', stream({ Type: name('XObject'), Subtype: name('Form'), Resources: dict({ Font: dict({ F1: ref('740 0 R') }) }) }, Buffer.alloc(0)));
    const shFontCatalog = buildDocument(shFontObjs, [{
      entries: { Type: name('Page') },
      resources: dict({ Font: dict({ F1: ref('740 0 R') }), XObject: dict({ Form1: ref('741 0 R') }) }),
    }]);
    const shFontRes = await walkPdfDocument(shFontCatalog, makeReader(shFontObjs), { mode: 'final' });
    expect(shFontRes.violations.filter((v) => v.ruleId === 'R-FONT-EMBED')).toHaveLength(1);

    // 7. Form XObject cycle reports R-XOBJECT (final) / undetermined (artwork)
    const cycObjs: ObjectStore = new Map();
    cycObjs.set('750 0 R', stream({ Type: name('XObject'), Subtype: name('Form'), Resources: dict({ XObject: dict({ Self: ref('750 0 R') }) }) }, Buffer.from('/Self Do', 'latin1')));
    const cycCatalog = buildDocument(cycObjs, [{
      entries: { Type: name('Page') },
      resources: dict({ XObject: dict({ Self: ref('750 0 R') }) }),
    }]);
    const cycFinal = await walkPdfDocument(cycCatalog, makeReader(cycObjs), { mode: 'final' });
    expect(cycFinal.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('Cyclic Form XObject'))).toBe(true);
    const cycArt = await walkPdfDocument(cycCatalog, makeReader(cycObjs), { mode: 'artwork' });
    expect(cycArt.undetermined.some((u) => u.reason.includes('Cyclic Form XObject'))).toBe(true);

    // 8. Explicit null on banned Page/Catalog keys treated as absent
    const nullObjs: ObjectStore = new Map();
    const nullCatalog = buildDocument(nullObjs, [{
      entries: { Type: name('Page'), PresSteps: { kind: 'null' }, AA: { kind: 'null' } },
    }]);
    if (nullCatalog.kind === 'dict') {
      nullCatalog.entries.set('OpenAction', { kind: 'null' });
      nullCatalog.entries.set('AA', { kind: 'null' });
    }
    const nullRes = await walkPdfDocument(nullCatalog, makeReader(nullObjs), { mode: 'final' });
    expect(nullRes.violations).toEqual([]);

    // 9. Outline sibling cycle reports R-ACTION
    const outObjs: ObjectStore = new Map();
    outObjs.set('760 0 R', dict({ First: ref('761 0 R') }));
    outObjs.set('761 0 R', dict({ Next: ref('761 0 R') }));
    const outCatalog = buildDocument(outObjs, [{ entries: { Type: name('Page') } }]);
    if (outCatalog.kind === 'dict') outCatalog.entries.set('Outlines', ref('760 0 R'));
    const outRes = await walkPdfDocument(outCatalog, makeReader(outObjs), { mode: 'final' });
    expect(outRes.violations.some((v) => v.ruleId === 'R-ACTION' && v.message.includes('Cyclic Outline'))).toBe(true);

    // 10. MAX_PAGE_CONTENTS_BYTES budget check
    expect(MAX_PAGE_CONTENTS_BYTES).toBe(128 * 1024 * 1024);
    const bigObjs: ObjectStore = new Map();
    const s1 = stream({}, Buffer.alloc(1));
    const s2 = stream({}, Buffer.alloc(1));
    bigObjs.set('770 0 R', s1);
    bigObjs.set('771 0 R', s2);
    const bigCatalog = buildDocument(bigObjs, [{
      entries: { Type: name('Page'), Contents: arr([ref('770 0 R'), ref('771 0 R')]) },
    }]);
    const bigBase = makeReader(bigObjs);
    const bigReader: PdfNodeReader = {
      resolve: bigBase.resolve,
      decodeStream: async (s) => (s === s1 || s === s2 ? Buffer.alloc(70 * 1024 * 1024) : bigBase.decodeStream(s)),
    };
    const bigRes = await walkPdfDocument(bigCatalog, bigReader, { mode: 'final' });
    expect(bigRes.violations.some((v) => v.ruleId === 'R-STRUCT-LIMIT' && v.message.includes('/Contents size'))).toBe(true);

    // 11. Recursive ICC /Alternate dedup inside Indexed wrapper (artwork mode)
    const recObjs: ObjectStore = new Map();
    recObjs.set('780 0 R', stream({ N: num(4), Alternate: name('DeviceRGB') }, ISO_COATED_BYTES));
    const recLookup = { kind: 'string' as const, bytes: Buffer.from([0, 0, 0, 0, 255, 0, 0, 0]) };
    const recCatalog = buildDocument(recObjs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          Idx1: arr([name('Indexed'), arr([name('ICCBased'), ref('780 0 R')]), num(1), recLookup]),
          Idx2: arr([name('Indexed'), arr([name('ICCBased'), ref('780 0 R')]), num(1), recLookup]),
        }),
      }),
    }]);
    const recArt = await walkPdfDocument(recCatalog, makeReader(recObjs), { mode: 'artwork' });
    expect(recArt.rgbFindings).toHaveLength(1);
  });

  it('H-1: resource-level /Indexed validates prohibited base, hival, and lookup', async () => {
    const objs: ObjectStore = new Map();
    const catalog = buildDocument(objs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          BadPatternBase: arr([name('Indexed'), name('Pattern'), num(1), { kind: 'string', bytes: Buffer.from([0]) }]),
          BadHival: arr([name('Indexed'), name('DeviceCMYK'), num(300), { kind: 'string', bytes: Buffer.from([0, 0, 0, 0]) }]),
          BadLookup: arr([name('Indexed'), name('DeviceCMYK'), num(1), num(42)]),
          ValidStreamLookup: arr([name('Indexed'), name('DeviceCMYK'), num(0), stream({}, Buffer.from([0, 0, 0, 0]))]),
        }),
      }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objs), { mode: 'final' });
    const unknownMsgs = res.violations.filter((v) => v.ruleId === 'R-CS-UNKNOWN').map((v) => v.message);
    expect(unknownMsgs.some((m) => m.includes('Pattern'))).toBe(true);
    expect(unknownMsgs.some((m) => m.includes('hival'))).toBe(true);
    expect(unknownMsgs.some((m) => m.includes('lookup table'))).toBe(true);
    expect(res.violations.some((v) => v.objectRef?.includes('ValidStreamLookup'))).toBe(false);
  });

  it('H-3: cyclic named /ColorSpace aliases resolve to R-CS-UNKNOWN with cyclic reason', async () => {
    const objs: ObjectStore = new Map();
    const catalog = buildDocument(objs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          A: name('B'),
          B: name('A'),
        }),
      }),
    }]);
    const res = await walkPdfDocument(catalog, makeReader(objs), { mode: 'final' });
    expect(res.violations.some((v) => v.ruleId === 'R-CS-UNKNOWN' && v.message.includes('cyclic colour space alias'))).toBe(true);
  });

  it('M-5: Image /SMask rejects nested /SMask or /Mask entries while allowing explicit null', async () => {
    const buildWithSmask = (smaskEntries: Record<string, RuleNode>): { catalog: RuleNode; objects: ObjectStore } => {
      const objs: ObjectStore = new Map();
      const smaskStream = stream({
        Type: name('XObject'),
        Subtype: name('Image'),
        Width: num(1),
        Height: num(1),
        BitsPerComponent: num(8),
        ColorSpace: name('DeviceGray'),
        ...smaskEntries,
      }, Buffer.from([255]));
      objs.set('800 0 R', smaskStream);
      const imgStream = stream({
        Type: name('XObject'),
        Subtype: name('Image'),
        Width: num(1),
        Height: num(1),
        BitsPerComponent: num(8),
        ColorSpace: name('DeviceCMYK'),
        SMask: ref('800 0 R'),
      }, Buffer.from([0, 0, 0, 0]));
      objs.set('801 0 R', imgStream);
      const catalog = buildDocument(objs, [{
        entries: { Type: name('Page') },
        resources: dict({ XObject: dict({ Im1: ref('801 0 R') }) }),
      }]);
      return { catalog, objects: objs };
    };

    const nestedSmask = buildWithSmask({ SMask: ref('800 0 R') });
    const nestedSmaskFinal = await walkPdfDocument(nestedSmask.catalog, makeReader(nestedSmask.objects), { mode: 'final' });
    expect(nestedSmaskFinal.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('nested /SMask'))).toBe(true);
    const nestedSmaskArt = await walkPdfDocument(nestedSmask.catalog, makeReader(nestedSmask.objects), { mode: 'artwork' });
    expect(nestedSmaskArt.undetermined.some((u) => u.reason.includes('nested /SMask'))).toBe(true);

    const nestedMask = buildWithSmask({ Mask: arr([num(0), num(1)]) });
    const nestedMaskFinal = await walkPdfDocument(nestedMask.catalog, makeReader(nestedMask.objects), { mode: 'final' });
    expect(nestedMaskFinal.violations.some((v) => v.ruleId === 'R-XOBJECT' && v.message.includes('/Mask'))).toBe(true);
    const nestedMaskArt = await walkPdfDocument(nestedMask.catalog, makeReader(nestedMask.objects), { mode: 'artwork' });
    expect(nestedMaskArt.undetermined.some((u) => u.reason.includes('/Mask'))).toBe(true);

    const nullNested = buildWithSmask({ SMask: { kind: 'null' }, Mask: { kind: 'null' } });
    const nullNestedFinal = await walkPdfDocument(nullNested.catalog, makeReader(nullNested.objects), { mode: 'final' });
    expect(nullNestedFinal.violations).toEqual([]);
  });

  it('리소스 수준 /Indexed의 hival/lookup이 비정상이어도 RGB 베이스를 AD-7/R-CS-DEVICE로 탐지한다', async () => {
    const objs = new Map<string, RuleNode>();
    const catalog = buildDocument(objs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          BadIdx: arr([name('Indexed'), name('DeviceRGB'), num(300), str(Buffer.from([0, 0, 0]))]),
        }),
      }),
    }]);
    const finalResult = await walkPdfDocument(catalog, makeReader(objs), { mode: 'final' });
    expect(finalResult.violations.some((v) => v.ruleId === 'R-CS-DEVICE' && v.message.includes('DeviceRGB'))).toBe(true);
    const artworkResult = await walkPdfDocument(catalog, makeReader(objs), { mode: 'artwork' });
    expect(artworkResult.rgbFindings.some((f) => f.colorSpace === 'DeviceRGB')).toBe(true);
  });

  it('리소스 수준 Separation이 금지된 특수 alternateSpace(Pattern/Indexed)를 사용하면 R-CS-UNKNOWN을 보고한다', async () => {
    const objs = new Map<string, RuleNode>();
    const tintFn = dict({ FunctionType: num(2), Domain: arr([num(0), num(1)]), C0: arr([num(0)]), C1: arr([num(1)]), N: num(1) });
    const catalog = buildDocument(objs, [{
      entries: { Type: name('Page') },
      resources: dict({
        ColorSpace: dict({
          SepPat: arr([name('Separation'), name('SpotA'), name('Pattern'), tintFn]),
          SepIdx: arr([name('Separation'), name('SpotB'), arr([name('Indexed'), name('DeviceCMYK'), num(0), str(Buffer.from([0, 0, 0, 0]))]), tintFn]),
        }),
      }),
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objs), { mode: 'final', spotColorPolicy: 'preserve' });
    expect(result.violations.some((v) => v.ruleId === 'R-CS-UNKNOWN' && v.message.includes('pattern'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-CS-UNKNOWN' && v.message.includes('indexed'))).toBe(true);
  });

  it('CIDFont의 명시적 /CIDToGIDMap null은 R-FONT-MAPPING 위반 없이 생략으로 처리한다', async () => {
    const objs = new Map<string, RuleNode>();
    const fontFile3 = stream({ Subtype: name('CIDFontType0C') }, buildMinimalCff());
    objs.set('820 0 R', fontFile3);
    const descriptor = dict({
      Type: name('FontDescriptor'),
      FontName: name('TestCFF'),
      FontFile3: ref('820 0 R'),
    });
    const descendant = dict({
      Type: name('Font'),
      Subtype: name('CIDFontType0'),
      BaseFont: name('TestCFF'),
      CIDSystemInfo: dict({ Registry: str(Buffer.from('Adobe')), Ordering: str(Buffer.from('Identity')), Supplement: num(0) }),
      FontDescriptor: descriptor,
      CIDToGIDMap: { kind: 'null' },
    });
    const type0 = dict({
      Type: name('Font'),
      Subtype: name('Type0'),
      BaseFont: name('TestCFF'),
      Encoding: name('Identity-H'),
      DescendantFonts: arr([descendant]),
    });
    objs.set('821 0 R', type0);
    const catalog = buildDocument(objs, [{
      entries: { Type: name('Page') },
      resources: dict({ Font: dict({ F1: ref('821 0 R') }) }),
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objs), { mode: 'final' });
    expect(result.violations.filter((v) => v.ruleId === 'R-FONT-MAPPING')).toEqual([]);
  });
});

describe('pdf-resource-walker — profile pdfx1a', () => {
  const ruleIds = (result: Awaited<ReturnType<typeof walkPdfDocument>>): string[] =>
    result.violations.map((v) => v.ruleId);

  it('투명도·ICCBased·rg는 pdfx4에서 X-1a 규칙이 아니지만 pdfx1a에서 R-X1A-* 위반이다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('801 0 R', stream({ N: num(4) }, ISO_COATED_BYTES));
    objects.set('802 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceGray') }, Buffer.from('x')));
    objects.set('803 0 R', stream({ Type: name('XObject'), Subtype: name('Image'), ColorSpace: name('DeviceCMYK'), Width: num(1), Height: num(1), SMask: ref('802 0 R') }, Buffer.from('x')));
    objects.set('804 0 R', stream({}, Buffer.from('1 0 0 rg', 'latin1')));
    objects.set('805 0 R', dict({ ca: num(0.5), BM: name('Multiply') }));
    const resources = dict({
      ExtGState: dict({ GS1: ref('805 0 R') }),
      ColorSpace: dict({ ICC4: arr([name('ICCBased'), ref('801 0 R')]) }),
      XObject: dict({ Img: ref('803 0 R') }),
    });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Group: dict({ S: name('Transparency'), CS: name('DeviceCMYK') }), Contents: ref('804 0 R') },
      resources,
    }]);
    const reader = makeReader(objects);

    const pdfx4 = await walkPdfDocument(catalog, reader, { mode: 'final' });
    expect(ruleIds(pdfx4)).not.toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(pdfx4)).not.toContain('R-X1A-CS-ALLOW');
    expect(ruleIds(pdfx4)).not.toContain('R-X1A-OPERATOR');
    expect(ruleIds(pdfx4)).toContain('R-OP-RGB');

    const pdfx1a = await walkPdfDocument(catalog, reader, { mode: 'final', profile: 'pdfx1a' });
    expect(ruleIds(pdfx1a)).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(pdfx1a)).toContain('R-X1A-CS-ALLOW');
    expect(ruleIds(pdfx1a)).toContain('R-X1A-OPERATOR');
  });

  it('미도달(참조되지 않은) ExtGState /ca는 pdfx1a에서도 위반이 아니다', async () => {
    const objects: ObjectStore = new Map();
    // 900 0 R is a dangling ExtGState never referenced from any page resource.
    objects.set('900 0 R', dict({ Type: name('ExtGState'), ca: num(0.5) }));
    const catalog = buildDocument(objects, [{ entries: { Type: name('Page') } }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a' });
    expect(ruleIds(result)).not.toContain('R-X1A-TRANSPARENCY');
  });

  it('간접 /BitsPerComponent 16, Image /Group, Tiling Pattern /Group 라벨, Page /Annots 메시지를 정확히 보고한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('910 0 R', num(16));
    objects.set('911 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      Width: num(1),
      Height: num(1),
      BitsPerComponent: ref('910 0 R'),
      Group: dict({ S: name('Transparency'), CS: name('DeviceCMYK') }),
    }, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0])));
    objects.set('912 0 R', stream({
      Type: name('Pattern'),
      PatternType: num(1),
      PaintType: num(1),
      TilingType: num(1),
      BBox: arr([num(0), num(0), num(10), num(10)]),
      XStep: num(10),
      YStep: num(10),
      Group: dict({ S: name('Transparency'), CS: name('DeviceCMYK') }),
    }, Buffer.from('q Q', 'latin1')));
    objects.set('913 0 R', dict({ Type: name('Annot'), Subtype: name('Link') }));
    objects.set('914 0 R', stream({}, Buffer.from('/P1 scn /Img Do', 'latin1')));
    const resources = dict({
      XObject: dict({ Img: ref('911 0 R') }),
      Pattern: dict({ P1: ref('912 0 R') }),
    });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Annots: arr([ref('913 0 R')]), Contents: ref('914 0 R') },
      resources,
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a' });
    expect(result.violations.some((v) => v.ruleId === 'R-X1A-IMAGE' && v.message.includes('BitsPerComponent'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-X1A-TRANSPARENCY' && v.message.includes('Image XObject must not contain /Group'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-X1A-TRANSPARENCY' && v.message.includes('Pattern must not contain /Group'))).toBe(true);
    expect(result.violations.some((v) => v.ruleId === 'R-ANNOT' && v.message.includes('PDF/X-1a:2001'))).toBe(true);
  });

  it('X1A-G02: Image /SMaskInData 1은 위반이고 간접 null 참조는 오탐하지 않는다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('930 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      Width: num(1),
      Height: num(1),
      BitsPerComponent: num(8),
      SMaskInData: num(1),
    }, Buffer.from('x')));
    objects.set('931 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      Width: num(1),
      Height: num(1),
      BitsPerComponent: num(8),
      SMaskInData: ref('99 0 R'),
    }, Buffer.from('x')));
    objects.set('99 0 R', { kind: 'null' });
    const resources = dict({
      XObject: dict({ Bad: ref('930 0 R'), NullOk: ref('931 0 R') }),
    });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      resources,
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a' });
    const smaskInDataViolations = result.violations.filter(
      (v) => v.ruleId === 'R-X1A-TRANSPARENCY' && v.message.includes('/SMaskInData'),
    );
    expect(smaskInDataViolations).toHaveLength(1);
    expect(smaskInDataViolations[0]?.objectRef).toContain('/XObject/Bad');
  });

  it('X1A-F08: 간접 /ShadingType 4는 pdfx1a에서 R-X1A-SHADING 위반이다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('920 0 R', num(4));
    objects.set('921 0 R', dict({
      ShadingType: ref('920 0 R'),
      ColorSpace: name('DeviceCMYK'),
      Coords: arr([num(0), num(0), num(10), num(0)]),
    }));
    objects.set('922 0 R', dict({
      ShadingType: ref('920 0 R'),
      ColorSpace: name('DeviceCMYK'),
      Coords: arr([num(0), num(0), num(10), num(0)]),
    }));
    objects.set('923 0 R', dict({
      Type: name('Pattern'),
      PatternType: num(2),
      Shading: ref('922 0 R'),
    }));
    objects.set('924 0 R', stream({}, Buffer.from('/P1 scn', 'latin1')));
    const resources = dict({
      Shading: dict({ Sh1: ref('921 0 R') }),
      Pattern: dict({ P1: ref('923 0 R') }),
    });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('924 0 R') },
      resources,
    }]);
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a' });
    const shadingViolations = result.violations.filter(
      (v) => v.ruleId === 'R-X1A-SHADING' && v.message.includes('ShadingType'),
    );
    expect(shadingViolations.length).toBeGreaterThanOrEqual(2);
  });

  it('ISO 15930-4 2003: 중립 투명도 키·ri는 허용하고 투명 그룹·비중립 값은 거부한다', async () => {
    const objects: ObjectStore = new Map();
    objects.set('940 0 R', dict({ Type: name('ExtGState'), CA: num(1), ca: num(1), BM: name('Normal'), SMask: name('None') }));
    objects.set('941 0 R', stream({}, Buffer.from('/GS1 gs /RelativeColorimetric ri', 'latin1')));
    const resources = dict({ ExtGState: dict({ GS1: ref('940 0 R') }) });
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Contents: ref('941 0 R') },
      resources,
    }]);
    const result2003 = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a', pdfx1aVersion: '2003' });
    expect(ruleIds(result2003)).not.toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(result2003)).not.toContain('R-X1A-OPERATOR');
    const result2001 = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final', profile: 'pdfx1a' });
    expect(ruleIds(result2001)).toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(result2001)).toContain('R-X1A-OPERATOR');

    const groupObjs: ObjectStore = new Map();
    groupObjs.set('950 0 R', dict({ S: name('Transparency') }));
    const transparencyCatalog = buildDocument(groupObjs, [{
      entries: { Type: name('Page'), Group: ref('950 0 R') },
    }]);
    const transparency2003 = await walkPdfDocument(transparencyCatalog, makeReader(groupObjs), { mode: 'final', profile: 'pdfx1a', pdfx1aVersion: '2003' });
    expect(ruleIds(transparency2003)).toContain('R-X1A-TRANSPARENCY');

    const normalGroupObjs: ObjectStore = new Map();
    normalGroupObjs.set('951 0 R', dict({ S: name('Normal') }));
    const normalCatalog = buildDocument(normalGroupObjs, [{
      entries: { Type: name('Page'), Group: ref('951 0 R') },
    }]);
    const normal2003 = await walkPdfDocument(normalCatalog, makeReader(normalGroupObjs), { mode: 'final', profile: 'pdfx1a', pdfx1aVersion: '2003' });
    expect(ruleIds(normal2003)).not.toContain('R-X1A-TRANSPARENCY');

    const imageObjs: ObjectStore = new Map();
    imageObjs.set('952 0 R', stream({
      Type: name('XObject'),
      Subtype: name('Image'),
      ColorSpace: name('DeviceCMYK'),
      Width: num(1),
      Height: num(1),
      BitsPerComponent: num(8),
      SMask: name('None'),
      SMaskInData: num(0),
    }, Buffer.from('x')));
    const imageCatalog = buildDocument(imageObjs, [{
      entries: { Type: name('Page') },
      resources: dict({ XObject: dict({ Im: ref('952 0 R') }) }),
    }]);
    const image2003 = await walkPdfDocument(imageCatalog, makeReader(imageObjs), { mode: 'final', profile: 'pdfx1a', pdfx1aVersion: '2003' });
    expect(ruleIds(image2003)).not.toContain('R-X1A-TRANSPARENCY');
    expect(ruleIds(image2003)).not.toContain('R-XOBJECT');
  });
});



describe('WU-05: object-level /Metadata validation', () => {
  const compressedMetadata = (): Extract<RuleNode, { kind: 'stream' }> => stream({
    Type: name('Metadata'),
    Subtype: name('XML'),
    Filter: name('FlateDecode'),
  });
  const uncompressedMetadata = (): Extract<RuleNode, { kind: 'stream' }> => stream({
    Type: name('Metadata'),
    Subtype: name('XML'),
  });
  const imageObject = (metadataRef: RuleNode): Extract<RuleNode, { kind: 'stream' }> => stream({
    Type: name('XObject'),
    Subtype: name('Image'),
    Width: num(1),
    Height: num(1),
    BitsPerComponent: num(8),
    ColorSpace: name('DeviceCMYK'),
    Metadata: metadataRef,
  }, Buffer.from([0, 0, 0, 0]));

  const walk = async (
    resources: RuleNode | undefined,
    populate: (objects: ObjectStore) => void,
    options: { profile?: 'pdfx4' | 'pdfx1a' } = {},
  ) => {
    const objects: ObjectStore = new Map();
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page') },
      ...(resources !== undefined && { resources }),
    }]);
    populate(objects);
    return walkPdfDocument(catalog, makeReader(objects), {
      mode: 'final',
      ...(options.profile !== undefined && { profile: options.profile }),
    });
  };

  it('reports compressed /Metadata on Image XObject, Form XObject, ICCBased stream and Page dictionary', async () => {
    const image = await walk(
      dict({ XObject: dict({ Im1: ref('30 0 R') }) }),
      (objects) => {
        objects.set('30 0 R', imageObject(ref('40 0 R')));
        objects.set('40 0 R', compressedMetadata());
      },
    );
    const imageViolations = image.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(imageViolations).toHaveLength(1);
    expect(imageViolations[0]?.objectRef).toBe('Pages/Kids[0]/Resources/XObject/Im1/Metadata');
    expect(imageViolations[0]?.message).toContain('Metadata stream must not contain /Filter');
    expect(image.inspectedMetadataRefs.has('40 0 R')).toBe(true);

    const form = await walk(
      dict({ XObject: dict({ Fm1: ref('31 0 R') }) }),
      (objects) => {
        objects.set('31 0 R', stream({
          Type: name('XObject'),
          Subtype: name('Form'),
          BBox: arr([num(0), num(0), num(1), num(1)]),
          Metadata: ref('41 0 R'),
        }, Buffer.from('', 'latin1')));
        objects.set('41 0 R', compressedMetadata());
      },
    );
    const formViolations = form.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(formViolations).toHaveLength(1);
    expect(formViolations[0]?.objectRef).toBe('Pages/Kids[0]/Resources/XObject/Fm1/Metadata');

    const icc = await walk(
      dict({ ColorSpace: dict({ CS1: arr([name('ICCBased'), ref('32 0 R')]) }) }),
      (objects) => {
        objects.set('32 0 R', stream({ N: num(4), Metadata: ref('42 0 R') }, makeMinimalIcc('prtr', 'CMYK')));
        objects.set('42 0 R', compressedMetadata());
      },
    );
    const iccViolations = icc.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(iccViolations).toHaveLength(1);
    expect(iccViolations[0]?.objectRef).toBe('Pages/Kids[0]/Resources/ColorSpace/CS1/ICCBased/Metadata');
    expect(iccViolations[0]?.message).toContain('Metadata stream must not contain /Filter');
  });

  it('reports compressed /Metadata attached to the Page dictionary', async () => {
    const objects: ObjectStore = new Map();
    const catalog = buildDocument(objects, [{
      entries: { Type: name('Page'), Metadata: ref('43 0 R') },
    }]);
    objects.set('43 0 R', compressedMetadata());
    const result = await walkPdfDocument(catalog, makeReader(objects), { mode: 'final' });
    const vxmps = result.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(vxmps).toHaveLength(1);
    expect(vxmps[0]?.objectRef).toBe('Pages/Kids[0]/Metadata');
  });

  it('accepts an uncompressed object-level /Metadata stream', async () => {
    const result = await walk(
      dict({ XObject: dict({ Im1: ref('30 0 R') }) }),
      (objects) => {
        objects.set('30 0 R', imageObject(ref('44 0 R')));
        objects.set('44 0 R', uncompressedMetadata());
      },
    );
    expect(result.violations.filter((v) => v.ruleId === 'V-XMP')).toEqual([]);
  });

  it('does not report V-XMP when profile is pdfx1a', async () => {
    const result = await walk(
      dict({ XObject: dict({ Im1: ref('30 0 R') }) }),
      (objects) => {
        objects.set('30 0 R', imageObject(ref('40 0 R')));
        objects.set('40 0 R', compressedMetadata());
      },
      { profile: 'pdfx1a' },
    );
    expect(result.violations.filter((v) => v.ruleId === 'V-XMP')).toEqual([]);
  });

  it('reports a shared indirect /Metadata stream only once across two Image XObjects', async () => {
    const result = await walk(
      dict({ XObject: dict({ Im1: ref('30 0 R'), Im2: ref('31 0 R') }) }),
      (objects) => {
        objects.set('30 0 R', imageObject(ref('45 0 R')));
        objects.set('31 0 R', imageObject(ref('45 0 R')));
        objects.set('45 0 R', compressedMetadata());
      },
    );
    const vxmps = result.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(vxmps).toHaveLength(1);
    expect(vxmps[0]?.objectRef).toBe('Pages/Kids[0]/Resources/XObject/Im1/Metadata');
  });
});
