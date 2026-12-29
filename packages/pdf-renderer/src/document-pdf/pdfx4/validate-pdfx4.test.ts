import { readFileSync } from 'node:fs';
import { open, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  cmyk,
  type PDFObject,
} from 'pdf-lib';
import { pdfLibFontkit } from '../fontkit-adapter.js';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId } from './xmp-metadata.js';
import { stampPdfx4 } from './stamp-pdfx4.js';
import { formatPdfx4Violations, validatePdfx4, type Pdfx4Violation } from './validate-pdfx4.js';
import type { ExternalOutputProfileRef, Pdfx4OutputIntent } from './types.js';
import { DEFAULT_MAX_DECODED_STREAM_BYTES } from './pdf-stream-decode.js';
import { formatClassicXrefEntry, FREE_XREF_ENTRY } from '../classic-xref-reader.js';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { inspectIccProfile } from '@publix/imaging';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc');
const FONT_PATH = resolve(__dirname, '../../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const FONT_BYTES = readFileSync(FONT_PATH);
const ICC_BYTES = new Uint8Array(readFileSync(resolve(ICC_DIR, 'JapanColor2001Coated.icc')));

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'validate-pdfx4-'));
  tempDirs.push(dir);
  return dir;
};

const OUTPUT_INTENT: Pdfx4OutputIntent = {
  outputConditionIdentifier: 'JC200103',
  outputCondition: 'Japan Color 2001 Coated',
  registryName: 'http://www.color.org',
  iccProfile: ICC_BYTES,
  iccProfileName: 'JapanColor2001Coated.icc',
};
const STAMPED_AT = new Date('2026-12-24T03:04:05Z');
const VALID_XMP = buildPdfx4XmpMetadata({
  title: 'job-uid',
  producer: 'publix-test',
  creatorTool: 'publix-test',
  documentId: createPdfx4DocumentId('job-uid@1'),
  createdAt: STAMPED_AT,
});

