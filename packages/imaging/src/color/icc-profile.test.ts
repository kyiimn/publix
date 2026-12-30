import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getStandardSrgbIccProfile } from '../icc/srgb-profile.js';
import {
  getIccColorSpaceChannelCount,
  getIccProfileId,
  hasIccTag,
  inspectIccProfile,
  isPdfx4OutputIntentProfileClass,
} from './icc-profile.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');

const readIcc = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(ICC_DIR, name)));

const withUint32 = (bytes: Uint8Array, offset: number, value: number): Uint8Array => {
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint32(offset, value, false);
  return copy;
};

const writeAscii = (bytes: Uint8Array, offset: number, text: string): void => {
  for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
};

const findTagRecordIndex = (bytes: Uint8Array, sig: string): number => {
  const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(128, false);
  for (let i = 0; i < count; i++) {
    const off = 132 + i * 12;
    const found = String.fromCharCode(bytes[off] ?? 0, bytes[off + 1] ?? 0, bytes[off + 2] ?? 0, bytes[off + 3] ?? 0);
    if (found === sig) return i;
  }
  return -1;
};

const buildSyntheticIcc = (options: {
  deviceClass: string;
  colorSpace: string;
  pcs?: string;
  versionMajor?: number;
  versionMinor?: number;
  tags: Array<{ sig: string; typeSig: string; payloadLength?: number }>;
}): Uint8Array => {
  const tagCount = options.tags.length;
  const headerAndTableSize = 128 + 4 + tagCount * 12;
  const dataCh = getIccColorSpaceChannelCount(options.colorSpace) ?? 0;
  const pcsCh = getIccColorSpaceChannelCount(options.pcs ?? 'Lab ') ?? 0;
  const align4 = (n: number): number => (n + 3) & ~3;
  const defaultTagLength = (sig: string, typeSig: string): number => {
    if (typeSig === 'XYZ ') return 20;
    if (typeSig === 'desc') return 16;
    if (typeSig === 'curv') return 12;
    if (typeSig === 'mft1') {
      const inCh = sig.startsWith('B2A') ? pcsCh : dataCh;
      const outCh = sig.startsWith('B2A') ? dataCh : pcsCh;
      return align4(48 + 256 * inCh + Math.pow(2, inCh) * outCh + 256 * outCh);
    }
    if (typeSig === 'mft2') {
      const inCh = sig.startsWith('B2A') ? pcsCh : dataCh;
      const outCh = sig.startsWith('B2A') ? dataCh : pcsCh;
      return align4(52 + 2 * 2 * inCh + 2 * Math.pow(2, inCh) * outCh + 2 * 2 * outCh);
    }
    if (typeSig === 'mAB ' || typeSig === 'mBA ') {
      const bCurveCh = (typeSig === 'mAB ')
        ? (sig.startsWith('B2A') ? dataCh : pcsCh)
        : (sig.startsWith('B2A') ? pcsCh : dataCh);
      return 32 + bCurveCh * 12;
    }
    return 16;
  };
  const tagEntries = options.tags.map((tag) => ({
    sig: tag.sig,
    typeSig: tag.typeSig,
    length: tag.payloadLength ?? defaultTagLength(tag.sig, tag.typeSig),
  }));
  const totalSize = headerAndTableSize + tagEntries.reduce((sum, entry) => sum + entry.length, 0);
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, totalSize, false);
  bytes[8] = options.versionMajor ?? 2;
  bytes[9] = (options.versionMinor ?? 4) << 4;
  writeAscii(bytes, 12, options.deviceClass);
  writeAscii(bytes, 16, options.colorSpace);
  writeAscii(bytes, 20, options.pcs ?? 'Lab ');
  writeAscii(bytes, 36, 'acsp');
  view.setInt32(68, 0x0000f6d6, false);
  view.setInt32(72, 0x00010000, false);
  view.setInt32(76, 0x0000d32d, false);
  view.setUint32(128, tagCount, false);
  let cursor = headerAndTableSize;
  tagEntries.forEach((entry, index) => {
    const rec = 132 + index * 12;
    writeAscii(bytes, rec, entry.sig);
    view.setUint32(rec + 4, cursor, false);
    view.setUint32(rec + 8, entry.length, false);
    writeAscii(bytes, cursor, entry.typeSig);
    if (entry.typeSig === 'desc' && entry.length >= 16) {
      view.setUint32(cursor + 8, 1, false);
    }
    if (
      (entry.typeSig === 'mft1' || entry.typeSig === 'mft2' || entry.typeSig === 'mAB ' || entry.typeSig === 'mBA ')
      && (entry.sig.startsWith('A2B') || entry.sig.startsWith('B2A'))
    ) {
      if (entry.sig.startsWith('A2B')) {
        bytes[cursor + 8] = dataCh;
        bytes[cursor + 9] = pcsCh;
      } else {
        bytes[cursor + 8] = pcsCh;
        bytes[cursor + 9] = dataCh;
      }
      if (entry.typeSig === 'mft1' || entry.typeSig === 'mft2') {
        bytes[cursor + 10] = 2;
      }
      if (entry.typeSig === 'mft2' && entry.length >= 52) {
        view.setUint16(cursor + 48, 2, false);
        view.setUint16(cursor + 50, 2, false);
      }
      if ((entry.typeSig === 'mAB ' || entry.typeSig === 'mBA ') && entry.length >= 32) {
        const bCurveCh = (entry.typeSig === 'mAB ') ? bytes[cursor + 9]! : bytes[cursor + 8]!;
        if (32 + bCurveCh * 12 <= entry.length) {
          view.setUint32(cursor + 12, 32, false);
          for (let ch = 0; ch < bCurveCh; ch += 1) {
            writeAscii(bytes, cursor + 32 + ch * 12, 'curv');
          }
        }
      }
    }
    cursor += entry.length;
  });
  return bytes;
};

describe('inspectIccProfile — ICC 헤더·태그 검사', () => {
  it('실제 prtr/CMYK 프로파일을 통과시킨다', () => {
    for (const name of ['WAN-IFRAnewspaper26v5.icc', 'ISOcoated_v2_eci.icc', 'JapanColor2001Coated.icc']) {
      const info = inspectIccProfile(readIcc(name));
      expect(info.deviceClass).toBe('prtr');
      expect(info.colorSpace).toBe('CMYK');
      expect(info.isPdfx4CmykOutputProfile).toBe(true);
      expect(info.size).toBeGreaterThan(0);
    }
  });

  it('GRAY 출력 프로파일은 PDF/X-4 CMYK 출력 의도가 아니다', () => {
    const info = inspectIccProfile(readIcc('WAN-IFRAnewspaper26v5_gr.icc'));
    expect(info.colorSpace).toBe('GRAY');
    expect(info.isPdfx4CmykOutputProfile).toBe(false);
  });

  it('RGB/Lab 헤더의 색공간을 구별한다', () => {
    const rgb = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'RGB ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    expect(inspectIccProfile(rgb).colorSpace).toBe('RGB ');
    expect(inspectIccProfile(rgb).isPdfx4CmykOutputProfile).toBe(false);

    const lab = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    expect(inspectIccProfile(lab).colorSpace).toBe('Lab ');
    expect(inspectIccProfile(lab).isPdfx4CmykOutputProfile).toBe(false);
  });

  it('잘린 헤더를 거부한다', () => {
    expect(() => inspectIccProfile(new Uint8Array(32))).toThrow('truncated');
  });

  it('잘못된 선언 크기를 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    expect(() => inspectIccProfile(withUint32(base, 0, base.byteLength + 4))).toThrow('declared size');
  });

  it('acsp 시그니처 누락을 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    writeAscii(base, 36, 'xxxx');
    expect(() => inspectIccProfile(base)).toThrow('acsp');
  });

  it('버전 bugfix != 0 및 예약 바이트 10–11 != 0 을 거부한다', () => {
    const bugfix = readIcc('JapanColor2001Coated.icc');
    bugfix[9] = 0x41;
    expect(() => inspectIccProfile(bugfix)).toThrow('version');

    const reserved10 = readIcc('JapanColor2001Coated.icc');
    reserved10[10] = 1;
    expect(() => inspectIccProfile(reserved10)).toThrow('reserved version bytes');

    const reserved11 = readIcc('JapanColor2001Coated.icc');
    reserved11[11] = 1;
    expect(() => inspectIccProfile(reserved11)).toThrow('reserved version bytes');
  });

  it('허용되지 않은 버전과 잘못된 PCS를 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    const badVersion = new Uint8Array(base);
    badVersion[8] = 5;
    badVersion[9] = 0;
    expect(() => inspectIccProfile(badVersion)).toThrow('version');

    const badPcs = new Uint8Array(base);
    writeAscii(badPcs, 20, 'RGB ');
    expect(() => inspectIccProfile(badPcs)).toThrow('PCS');
  });

  it('범위 밖 태그 오프셋을 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    const bad = withUint32(base, 132 + 4 + 4, base.byteLength + 10);
    expect(() => inspectIccProfile(bad)).toThrow('outside valid tag data area');
  });

  it('중복 태그 시그니처를 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    writeAscii(base, 132 + 12, 'desc');
    expect(() => inspectIccProfile(base)).toThrow('duplicate tag signature');
  });

  it('필수 공통 태그 desc/cprt/wtpt 누락을 거부한다', () => {
    for (const tag of ['desc', 'cprt', 'wtpt'] as const) {
      const copy = readIcc('JapanColor2001Coated.icc');
      const idx = findTagRecordIndex(copy, tag);
      expect(idx).toBeGreaterThanOrEqual(0);
      writeAscii(copy, 132 + idx * 12, 'zzzz');
      expect(() => inspectIccProfile(copy)).toThrow(`required tag ${tag}`);
    }
  });

  it('A2B*에 mBA 타입, B2A*에 mAB 타입을 거부한다', () => {
    const badA2B = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mBA ' },
        { sig: 'B2A0', typeSig: 'mBA ' },
      ],
    });
    expect(() => inspectIccProfile(badA2B)).toThrow(/A2B0.*invalid type signature/);

    const badB2A = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mAB ' },
      ],
    });
    expect(() => inspectIccProfile(badB2A)).toThrow(/B2A0.*invalid type signature/);
  });

  it('cprt/TRC/XYZ 태그 타입 오류를 거부한다', () => {
    const badCprt = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'XYZ ' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(badCprt)).toThrow(/cprt.*invalid type signature/);

    const badTrc = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'text' },
      ],
    });
    expect(() => inspectIccProfile(badTrc)).toThrow(/kTRC.*invalid type signature/);

    const writeV4Mluc = (buf: Uint8Array, sig: 'desc' | 'cprt'): void => {
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const idx = findTagRecordIndex(buf, sig);
      const off = view.getUint32(128 + 4 + idx * 12 + 4, false);
      view.setUint32(off + 8, 1, false);
      view.setUint32(off + 12, 12, false);
      view.setUint32(off + 16, 0x656e5553, false);
      view.setUint32(off + 20, 2, false);
      view.setUint32(off + 24, 28, false);
    };

    const truncatedPara = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'GRAY',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'para', payloadLength: 12 },
      ],
    });
    writeV4Mluc(truncatedPara, 'desc');
    writeV4Mluc(truncatedPara, 'cprt');
    expect(() => inspectIccProfile(truncatedPara)).toThrow(/kTRC.*para.*truncated/);

    const validPara = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'GRAY',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'para', payloadLength: 16 },
      ],
    });
    writeV4Mluc(validPara, 'desc');
    writeV4Mluc(validPara, 'cprt');
    expect(inspectIccProfile(validPara).deviceClass).toBe('prtr');

    const badXyz = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'text', payloadLength: 20 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(badXyz)).toThrow(/wtpt.*invalid type signature/);
  });

  it('link 클래스는 wtpt 없이 통과하고 mntr/scnr/spac/prtr-GRAY 규칙을 검증한다', () => {
    const writeV2PseqEntry = (buf: Uint8Array): void => {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const idx = findTagRecordIndex(buf, 'pseq');
      const off = dv.getUint32(128 + 4 + idx * 12 + 4, false);
      dv.setUint32(off + 8, 1, false);
      writeAscii(buf, off + 32, 'desc');
      dv.setUint32(off + 40, 2, false);
      buf[off + 44] = 0x41;
      buf[off + 45] = 0x00;
      writeAscii(buf, off + 124, 'desc');
      dv.setUint32(off + 132, 2, false);
      buf[off + 136] = 0x42;
      buf[off + 137] = 0x00;
    };
    const linkProfile = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    writeV2PseqEntry(linkProfile);
    expect(inspectIccProfile(linkProfile).isPdfx4CmykOutputProfile).toBe(false);

    const mntrRgbOk = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rXYZ', typeSig: 'XYZ ' },
        { sig: 'gXYZ', typeSig: 'XYZ ' },
        { sig: 'bXYZ', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
      ],
    });
    expect(inspectIccProfile(mntrRgbOk).deviceClass).toBe('mntr');

    const scnrGrayMissing = buildSyntheticIcc({
      deviceClass: 'scnr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(scnrGrayMissing)).toThrow('kTRC');

    const spacMissingA2B = buildSyntheticIcc({
      deviceClass: 'spac',
      colorSpace: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(spacMissingA2B)).toThrow('A2B');

    const spacMissingB2A = buildSyntheticIcc({
      deviceClass: 'spac',
      colorSpace: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(spacMissingB2A)).toThrow('B2A');

    const linkCmykPcs = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'RGB ',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    writeV2PseqEntry(linkCmykPcs);
    expect(inspectIccProfile(linkCmykPcs).deviceClass).toBe('link');

    const linkMissingA2B0 = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B1', typeSig: 'mft1' },
      ],
    });
    writeV2PseqEntry(linkMissingA2B0);
    expect(() => inspectIccProfile(linkMissingA2B0)).toThrow('A2B0');

    const overlappingTagTable = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    new DataView(overlappingTagTable.buffer).setUint32(132 + 4, 128, false);
    expect(() => inspectIccProfile(overlappingTagTable)).toThrow('outside valid tag data area');

    const truncatedMlucDesc = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 12 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 16 },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(truncatedMlucDesc)).toThrow(/desc.*truncated/);

    const truncatedMft1 = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft1', payloadLength: 32 },
      ],
    });
    writeV2PseqEntry(truncatedMft1);
    expect(() => inspectIccProfile(truncatedMft1)).toThrow(/A2B0.*mft1.*truncated/);

    const truncatedMft2 = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft2', payloadLength: 48 },
      ],
    });
    writeV2PseqEntry(truncatedMft2);
    expect(() => inspectIccProfile(truncatedMft2)).toThrow(/A2B0.*mft2.*truncated/);

    expect(getIccColorSpaceChannelCount('CMYK')).toBe(4);
    expect(getIccColorSpaceChannelCount('RGB ')).toBe(3);
    expect(getIccColorSpaceChannelCount('GRAY')).toBe(1);
    expect(getIccColorSpaceChannelCount('4CLR')).toBe(4);
    expect(getIccColorSpaceChannelCount('XXXX')).toBeUndefined();

    const prtrGrayMissingKtrc = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(prtrGrayMissingKtrc)).toThrow('kTRC');
  });

  it('abst 프로파일은 A2B0, nmcl 프로파일은 유효한 ncl2 태그를 요구한다', () => {
    const abstOk = buildSyntheticIcc({
      deviceClass: 'abst',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(inspectIccProfile(abstOk).deviceClass).toBe('abst');

    const abstMissing = buildSyntheticIcc({
      deviceClass: 'abst',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(abstMissing)).toThrow('A2B0');

    // P46 / WU-P46-04: Abstract profile data colour space must be XYZ or Lab (ISO 15076-1 §8.6).
    const abstBadSpace = buildSyntheticIcc({
      deviceClass: 'abst',
      colorSpace: 'RGB ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(abstBadSpace)).toThrow(/Abstract profile colour space/);

    const nmclOk = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'ncl2', typeSig: 'ncl2', payloadLength: 84 },
      ],
    });
    expect(inspectIccProfile(nmclOk).deviceClass).toBe('nmcl');

    const nmclMissing = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(nmclMissing)).toThrow('ncl2');

    const nmclBadType = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'ncl2', typeSig: 'text', payloadLength: 84 },
      ],
    });
    expect(() => inspectIccProfile(nmclBadType)).toThrow(/ncl2.*invalid type signature/);

    const nmclTruncated = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'Lab ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'ncl2', typeSig: 'ncl2', payloadLength: 40 },
      ],
    });
    expect(() => inspectIccProfile(nmclTruncated)).toThrow(/ncl2.*truncated/);
  });

  it('인식되지 않는 deviceClass를 거부한다', () => {
    const unknownClass = buildSyntheticIcc({
      deviceClass: 'zzzz',
      colorSpace: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(() => inspectIccProfile(unknownClass)).toThrow(/device class.*unrecognized/);
  });
});

