import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PDF_OUTPUT_INTENT_PRESET_IDS, PDF_OUTPUT_INTENT_PRESET_LABELS } from '@publix/dto';
import { makeMinimalIcc } from '../__test__/icc-fixture.js';

const loggerWarnSpy = vi.hoisted(() => vi.fn());
vi.mock('@publix/core', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    log: vi.fn(),
    warn: loggerWarnSpy,
    error: vi.fn(),
  }),
}));

import {
  PDFX4_OUTPUT_INTENT_PRESETS,
  loadPdfx4OutputIntent,
  resolvePdfx4IccDir,
} from './output-intent-presets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../../apps/cts/pdf-gen/icc');

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('output-intent-presets — PDF/X-4 OutputIntent 프리셋', () => {
  it('모든 프리셋 ID가 정의되어 있고 식별자·라벨·expectedProfileId·RegistryName/Info가 규칙을 만족한다', () => {
    expect(Object.keys(PDFX4_OUTPUT_INTENT_PRESETS).sort()).toEqual([...PDF_OUTPUT_INTENT_PRESET_IDS].sort());
    for (const id of PDF_OUTPUT_INTENT_PRESET_IDS) {
      expect(PDFX4_OUTPUT_INTENT_PRESETS[id].outputCondition).toBe(PDF_OUTPUT_INTENT_PRESET_LABELS[id]);
    }
    for (const id of ['wan-ifra-newspaper26v5-gray', 'srgb-iec61966-2-1'] as const) {
      expect(PDFX4_OUTPUT_INTENT_PRESETS[id].registryName).toBeUndefined();
      expect(PDFX4_OUTPUT_INTENT_PRESETS[id].info).toBeTruthy();
    }
    expect(PDFX4_OUTPUT_INTENT_PRESETS.fogra39.outputConditionIdentifier).toBe('FOGRA39');
    expect(PDFX4_OUTPUT_INTENT_PRESETS.fogra39.registryName).toBe('http://www.color.org');
    expect(PDFX4_OUTPUT_INTENT_PRESETS.fogra39.expectedProfileId).toBe('e798cc1d9f659a6155ac35ad9ac383bb');
    expect(PDFX4_OUTPUT_INTENT_PRESETS['japan-color-2001-coated'].outputConditionIdentifier).toBe('JC200103');
    expect(PDFX4_OUTPUT_INTENT_PRESETS['japan-color-2001-coated'].expectedProfileId).toBe('4cb167869183b59bbad20fb90ccf3e0c');
    expect(PDFX4_OUTPUT_INTENT_PRESETS['wan-ifra-newspaper26v5'].registryName).toBeUndefined();
    expect(PDFX4_OUTPUT_INTENT_PRESETS['wan-ifra-newspaper26v5'].outputConditionIdentifier).toBe('WAN-IFRAnewspaper26v5');
    expect(PDFX4_OUTPUT_INTENT_PRESETS['wan-ifra-newspaper26v5'].info).toBeTruthy();
    expect(PDFX4_OUTPUT_INTENT_PRESETS['wan-ifra-newspaper26v5'].expectedProfileId).toBe('32359b033c207fdda891709ea3b9ccc8');
  });

  it('각 프리셋의 ICC를 읽어 올바른 OutputIntent를 반환한다 (sRGB는 유효한 prtr/RGB LUT 픽스처 필요)', async () => {
    const srgbDir = await mkdtemp(join(tmpdir(), 'presets-srgb-prtr-'));
    tempDirs.push(srgbDir);
    await writeFile(
      join(srgbDir, PDFX4_OUTPUT_INTENT_PRESETS['srgb-iec61966-2-1'].fileName),
      Buffer.from(makeMinimalIcc('prtr', 'RGB ')),
    );
    for (const id of PDF_OUTPUT_INTENT_PRESET_IDS) {
      const iccDir = id === 'srgb-iec61966-2-1' ? srgbDir : ICC_DIR;
      const intent = await loadPdfx4OutputIntent({ presetId: id, iccDir });
      expect(intent.outputConditionIdentifier.length).toBeGreaterThan(0);
      expect(intent.iccProfile.byteLength).toBeGreaterThan(0);
      expect(intent.iccProfileName).toBe(PDFX4_OUTPUT_INTENT_PRESETS[id].fileName);
      if (intent.registryName === undefined) expect(intent.info).toBeTruthy();
      else expect(intent.registryName).toBe('http://www.color.org');
    }
  });

  it('Gray·RGB 프리셋은 ICC 헤더 색공간을 검증하고 sRGB 누락 시 fail-closed하며 prtr/RGB LUT 픽스처만 허용한다', async () => {
    const gray = await loadPdfx4OutputIntent({ presetId: 'wan-ifra-newspaper26v5-gray', iccDir: ICC_DIR });
    expect(gray.colorSpace).toBe('Gray');
    expect(gray.iccProfileName).toBe('WAN-IFRAnewspaper26v5_gr.icc');
    expect(gray.outputConditionIdentifier).toBe('WAN-IFRAnewspaper26v5_gr');
    expect(gray.registryName).toBeUndefined();
    expect(gray.info).toBe('WAN-IFRA Newspaper 26v5 Grayscale');

    const emptyDir = await mkdtemp(join(tmpdir(), 'presets-srgb-missing-'));
    tempDirs.push(emptyDir);
    await expect(
      loadPdfx4OutputIntent({ presetId: 'srgb-iec61966-2-1', iccDir: emptyDir }),
    ).rejects.toThrow(
      'PDF/X-4 output intent ICC file is missing for preset "srgb-iec61966-2-1"',
    );
    await expect(
      loadPdfx4OutputIntent({ presetId: 'wan-ifra-newspaper26v5-gray', iccDir: emptyDir }),
    ).rejects.toThrow('missing');

    const srgbDir = await mkdtemp(join(tmpdir(), 'presets-srgb-lut-'));
    tempDirs.push(srgbDir);
    await writeFile(
      join(srgbDir, 'sRGB_IEC61966-2-1.icc'),
      Buffer.from(makeMinimalIcc('prtr', 'RGB ')),
    );
    const srgb = await loadPdfx4OutputIntent({ presetId: 'srgb-iec61966-2-1', iccDir: srgbDir });
    expect(srgb.colorSpace).toBe('RGB');
    expect(srgb.outputConditionIdentifier).toBe('sRGB IEC61966-2.1');
    expect(srgb.registryName).toBeUndefined();
    expect(srgb.iccProfile.byteLength).toBeGreaterThan(128);

    const { inspectIccProfile } = await import('@publix/imaging');
    const grayInfo = inspectIccProfile(gray.iccProfile);
    expect(grayInfo).toMatchObject({
      profileClass: 'prtr',
      colorSpace: 'GRAY',
      channels: 1,
      isPdfx4OutputProfile: true,
    });
    expect(grayInfo.iccVersionBytes).toEqual(new Uint8Array([2, 0x40, 0, 0]));
    expect(grayInfo.md5Hex).toBe('9221a968c1e23ee3430d28ccab4aa866');
    const rgbInfo = inspectIccProfile(srgb.iccProfile);
    expect(rgbInfo).toMatchObject({
      profileClass: 'prtr',
      colorSpace: 'RGB ',
      channels: 3,
      isPdfx4OutputProfile: true,
    });
  });

  it('알 수 없는 ID, 누락 파일, 잘못된 ICC, GRAY ICC, 오배치 ICC를 거부한다', async () => {
    await expect(loadPdfx4OutputIntent({ presetId: 'unknown', iccDir: ICC_DIR })).rejects.toThrow('Unknown');

    const dir = await mkdtemp(join(tmpdir(), 'presets-'));
    tempDirs.push(dir);
    await expect(loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: dir })).rejects.toThrow('missing');

    // Non-ENOENT readFile error (directory in place of ICC file → EISDIR) preserves cause
    const eisdirDir = await mkdtemp(join(tmpdir(), 'presets-eisdir-'));
    tempDirs.push(eisdirDir);
    await mkdir(join(eisdirDir, 'ISOcoated_v2_eci.icc'));
    let caughtError: unknown;
    try {
      await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: eisdirDir });
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError).toBeInstanceOf(Error);
    if (caughtError instanceof Error) {
      expect(caughtError.message).toContain('Failed to read PDF/X-4 output intent ICC file');
      expect(caughtError.cause).toBeDefined();
    }

    await writeFile(join(dir, 'ISOcoated_v2_eci.icc'), Buffer.from('not an icc'));
    await expect(loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: dir })).rejects.toThrow('truncated');

    // GRAY ICC profile must be rejected as non-prtr/CMYK
    const grayBytes = await readFile(join(ICC_DIR, 'WAN-IFRAnewspaper26v5_gr.icc'));
    await writeFile(join(dir, 'WAN-IFRAnewspaper26v5.icc'), grayBytes);
    await expect(loadPdfx4OutputIntent({ presetId: 'wan-ifra-newspaper26v5', iccDir: dir })).rejects.toThrow(/prtr\/CMYK/);

    // Misplaced ICC: WAN-IFRA profile bytes under the FOGRA39 filename → Profile ID mismatch
    const wan = await loadPdfx4OutputIntent({ presetId: 'wan-ifra-newspaper26v5', iccDir: ICC_DIR });
    await writeFile(join(dir, 'ISOcoated_v2_eci.icc'), Buffer.from(wan.iccProfile));
    await expect(loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: dir })).rejects.toThrow('Profile ID mismatch');
  });

  it('resolvePdfx4IccDir는 상위 package.json을 탐색하고 손상된 파일에 경고 후 폴백한다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'icc-root-'));
    tempDirs.push(root);
    const sub = join(root, 'a', 'b');
    await mkdir(sub, { recursive: true });
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@publix/test-host' }));
    await writeFile(join(root, 'a', 'package.json'), '{not valid json');

    loggerWarnSpy.mockClear();
    const resolved = resolvePdfx4IccDir({
      packageName: '@publix/test-host',
      fromUrl: pathToFileURL(join(sub, 'entry.js')).href,
    });
    expect(resolved).toBe(join(root, 'icc'));
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Ignoring unreadable or malformed package.json'),
      expect.anything(),
    );

    const fallback = resolvePdfx4IccDir({
      packageName: '@publix/does-not-exist-pkg',
      fromUrl: pathToFileURL(join(sub, 'entry.js')).href,
    });
    expect(fallback).toBe(join(process.cwd(), 'icc'));

    // Deeper than MAX_PACKAGE_ROOT_SEARCH_DEPTH (8) with mismatched package.json falls back to cwd/icc
    const deepRoot = await mkdtemp(join(tmpdir(), 'icc-deep-'));
    tempDirs.push(deepRoot);
    await writeFile(join(deepRoot, 'package.json'), JSON.stringify({ name: '@publix/deep-host' }));
    const deepDir = join(deepRoot, 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8', 'd9');
    await mkdir(deepDir, { recursive: true });
    await writeFile(join(deepDir, 'package.json'), JSON.stringify({ name: '@publix/other-host' }));
    const deepFallback = resolvePdfx4IccDir({
      packageName: '@publix/deep-host',
      fromUrl: pathToFileURL(join(deepDir, 'entry.js')).href,
    });
    expect(deepFallback).toBe(join(process.cwd(), 'icc'));
  });
});