const makeBasePdfBytes = async (options: {
  trimBox?: boolean;
  withFont?: boolean;
  content?: string;
  onDoc?: (doc: PDFDocument) => Promise<void> | void;
}): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.registerFontkit(pdfLibFontkit);
  const page = doc.addPage([200, 100]);
  if (options.trimBox !== false) page.setTrimBox(0, 0, 200, 100);
  const font = await doc.embedFont(FONT_BYTES, { subset: true, customName: 'ABCDEF+KMIBMyoungjo' });
  page.drawRectangle({ x: 5, y: 5, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
  if (options.content !== undefined) {
    const stream = doc.context.stream(Buffer.from(options.content, 'latin1'));
    page.node.set(PDFName.of('Contents'), doc.context.register(stream));
  } else if (options.withFont === true) {
    page.drawText('가', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
  }
  if (options.onDoc !== undefined) await options.onDoc(doc);
  return doc.save({ useObjectStreams: false });
};

const stampBytes = async (
  pdfBytes: Uint8Array,
  xmpMetadata: Uint8Array = VALID_XMP,
): Promise<Uint8Array> => {
  const dir = await tempDir();
  const inputPath = join(dir, 'in.pdf');
  const outputPath = join(dir, 'out.pdf');
  await writeFile(inputPath, pdfBytes);
  await stampPdfx4({
    inputPath,
    outputPath,
    xmpMetadata,
    outputIntent: OUTPUT_INTENT,
    producer: 'publix-test',
    stampedAt: STAMPED_AT,
  });
  return new Uint8Array(await readFile(outputPath));
};

const stampBytesWithIntent = async (
  pdfBytes: Uint8Array,
  outputIntent: Pdfx4OutputIntent,
  xmpMetadata: Uint8Array = VALID_XMP,
): Promise<Uint8Array> => {
  const dir = await tempDir();
  const inputPath = join(dir, 'in.pdf');
  const outputPath = join(dir, 'out.pdf');
  await writeFile(inputPath, pdfBytes);
  await stampPdfx4({
    inputPath,
    outputPath,
    xmpMetadata,
    outputIntent,
    producer: 'publix-test',
    stampedAt: STAMPED_AT,
  });
  return new Uint8Array(await readFile(outputPath));
};

const validateBytes = async (bytes: Uint8Array, options?: Parameters<typeof validatePdfx4>[1]) => {
  const dir = await tempDir();
  const filePath = join(dir, 'validate.pdf');
  await writeFile(filePath, bytes);
  return validatePdfx4(filePath, { allowJpxDecode: true, ...options });
};

const ruleIds = (violations: Pdfx4Violation[]): string[] => violations.map((v) => v.ruleId);

/**
 * Rebuilds a classic single-subsection xref table and startxref offset after
 * a test performs variable-length string edits inside object dictionaries.
 */
const rebuildXref = (pdfText: string): Buffer => {
  const xrefIdx = pdfText.lastIndexOf('\nxref\n');
  if (xrefIdx < 0) throw new Error('xref not found');
  const body = pdfText.slice(0, xrefIdx + 1);
  const trailerIdx = pdfText.indexOf('\ntrailer\n', xrefIdx);
  if (trailerIdx < 0) throw new Error('trailer not found');
  const startxrefIdx = pdfText.indexOf('\nstartxref\n', trailerIdx);
  if (startxrefIdx < 0) throw new Error('startxref not found');
  const trailerSection = pdfText.slice(trailerIdx + 1, startxrefIdx + 1);
  const sizeMatch = /\/Size (\d+)/.exec(trailerSection);
  const size = Number(sizeMatch?.[1] ?? 0);
  const offsets = new Map<number, number>();
  const objRegex = /(?:^|\n)(\d+) 0 obj\n/g;
  for (let match = objRegex.exec(body); match !== null; match = objRegex.exec(body)) {
    const start = match[0].startsWith('\n') ? match.index + 1 : match.index;
    offsets.set(Number(match[1]), start);
  }
  const xrefStart = Buffer.byteLength(body, 'latin1');
  let out = `${body}xref\n0 ${size}\n${FREE_XREF_ENTRY}`;
  for (let objNum = 1; objNum < size; objNum++) {
    const off = offsets.get(objNum);
    out += off === undefined ? FREE_XREF_ENTRY : formatClassicXrefEntry(off);
  }
  out += `${trailerSection}startxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
};

const addOutlineWithAction = (doc: PDFDocument): void => {
  const ctx = doc.context;
  const item = PDFDict.withContext(ctx);
  item.set(PDFName.of('Title'), PDFHexString.fromText('목차'));
  const action = PDFDict.withContext(ctx);
  action.set(PDFName.of('S'), PDFName.of('GoTo'));
  item.set(PDFName.of('A'), ctx.register(action));
  const itemRef = ctx.register(item);
  const root = PDFDict.withContext(ctx);
  root.set(PDFName.of('Type'), PDFName.of('Outlines'));
  root.set(PDFName.of('First'), itemRef);
  root.set(PDFName.of('Last'), itemRef);
  root.set(PDFName.of('Count'), PDFNumber.of(1));
  item.set(PDFName.of('Parent'), ctx.register(root));
  doc.catalog.set(PDFName.of('Outlines'), ctx.register(root));
};

describe('validatePdfx4 — 최종 PDF/X-4 검증기', () => {
  it('스탬프를 거친 올바른 pdf-lib 산출물은 passed true다', async () => {
    const bytes = await stampBytes(await makeBasePdfBytes({ withFont: true, content: '0 0 0 1 k 0 0 10 10 re f % rg comment' }));
    const report = await validateBytes(bytes);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('DeviceN MixingHints /Solidities without /PrintingOrder emits R-CS-DEVICEN (ISO 32000-1 Table 73)', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const ctx = doc.context;
        const sepRef = ctx.register(ctx.obj([
          'Separation',
          'SpotA',
          'DeviceCMYK',
          { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 0.5, 0, 0] },
        ]));
        const dnRef = ctx.register(ctx.obj([
          'DeviceN',
          ['SpotA'],
          'DeviceCMYK',
          { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 0.5, 0, 0] },
          {
            Colorants: { SpotA: sepRef },
            MixingHints: { Solidities: { SpotA: 0.5 } },
          },
        ]));
        const page = doc.getPages()[0];
        const resources = page?.node.Resources();
        if (resources !== undefined) {
          resources.set(PDFName.of('ColorSpace'), ctx.obj({ CS1: dnRef }));
        }
      },
    });
    const report = await validateBytes(await stampBytes(base), { spotColorPolicy: 'preserve' });
    expect(report.violations.some(
      (v) => v.ruleId === 'R-CS-DEVICEN' && v.message.includes('Solidities requires /PrintingOrder'),
    )).toBe(true);
  });

  it('formatPdfx4Violations는 ruleId, message, objectRef를 포맷한다', () => {
    const msg = formatPdfx4Violations([
      { ruleId: 'V-XMP', message: 'bad xmp', objectRef: 'Catalog/Metadata' },
      { ruleId: 'V-HEADER', message: 'bad header' },
    ]);
    expect(msg).toBe('Pdfx4 validation failed: V-XMP: bad xmp (Catalog/Metadata); V-HEADER: bad header');
  });

  it('링크 주석이 있는 파일은 R-ANNOT 위반이다', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        const annot = doc.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [0, 0, 10, 10],
          A: { Type: 'Action', S: 'GoTo' },
        });
        const array = PDFArray.withContext(doc.context);
        array.push(doc.context.register(annot));
        page?.node.set(PDFName.of('Annots'), array);
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('R-ANNOT');
  });

  it('Outlines /A와 페이지 /PresSteps는 R-ACTION·R-PRESSTEPS 위반이다', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        addOutlineWithAction(doc);
        const page = doc.getPages()[0];
        page?.node.set(PDFName.of('PresSteps'), doc.context.obj({ Type: 'PresSteps' }));
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('R-ACTION');
    expect(ruleIds(report.violations)).toContain('R-PRESSTEPS');
  });

  it('TrimBox가 없는 파일은 V-BOXES 위반이다', async () => {
    const report = await validateBytes(await stampBytes(await makeBasePdfBytes({ trimBox: false })));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-BOXES');
  });

  it('OutputIntent가 지워진 파일은 V-CATALOG-OI 위반이다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const match = /\/OutputIntents \[[^\]]*\]/.exec(text);
    expect(match).not.toBeNull();
    const replaced = text.replace(match?.[0] ?? '', ' '.repeat(match?.[0]?.length ?? 0));
    const report = await validateBytes(Buffer.from(replaced, 'latin1'));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-CATALOG-OI');
  });

  it('Info Trapped·GTS_PDFXConformance·Title 불일치·XMP 없는 잘못된 Info 날짜를 검증한다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const modified = text.replace('/Trapped /False', '/Trapped /True ');
    const report = await validateBytes(Buffer.from(modified, 'latin1'));
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-INFO');

    const withConf = text.replace('/Trapped /False', '/GTS_PDFXConformance (PDF/X-4) /Trapped /False');
    const confReport = await validateBytes(rebuildXref(withConf));
    expect(confReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('GTS_PDFXConformance'))).toBe(true);

    const withWrongTitle = text.replace('/Trapped /False', '/Title (wrong-title) /Trapped /False');
    const titleReport = await validateBytes(rebuildXref(withWrongTitle));
    expect(titleReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Info Title'))).toBe(true);

    // Invalid Info CreationDate even when XMP CreateDate is missing
    const noXmpDate = VALID_XMP.toString('utf8').replace('<xmp:CreateDate>2026-12-24T03:04:05Z</xmp:CreateDate>', '');
    const stampedNoXmpDate = Buffer.from(
      await stampBytes(await makeBasePdfBytes({ withFont: true }), Buffer.from(noXmpDate, 'utf8')),
    ).toString('latin1').replace('(D:20261224030405Z)', '(D:20269999030405Z)');
    const badInfoDateReport = await validateBytes(Buffer.from(stampedNoXmpDate, 'latin1'));
    expect(badInfoDateReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('invalid PDF date syntax'))).toBe(true);

    // Info timezone offset +09'00' representing the same UTC instant passes
    const matchingInfoTz = text.replaceAll('(D:20261224030405Z)', "(D:20261224120405+09'00')");
    expect((await validateBytes(rebuildXref(matchingInfoTz))).passed).toBe(true);

    // Info out-of-range timezone offset +25'00' fails
    const badInfoTz = text.replace('(D:20261224030405Z)', "(D:20261224030405+25'00')");
    expect((await validateBytes(rebuildXref(badInfoTz))).violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('invalid PDF date syntax'))).toBe(true);

    // Timezone-less Info date fails V-INFO (ISO 32000-1 §7.9.4 leaves UT relation unknown)
    const noTzInfoDate = text.replace('(D:20261224030405Z)', '(D:20261224120000)');
    expect((await validateBytes(rebuildXref(noTzInfoDate))).violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('invalid PDF date syntax'))).toBe(true);

    // Info Creator / Author / Subject / Keywords mismatch against XMP
    for (const [field, expectedMsg] of [
      ['Creator', 'Info Creator'],
      ['Author', 'Info Author'],
      ['Subject', 'Info Subject'],
      ['Keywords', 'Info Keywords'],
    ] as const) {
      const injected = text.replace('/Trapped /False', `/${field} (mismatch) /Trapped /False`);
      const rep = await validateBytes(rebuildXref(injected));
      expect(rep.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes(expectedMsg))).toBe(true);
    }
  });

  it('문자열과 주석 안의 rg는 위반하지 않는다', async () => {
    const bytes = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      content: '0 0 0 1 k 0 0 10 10 re f % 1 0 0 rg\n/Span << /ActualText (rg RG) >> BDC EMC',
    }));
    const report = await validateBytes(bytes);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('XMP 위반 케이스별 정확한 메시지를 검증하고 선행 UTF-8 BOM도 거부한다', async () => {
    const base = VALID_XMP.toString('utf8');
    const cases: Array<{ xmp: Buffer; expected: RegExp }> = [
      {
        xmp: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), VALID_XMP]),
        expected: /UTF-8 BOM/,
      },
      {
        xmp: Buffer.from(`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""><!-- <pdf:Producer>publix-test</pdf:Producer> --></rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`, 'utf8'),
        expected: /pdf:Producer is missing/,
      },
      {
        xmp: Buffer.from(base.replace('2026-12-24T03:04:05Z', '2026-99-99T03:04:05Z'), 'utf8'),
        expected: /xmp:CreateDate is missing or invalid/,
      },
      {
        xmp: Buffer.from(base.replace('xmlns:pdf="http://ns.adobe.com/pdf/1.3/"', 'xmlns:pdf="http://example.com/wrong/"'), 'utf8'),
        expected: /wrong URI/,
      },
      {
        xmp: Buffer.from(base.replace(
          '<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>',
          '<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion><pdfxid:Extra>1</pdfxid:Extra>',
        ), 'utf8'),
        expected: /Unexpected pdfxid property/,
      },
      {
        xmp: Buffer.from(base.replace(
          '<rdf:li xml:lang="x-default">job-uid</rdf:li>',
          '<rdf:li xml:lang="x-default">job-uid<pdfxid:Extra>1</pdfxid:Extra></rdf:li>',
        ), 'utf8'),
        expected: /Unexpected pdfxid property pdfxid:Extra/,
      },
      {
        xmp: Buffer.from(base.replace('</rdf:RDF>', ''), 'utf8'),
        expected: /XML parse error/,
      },
      {
        xmp: Buffer.from(base.replace('<pdf:Trapped>False</pdf:Trapped>', '<pdf:Trapped>Maybe</pdf:Trapped>'), 'utf8'),
        expected: /pdf:Trapped must be True or False/,
      },
      {
        xmp: Buffer.from(base.replace(/<xmpMM:DocumentID>uuid:[0-9a-f-]+<\/xmpMM:DocumentID>/, '<xmpMM:DocumentID>uuid:bad</xmpMM:DocumentID>'), 'utf8'),
        expected: /xmpMM:DocumentID is missing or invalid/,
      },
      {
        xmp: Buffer.from(base.replace('<xmpMM:VersionID>1</xmpMM:VersionID>', '<xmpMM:VersionID></xmpMM:VersionID>'), 'utf8'),
        expected: /xmpMM:VersionID is missing or empty/,
      },
      {
        xmp: Buffer.from(base.replace('<xmpMM:RenditionClass>default</xmpMM:RenditionClass>', '<xmpMM:RenditionClass></xmpMM:RenditionClass>'), 'utf8'),
        expected: /xmpMM:RenditionClass is missing or invalid/,
      },
      {
        xmp: Buffer.from(base.replace('<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>', '<pdfxid:GTS_PDFXVersion>PDF/X-3</pdfxid:GTS_PDFXVersion>'), 'utf8'),
        expected: /GTS_PDFXVersion must be PDF\/X-4/,
      },
      {
        xmp: Buffer.from(base.replace('<pdf:Producer>publix-test</pdf:Producer>', ''), 'utf8'),
        expected: /pdf:Producer is missing or empty/,
      },
      {
        xmp: Buffer.from(base.replace('<xmp:CreatorTool>publix-test</xmp:CreatorTool>', ''), 'utf8'),
        expected: /xmp:CreatorTool is missing or empty/,
      },
      {
        xmp: Buffer.from(base.replace('<xmp:CreateDate>2026-12-24T03:04:05Z</xmp:CreateDate>', '<xmp:CreateDate>2026-13-40T03:04:05Z</xmp:CreateDate>'), 'utf8'),
        expected: /xmp:CreateDate is missing or invalid/,
      },
      {
        xmp: Buffer.from(base.replace('<pdf:Producer>publix-test</pdf:Producer>', '<pdf:Producer>publix-test</pdf:Producer><pdf:Producer>dup</pdf:Producer>'), 'utf8'),
        expected: /Duplicate XMP property/,
      },
      {
        xmp: Buffer.from(base.replace('<rdf:Description rdf:about=""', '<rdf:Description rdf:about="" xmlns:foo="http://example.com/foo"').replace('</rdf:Description>', '<foo:Bar>x</foo:Bar></rdf:Description>'), 'utf8'),
        expected: /unsupported namespace/,
      },
      {
        xmp: Buffer.from(`<!DOCTYPE foo>${base}`, 'utf8'),
        expected: /DTD or entity/,
      },
      {
        xmp: Buffer.from(base.replace('<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>', '<?xpacket begin="\uFEFF" id="wrong"?>'), 'utf8'),
        expected: /begin processing instruction is invalid/,
      },
      {
        xmp: Buffer.from(base.replace('<rdf:Description rdf:about=""', '<rdf:Description rdf:about="" xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/"'), 'utf8'),
        expected: /pdfx namespace is prohibited/,
      },
      {
        xmp: Buffer.from(base.replace('xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"', 'xmlns:xmpMM="http://evil.example.com/mm/"'), 'utf8'),
        expected: /wrong URI/,
      },
      {
        xmp: Buffer.from(base.replace('xml:lang="x-default"', 'xml:lang="en"'), 'utf8'),
        expected: /x-default/,
      },
      {
        xmp: Buffer.from(base.replace('>job-uid</rdf:li>', '></rdf:li>'), 'utf8'),
        expected: /dc:title x-default value is missing or empty/,
      },
      {
        xmp: Buffer.from(base.replace('rdf:about=""', 'rdf:about="http://example.com"'), 'utf8'),
        expected: /rdf:about=""/,
      },
      {
        xmp: Buffer.from(base.replace('<x:xmpmeta ', '<?other foo="bar"?><x:xmpmeta '), 'utf8'),
        expected: /processing instruction/,
      },
      {
        xmp: Buffer.from(base.replace('</rdf:Description>', 'stray text</rdf:Description>'), 'utf8'),
        expected: /direct non-whitespace text/,
      },
      {
        xmp: Buffer.from(base.replace('<rdf:li xml:lang="x-default">job-uid</rdf:li>', '<rdf:li xml:lang="x-default">a</rdf:li><rdf:li xml:lang="x-default">b</rdf:li>'), 'utf8'),
        expected: /exactly one rdf:Alt\/rdf:li xml:lang="x-default"/,
      },
      {
        xmp: Buffer.from(base.replace('>job-uid</rdf:li>', '>   </rdf:li>'), 'utf8'),
        expected: /dc:title x-default value is missing or empty/,
      },
      {
        xmp: Buffer.from(base.replace('</rdf:Description>', '<unqualified>x</unqualified></rdf:Description>'), 'utf8'),
        expected: /must be namespace-qualified/,
      },
      {
        xmp: Buffer.from(base.replace('</rdf:Description>', '<dc:creator>stray<rdf:Seq><rdf:li>Author</rdf:li></rdf:Seq></dc:creator></rdf:Description>'), 'utf8'),
        expected: /dc:creator must not contain direct text/,
      },
      {
        xmp: Buffer.from(base.replace('</rdf:Description>', '<dc:creator><rdf:Seq>stray<rdf:li>Author</rdf:li></rdf:Seq></dc:creator></rdf:Description>'), 'utf8'),
        expected: /dc:creator rdf:Seq must not contain direct text/,
      },
      {
        xmp: Buffer.from(`  ${base}`, 'utf8'),
        expected: /processing instructions must be first and last/,
      },
    ];
    const basePdfBytes = await makeBasePdfBytes({ withFont: true });
    for (const { xmp, expected } of cases) {
      const report = await validateBytes(await stampBytes(basePdfBytes, xmp));
      expect(report.passed).toBe(false);
      expect(
        report.violations.some((v) => v.ruleId === 'V-XMP' && expected.test(v.message)),
        `Expected ${String(expected)} in ${JSON.stringify(report.violations)}`,
      ).toBe(true);
    }

    // xmlns:pdfx violation is emitted exactly ONCE on the declaring element (not repeated on descendants)
    const pdfxXmp = Buffer.from(
      base.replace('<rdf:Description rdf:about=""', '<rdf:Description rdf:about="" xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/"'),
      'utf8',
    );
    const pdfxReport = await validateBytes(await stampBytes(basePdfBytes, pdfxXmp));
    const pdfxMsgs = pdfxReport.violations.filter(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('pdfx namespace is prohibited'),
    );
    expect(pdfxMsgs).toHaveLength(1);

    const leafPdfxXmp = Buffer.from(
      base.replace(
        '<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>',
        '<pdfxid:GTS_PDFXVersion xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/">PDF/X-4</pdfxid:GTS_PDFXVersion>',
      ),
      'utf8',
    );
    const leafPdfxReport = await validateBytes(await stampBytes(basePdfBytes, leafPdfxXmp));
    const leafPdfxMsgs = leafPdfxReport.violations.filter(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('pdfx namespace is prohibited'),
    );
    expect(leafPdfxMsgs).toHaveLength(1);

    // Wrong URI binding is reported exactly ONCE (not repeated on descendants)
    const wrongUriXmp = Buffer.from(
      base.replace('xmlns:pdf="http://ns.adobe.com/pdf/1.3/"', 'xmlns:pdf="http://example.com/wrong/"'),
      'utf8',
    );
    const wrongUriReport = await validateBytes(await stampBytes(basePdfBytes, wrongUriXmp));
    const wrongUriMsgs = wrongUriReport.violations.filter(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('bound to wrong URI'),
    );
    expect(wrongUriMsgs).toHaveLength(1);

    // Unqualified attributes are rejected on ALL elements (x:xmpmeta, pdf:Producer, rdf:li)
    for (const [needle, replaced, tagLabel] of [
      ['<x:xmpmeta ', '<x:xmpmeta bad="1" ', 'x:xmpmeta'],
      ['<pdf:Producer>', '<pdf:Producer bad="1">', 'pdf:Producer'],
      ['<rdf:li xml:lang="x-default">', '<rdf:li bad="1" xml:lang="x-default">', 'rdf:li'],
    ] as const) {
      const badAttrXmp = Buffer.from(base.replace(needle, replaced), 'utf8');
      const badAttrReport = await validateBytes(await stampBytes(basePdfBytes, badAttrXmp));
      expect(
        badAttrReport.violations.some(
          (v) => v.ruleId === 'V-XMP' && v.message.includes(`${tagLabel} must not contain unqualified attribute bad`),
        ),
        `Expected unqualified attribute violation on ${tagLabel}: ${JSON.stringify(badAttrReport.violations)}`,
      ).toBe(true);
    }
  });

  it('Metadata 스트림의 /Filter·/Type·/Subtype 위반을 검증한다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    expect(
      (await validateBytes(rebuildXref(text.replace('/Type /Metadata', '/Type /Wrong')))).violations
        .some((v) => v.ruleId === 'V-XMP' && v.message.includes('Metadata /Type')),
    ).toBe(true);
    expect(
      (await validateBytes(rebuildXref(text.replace('/Subtype /XML', '/Subtype /TXT')))).violations
        .some((v) => v.ruleId === 'V-XMP' && v.message.includes('Metadata /Subtype')),
    ).toBe(true);
    expect(
      (await validateBytes(rebuildXref(text.replace('/Subtype /XML', '/Subtype /XML\n/Filter /FlateDecode')))).violations
        .some((v) => v.ruleId === 'V-XMP' && v.message.includes('/Filter')),
    ).toBe(true);
  });

  it('reports the printer device class requirement for a monitor ICC profile', async () => {
    const stamped = Buffer.from(await stampBytes(await makeBasePdfBytes({ withFont: true })));
    const signature = stamped.indexOf('acsp');
    const deviceClassOffset = signature - 24;
    expect(stamped.toString('ascii', deviceClassOffset, deviceClassOffset + 4)).toBe('prtr');
    stamped.write('mntr', deviceClassOffset, 'ascii');
    const report = await validateBytes(stamped);
    expect(report.violations).toContainEqual(expect.objectContaining({
      ruleId: 'V-ICC',
      message: expect.stringContaining('prtr device class with CMYK, GRAY, or RGB color space'),
    }));
  });

  it('잘린 OutputIntent ICC와 /N 불일치·DestOutputProfileRef를 거부한다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const acspIdx = text.indexOf('acsp');
    expect(acspIdx).toBeGreaterThan(0);
    const broken = Buffer.from(stamped);
    broken.write('xxxx', acspIdx, 'latin1');
    const report = await validateBytes(broken);
    expect(report.passed).toBe(false);
    expect(ruleIds(report.violations)).toContain('V-ICC');

    const modified = text.replace('/N 4\n/Length', '/N 3\n/Length');
    const report2 = await validateBytes(Buffer.from(modified, 'latin1'));
    expect(report2.passed).toBe(false);
    expect(ruleIds(report2.violations)).toContain('V-ICC');

    const withRef = text.replace('/DestOutputProfile ', '/DestOutputProfileRef << >>\n/DestOutputProfile ');
    const report3 = await validateBytes(rebuildXref(withRef));
    expect(report3.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('DestOutputProfileRef'))).toBe(true);
  });

  it('PDF Reference 1.6 표 C.1 경계값: Name 127, 콘텐츠 문자열 32767, q/Q 깊이 28', async () => {
    const validName = 'N'.repeat(127);
    const invalidName = 'N'.repeat(128);
    const makeWithColorSpaceName = async (name: string): Promise<Uint8Array> => stampBytes(
      await makeBasePdfBytes({
        withFont: true,
        onDoc: (doc) => {
          const page = doc.getPages()[0];
          const csDict = PDFDict.withContext(doc.context);
          csDict.set(PDFName.of(name), PDFName.of('DeviceCMYK'));
          const resDict = PDFDict.withContext(doc.context);
          resDict.set(PDFName.of('ColorSpace'), csDict);
          page?.node.set(PDFName.of('Resources'), resDict);
        },
      }),
    );
    const okName = await validateBytes(await makeWithColorSpaceName(validName));
    expect(ruleIds(okName.violations)).not.toContain('R-STRUCT-LIMIT');
    const badName = await validateBytes(await makeWithColorSpaceName(invalidName));
    expect(ruleIds(badName.violations)).toContain('R-STRUCT-LIMIT');

    const okString = await stampBytes(await makeBasePdfBytes({
      content: `0 0 0 1 k 0 0 1 1 re f (${'a'.repeat(32767)}) Tj`,
    }));
    expect(ruleIds((await validateBytes(okString)).violations)).not.toContain('R-STRUCT-LIMIT');
    const badString = await stampBytes(await makeBasePdfBytes({
      content: `0 0 0 1 k 0 0 1 1 re f (${'a'.repeat(32768)}) Tj`,
    }));
    expect(ruleIds((await validateBytes(badString)).violations)).toContain('R-STRUCT-LIMIT');

    const okDepth = await stampBytes(await makeBasePdfBytes({
      content: `${'q '.repeat(28)}0 0 0 1 k 0 0 1 1 re f ${'Q '.repeat(28)}`,
    }));
    expect(ruleIds((await validateBytes(okDepth)).violations)).not.toContain('R-STRUCT-LIMIT');
    const badDepth = await stampBytes(await makeBasePdfBytes({
      content: `${'q '.repeat(29)}0 0 0 1 k 0 0 1 1 re f ${'Q '.repeat(29)}`,
    }));
    expect(ruleIds((await validateBytes(badDepth)).violations)).toContain('R-STRUCT-LIMIT');
  });

  it('qpdfCheck 옵션: 기본 비활성, true 통과, 비정상 종료·타임아웃·파일 경로 ENOENT 위반, spawn ENOENT 건너뜀', async () => {
    const bytes = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const dir = await tempDir();
    const filePath = join(dir, 'qpdf.pdf');
    await writeFile(filePath, bytes);
    const okExec = vi.fn(async () => ({}));
    const reportDefault = await validatePdfx4(filePath, { qpdfExecFile: okExec });
    expect(reportDefault.passed).toBe(true);
    expect(okExec).not.toHaveBeenCalled();

    const reportOk = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: okExec });
    expect(reportOk.passed).toBe(true);
    expect(okExec).toHaveBeenCalledWith('qpdf', ['--check', filePath]);

    const failExec = vi.fn(async () => {
      const error = new Error('qpdf failed') as Error & { stderr?: string; code?: number };
      error.code = 2;
      error.stderr = 'bad xref';
      throw error;
    });
    const reportFail = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: failExec });
    expect(reportFail.passed).toBe(false);
    expect(ruleIds(reportFail.violations)).toContain('V-QPDF-CHECK');

    // M-5: Empty stderr falls back to non-empty stdout
    const stdoutExec = vi.fn(async () => {
      const error = new Error('qpdf failed') as Error & { stderr?: string; stdout?: string };
      error.stderr = '';
      error.stdout = 'syntax error detail';
      throw error;
    });
    const reportStdout = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: stdoutExec });
    expect(reportStdout.violations.some((v) => v.ruleId === 'V-QPDF-CHECK' && v.message.includes('syntax error detail'))).toBe(true);

    const timeoutExec = vi.fn(async () => {
      const error = new Error('timed out') as Error & { killed?: boolean };
      error.killed = true;
      throw error;
    });
    const reportTimeout = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: timeoutExec });
    expect(reportTimeout.violations.some((v) => v.ruleId === 'V-QPDF-CHECK' && v.message.includes('timed out'))).toBe(true);

    // ENOENT inside error message (e.g. missing input path reported by qpdf) must NOT be skipped
    const pathEnoentExec = vi.fn(async () => {
      const error = new Error('open /tmp/missing.pdf: ENOENT') as Error & { stderr?: string; syscall?: string };
      error.syscall = 'open';
      throw error;
    });
    const reportPathEnoent = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: pathEnoentExec });
    expect(reportPathEnoent.passed).toBe(false);
    expect(ruleIds(reportPathEnoent.violations)).toContain('V-QPDF-CHECK');

    const enoentExec = vi.fn(async () => {
      const error = new Error('spawn qpdf ENOENT') as Error & { code?: string; syscall?: string };
      error.code = 'ENOENT';
      error.syscall = 'spawn qpdf';
      throw error;
    });
    const reportEnoent = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: enoentExec });
    expect(reportEnoent.passed).toBe(true);
    expect(ruleIds(reportEnoent.violations)).not.toContain('V-QPDF-CHECK');

    const warningExitExec = vi.fn(async () => {
      const error = new Error('qpdf exited with warnings') as Error & { code?: number; stderr?: string };
      error.code = 3;
      error.stderr = 'warning: minor issue';
      throw error;
    });
    const reportWarningExit = await validatePdfx4(filePath, { qpdfCheck: true, qpdfExecFile: warningExitExec });
    expect(reportWarningExit.passed).toBe(true);
    expect(ruleIds(reportWarningExit.violations)).not.toContain('V-QPDF-CHECK');

    // AD-11: renderer must not read PDFX4_QPDF_CHECK directly from process.env
    const prevEnv = process.env.PDFX4_QPDF_CHECK;
    process.env.PDFX4_QPDF_CHECK = 'true';
    try {
      const envExec = vi.fn(async () => ({}));
      const reportEnv = await validatePdfx4(filePath, { qpdfExecFile: envExec });
      expect(reportEnv.passed).toBe(true);
      expect(envExec).not.toHaveBeenCalled();
    } finally {
      if (prevEnv === undefined) delete process.env.PDFX4_QPDF_CHECK;
      else process.env.PDFX4_QPDF_CHECK = prevEnv;
    }
  });
});

const buildRawClassicPdf = (opts: {
  objects: string[];
  rootNum: number;
  infoNum?: number;
  trailerBody?: string;
  header?: string;
}): Buffer => {
  let text = opts.header ?? '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  opts.objects.forEach((body, index) => {
    const num = index + 1;
    offsets.push(Buffer.byteLength(text, 'latin1'));
    text += `${num} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(text, 'latin1');
  const count = opts.objects.length;
  text += `xref\n0 ${count + 1}\n`;
  text += '0000000000 65535 f \n';
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  const id = '<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>';
  const info = opts.infoNum !== undefined ? `/Info ${opts.infoNum} 0 R ` : '';
  const trailer = opts.trailerBody ?? `/ID [${id}]`;
  text += `trailer\n<< /Size ${count + 1} /Root ${opts.rootNum} 0 R ${info}${trailer} >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(text, 'latin1');
};

const PAGES_BODY = '<< /Type /Pages /Kids [] /Count 0 >>';
const CATALOG_BODY = '<< /Type /Catalog /Pages 2 0 R >>';

describe('validatePdfx4 — 헤더·xref·트레일러·카탈로그 오류 경로', () => {
  it('짧은 파일·잘못된 헤더·%PDF-1.67은 V-HEADER다', async () => {
    const short = await validateBytes(Buffer.from('%PDF', 'latin1'));
    expect(ruleIds(short.violations)).toContain('V-HEADER');

    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const wrongHeader = Buffer.from(Buffer.from(stamped).toString('latin1').replace('%PDF-1.6', '%PDF-1.5'), 'latin1');
    expect(ruleIds((await validateBytes(wrongHeader)).violations)).toContain('V-HEADER');

    const header167 = Buffer.from(Buffer.from(stamped).toString('latin1').replace('%PDF-1.6\n', '%PDF-1.67\n'), 'latin1');
    expect(ruleIds((await validateBytes(header167)).violations)).toContain('V-HEADER');
  });

  it('startxref가 없는 파일은 V-XREF다', async () => {
    const report = await validateBytes(Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\nno xref here', 'latin1'));
    expect(ruleIds(report.violations)).toContain('V-XREF');
  });

  it('트레일러 /Encrypt는 R-ENCRYPT와 V-XREF를 만든다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const encrypted = Buffer.from(stamped).toString('latin1').replace('/ID [', '/Encrypt 99 0 R /ID [');
    const report = await validateBytes(Buffer.from(encrypted, 'latin1'));
    expect(ruleIds(report.violations)).toContain('R-ENCRYPT');
    expect(ruleIds(report.violations)).toContain('V-XREF');
  });

  it('트레일러 /ID가 배열이 아니거나 항목이 16바이트 미만이면 V-ID다', async () => {
    const notArray = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID (<00112233445566778899aabbccddeeff>)',
    });
    expect(ruleIds((await validateBytes(notArray)).violations)).toContain('V-ID');

    const shortId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [<00> <00>]',
    });
    expect(ruleIds((await validateBytes(shortId)).violations)).toContain('V-ID');

    // Literal-string /ID entries (even >= 16 bytes) must be rejected as non-hex
    const literalId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [(0123456789abcdef) (0123456789abcdef)]',
    });
    const literalIdReport = await validateBytes(literalId);
    expect(literalIdReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('hex strings'))).toBe(true);

    // #XX-escaped /#49D key with hex strings passes V-ID
    const escapedId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/#49D [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]',
    });
    expect(ruleIds((await validateBytes(escapedId)).violations)).not.toContain('V-ID');

    // Subsequent value-position /ID must not overwrite valid top-level /ID check
    const valuePosId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] /Custom /ID',
    });
    expect(ruleIds((await validateBytes(valuePosId)).violations)).not.toContain('V-ID');

    // Preceding value-position /ID must not mask invalid top-level /ID
    const leadingValuePosId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/Custom /ID /ID [(0123456789abcdef) (0123456789abcdef)]',
    });
    const leadingValuePosReport = await validateBytes(leadingValuePosId);
    expect(leadingValuePosReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('hex strings'))).toBe(true);

    // Duplicate top-level /ID entries report V-ID even if the first entry is valid hex
    const dupId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] /ID [(0123456789abcdef) (0123456789abcdef)]',
    });
    const dupIdReport = await validateBytes(dupId);
    expect(dupIdReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('duplicate /ID'))).toBe(true);
    expect(dupIdReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('hex strings'))).toBe(true);

    // Duplicate valid hex /ID entries still fail V-ID duplicate check
    const dupValidId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]',
    });
    const dupValidIdReport = await validateBytes(dupValidId);
    expect(dupValidIdReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('duplicate /ID'))).toBe(true);

    // L-2: Duplicate /ID where first entry is non-hex and second entry is valid hex still reports hex strings
    const dupBadFirstId = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
      trailerBody: '/ID [(0123456789abcdef) (0123456789abcdef)] /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]',
    });
    const dupBadFirstReport = await validateBytes(dupBadFirstId);
    expect(dupBadFirstReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('duplicate /ID'))).toBe(true);
    expect(dupBadFirstReport.violations.some((v) => v.ruleId === 'V-ID' && v.message.includes('hex strings'))).toBe(true);
  });

  it('카탈로그 객체가 사전이 아니거나 /Type이 /Catalog가 아니면 V-CATALOG-OI다', async () => {
    const pdf = buildRawClassicPdf({ objects: ['123'], rootNum: 1 });
    const report = await validateBytes(pdf);
    expect(report.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('not a /Catalog'))).toBe(true);

    const pdf2 = buildRawClassicPdf({ objects: ['<< /Type /Pages /Pages 2 0 R >>', PAGES_BODY], rootNum: 1 });
    const report2 = await validateBytes(pdf2);
    expect(report2.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('not a /Catalog'))).toBe(true);
  });

  it('트레일러 /Info가 없거나 해석 불가능하면 V-INFO다', async () => {
    const missing = buildRawClassicPdf({ objects: [CATALOG_BODY, PAGES_BODY], rootNum: 1 });
    expect(ruleIds((await validateBytes(missing)).violations)).toContain('V-INFO');

    const free = buildRawClassicPdf({ objects: [CATALOG_BODY, PAGES_BODY], rootNum: 1, infoNum: 99 });
    expect(ruleIds((await validateBytes(free)).violations)).toContain('V-INFO');

    const bad = buildRawClassicPdf({ objects: [CATALOG_BODY, PAGES_BODY, '123'], rootNum: 1, infoNum: 3 });
    const report = await validateBytes(bad);
    expect(report.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('Info dictionary is missing'))).toBe(true);
  });

  it('유효한 /TrimBox 옆의 잘못된 /ArtBox, BleedBox/CropBox 포함 관계, 간접 참조를 검증한다', async () => {
    const badBleed = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.setBleedBox(-10, -10, 220, 120);
      },
    }));
    expect(ruleIds((await validateBytes(badBleed)).violations)).toContain('V-BOXES');

    const badCrop = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        page?.setBleedBox(0, 0, 200, 100);
        page?.setCropBox(10, 10, 180, 80);
      },
    }));
    expect(ruleIds((await validateBytes(badCrop)).violations)).toContain('V-BOXES');

    const malformedArt = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      trimBox: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.node.set(PDFName.of('ArtBox'), doc.context.obj([0, 0]));
      },
    }));
    expect(ruleIds((await validateBytes(malformedArt)).violations)).toContain('V-BOXES');

    const indirectTrim = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      trimBox: false,
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        const trimRef = doc.context.register(doc.context.obj([0, 0, 200, 100]));
        page?.node.set(PDFName.of('TrimBox'), trimRef);
      },
    }));
    expect((await validateBytes(indirectTrim)).passed).toBe(true);

    // 2-hop indirect /TrimBox and 2-hop indirect stream /Length (on page /Contents) resolve cleanly
    const twoHopBase = Buffer.from(await stampBytes(await makeBasePdfBytes({
      trimBox: false,
      content: '0 0 0 1 k 0 0 10 10 re f',
    })));
    const twoHopText = twoHopBase.toString('latin1');
    const sizeMatch = /\/Size (\d+)/.exec(twoHopText);
    const nextNum = Number(sizeMatch?.[1] ?? 0);
    const xrefIdx = twoHopText.lastIndexOf('\nxref\n');
    const beforeXref = twoHopText.slice(0, xrefIdx + 1);
    const afterXref = twoHopText.slice(xrefIdx + 1).replace(`/Size ${nextNum}`, `/Size ${nextNum + 5}`);
    const streamPayload = '0 0 0 1 k 0 0 10 10 re f';
    const withTwoHopRefs = beforeXref
      .replace(
        /\/MediaBox \[ ?0 0 200 100 ?\]/,
        `/MediaBox [ 0 0 200 100 ] /TrimBox ${nextNum} 0 R`,
      )
      .replace(
        /\/Contents \d+ 0 R/,
        `/Contents ${nextNum + 4} 0 R`,
      );
    expect(withTwoHopRefs).toContain(`/TrimBox ${nextNum} 0 R`);
    expect(withTwoHopRefs).toContain(`/Contents ${nextNum + 4} 0 R`);
    const extraObjs = [
      `${nextNum} 0 obj\n${nextNum + 1} 0 R\nendobj\n`,
      `${nextNum + 1} 0 obj\n[ 0 0 200 100 ]\nendobj\n`,
      `${nextNum + 2} 0 obj\n${nextNum + 3} 0 R\nendobj\n`,
      `${nextNum + 3} 0 obj\n${streamPayload.length}\nendobj\n`,
      `${nextNum + 4} 0 obj\n<< /Length ${nextNum + 2} 0 R >>\nstream\n${streamPayload}\nendstream\nendobj\n`,
    ].join('');
    const twoHopFull = rebuildXref(`${withTwoHopRefs}${extraObjs}${afterXref}`);
    const twoHopReport = await validateBytes(twoHopFull);
    expect(twoHopReport.violations).toEqual([]);
    expect(twoHopReport.passed).toBe(true);
  });

  it('Info /GTS_PDFXVersion Name 타입·잘못된 달력 날짜·타임존 오프셋·퇴화 TrimBox·UTF-16LE BOM을 검증한다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const nameVersion = Buffer.from(text.replace('/GTS_PDFXVersion (PDF/X-4)', '/GTS_PDFXVersion /PDF/X-4 '), 'latin1');
    expect(ruleIds((await validateBytes(nameVersion)).violations)).toContain('V-INFO');

    const badRollover = VALID_XMP.toString('utf8').replace('2026-12-24T03:04:05Z', '2026-02-31T03:04:05Z');
    const rolloverReport = await validateBytes(await stampBytes(
      await makeBasePdfBytes({ withFont: true }),
      Buffer.from(badRollover, 'utf8'),
    ));
    expect(ruleIds(rolloverReport.violations)).toContain('V-XMP');

    const badTz = VALID_XMP.toString('utf8').replace('2026-12-24T03:04:05Z', '2026-12-24T03:04:05+25:00');
    const tzReport = await validateBytes(await stampBytes(
      await makeBasePdfBytes({ withFont: true }),
      Buffer.from(badTz, 'utf8'),
    ));
    expect(ruleIds(tzReport.violations)).toContain('V-XMP');

    // Valid XMP offset +09:00 equivalent to UTC 03:04:05Z passes crosswalk
    const validTzXmp = VALID_XMP.toString('utf8').replaceAll('2026-12-24T03:04:05Z', '2026-12-24T12:04:05+09:00');
    const validTzReport = await validateBytes(await stampBytes(
      await makeBasePdfBytes({ withFont: true }),
      Buffer.from(validTzXmp, 'utf8'),
    ));
    expect(validTzReport.passed).toBe(true);

    // Year 0050 (0000-0099) must NOT be mapped to 1950 by Date.UTC
    const year0050Xmp = VALID_XMP.toString('utf8').replaceAll('2026-12-24T03:04:05Z', '0050-12-24T03:04:05Z');
    const year0050Stamped = Buffer.from(
      await stampBytes(await makeBasePdfBytes({ withFont: true }), Buffer.from(year0050Xmp, 'utf8')),
    ).toString('latin1').replaceAll('(D:20261224030405Z)', '(D:00501224030405Z)');
    expect((await validateBytes(rebuildXref(year0050Stamped))).passed).toBe(true);

    const year1950Xmp = VALID_XMP.toString('utf8').replaceAll('2026-12-24T03:04:05Z', '1950-12-24T03:04:05Z');
    const year1950Mismatch = Buffer.from(
      await stampBytes(await makeBasePdfBytes({ withFont: true }), Buffer.from(year1950Xmp, 'utf8')),
    ).toString('latin1').replaceAll('(D:20261224030405Z)', '(D:00501224030405Z)');
    const yearMismatchReport = await validateBytes(rebuildXref(year1950Mismatch));
    expect(yearMismatchReport.violations.some((v) => v.ruleId === 'V-INFO' && v.message.includes('does not match XMP'))).toBe(true);

    const degTrim = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      trimBox: false,
      onDoc: (doc) => {
        doc.getPages()[0]?.node.set(PDFName.of('TrimBox'), doc.context.obj([10, 10, 10, 50]));
      },
    }));
    expect(ruleIds((await validateBytes(degTrim)).violations)).toContain('V-BOXES');

    const utf16LeRaw = buildRawClassicPdf({
      objects: [
        CATALOG_BODY,
        PAGES_BODY,
        '<< /Title (t) /GTS_PDFXVersion <FFFE500044004600> /Trapped /False >>',
      ],
      rootNum: 1,
      infoNum: 3,
    });
    expect(ruleIds((await validateBytes(utf16LeRaw)).violations)).toContain('V-INFO');
  });
});

describe('validatePdfx4 — OutputIntent·박스', () => {
  it('OutputIntent가 0개이거나 RegistryName/식별자가 잘못되면 V-CATALOG-OI다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');

    expect(ruleIds((await validateBytes(Buffer.from(text.replace('/S /GTS_PDFX', '/S /GTS_PDFY'), 'latin1'))).violations)).toContain('V-CATALOG-OI');
    expect(ruleIds((await validateBytes(Buffer.from(text.replace('(http://www.color.org)', '(http://abc.color.org)'), 'latin1'))).violations)).toContain('V-CATALOG-OI');
    expect(ruleIds((await validateBytes(Buffer.from(text.replace('(JC200103)', '()        '), 'latin1'))).violations)).toContain('V-CATALOG-OI');

    const registryLine = '/RegistryName (http://www.color.org)\n';
    expect(ruleIds((await validateBytes(Buffer.from(text.replace(registryLine, ' '.repeat(registryLine.length)), 'latin1'))).violations)).toContain('V-CATALOG-OI');

    // Dangling /GTS_PDFXVersion, /OutputConditionIdentifier, and /RegistryName must not double-report missing/empty
    const danglingInfo = rebuildXref(text.replace('/GTS_PDFXVersion (PDF/X-4)', '/GTS_PDFXVersion 999 0 R'));
    const danglingInfoViolations = (await validateBytes(danglingInfo)).violations.filter((v) => v.ruleId === 'V-INFO');
    expect(danglingInfoViolations.some((v) => v.message.includes('GTS_PDFXVersion error'))).toBe(true);
    expect(danglingInfoViolations.some((v) => v.message.includes('must be PDF/X-4'))).toBe(false);

    const danglingOi = rebuildXref(
      text
        .replace('/OutputConditionIdentifier (JC200103)', '/OutputConditionIdentifier 998 0 R')
        .replace('/RegistryName (http://www.color.org)', '/RegistryName 999 0 R'),
    );
    const danglingOiViolations = (await validateBytes(danglingOi)).violations.filter((v) => v.ruleId === 'V-CATALOG-OI');
    expect(danglingOiViolations.some((v) => v.message.includes('OutputConditionIdentifier:'))).toBe(true);
    expect(danglingOiViolations.some((v) => v.message.includes('missing or empty'))).toBe(false);
    expect(danglingOiViolations.some((v) => v.message.includes('RegistryName:'))).toBe(true);
    expect(danglingOiViolations.some((v) => v.message.includes('OutputIntent /Info is required'))).toBe(false);

    // Dangling OutputIntent /Info when RegistryName is absent reports only the resolution error (no double violation)
    const danglingOiInfo = rebuildXref(
      text
        .replace('/RegistryName (http://www.color.org)', '/Info 997 0 R'),
    );
    const danglingOiInfoViolations = (await validateBytes(danglingOiInfo)).violations.filter((v) => v.ruleId === 'V-CATALOG-OI');
    expect(danglingOiInfoViolations.some((v) => v.message.includes('OutputIntent /Info:'))).toBe(true);
    expect(danglingOiInfoViolations.some((v) => v.message.includes('OutputIntent /Info is required'))).toBe(false);

    // M-3: OutputIntent /Type with a non-/OutputIntent value emits V-CATALOG-OI
    const badOiType = rebuildXref(text.replace('/Type /OutputIntent', '/Type /WrongIntent'));
    const badOiTypeViolations = (await validateBytes(badOiType)).violations.filter((v) => v.ruleId === 'V-CATALOG-OI');
    expect(badOiTypeViolations).toHaveLength(1);
    expect(badOiTypeViolations[0]?.message).toContain('OutputIntent /Type must be /OutputIntent');

    // L-1: Dangling /Type on OutputIntent reports only the resolution error (no double violation)
    const danglingOiType = rebuildXref(text.replace('/Type /OutputIntent', '/Type 996 0 R'));
    const danglingOiTypeViolations = (await validateBytes(danglingOiType)).violations.filter((v) => v.ruleId === 'V-CATALOG-OI');
    expect(danglingOiTypeViolations).toHaveLength(1);
    expect(danglingOiTypeViolations[0]?.message).toContain('OutputIntent /Type:');

    // L-1: Single violation for dangling Info /Trapped, Info /Title, Metadata /Type & /Subtype,
    // DestOutputProfile /N, and invalid UTF-16 OutputIntent /RegistryName
    const danglingTrapped = (await validateBytes(rebuildXref(text.replace('/Trapped /False', '/Trapped 995 0 R')))).violations
      .filter((v) => v.ruleId === 'V-INFO');
    expect(danglingTrapped).toHaveLength(1);
    expect(danglingTrapped[0]?.message).toContain('Info Trapped error:');

    const danglingTitle = (await validateBytes(rebuildXref(text.replace('/Trapped /False', '/Trapped /False\n/Title 994 0 R')))).violations
      .filter((v) => v.ruleId === 'V-INFO');
    expect(danglingTitle).toHaveLength(1);
    expect(danglingTitle[0]?.message).toContain('Info Title error:');

    const badUtf16Registry = (await validateBytes(rebuildXref(
      text.replace('/RegistryName (http://www.color.org)', '/RegistryName <FEFF00>'),
    ))).violations.filter((v) => v.ruleId === 'V-CATALOG-OI');
    expect(badUtf16Registry).toHaveLength(1);
    expect(badUtf16Registry[0]?.message).toContain('OutputIntent /RegistryName:');

    const danglingN = (await validateBytes(rebuildXref(text.replace('/N 4\n/Length', '/N 993 0 R\n/Length')))).violations
      .filter((v) => v.ruleId === 'V-ICC');
    expect(danglingN).toHaveLength(1);
    expect(danglingN[0]?.message).toContain('OutputIntent /DestOutputProfile/N:');

    const danglingMdType = (await validateBytes(rebuildXref(text.replace('/Type /Metadata', '/Type 992 0 R')))).violations
      .filter((v) => v.ruleId === 'V-XMP');
    expect(danglingMdType).toHaveLength(1);
    expect(danglingMdType[0]?.message).toContain('Catalog /Metadata/Type:');

    const danglingMdSubtype = (await validateBytes(rebuildXref(text.replace('/Subtype /XML', '/Subtype 991 0 R')))).violations
      .filter((v) => v.ruleId === 'V-XMP');
    expect(danglingMdSubtype).toHaveLength(1);
    expect(danglingMdSubtype[0]?.message).toContain('Catalog /Metadata/Subtype:');

    // L-9: Whitespace-only Info /Producer fails V-INFO
    const wsProducer = (await validateBytes(rebuildXref(text.replace('/Producer (publix-test)', '/Producer (   )')))).violations
      .filter((v) => v.ruleId === 'V-INFO');
    expect(wsProducer.some((v) => v.message.includes('Info Producer is missing'))).toBe(true);

    // Oversized stream /Length > DEFAULT_MAX_DECODED_STREAM_BYTES is rejected before readExact allocates
    const dir = await tempDir();
    const hugeStreamPath = join(dir, 'huge-stream.pdf');
    const hugeLen = DEFAULT_MAX_DECODED_STREAM_BYTES + 1;
    const hHeader = Buffer.from('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const hObj1 = Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Metadata 3 0 R >>\nendobj\n', 'latin1');
    const hObj2 = Buffer.from('2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n', 'latin1');
    const hObj3Prefix = Buffer.from(`3 0 obj\n<< /Type /Metadata /Subtype /XML /Length ${hugeLen} >>\nstream\n`, 'latin1');
    const hObj3Suffix = Buffer.from('\nendstream\nendobj\n', 'latin1');
    const off1 = hHeader.length;
    const off2 = off1 + hObj1.length;
    const off3 = off2 + hObj2.length;
    const xrefStart = off3 + hObj3Prefix.length + hugeLen + hObj3Suffix.length;
    const hTail = Buffer.from(
      `xref\n0 4\n${FREE_XREF_ENTRY}${[off1, off2, off3].map(formatClassicXrefEntry).join('')}trailer\n<< /Size 4 /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n${xrefStart}\n%%EOF\n`,
      'latin1',
    );
    const hugeHandle = await open(hugeStreamPath, 'w');
    try {
      await hugeHandle.write(Buffer.concat([hHeader, hObj1, hObj2, hObj3Prefix]), 0, hHeader.length + hObj1.length + hObj2.length + hObj3Prefix.length, 0);
      await hugeHandle.write(hObj3Suffix, 0, hObj3Suffix.length, off3 + hObj3Prefix.length + hugeLen);
      await hugeHandle.write(hTail, 0, hTail.length, xrefStart);
    } finally {
      await hugeHandle.close();
    }
    const hugeReport = await validatePdfx4(hugeStreamPath);
    expect(hugeReport.violations.some((v) => v.ruleId === 'V-XMP' && v.message.includes('exceeds limit'))).toBe(true);
  });

  it('페이지 박스 위반은 V-BOXES다', async () => {
    const both = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => { doc.getPages()[0]?.setArtBox(0, 0, 200, 100); },
    }));
    expect(ruleIds((await validateBytes(both)).violations)).toContain('V-BOXES');

    const outside = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => { doc.getPages()[0]?.setTrimBox(-50, -50, 50, 50); },
    }));
    expect(ruleIds((await validateBytes(outside)).violations)).toContain('V-BOXES');

    const noMedia = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => { doc.getPages()[0]?.node.delete(PDFName.of('MediaBox')); },
    }));
    expect(ruleIds((await validateBytes(noMedia)).violations)).toContain('V-BOXES');

    // Inherited MediaBox from parent /Pages node passes
    const inheritedMedia = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        page?.node.delete(PDFName.of('MediaBox'));
        doc.catalog.lookup(PDFName.of('Pages'), PDFDict).set(PDFName.of('MediaBox'), doc.context.obj([0, 0, 200, 100]));
      },
    }));
    expect((await validateBytes(inheritedMedia)).passed).toBe(true);

    // Reversed box coordinates are normalized and pass
    const reversedTrim = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      trimBox: false,
      onDoc: (doc) => {
        doc.getPages()[0]?.node.set(PDFName.of('TrimBox'), doc.context.obj([200, 100, 0, 0]));
      },
    }));
    expect((await validateBytes(reversedTrim)).passed).toBe(true);

    // L-4: Explicit null for /ArtBox beside valid /TrimBox is treated as absent (ISO 32000-1 §7.3.9)
    const nullArtBox = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.node.set(PDFName.of('ArtBox'), doc.context.obj(null));
      },
    }));
    expect((await validateBytes(nullArtBox)).passed).toBe(true);

    // Multiple GTS_PDFX OutputIntents fail V-CATALOG-OI
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const oiMatch = /\/OutputIntents \[(\d+ 0 R)\]/.exec(text);
    const dupOiText = text.replace(/\/OutputIntents \[\d+ 0 R\]/, `/OutputIntents [${oiMatch?.[1] ?? '0 0 R'} ${oiMatch?.[1] ?? '0 0 R'}]`);
    const dupOiReport = await validateBytes(rebuildXref(dupOiText));
    expect(dupOiReport.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('exactly one'))).toBe(true);

    // Dangling indirect ref inside /OutputIntents alongside valid GTS_PDFX fails V-CATALOG-OI
    const danglingOiText = text.replace(/\/OutputIntents \[\d+ 0 R\]/, `/OutputIntents [999 0 R ${oiMatch?.[1] ?? '0 0 R'}]`);
    const danglingOiReport = await validateBytes(rebuildXref(danglingOiText));
    expect(danglingOiReport.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('dangling'))).toBe(true);

    // Stream inside /OutputIntents fails V-CATALOG-OI
    const streamOiPdf = buildRawClassicPdf({
      objects: [
        '<< /Type /Catalog /Pages 2 0 R /OutputIntents [3 0 R] >>',
        PAGES_BODY,
        '<< /Type /OutputIntent /S /GTS_PDFX /Length 2 >>\nstream\nhi\nendstream',
      ],
      rootNum: 1,
    });
    const streamOiReport = await validateBytes(streamOiPdf);
    expect(streamOiReport.violations.some((v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('must be a dictionary'))).toBe(true);

    // Dangling indirect ref inside page resources fails cleanly (never silently null)
    const danglingPdf = await stampBytes(await makeBasePdfBytes({
      content: '0 0 0 1 k 0 0 10 10 re f',
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        const res = PDFDict.withContext(doc.context);
        const cs = PDFDict.withContext(doc.context);
        cs.set(PDFName.of('CS1'), doc.context.obj([PDFName.of('ICCBased'), doc.context.nextRef()]));
        res.set(PDFName.of('ColorSpace'), cs);
        page?.node.set(PDFName.of('Resources'), res);
      },
    }));
    const danglingReport = await validateBytes(danglingPdf);
    expect(danglingReport.passed).toBe(false);
    expect(danglingReport.violations.some((v) => v.message.toLowerCase().includes('dangling'))).toBe(true);

    // Catalog missing /Pages returns passed:false without throwing uncaught
    const missingPagesRaw = buildRawClassicPdf({
      objects: ['<< /Type /Catalog >>'],
      rootNum: 1,
    });
    const missingPagesReport = await validateBytes(missingPagesRaw);
    expect(missingPagesReport.passed).toBe(false);
    expect(ruleIds(missingPagesReport.violations)).toContain('V-BOXES');

    // spotColorPolicy: 'preserve' end-to-end accepts valid Separation spot color while default rejects it
    const spotPdf = await stampBytes(await makeBasePdfBytes({
      content: '0 0 0 1 k 0 0 10 10 re f',
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        const sep = doc.context.obj([
          PDFName.of('Separation'),
          PDFName.of('PANTONE 185 C'),
          PDFName.of('DeviceCMYK'),
          doc.context.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0.9, 0.8, 0], N: 1 }),
        ]);
        const csDict = PDFDict.withContext(doc.context);
        csDict.set(PDFName.of('CS1'), sep);
        const resDict = PDFDict.withContext(doc.context);
        resDict.set(PDFName.of('ColorSpace'), csDict);
        page?.node.set(PDFName.of('Resources'), resDict);
      },
    }));
    const preserveReport = await validateBytes(spotPdf, { spotColorPolicy: 'preserve' });
    expect(preserveReport.violations).toEqual([]);
    expect(preserveReport.passed).toBe(true);
    const convertReport = await validateBytes(spotPdf);
    expect(ruleIds(convertReport.violations)).toContain('R-CS-SPOT');
  });

  it('스왑된 objNum 헤더·공백만 있는 OutputIntent·선택적 Info null·스트림 rawKeys·사전 키 충돌·다중 저자·0페이지·절단 XMP를 검증한다', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');

    // 1. Swapped objNum header in xref fails with V-XREF
    const header = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
    const objA = '2 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    const objB = '1 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n';
    const offA = header.length;
    const offB = offA + objA.length;
    const swappedXrefStart = offB + objB.length;
    const swappedPdf = Buffer.from(
      `${header}${objA}${objB}xref\n0 3\n${FREE_XREF_ENTRY}${formatClassicXrefEntry(offA)}${formatClassicXrefEntry(offB)}trailer\n<< /Size 3 /Root 1 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] >>\nstartxref\n${swappedXrefStart}\n%%EOF\n`,
      'latin1',
    );
    const swappedReport = await validateBytes(swappedPdf);
    expect(swappedReport.violations.some((v) => v.ruleId === 'V-XREF' && v.message.includes('Object header mismatch'))).toBe(true);

    // 2. Whitespace-only OutputConditionIdentifier and /Info (when RegistryName absent) emit V-CATALOG-OI
    const wsOci = rebuildXref(text.replace('/OutputConditionIdentifier (JC200103)', '/OutputConditionIdentifier (   )'));
    expect((await validateBytes(wsOci)).violations.some(
      (v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('OutputConditionIdentifier is missing or empty'),
    )).toBe(true);

    const wsOiInfo = rebuildXref(text.replace('/RegistryName (http://www.color.org)', '/Info (   )'));
    expect((await validateBytes(wsOiInfo)).violations.some(
      (v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('OutputIntent /Info is required'),
    )).toBe(true);

    // 3. Explicit null on optional Info keys (/Title, /Author) does not emit V-INFO
    const nullInfo = rebuildXref(text.replace('/Trapped /False', '/Title null\n/Author null\n/Trapped /False'));
    expect((await validateBytes(nullInfo)).violations.filter((v) => v.ruleId === 'V-INFO')).toEqual([]);

    // 4. Dictionary raw-byte key collision reports V-XREF
    const collisionPdf = rebuildXref(
      text.replace('/Trapped /False', '/#C3#A9 1\n/#E9 2\n/Trapped /False'),
    );
    expect((await validateBytes(collisionPdf)).violations.some(
      (v) => v.ruleId === 'V-XREF' && v.message.includes('dictionary key collision'),
    )).toBe(true);

    // 5. rawKeys preserved on stream node: 127 raw #FF bytes on Form XObject stream dict
    //    must NOT trigger false R-STRUCT-LIMIT (UTF-8 encoded length would be 254 bytes without rawKeys).
    const raw127Key = '#FF'.repeat(127);
    const streamRawKeysBase = await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        const page = doc.getPages()[0];
        const formDict = doc.context.obj({
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 10, 10],
        });
        formDict.set(PDFName.of(raw127Key), PDFNumber.of(1));
        const formRef = doc.context.register(PDFRawStream.of(formDict, Buffer.from('q Q', 'latin1')));
        const xobjDict = PDFDict.withContext(doc.context);
        xobjDict.set(PDFName.of('Fm1'), formRef);
        const resDict = PDFDict.withContext(doc.context);
        resDict.set(PDFName.of('XObject'), xobjDict);
        page?.node.set(PDFName.of('Resources'), resDict);
      },
    });
    const streamRawKeysReport = await validateBytes(await stampBytes(streamRawKeysBase));
    expect(ruleIds(streamRawKeysReport.violations)).not.toContain('R-STRUCT-LIMIT');

    // Escaped stream dict key collision also reports V-XREF
    const streamCollisionPdf = rebuildXref(
      text.replace('/Subtype /XML', '/Subtype /XML\n/#C3#A9 1\n/#E9 2'),
    );
    expect((await validateBytes(streamCollisionPdf)).violations.some(
      (v) => v.ruleId === 'V-XREF' && v.message.includes('dictionary key collision'),
    )).toBe(true);

    // 6. Multi-author dc:creator rdf:Seq with >= 1 rdf:li passes XMP validation
    const multiAuthorXmp = Buffer.from(
      VALID_XMP.toString('utf8').replace(
        '</rdf:Description>',
        '<dc:creator><rdf:Seq><rdf:li>Alice</rdf:li><rdf:li>Bob</rdf:li></rdf:Seq></dc:creator></rdf:Description>',
      ),
      'utf8',
    );
    const multiAuthorReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), multiAuthorXmp));
    expect(multiAuthorReport.violations).toEqual([]);
    expect(multiAuthorReport.passed).toBe(true);

    // 7. 0-page PDF emits V-BOXES
    const zeroPagePdf = buildRawClassicPdf({
      objects: [CATALOG_BODY, PAGES_BODY],
      rootNum: 1,
    });
    const zeroPageReport = await validateBytes(zeroPagePdf);
    expect(zeroPageReport.violations.some(
      (v) => v.ruleId === 'V-BOXES' && v.message.includes('at least one page'),
    )).toBe(true);

    // 8. Truncated XMP emits XML parse error without redundant xpacket PI count violation
    const truncatedXmp = Buffer.from(
      VALID_XMP.toString('utf8').slice(0, VALID_XMP.toString('utf8').indexOf('</rdf:RDF>')),
      'utf8',
    );
    const truncReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), truncatedXmp));
    const xmpViolations = truncReport.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(xmpViolations.some((v) => v.message.includes('XML parse error'))).toBe(true);
    expect(xmpViolations.some((v) => v.message.includes('xpacket processing instructions'))).toBe(false);

    // 9. dc:creator as attribute on rdf:Description emits V-XMP
    const attrCreatorXmp = Buffer.from(
      VALID_XMP.toString('utf8').replace(
        '<rdf:Description rdf:about=""',
        '<rdf:Description rdf:about="" dc:creator="Alice"',
      ),
      'utf8',
    );
    const attrCreatorReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), attrCreatorXmp));
    expect(attrCreatorReport.passed).toBe(false);
    expect(attrCreatorReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('dc:creator') && v.message.includes('attribute'),
    )).toBe(true);
  });

  it('non-numeric DestOutputProfile /N reports node kind instead of missing [M-4]', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const modified = rebuildXref(text.replace('/N 4\n/Length', '/N /Four\n/Length'));
    const report = await validateBytes(modified);
    expect(report.passed).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-ICC' && v.message.includes('DestOutputProfile /N must be 4 (got name)'),
    )).toBe(true);
  });

  it('rejects non-whitespace content outside x:xmpmeta inside xpacket [L-6]', async () => {
    const validText = VALID_XMP.toString('utf8');
    const beforeRootXmp = Buffer.from(
      validText.replace('<x:xmpmeta', '<!-- stray comment --><x:xmpmeta'),
      'utf8',
    );
    const afterRootXmp = Buffer.from(
      validText.replace('</x:xmpmeta>', '</x:xmpmeta><!-- trailing comment -->'),
      'utf8',
    );

    const beforeReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), beforeRootXmp));
    expect(beforeReport.passed).toBe(false);
    expect(beforeReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('only whitespace outside x:xmpmeta'),
    )).toBe(true);

    const afterReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), afterRootXmp));
    expect(afterReport.passed).toBe(false);
    expect(afterReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('only whitespace outside x:xmpmeta'),
    )).toBe(true);

    // Comment spoofing containing literal <x:xmpmeta / </x:xmpmeta> tags must still fail V-XMP
    const spoofedXmp = Buffer.from(
      validText
        .replace('<x:xmpmeta', '<!-- <x:xmpmeta --><x:xmpmeta')
        .replace('</x:xmpmeta>', '</x:xmpmeta><!-- </x:xmpmeta> -->'),
      'utf8',
    );
    const spoofedReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), spoofedXmp));
    expect(spoofedReport.passed).toBe(false);
    expect(spoofedReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('only whitespace outside x:xmpmeta'),
    )).toBe(true);

    // CDATA inside scalar property must fail V-XMP
    const cdataXmp = Buffer.from(
      validText.replace(/<pdf:Producer>[^<]*<\/pdf:Producer>/, '<pdf:Producer><![CDATA[publix-test]]></pdf:Producer>'),
      'utf8',
    );
    const cdataReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), cdataXmp));
    expect(cdataReport.passed).toBe(false);
    expect(cdataReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('CDATA'),
    )).toBe(true);

    // xmp:MetadataDate < xmp:ModifyDate is reported under V-XMP even when /Info is omitted
    const mismatchDateXmp = Buffer.from(
      validText.replace(
        /<xmp:MetadataDate>[^<]*<\/xmp:MetadataDate>/,
        '<xmp:MetadataDate>2020-01-01T00:00:00Z</xmp:MetadataDate>',
      ),
      'utf8',
    );
    const noInfoPdf = buildRawClassicPdf({
      objects: [
        '<< /Type /Catalog /Pages 2 0 R /Metadata 3 0 R >>',
        PAGES_BODY,
        `<< /Type /Metadata /Subtype /XML /Length ${mismatchDateXmp.length} >>\nstream\n${mismatchDateXmp.toString('latin1')}\nendstream`,
      ],
      rootNum: 1,
    });
    const mismatchReport = await validateBytes(noInfoPdf);
    expect(mismatchReport.passed).toBe(false);
    expect(mismatchReport.violations.some(
      (v) => v.ruleId === 'V-XMP' && v.message.includes('MetadataDate must not precede xmp:ModifyDate'),
    )).toBe(true);
  });
});


describe('PX4-F6: XMP pdfaExtension:schemas structural validation', () => {
  const CUSTOM_NS = 'http://example.com/ns/custom/';
  const SCHEMA_BLOCK = (prefixField: string, propertyName = 'Declared') => `
   <pdfaExtension:schemas>
    <rdf:Bag>
     <rdf:li rdf:parseType="Resource">
      <pdfaSchema:schema>Custom Schema</pdfaSchema:schema>
      <pdfaSchema:namespaceURI>${CUSTOM_NS}</pdfaSchema:namespaceURI>
      ${prefixField}
      <pdfaSchema:property>
       <rdf:Seq>
        <rdf:li rdf:parseType="Resource">
         <pdfaProperty:name>${propertyName}</pdfaProperty:name>
         <pdfaProperty:valueType>Text</pdfaProperty:valueType>
         <pdfaProperty:category>external</pdfaProperty:category>
         <pdfaProperty:description>Custom property</pdfaProperty:description>
        </rdf:li>
       </rdf:Seq>
      </pdfaSchema:property>
     </rdf:li>
    </rdf:Bag>
   </pdfaExtension:schemas>`;

  const buildXmp = (args: {
    extraDescriptionXml?: string;
    extraRdfXml?: string;
    extraXmpmetaXml?: string;
    extraNamespaces?: string;
  }): Buffer => {
    const base = VALID_XMP.toString('utf8');
    const namespaces = [
      'xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/"',
      'xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#"',
      'xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#"',
      'xmlns:custom="http://example.com/ns/custom/"',
      args.extraNamespaces ?? '',
    ].join(' ');
    let xml = base.replace(
      'xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">',
      `xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/" ${namespaces}>`,
    );
    if (args.extraDescriptionXml !== undefined) {
      xml = xml.replace('</rdf:Description>', `${args.extraDescriptionXml}\n  </rdf:Description>`);
    }
    if (args.extraRdfXml !== undefined) {
      xml = xml.replace('</rdf:RDF>', `${args.extraRdfXml}\n </rdf:RDF>`);
    }
    if (args.extraXmpmetaXml !== undefined) {
      xml = xml.replace('</x:xmpmeta>', `${args.extraXmpmetaXml}\n</x:xmpmeta>`);
    }
    return Buffer.from(xml, 'utf8');
  };

  it('rejects fake namespaceURI inside an XML comment', async () => {
    const xmp = buildXmp({
      extraDescriptionXml: `<!-- ${SCHEMA_BLOCK('<pdfaSchema:prefix>custom</pdfaSchema:prefix>')} --><custom:Declared>ok</custom:Declared>`,
    });
    const report = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), xmp));
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && /unsupported namespace|not declared/.test(v.message))).toBe(true);
  });

  it('rejects pdfaExtension:schemas outside rdf:Description', async () => {
    const xmp = buildXmp({
      extraDescriptionXml: '<custom:Declared>ok</custom:Declared>',
      extraRdfXml: SCHEMA_BLOCK('<pdfaSchema:prefix>custom</pdfaSchema:prefix>'),
    });
    const report = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), xmp));
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && /unsupported namespace|not declared|only rdf:Description/.test(v.message))).toBe(true);
  });

  it('rejects a schema missing required pdfaSchema:prefix', async () => {
    const xmp = buildXmp({
      extraDescriptionXml: `${SCHEMA_BLOCK('')}<custom:Declared>ok</custom:Declared>`,
    });
    const report = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), xmp));
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && v.message.includes('pdfaSchema:prefix'))).toBe(true);
  });

  it('rejects a custom property not declared in the schema', async () => {
    const xmp = buildXmp({
      extraDescriptionXml: `${SCHEMA_BLOCK('<pdfaSchema:prefix>custom</pdfaSchema:prefix>')}<custom:Undeclared>bad</custom:Undeclared>`,
    });
    const report = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), xmp));
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && v.message.includes('not declared in pdfaExtension schema'))).toBe(true);
  });

  it('accepts a complete element-form and attribute-form pdfaExtension schema with declared properties', async () => {
    const elementForm = buildXmp({
      extraDescriptionXml: `${SCHEMA_BLOCK('<pdfaSchema:prefix>custom</pdfaSchema:prefix>')}<custom:Declared>ok</custom:Declared>`,
    });
    const elementReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), elementForm));
    expect(elementReport.violations.filter((v) => v.ruleId === 'V-XMP')).toEqual([]);
    expect(elementReport.passed).toBe(true);

    const attributeForm = buildXmp({
      extraDescriptionXml: `
   <pdfaExtension:schemas>
    <rdf:Bag>
     <rdf:li pdfaSchema:schema="Attr Schema" pdfaSchema:namespaceURI="${CUSTOM_NS}" pdfaSchema:prefix="custom">
      <pdfaSchema:property>
       <rdf:Seq>
        <rdf:li pdfaProperty:name="Declared" pdfaProperty:valueType="Text" pdfaProperty:category="external" pdfaProperty:description="Attr property" />
       </rdf:Seq>
      </pdfaSchema:property>
     </rdf:li>
    </rdf:Bag>
   </pdfaExtension:schemas>
   <custom:Declared>ok</custom:Declared>`,
    });
    const attributeReport = await validateBytes(await stampBytes(await makeBasePdfBytes({ withFont: true }), attributeForm));
    expect(attributeReport.violations.filter((v) => v.ruleId === 'V-XMP')).toEqual([]);
    expect(attributeReport.passed).toBe(true);
  });
});

