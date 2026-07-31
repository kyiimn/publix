import { fetchMergeTarget, readPrintControlFile } from './lib/merge.js';
import { loadFonts } from './lib/load-fonts.js';
import { loadColors } from './lib/load-colors.js';
import { inlineImages, type RealImageInfo } from './lib/inline-images.js';
import { extractPostData } from './render/extract-post-data.js';
import { renderPdf } from './render/render-pdf.js';
import path from 'node:path';

const VALID_OPERATIONS = ['merge', 'pdf', 'tiff'] as const;

type CliArgs = {
  operation: (typeof VALID_OPERATIONS)[number];
};

const parseArgs = (): CliArgs => {
  const arg = process.argv[2];

  if (arg === undefined) {
    console.error(`Usage: pdf-gen <${VALID_OPERATIONS.join('|')}>`);
    process.exit(1);
  }

  if (!VALID_OPERATIONS.includes(arg as (typeof VALID_OPERATIONS)[number])) {
    console.error(`Invalid operation: "${arg}". Must be one of: ${VALID_OPERATIONS.join(', ')}`);
    process.exit(1);
  }

  return { operation: arg as (typeof VALID_OPERATIONS)[number] };
};

const runMerge = async (): Promise<void> => {
  const target = await fetchMergeTarget();
  if (target === null) {
    console.log('No pending merge work.');
    return;
  }
  console.log('Merge target:', target);

  const documentData = await readPrintControlFile(target);
  const fonts = await loadFonts(target.companyUid);
  const colorSet = await loadColors(target.companyUid);
  const { documentData: inlinedDoc, realImages } = await inlineImages(documentData, target.companyUid);

  const outputDir = path.resolve(process.cwd(), 'output');

  const { postData } = await extractPostData({
    documentData: inlinedDoc,
    fonts,
    colorSet,
  });

  const result = await renderPdf({
    widthMm: inlinedDoc.width,
    heightMm: inlinedDoc.height,
    postData,
    fonts,
    realImages,
    outputDir,
  });

  console.log('PDF generated:', result.finalPdfPath);
};

const { operation } = parseArgs();

console.log(`pdf-gen started — operation: ${operation}`);

const run = async (): Promise<void> => {
  switch (operation) {
    case 'merge': {
      await runMerge();
      break;
    }
    case 'pdf': {
      console.error('pdf operation not yet implemented');
      process.exit(2);
      break;
    }
    case 'tiff': {
      console.error('tiff operation not yet implemented');
      process.exit(2);
      break;
    }
  }
};

run().catch((error: unknown) => {
  console.error('Unhandled error:', error);
  process.exit(2);
});