describe('getIccProfileId — 프로파일 ID', () => {
  it('저장된 Profile ID가 있으면 그 값을 읽는다', () => {
    expect(getIccProfileId(readIcc('ISOcoated_v2_eci.icc'))).toBe('e798cc1d9f659a6155ac35ad9ac383bb');
  });

  it('Profile ID가 0이면 렌더링 의도·플래그 변경에는 같고 태그 데이터 변경에는 다르며 입력을 변이하지 않는다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    const flagged = withUint32(base, 44, 0x00000001);
    const intented = withUint32(flagged, 64, 1);
    const snapshot = new Uint8Array(intented);

    const original = getIccProfileId(base);
    expect(getIccProfileId(intented)).toBe(original);
    // Input buffer must remain unmutated.
    expect(Buffer.from(intented).equals(Buffer.from(snapshot))).toBe(true);

    const tagDataChanged = new Uint8Array(base);
    const tagOffset = new DataView(tagDataChanged.buffer).getUint32(132 + 4, false);
    tagDataChanged[tagOffset + 8] = (tagDataChanged[tagOffset + 8] ?? 0) ^ 0xff;
    expect(getIccProfileId(tagDataChanged)).not.toBe(original);
  });

  it('Profile ID 필드보다 짧은 입력을 거부한다', () => {
    expect(() => getIccProfileId(new Uint8Array(50))).toThrow('too short');
  });
});

describe('inspectIccProfile — 버전 엣지 케이스', () => {
  const base = (): Uint8Array => readIcc('JapanColor2001Coated.icc');
  const setVersion = (major: number, minor: number): Uint8Array => {
    const copy = base();
    copy[8] = major;
    copy[9] = minor << 4;
    return copy;
  };

  it('허용된 ICC v2 마이너 버전을 통과시킨다', () => {
    expect(inspectIccProfile(setVersion(2, 2)).version).toBe('2.2.0');
    expect(inspectIccProfile(setVersion(2, 3)).version).toBe('2.3.0');
    expect(inspectIccProfile(setVersion(2, 4)).version).toBe('2.4.0');
  });

  it('허용 범위를 벗어난 v2 마이너 버전을 거부한다', () => {
    expect(() => inspectIccProfile(setVersion(2, 5))).toThrow('version');
  });

  it('허용된 ICC v4 마이너 버전을 통과시킨다', () => {
    const makeV4 = (minor: number): Uint8Array => {
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        versionMajor: 4,
        versionMinor: minor,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
        ],
      });
      const v = new DataView(buf.buffer);
      for (const sig of ['desc', 'cprt']) {
        const idx = findTagRecordIndex(buf, sig);
        const off = v.getUint32(128 + 4 + idx * 12 + 4, false);
        v.setUint32(off + 8, 1, false); // recordCount = 1
        v.setUint32(off + 12, 12, false); // recordSize = 12 per ISO 15076-1 §10.13
        v.setUint32(off + 16, 0x656e5553, false); // 'enUS'
        v.setUint32(off + 20, 2, false); // strLen = 2
        v.setUint32(off + 24, 28, false); // strOffset = 28
      }
      return buf;
    };
    expect(inspectIccProfile(makeV4(0)).version).toBe('4.0.0');
    expect(inspectIccProfile(makeV4(1)).version).toBe('4.1.0');
    expect(inspectIccProfile(makeV4(2)).version).toBe('4.2.0');
  });

  it('허용 범위를 벗어난 v4 마이너 버전을 거부한다', () => {
    expect(() => inspectIccProfile(setVersion(4, 3))).toThrow('version');
  });

  it('미지원 메이저 버전(5.x)을 거부한다', () => {
    expect(() => inspectIccProfile(setVersion(5, 0))).toThrow('version');
  });
});

describe('inspectIccProfile — A2B/B2A 변환 태그 폴백', () => {
  const renameTag = (source: Uint8Array, index: number, sig: string): Uint8Array => {
    const copy = new Uint8Array(source);
    writeAscii(copy, 132 + index * 12, sig);
    return copy;
  };

  it('A2B0이 없어도 다른 A2B 태그가 있으면 통과한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    const renamed = renameTag(base, 3, 'zzzz');
    expect(inspectIccProfile(renamed).isPdfx4CmykOutputProfile).toBe(true);
  });

  it('모든 A2B 태그가 없으면 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    let renamed = renameTag(base, 3, 'zzz1');
    renamed = renameTag(renamed, 4, 'zzz2');
    renamed = renameTag(renamed, 5, 'zzz3');
    expect(() => inspectIccProfile(renamed)).toThrow('A2B');
  });

  it('모든 B2A 태그가 없으면 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    let renamed = renameTag(base, 6, 'zzz1');
    renamed = renameTag(renamed, 7, 'zzz2');
    renamed = renameTag(renamed, 8, 'zzz3');
    expect(() => inspectIccProfile(renamed)).toThrow('B2A');
  });
});

describe('inspectIccProfile — 경계값 및 뷰 오프셋 검사', () => {
  it('알 수 없는 colorSpace 시그니처를 거부한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    writeAscii(base, 16, 'NOPE');
    expect(() => inspectIccProfile(base)).toThrow(/colour space.*unrecognized/);
  });

  it('tagCount === 0 과 tagTableEnd > declaredSize 를 거부한다', () => {
    const zeroTags = withUint32(readIcc('JapanColor2001Coated.icc'), 128, 0);
    expect(() => inspectIccProfile(zeroTags)).toThrow('tag table');

    const tooManyTags = withUint32(readIcc('JapanColor2001Coated.icc'), 128, 999_999);
    expect(() => inspectIccProfile(tooManyTags)).toThrow('tag table');
  });

  it('offset === tagTableEnd 및 offset + length === declaredSize 경계를 통과시키고 length === 0 / 비정렬 오프셋을 거부한다', () => {
    const boundaryOk = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text', payloadLength: 16 },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    const bv = new DataView(boundaryOk.buffer);
    const bpIdx = findTagRecordIndex(boundaryOk, 'pseq');
    const bpOff = bv.getUint32(128 + 4 + bpIdx * 12 + 4, false);
    bv.setUint32(bpOff + 8, 1, false);
    writeAscii(boundaryOk, bpOff + 32, 'desc');
    bv.setUint32(bpOff + 40, 2, false);
    boundaryOk[bpOff + 44] = 0x41;
    boundaryOk[bpOff + 45] = 0x00;
    writeAscii(boundaryOk, bpOff + 124, 'desc');
    bv.setUint32(bpOff + 132, 2, false);
    boundaryOk[bpOff + 136] = 0x42;
    boundaryOk[bpOff + 137] = 0x00;
    const view = new DataView(boundaryOk.buffer);
    const tagTableEnd = 128 + 4 + 4 * 12;
    expect(view.getUint32(132 + 4, false)).toBe(tagTableEnd);
    expect(view.getUint32(132 + 36 + 4, false) + view.getUint32(132 + 36 + 8, false)).toBe(boundaryOk.byteLength);
    expect(inspectIccProfile(boundaryOk).deviceClass).toBe('link');

    const zeroLen = new Uint8Array(boundaryOk);
    new DataView(zeroLen.buffer).setUint32(132 + 8, 0, false);
    expect(() => inspectIccProfile(zeroLen)).toThrow('outside valid tag data area');

    const unaligned = new Uint8Array(boundaryOk);
    new DataView(unaligned.buffer).setUint32(132 + 4, tagTableEnd + 2, false);
    expect(() => inspectIccProfile(unaligned)).toThrow('4-byte aligned');
  });

  it('비-0 byteOffset 을 가진 Uint8Array subarray 뷰에서도 올바르게 동작한다', () => {
    const raw = readIcc('ISOcoated_v2_eci.icc');
    const padded = new Uint8Array(raw.byteLength + 17);
    padded.set(raw, 13);
    const slice = padded.subarray(13, 13 + raw.byteLength);
    expect(slice.byteOffset).toBe(13);
    const info = inspectIccProfile(slice);
    expect(info.isPdfx4CmykOutputProfile).toBe(true);
    expect(getIccProfileId(slice)).toBe('e798cc1d9f659a6155ac35ad9ac383bb');
  });

  it('A2B0 LUT의 입력 채널 수가 profile colorSpace와 다르면 거부한다 (round 19)', () => {
    const badLut = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
      ],
    });
    const a2bIdx = findTagRecordIndex(badLut, 'A2B0');
    const a2bOffset = new DataView(badLut.buffer).getUint32(132 + a2bIdx * 12 + 4, false);
    badLut[a2bOffset + 8] = 3; // RGB channel count instead of CMYK (4)
    expect(() => inspectIccProfile(badLut)).toThrow(/A2B0.*input channel count 3 does not match expected 4/);
  });
});

describe('hasIccTag — 태그 시그니처 존재 여부', () => {
  it('세 번들 프리셋 모두 A2B1 태그를 포함한다', () => {
    for (const name of ['ISOcoated_v2_eci.icc', 'JapanColor2001Coated.icc', 'WAN-IFRAnewspaper26v5.icc']) {
      expect(hasIccTag(readIcc(name), 'A2B1')).toBe(true);
    }
  });

  it('존재하지 않는 태그는 false를 반환한다', () => {
    expect(hasIccTag(readIcc('JapanColor2001Coated.icc'), 'zzzz')).toBe(false);
  });

  it('4문자가 아닌 태그 시그니처는 false를 반환한다', () => {
    const base = readIcc('JapanColor2001Coated.icc');
    expect(hasIccTag(base, 'A2B')).toBe(false);
    expect(hasIccTag(base, 'A2B10')).toBe(false);
    expect(hasIccTag(base, '')).toBe(false);
  });

  it('잘린 헤더/태그 테이블은 false를 반환한다', () => {
    expect(hasIccTag(new Uint8Array(32), 'A2B1')).toBe(false);

    const base = readIcc('JapanColor2001Coated.icc');
    // Truncate the profile so the declared size no longer matches the bytes.
    expect(hasIccTag(base.subarray(0, base.byteLength - 8), 'A2B1')).toBe(false);

    // Tag table exceeding the declared size.
    const tooManyTags = withUint32(base, 128, 999_999);
    expect(hasIccTag(tooManyTags, 'A2B1')).toBe(false);

    // Zero tag count.
    const zeroTags = withUint32(base, 128, 0);
    expect(hasIccTag(zeroTags, 'A2B1')).toBe(false);
  });

  it('비-0 byteOffset 을 가진 subarray 뷰에서도 태그를 찾는다', () => {
    const raw = readIcc('ISOcoated_v2_eci.icc');
    const padded = new Uint8Array(raw.byteLength + 17);
    padded.set(raw, 13);
    const slice = padded.subarray(13, 13 + raw.byteLength);
    expect(slice.byteOffset).toBe(13);
    expect(hasIccTag(slice, 'A2B1')).toBe(true);
  });

  it('경계값: byteLength 131, byteLength 132(tagCount=0), tagCount=0xffffffff 를 거부한다', () => {
    const len131 = new Uint8Array(131);
    new DataView(len131.buffer).setUint32(0, 131, false);
    expect(hasIccTag(len131, 'A2B1')).toBe(false);

    const len132ZeroTags = new Uint8Array(132);
    const view132 = new DataView(len132ZeroTags.buffer);
    view132.setUint32(0, 132, false);
    view132.setUint32(128, 0, false);
    expect(hasIccTag(len132ZeroTags, 'A2B1')).toBe(false);

    const base = readIcc('JapanColor2001Coated.icc');
    const maxTags = withUint32(base, 128, 0xffffffff);
    expect(hasIccTag(maxTags, 'A2B1')).toBe(false);
  });

  it('비-ASCII 태그 시그니처(Latin-1 바이트 일치 포함)는 false를 반환한다', () => {
    const profile = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B1', typeSig: 'mft1' },
      ],
    });
    // Overwrite record 3 signature bytes with raw 0xE9 ('é') + '2B1' and verify non-ASCII is rejected.
    const recOffset = 132 + 3 * 12;
    profile[recOffset] = 0xe9;
    expect(hasIccTag(profile, '\u00e92B1')).toBe(false);
    expect(hasIccTag(profile, 'A2B\u0080')).toBe(false);
    expect(hasIccTag(profile, '한글태그')).toBe(false);
  });

  it('일치하는 태그 레코드의 offset/length 경계를 검증한다', () => {
    const buildWithA2B1 = (): Uint8Array =>
      buildSyntheticIcc({
        deviceClass: 'prtr',
        colorSpace: 'CMYK',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'A2B1', typeSig: 'mft1' },
        ],
      });

    const valid = buildWithA2B1();
    const recIdx = findTagRecordIndex(valid, 'A2B1');
    const recOffset = 132 + recIdx * 12;
    const tagTableEnd = 128 + 4 + 4 * 12;
    const validView = new DataView(valid.buffer);
    expect(validView.getUint32(recOffset + 4, false) + validView.getUint32(recOffset + 8, false)).toBe(valid.byteLength);
    expect(hasIccTag(valid, 'A2B1')).toBe(true);

    // offset === tagTableEnd (first tag) boundary must pass.
    const firstTag = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      tags: [
        { sig: 'A2B1', typeSig: 'mft1' },
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
      ],
    });
    expect(new DataView(firstTag.buffer).getUint32(132 + 4, false)).toBe(tagTableEnd);
    expect(hasIccTag(firstTag, 'A2B1')).toBe(true);

    // offset < tagTableEnd
    const beforeTableEnd = withUint32(valid, recOffset + 4, tagTableEnd - 4);
    expect(hasIccTag(beforeTableEnd, 'A2B1')).toBe(false);

    // length === 0
    const zeroLength = withUint32(valid, recOffset + 8, 0);
    expect(hasIccTag(zeroLength, 'A2B1')).toBe(false);

    // offset + length > declaredSize
    const pastEnd = withUint32(valid, recOffset + 8, validView.getUint32(recOffset + 8, false) + 1);
    expect(hasIccTag(pastEnd, 'A2B1')).toBe(false);
  });
});