describe('validatePdfx4 — Catalog /ViewerPreferences (ISO 15930-7 §6.21)', () => {
  const withViewerPrefs = async (
    prefs: Record<string, PDFObject>,
    withBleedBox: boolean,
  ): Promise<Uint8Array> => stampBytes(await makeBasePdfBytes({
    withFont: true,
    onDoc: (doc) => {
      if (withBleedBox) doc.getPages()[0]?.setBleedBox(0, 0, 200, 100);
      const dict = doc.context.obj(prefs);
      doc.catalog.set(PDFName.of('ViewerPreferences'), doc.context.register(dict));
    },
  }));

  it('accepts /MediaBox and /BleedBox when every page defines a BleedBox', async () => {
    expect((await validateBytes(await withViewerPrefs({ PrintArea: PDFName.of('MediaBox') }, false))).passed).toBe(true);
    expect((await validateBytes(await withViewerPrefs({ PrintArea: PDFName.of('BleedBox') }, true))).passed).toBe(true);
  });

  it('rejects /BleedBox when a page lacks a BleedBox and rejects disallowed box names', async () => {
    const noBleed = await validateBytes(await withViewerPrefs({ PrintArea: PDFName.of('BleedBox') }, false));
    expect(ruleIds(noBleed.violations)).toContain('R-VIEWER-PREFS');
    expect(noBleed.violations.some((v) => v.ruleId === 'R-VIEWER-PREFS' && v.message.includes('BleedBox'))).toBe(true);

    const badNames = await validateBytes(await withViewerPrefs({
      ViewArea: PDFName.of('CropBox'),
      ViewClip: PDFName.of('TrimBox'),
      PrintArea: PDFName.of('ArtBox'),
    }, true));
    expect(badNames.violations.filter((v) => v.ruleId === 'R-VIEWER-PREFS')).toHaveLength(3);
  });

  it('does not count an empty /BleedBox array as a valid BleedBox', async () => {
    const base = await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.node.set(PDFName.of('BleedBox'), doc.context.obj([]));
        doc.catalog.set(
          PDFName.of('ViewerPreferences'),
          doc.context.register(doc.context.obj({ PrintArea: PDFName.of('BleedBox') })),
        );
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(ruleIds(report.violations)).toContain('V-BOXES');
    expect(ruleIds(report.violations)).toContain('R-VIEWER-PREFS');
  });

  it('rejects non-dictionary /ViewerPreferences and non-name box values', async () => {
    const nonDict = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.catalog.set(PDFName.of('ViewerPreferences'), doc.context.obj([PDFName.of('MediaBox')]));
      },
    }));
    expect(ruleIds((await validateBytes(nonDict)).violations)).toContain('R-VIEWER-PREFS');

    const nonName = await validateBytes(await withViewerPrefs({ ViewArea: PDFNumber.of(1) }, true));
    expect(nonName.violations.some((v) => v.ruleId === 'R-VIEWER-PREFS' && v.message.includes('must be a name'))).toBe(true);
  });
});

