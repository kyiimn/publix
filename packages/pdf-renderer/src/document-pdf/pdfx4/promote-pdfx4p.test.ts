import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, cmyk } from 'pdf-lib';
import { inspectIccProfile } from '@publix/imaging';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';
import { stampPdfx4 } from './stamp-pdfx4.js';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId } from './xmp-metadata.js';
import { validatePdfx4 } from './validate-pdfx4.js';
import { promotePdfx4pToEmbedded, replaceXmpProperty } from './promote-pdfx4p.js';
import type { Pdfx4OutputIntent } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc');
const ISO_ICC_PATH = resolve(ICC_DIR, 'ISOcoated_v2_eci.icc');
const ISO_ICC_BYTES = new Uint8Array(await readFile(ISO_ICC_PATH));
const STAMPED_AT = new Date('2026-12-24T03:04:05Z');
const verifyValue = <T>(value: T): T => { expect(value).toBeDefined(); return value; };

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeAttributeFormXmpMetadata = (documentId: string): Buffer => Buffer.from(
  `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
      xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/"
      pdf:Producer="publix-test"
      xmp:CreatorTool="publix-test"
      xmp:CreateDate="2026-12-24T03:04:05Z"
      xmp:ModifyDate="2026-12-24T03:04:05Z"
      xmp:MetadataDate="2026-12-24T03:04:05Z"
      pdf:Trapped="False"
      xmpMM:DocumentID="uuid:${documentId}"
      xmpMM:InstanceID="uuid:${documentId}"
      xmpMM:VersionID="1"
      xmpMM:RenditionClass="default"
      pdfxid:GTS_PDFXVersion="PDF/X-4p">
   <dc:title>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">promote</rdf:li>
    </rdf:Alt>
   </dc:title>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`,
  'utf8',
);

const makeInputPdf = async (
  dir: string,
  mutateText?: (text: string) => string,
  xmpMetadataOverride?: Uint8Array,
): Promise<string> => {
  const inputPath = join(dir, 'source.pdf');
  const outputPath = join(dir, 'pdfx4p.pdf');
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  page.setTrimBox(0, 0, 100, 100);
  page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
  await writeFile(inputPath, await doc.save({ useObjectStreams: false }));

  const outputIntent: Pdfx4OutputIntent = {
    outputConditionIdentifier: 'FOGRA39',
    outputCondition: 'FOGRA39',
    registryName: 'http://www.color.org',
    info: 'FOGRA39',
    iccProfile: ISO_ICC_BYTES,
    colorSpace: 'CMYK',
  };
  const info = inspectIccProfile(ISO_ICC_BYTES);
  const xmpMetrics = buildPdfx4XmpMetadata({
    title: 'promote',
    producer: 'publix-test',
    creatorTool: 'publix-test',
    documentId: createPdfx4DocumentId('promote@1'),
    createdAt: STAMPED_AT,
    gtsPdfxVersion: 'PDF/X-4p',
  });
  await stampPdfx4({
    inputPath,
    outputPath,
    xmpMetadata: xmpMetadataOverride ?? xmpMetrics,
    outputIntent,
    producer: 'publix-test',
    stampedAt: STAMPED_AT,
    conformance: 'PDF/X-4p',
    externalProfileRef: {
      profileName: 'ISO Coated v2 (ECI)',
      profileCs: 'CMYK',
      checkSumHex: info.md5Hex,
      iccVersionHex: Buffer.from(info.iccVersionBytes).toString('hex'),
      urls: ['https://example.com/ISOcoated_v2_eci.icc'],
    },
  });
  if (mutateText !== undefined) {
    const original = await readFile(outputPath, 'latin1');
    const mutated = mutateText(original);
    if (Buffer.byteLength(mutated, 'latin1') !== Buffer.byteLength(original, 'latin1')) {
      throw new Error('test mutation must preserve PDF byte length');
    }
    await writeFile(outputPath, Buffer.from(mutated, 'latin1'));
  }
  return outputPath;
};