describe('hasIccTag — 4-byte alignment', () => {
  it('rejects a tag record whose offset is not 4-byte aligned', () => {
    const makeProfile = (tagOffset: number): Uint8Array => {
      const bytes = Buffer.alloc(200);
      bytes.writeUInt32BE(200, 0);
      bytes.write('acsp', 36, 'latin1');
      bytes.writeUInt32BE(1, 128);
      bytes.write('A2B1', 132, 'latin1');
      bytes.writeUInt32BE(tagOffset, 136);
      bytes.writeUInt32BE(4, 140);
      return bytes;
    };
    expect(hasIccTag(makeProfile(145), 'A2B1')).toBe(false);
    expect(hasIccTag(makeProfile(144), 'A2B1')).toBe(true);
  });

  it('accepts only prtr for PDF/X-4 DestOutputProfile and rejects mntr/spac profiles', () => {
    expect(isPdfx4OutputIntentProfileClass('prtr')).toBe(true);
    expect(isPdfx4OutputIntentProfileClass('mntr')).toBe(false);
    expect(isPdfx4OutputIntentProfileClass('spac')).toBe(false);
    expect(isPdfx4OutputIntentProfileClass('scnr')).toBe(false);
    expect(isPdfx4OutputIntentProfileClass('link')).toBe(false);

    const mntrRgb = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rXYZ', typeSig: 'XYZ ' },
        { sig: 'gXYZ', typeSig: 'XYZ ' },
        { sig: 'bXYZ', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
      ],
    });
    expect(inspectIccProfile(mntrRgb).isPdfx4OutputProfile).toBe(false);

    const spacCmyk = buildSyntheticIcc({
      deviceClass: 'spac',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    expect(inspectIccProfile(spacCmyk).isPdfx4OutputProfile).toBe(false);

    const prtrRgb = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'RGB ',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    expect(inspectIccProfile(prtrRgb).isPdfx4OutputProfile).toBe(true);
  });
});