describe('validatePdfx4 — Page transparency /Group (ISO 15930-7 §6.20)', () => {
  it('requires a page-level /Group /CS on pages that use transparency and reports missing /CS', async () => {
    const transparentNoGroup = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.drawRectangle({ x: 20, y: 20, width: 10, height: 10, color: cmyk(0, 0, 0, 1), opacity: 0.5 });
      },
    }));
    const missingGroupReport = await validateBytes(transparentNoGroup);
    expect(missingGroupReport.passed).toBe(false);
    expect(missingGroupReport.violations.some((v) => v.ruleId === 'R-GROUP' && v.message.includes('without a page-level /Group'))).toBe(true);

    const withGroup = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.drawRectangle({ x: 20, y: 20, width: 10, height: 10, color: cmyk(0, 0, 0, 1), opacity: 0.5 });
        doc.getPages()[0]?.node.set(
          PDFName.of('Group'),
          doc.context.obj({ Type: PDFName.of('Group'), S: PDFName.of('Transparency'), CS: PDFName.of('DeviceCMYK') }),
        );
      },
    }));
    expect((await validateBytes(withGroup)).passed).toBe(true);

    const groupNoCs = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        doc.getPages()[0]?.drawRectangle({ x: 20, y: 20, width: 10, height: 10, color: cmyk(0, 0, 0, 1), opacity: 0.5 });
        doc.getPages()[0]?.node.set(
          PDFName.of('Group'),
          doc.context.obj({ S: PDFName.of('Transparency') }),
        );
      },
    }));
    const noCsReport = await validateBytes(groupNoCs);
    expect(noCsReport.violations.some((v) => v.ruleId === 'R-GROUP' && v.message.includes('must specify a /CS'))).toBe(true);
  });
});

