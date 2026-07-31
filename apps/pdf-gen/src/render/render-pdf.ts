import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '@paper-gen/core';
import { chromium } from 'playwright';
import type { DocumentData, PrintPostData, ColorMap, CMYKColorSet } from 'layout-element';
import { processConvertColor, processConvertPDF, processPost } from '../process/index.js';
import type { FontEntry } from '../lib/load-fonts.js';
import type { RealImageInfo } from '../lib/inline-images.js';

const logger = createLogger('RenderPdf');

export type { FontEntry };

export type RenderPdfOptions = {
  documentData: DocumentData;
  fonts: FontEntry[];
  colorSet: CMYKColorSet;
  realImages: Map<string, RealImageInfo>;
  outputDir: string;
};

export type RenderPdfResult = {
  finalPdfPath: string;
  postData: PrintPostData[];
  colorDict: ColorMap[];
};

/**
 * Resolve the layout-element IIFE script path.
 * In production it lives inside node_modules; during development it may be
 * in the workspace packages directory.
 */
function resolveLayoutElementScript(): string {
  // Try node_modules first (works in production and monorepo)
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

  // Fallback: workspace packages directory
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

export const renderPdf = async (options: RenderPdfOptions): Promise<RenderPdfResult> => {
  const {
    documentData,
    fonts,
    colorSet,
    realImages,
    outputDir,
  } = options;

  const widthMm = documentData.width;
  const heightMm = documentData.height;

  // Ensure output directory exists
  fs.mkdirSync(outputDir, { recursive: true });

  const step1Path = path.join(outputDir, 'step1-browser.pdf');
  const step2Path = path.join(outputDir, 'step2-color.pdf');
  const step3Path = path.join(outputDir, 'step3-gs.pdf');
  const step4Path = path.join(outputDir, 'step4-final.pdf');

  // --- Stage 1: Browser rendering ---
  logger.log('Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ deviceScaleFactor: 4 });
  const page = await context.newPage();
  await page.emulateMedia({ media: 'print' });

  await page.setContent(
    `<html><head><title>PDF Render</title><style id="color-manager"></style></head><body><x-layout-document></x-layout-document></body></html>`,
  );

  const globalCSS = `@media print { @page { size: ${widthMm}mm ${heightMm}mm; margin: 0;} body { margin: 0; padding: 0; } }`;
  await page.addStyleTag({ content: globalCSS });

  // Inject layout-element IIFE script
  const scriptPath = resolveLayoutElementScript();
  const scriptContent = fs.readFileSync(scriptPath, 'utf-8');
  await page.addScriptTag({ content: scriptContent });
  await page.waitForLoadState();
  await page.evaluateHandle(() => document.fonts.ready);

  // Set up color registry and font loader in browser context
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

  // Set document data and trigger rendering
  const [postData, _ppm, colorDict] = await page.evaluate(async (docData: DocumentData) => {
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

    const LE = (globalThis as unknown as Record<string, unknown>).LayoutElement as Record<string, unknown>;
    const colorRegistry = LE.ColorRegistry as { getInstance: () => { colorMap: ColorMap[] } };
    const colorDict = colorRegistry.getInstance().colorMap;

    return [
      doc.printPostData,
      doc.model.ppm,
      colorDict,
    ] as const;
  }, documentData);

  await page.evaluateHandle(() => document.fonts.ready);

  logger.log(`Rendering PDF — ${widthMm}mm × ${heightMm}mm`);
  await page.pdf({
    path: step1Path,
    scale: 1,
    printBackground: true,
    preferCSSPageSize: true,
    width: `${widthMm}mm`,
    height: `${heightMm}mm`,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  });

  //await browser.close();
  logger.log('Browser PDF saved', { path: step1Path });

  // --- Stage 2: Convert RGB to CMYK ---
  logger.log('Converting colors (RGB → CMYK)...');
  await processConvertColor(step1Path, step2Path, colorDict);

  // --- Stage 3: Ghostscript PDF processing ---
  logger.log('Running Ghostscript processing...');
  await processConvertPDF(step2Path, step3Path);

  // --- Stage 4: Post-process (overlay images, borders) ---
  logger.log('Running post-processing...');
  await processPost(step3Path, step4Path, postData, realImages);

  logger.log('PDF generation complete', { path: step4Path });

  return {
    finalPdfPath: step4Path,
    postData,
    colorDict,
  };
};