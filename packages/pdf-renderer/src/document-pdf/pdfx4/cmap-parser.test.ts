import { describe, expect, it } from 'vitest';
import {
  decodeCmapBytes,
  parseCmapText,
  type ParsedCmap,
} from './cmap-parser.js';
import { loadPredefinedCmap, PREDEFINED_CMAP_GZIP_BASE64 } from './cjk-cmaps/index.js';

const requireCmap = (name: string): ParsedCmap => {
  const cmap = loadPredefinedCmap(name);
  if (cmap === undefined) throw new Error(`missing predefined CMap ${name}`);
  return cmap;
};

describe('PX4-F5: CMap interpreter', () => {
  it('matches multidimensional codespacerange bounds and prefers shortest codespace', () => {
    const source = `
/CIDSystemInfo 3 dict dup begin
  /Registry (Adobe) def
  /Ordering (Custom) def
  /Supplement 0 def
end def
/CMapName /Boundary-H def
/WMode 0 def
2 begincodespacerange
  <00> <80>
  <8140> <9FFC>
endcodespacerange
2 begincidrange
  <20> <7e> 1
  <9000> <90fc> 500
endcidrange
1 begincidrange
  <8140> <817e> 100
endcidrange
`;
    const parsed = parseCmapText(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.cmap.name).toBe('Boundary-H');
    expect(parsed.cmap.wMode).toBe(0);
    expect(parsed.cmap.cidSystemInfo).toEqual({ registry: 'Adobe', ordering: 'Custom', supplement: 0 });
    // 0x9FFC is the inclusive upper bytewise codespace boundary (unmapped → CID 0).
    expect(decodeCmapBytes(parsed.cmap, Buffer.from([0x20, 0x41, 0x9f, 0xfc]))).toEqual({
      cids: [1, 34, 0],
      invalidCodes: [],
    });
    // 0x8200 is numerically inside 0x8140..0x9FFC but byte 2 (0x00) < 0x40.
    const invalid = decodeCmapBytes(parsed.cmap, Buffer.from([0x82, 0x00]));
    expect(invalid.cids).toEqual([]);
    expect(invalid.invalidCodes).toHaveLength(1);
    expect(invalid.invalidCodes[0]?.bytes.toString('hex')).toBe('8200');
  });

  it('decodes KSCms-UHC-H mixed ASCII/UHC text with odd total byte length', () => {
    const cmap = requireCmap('KSCms-UHC-H');
    // 'A' + '가' (EUC-KR/UHC B0A1) + '나' (B0A2): total byte length 5 (odd).
    const bytes = Buffer.from([0x41, 0xb0, 0xa1, 0xb0, 0xa2]);
    expect(bytes.length % 2).toBe(1);
    const decoded = decodeCmapBytes(cmap, bytes);
    expect(decoded.invalidCodes).toEqual([]);
    expect(decoded.cids).toEqual([34, 1086, 1087]);
  });

  it('decodes UniKS-UTF16-H BMP and surrogate-pair (4-byte) codes', () => {
    const cmap = requireCmap('UniKS-UTF16-H');
    const bmp = decodeCmapBytes(cmap, Buffer.from([0xac, 0x00]));
    expect(bmp.invalidCodes).toEqual([]);
    expect(bmp.cids).toEqual([1086]);
    // U+1F600 = D83D DE00 must be consumed as one 4-byte code (no invalid bytes).
    const surrogate = decodeCmapBytes(cmap, Buffer.from([0xd8, 0x3d, 0xde, 0x00]));
    expect(surrogate.invalidCodes).toEqual([]);
    expect(surrogate.cids).toHaveLength(1);
  });

  it('loads vertical CMaps through usecmap base chaining', () => {
    const horizontal = requireCmap('UniKS-UTF16-H');
    const vertical = requireCmap('UniKS-UTF16-V');
    expect(vertical.wMode).toBe(1);
    expect(vertical.cidSystemInfo).toEqual(horizontal.cidSystemInfo);
    const decoded = decodeCmapBytes(vertical, Buffer.from([0xac, 0x00]));
    expect(decoded.cids).toEqual([1086]);
  });

  it('supports embedded usecmap, cidrange overrides, and notdefrange fallback', () => {
    const baseSource = `
/CMapName /Base-H def
1 begincodespacerange
  <0000> <ffff>
endcodespacerange
1 begincidrange
  <0000> <00ff> 1
endcidrange
1 beginnotdefrange
  <0100> <01ff> 99
endnotdefrange
`;
    const base = parseCmapText(baseSource);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const childSource = `
/CMapName /Child-H def
/Base-H usecmap
1 begincidrange
  <0041> <0041> 500
endcidrange
`;
    const child = parseCmapText(childSource, {
      resolveBaseCmap: (name) => (name === 'Base-H' ? base.cmap : undefined),
    });
    expect(child.ok).toBe(true);
    if (!child.ok) return;
    const decoded = decodeCmapBytes(child.cmap, Buffer.from([0x00, 0x41, 0x01, 0x00]));
    expect(decoded.cids).toEqual([500, 99]);
    expect(decoded.invalidCodes).toEqual([]);
  });

  it('reports parse failures for missing/invalid codespaces, mismatched bounds, and unavailable usecmap', () => {
    expect(parseCmapText('1 begincidrange\n<20> <7e> 1\nendcidrange').ok).toBe(false);
    expect(parseCmapText(`1 begincodespacerange\n<20> <7f>\nendcodespacerange\n1 begincidrange\n<20> <7e> 1\nendcidrange`).ok).toBe(true);
    expect(parseCmapText(`1 begincodespacerange\n<20> <7>\nendcodespacerange`).ok).toBe(false);
    expect(parseCmapText(`1 begincodespacerange\n<20> <7e>\nendcodespacerange\n1 begincidrange\n<20> <7e> 1\nendcidrange`).ok).toBe(true);
    expect(parseCmapText(`1 begincodespacerange\n<20> <7e>\nendcodespacerange\n1 begincidrange\n<20> <7e> bad\nendcidrange`).ok).toBe(false);
    expect(parseCmapText('/Missing usecmap').ok).toBe(false);
    const unresolved = parseCmapText('/Missing usecmap', { resolveBaseCmap: () => undefined });
    expect(unresolved.ok).toBe(false);
  });

  it('maps every beginnotdefrange code to the same fixed CID (CL-01)', () => {
    const source = `
1 begincodespacerange
<0000> <ffff>
endcodespacerange
1 beginnotdefrange
<0100> <01ff> 99
endnotdefrange
`;
    const parsed = parseCmapText(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const decoded = decodeCmapBytes(
      parsed.cmap,
      Buffer.from([0x01, 0x00, 0x01, 0x05, 0x01, 0xff]),
    );
    expect(decoded.invalidCodes).toEqual([]);
    expect(decoded.cids).toEqual([99, 99, 99]);

    const ksc = requireCmap('KSCms-UHC-H');
    const control = decodeCmapBytes(ksc, Buffer.from([0x00, 0x0a, 0x1f]));
    expect(control.invalidCodes).toEqual([]);
    expect(control.cids).toEqual([1, 1, 1]);
  });

  it('loads all 26 bundled predefined CJK CMaps', () => {
    const names = Object.keys(PREDEFINED_CMAP_GZIP_BASE64);
    expect(names).toHaveLength(26);
    for (const name of names) {
      expect(loadPredefinedCmap(name), name).toBeDefined();
    }
    expect(loadPredefinedCmap('Identity-H')?.name).toBe('Identity-H');
  });

  it('rejects duplicate usecmap directives and cyclic usecmap chains (CL-10)', () => {
    const duplicate = parseCmapText(
      `1 begincodespacerange\n<00> <ff>\nendcodespacerange\n/Base-H usecmap\n/Other-H usecmap\n`,
      { resolveBaseCmap: () => undefined },
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error).toContain('Duplicate usecmap');

    let resolverCalls = 0;
    const selfCycle = parseCmapText(
      `/CMapName /Loop-H def\n/Loop-H usecmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n`,
      {
        resolveBaseCmap: () => {
          resolverCalls += 1;
          return undefined;
        },
      },
    );
    expect(selfCycle.ok).toBe(false);
    if (!selfCycle.ok) expect(selfCycle.error).toContain('Cyclic usecmap reference to /Loop-H');
    expect(resolverCalls).toBe(0);

    const sources: Readonly<Record<string, string>> = {
      'A-H': '/CMapName /A-H def\n/B-H usecmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n',
      'B-H': '/CMapName /B-H def\n/A-H usecmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n',
    };
    const mutualCalls: string[] = [];
    const resolveBase = (
      baseName: string,
      activeNames?: ReadonlySet<string>,
    ): ParsedCmap | undefined => {
      mutualCalls.push(baseName);
      const source = sources[baseName];
      if (source === undefined) return undefined;
      const result = parseCmapText(source, {
        resolveBaseCmap: resolveBase,
        ...(activeNames !== undefined && { activeBaseNames: activeNames }),
      });
      return result.ok ? result.cmap : undefined;
    };
    const mutual = parseCmapText(sources['A-H'] ?? '', { resolveBaseCmap: resolveBase });
    expect(mutual.ok).toBe(false);
    expect(mutualCalls).toEqual(['B-H']);

    const naiveCalls: string[] = [];
    const naiveResolve = (baseName: string): ParsedCmap | undefined => {
      naiveCalls.push(baseName);
      const source = sources[baseName];
      if (source === undefined) return undefined;
      const result = parseCmapText(source, { resolveBaseCmap: naiveResolve });
      return result.ok ? result.cmap : undefined;
    };
    const naiveMutual = parseCmapText(sources['A-H'] ?? '', { resolveBaseCmap: naiveResolve });
    expect(naiveMutual.ok).toBe(false);
    expect(naiveCalls).toEqual(['B-H']);
  });

  it('rejects cidrange bounds with differing leading bytes and applies last-definition-wins overlap normalization (CL-14)', () => {
    const mismatched = parseCmapText(
      `1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n1 begincidrange\n<01ff> <0200> 1\nendcidrange\n`,
    );
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) expect(mismatched.error).toContain('identical leading bytes');

    const notdefSpan = parseCmapText(
      `1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n1 beginnotdefrange\n<00ff> <0100> 7\nendnotdefrange\n`,
    );
    expect(notdefSpan.ok).toBe(true);
    if (notdefSpan.ok) {
      const decoded = decodeCmapBytes(notdefSpan.cmap, Buffer.from([0x00, 0xff, 0x01, 0x00]));
      expect(decoded.cids).toEqual([7, 7]);
    }

    const overlapping = parseCmapText(`
1 begincodespacerange
<0000> <ffff>
endcodespacerange
2 begincidrange
<0000> <00ff> 1
<0010> <0020> 500
endcidrange
`);
    expect(overlapping.ok).toBe(true);
    if (!overlapping.ok) return;
    const decoded = decodeCmapBytes(
      overlapping.cmap,
      Buffer.from([
        0x00, 0x00,
        0x00, 0x0f,
        0x00, 0x10,
        0x00, 0x20,
        0x00, 0x21,
        0x00, 0xff,
      ]),
    );
    expect(decoded.invalidCodes).toEqual([]);
    expect(decoded.cids).toEqual([1, 16, 500, 516, 34, 256]);
  });
});
