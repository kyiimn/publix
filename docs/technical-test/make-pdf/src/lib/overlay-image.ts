import * as fs from 'fs';
import { PrintPostDataRect } from 'layout-element';
import { PDFDocument } from 'pdf-lib';
import { imageToPdfSnippet } from './image-to-pdf-snippet';

const PX_TO_PT = 72 / 96;

type OverlayConfig = {
  mainPdfDoc: PDFDocument;
  imagePath: string;         // 덮어쓸 원본 이미지 (TIFF/EPS)

  rect: PrintPostDataRect;          // getBoundingClientRect()로 얻은 대상 div 좌표
  crop: PrintPostDataRect;         // 이미지 내에서 사용할 영역 (mm 단위)
}

export const overlayImageOnPdf = async (config: OverlayConfig) => {
  let snippetPath: string | null = null;

  try {
    // 1. PDF 로드 및 높이 확인
    const page = config.mainPdfDoc.getPages()[0];
    const { height: pdfHeightPt } = page.getSize(); // 좌표 반전에 필요

    // 2. 좌표 변환 (px -> pt) : 0.75 곱하기
    const xPt = config.rect.x * PX_TO_PT;
    const wPt = config.rect.width * PX_TO_PT;
    const hPt = config.rect.height * PX_TO_PT;

    // 3. Y축 변환 (PDF는 좌하단이 0,0)
    // 문서 상단에서의 Y(pt) = config.htmlRect.y * 0.75
    // PDF 좌표계 Y = 전체높이 - 상단Y - 높이
    const yPt = pdfHeightPt - (config.rect.y * PX_TO_PT) - hPt;

    console.log(`[좌표 변환] 입력(px): y=${config.rect.y}, h=${config.rect.height}`);
    console.log(`[좌표 변환] 출력(pt): y=${yPt}, h=${hPt}, (Ratio: 0.75)`);

    // 4. 이미지 전처리 (Ghostscript/ImageMagick)
    // (기존 코드의 processImageToPdfSnippet 사용)
    snippetPath = await imageToPdfSnippet(config.imagePath, config.crop);

    // 5. PDF 합성
    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const [embeddedPage] = await config.mainPdfDoc.embedPages(snippetDoc.getPages());

    page.drawPage(embeddedPage, {
      x: xPt,
      y: yPt,
      width: wPt,
      height: hPt,
    });
  } catch (error) {
    console.error('오류 발생:', error);
    throw error;
  } finally {
    if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
}