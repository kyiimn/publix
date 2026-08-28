import { createLogger } from '@paper-gen/core';
import { runPress } from './press/index.js';
import { runPdf } from './pdf/index.js';
import { runTiff, runTiff2 } from './tiff/index.js';
import { runProof } from './proof/index.js';

const logger = createLogger('PdfGen');

const VALID_OPERATIONS = ['press', 'pdf', 'tiff', 'tiff2', 'proof'] as const;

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

const { operation } = parseArgs();

logger.log(`pdf-gen started — operation: ${operation}`);

const run = async (): Promise<void> => {
  switch (operation) {
    case 'press': {
      await runPress();
      break;
    }
    case 'pdf': {
      await runPdf();
      break;
    }
    case 'tiff': {
      await runTiff();
      break;
    }
    case 'tiff2': {
      await runTiff2();
      break;
    }
    case 'proof': {
      await runProof();
      break;
    }
  }
};

run().catch((error: unknown) => {
  logger.error('Unhandled error:', error);
  process.exit(2);
});