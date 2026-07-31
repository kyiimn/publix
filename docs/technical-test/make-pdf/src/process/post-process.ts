
import { drawBorder, overlayImageOnPdf } from '../lib';
import * as fs from 'fs';
import { BoxData, ImageData, PrintPostData } from 'layout-element';
import { PDFDocument } from 'pdf-lib';

export const processPost = async (inputPath: string, outputPath: string, postData: PrintPostData[]) => {
  // 1. PDF 로드 및 높이 확인
  const mainPdfBuffer = fs.readFileSync(inputPath);
  const mainPdfDoc = await PDFDocument.load(mainPdfBuffer);

  for (let i = 0; i < postData.length; i++) {
    if (postData[i].data.type === 'image') {
      const { data, rect } = postData[i] as PrintPostData<ImageData>;

      let imagePath: string = '';
      switch (data.url) {
        case 'test/g10506uf.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/g10506uf.eps'; break;
        case 'test/g1051501.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/g1051501.tif'; break;
        case 'test/k11099q7.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/k11099q7.eps'; break;
        case 'test/c10301jk.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/c10301jk.eps'; break;
        case 'test/c10522y2.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/c10522y2.eps'; break;
        case 'test/g10525mv.png': imagePath = '/home/kyiimn/Projects/kmib/paper-gen/ui/public/test/g10525mv.tif'; break;
        default: break;
      }
      if (!imagePath) continue;

      await overlayImageOnPdf({
        mainPdfDoc,
        imagePath,
        crop: { x: data.x, y: data.y, width: data.width, height: data.height },
        rect,
      });
    } else if (postData[i].data.type === 'box') {
      const { data, rect, color } = postData[i] as PrintPostData<BoxData>;
      const page = mainPdfDoc.getPages()[0];

      if (
        !color ||
        (!data.borderBottomWidth && !data.borderLeftWidth && !data.borderRightWidth && !data.borderTopWidth)
      ) continue;

      drawBorder(page, {
        color,
        rect,
        style: data.borderStyle,
        width: {
          top: data.borderTopWidth || 0,
          right: data.borderRightWidth || 0,
          bottom: data.borderBottomWidth || 0,
          left: data.borderLeftWidth || 0,
        }
      });
    }
  }
  const pdfBytes = await mainPdfDoc.save();
  fs.writeFileSync(outputPath, pdfBytes);
  console.log(`성공: ${outputPath}`);
}