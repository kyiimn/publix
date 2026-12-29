import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFName } from 'pdf-lib';
import { getStandardSrgbIccProfile, srgbToLabD50 } from '@publix/imaging';
import type { PrintPostData } from 'layout-element/engine';
import { collectPlacedArtworks } from './collect-placed-artworks.js';

let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'collect-placed-artworks-test-'));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

const pagesForFile = (id: string): PrintPostData[][] => [[{
  data: { type: 'image', id, url: '', dpi: 72 },
} as unknown as PrintPostData]];

const collectFile = (id: string, absolutePath: string) =>
  collectPlacedArtworks({
    pages: pagesForFile(id),
    enableExternalArtworkSpots: true,
    realImages: new Map([[id, { absolutePath, skipPathExtraction: true }]]),
  });

describe('collectPlacedArtworks — PDF alternate color spaces', () => {
  it('collects an ICCBased N=4 Separation alternate as exact CMYK', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const iccStreamRef = ctx.register(ctx.flateStream(new Uint8Array(128), { N: 4 }));
    const sepRef = ctx.register(ctx.obj([
      'Separation',
      'IccSpot',
      ['ICCBased', iccStreamRef],
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 0.8, 1, 0] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: sepRef } }));
    const file = join(tempDir, 'icc-spot.pdf');
    await writeFile(file, await doc.save({ useObjectStreams: false }));

    const summaries = await collectFile('icc-spot.pdf', file);
    expect(summaries).toEqual([{
      spotName: 'IccSpot',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 204, y: 255, k: 0 } },
      sourceFormat: 'pdf',
    }]);
  });

  it('validates 3-channel ICCBased alternates: standard sRGB converts, invalid/non-sRGB is skipped (WU-14-14)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const srgbStreamRef = ctx.register(ctx.flateStream(new Uint8Array(getStandardSrgbIccProfile()), { N: 3 }));
    const badStreamRef = ctx.register(ctx.flateStream(new Uint8Array(128), { N: 3 }));
    const cmykRef = ctx.register(ctx.obj({ FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0], C1: [0, 0.5, 1] }));
    const srgbRef = ctx.register(ctx.obj([
      'Separation', 'IccRgbSpot', ['ICCBased', srgbStreamRef], cmykRef,
    ]));
    const badRef = ctx.register(ctx.obj([
      'Separation', 'IccBadSpot', ['ICCBased', badStreamRef], cmykRef,
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: srgbRef, CS2: badRef } }));
    const file = join(tempDir, 'icc-rgb-validation.pdf');
    await writeFile(file, await doc.save({ useObjectStreams: false }));

    const summaries = await collectFile('icc-rgb-validation.pdf', file);
    expect(summaries.map((s) => s.spotName)).toEqual(['IccRgbSpot']);
    expect(summaries[0]?.alternate).toEqual({
      model: 'lab',
      lab: srgbToLabD50({ r: 0, g: 128, b: 255 }),
    });
  });

  it('skips a CalRGB/Type4 Separation without throwing and keeps collecting other valid separations', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const type4Ref = ctx.register(ctx.flateStream(
      Buffer.from('{ pop 0 0 0 0 }', 'latin1'),
      { FunctionType: 4, Domain: [0, 1], Range: [0, 1, 0, 1, 0, 1, 0, 1] },
    ));
    const calRef = ctx.register(ctx.obj([
      'Separation',
      'CalSpot',
      ['CalRGB', ctx.obj({ Whitepoint: [0.9505, 1, 1.089] })],
      type4Ref,
    ]));
    const goodRef = ctx.register(ctx.obj([
      'Separation',
      'GoodSpot',
      'DeviceCMYK',
      { FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0, 0], C1: [0, 1, 0, 0] },
    ]));
    page.node.set(PDFName.of('Resources'), ctx.obj({
      ColorSpace: { CS1: calRef, CS2: goodRef },
    }));
    const file = join(tempDir, 'cal-spot.pdf');
    await writeFile(file, await doc.save({ useObjectStreams: false }));

    const summaries = await collectFile('cal-spot.pdf', file);
    expect(summaries).toEqual([{
      spotName: 'GoodSpot',
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 255, y: 0, k: 0 } },
      sourceFormat: 'pdf',
    }]);
  });
});