describe('inspectIccProfile — ICC.1 prtr LUT requirement (WU-P8.1-07)', () => {
  it('rejects prtr/RGB matrix/TRC-only profiles without A2B/B2A LUT tags', () => {
    const matrixOnlyPrtr = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rXYZ', typeSig: 'XYZ ' },
        { sig: 'gXYZ', typeSig: 'XYZ ' },
        { sig: 'bXYZ', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(matrixOnlyPrtr)).toThrow(
      'ICC output profile has no A2B transform tag (A2B0/A2B1/A2B2)',
    );
  });

  it('rejects getIccProfileId when declared header size does not match buffer length (WU-P15.3-06 / F2-L3)', () => {
    const buf = new Uint8Array(128);
    const view = new DataView(buf.buffer);
    view.setUint32(0, 5000, false);
    buf[36] = 'a'.charCodeAt(0);
    buf[37] = 'c'.charCodeAt(0);
    buf[38] = 's'.charCodeAt(0);
    buf[39] = 'p'.charCodeAt(0);
    expect(() => getIccProfileId(buf)).toThrow(/size mismatch/);
  });

  it('rejects mntr/scnr RGB Matrix/TRC profiles when PCS is Lab instead of XYZ (ISO 15076-1 §8.3.2/§8.4.2, P22-T02)', () => {
    for (const deviceClass of ['mntr', 'scnr'] as const) {
      const invalidLabMatrix = buildSyntheticIcc({
        deviceClass,
        colorSpace: 'RGB ',
        pcs: 'Lab ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'rXYZ', typeSig: 'XYZ ' },
          { sig: 'gXYZ', typeSig: 'XYZ ' },
          { sig: 'bXYZ', typeSig: 'XYZ ' },
          { sig: 'rTRC', typeSig: 'curv' },
          { sig: 'gTRC', typeSig: 'curv' },
          { sig: 'bTRC', typeSig: 'curv' },
        ],
      });
      expect(() => inspectIccProfile(invalidLabMatrix)).toThrow(/matrix\/TRC tags \(with XYZ PCS\) or an A2B/);

      const validLabLut = buildSyntheticIcc({
        deviceClass,
        colorSpace: 'RGB ',
        pcs: 'Lab ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'A2B0', typeSig: 'mft2' },
        ],
      });
      expect(inspectIccProfile(validLabLut).deviceClass).toBe(deviceClass);
    }
  });

  it('returns undefined for Object.prototype keys in getIccColorSpaceChannelCount (P22-T03)', () => {
    expect(getIccColorSpaceChannelCount('toString')).toBeUndefined();
    expect(getIccColorSpaceChannelCount('constructor')).toBeUndefined();
    expect(getIccColorSpaceChannelCount('valueOf')).toBeUndefined();
    expect(getIccColorSpaceChannelCount('__proto__')).toBeUndefined();
    expect(getIccColorSpaceChannelCount('CMYK')).toBe(4);
    expect(getIccColorSpaceChannelCount('RGB ')).toBe(3);
  });

  it('validates internal mAB/mBA, mluc, mft1/mft2 tag bounds and accepts real profiles (P24-T12)', () => {
    // Real bundled profiles (all 4) must pass
    for (const file of [
      'ISOcoated_v2_eci.icc',
      'JapanColor2001Coated.icc',
      'WAN-IFRAnewspaper26v5.icc',
      'WAN-IFRAnewspaper26v5_gr.icc',
    ]) {
      expect(() => inspectIccProfile(readIcc(file))).not.toThrow();
    }

    // mAB with out-of-bounds bCurveOffset (ICC v4)
    const badMab = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 60 },
        { sig: 'B2A0', typeSig: 'mBA ', payloadLength: 60 },
      ],
    });
    const badMabView = new DataView(badMab.buffer);
    for (const s of ['desc', 'cprt'] as const) {
      const i = findTagRecordIndex(badMab, s);
      const o = badMabView.getUint32(128 + 4 + i * 12 + 4, false);
      badMabView.setUint32(o + 8, 1, false);
      badMabView.setUint32(o + 12, 12, false);
      badMabView.setUint32(o + 16, 0x656e5553, false);
      badMabView.setUint32(o + 20, 2, false);
      badMabView.setUint32(o + 24, 28, false);
    }
    const a2bIdx = findTagRecordIndex(badMab, 'A2B0');
    const a2bOff = badMabView.getUint32(128 + 4 + a2bIdx * 12 + 4, false);
    badMabView.setUint32(a2bOff + 12, 0xffffffff, false);
    expect(() => inspectIccProfile(badMab)).toThrow(/bCurveOffset/);

    // mluc with recordCount exceeding tag length
    const badMluc = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 24 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    const mlucView = new DataView(badMluc.buffer);
    const descIdx = findTagRecordIndex(badMluc, 'desc');
    const descOff = mlucView.getUint32(128 + 4 + descIdx * 12 + 4, false);
    mlucView.setUint32(descOff + 8, 100, false);
    mlucView.setUint32(descOff + 12, 12, false);
    expect(() => inspectIccProfile(badMluc)).toThrow(/mluc.*record table/);

    // P24.1-T03: mluc string overlapping record table
    const overlapMluc = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 40 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft2' },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    const overlapView = new DataView(overlapMluc.buffer);
    const overlapDescIdx = findTagRecordIndex(overlapMluc, 'desc');
    const overlapDescOff = overlapView.getUint32(128 + 4 + overlapDescIdx * 12 + 4, false);
    overlapView.setUint32(overlapDescOff + 8, 1, false);
    overlapView.setUint32(overlapDescOff + 12, 12, false);
    overlapView.setUint32(overlapDescOff + 20, 4, false);
    overlapView.setUint32(overlapDescOff + 24, 8, false);
    expect(() => inspectIccProfile(overlapMluc)).toThrow(/overlaps record table/);

    // P24.1-T03: mft1/mft2 gridPoints overflow and gridPoints=0
    for (const lutType of ['mft1', 'mft2'] as const) {
      const badLut = buildSyntheticIcc({
        deviceClass: 'prtr',
        colorSpace: 'CMYK',
        pcs: 'Lab ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'A2B0', typeSig: lutType },
          { sig: 'B2A0', typeSig: lutType },
        ],
      });
      const lutIdx = findTagRecordIndex(badLut, 'A2B0');
      const lutOff = new DataView(badLut.buffer).getUint32(128 + 4 + lutIdx * 12 + 4, false);
      badLut[lutOff + 10] = 33;
      expect(() => inspectIccProfile(badLut)).toThrow(/payload.*exceeds tag length/);
    }
    const zeroGridMft1 = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
      ],
    });
    const zgIdx = findTagRecordIndex(zeroGridMft1, 'A2B0');
    const zgOff = new DataView(zeroGridMft1.buffer).getUint32(128 + 4 + zgIdx * 12 + 4, false);
    zeroGridMft1[zgOff + 10] = 0;
    expect(() => inspectIccProfile(zeroGridMft1)).toThrow(/invalid channels\/gridPoints/);

    // P24.1-T03: mAB clut data body exceeding tag length (ICC v4)
    const badClutMab = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 148 },
        { sig: 'B2A0', typeSig: 'mBA ' },
      ],
    });
    const cmView = new DataView(badClutMab.buffer);
    for (const s of ['desc', 'cprt'] as const) {
      const i = findTagRecordIndex(badClutMab, s);
      const o = cmView.getUint32(128 + 4 + i * 12 + 4, false);
      cmView.setUint32(o + 8, 1, false);
      cmView.setUint32(o + 12, 12, false);
      cmView.setUint32(o + 16, 0x656e5553, false);
      cmView.setUint32(o + 20, 2, false);
      cmView.setUint32(o + 24, 28, false);
    }
    const cmIdx = findTagRecordIndex(badClutMab, 'A2B0');
    const cmOff = cmView.getUint32(128 + 4 + cmIdx * 12 + 4, false);
    // bCurve = 3 * 12 = 36 bytes at offset 32..68; aCurve = 4 * 12 = 48 bytes at offset 68..116; clut starts at 116.
    cmView.setUint32(cmOff + 12, 32, false);
    for (let ch = 0; ch < 3; ch += 1) {
      writeAscii(badClutMab, cmOff + 32 + ch * 12, 'curv');
    }
    cmView.setUint32(cmOff + 28, 68, false);
    for (let ch = 0; ch < 4; ch += 1) {
      writeAscii(badClutMab, cmOff + 68 + ch * 12, 'curv');
    }
    cmView.setUint32(cmOff + 24, 116, false); // clutOffset = 116
    badClutMab[cmOff + 116] = 17;
    badClutMab[cmOff + 117] = 17;
    badClutMab[cmOff + 118] = 17;
    badClutMab[cmOff + 119] = 17;
    badClutMab[cmOff + 132] = 2; // precision = 2
    expect(() => inspectIccProfile(badClutMab)).toThrow(/clut data.*exceeds tag length/);
  });

  it('validates curv and para tag payload lengths and functionType (P25-T11)', () => {
    const buildGray = (typeSig: 'curv' | 'para', payloadLength?: number) => {
      const isV4 = typeSig === 'para';
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        ...(isV4 ? { versionMajor: 4, versionMinor: 0 } : {}),
        tags: [
          isV4
            ? { sig: 'desc', typeSig: 'mluc', payloadLength: 32 }
            : { sig: 'desc', typeSig: 'desc' },
          isV4
            ? { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 }
            : { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig, ...(payloadLength !== undefined ? { payloadLength } : {}) },
        ],
      });
      if (isV4) {
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        for (const s of ['desc', 'cprt'] as const) {
          const i = findTagRecordIndex(buf, s);
          const o = dv.getUint32(128 + 4 + i * 12 + 4, false);
          dv.setUint32(o + 8, 1, false);
          dv.setUint32(o + 12, 12, false);
          dv.setUint32(o + 16, 0x656e5553, false);
          dv.setUint32(o + 20, 2, false);
          dv.setUint32(o + 24, 28, false);
        }
      }
      return buf;
    };

    // curv count=256 in 16B tag -> throw
    const badCurv = buildGray('curv', 16);
    const curvIdx = findTagRecordIndex(badCurv, 'kTRC');
    const curvOff = new DataView(badCurv.buffer).getUint32(128 + 4 + curvIdx * 12 + 4, false);
    new DataView(badCurv.buffer).setUint32(curvOff + 8, 256, false);
    expect(() => inspectIccProfile(badCurv)).toThrow(/curv.*payload/);

    // para functionType=5 (unsupported) -> throw
    const badParaType = buildGray('para', 16);
    const ptIdx = findTagRecordIndex(badParaType, 'kTRC');
    const ptOff = new DataView(badParaType.buffer).getUint32(128 + 4 + ptIdx * 12 + 4, false);
    new DataView(badParaType.buffer).setUint16(ptOff + 8, 5, false);
    expect(() => inspectIccProfile(badParaType)).toThrow(/unsupported functionType/);

    // para functionType=3 needs 32B -> 16B throws, 32B passes
    const shortPara = buildGray('para', 16);
    const spIdx = findTagRecordIndex(shortPara, 'kTRC');
    const spOff = new DataView(shortPara.buffer).getUint32(128 + 4 + spIdx * 12 + 4, false);
    new DataView(shortPara.buffer).setUint16(spOff + 8, 3, false);
    expect(() => inspectIccProfile(shortPara)).toThrow(/para.*payload/);

    const okPara = buildGray('para', 32);
    const okIdx = findTagRecordIndex(okPara, 'kTRC');
    const okOff = new DataView(okPara.buffer).getUint32(128 + 4 + okIdx * 12 + 4, false);
    new DataView(okPara.buffer).setUint16(okOff + 8, 3, false);
    expect(() => inspectIccProfile(okPara)).not.toThrow();
  });

  it('validates mAB/mBA bCurve, matrix/mCurve, and curve element sequences (WU-P26-01)', () => {
    const buildMabProfile = (a2bLen?: number, colorSpace = 'CMYK') => {
      const buf = buildSyntheticIcc({
        deviceClass: 'prtr',
        colorSpace,
        pcs: 'Lab ',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'A2B0', typeSig: 'mAB ', ...(a2bLen !== undefined ? { payloadLength: a2bLen } : {}) },
          { sig: 'B2A0', typeSig: 'mft2' },
        ],
      });
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (const s of ['desc', 'cprt'] as const) {
        const i = findTagRecordIndex(buf, s);
        const o = dv.getUint32(128 + 4 + i * 12 + 4, false);
        dv.setUint32(o + 8, 1, false);
        dv.setUint32(o + 12, 12, false);
        dv.setUint32(o + 16, 0x656e5553, false);
        dv.setUint32(o + 20, 2, false);
        dv.setUint32(o + 24, 28, false);
      }
      return buf;
    };

    // P26-T01: missing bCurveOffset (0)
    const missingB = buildMabProfile();
    const mbIdx = findTagRecordIndex(missingB, 'A2B0');
    const mbOff = new DataView(missingB.buffer).getUint32(128 + 4 + mbIdx * 12 + 4, false);
    new DataView(missingB.buffer).setUint32(mbOff + 12, 0, false);
    expect(() => inspectIccProfile(missingB)).toThrow(/missing required bCurveOffset/);

    // P26-T02: matrixOffset != 0 with mCurveOffset == 0
    const matrixNoM = buildMabProfile(120);
    const mmView = new DataView(matrixNoM.buffer);
    const mmIdx = findTagRecordIndex(matrixNoM, 'A2B0');
    const mmOff = mmView.getUint32(128 + 4 + mmIdx * 12 + 4, false);
    mmView.setUint32(mmOff + 12, 32, false);
    for (let ch = 0; ch < 3; ch += 1) writeAscii(matrixNoM, mmOff + 32 + ch * 12, 'curv');
    mmView.setUint32(mmOff + 16, 68, false);
    mmView.setUint32(mmOff + 20, 0, false);
    expect(() => inspectIccProfile(matrixNoM)).toThrow(/matrix requires non-zero mCurveOffset/);

    // P26-T03: invalid curve element signature inside bCurve
    const badSig = buildMabProfile();
    const bsIdx = findTagRecordIndex(badSig, 'A2B0');
    const bsOff = new DataView(badSig.buffer).getUint32(128 + 4 + bsIdx * 12 + 4, false);
    writeAscii(badSig, bsOff + 32, 'text');
    expect(() => inspectIccProfile(badSig)).toThrow(/invalid curve element type "text"/);

    // P26-T04: truncated bCurve sequence (count causes overflow past tag end)
    const truncSeq = buildMabProfile();
    const tsView = new DataView(truncSeq.buffer);
    const tsIdx = findTagRecordIndex(truncSeq, 'A2B0');
    const tsOff = tsView.getUint32(128 + 4 + tsIdx * 12 + 4, false);
    tsView.setUint32(tsOff + 32 + 8, 20, false);
    expect(() => inspectIccProfile(truncSeq)).toThrow(/bCurve\[0\] \(curv\) payload/);

    // P26-T05: mAB matrix with matrix-side channel count != 3 (DeviceLink CMYK -> CMYK has outCh=4, ICC v4)
    const badMatrixCh = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 + 20 + 32 + 32 },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 200 },
      ],
    });
    const bcView = new DataView(badMatrixCh.buffer);
    for (const s of ['desc', 'cprt'] as const) {
      const i = findTagRecordIndex(badMatrixCh, s);
      const o = bcView.getUint32(128 + 4 + i * 12 + 4, false);
      bcView.setUint32(o + 8, 1, false);
      bcView.setUint32(o + 12, 12, false);
      bcView.setUint32(o + 16, 0x656e5553, false);
      bcView.setUint32(o + 20, 2, false);
      bcView.setUint32(o + 24, 28, false);
    }
    const bpOff = bcView.getUint32(128 + 4 + findTagRecordIndex(badMatrixCh, 'pseq') * 12 + 4, false);
    bcView.setUint32(bpOff + 8, 1, false);
    for (const rel of [32, 64]) {
      writeAscii(badMatrixCh, bpOff + rel, 'mluc');
      bcView.setUint32(bpOff + rel + 8, 1, false);
      bcView.setUint32(bpOff + rel + 12, 12, false);
      bcView.setUint32(bpOff + rel + 16, 0x656e5553, false);
      bcView.setUint32(bpOff + rel + 20, 2, false);
      bcView.setUint32(bpOff + rel + 24, 28, false);
    }
    const bcIdx = findTagRecordIndex(badMatrixCh, 'A2B0');
    const bcOff = bcView.getUint32(128 + 4 + bcIdx * 12 + 4, false);
    bcView.setUint32(bcOff + 12, 32, false);
    bcView.setUint32(bcOff + 20, 32, false);
    bcView.setUint32(bcOff + 16, 100, false);
    expect(() => inspectIccProfile(badMatrixCh)).toThrow(/matrix requires 3 channels/);
  });

  it('validates desc asciiCount and ncl2 payload bounds (WU-P26-02)', () => {
    // P26-T06: desc asciiCount exceeding tag length
    const badDesc = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const dView = new DataView(badDesc.buffer);
    const dIdx = findTagRecordIndex(badDesc, 'desc');
    const dOff = dView.getUint32(128 + 4 + dIdx * 12 + 4, false);
    dView.setUint32(dOff + 8, 50, false);
    expect(() => inspectIccProfile(badDesc)).toThrow(/\(desc\) asciiCount.*exceeds tag length/);

    // P26-T07: ncl2 numDeviceCoords > 15 and count overflowing tag length
    const badNcl2Coords = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'ncl2', typeSig: 'ncl2', payloadLength: 84 },
      ],
    });
    const ncView = new DataView(badNcl2Coords.buffer);
    const ncIdx = findTagRecordIndex(badNcl2Coords, 'ncl2');
    const ncOff = ncView.getUint32(128 + 4 + ncIdx * 12 + 4, false);
    ncView.setUint32(ncOff + 16, 16, false);
    expect(() => inspectIccProfile(badNcl2Coords)).toThrow(/numDeviceCoords 16 exceeds maximum 15/);

    const badNcl2Count = buildSyntheticIcc({
      deviceClass: 'nmcl',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'ncl2', typeSig: 'ncl2', payloadLength: 84 },
      ],
    });
    const nc2View = new DataView(badNcl2Count.buffer);
    const nc2Idx = findTagRecordIndex(badNcl2Count, 'ncl2');
    const nc2Off = nc2View.getUint32(128 + 4 + nc2Idx * 12 + 4, false);
    nc2View.setUint32(nc2Off + 12, 2, false);
    nc2View.setUint32(nc2Off + 16, 4, false);
    expect(() => inspectIccProfile(badNcl2Count)).toThrow(/\(ncl2\) payload.*exceeds tag length/);
  });

  it('rejects missing acsp signature in hasIccTag (WU-P26-03)', () => {
    // P26-T08: valid tag record layout without 'acsp' at offset 36
    const bytes = Buffer.alloc(200);
    bytes.writeUInt32BE(200, 0);
    bytes.writeUInt32BE(1, 128);
    bytes.write('A2B1', 132, 'latin1');
    bytes.writeUInt32BE(144, 136);
    bytes.writeUInt32BE(4, 140);
    expect(hasIccTag(bytes, 'A2B1')).toBe(false);
    bytes.write('acsp', 36, 'latin1');
    expect(hasIccTag(bytes, 'A2B1')).toBe(true);
  });

  it('enforces mAB/mBA pairing, non-overlapping sub-sections, and desc Unicode/ScriptCode bounds (Patch 26.1)', () => {
    const buildMab = (a2bLen?: number) => {
      const buf = buildSyntheticIcc({
        deviceClass: 'prtr',
        colorSpace: 'CMYK',
        pcs: 'Lab ',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'A2B0', typeSig: 'mAB ', ...(a2bLen !== undefined ? { payloadLength: a2bLen } : {}) },
          { sig: 'B2A0', typeSig: 'mft2' },
        ],
      });
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (const s of ['desc', 'cprt'] as const) {
        const i = findTagRecordIndex(buf, s);
        const o = dv.getUint32(128 + 4 + i * 12 + 4, false);
        dv.setUint32(o + 8, 1, false);
        dv.setUint32(o + 12, 12, false);
        dv.setUint32(o + 16, 0x656e5553, false);
        dv.setUint32(o + 20, 2, false);
        dv.setUint32(o + 24, 28, false);
      }
      return buf;
    };

    // mCurve without matrixOffset -> throw
    const mCurveOnly = buildMab();
    const mcView = new DataView(mCurveOnly.buffer);
    const mcIdx = findTagRecordIndex(mCurveOnly, 'A2B0');
    const mcOff = mcView.getUint32(128 + 4 + mcIdx * 12 + 4, false);
    mcView.setUint32(mcOff + 20, 32, false);
    expect(() => inspectIccProfile(mCurveOnly)).toThrow(/mCurve requires non-zero matrixOffset/);

    // clutOffset without aCurveOffset -> throw
    const clutOnly = buildMab(100);
    const clView = new DataView(clutOnly.buffer);
    const clIdx = findTagRecordIndex(clutOnly, 'A2B0');
    const clOff = clView.getUint32(128 + 4 + clIdx * 12 + 4, false);
    clView.setUint32(clOff + 24, 68, false);
    expect(() => inspectIccProfile(clutOnly)).toThrow(/clutOffset and aCurveOffset must both be set or both be 0/);

    // P26.2-T01: identical shared curve offset between bCurve [32, 68) and mCurve [32, 68) is valid (ISO 15076-1 §10.10)
    const sharedCurve = buildMab(232);
    const scView = new DataView(sharedCurve.buffer);
    const scIdx = findTagRecordIndex(sharedCurve, 'A2B0');
    const scOff = scView.getUint32(128 + 4 + scIdx * 12 + 4, false);
    scView.setUint32(scOff + 12, 32, false); // bCurve [32, 68)
    for (let ch = 0; ch < 3; ch += 1) writeAscii(sharedCurve, scOff + 32 + ch * 12, 'curv');
    scView.setUint32(scOff + 20, 32, false); // mCurve [32, 68) shared identically with bCurve
    scView.setUint32(scOff + 16, 68, false); // matrix [68, 116)
    scView.setUint32(scOff + 24, 116, false); // clut [116, 184) (20B header + 2^4 * 3 = 48B)
    for (let ch = 0; ch < 4; ch += 1) sharedCurve[scOff + 116 + ch] = 2;
    sharedCurve[scOff + 116 + 16] = 1; // 8-bit CLUT precision
    scView.setUint32(scOff + 28, 184, false); // aCurve [184, 232)
    for (let ch = 0; ch < 4; ch += 1) writeAscii(sharedCurve, scOff + 184 + ch * 12, 'curv');
    expect(() => inspectIccProfile(sharedCurve)).not.toThrow();

    // P26.2-T02a: curve overlapping matrix (bCurve [32, 68) and matrix [60, 108)) -> throw
    const curveMatrixOverlap = buildMab(140);
    const cmoView = new DataView(curveMatrixOverlap.buffer);
    const cmoIdx = findTagRecordIndex(curveMatrixOverlap, 'A2B0');
    const cmoOff = cmoView.getUint32(128 + 4 + cmoIdx * 12 + 4, false);
    cmoView.setUint32(cmoOff + 12, 32, false);
    for (let ch = 0; ch < 3; ch += 1) writeAscii(curveMatrixOverlap, cmoOff + 32 + ch * 12, 'curv');
    cmoView.setUint32(cmoOff + 20, 32, false);
    cmoView.setUint32(cmoOff + 16, 60, false);
    expect(() => inspectIccProfile(curveMatrixOverlap)).toThrow(/overlapping sub-sections bCurve .* and matrix/);

    // P26.2-T02b: partial curve overlap (bCurve [32, 68) and mCurve [44, 80)) -> throw
    const partialCurveOverlap = buildMab(140);
    const pcoView = new DataView(partialCurveOverlap.buffer);
    const pcoIdx = findTagRecordIndex(partialCurveOverlap, 'A2B0');
    const pcoOff = pcoView.getUint32(128 + 4 + pcoIdx * 12 + 4, false);
    pcoView.setUint32(pcoOff + 12, 32, false);
    for (let ch = 0; ch < 4; ch += 1) writeAscii(partialCurveOverlap, pcoOff + 32 + ch * 12, 'curv');
    pcoView.setUint32(pcoOff + 20, 44, false);
    pcoView.setUint32(pcoOff + 16, 80, false);
    expect(() => inspectIccProfile(partialCurveOverlap)).toThrow(/overlapping sub-sections bCurve .* and mCurve/);

    // desc unicodeCount exceeding tag length -> throw
    const badUnicode = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 24 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const buView = new DataView(badUnicode.buffer);
    const buIdx = findTagRecordIndex(badUnicode, 'desc');
    const buOff = buView.getUint32(128 + 4 + buIdx * 12 + 4, false);
    buView.setUint32(buOff + 8, 2, false); // unicodeOffset = 14
    buView.setUint32(buOff + 14 + 4, 10, false); // 14 + 8 + 20 = 42 > 24
    expect(() => inspectIccProfile(badUnicode)).toThrow(/\(desc\) unicodeCount.*exceeds tag length/);

    // desc scriptCount > 67 -> throw
    const badScript = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const bsView = new DataView(badScript.buffer);
    const bsIdx = findTagRecordIndex(badScript, 'desc');
    const bsOff = bsView.getUint32(128 + 4 + bsIdx * 12 + 4, false);
    bsView.setUint32(bsOff + 8, 2, false); // unicodeOffset = 14
    bsView.setUint32(bsOff + 14 + 4, 0, false); // scriptOffset = 22
    badScript[bsOff + 22 + 2] = 68;
    expect(() => inspectIccProfile(badScript)).toThrow(/\(desc\) scriptCount 68 exceeds maximum 67/);

    // desc scriptCount exceeding remaining bytes -> throw
    badScript[bsOff + 22 + 2] = 20; // 22 + 3 + 20 = 45 > 32
    expect(() => inspectIccProfile(badScript)).toThrow(/\(desc\) scriptCount \(20\) exceeds tag length/);
  });

  it('rejects truncated desc Unicode/ScriptCode headers and guards non-Uint8Array inputs (P29-T12..T17)', () => {
    // P29-T12: truncated Unicode header (asciiCount=4 -> unicodeOffset=16, payloadLength=20 -> 4 trailing bytes)
    const truncUnicode = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 20 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const tuView = new DataView(truncUnicode.buffer);
    const tuIdx = findTagRecordIndex(truncUnicode, 'desc');
    const tuOff = tuView.getUint32(128 + 4 + tuIdx * 12 + 4, false);
    tuView.setUint32(tuOff + 8, 4, false);
    expect(() => inspectIccProfile(truncUnicode)).toThrow(/truncated Unicode header/);

    // P29-T13: truncated ScriptCode header (asciiCount=2, unicodeCount=0 -> scriptOffset=22, payloadLength=24 -> 2 trailing bytes)
    const truncScript = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 24 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const tsView = new DataView(truncScript.buffer);
    const tsIdx = findTagRecordIndex(truncScript, 'desc');
    const tsOff = tsView.getUint32(128 + 4 + tsIdx * 12 + 4, false);
    tsView.setUint32(tsOff + 8, 2, false);
    tsView.setUint32(tsOff + 14 + 4, 0, false);
    // Non-zero trailing bytes distinguish a truncated ScriptCode header from 4-byte zero padding (P36-T12).
    truncScript[tsOff + 22] = 0x01;
    expect(() => inspectIccProfile(truncScript)).toThrow(/truncated ScriptCode header/);

    // P29-T14: minimal ASCII-only desc (asciiCount=0, payloadLength=12) passes
    const minDesc = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(minDesc)).not.toThrow();

    // P29-T15: hasIccTag returns false without throwing for non-Uint8Array/non-string inputs
    expect(hasIccTag(null as never, 'A2B1')).toBe(false);
    expect(hasIccTag(undefined as never, 'A2B1')).toBe(false);
    expect(hasIccTag({} as never, 'A2B1')).toBe(false);
    expect(hasIccTag(minDesc, null as never)).toBe(false);
    expect(hasIccTag(minDesc, 123 as never)).toBe(false);

    // P29-T16: inspectIccProfile throws structured Error for non-Uint8Array
    expect(() => inspectIccProfile(null as never)).toThrow('ICC profile input must be a Uint8Array');
    expect(() => inspectIccProfile('abc' as never)).toThrow('ICC profile input must be a Uint8Array');

    // P29-T17: getIccProfileId throws structured Error for non-Uint8Array
    expect(() => getIccProfileId(null as never)).toThrow('ICC profile input must be a Uint8Array');
    expect(() => getIccProfileId({} as never)).toThrow('ICC profile input must be a Uint8Array');
  });

  it('validates ICC header intent, D50 illuminant, reserved bytes, mAB grid>=2, mluc even length, and duplicate tags in hasIccTag (P31-T23..T29)', () => {
    const makeValidGray = (): Uint8Array =>
      buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
        ],
      });

    // P31-T23: renderingIntent > 3
    for (const badIntent of [4, 0xffffffff]) {
      const buf = makeValidGray();
      new DataView(buf.buffer).setUint32(64, badIntent, false);
      expect(() => inspectIccProfile(buf)).toThrow(/rendering intent/);
    }

    // P31-T24: non-D50 PCS illuminant
    const badIllum = makeValidGray();
    const biView = new DataView(badIllum.buffer);
    biView.setInt32(68, 0, false);
    biView.setInt32(72, 0, false);
    biView.setInt32(76, 0, false);
    expect(() => inspectIccProfile(badIllum)).toThrow(/D50/);

    // P31-T25: non-zero reserved bytes
    for (const [offset, val] of [[100, 1], [127, 0xff]] as const) {
      const buf = makeValidGray();
      buf[offset] = val;
      expect(() => inspectIccProfile(buf)).toThrow(/reserved byte/);
    }

    // P31-T26: standard sRGB passes
    expect(() => inspectIccProfile(getStandardSrgbIccProfile())).not.toThrow();

    // P31-T27: mAB CLUT gridPoint === 1 rejected (ICC v4)
    const mab = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 192 },
      ],
    });
    const mv = new DataView(mab.buffer);
    for (const s of ['desc', 'cprt'] as const) {
      const i = findTagRecordIndex(mab, s);
      const o = mv.getUint32(128 + 4 + i * 12 + 4, false);
      mv.setUint32(o + 8, 1, false);
      mv.setUint32(o + 12, 12, false);
      mv.setUint32(o + 16, 0x656e5553, false);
      mv.setUint32(o + 20, 2, false);
      mv.setUint32(o + 24, 28, false);
    }
    const a2bIdx = findTagRecordIndex(mab, 'A2B0');
    const a2bOff = mv.getUint32(128 + 4 + a2bIdx * 12 + 4, false);
    mab[a2bOff + 8] = 4; // inCh
    mab[a2bOff + 9] = 3; // outCh
    mv.setUint32(a2bOff + 12, 32, false); // bCurveOffset (3 * 12 = 36B -> [32, 68))
    mv.setUint32(a2bOff + 24, 68, false); // clutOffset (20 + 2*2*2*1*3 = 44B -> [68, 112))
    mv.setUint32(a2bOff + 28, 112, false); // aCurveOffset (4 * 12 = 48B -> [112, 160))
    mab[a2bOff + 68 + 0] = 1; // gridPoints[0] = 1 < 2
    mab[a2bOff + 68 + 1] = 2;
    mab[a2bOff + 68 + 2] = 2;
    mab[a2bOff + 68 + 3] = 2;
    mab[a2bOff + 68 + 16] = 1; // precision
    for (let c = 0; c < 3; c += 1) {
      writeAscii(mab, a2bOff + 32 + c * 12, 'curv');
    }
    for (let c = 0; c < 4; c += 1) {
      writeAscii(mab, a2bOff + 112 + c * 12, 'curv');
    }
    expect(() => inspectIccProfile(mab)).toThrow(/must be >= 2/);

    // P31-T28: mluc odd strLen rejected
    const mluc = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 40 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const mlv = new DataView(mluc.buffer);
    const descIdx = findTagRecordIndex(mluc, 'desc');
    const descOff = mlv.getUint32(128 + 4 + descIdx * 12 + 4, false);
    mlv.setUint32(descOff + 8, 1, false); // recordCount
    mlv.setUint32(descOff + 12, 12, false); // recordSize
    mlv.setUint32(descOff + 16 + 4, 5, false); // odd strLen
    mlv.setUint32(descOff + 16 + 8, 28, false); // strOffset
    expect(() => inspectIccProfile(mluc)).toThrow(/must be even/);

    // P31-T29: hasIccTag rejects duplicate tag signatures
    const dup = new Uint8Array(makeValidGray().byteLength + 12);
    const dupView = new DataView(dup.buffer);
    const src = makeValidGray();
    dup.set(src.subarray(0, 128), 0);
    dupView.setUint32(0, dup.byteLength, false);
    const origCount = new DataView(src.buffer).getUint32(128, false);
    dupView.setUint32(128, origCount + 1, false);
    for (let i = 0; i < origCount; i += 1) {
      const sOff = 132 + i * 12;
      dup.set(src.subarray(sOff, sOff + 12), sOff);
      const oldOff = dupView.getUint32(sOff + 4, false);
      dupView.setUint32(sOff + 4, oldOff + 12, false);
    }
    const extraRec = 132 + origCount * 12;
    dup.set(dup.subarray(132, 132 + 12), extraRec);
    dup.set(src.subarray(132 + origCount * 12), 132 + (origCount + 1) * 12);
    expect(hasIccTag(dup, 'desc')).toBe(false);
  });

  it('validates sRGB D65 wtpt/D50 header, XYZ tag length modulo, non-nmcl ncl2, and mluc 2-byte alignment (P32-T05, T06, T13..T17)', () => {
    // P32-T05 & T06: built-in sRGB header illuminant is D50, wtpt tag is D65
    const srgb = getStandardSrgbIccProfile();
    const sv = new DataView(srgb.buffer, srgb.byteOffset, srgb.byteLength);
    expect([sv.getInt32(68, false), sv.getInt32(72, false), sv.getInt32(76, false)]).toEqual([
      0x0000f6d6,
      0x00010000,
      0x0000d32d,
    ]);
    const wtptIdx = findTagRecordIndex(srgb, 'wtpt');
    const wtptOff = sv.getUint32(128 + 4 + wtptIdx * 12 + 4, false);
    expect([
      sv.getInt32(wtptOff + 8, false),
      sv.getInt32(wtptOff + 12, false),
      sv.getInt32(wtptOff + 16, false),
    ]).toEqual([62290, 65536, 71358]);
    const srgbInfo = inspectIccProfile(srgb);
    expect(srgbInfo.deviceClass).toBe('mntr');
    expect(srgbInfo.colorSpace).toBe('RGB ');

    // P32-T13 & T14: XYZ tag length must be 8 + 12*n (use 24 so subsequent tag stays 4-byte aligned)
    const badXyz = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ', payloadLength: 24 },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(badXyz)).toThrow(/8 \+ 12\*n/);

    const invalidTwoRxyz = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ', payloadLength: 20 },
        { sig: 'rXYZ', typeSig: 'XYZ ', payloadLength: 32 },
        { sig: 'gXYZ', typeSig: 'XYZ ', payloadLength: 20 },
        { sig: 'bXYZ', typeSig: 'XYZ ', payloadLength: 20 },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(invalidTwoRxyz)).toThrow(/must be exactly 20 bytes/);

    const privateSuffixTags = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ', payloadLength: 20 },
        { sig: 'kTRC', typeSig: 'curv' },
        { sig: 'cXYZ', typeSig: 'priv', payloadLength: 16 },
        { sig: 'xTRC', typeSig: 'priv', payloadLength: 16 },
      ],
    });
    expect(() => inspectIccProfile(privateSuffixTags)).not.toThrow();

    // P32-T15: non-nmcl profile with truncated ncl2 rejected
    const badNcl2 = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'ncl2', typeSig: 'ncl2', payloadLength: 20 },
      ],
    });
    expect(() => inspectIccProfile(badNcl2)).toThrow(/ncl2/);

    // P32-T16 & T17: mluc string offset must be 2-byte aligned when strLen > 0
    const makeMluc = (strOffset: number): Uint8Array => {
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
        ],
      });
      const v = new DataView(buf.buffer);
      const idx = findTagRecordIndex(buf, 'desc');
      const off = v.getUint32(128 + 4 + idx * 12 + 4, false);
      v.setUint32(off + 8, 1, false);
      v.setUint32(off + 12, 12, false);
      v.setUint32(off + 16 + 4, 4, false);
      v.setUint32(off + 16 + 8, strOffset, false);
      const cIdx = findTagRecordIndex(buf, 'cprt');
      const cOff = v.getUint32(128 + 4 + cIdx * 12 + 4, false);
      v.setUint32(cOff + 8, 1, false);
      v.setUint32(cOff + 12, 12, false);
      v.setUint32(cOff + 16, 0x656e5553, false);
      v.setUint32(cOff + 20, 4, false);
      v.setUint32(cOff + 24, 28, false);
      return buf;
    };
    expect(() => inspectIccProfile(makeMluc(29))).toThrow(/2-byte aligned/);
    expect(() => inspectIccProfile(makeMluc(28))).not.toThrow();
  });

  it('validates optional chad (sf32, 44 bytes) tag when present (P33-T07, P33-T08)', () => {
    const makeWithChad = (typeSig: string, length: number): Uint8Array =>
      buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
          { sig: 'chad', typeSig, payloadLength: length },
        ],
      });
    // P33-T07: valid 44-byte sf32 chad passes
    expect(() => inspectIccProfile(makeWithChad('sf32', 44))).not.toThrow();
    // P33-T08: wrong type or wrong length rejected
    expect(() => inspectIccProfile(makeWithChad('XYZ ', 44))).toThrow(Error);
    expect(() => inspectIccProfile(makeWithChad('sf32', 40))).toThrow(/44 bytes/);
    expect(() => inspectIccProfile(makeWithChad('sf32', 48))).toThrow(/44 bytes/);
  });

  it('rejects partially overlapping tag payloads while allowing identical shared ranges (P35-T13, P35-T14)', () => {
    // P35-T13: partial overlap between desc and cprt
    const overlap = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 60 },
        { sig: 'cprt', typeSig: 'text', payloadLength: 48 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const ov = new DataView(overlap.buffer);
    const descIdx = findTagRecordIndex(overlap, 'desc');
    const cprtIdx = findTagRecordIndex(overlap, 'cprt');
    const descOff = ov.getUint32(128 + 4 + descIdx * 12 + 4, false);
    ov.setUint32(128 + 4 + cprtIdx * 12 + 4, descOff + 32, false);
    expect(() => inspectIccProfile(overlap)).toThrow(/partially overlap/);

    // P35-T14: identical shared rTRC/gTRC/bTRC range allowed (standard sRGB shares TRC)
    expect(() => inspectIccProfile(getStandardSrgbIccProfile())).not.toThrow();
  });

  it('enforces O(N log N) tag overlap detection, ICC v4 mluc-only desc/cprt, exact 20-byte wtpt, and v2 desc alignment pad (P36-T09..T12)', () => {
    // P36-T09: 20,000 unique tags sharing identical wtpt range complete well under 100ms
    const base = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text', payloadLength: 16 },
        { sig: 'wtpt', typeSig: 'XYZ ', payloadLength: 20 },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const extraCount = 20_000;
    const totalTags = 4 + extraCount;
    const newTableSize = 128 + 4 + totalTags * 12;
    const dataBytes = base.subarray(128 + 4 + 4 * 12);
    const big = new Uint8Array(newTableSize + dataBytes.length);
    big.set(base.subarray(0, 128), 0);
    big.set(dataBytes, newTableSize);
    const bv = new DataView(big.buffer);
    const shift = newTableSize - (128 + 4 + 4 * 12);
    bv.setUint32(0, big.length, false);
    bv.setUint32(128, totalTags, false);
    const oldView = new DataView(base.buffer);
    let wtptOffset = 0;
    for (let i = 0; i < 4; i += 1) {
      const oldRec = 132 + i * 12;
      const newRec = 132 + i * 12;
      big.set(base.subarray(oldRec, oldRec + 4), newRec);
      const off = oldView.getUint32(oldRec + 4, false) + shift;
      const len = oldView.getUint32(oldRec + 8, false);
      bv.setUint32(newRec + 4, off, false);
      bv.setUint32(newRec + 8, len, false);
      if (i === 2) wtptOffset = off;
    }
    for (let i = 0; i < extraCount; i += 1) {
      const rec = 132 + (4 + i) * 12;
      big[rec] = 0x61 + (i % 26);
      big[rec + 1] = 0x61 + (Math.floor(i / 26) % 26);
      big[rec + 2] = 0x61 + (Math.floor(i / 676) % 26);
      big[rec + 3] = 0x61 + (Math.floor(i / 17576) % 26);
      bv.setUint32(rec + 4, wtptOffset, false);
      bv.setUint32(rec + 8, 20, false);
    }
    const start = performance.now();
    expect(() => inspectIccProfile(big)).not.toThrow();
    expect(performance.now() - start).toBeLessThan(100);

    // P36-T09b: contained range with same start offset rejected
    const contained = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 40 },
        { sig: 'cprt', typeSig: 'text', payloadLength: 20 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const cv = new DataView(contained.buffer);
    const descIdx = findTagRecordIndex(contained, 'desc');
    const cprtIdx = findTagRecordIndex(contained, 'cprt');
    cv.setUint32(
      128 + 4 + cprtIdx * 12 + 4,
      cv.getUint32(128 + 4 + descIdx * 12 + 4, false),
      false,
    );
    expect(() => inspectIccProfile(contained)).toThrow(/partially overlap/);

    // P36-T10: ICC v4 rejects v2 desc/text for desc/cprt tags
    const v4BadDesc = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 16 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 16 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(v4BadDesc)).toThrow(/invalid type signature/);

    const v4BadCprt = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'text', payloadLength: 16 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const v4cView = new DataView(v4BadCprt.buffer);
    const v4cDescIdx = findTagRecordIndex(v4BadCprt, 'desc');
    const v4cDescOff = v4cView.getUint32(128 + 4 + v4cDescIdx * 12 + 4, false);
    v4cView.setUint32(v4cDescOff + 8, 1, false);
    v4cView.setUint32(v4cDescOff + 12, 12, false);
    v4cView.setUint32(v4cDescOff + 16, 0x656e5553, false);
    v4cView.setUint32(v4cDescOff + 20, 2, false);
    v4cView.setUint32(v4cDescOff + 24, 28, false);
    expect(() => inspectIccProfile(v4BadCprt)).toThrow(/invalid type signature/);

    // P36-T11: wtpt length must be exactly 20 bytes
    const wtptTwoTriples = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ', payloadLength: 32 },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(wtptTwoTriples)).toThrow(/must be exactly 20 bytes/);

    // P36-T12: v2 desc with 2-byte zero alignment padding passes; non-zero 2 bytes rejected
    const descPad = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 16 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const dv = new DataView(descPad.buffer);
    const padDescIdx = findTagRecordIndex(descPad, 'desc');
    const padDescOff = dv.getUint32(128 + 4 + padDescIdx * 12 + 4, false);
    dv.setUint32(padDescOff + 8, 2, false); // asciiCount=2 -> unicodeOffset=14, 2 zero pad bytes
    expect(() => inspectIccProfile(descPad)).not.toThrow();

    descPad[padDescOff + 14] = 0x01;
    expect(() => inspectIccProfile(descPad)).toThrow(/truncated Unicode header/);
  });

  it('validates mluc structure, header date/time & reserved flags, v2 mluc rejection, and desc 4-byte alignment (P37-T08..T11)', () => {
    const makeV4Mluc = (
      records: Array<{ locale: number; len: number; off: number }>,
      recordSize = 12,
      payloadLength = 64,
    ): Uint8Array => {
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
        ],
      });
      const v = new DataView(buf.buffer);
      const dIdx = findTagRecordIndex(buf, 'desc');
      const dOff = v.getUint32(128 + 4 + dIdx * 12 + 4, false);
      v.setUint32(dOff + 8, records.length, false);
      v.setUint32(dOff + 12, recordSize, false);
      records.forEach((rec, i) => {
        const rOff = dOff + 16 + i * recordSize;
        v.setUint32(rOff, rec.locale, false);
        v.setUint32(rOff + 4, rec.len, false);
        v.setUint32(rOff + 8, rec.off, false);
      });
      const cIdx = findTagRecordIndex(buf, 'cprt');
      const cOff = v.getUint32(128 + 4 + cIdx * 12 + 4, false);
      v.setUint32(cOff + 8, 1, false);
      v.setUint32(cOff + 12, 12, false);
      v.setUint32(cOff + 16, 0x656e5553, false);
      v.setUint32(cOff + 20, 4, false);
      v.setUint32(cOff + 24, 28, false);
      return buf;
    };

    // P37-T08: mluc integrity
    expect(() => inspectIccProfile(makeV4Mluc([]))).toThrow(/at least one record/);
    expect(() =>
      inspectIccProfile(makeV4Mluc([{ locale: 0x656e5553, len: 2, off: 32 }], 16)),
    ).toThrow(/recordSize 16 must be 12/);
    expect(() =>
      inspectIccProfile(
        makeV4Mluc([
          { locale: 0x656e5553, len: 2, off: 40 },
          { locale: 0x656e5553, len: 2, off: 44 },
        ]),
      ),
    ).toThrow(/duplicate locale/);
    expect(() =>
      inspectIccProfile(
        makeV4Mluc([
          { locale: 0x656e5553, len: 8, off: 40 },
          { locale: 0x656e4742, len: 8, off: 44 },
        ]),
      ),
    ).toThrow(/partially overlap/);
    expect(() =>
      inspectIccProfile(makeV4Mluc([{ locale: 0x656e5553, len: 2, off: 0 }])),
    ).toThrow(/overlaps record table/);
    expect(() =>
      inspectIccProfile(
        makeV4Mluc(
          [
            { locale: 0x656e5553, len: 8, off: 40 },
            { locale: 0x656e4742, len: 8, off: 40 },
          ],
          12,
          48,
        ),
      ),
    ).not.toThrow();

    // P37-T09: header date/time and reserved flags bits 2..15
    const baseV2 = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const badDate = new Uint8Array(baseV2);
    const bdv = new DataView(badDate.buffer);
    bdv.setUint16(24, 2026, false);
    bdv.setUint16(26, 99, false);
    expect(() => inspectIccProfile(badDate)).toThrow(/date\/time is invalid/);

    const badFlags = new Uint8Array(baseV2);
    new DataView(badFlags.buffer).setUint32(44, 0x00000004, false);
    expect(() => inspectIccProfile(badFlags)).toThrow(/reserved bits 2\.\.15/);

    const vendorFlags = new Uint8Array(baseV2);
    new DataView(vendorFlags.buffer).setUint32(44, 0x00020003, false);
    expect(() => inspectIccProfile(vendorFlags)).not.toThrow();

    // P37-T10: ICC v2 rejects mluc for desc/cprt
    const v2Mluc = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    expect(() => inspectIccProfile(v2Mluc)).toThrow(/invalid type signature/);

    // P37-T11: v2 desc zero pad must land on a 4-byte boundary
    const makeDescLen = (asciiCount: number, payloadLength: number): Uint8Array => {
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        tags: [
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
          { sig: 'desc', typeSig: 'desc', payloadLength },
        ],
      });
      const v = new DataView(buf.buffer);
      const idx = findTagRecordIndex(buf, 'desc');
      const off = v.getUint32(128 + 4 + idx * 12 + 4, false);
      v.setUint32(off + 8, asciiCount, false);
      return buf;
    };
    expect(() => inspectIccProfile(makeDescLen(4, 19))).toThrow(/truncated Unicode header/);
    expect(() => inspectIccProfile(makeDescLen(5, 20))).not.toThrow();
  });

  it('validates mAB/mBA channel equality when CLUT is absent and calendar dateTimeNumber (P38-T08, P38-T09)', () => {
    // P38-T08: mAB/mBA with clutOffset=0 and inCh !== outCh rejected
    const badMabNoClut = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 32 + 3 * 12 },
        { sig: 'B2A0', typeSig: 'mBA ', payloadLength: 32 + 3 * 12 },
      ],
    });
    const bmView = new DataView(badMabNoClut.buffer);
    for (const sig of ['desc', 'cprt']) {
      const idx = findTagRecordIndex(badMabNoClut, sig);
      const off = bmView.getUint32(128 + 4 + idx * 12 + 4, false);
      bmView.setUint32(off + 8, 1, false);
      bmView.setUint32(off + 12, 12, false);
      bmView.setUint32(off + 16, 0x656e5553, false);
      bmView.setUint32(off + 20, 2, false);
      bmView.setUint32(off + 24, 28, false);
    }
    const a2bIdx = findTagRecordIndex(badMabNoClut, 'A2B0');
    const a2bOff = bmView.getUint32(128 + 4 + a2bIdx * 12 + 4, false);
    bmView.setUint32(a2bOff + 12, 32, false); // bCurveOffset = 32
    bmView.setUint32(a2bOff + 24, 0, false); // clutOffset = 0
    bmView.setUint32(a2bOff + 28, 0, false); // aCurveOffset = 0
    expect(() => inspectIccProfile(badMabNoClut)).toThrow(/equal input\/output channels/);

    // P38-T09: calendar date/time validation (leap year & 0-year)
    const makeWithDate = (dt: readonly [number, number, number, number, number, number]): Uint8Array => {
      const buf = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
        ],
      });
      const v = new DataView(buf.buffer);
      dt.forEach((val, idx) => v.setUint16(24 + idx * 2, val, false));
      return buf;
    };
    expect(() => inspectIccProfile(makeWithDate([2026, 2, 30, 12, 0, 0]))).toThrow(/date\/time is invalid/);
    expect(() => inspectIccProfile(makeWithDate([2025, 2, 29, 0, 0, 0]))).toThrow(/date\/time is invalid/);
    expect(() => inspectIccProfile(makeWithDate([0, 5, 10, 0, 0, 0]))).toThrow(/date\/time is invalid/);
    expect(() => inspectIccProfile(makeWithDate([2024, 2, 29, 0, 0, 0]))).not.toThrow();
    expect(() => inspectIccProfile(makeWithDate([0, 0, 0, 0, 0, 0]))).not.toThrow();
  });

  it('enforces link pseq, exact 20-byte standard XYZ tags, gamt validation, and strictOutputTags (P39-T09..T12)', () => {
    // P39-T09: link requires pseq (>=12B, type 'pseq')
    const linkNoPseq = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(linkNoPseq)).toThrow(/pseq/);

    const linkBadPseqType = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'text', payloadLength: 12 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(linkBadPseqType)).toThrow(/pseq.*invalid type signature/);

    const linkShortPseq = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 8 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(linkShortPseq)).toThrow(/pseq.*truncated/);

    // P39-T10: standard single XYZ tags (rXYZ/gXYZ/bXYZ/lumi/bkpt) must be exactly 20 bytes
    for (const tag of ['rXYZ', 'gXYZ', 'bXYZ', 'lumi', 'bkpt'] as const) {
      const badSingle = buildSyntheticIcc({
        deviceClass: 'mntr',
        colorSpace: 'GRAY',
        pcs: 'XYZ ',
        tags: [
          { sig: 'desc', typeSig: 'desc' },
          { sig: 'cprt', typeSig: 'text' },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'kTRC', typeSig: 'curv' },
          { sig: tag, typeSig: 'XYZ ', payloadLength: 32 },
        ],
      });
      expect(() => inspectIccProfile(badSingle)).toThrow(/must be exactly 20 bytes/);
    }

    // P39-T11: gamt tag type & output channel count validation
    const badGamtType = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'gamt', typeSig: 'mAB ', payloadLength: 44 },
      ],
    });
    expect(() => inspectIccProfile(badGamtType)).toThrow(/gamt.*invalid type signature/);

    const badGamtCh = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'gamt', typeSig: 'mft1', payloadLength: 48 + 256 * 3 + Math.pow(2, 3) * 3 + 256 * 3 },
      ],
    });
    const gv = new DataView(badGamtCh.buffer);
    const gIdx = findTagRecordIndex(badGamtCh, 'gamt');
    const gOff = gv.getUint32(128 + 4 + gIdx * 12 + 4, false);
    badGamtCh[gOff + 8] = 3; // pcs Lab = 3
    badGamtCh[gOff + 9] = 3; // invalid outCh (must be 1)
    badGamtCh[gOff + 10] = 2; // gridPoints
    expect(() => inspectIccProfile(badGamtCh)).toThrow(/gamt output channel count 3/);

    // P39-T12: strictOutputTags enforces A2B0/1/2, B2A0/1/2, gamt on non-GRAY prtr
    const minimalPrtr = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
      ],
    });
    expect(() => inspectIccProfile(minimalPrtr)).not.toThrow();
    expect(() => inspectIccProfile(minimalPrtr, { strictOutputTags: true })).toThrow(/ISO 15076-1 §8\.5 tag A2B1/);

    // Real bundled CMYK profiles pass strictOutputTags: true
    for (const name of ['ISOcoated_v2_eci.icc', 'JapanColor2001Coated.icc', 'WAN-IFRAnewspaper26v5.icc']) {
      expect(() => inspectIccProfile(readIcc(name), { strictOutputTags: true })).not.toThrow();
    }
  });

  it('validates pseq count/bounds and rejects v4-only tag types in ICC v2 profiles (Patch 40)', () => {
    const writeV4Mluc = (buf: Uint8Array, sig: 'desc' | 'cprt'): void => {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const idx = findTagRecordIndex(buf, sig);
      const off = dv.getUint32(128 + 4 + idx * 12 + 4, false);
      dv.setUint32(off + 8, 1, false);
      dv.setUint32(off + 12, 12, false);
      dv.setUint32(off + 16, 0x656e5553, false);
      dv.setUint32(off + 20, 2, false);
      dv.setUint32(off + 24, 28, false);
    };

    // P40-T05a: pseq count=0xFFFFFFFF rejected
    const hugePseq = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 },
      ],
    });
    writeV4Mluc(hugePseq, 'desc');
    writeV4Mluc(hugePseq, 'cprt');
    const hpView = new DataView(hugePseq.buffer);
    const hpOff = hpView.getUint32(128 + 4 + findTagRecordIndex(hugePseq, 'pseq') * 12 + 4, false);
    hpView.setUint32(hpOff + 8, 0xffffffff, false);
    expect(() => inspectIccProfile(hugePseq)).toThrow(/pseq.*exceeds/i);

    // P40-T05b: pseq count=1 in 12B payload rejected
    const shortPseq = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 },
      ],
    });
    writeV4Mluc(shortPseq, 'desc');
    writeV4Mluc(shortPseq, 'cprt');
    const spView = new DataView(shortPseq.buffer);
    const spOff = spView.getUint32(128 + 4 + findTagRecordIndex(shortPseq, 'pseq') * 12 + 4, false);
    spView.setUint32(spOff + 8, 1, false);
    expect(() => inspectIccProfile(shortPseq)).toThrow(/pseq.*exceeds/i);

    // P40-T05c: valid v4 pseq with count=1 and 2 embedded mluc tags passes
    const validPseq = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 + 20 + 32 + 32 },
      ],
    });
    writeV4Mluc(validPseq, 'desc');
    writeV4Mluc(validPseq, 'cprt');
    const vpView = new DataView(validPseq.buffer);
    const vpOff = vpView.getUint32(128 + 4 + findTagRecordIndex(validPseq, 'pseq') * 12 + 4, false);
    vpView.setUint32(vpOff + 8, 1, false);
    for (const mlucRel of [12 + 20, 12 + 20 + 32]) {
      writeAscii(validPseq, vpOff + mlucRel, 'mluc');
      vpView.setUint32(vpOff + mlucRel + 8, 1, false);
      vpView.setUint32(vpOff + mlucRel + 12, 12, false);
      vpView.setUint32(vpOff + mlucRel + 16, 0x656e5553, false);
      vpView.setUint32(vpOff + mlucRel + 20, 2, false);
      vpView.setUint32(vpOff + mlucRel + 24, 28, false);
    }
    expect(() => inspectIccProfile(validPseq)).not.toThrow();

    // P40-T06: ICC v2 rejects v4-only mAB / mBA / para / gamt(mBA)
    const v2Mab = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mAB ', payloadLength: 60 },
        { sig: 'B2A0', typeSig: 'mft2' },
      ],
    });
    expect(() => inspectIccProfile(v2Mab)).toThrow(/A2B0.*invalid type signature/);

    const v2Mba = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mBA ', payloadLength: 60 },
      ],
    });
    expect(() => inspectIccProfile(v2Mba)).toThrow(/B2A0.*invalid type signature/);

    const v2Para = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'para', payloadLength: 16 },
      ],
    });
    expect(() => inspectIccProfile(v2Para)).toThrow(/kTRC.*invalid type signature/);

    const v2GamtMba = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'gamt', typeSig: 'mBA ', payloadLength: 60 },
      ],
    });
    expect(() => inspectIccProfile(v2GamtMba)).toThrow(/gamt.*invalid type signature/);
  });

  it('validates pseq mluc via SSOT, 2B/4B alignment, v2 scriptCount, and DeviceLink empty pseq (Patch 41)', () => {
    const writeV4Mluc = (buf: Uint8Array, sig: 'desc' | 'cprt'): void => {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const idx = findTagRecordIndex(buf, sig);
      const off = dv.getUint32(128 + 4 + idx * 12 + 4, false);
      dv.setUint32(off + 8, 1, false);
      dv.setUint32(off + 12, 12, false);
      dv.setUint32(off + 16, 0x656e5553, false);
      dv.setUint32(off + 20, 2, false);
      dv.setUint32(off + 24, 28, false);
    };

    const makeV4PseqLink = (pseqPayloadLength: number): { buf: Uint8Array; off: number; dv: DataView } => {
      const buf = buildSyntheticIcc({
        deviceClass: 'link',
        colorSpace: 'CMYK',
        pcs: 'CMYK',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'A2B0', typeSig: 'mft1' },
          { sig: 'pseq', typeSig: 'pseq', payloadLength: pseqPayloadLength },
        ],
      });
      writeV4Mluc(buf, 'desc');
      writeV4Mluc(buf, 'cprt');
      const dv = new DataView(buf.buffer);
      const off = dv.getUint32(128 + 4 + findTagRecordIndex(buf, 'pseq') * 12 + 4, false);
      return { buf, off, dv };
    };

    // ICC-A1: recordCount=0 in embedded pseq mluc rejected
    const r0 = makeV4PseqLink(12 + 20 + 16 + 32);
    r0.dv.setUint32(r0.off + 8, 1, false);
    writeAscii(r0.buf, r0.off + 32, 'mluc');
    r0.dv.setUint32(r0.off + 32 + 8, 0, false);
    r0.dv.setUint32(r0.off + 32 + 12, 12, false);
    expect(() => inspectIccProfile(r0.buf)).toThrow(/at least one record/);

    // ICC-A1: odd strLen rejected
    const oddLen = makeV4PseqLink(12 + 20 + 32 + 32);
    oddLen.dv.setUint32(oddLen.off + 8, 1, false);
    writeAscii(oddLen.buf, oddLen.off + 32, 'mluc');
    oddLen.dv.setUint32(oddLen.off + 32 + 8, 1, false);
    oddLen.dv.setUint32(oddLen.off + 32 + 12, 12, false);
    oddLen.dv.setUint32(oddLen.off + 32 + 16, 0x656e5553, false);
    oddLen.dv.setUint32(oddLen.off + 32 + 20, 3, false);
    oddLen.dv.setUint32(oddLen.off + 32 + 24, 28, false);
    expect(() => inspectIccProfile(oddLen.buf)).toThrow(/must be even/);

    // ICC-A1: odd strOffset rejected
    const oddOff = makeV4PseqLink(12 + 20 + 32 + 32);
    oddOff.dv.setUint32(oddOff.off + 8, 1, false);
    writeAscii(oddOff.buf, oddOff.off + 32, 'mluc');
    oddOff.dv.setUint32(oddOff.off + 32 + 8, 1, false);
    oddOff.dv.setUint32(oddOff.off + 32 + 12, 12, false);
    oddOff.dv.setUint32(oddOff.off + 32 + 16, 0x656e5553, false);
    oddOff.dv.setUint32(oddOff.off + 32 + 20, 2, false);
    oddOff.dv.setUint32(oddOff.off + 32 + 24, 29, false);
    expect(() => inspectIccProfile(oddOff.buf)).toThrow(/2-byte aligned/);

    // ICC-A1: duplicate localeKey rejected
    const dupLoc = makeV4PseqLink(12 + 20 + 44 + 32);
    dupLoc.dv.setUint32(dupLoc.off + 8, 1, false);
    writeAscii(dupLoc.buf, dupLoc.off + 32, 'mluc');
    dupLoc.dv.setUint32(dupLoc.off + 32 + 8, 2, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 12, 12, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 16, 0x656e5553, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 20, 2, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 24, 40, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 28, 0x656e5553, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 32, 2, false);
    dupLoc.dv.setUint32(dupLoc.off + 32 + 36, 42, false);
    expect(() => inspectIccProfile(dupLoc.buf)).toThrow(/duplicate locale/);

    // ICC-A1: partially overlapping string ranges rejected
    const ovStr = makeV4PseqLink(12 + 20 + 48 + 32);
    ovStr.dv.setUint32(ovStr.off + 8, 1, false);
    writeAscii(ovStr.buf, ovStr.off + 32, 'mluc');
    ovStr.dv.setUint32(ovStr.off + 32 + 8, 2, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 12, 12, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 16, 0x656e5553, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 20, 4, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 24, 40, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 28, 0x6b6f4b52, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 32, 4, false);
    ovStr.dv.setUint32(ovStr.off + 32 + 36, 42, false);
    expect(() => inspectIccProfile(ovStr.buf)).toThrow(/partially overlap/);

    // ICC-A2: 2-byte unpadded 30-byte mluc followed directly by next mluc passes
    const unpad = makeV4PseqLink(12 + 20 + 30 + 30);
    unpad.dv.setUint32(unpad.off + 8, 1, false);
    for (const rel of [32, 62]) {
      writeAscii(unpad.buf, unpad.off + rel, 'mluc');
      unpad.dv.setUint32(unpad.off + rel + 8, 1, false);
      unpad.dv.setUint32(unpad.off + rel + 12, 12, false);
      unpad.dv.setUint32(unpad.off + rel + 16, 0x656e5553, false);
      unpad.dv.setUint32(unpad.off + rel + 20, 2, false);
      unpad.dv.setUint32(unpad.off + rel + 24, 28, false);
    }
    expect(() => inspectIccProfile(unpad.buf)).not.toThrow();

    // ICC-A2: 4-byte padded (2B zero pad) 30-byte mluc passes
    const pad4 = makeV4PseqLink(12 + 20 + 32 + 32);
    pad4.dv.setUint32(pad4.off + 8, 1, false);
    for (const rel of [32, 64]) {
      writeAscii(pad4.buf, pad4.off + rel, 'mluc');
      pad4.dv.setUint32(pad4.off + rel + 8, 1, false);
      pad4.dv.setUint32(pad4.off + rel + 12, 12, false);
      pad4.dv.setUint32(pad4.off + rel + 16, 0x656e5553, false);
      pad4.dv.setUint32(pad4.off + rel + 20, 2, false);
      pad4.dv.setUint32(pad4.off + rel + 24, 28, false);
    }
    expect(() => inspectIccProfile(pad4.buf)).not.toThrow();

    // ICC-A3: v2 pseq desc scriptCount = 68 rejected
    const badScript = buildSyntheticIcc({
      deviceClass: 'link',
      colorSpace: 'CMYK',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 216 },
        { sig: 'A2B0', typeSig: 'mft1' },
      ],
    });
    const bsDv = new DataView(badScript.buffer);
    const bsOff = bsDv.getUint32(128 + 4 + findTagRecordIndex(badScript, 'pseq') * 12 + 4, false);
    bsDv.setUint32(bsOff + 8, 1, false);
    writeAscii(badScript, bsOff + 32, 'desc');
    bsDv.setUint32(bsOff + 40, 2, false);
    badScript[bsOff + 44] = 0x41;
    badScript[bsOff + 45] = 0x00;
    badScript[bsOff + 32 + 12 + 2 + 8 + 2] = 68;
    writeAscii(badScript, bsOff + 124, 'desc');
    bsDv.setUint32(bsOff + 132, 2, false);
    badScript[bsOff + 136] = 0x42;
    badScript[bsOff + 137] = 0x00;
    expect(() => inspectIccProfile(badScript)).toThrow(/scriptCount 68 exceeds maximum 67/);

    // ICC-A4: DeviceLink pseq count = 0 rejected; optional prtr pseq count = 0 accepted
    const emptyLink = makeV4PseqLink(12);
    emptyLink.dv.setUint32(emptyLink.off + 8, 0, false);
    expect(() => inspectIccProfile(emptyLink.buf)).toThrow(/must contain at least one profile description/);

    const emptyPrtr = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 12 },
      ],
    });
    expect(() => inspectIccProfile(emptyPrtr)).not.toThrow();
  });

  it('rejects non-zero pseq padding, trailing bytes, and allows empty mluc strOffset=0 (Patch 42)', () => {
    const writeV4Mluc = (buf: Uint8Array, sig: 'desc' | 'cprt'): void => {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const idx = findTagRecordIndex(buf, sig);
      const off = dv.getUint32(128 + 4 + idx * 12 + 4, false);
      dv.setUint32(off + 8, 1, false);
      dv.setUint32(off + 12, 12, false);
      dv.setUint32(off + 16, 0x656e5553, false);
      dv.setUint32(off + 20, 2, false);
      dv.setUint32(off + 24, 28, false);
    };
    const makeV4PseqLink = (pseqPayloadLength: number): { buf: Uint8Array; off: number; dv: DataView } => {
      const buf = buildSyntheticIcc({
        deviceClass: 'link',
        colorSpace: 'CMYK',
        pcs: 'CMYK',
        versionMajor: 4,
        versionMinor: 0,
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'A2B0', typeSig: 'mft1' },
          { sig: 'pseq', typeSig: 'pseq', payloadLength: pseqPayloadLength },
        ],
      });
      writeV4Mluc(buf, 'desc');
      writeV4Mluc(buf, 'cprt');
      const dv = new DataView(buf.buffer);
      const off = dv.getUint32(128 + 4 + findTagRecordIndex(buf, 'pseq') * 12 + 4, false);
      return { buf, off, dv };
    };
    const writeSimpleMluc = (buf: Uint8Array, dv: DataView, absOff: number): void => {
      writeAscii(buf, absOff, 'mluc');
      dv.setUint32(absOff + 8, 1, false);
      dv.setUint32(absOff + 12, 12, false);
      dv.setUint32(absOff + 16, 0x656e5553, false);
      dv.setUint32(absOff + 20, 2, false);
      dv.setUint32(absOff + 24, 28, false);
    };

    // ICC-B1: non-zero 2B pad between entries rejected
    const badEntryPad = makeV4PseqLink(12 + (20 + 30 + 32) + (20 + 30 + 30));
    badEntryPad.dv.setUint32(badEntryPad.off + 8, 2, false);
    writeSimpleMluc(badEntryPad.buf, badEntryPad.dv, badEntryPad.off + 32);
    writeSimpleMluc(badEntryPad.buf, badEntryPad.dv, badEntryPad.off + 62);
    badEntryPad.buf[badEntryPad.off + 92] = 0xde;
    badEntryPad.buf[badEntryPad.off + 93] = 0xad;
    writeSimpleMluc(badEntryPad.buf, badEntryPad.dv, badEntryPad.off + 114);
    writeSimpleMluc(badEntryPad.buf, badEntryPad.dv, badEntryPad.off + 144);
    expect(() => inspectIccProfile(badEntryPad.buf)).toThrow();

    // ICC-B2: non-zero trailing pad at end rejected
    const badEndPad = makeV4PseqLink(12 + 20 + 32 + 32);
    badEndPad.dv.setUint32(badEndPad.off + 8, 1, false);
    writeSimpleMluc(badEndPad.buf, badEndPad.dv, badEndPad.off + 32);
    writeSimpleMluc(badEndPad.buf, badEndPad.dv, badEndPad.off + 64);
    badEndPad.buf[badEndPad.off + 94] = 0x01;
    expect(() => inspectIccProfile(badEndPad.buf)).toThrow(/non-zero trailing padding/);

    // ICC-B2: non-link count=0 with trailing bytes rejected
    const trailingZero = buildSyntheticIcc({
      deviceClass: 'prtr',
      colorSpace: 'CMYK',
      pcs: 'Lab ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'B2A0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: 16 },
      ],
    });
    expect(() => inspectIccProfile(trailingZero)).toThrow(/trailing bytes/);

    // ICC-B2: trailing garbage bytes after valid v4 pseq entry rejected
    const trailingGarbage = makeV4PseqLink(12 + 20 + 32 + 32 + 8);
    trailingGarbage.dv.setUint32(trailingGarbage.off + 8, 1, false);
    writeSimpleMluc(trailingGarbage.buf, trailingGarbage.dv, trailingGarbage.off + 32);
    writeSimpleMluc(trailingGarbage.buf, trailingGarbage.dv, trailingGarbage.off + 64);
    expect(() => inspectIccProfile(trailingGarbage.buf)).toThrow(/unexpected trailing bytes/);

    // ICC-B3: mluc empty record { strLen: 0, strOffset: 0 } allowed, strOffset > maxLength rejected
    const emptyStrOk = buildSyntheticIcc({
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      pcs: 'XYZ ',
      versionMajor: 4,
      versionMinor: 0,
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 28 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    writeV4Mluc(emptyStrOk, 'cprt');
    const esDv = new DataView(emptyStrOk.buffer);
    const esOff = esDv.getUint32(128 + 4 + findTagRecordIndex(emptyStrOk, 'desc') * 12 + 4, false);
    esDv.setUint32(esOff + 8, 1, false);
    esDv.setUint32(esOff + 12, 12, false);
    esDv.setUint32(esOff + 16, 0x656e5553, false);
    esDv.setUint32(esOff + 20, 0, false); // strLen = 0
    esDv.setUint32(esOff + 24, 0, false); // strOffset = 0
    expect(() => inspectIccProfile(emptyStrOk)).not.toThrow();

    const badEmptyOff = new Uint8Array(emptyStrOk);
    new DataView(badEmptyOff.buffer).setUint32(esOff + 24, 999, false);
    expect(() => inspectIccProfile(badEmptyOff)).toThrow(/exceeds tag length/);
  });

  it('computes canonical MD5 even when header Profile ID bytes 84..99 are forged/stale (P44 / ICC-01)', () => {
    const iso = new Uint8Array(readIcc('ISOcoated_v2_eci.icc'));
    const japan = new Uint8Array(readIcc('JapanColor2001Coated.icc'));
    iso.fill(0x42, 84, 100);
    japan.fill(0x42, 84, 100);
    expect(getIccProfileId(iso)).not.toBe(getIccProfileId(japan));
    expect(getIccProfileId(iso)).toBe(getIccProfileId(readIcc('ISOcoated_v2_eci.icc')));
  });

  it('rejects v2 desc tags with asciiCount < 1 (P44 / ICC-02)', () => {
    const badDesc = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: 92 },
        { sig: 'cprt', typeSig: 'text', payloadLength: 12 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const dv = new DataView(badDesc.buffer);
    const descOff = dv.getUint32(128 + 4 + findTagRecordIndex(badDesc, 'desc') * 12 + 4, false);
    dv.setUint32(descOff + 8, 0, false); // asciiCount = 0
    expect(() => inspectIccProfile(badDesc)).toThrow(/asciiCount.*>= 1/);
  });

  it('rejects mluc tags with non-zero reserved bytes 4..7 (P44 / ICC-03)', () => {
    const badMluc = buildSyntheticIcc({
      versionMajor: 4,
      versionMinor: 2,
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const dv = new DataView(badMluc.buffer);
    const writeLocalMluc = (sig: string): number => {
      const off = dv.getUint32(128 + 4 + findTagRecordIndex(badMluc, sig) * 12 + 4, false);
      dv.setUint32(off + 8, 1, false);
      dv.setUint32(off + 12, 12, false);
      dv.setUint32(off + 16, 0x656e5553, false);
      dv.setUint32(off + 20, 4, false);
      dv.setUint32(off + 24, 28, false);
      return off;
    };
    const descOff = writeLocalMluc('desc');
    writeLocalMluc('cprt');
    dv.setUint32(descOff + 4, 0xdeadbeef, false);
    expect(() => inspectIccProfile(badMluc)).toThrow(/reserved bytes 4\.\.7 must be 0/);
  });

  it('enforces reserved zero bytes, desc/text NUL termination, curv/para trailing bytes, and hasIccTag overlap (P45-T12..T21)', () => {
    // P45-T12: non-zero reserved bytes 4..7 on desc/text
    const badDescRes = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const brDv = new DataView(badDescRes.buffer);
    const brDescOff = brDv.getUint32(128 + 4 + findTagRecordIndex(badDescRes, 'desc') * 12 + 4, false);
    brDv.setUint32(brDescOff + 4, 1, false);
    expect(() => inspectIccProfile(badDescRes)).toThrow(/reserved bytes 4\.\.7 must be 0/);

    // P45-T14 & P45-T16: missing NUL terminator on desc and text
    const noNulDesc = new Uint8Array(badDescRes);
    const ndDv = new DataView(noNulDesc.buffer);
    ndDv.setUint32(brDescOff + 4, 0, false);
    noNulDesc[brDescOff + 12] = 0x41; // 'A' without NUL
    expect(() => inspectIccProfile(noNulDesc)).toThrow(/NUL-terminated/);

    const noNulText = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text', payloadLength: 12 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv' },
      ],
    });
    const ntDv = new DataView(noNulText.buffer);
    const cprtOff = ntDv.getUint32(128 + 4 + findTagRecordIndex(noNulText, 'cprt') * 12 + 4, false);
    noNulText[cprtOff + 11] = 0x41;
    expect(() => inspectIccProfile(noNulText)).toThrow(/NUL-terminated/);

    // P45-T18: curv trailing garbage rejected
    const badCurv = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'GRAY',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'kTRC', typeSig: 'curv', payloadLength: 20 },
      ],
    });
    const bcDv = new DataView(badCurv.buffer);
    const ktrcOff = bcDv.getUint32(128 + 4 + findTagRecordIndex(badCurv, 'kTRC') * 12 + 4, false);
    badCurv[ktrcOff + 19] = 0xee;
    expect(() => inspectIccProfile(badCurv)).toThrow(/unexpected trailing bytes/);

    // P45-T20 & P45-T21: hasIccTag rejects partial overlap, allows identical sharing
    const shareOk = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text' },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
      ],
    });
    const soDv = new DataView(shareOk.buffer);
    const rTrcIdx = findTagRecordIndex(shareOk, 'rTRC');
    const gTrcIdx = findTagRecordIndex(shareOk, 'gTRC');
    const rTrcOff = soDv.getUint32(128 + 4 + rTrcIdx * 12 + 4, false);
    soDv.setUint32(128 + 4 + gTrcIdx * 12 + 4, rTrcOff, false);
    soDv.setUint32(128 + 4 + gTrcIdx * 12 + 8, 12, false);
    expect(hasIccTag(shareOk, 'rTRC')).toBe(true);

    const partialOverlap = new Uint8Array(shareOk);
    const poDv = new DataView(partialOverlap.buffer);
    const wtptIdx = findTagRecordIndex(partialOverlap, 'wtpt');
    const wtptOff = poDv.getUint32(128 + 4 + wtptIdx * 12 + 4, false);
    poDv.setUint32(128 + 4 + rTrcIdx * 12 + 4, wtptOff + 4, false);
    expect(hasIccTag(partialOverlap, 'rTRC')).toBe(false);
  });

  it('rejects lone UTF-16BE surrogates, non-ASCII text/desc, and unexpected mluc trailing bytes (P47 / WU-P47-10, WU-P47-11)', () => {
    // 1. mluc with lone UTF-16BE high surrogate (0xD800) rejected; valid pair passes
    const buildMlucIcc = (codeUnits: number[], extraTrailing = 0): Uint8Array => {
      const strBytes = codeUnits.length * 2;
      const rawMlucLen = 16 + 12 + strBytes + extraTrailing;
      const mlucLen = Math.ceil(rawMlucLen / 4) * 4;
      const buf = buildSyntheticIcc({
        versionMajor: 4,
        versionMinor: 2,
        deviceClass: 'mntr',
        colorSpace: 'RGB ',
        pcs: 'XYZ ',
        tags: [
          { sig: 'desc', typeSig: 'mluc', payloadLength: mlucLen },
          { sig: 'cprt', typeSig: 'mluc', payloadLength: 32 },
          { sig: 'wtpt', typeSig: 'XYZ ' },
          { sig: 'rTRC', typeSig: 'curv' },
          { sig: 'gTRC', typeSig: 'curv' },
          { sig: 'bTRC', typeSig: 'curv' },
          { sig: 'rXYZ', typeSig: 'XYZ ' },
          { sig: 'gXYZ', typeSig: 'XYZ ' },
          { sig: 'bXYZ', typeSig: 'XYZ ' },
        ],
      });
      const dv = new DataView(buf.buffer);
      const descIdx = findTagRecordIndex(buf, 'desc');
      const descOff = dv.getUint32(128 + 4 + descIdx * 12 + 4, false);
      dv.setUint32(descOff + 8, 1, false); // record count
      dv.setUint32(descOff + 12, 12, false); // record size
      dv.setUint32(descOff + 20, strBytes, false);
      dv.setUint32(descOff + 24, 28, false);
      for (let i = 0; i < codeUnits.length; i += 1) {
        dv.setUint16(descOff + 28 + i * 2, codeUnits[i]!, false);
      }
      if (extraTrailing > 0) {
        buf[descOff + 28 + strBytes] = 0xaa;
      }
      const cprtIdx = findTagRecordIndex(buf, 'cprt');
      const cprtOff = dv.getUint32(128 + 4 + cprtIdx * 12 + 4, false);
      dv.setUint32(cprtOff + 8, 1, false);
      dv.setUint32(cprtOff + 12, 12, false);
      dv.setUint32(cprtOff + 20, 4, false);
      dv.setUint32(cprtOff + 24, 28, false);
      dv.setUint16(cprtOff + 28, 0x0041, false);
      return buf;
    };

    expect(() => inspectIccProfile(buildMlucIcc([0xd800]))).toThrow(/UTF-16BE/);
    expect(() => inspectIccProfile(buildMlucIcc([0xdc00]))).toThrow(/UTF-16BE/);
    expect(() => inspectIccProfile(buildMlucIcc([0xd83d, 0xde00]))).not.toThrow();
    expect(() => inspectIccProfile(buildMlucIcc([0x0041], 4))).toThrow(/unexpected trailing bytes/);

    // 2. v2 text with non-ASCII byte (>0x7F) rejected
    const badText = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text', payloadLength: 12 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
        { sig: 'rXYZ', typeSig: 'XYZ ' },
        { sig: 'gXYZ', typeSig: 'XYZ ' },
        { sig: 'bXYZ', typeSig: 'XYZ ' },
      ],
    });
    const btDv = new DataView(badText.buffer);
    const cprtOff = btDv.getUint32(128 + 4 + findTagRecordIndex(badText, 'cprt') * 12 + 4, false);
    badText[cprtOff + 8] = 0xc0;
    badText[cprtOff + 11] = 0;
    expect(() => inspectIccProfile(badText)).toThrow(/7-bit ASCII/);
  });
});