describe('EX-15: promotePdfx4pToEmbedded', () => {
  it('embeds matching local ICC, removes /DestOutputProfileRef, and updates Info/XMP to PDF/X-4', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir);
    const outputPath = join(dir, 'promoted.pdf');
    await promotePdfx4pToEmbedded({ inputPath, outputPath, iccDir: ICC_DIR });

    const report = await validatePdfx4(outputPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);

    const bytes = await readFile(outputPath);
    const text = bytes.toString('latin1');
    expect(text).toContain('/GTS_PDFXVersion (PDF/X-4)');
    expect(text).toContain('<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>');
    expect(text).not.toContain('/DestOutputProfileRef');
    expect(text).toContain('/DestOutputProfile ');

    const promoted = await PDFDocument.load(bytes);
    const oiArray = promoted.catalog.lookup(PDFName.of('OutputIntents'), PDFArray);
    const oi = oiArray.lookup(0, PDFDict);
    expect(oi.get(PDFName.of('DestOutputProfileRef'))).toBeUndefined();
    expect(oi.get(PDFName.of('DestOutputProfile'))).toBeDefined();
  });

  it('rejects a mismatched /ProfileCS before embedding the ICC profile (EX-F03)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-cs-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir, (text) =>
      text.replace('/ProfileCS (CMYK)', '/ProfileCS (RGB )'),
    );
    await expect(promotePdfx4pToEmbedded({
      inputPath,
      outputPath: join(dir, 'out.pdf'),
      iccDir: ICC_DIR,
    })).rejects.toThrow(/\/DestOutputProfileRef \/ProfileCS \(RGB \) does not match ICC profile colorSpace=CMYK/);
  });

  it('rejects a non-PDF/X-4 ICC profile with profileClass and colorSpace details (EX-F03)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-icc-'));
    tempDirs.push(dir);
    const iccDir = await mkdtemp(join(dir, 'icc-'));
    tempDirs.push(iccDir);
    const invalidIcc = makeMinimalIcc('mntr', 'CMYK');
    const invalidInfo = inspectIccProfile(invalidIcc);
    await writeFile(join(iccDir, 'invalid.icc'), invalidIcc);
    const isoInfo = inspectIccProfile(ISO_ICC_BYTES);
    const inputPath = await makeInputPdf(dir, (text) =>
      text.replace(isoInfo.md5Hex.toUpperCase(), invalidInfo.md5Hex.toUpperCase()),
    );
    await expect(promotePdfx4pToEmbedded({
      inputPath,
      outputPath: join(dir, 'out.pdf'),
      iccDir,
    })).rejects.toThrow(/profileClass=mntr, colorSpace=CMYK/);
  });

  it('updates Info/XMP dates, InstanceID, trailer ID[1] (preserving ID[0]), and flexible XMP prefixes (EX-F03)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-meta-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir);
    const originalText = await readFile(inputPath, 'latin1');
    const originalIdMatch = /\/ID \[\s*<([0-9A-Fa-f]{32})>\s+<([0-9A-Fa-f]{32})>\s*\]/.exec(originalText);
    const originalInstance = /<xmpMM:InstanceID>([^<]+)<\/xmpMM:InstanceID>/.exec(originalText)?.[1];
    expect(originalIdMatch).not.toBeNull();
    expect(originalInstance).toBeDefined();
    const outputPath = join(dir, 'promoted.pdf');
    await promotePdfx4pToEmbedded({ inputPath, outputPath, iccDir: ICC_DIR });
    const promotedText = await readFile(outputPath, 'latin1');
    const infoModDate = /\/ModDate \(([^)]+)\)/.exec(promotedText)?.[1];
    expect(infoModDate).toMatch(/^D:\d{14}Z$/);
    expect(infoModDate).not.toBe('D:20261224030405Z');
    const modifyDate = /<xmp:ModifyDate>([^<]+)<\/xmp:ModifyDate>/.exec(promotedText)?.[1];
    const metadataDate = /<xmp:MetadataDate>([^<]+)<\/xmp:MetadataDate>/.exec(promotedText)?.[1];
    expect(modifyDate).toBeDefined();
    expect(modifyDate).not.toBe('2026-12-24T03:04:05Z');
    expect(metadataDate).toBe(verifyValue(modifyDate));
    const instanceId = /<xmpMM:InstanceID>([^<]+)<\/xmpMM:InstanceID>/.exec(promotedText)?.[1];
    expect(instanceId).toMatch(/^uuid:[0-9a-f-]{36}$/);
    expect(instanceId).not.toBe(originalInstance);
    const promotedIdMatch = /\/ID \[\s*<([0-9A-Fa-f]{32})>\s+<([0-9A-Fa-f]{32})>\s*\]/.exec(promotedText);
    expect(promotedIdMatch).not.toBeNull();
    expect(promotedIdMatch?.[1]).toBe(originalIdMatch?.[1]);
    expect(promotedIdMatch?.[2]).not.toBe(originalIdMatch?.[2]);
    expect((await validatePdfx4(outputPath)).passed).toBe(true);

    const prefixDir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-prefix-'));
    tempDirs.push(prefixDir);
    const prefixInput = await makeInputPdf(prefixDir, (text) => text.replaceAll('pdfxid', 'xpdfid'));
    const prefixOutput = join(prefixDir, 'promoted.pdf');
    await expect(promotePdfx4pToEmbedded({
      inputPath: prefixInput,
      outputPath: prefixOutput,
      iccDir: ICC_DIR,
    })).rejects.toThrow(/XMP namespace .* must use prefix pdfxid/);
    await expect(access(prefixOutput)).rejects.toThrow();
    const prefixEntries = await readdir(prefixDir);
    expect(prefixEntries.some((entry) => entry.endsWith('.tmp'))).toBe(false);
  });

  it('replaces element-form XMP properties with strict prefix matching and XML escaping (EX-G03)', () => {
    expect(replaceXmpProperty('<a:ModifyDate>old</b:ModifyDate>', 'ModifyDate', 'new').replaced).toBe(false);
    expect(replaceXmpProperty('<custom:ModifyDate>old</custom:ModifyDate>', 'ModifyDate', 'new')).toEqual({
      xml: '<custom:ModifyDate>new</custom:ModifyDate>',
      replaced: true,
    });
    expect(replaceXmpProperty('<x:P>old</x:P>', 'P', 'a&b<c>"\'')).toEqual({
      xml: '<x:P>a&amp;b&lt;c&gt;&quot;&apos;</x:P>',
      replaced: true,
    });
    expect(replaceXmpProperty('<rdf:Description xmp:ModifyDate="old"/>', 'ModifyDate', 'new')).toEqual({
      xml: '<rdf:Description xmp:ModifyDate="new"/>',
      replaced: true,
    });
  });

  it('skips XML comments and self-closing tags and preserves attribute quote style (EX-H09)', () => {
    expect(replaceXmpProperty(
      '<!-- <pdfxid:GTS_PDFXVersion>PDF/X-4p</pdfxid:GTS_PDFXVersion> --><pdfxid:GTS_PDFXVersion>PDF/X-4p</pdfxid:GTS_PDFXVersion>',
      'GTS_PDFXVersion',
      'PDF/X-4',
    )).toEqual({
      xml: '<!-- <pdfxid:GTS_PDFXVersion>PDF/X-4p</pdfxid:GTS_PDFXVersion> --><pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>',
      replaced: true,
    });
    expect(replaceXmpProperty(
      '<xmp:ModifyDate /><xmp:ModifyDate>old</xmp:ModifyDate>',
      'ModifyDate',
      'new',
    )).toEqual({
      xml: '<xmp:ModifyDate /><xmp:ModifyDate>new</xmp:ModifyDate>',
      replaced: true,
    });
    expect(replaceXmpProperty(
      '<rdf:Description xmp:ModifyDate=\'old"quote\'/>',
      'ModifyDate',
      'new',
    )).toEqual({
      xml: '<rdf:Description xmp:ModifyDate=\'new\'/>',
      replaced: true,
    });
    expect(replaceXmpProperty('<xmp:ModifyDate />', 'ModifyDate', 'new')).toEqual({
      xml: '<xmp:ModifyDate />',
      replaced: false,
    });
  });

  it('promotes attribute-form XMP and passes validation (EX-G03)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-attr-'));
    tempDirs.push(dir);
    const documentId = '11111111-1111-4111-8111-111111111111';
    const inputPath = await makeInputPdf(dir, undefined, makeAttributeFormXmpMetadata(documentId));
    const outputPath = join(dir, 'promoted.pdf');
    await promotePdfx4pToEmbedded({ inputPath, outputPath, iccDir: ICC_DIR });
    const report = await validatePdfx4(outputPath);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
    const text = await readFile(outputPath, 'latin1');
    expect(text).toContain('pdfxid:GTS_PDFXVersion="PDF/X-4"');
    expect(text).not.toContain('pdfxid:GTS_PDFXVersion="PDF/X-4p"');
    expect(text).not.toContain('xmp:ModifyDate="2026-12-24T03:04:05Z"');
    expect(text).not.toContain('xmp:MetadataDate="2026-12-24T03:04:05Z"');
    expect(text).not.toContain(`xmpMM:InstanceID="uuid:${documentId}"`);
    expect(text).toMatch(/xmp:ModifyDate="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z"/);
    expect(text).toMatch(/xmpMM:InstanceID="uuid:[0-9a-f-]{36}"/);
  });

  it('normalizes a literal PDFString /ID[0] to hex and preserves its bytes (EX-H08)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-literal-id-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir, (text) => {
      const match = /\/ID \[(<[0-9A-Fa-f]{32}>) (<[0-9A-Fa-f]{32}>)\]/.exec(text);
      if (match === null) throw new Error('missing trailer ID');
      const replacement = `/ID [(0123456789abcdef)${' '.repeat(16)} ${match[2]}]`;
      if (replacement.length !== match[0].length) throw new Error('replacement length mismatch');
      return text.replace(match[0], replacement);
    });
    const outputPath = join(dir, 'promoted.pdf');
    await promotePdfx4pToEmbedded({ inputPath, outputPath, iccDir: ICC_DIR });
    const text = await readFile(outputPath, 'latin1');
    expect(text).toMatch(/\/ID \[\s*<30313233343536373839616263646566>\s+<[0-9A-Fa-f]{32}>\s*\]/);
    expect((await validatePdfx4(outputPath)).passed).toBe(true);
  });

  it('rejects /DestOutputProfileRef /ICCVersion mismatching the local ICC (EX-H08)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-icc-version-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir, (text) =>
      text.replace(/\/ICCVersion <[0-9A-Fa-f]{8}>/, '/ICCVersion <05000000>'),
    );
    await expect(promotePdfx4pToEmbedded({
      inputPath,
      outputPath: join(dir, 'out.pdf'),
      iccDir: ICC_DIR,
    })).rejects.toThrow(/\/DestOutputProfileRef \/ICCVersion \(05000000\) does not match ICC profile version/);
  });

  it('throws explicit error when no local ICC matches the PDF/X-4p CheckSum', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'promote-pdfx4p-miss-'));
    tempDirs.push(dir);
    const inputPath = await makeInputPdf(dir);
    const emptyIccDir = await mkdtemp(join(tmpdir(), 'promote-icc-empty-'));
    tempDirs.push(emptyIccDir);
    await expect(promotePdfx4pToEmbedded({
      inputPath,
      outputPath: join(dir, 'out.pdf'),
      iccDir: emptyIccDir,
    })).rejects.toThrow(/No matching local ICC profile found for PDF\/X-4p CheckSum/);
  });
});
