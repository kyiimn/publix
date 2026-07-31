import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '@paper-gen/core';
import { chromium } from 'playwright';
import type { DocumentData, PrintPostData, ColorMap, CMYKColorSet } from 'layout-element';
import type { FontEntry } from '../lib/load-fonts.js';

const logger = createLogger('ExtractPostData');

export type { FontEntry };

export type ExtractPostDataOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
};

export type ExtractPostDataResult = {
  postData: PrintPostData[];
};

function resolveLayoutElementScript(): string {
  const nodeModulesPath = path.join(
    process.cwd(),
    'node_modules',
    'layout-element',
    'dist',
    'layout-element.iife.js',
  );

  if (fs.existsSync(nodeModulesPath)) {
    return nodeModulesPath;
  }

  const workspacePath = path.join(
    process.cwd(),
    '..',
    '..',
    'packages',
    'layout-element',
    'dist',
    'layout-element.iife.js',
  );

  if (fs.existsSync(workspacePath)) {
    return workspacePath;
  }

  throw new Error(
    'Cannot find layout-element IIFE script. Searched:\n' +
    `  - ${nodeModulesPath}\n` +
    `  - ${workspacePath}`,
  );
}

/**
 * Playwright 브라우저에서 layout-element를 렌더링하고 `printPostData`와
 * `colorDict`를 추출한다. PDF 생성은 수행하지 않는다.
 *
 * @param options - {@link ExtractPostDataOptions}
 * @returns `postData` (요소별 렌더링 정보)
 */
export const extractPostData = async (options: ExtractPostDataOptions): Promise<ExtractPostDataResult> => {
  const { documentData, fonts, colorSet } = options;

  logger.log('Launching browser for printPostData extraction...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ deviceScaleFactor: 4 });
  const page = await context.newPage();
  await page.emulateMedia({ media: 'print' });

  await page.setContent(
    `<html><head><title>PDF Render</title><style id="color-manager"></style></head><body><x-layout-document></x-layout-document></body></html>`,
  );

  const globalCSS = `@media print { @page { size: ${documentData.width}mm ${documentData.height}mm; margin: 0;} body { margin: 0; padding: 0; } }`;
  await page.addStyleTag({ content: globalCSS });

  const scriptPath = resolveLayoutElementScript();
  const scriptContent = fs.readFileSync(scriptPath, 'utf-8');
  await page.addScriptTag({ content: scriptContent });
  await page.waitForLoadState();
  await page.evaluateHandle(() => document.fonts.ready);

  await page.evaluate((params: { fonts: FontEntry[]; colorSet: CMYKColorSet }) => {
    const LE = (globalThis as unknown as Record<string, unknown>).LayoutElement as Record<string, unknown>;
    const colorRegistry = LE.ColorRegistry as { getInstance: () => { init: (cs: unknown) => Promise<void>; colorMap: ColorMap[] } };
    const fontLoader = LE.FontLoader as { getInstance: () => { init: (f: unknown) => Promise<void> } };

    const cr = colorRegistry.getInstance();
    const fl = fontLoader.getInstance();

    void cr.init(params.colorSet);
    void fl.init(params.fonts);
  }, { fonts, colorSet });

  await page.evaluateHandle(() => document.fonts.ready);

  const [postData, _ppm] = await page.evaluate(async (docData: DocumentData) => {
    const doc = document.querySelector('x-layout-document') as
      | (HTMLElement & {
        data: DocumentData;
        layout: () => unknown;
        render: () => Promise<unknown>;
        printPostData: PrintPostData[];
        colorManager: { colorMap: ColorMap[] };
        model: { ppm: number };
      })
      | null;

    if (!doc) {
      throw new Error('x-layout-document element not found');
    }

    doc.data = docData;
    doc.layout();
    await doc.render();

    return [
      doc.printPostData,
      doc.model.ppm,
    ] as const;
  }, documentData);

  await browser.close();

  logger.log('printPostData extracted', { items: postData.length });

  return { postData };
};