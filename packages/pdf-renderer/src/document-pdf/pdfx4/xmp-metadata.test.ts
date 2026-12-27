import { describe, expect, it } from 'vitest';
import { buildPdfx4XmpMetadata, createPdfx4DocumentId, formatXmpDate } from './xmp-metadata.js';

const baseInput = {
  title: '제목',
  producer: 'publix',
  creatorTool: 'publix-pdf-renderer',
  documentId: '12345678-1234-4123-8123-123456789abc',
  createdAt: new Date('2026-12-24T01:02:03.456Z'),
};

const buildText = (overrides: Partial<Parameters<typeof buildPdfx4XmpMetadata>[0]> = {}): string =>
  buildPdfx4XmpMetadata({ ...baseInput, ...overrides }).toString('utf8');

describe('buildPdfx4XmpMetadata — PDF/X-4 XMP 패킷', () => {
  it('첫 줄과 마지막 줄에 패킷 처리 명령이 있고 UTF-8 BOM·bytes/encoding·pdfx 속성이 없다', () => {
    const raw = buildPdfx4XmpMetadata(baseInput);
    expect([...raw.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    const text = raw.toString('utf8');
    const lines = text.trimEnd().split('\n');
    expect(lines[0]).toBe('<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>');
    expect(lines[lines.length - 1]).toBe('<?xpacket end="w"?>');
    expect(text).not.toContain('bytes=');
    expect(text).not.toContain('encoding=');
    expect(text).not.toContain('pdfx:');
  });

  it('필수 속성이 모두 있고 값이 비어 있지 않다', () => {
    const text = buildText({ createdAt: new Date('2026-12-24T01:02:03Z') });
    for (const fragment of [
      '<rdf:Description rdf:about=""',
      'xmlns:dc="http://purl.org/dc/elements/1.1/"',
      'xmlns:pdf="http://ns.adobe.com/pdf/1.3/"',
      'xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
      'xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"',
      'xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/"',
      '<rdf:li xml:lang="x-default">제목</rdf:li>',
      '<pdf:Producer>publix</pdf:Producer>',
      '<xmp:CreatorTool>publix-pdf-renderer</xmp:CreatorTool>',
      '<xmp:CreateDate>2026-12-24T01:02:03Z</xmp:CreateDate>',
      '<xmp:ModifyDate>2026-12-24T01:02:03Z</xmp:ModifyDate>',
      '<xmp:MetadataDate>2026-12-24T01:02:03Z</xmp:MetadataDate>',
      '<pdf:Trapped>False</pdf:Trapped>',
      '<xmpMM:DocumentID>uuid:12345678-1234-4123-8123-123456789abc</xmpMM:DocumentID>',
      '<xmpMM:VersionID>1</xmpMM:VersionID>',
      '<xmpMM:RenditionClass>default</xmpMM:RenditionClass>',
      '<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>',
    ]) {
      expect(text).toContain(fragment);
    }
    expect(text).not.toContain('pdfxid:GTS_PDFXConformance');
  });

  it('gtsPdfxVersion으로 PDF/X-4p를 기록하고 잘못된 값은 거부한다', () => {
    const pdfx4p = buildText({ gtsPdfxVersion: 'PDF/X-4p' });
    expect(pdfx4p).toContain('<pdfxid:GTS_PDFXVersion>PDF/X-4p</pdfxid:GTS_PDFXVersion>');
    expect(pdfx4p).not.toContain('<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>');
    expect(() => buildText({ gtsPdfxVersion: 'PDF/X-3' as 'PDF/X-4' })).toThrow('PDF/X-4p');
  });

  it('제목·producer·creatorTool에 XML 특수 문자를 넣으면 이스케이프한다', () => {
    const text = buildText({
      title: `& < > " '`,
      producer: 'P & <prod>',
      creatorTool: 'C "tool" \'x\'',
    });
    expect(text).toContain('<rdf:li xml:lang="x-default">&amp; &lt; &gt; &quot; &apos;</rdf:li>');
    expect(text).toContain('<pdf:Producer>P &amp; &lt;prod&gt;</pdf:Producer>');
    expect(text).toContain('<xmp:CreatorTool>C &quot;tool&quot; &apos;x&apos;</xmp:CreatorTool>');
  });

  it('XML 1.0 금지 제어 문자·비문자·짝 없는 서로게이트를 거부하고 허용 공백(0x09/0x0A/0x0D)은 통과한다', () => {
    expect(() => buildText({ title: 'a\u0000b' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\u0008b' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\u000bb' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\u000cb' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\u001fb' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\ufffeb' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: 'a\uffffb' })).toThrow('XML 1.0 forbidden');
    expect(buildText({ title: 'a\tb\nc\rd' })).toContain('a\tb\nc&#xD;d');
    expect(() => buildText({ producer: 'p\u0000' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ creatorTool: 'c\u0008' })).toThrow('XML 1.0 forbidden');
    expect(() => buildText({ title: `a${String.fromCharCode(0xd800)}b` })).toThrow('surrogate');
    expect(() => buildText({ title: `a${String.fromCharCode(0xdc00)}b` })).toThrow('surrogate');
    expect(() => buildText({ title: `a${String.fromCharCode(0xd83d)}` })).toThrow('surrogate');
    expect(() => buildText({ producer: `p${String.fromCharCode(0xd800)}` })).toThrow('surrogate');
    expect(() => buildText({ creatorTool: `c${String.fromCharCode(0xdc00)}` })).toThrow('surrogate');
  });

  it('documentKey가 같으면 DocumentID가 같고 다르면 다르다', () => {
    const a = createPdfx4DocumentId('job@1');
    const b = createPdfx4DocumentId('job@1');
    const c = createPdfx4DocumentId('job@2');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(createPdfx4DocumentId()).not.toBe(createPdfx4DocumentId());
  });

  it('유효한 서로게이트 쌍(이모지)은 그대로 허용한다', () => {
    const text = buildText({ title: '가😀나' });
    expect(text).toContain('가😀나');
  });

  it('약 2,000바이트의 공백 패딩을 포함한다 (§3.8)', () => {
    const text = buildText();
    const afterXmpMeta = text.indexOf('</x:xmpmeta>');
    const beforeEnd = text.indexOf('<?xpacket end="w"?>');
    expect(afterXmpMeta).toBeGreaterThan(0);
    expect(beforeEnd).toBeGreaterThan(afterXmpMeta);
    const paddingSlice = text.slice(afterXmpMeta + '</x:xmpmeta>'.length, beforeEnd);
    expect(Buffer.byteLength(paddingSlice, 'utf8')).toBeGreaterThanOrEqual(2000);
    expect(paddingSlice.trim()).toBe('');
  });

  it('공백만 있는 필수 필드·잘못된 documentId·잘못된 날짜를 거부한다', () => {
    expect(() => buildText({ title: '' })).toThrow(/title must not be empty/);
    expect(() => buildText({ title: '   ' })).toThrow(/title must not be empty/);
    expect(() => buildText({ producer: '' })).toThrow(/producer must not be empty/);
    expect(() => buildText({ producer: '  ' })).toThrow(/producer must not be empty/);
    expect(() => buildText({ creatorTool: '' })).toThrow(/creatorTool must not be empty/);
    expect(() => buildText({ creatorTool: '\t' })).toThrow(/creatorTool must not be empty/);
    expect(() => buildText({ documentId: 'not-a-uuid' })).toThrow(/36-character UUID/);
    expect(() => formatXmpDate(new Date('not-a-date'))).toThrow(/XMP date is invalid/);
    expect(() => formatXmpDate(new Date('+010000-01-01T00:00:00Z'))).toThrow(/year out of range/);
  });
});