describe('P48 contract matrix: top-level desc vs pseq embedded desc', () => {
  const buildV2DescBytes = (
    asciiBytes: number[],
    utf16BeUnits: number[],
    scriptCount = 0,
  ): Uint8Array => {
    const unicodeOffset = 12 + asciiBytes.length;
    const scriptOffset = unicodeOffset + 8 + utf16BeUnits.length * 2;
    const totalLen = scriptOffset + 3 + 67;
    const out = new Uint8Array(totalLen);
    const dv = new DataView(out.buffer);
    out.set([0x64, 0x65, 0x73, 0x63], 0); // 'desc'
    dv.setUint32(4, 0, false); // reserved
    dv.setUint32(8, asciiBytes.length, false);
    out.set(asciiBytes, 12);
    dv.setUint32(unicodeOffset, 0, false); // language code
    dv.setUint32(unicodeOffset + 4, utf16BeUnits.length, false);
    for (let i = 0; i < utf16BeUnits.length; i += 1) {
      dv.setUint16(unicodeOffset + 8 + i * 2, utf16BeUnits[i]!, false);
    }
    dv.setUint16(scriptOffset, 0, false);
    out[scriptOffset + 2] = scriptCount;
    return out;
  };

  const buildTopLevelDescIcc = (descBytes: Uint8Array): Uint8Array => {
    const paddedLen = Math.ceil(descBytes.length / 4) * 4;
    const buf = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'mntr',
      colorSpace: 'RGB ',
      pcs: 'XYZ ',
      tags: [
        { sig: 'desc', typeSig: 'desc', payloadLength: paddedLen },
        { sig: 'cprt', typeSig: 'text', payloadLength: 12 },
        { sig: 'wtpt', typeSig: 'XYZ ' },
        { sig: 'rTRC', typeSig: 'curv' },
        { sig: 'gTRC', typeSig: 'curv' },
        { sig: 'bTRC', typeSig: 'curv' },
        { sig: 'rXYZ', typeSig: 'XYZ ' },
        { sig: 'gXYZ', typeSig: 'XYZ ' },
        { sig: 'bXYZ', typeSig: 'XYZ ' },
      ],
    });
    const dv = new DataView(buf.buffer);
    const descIdx = findTagRecordIndex(buf, 'desc');
    const descOff = dv.getUint32(128 + 4 + descIdx * 12 + 4, false);
    buf.set(descBytes, descOff);
    return buf;
  };

  const buildPseqDescIcc = (descBytes: Uint8Array): Uint8Array => {
    const okDesc = buildV2DescBytes([0x41, 0x00], [0x0041]);
    const pseqLen = 12 + 20 + descBytes.length + okDesc.length;
    const paddedPseqLen = Math.ceil(pseqLen / 4) * 4;
    const buf = buildSyntheticIcc({
      versionMajor: 2,
      deviceClass: 'link',
      colorSpace: 'RGB ',
      pcs: 'CMYK',
      tags: [
        { sig: 'desc', typeSig: 'desc' },
        { sig: 'cprt', typeSig: 'text', payloadLength: 12 },
        { sig: 'A2B0', typeSig: 'mft1' },
        { sig: 'pseq', typeSig: 'pseq', payloadLength: paddedPseqLen },
      ],
    });
    const dv = new DataView(buf.buffer);
    const pseqIdx = findTagRecordIndex(buf, 'pseq');
    const pseqOff = dv.getUint32(128 + 4 + pseqIdx * 12 + 4, false);
    // Reset declared pseq length to exact unpadded sequential length
    dv.setUint32(128 + 4 + pseqIdx * 12 + 8, pseqLen, false);
    buf.set([0x70, 0x73, 0x65, 0x71], pseqOff); // 'pseq'
    dv.setUint32(pseqOff + 4, 0, false);
    dv.setUint32(pseqOff + 8, 1, false); // 1 entry
    buf.set(descBytes, pseqOff + 12 + 20);
    buf.set(okDesc, pseqOff + 12 + 20 + descBytes.length);
    return buf;
  };

  const cases: Array<{
    name: string;
    ascii: number[];
    utf16: number[];
    scriptCount?: number;
    expectedError?: RegExp;
  }> = [
    {
      name: 'valid ASCII + UTF-16BE surrogate pair + scriptCount 0',
      ascii: [0x41, 0x00],
      utf16: [0xd83d, 0xde00],
      scriptCount: 0,
    },
    {
      name: 'non-ASCII byte (0x80) in ASCII field',
      ascii: [0x80, 0x00],
      utf16: [],
      expectedError: /7-bit ASCII/,
    },
    {
      name: 'non-ASCII byte (0xFF) in ASCII field',
      ascii: [0xff, 0x00],
      utf16: [],
      expectedError: /7-bit ASCII/,
    },
    {
      name: 'missing NUL terminator in ASCII field',
      ascii: [0x41, 0x42],
      utf16: [],
      expectedError: /NUL-terminated/,
    },
    {
      name: 'unpaired high UTF-16BE surrogate (0xD800)',
      ascii: [0x41, 0x00],
      utf16: [0xd800],
      expectedError: /UTF-16BE surrogate/,
    },
    {
      name: 'unpaired low UTF-16BE surrogate (0xDC00)',
      ascii: [0x41, 0x00],
      utf16: [0xdc00],
      expectedError: /UTF-16BE surrogate/,
    },
    {
      name: 'scriptCount > 67',
      ascii: [0x41, 0x00],
      utf16: [],
      scriptCount: 68,
      expectedError: /exceeds maximum 67/,
    },
  ];

  for (const tc of cases) {
    it(`top-level desc & pseq embedded desc agree: ${tc.name}`, () => {
      const payload = buildV2DescBytes(tc.ascii, tc.utf16, tc.scriptCount ?? 0);
      const topLevel = buildTopLevelDescIcc(payload);
      const pseq = buildPseqDescIcc(payload);
      if (tc.expectedError) {
        expect(() => inspectIccProfile(topLevel)).toThrow(tc.expectedError);
        expect(() => inspectIccProfile(pseq)).toThrow(tc.expectedError);
      } else {
        expect(() => inspectIccProfile(topLevel)).not.toThrow();
        expect(() => inspectIccProfile(pseq)).not.toThrow();
      }
    });
  }
});