describe('WP-05: Metadata /Filter [], Catalog /Perms, TrapNet XMP', () => {
  it('rejects Metadata /Filter even when it is an empty array', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const report = await validateBytes(rebuildXref(
      text.replace('/Subtype /XML', '/Subtype /XML\n/Filter []'),
    ));
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && v.message.includes('/Filter'))).toBe(true);
  });

  it('rejects prohibited Catalog /Perms keys and non-dictionary /Perms', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({ withFont: true }));
    const text = Buffer.from(stamped).toString('latin1');
    const badPerms = rebuildXref(text.replace('/Type /Catalog', '/Type /Catalog /Perms << /DocMDP 1 >>'));
    const report = await validateBytes(badPerms);
    expect(report.violations.some((v) => v.ruleId === 'R-PERMS' && v.message.includes('/DocMDP'))).toBe(true);

    const nonDict = rebuildXref(text.replace('/Type /Catalog', '/Type /Catalog /Perms [ /UR ]'));
    expect((await validateBytes(nonDict)).violations.some((v) => v.ruleId === 'R-PERMS')).toBe(true);
  });

  it('requires XMP pdf:Trapped=True when a TrapNet annotation is present', async () => {
    const stamped = await stampBytes(await makeBasePdfBytes({
      withFont: true,
      onDoc: (doc) => {
        const appearance = doc.context.register(doc.context.stream(Buffer.from('q Q', 'latin1'), {
          Type: 'XObject',
          Subtype: 'Form',
          PCM: PDFName.of('DeviceCMYK'),
          Resources: doc.context.obj({}),
        }));
        const annot = doc.context.register(doc.context.obj({
          Type: 'Annot',
          Subtype: 'TrapNet',
          F: 4,
          AP: { N: appearance },
        }));
        doc.getPages()[0]?.node.set(PDFName.of('Annots'), doc.context.obj([annot]));
      },
    }));
    const report = await validateBytes(stamped, { allowNonPrintingAnnots: true });
    expect(report.violations.some((v) => v.ruleId === 'R-TRAPNET' && v.message.includes('pdf:Trapped=True'))).toBe(true);
  });
});

