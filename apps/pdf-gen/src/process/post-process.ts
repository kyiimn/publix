import { drawBorder } from '@paper-gen/imaging';
import { overlayImageOnPdf } from '../lib/index.js';
import * as fs from 'node:fs';
import type { BoxData, ImageData, PrintPostData, BoxBorderStyle } from 'layout-element';
import { PDFDocument } from 'pdf-lib';
import { createLogger } from '@paper-gen/core';
import type { RealImageInfo } from '../lib/inline-images.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('PostProcess');

const DEFAULT_BORDER_STYLE: BoxBorderStyle = 'solid';

export const processPost = async (
  inputPath: string,
  outputPath: string,
  postData: PrintPostData[],
  realImages: Map<string, RealImageInfo>,
): Promise<void> => {
  const mainPdfBuffer = fs.readFileSync(inputPath);
  const mainPdfDoc = await PDFDocument.load(mainPdfBuffer);

  for (const postItem of postData) {
    if (postItem.data.type === 'image') {
      const { data, rect } = postItem as PrintPostData<ImageData>;

      if (data.id === undefined) continue;

      const realInfo = realImages.get(data.id);
      if (realInfo === undefined) continue;

      const absolutePath = storage.getPath(realInfo.storagePath);

      logger.debug('Overlay image', {
        id: data.id,
        imagePath: absolutePath,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        image: { x: data.x ?? 0, y: data.y ?? 0, width: data.width ?? 0, height: data.height ?? 0 },
        dpi: data.dpi,
        objectFit: data.objectFit,
      });

      await overlayImageOnPdf({
        mainPdfDoc,
        imagePath: absolutePath,
        image: {
          x: data.x ?? 0,
          y: data.y ?? 0,
          width: data.width ?? 0,
          height: data.height ?? 0,
        },
        rect,
      });
    } else if (postItem.data.type === 'box') {
      const { data, rect, color } = postItem as PrintPostData<BoxData>;
      const page = mainPdfDoc.getPages()[0];
      if (page === undefined) continue;

      if (
        !color ||
        (!data.borderBottomWidth && !data.borderLeftWidth && !data.borderRightWidth && !data.borderTopWidth)
      ) continue;

      drawBorder(page, {
        color,
        rect,
        style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
        width: {
          top: data.borderTopWidth ?? 0,
          right: data.borderRightWidth ?? 0,
          bottom: data.borderBottomWidth ?? 0,
          left: data.borderLeftWidth ?? 0,
        },
      });
    }
  }

  const pdfBytes = await mainPdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  logger.log(`Saved post-processed PDF: ${outputPath}`);
};