describe('collectPlacedArtworks — inline PostScript Separation arity', () => {
  it('parses 1/3/4 operand inline EPS Separation definitions and ignores invalid arity', async () => {
    const file = join(tempDir, 'inline-spots.eps');
    const eps = [
      '%!PS-Adobe-3.0 EPSF-3.0',
      '/BadRgb { [ /Separation /BadRgb /DeviceRGB { pop 1 0 } ] setcolorspace } bind def',
      '/RgbSpot { [ /Separation /RgbSpot /DeviceRGB { pop 1 0 0 } ] setcolorspace } bind def',
      '/GraySpot { [ /Separation /GraySpot /DeviceGray { pop 0.2 } ] setcolorspace } bind def',
      '/CmykSpot { [ /Separation /CmykSpot /DeviceCMYK { pop 0 1 1 0 } ] setcolorspace } bind def',
    ].join('\n');
    await writeFile(file, eps, 'latin1');

    const summaries = await collectFile('inline-spots.eps', file);
    expect(summaries.map((s) => s.spotName)).toEqual(['RgbSpot', 'GraySpot', 'CmykSpot']);

    const rgb = summaries.find((s) => s.spotName === 'RgbSpot');
    expect(rgb?.alternate).toEqual({
      model: 'lab',
      lab: srgbToLabD50({ r: 255, g: 0, b: 0 }),
    });
    expect(rgb?.alternate).not.toHaveProperty('fallbackCmyk');

    const gray = summaries.find((s) => s.spotName === 'GraySpot');
    expect(gray?.alternate).toEqual({
      model: 'cmyk',
      cmyk: { c: 0, m: 0, y: 0, k: 204 },
    });

    const cmyk = summaries.find((s) => s.spotName === 'CmykSpot');
    expect(cmyk?.alternate).toEqual({
      model: 'cmyk',
      cmyk: { c: 0, m: 255, y: 255, k: 0 },
    });
  });

  it('decodes non-UTF-8 PDF name escapes losslessly like decodePdfName', async () => {
    const file = join(tempDir, 'latin1-name.eps');
    const eps = [
      '%!PS-Adobe-3.0 EPSF-3.0',
      '/Legacy { [ /Separation /Caf#E9 /DeviceCMYK { pop 0 1 0 0 } ] setcolorspace } bind def',
    ].join('\n');
    await writeFile(file, eps, 'latin1');

    const summaries = await collectFile('latin1-name.eps', file);
    expect(summaries.map((s) => s.spotName)).toEqual(['Café']);
    expect(summaries[0]?.spotName).not.toContain('\uFFFD');
  });

  it('warns on EPS /DeviceRGB assumptions and scans all /DeviceN arrays including tight brackets (WU-14.1-11)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const file = join(tempDir, 'devicen-and-rgb.eps');
      const eps = [
        '%!PS-Adobe-3.0 EPSF-3.0',
        '/RgbOnly { [ /Separation /CustomSpot /DeviceRGB { pop 1 0 0 } ] setcolorspace } bind def',
        '/Dn1 { [ /DeviceN [/SpotA/SpotB] /DeviceCMYK { pop 0 0 0 0 } ] setcolorspace } bind def',
        '/Dn2 { [ /DeviceN [ /SpotC /SpotA ] /DeviceCMYK { pop 0 0 0 0 } ] setcolorspace } bind def',
      ].join('\n');
      await writeFile(file, eps, 'latin1');

      const summaries = await collectFile('devicen-and-rgb.eps', file);
      expect(summaries.map((s) => s.spotName)).toEqual(['CustomSpot']);
      const allWarnings = warnSpy.mock.calls.map((args) => JSON.stringify(args)).join('\n');
      expect(allWarnings).toContain('assuming sRGB for EPS /Separation DeviceRGB alternate');
      expect(allWarnings).toContain('SpotA');
      expect(allWarnings).toContain('SpotB');
      expect(allWarnings).toContain('SpotC');
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('collectPlacedArtworks — verified sRGB ICC profile matching (WU-14.1-10)', () => {
  it('accepts sRGB ICC with modified header metadata and rejects spoofed Display P3 primaries', async () => {
    const base = new Uint8Array(getStandardSrgbIccProfile());
    const modifiedHeader = new Uint8Array(base);
    // Change header creation timestamp bytes (offset 24..27) and creator (offset 80..83)
    modifiedHeader[24] = 0x07;
    modifiedHeader[25] = 0xe9;
    modifiedHeader[80] = 0x54; // 'T'
    modifiedHeader[81] = 0x45; // 'E'
    modifiedHeader[82] = 0x53; // 'S'
    modifiedHeader[83] = 0x54; // 'T'

    const spoofed = new Uint8Array(base);
    // Locate rXYZ tag and overwrite its X value with Display P3 (~0.5151)
    const view = new DataView(spoofed.buffer, spoofed.byteOffset, spoofed.byteLength);
    const tagCount = view.getUint32(128, false);
    for (let i = 0; i < tagCount; i += 1) {
      const rec = 132 + i * 12;
      const sig = String.fromCharCode(
        spoofed[rec] ?? 0,
        spoofed[rec + 1] ?? 0,
        spoofed[rec + 2] ?? 0,
        spoofed[rec + 3] ?? 0,
      );
      if (sig === 'rXYZ') {
        const offset = view.getUint32(rec + 4, false);
        view.setInt32(offset + 8, Math.round(0.5151 * 65536), false);
      }
    }

    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 100]);
    const ctx = doc.context;
    const modStreamRef = ctx.register(ctx.flateStream(modifiedHeader, { N: 3 }));
    const spoofStreamRef = ctx.register(ctx.flateStream(spoofed, { N: 3 }));
    const tintRef = ctx.register(ctx.obj({ FunctionType: 2, Domain: [0, 1], N: 1, C0: [0, 0, 0], C1: [1, 0, 0] }));
    const modSepRef = ctx.register(ctx.obj(['Separation', 'ModSrgbSpot', ['ICCBased', modStreamRef], tintRef]));
    const spoofSepRef = ctx.register(ctx.obj(['Separation', 'SpoofedP3Spot', ['ICCBased', spoofStreamRef], tintRef]));
    page.node.set(PDFName.of('Resources'), ctx.obj({ ColorSpace: { CS1: modSepRef, CS2: spoofSepRef } }));
    const file = join(tempDir, 'srgb-header-and-spoof.pdf');
    await writeFile(file, await doc.save({ useObjectStreams: false }));

    const summaries = await collectFile('srgb-header-and-spoof.pdf', file);
    expect(summaries.map((s) => s.spotName)).toEqual(['ModSrgbSpot']);
    expect(summaries[0]?.alternate.model).toBe('lab');
  });
});