describe('WP-08: xmpMM:InstanceID validation', () => {
  it('rejects a malformed xmpMM:InstanceID with V-XMP', async () => {
    const validXml = VALID_XMP.toString('utf8');
    const invalidXml = validXml.replace(
      /<xmpMM:InstanceID>uuid:[^<]+<\/xmpMM:InstanceID>/,
      '<xmpMM:InstanceID>not-a-uuid</xmpMM:InstanceID>',
    );
    expect(invalidXml).not.toBe(validXml);
    const stamped = await stampBytes(
      await makeBasePdfBytes({ withFont: true }),
      Buffer.from(invalidXml, 'utf8'),
    );
    const report = await validateBytes(stamped);
    expect(report.violations.some((v) => v.ruleId === 'V-XMP' && v.message.includes('xmpMM:InstanceID'))).toBe(true);
  });
});

describe('EX-01/EX-02: Image XObject /Alternates (ISO 15930-7 §6.16)', () => {
  const makeImagePdf = async (
    buildAlternates?: (doc: PDFDocument) => PDFObject | undefined,
  ): Promise<Uint8Array> => makeBasePdfBytes({
    onDoc: (doc) => {
      const page = doc.getPages()[0];
      if (page === undefined) throw new Error('missing page');
      const imageStream = doc.context.stream(Buffer.alloc(0), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: 1,
        Height: 1,
        BitsPerComponent: 8,
        ColorSpace: 'DeviceCMYK',
      });
      const alternates = buildAlternates?.(doc);
      if (alternates !== undefined) imageStream.dict.set(PDFName.of('Alternates'), alternates);
      const imageRef = doc.context.register(imageStream);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im0: imageRef } }));
      page.node.set(
        PDFName.of('Contents'),
        doc.context.register(doc.context.stream(Buffer.from('q 1 0 0 1 5 5 cm /Im0 Do Q', 'latin1'))),
      );
    },
  });

  it('passes when /Alternates is omitted, explicit null, empty, or entries have absent/false /DefaultForPrinting', async () => {
    const cases: Array<(doc: PDFDocument) => PDFObject> = [
      () => PDFNull,
      (doc) => doc.context.obj([]),
      (doc) => doc.context.obj([{}]),
      (doc) => doc.context.obj([{ DefaultForPrinting: false }]),
      (doc) => doc.context.obj([{ DefaultForPrinting: null }]),
    ];
    const omitted = await stampBytes(await makeImagePdf());
    expect((await validateBytes(omitted)).passed).toBe(true);
    for (const build of cases) {
      const bytes = await stampBytes(await makeImagePdf(build));
      const report = await validateBytes(bytes);
      expect(report.violations.filter((v) => v.ruleId === 'R-IMAGE-ALTERNATES')).toEqual([]);
      expect(report.passed).toBe(true);
    }
  });

  it('fails with R-IMAGE-ALTERNATES when /DefaultForPrinting is true (direct or indirect)', async () => {
    const direct = await stampBytes(await makeImagePdf((doc) => doc.context.obj([{ DefaultForPrinting: true }])));
    const directReport = await validateBytes(direct);
    expect(directReport.passed).toBe(false);
    expect(directReport.violations.some(
      (v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('/Alternates[0]') && v.message.includes('§6.16'),
    )).toBe(true);

    const indirect = await stampBytes(await makeImagePdf((doc) => {
      const entryRef = doc.context.register(doc.context.obj({ DefaultForPrinting: true }));
      return doc.context.register(doc.context.obj([entryRef]));
    }));
    const indirectReport = await validateBytes(indirect);
    expect(indirectReport.passed).toBe(false);
    expect(indirectReport.violations.some(
      (v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('/Alternates[0]'),
    )).toBe(true);
  });

  it('fails with R-IMAGE-ALTERNATES for non-array /Alternates, non-dict entries, and non-boolean /DefaultForPrinting', async () => {
    const nonArray = await stampBytes(await makeImagePdf((doc) => doc.context.obj('invalid')));
    expect((await validateBytes(nonArray)).violations.some(
      (v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('must be an array'),
    )).toBe(true);

    const nonDict = await stampBytes(await makeImagePdf((doc) => doc.context.obj([PDFNumber.of(1)])));
    expect((await validateBytes(nonDict)).violations.some(
      (v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('not a dictionary'),
    )).toBe(true);

    const badType = await stampBytes(await makeImagePdf((doc) => doc.context.obj([{ DefaultForPrinting: 1 }])));
    expect((await validateBytes(badType)).violations.some(
      (v) => v.ruleId === 'R-IMAGE-ALTERNATES' && v.message.includes('must be boolean'),
    )).toBe(true);
  });
});

describe('EX-03/EX-04/EX-05: JPXDecode image streams (ISO 15930-7 §6.8/§6.27)', () => {
  const box = (
    type: string,
    payload: Uint8Array,
    options: { xlbox?: boolean; eof?: boolean } = {},
  ): Buffer => {
    const payloadBuf = Buffer.from(payload);
    if (options.eof === true) {
      const header = Buffer.alloc(8);
      header.writeUInt32BE(0, 0);
      header.write(type, 4, 'latin1');
      return Buffer.concat([header, payloadBuf]);
    }
    if (options.xlbox === true) {
      const header = Buffer.alloc(16);
      header.writeUInt32BE(1, 0);
      header.write(type, 4, 'latin1');
      header.writeBigUInt64BE(BigInt(16 + payloadBuf.length), 8);
      return Buffer.concat([header, payloadBuf]);
    }
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + payloadBuf.length, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, payloadBuf]);
  };

  const buildJp2 = (options: {
    brand?: string;
    numComponents?: number;
    bpcByte?: number;
    bpcc?: number[];
    enumCs?: number;
    iccProfile?: Uint8Array;
    iccMeth?: 2 | 3;
    cdef?: Array<{ cn: number; typ: number; asoc: number }>;
    pclr?: { npc: number; bits: number[] };
    cmap?: Buffer;
    colrBoxes?: Buffer[];
  } = {}): Uint8Array => {
    const nc = options.numComponents ?? 3;
    const ftypPayload = Buffer.alloc(8);
    ftypPayload.write(options.brand ?? 'jp2 ', 0, 'latin1');
    const ihdr = Buffer.alloc(14);
    ihdr.writeUInt32BE(1, 0);
    ihdr.writeUInt32BE(1, 4);
    ihdr.writeUInt16BE(nc, 8);
    ihdr[10] = options.bpcByte ?? 7;
    ihdr[11] = 7;
    const inner: Buffer[] = [box('ihdr', ihdr)];
    if (options.bpcc !== undefined) inner.push(box('bpcc', Buffer.from(options.bpcc)));
    if (options.pclr !== undefined) {
      const bytesPerEntry = options.pclr.bits.reduce(
        (sum, descriptor) => sum + Math.ceil((((descriptor & 0x7f) + 1)) / 8),
        0,
      );
      const pclr = Buffer.alloc(3 + options.pclr.bits.length + bytesPerEntry);
      pclr.writeUInt16BE(1, 0);
      pclr[2] = options.pclr.npc;
      options.pclr.bits.forEach((bits, index) => { pclr[3 + index] = bits; });
      inner.push(box('pclr', pclr));
    }
    if (options.cmap !== undefined) inner.push(options.cmap);
    if (options.colrBoxes !== undefined) {
      inner.push(...options.colrBoxes);
    } else if (options.iccProfile !== undefined) {
      inner.push(box('colr', Buffer.concat([
        Buffer.from([options.iccMeth ?? 2, 7, 0]),
        Buffer.from(options.iccProfile),
      ])));
    } else {
      const colr = Buffer.alloc(7);
      colr[0] = 1;
      colr[1] = 7;
      colr.writeUInt32BE(options.enumCs ?? 16, 3);
      inner.push(box('colr', colr));
    }
    if (options.cdef !== undefined) {
      const cdef = Buffer.alloc(2 + options.cdef.length * 6);
      cdef.writeUInt16BE(options.cdef.length, 0);
      options.cdef.forEach((entry, index) => {
        cdef.writeUInt16BE(entry.cn, 2 + index * 6);
        cdef.writeUInt16BE(entry.typ, 4 + index * 6);
        cdef.writeUInt16BE(entry.asoc, 6 + index * 6);
      });
      inner.push(box('cdef', cdef));
    }
    return Buffer.concat([
      Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
      box('ftyp', ftypPayload),
      box('jp2h', Buffer.concat(inner)),
      box('jp2c', Buffer.from([0xff, 0x4f, 0xff, 0xd9])),
    ]);
  };

  const makeJpxPdf = async (options: {
    jp2?: Uint8Array;
    filter?: (doc: PDFDocument) => PDFObject;
    contentBytes?: Buffer;
    setup?: (doc: PDFDocument, imageDict: PDFDict) => void;
    withGroup?: boolean;
  } = {}): Promise<Uint8Array> => makeBasePdfBytes({
    onDoc: (doc) => {
      const page = doc.getPages()[0];
      if (page === undefined) throw new Error('missing page');
      const imageStream = doc.context.stream(options.contentBytes ?? Buffer.from(options.jp2 ?? buildJp2()), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: 1,
        Height: 1,
        BitsPerComponent: 8,
      });
      imageStream.dict.set(
        PDFName.of('Filter'),
        options.filter?.(doc) ?? PDFName.of('JPXDecode'),
      );
      options.setup?.(doc, imageStream.dict);
      const imageRef = doc.context.register(imageStream);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im0: imageRef } }));
      page.node.set(
        PDFName.of('Contents'),
        doc.context.register(doc.context.stream(Buffer.from('q 1 0 0 1 5 5 cm /Im0 Do Q', 'latin1'))),
      );
      if (options.withGroup === true) {
        page.node.set(
          PDFName.of('Group'),
          doc.context.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceCMYK' }),
        );
      }
    },
  });

  it('passes valid enumerated sRGB JP2 and valid ICC CMYK JP2 including FlateDecode wrapper', async () => {
    const srgb = await stampBytes(await makeJpxPdf({ jp2: buildJp2({ enumCs: 16 }) }));
    expect((await validateBytes(srgb)).passed).toBe(true);

    const cmykIcc = makeMinimalIcc('prtr', 'CMYK');
    const cmyk = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        numComponents: 4,
        enumCs: 12,
        iccProfile: cmykIcc,
        iccMeth: 2,
      }),
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
      },
    }));
    expect((await validateBytes(cmyk)).passed).toBe(true);

    const jp2Bytes = buildJp2({ enumCs: 16 });
    const wrapped = await stampBytes(await makeJpxPdf({
      contentBytes: deflateSync(jp2Bytes),
      filter: (doc) => doc.context.obj([PDFName.of('FlateDecode'), PDFName.of('JPXDecode')]),
    }));
    expect((await validateBytes(wrapped)).passed).toBe(true);
  });

  it('rejects raw J2K codestream, signed/24-bit components, malformed filter chain, and missing colr', async () => {
    const raw = await stampBytes(await makeJpxPdf({ jp2: Uint8Array.from([0xff, 0x4f, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) }));
    expect((await validateBytes(raw)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('raw J2K codestream'),
    )).toBe(true);

    const signed = await stampBytes(await makeJpxPdf({ jp2: buildJp2({ bpcByte: 0x87 }) }));
    expect((await validateBytes(signed)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('signed'),
    )).toBe(true);

    const deep24 = await stampBytes(await makeJpxPdf({ jp2: buildJp2({ bpcByte: 23 }) }));
    expect((await validateBytes(deep24)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('bit depth 24'),
    )).toBe(true);

    const badChain = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({ enumCs: 16 }),
      filter: (doc) => doc.context.obj([PDFName.of('JPXDecode'), PDFName.of('FlateDecode')]),
    }));
    expect((await validateBytes(badChain)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('final filter'),
    )).toBe(true);

    const noColrJp2 = Buffer.from(buildJp2({ enumCs: 16 }));
    const ftypEnd = 12 + 8 + 8;
    const ihdrBox = box('ihdr', (() => {
      const ihdr = Buffer.alloc(14);
      ihdr.writeUInt32BE(1, 0);
      ihdr.writeUInt32BE(1, 4);
      ihdr.writeUInt16BE(3, 8);
      ihdr[10] = 7;
      ihdr[11] = 7;
      return ihdr;
    })());
    const noColr = Buffer.concat([
      noColrJp2.subarray(0, 12),
      box('ftyp', Buffer.concat([Buffer.from('jp2 '), Buffer.alloc(4)])),
      box('jp2h', ihdrBox),
      box('jp2c', Buffer.from([0xff, 0x4f, 0xff, 0xd9])),
    ]);
    expect(ftypEnd).toBeGreaterThan(0);
    const noColrResult = await validateBytes(await stampBytes(await makeJpxPdf({ jp2: noColr })));
    expect(noColrResult.violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('no colr box'),
    )).toBe(true);
  });

  it('rejects /SMask + /SMaskInData > 0 and validates PDF /ColorSpace channel count', async () => {
    const conflict = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({ enumCs: 16 }),
      setup: (doc, imageDict) => {
        const smaskStream = doc.context.stream(Buffer.alloc(0), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: 1,
          Height: 1,
          BitsPerComponent: 8,
          ColorSpace: 'DeviceGray',
        });
        imageDict.set(PDFName.of('SMask'), doc.context.register(smaskStream));
        imageDict.set(PDFName.of('SMaskInData'), PDFNumber.of(1));
      },
    }));
    expect((await validateBytes(conflict)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('Cannot combine /SMask and /SMaskInData'),
    )).toBe(true);

    const mismatch = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({ enumCs: 16, numComponents: 3 }),
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
      },
    }));
    expect((await validateBytes(mismatch)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('channel count'),
    )).toBe(true);
  });

  it('uses JP2 first colr only, JPX highest signed prec, and palette channel count (EX-F02)', async () => {
    const rgbIntent: Pdfx4OutputIntent = {
      outputConditionIdentifier: 'sRGB IEC61966-2.1',
      outputCondition: 'sRGB IEC61966-2.1',
      info: 'sRGB IEC61966-2.1',
      colorSpace: 'RGB',
      iccProfile: new Uint8Array(makeMinimalIcc('prtr', 'RGB ')),
      iccProfileName: 'sRGB_IEC61966-2-1.icc',
    };
    const palette = await stampBytesWithIntent(
      await makeJpxPdf({
        jp2: buildJp2({ numComponents: 1, pclr: { npc: 3, bits: [7, 7, 7] }, enumCs: 16 }),
        setup: (_doc, imageDict) => {
          imageDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        },
      }),
      rgbIntent,
    );
    expect((await validateBytes(palette)).violations).toEqual([]);

    const enumColr = (prec: number, enumCs: number): Buffer => {
      const colr = Buffer.alloc(7);
      colr[0] = 1;
      colr[1] = prec;
      colr.writeUInt32BE(enumCs, 3);
      return box('colr', colr);
    };
    const jpxPrec = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        brand: 'jpx ',
        colrBoxes: [enumColr(1, 16), enumColr(10, 99)],
      }),
    }));
    expect((await validateBytes(jpxPrec)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('unsupported enumerated color space 99'),
    )).toBe(true);

    const v44Icc = Buffer.from(makeMinimalIcc('prtr', 'CMYK'));
    v44Icc[8] = 4;
    v44Icc[9] = 0x40;
    const iccColr = box('colr', Buffer.concat([Buffer.from([2, 7, 0]), v44Icc]));
    const jp2FirstOnly = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({ colrBoxes: [iccColr, enumColr(1, 16)] }),
    }));
    expect((await validateBytes(jp2FirstOnly)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('ICC profile is invalid'),
    )).toBe(true);
  });

  it('evaluates every colr box tied at the highest signed PREC (EX-G02)', async () => {
    const enumColr = (prec: number, enumCs: number): Buffer => {
      const colr = Buffer.alloc(7);
      colr[0] = 1;
      colr[1] = prec;
      colr.writeUInt32BE(enumCs, 3);
      return box('colr', colr);
    };
    const tiedWithInvalid = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        brand: 'jpx ',
        colrBoxes: [enumColr(10, 16), enumColr(10, 99)],
      }),
    }));
    expect((await validateBytes(tiedWithInvalid)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM' && v.message.includes('unsupported enumerated color space 99'),
    )).toBe(true);

    const tiedValidLowerInvalid = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        brand: 'jpx ',
        colrBoxes: [enumColr(10, 16), enumColr(10, 16), enumColr(251, 99)],
      }),
    }));
    const validReport = await validateBytes(tiedValidLowerInvalid);
    expect(validReport.violations.filter((v) => v.ruleId === 'R-JPX-STREAM')).toEqual([]);
    expect(validReport.passed).toBe(true);
  });

  it('rejects JPX colr ICC identical to the OutputIntent profile with R-CS-ICC-IDENT (EX-H05)', async () => {
    const bytes = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        numComponents: 4,
        iccProfile: ICC_BYTES,
        iccMeth: 2,
      }),
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceCMYK'));
      },
    }));
    const report = await validateBytes(bytes);
    expect(report.violations.some(
      (v) => v.ruleId === 'R-CS-ICC-IDENT'
        && v.message.includes('JPX colr 4-colour ICC profile is identical to the OutputIntent profile'),
    )).toBe(true);
  });

  it('matches /SMaskInData 1/2 with the corresponding cdef opacity channel Typ (EX-H04)', async () => {
    const premultipliedMismatch = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        numComponents: 4,
        enumCs: 12,
        cdef: [{ cn: 3, typ: 1, asoc: 0 }],
      }),
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('SMaskInData'), PDFNumber.of(2));
      },
      withGroup: true,
    }));
    const mismatchReport = await validateBytes(premultipliedMismatch);
    expect(mismatchReport.violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM'
        && v.message.includes('requires a JPX cdef opacity channel with Typ=2'),
    )).toBe(true);

    const missingOpacity = await stampBytes(await makeJpxPdf({
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('SMaskInData'), PDFNumber.of(1));
      },
      withGroup: true,
    }));
    expect((await validateBytes(missingOpacity)).violations.some(
      (v) => v.ruleId === 'R-JPX-STREAM'
        && v.message.includes('requires a JPX cdef opacity channel with Typ=1'),
    )).toBe(true);

    const premultipliedMatch = await stampBytes(await makeJpxPdf({
      jp2: buildJp2({
        numComponents: 4,
        enumCs: 12,
        cdef: [{ cn: 3, typ: 2, asoc: 0 }],
      }),
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('SMaskInData'), PDFNumber.of(2));
      },
      withGroup: true,
    }));
    const matchReport = await validateBytes(premultipliedMatch);
    expect(matchReport.violations).toEqual([]);
    expect(matchReport.passed).toBe(true);
  });

  it('uses cmap direct mappings as effective channel count for cdef and rules (EX-G05)', async () => {
    const rgbIntent: Pdfx4OutputIntent = {
      outputConditionIdentifier: 'sRGB IEC61966-2.1',
      outputCondition: 'sRGB IEC61966-2.1',
      info: 'sRGB IEC61966-2.1',
      colorSpace: 'RGB',
      iccProfile: new Uint8Array(makeMinimalIcc('prtr', 'RGB ')),
      iccProfileName: 'sRGB_IEC61966-2-1.icc',
    };
    const cmapBytes = Buffer.alloc(12);
    const bytes = await stampBytesWithIntent(
      await makeJpxPdf({
        jp2: buildJp2({
          numComponents: 1,
          cmap: box('cmap', cmapBytes),
          cdef: [{ cn: 2, typ: 0, asoc: 1 }],
          enumCs: 16,
        }),
        setup: (_doc, imageDict) => {
          imageDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        },
      }),
      rgbIntent,
    );
    const report = await validateBytes(bytes);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('marks JPX opacity channel with /SMaskInData 1 as page transparency and requires /Group /CS (§6.20)', async () => {
    const jp2 = buildJp2({
      numComponents: 4,
      enumCs: 12,
      cdef: [{ cn: 3, typ: 1, asoc: 0 }],
    });
    const noGroup = await stampBytes(await makeJpxPdf({
      jp2,
      setup: (_doc, imageDict) => {
        imageDict.set(PDFName.of('SMaskInData'), PDFNumber.of(1));
      },
    }));
    const report = await validateBytes(noGroup);
    expect(report.passed).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'R-TRANSPARENCY-GROUP' && v.message.includes('without a page-level /Group'),
    )).toBe(true);
  });

  it('requires explicit allowJpxDecode opt-in for JPXDecode image streams (WU-12-11)', async () => {
    const bytes = await stampBytes(await makeJpxPdf({ jp2: buildJp2({ enumCs: 16 }) }));
    const rejected = await validateBytes(bytes, { allowJpxDecode: false });
    expect(rejected.passed).toBe(false);
    expect(rejected.violations.some((v) => v.ruleId === 'R-FILTER' && v.message.includes('JPXDecode'))).toBe(true);
    const accepted = await validateBytes(bytes, { allowJpxDecode: true });
    expect(accepted.passed).toBe(true);
  });
});

describe('EX-12/EX-13/EX-14: PDF/X-4p Annex A 검증', () => {
  const PDFX4P_XMP = buildPdfx4XmpMetadata({
    title: 'job-uid',
    producer: 'publix-test',
    creatorTool: 'publix-test',
    documentId: createPdfx4DocumentId('job-uid@1'),
    createdAt: STAMPED_AT,
    gtsPdfxVersion: 'PDF/X-4p',
  });

  const makeProfileRef = (
    outputIntent: Pdfx4OutputIntent,
    overrides: Partial<ExternalOutputProfileRef> = {},
  ): ExternalOutputProfileRef => {
    const info = inspectIccProfile(outputIntent.iccProfile);
    return {
      profileName: `${outputIntent.outputConditionIdentifier} external profile`,
      profileCs: outputIntent.colorSpace === 'Gray' ? 'GRAY' : outputIntent.colorSpace === 'RGB' ? 'RGB ' : 'CMYK',
      checkSumHex: info.md5Hex,
      iccVersionHex: Buffer.from(info.iccVersionBytes).toString('hex'),
      urls: ['https://example.com/profiles/profile.icc'],
      ...overrides,
    };
  };

  const stampPdfx4p = async (
    pdfBytes: Uint8Array,
    outputIntent: Pdfx4OutputIntent,
    refOverrides: Partial<ExternalOutputProfileRef> = {},
  ): Promise<Uint8Array> => {
    const dir = await tempDir();
    const inputPath = join(dir, 'in.pdf');
    const outputPath = join(dir, 'out.pdf');
    await writeFile(inputPath, pdfBytes);
    await stampPdfx4({
      inputPath,
      outputPath,
      xmpMetadata: PDFX4P_XMP,
      outputIntent,
      producer: 'publix-test',
      stampedAt: STAMPED_AT,
      conformance: 'PDF/X-4p',
      externalProfileRef: makeProfileRef(outputIntent, refOverrides),
    });
    return new Uint8Array(await readFile(outputPath));
  };

  const GRAY_INTENT: Pdfx4OutputIntent = {
    outputConditionIdentifier: 'WAN-IFRAnewspaper26v5_gr',
    outputCondition: 'WAN-IFRA Newspaper 26v5 Grayscale',
    info: 'WAN-IFRA Newspaper 26v5 Grayscale',
    colorSpace: 'Gray',
    iccProfile: new Uint8Array(readFileSync(resolve(ICC_DIR, 'WAN-IFRAnewspaper26v5_gr.icc'))),
  };
  const RGB_INTENT: Pdfx4OutputIntent = {
    outputConditionIdentifier: 'sRGB IEC61966-2.1',
    outputCondition: 'sRGB IEC61966-2.1',
    info: 'sRGB IEC61966-2.1',
    colorSpace: 'RGB',
    iccProfile: new Uint8Array(makeMinimalIcc('prtr', 'RGB ')),
  };

  it('passes valid PDF/X-4p documents for CMYK, Gray, and RGB ProfileCS', async () => {
    for (const [intent, content] of [
      [OUTPUT_INTENT, '0 0 0 1 k 0 0 10 10 re f'],
      [GRAY_INTENT, '0.5 g 0 0 10 10 re f'],
      [RGB_INTENT, '1 0 0 rg 0 0 10 10 re f'],
    ] as const) {
      const bytes = await stampPdfx4p(await makeBasePdfBytes({ content }), intent);
      const report = await validateBytes(bytes);
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);
    }
  });

  it('rejects malformed CheckSum length / ProfileCS / ICCVersion / URLs / FS and duplicate embedded profile', async () => {
    const base = await makeBasePdfBytes({ content: '0 0 0 1 k 0 0 10 10 re f' });
    const valid = await stampPdfx4p(base, OUTPUT_INTENT);
    const text = Buffer.from(valid).toString('latin1');

    const badChecksum = rebuildXref(text.replace(/\/CheckSum <[0-9A-Fa-f]+>/, `/CheckSum <${'0'.repeat(30)}>`));
    expect((await validateBytes(badChecksum)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/CheckSum'),
    )).toBe(true);

    const badCs = rebuildXref(text.replace('/ProfileCS (CMYK)', '/ProfileCS (LAB )'));
    expect((await validateBytes(badCs)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/ProfileCS'),
    )).toBe(true);

    const badVersion = rebuildXref(text.replace(/\/ICCVersion <[0-9A-Fa-f]+>/, '/ICCVersion <05000000>'));
    expect((await validateBytes(badVersion)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/ICCVersion'),
    )).toBe(true);

    const emptyUrls = rebuildXref(text.replace(/\/URLs \[\n[\s\S]*?\n\]/, '/URLs []'));
    expect((await validateBytes(emptyUrls)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/URLs'),
    )).toBe(true);

    const missingFs = rebuildXref(text.replace('/FS /URL ', ''));
    expect((await validateBytes(missingFs)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/FS /URL'),
    )).toBe(true);

    const badUrl = rebuildXref(text.replace('https://example.com/profiles/profile.icc', 'ftp://example.com/profile.icc'));
    expect((await validateBytes(badUrl)).violations.some((v) => v.ruleId === 'R-PDFX4P-PROFILE-REF')).toBe(true);

    const withBoth = rebuildXref(text.replace('/DestOutputProfileRef ', '/DestOutputProfile 99 0 R /DestOutputProfileRef '));
    expect((await validateBytes(withBoth)).violations.some(
      (v) => v.ruleId === 'R-PDFX4P-PROFILE-REF' && v.message.includes('/DestOutputProfile'),
    )).toBe(true);
  });

  it('infers PDF/X-4p from Info when XMP is damaged and avoids DestOutputProfileRef misdiagnosis (EX-H11)', async () => {
    const valid = await stampPdfx4p(
      await makeBasePdfBytes({ content: '0 0 0 1 k 0 0 10 10 re f' }),
      OUTPUT_INTENT,
    );
    const originalText = Buffer.from(valid).toString('latin1');
    const damagedText = originalText.replaceAll('rdf:Description', 'rdf:BadElementX');
    expect(damagedText.length).toBe(originalText.length);
    const report = await validateBytes(Buffer.from(damagedText, 'latin1'));
    expect(report.passed).toBe(false);
    expect(report.violations.some((v) => v.ruleId === 'V-XMP')).toBe(true);
    expect(report.violations.some(
      (v) => v.message.includes('DestOutputProfileRef is prohibited'),
    )).toBe(false);
    expect(report.violations.some((v) => v.ruleId === 'R-PDFX4P-PROFILE-REF')).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-INFO' && v.message.includes('GTS_PDFXVersion'),
    )).toBe(false);
  });

  it('enforces CMYK ProfileCS device colour matrix for PDF/X-4p (R-OP-RGB without duplicate R-COLORSPACE)', async () => {
    const bytes = await stampPdfx4p(
      await makeBasePdfBytes({ content: '1 0 0 rg 0 0 10 10 re f' }),
      OUTPUT_INTENT,
    );
    const report = await validateBytes(bytes);
    expect(report.passed).toBe(false);
    expect(report.violations.some((v) => v.ruleId === 'R-OP-RGB')).toBe(true);
    expect(report.violations.some((v) => v.ruleId === 'R-COLORSPACE')).toBe(false);
  });
});

describe('EX-07/EX-11: Gray·RGB OutputIntent 검증 매트릭스', () => {
  const GRAY_INTENT: Pdfx4OutputIntent = {
    outputConditionIdentifier: 'WAN-IFRAnewspaper26v5_gr',
    outputCondition: 'WAN-IFRA Newspaper 26v5 Grayscale',
    info: 'WAN-IFRA Newspaper 26v5 Grayscale',
    colorSpace: 'Gray',
    iccProfile: new Uint8Array(readFileSync(resolve(ICC_DIR, 'WAN-IFRAnewspaper26v5_gr.icc'))),
    iccProfileName: 'WAN-IFRAnewspaper26v5_gr.icc',
  };
  const RGB_INTENT: Pdfx4OutputIntent = {
    outputConditionIdentifier: 'sRGB IEC61966-2.1',
    outputCondition: 'sRGB IEC61966-2.1',
    info: 'sRGB IEC61966-2.1',
    colorSpace: 'RGB',
    iccProfile: new Uint8Array(makeMinimalIcc('prtr', 'RGB ')),
    iccProfileName: 'sRGB_IEC61966-2-1.icc',
  };

  it('passes Gray and RGB OutputIntent documents with matching device colour content', async () => {
    const gray = await stampBytesWithIntent(
      await makeBasePdfBytes({ content: '0.5 g 0 0 10 10 re f' }),
      GRAY_INTENT,
    );
    const grayReport = await validateBytes(gray);
    expect(grayReport.violations).toEqual([]);
    expect(grayReport.passed).toBe(true);

    const rgb = await stampBytesWithIntent(
      await makeBasePdfBytes({ content: '1 0 0 rg 0 0 10 10 re f' }),
      RGB_INTENT,
    );
    const rgbReport = await validateBytes(rgb);
    expect(rgbReport.violations).toEqual([]);
    expect(rgbReport.passed).toBe(true);
  });

  it('rejects DeviceCMYK content under Gray and RGB OutputIntent with R-COLORSPACE', async () => {
    for (const intent of [GRAY_INTENT, RGB_INTENT]) {
      const bytes = await stampBytesWithIntent(
        await makeBasePdfBytes({ content: '0 0 0 1 k 0 0 10 10 re f' }),
        intent,
      );
      const report = await validateBytes(bytes);
      expect(report.passed).toBe(false);
      expect(report.violations.some((v) => v.ruleId === 'R-COLORSPACE')).toBe(true);
    }
  });

  it('rejects a Gray OutputIntent page transparency /Group with DeviceCMYK /CS via R-TRANSPARENCY-GROUP', async () => {
    const bytes = await stampBytesWithIntent(
      await makeBasePdfBytes({
        content: 'q /GS1 gs 0.5 g 0 0 10 10 re f Q',
        onDoc: (doc) => {
          const page = doc.getPages()[0];
          if (page === undefined) return;
          const resources = doc.context.obj({
            ExtGState: { GS1: { Type: 'ExtGState', ca: 0.5 } },
          });
          page.node.set(PDFName.of('Resources'), resources);
          page.node.set(
            PDFName.of('Group'),
            doc.context.obj({
              Type: 'Group',
              S: 'Transparency',
              CS: PDFName.of('DeviceCMYK'),
            }),
          );
        },
      }),
      GRAY_INTENT,
    );
    const report = await validateBytes(bytes);
    expect(report.passed).toBe(false);
    expect(report.violations.some((v) => v.ruleId === 'R-TRANSPARENCY-GROUP')).toBe(true);
  });
});

describe('ISO 15930-7 §6.10.1: 객체 레벨 및 xref 전체 /Metadata 압축 금지', () => {
  const addXObjectResource = (doc: PDFDocument, name: string, ref: ReturnType<PDFDocument['context']['register']>): void => {
    const page = doc.getPages()[0];
    if (page === undefined) throw new Error('missing page');
    const resources = page.node.lookup(PDFName.of('Resources'), PDFDict) ?? PDFDict.withContext(doc.context);
    const existingXObjects = resources.lookup(PDFName.of('XObject'), PDFDict);
    if (existingXObjects !== undefined) {
      existingXObjects.set(PDFName.of(name), ref);
    } else {
      resources.set(PDFName.of('XObject'), doc.context.obj({ [name]: ref }));
    }
    page.node.set(PDFName.of('Resources'), resources);
  };

  const registerImageWithMetadata = (
    doc: PDFDocument,
    metadataRef: ReturnType<PDFDocument['context']['register']>,
  ) => {
    const image = doc.context.stream(Buffer.from([0, 0, 0, 255]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceCMYK',
    });
    image.dict.set(PDFName.of('Metadata'), metadataRef);
    return doc.context.register(image);
  };

  it('rejects compressed /Filter /FlateDecode /Metadata on an Image XObject', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const metadataRef = doc.context.register(doc.context.flateStream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        ));
        addXObjectResource(doc, 'Im1', registerImageWithMetadata(doc, metadataRef));
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-XMP'
        && v.objectRef === 'Pages/Kids[0]/Resources/XObject/Im1/Metadata'
        && v.message.includes('/Filter'),
    )).toBe(true);
  });

  it('rejects empty-array /Filter [] /Metadata on a Form XObject', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const metadata = doc.context.stream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        );
        metadata.dict.set(PDFName.of('Filter'), PDFArray.withContext(doc.context));
        const metadataRef = doc.context.register(metadata);
        const form = doc.context.stream(Buffer.from('', 'latin1'), {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [0, 0, 100, 100],
        });
        form.dict.set(PDFName.of('Metadata'), metadataRef);
        addXObjectResource(doc, 'Fm1', doc.context.register(form));
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-XMP'
        && v.objectRef === 'Pages/Kids[0]/Resources/XObject/Fm1/Metadata'
        && v.message.includes('/Filter'),
    )).toBe(true);
  });

  it('rejects indirect /Filter inside a Page-level /Metadata stream', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const filterRef = doc.context.register(PDFName.of('FlateDecode'));
        const metadata = doc.context.stream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        );
        metadata.dict.set(PDFName.of('Filter'), filterRef);
        const metadataRef = doc.context.register(metadata);
        doc.getPages()[0]?.node.set(PDFName.of('Metadata'), metadataRef);
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-XMP'
        && v.objectRef === 'Pages/Kids[0]/Metadata'
        && v.message.includes('/Filter'),
    )).toBe(true);
  });

  it('rejects an unreferenced orphan /Type /Metadata stream found by the xref scan', async () => {
    let orphanMetaNum = -1;
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const ref = doc.context.register(doc.context.flateStream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        ));
        orphanMetaNum = Number.parseInt(ref.toString(), 10);
      },
    });
    expect(orphanMetaNum).toBeGreaterThan(0);
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    const vxmps = report.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(vxmps).toHaveLength(1);
    expect(vxmps[0]?.objectRef).toBe(`${orphanMetaNum} 0 R`);
    expect(vxmps[0]?.message).toContain('/Filter');
  });

  it('reports V-XMP when an unreferenced orphan /Type /Metadata stream has a dangling /Subtype ref', async () => {
    let orphanMetaNum = -1;
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const danglingSubtypeRef = doc.context.nextRef();
        const orphanStream = doc.context.stream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata' },
        );
        orphanStream.dict.set(PDFName.of('Subtype'), danglingSubtypeRef);
        const ref = doc.context.register(orphanStream);
        orphanMetaNum = Number.parseInt(ref.toString(), 10);
      },
    });
    expect(orphanMetaNum).toBeGreaterThan(0);
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    const vxmps = report.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(vxmps).toHaveLength(1);
    expect(vxmps[0]?.objectRef).toBe(`${orphanMetaNum} 0 R`);
    expect(vxmps[0]?.message).toContain('/Subtype');
  });

  it('accepts an uncompressed object-level /Metadata stream without false positives', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const metadataRef = doc.context.register(doc.context.stream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        ));
        doc.getPages()[0]?.node.set(PDFName.of('Metadata'), metadataRef);
        addXObjectResource(doc, 'Im1', registerImageWithMetadata(doc, metadataRef));
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('reports one V-XMP violation for a compressed /Metadata stream shared by two Image XObjects', async () => {
    const base = await makeBasePdfBytes({
      onDoc: (doc) => {
        const metadataRef = doc.context.register(doc.context.flateStream(
          Buffer.from('<x:xmpmeta/>', 'latin1'),
          { Type: 'Metadata', Subtype: 'XML' },
        ));
        addXObjectResource(doc, 'Im1', registerImageWithMetadata(doc, metadataRef));
        addXObjectResource(doc, 'Im2', registerImageWithMetadata(doc, metadataRef));
      },
    });
    const report = await validateBytes(await stampBytes(base));
    expect(report.passed).toBe(false);
    const vxmps = report.violations.filter((v) => v.ruleId === 'V-XMP');
    expect(vxmps).toHaveLength(1);
    expect(vxmps[0]?.objectRef).toBe('Pages/Kids[0]/Resources/XObject/Im1/Metadata');
  });
});

describe('WU-12-12 OutputIntent standard key validation', () => {
  it('reports V-CATALOG-OI for unknown OutputIntent keys', async () => {
    const base = await makeBasePdfBytes({});
    const stamped = await stampBytes(base);
    const doc = await PDFDocument.load(stamped, { updateMetadata: false });
    const intents = doc.catalog.lookup(PDFName.of('OutputIntents'), PDFArray);
    const first = intents?.lookup(0, PDFDict);
    expect(first).toBeDefined();
    first?.set(PDFName.of('CustomKey'), doc.context.obj('bad'));
    const bytes = await doc.save({ useObjectStreams: false });
    const report = await validateBytes(bytes);
    expect(report.violations.some(
      (v) => v.ruleId === 'V-CATALOG-OI' && v.message.includes('unknown key /CustomKey'),
    )).toBe(true);
  });
});
