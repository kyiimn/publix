import { exec } from 'child_process';
import { promises as fs } from "fs";
import { promisify } from 'util';
import { PDFDocument, pushGraphicsState, popGraphicsState, clip, endPath } from 'pdf-lib';
import { extractAlphaMaskToSvg, extractClippingPathToSvg } from './extract-svg';
import path from 'path';
import { isFileValid, quietUnlink } from './utils';
import { transformSvgPathToPdfOps } from './path-utils';
import { randomUUID } from 'crypto';

const execAsync = promisify(exec);

const mmToPt = (mm: number) => (mm / 25.4) * 72;

interface CropMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ImageMeta {
  width: number;  // px
  height: number; // px
  dpi: number;
}

async function getDFromSvgFile(svgFilePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    // 1. <path> 태그 내의 d 속성을 우선적으로 찾습니다. (가장 정확함)
    let match = content.match(/<path[^>]*\bd\s*=\s*["']([^"']+)["']/i);

    // 2. 실패 시, 일반적인 d 속성을 찾되 단어 경계(\b)를 사용하여 background=".." 오탐지 방지
    if (!match) {
      match = content.match(/\bd\s*=\s*["']([^"']+)["']/);
    }

    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function convertToSourcePdf(inputPath: string, outputPath: string, originalDpi: number): Promise<void> {
  const ext = path.extname(inputPath).toLowerCase();

  if (ext === '.eps' || ext === '.pdf') {
    /**
     * EPS/PDF: Ghostscript 사용
     * -dEPSCrop: EPS의 BoundingBox를 페이지 크기로 사용
     * -r: 해상도 설정 (벡터 보존 및 래스터화 방지하면서도 내부 기준 해상도 일치시킴)
     */
    const gsCmd = [
      `gs`,
      `-dEPSCrop`,
      `-sDEVICE=pdfwrite`,
      `-r${originalDpi}`, // 원본 DPI 반영
      `-dNOPAUSE -dBATCH`,
      `-dPDFSETTINGS=/prepress`, // 최고 품질 및 폰트 임베딩
      `-sOutputFile="${outputPath}"`,
      `"${inputPath}"`
    ].join(' ');
    console.log(gsCmd);

    await execAsync(gsCmd);
  } else {
    /**
     * TIFF/JPG 등: ImageMagick 사용
     * -density: 원본 DPI로 이미지 로드
     * -compress zip: 무손실 압축으로 원본 픽셀 데이터 1:1 보존
     */
    const magickCmd = [
      `magick`,
      `-density ${originalDpi}`, // 원본 DPI 유지
      `"${inputPath}[0]"`,
      `-colorspace CMYK`,        // CMYK 유지
      `-compress zip`,           // 무손실 압축
      `-define pdf:use-trimbox=true`,
      `"${outputPath}"`
    ].join(' ');
    console.log(magickCmd);
    await execAsync(magickCmd);
  }
}

async function getImageMeta(inputPath: string): Promise<ImageMeta> {
  try {
    // %w: width, %h: height, %x: resolution (dpi)
    const { stdout } = await execAsync(
      `magick identify -format "%w|%h|%x" "${inputPath}[0]"`
    );

    // 예: "2363|1465|200 PixelsPerInch"
    const [wStr, hStr, dpiStr] = stdout.trim().split('|');

    let width = parseInt(wStr, 10);
    let height = parseInt(hStr, 10);
    let dpi = parseFloat(dpiStr);

    // Centimeter 단위일 경우 Inch로 변환 (1 inch = 2.54 cm)
    if (dpiStr.toLowerCase().includes('centimeter')) {
      dpi = Math.round(dpi * 2.54);
    }

    // 예외 처리: DPI 정보가 없거나 0이면 기본값 72 또는 300
    if (!dpi || dpi <= 0) dpi = 72;

    return { width, height, dpi };
  } catch (error) {
    console.error('Failed to get image meta:', error);
    // 실패 시 기본값 반환 (안전장치)
    return { width: 0, height: 0, dpi: 72 };
  }
}

/**
 * 2. 최종 이미지 PDF 스니펫 생성
 */
export const imageToPdfSnippet = async (inputPath: string, crop: CropMm): Promise<string> => {
  const uniqueId = randomUUID();
  const finalPdfPath = `snippet_${uniqueId}.pdf`;
  const tempSrcPdf = `temp_src_${uniqueId}.pdf`;
  let svgPathFile: string | null = null;

  try {
    // [Step 1] 메타데이터 조회 (픽셀 크기 & DPI)
    const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);
    console.log(`[Image Meta] Size: ${pixelWidth}x${pixelHeight} px, DPI: ${dpi}`);

    // [Step 2] 소스 PDF 생성 (무손실 압축)
    await convertToSourcePdf(inputPath, tempSrcPdf, dpi);

    // [Step 3] SVG Path 추출
    svgPathFile = await extractClippingPathToSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractAlphaMaskToSvg(inputPath);
    }
    const dValue = svgPathFile ? await getDFromSvgFile(svgPathFile) : null;

    // [Step 4] PDF 문서 생성
    const srcPdfBytes = await fs.readFile(tempSrcPdf);
    const pdfDoc = await PDFDocument.create();
    const [embeddedLayout] = await pdfDoc.embedPdf(srcPdfBytes, [0]);

    // [중요] PDF 상에서 그려질 물리적 크기 계산 (Point 단위)
    // 원본 DPI를 유지하려면, 72DPI 세상인 PDF에서는 (72 / 원본DPI)만큼 축소해서 그려야 함.
    // 예: 200 DPI 이미지는 72 DPI 화면에서 0.36배 크기로 그려져야 1:1 물리적 사이즈가 됨.
    const scaleFactor = 72 / dpi;
    const drawWidth = pixelWidth * scaleFactor;
    const drawHeight = pixelHeight * scaleFactor;

    // PDF 페이지 크기 (Crop 영역 mm -> pt)
    const ptWidth = mmToPt(crop.width);
    const ptHeight = mmToPt(crop.height);
    const page = pdfDoc.addPage([ptWidth, ptHeight]);

    // --- 그래픽 상태 시작 ---
    page.pushOperators(pushGraphicsState());

    if (dValue) {
      // SVG Path 오퍼레이터 생성
      // 1. Scale: 픽셀 데이터를 PDF 포인트 크기에 맞춤 (scaleFactor)
      // 2. TransX: Crop 시작점만큼 왼쪽으로 이동
      // 3. TransY: Y축 반전(Flip) 및 상단 정렬
      const transX = (x: number) => (x * scaleFactor) - mmToPt(crop.x);
      const transY = (y: number) => (ptHeight + mmToPt(crop.y)) - (y * scaleFactor);

      const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);

      if (pathOps.length > 0) {
        page.pushOperators(...pathOps);
        page.pushOperators(clip(), endPath());
      }
    }

    // [Step 5] 이미지 그리기 (정확한 DPI 유지를 위한 명시적 크기 지정)
    page.drawPage(embeddedLayout, {
      x: -mmToPt(crop.x), // Crop X만큼 이동

      // Y 위치 계산:
      // PDF 상단(ptHeight)에서 이미지가 시작되어야 함.
      // 이미지의 물리적 높이는 drawHeight.
      // 따라서 y = ptHeight - drawHeight + cropY보정
      y: ptHeight - drawHeight + mmToPt(crop.y),

      width: drawWidth,   // 계산된 물리적 너비 (pt)
      height: drawHeight, // 계산된 물리적 높이 (pt)
    });

    page.pushOperators(popGraphicsState());
    // --- 그래픽 상태 종료 ---

    const finalPdfBytes = await pdfDoc.save();
    await fs.writeFile(finalPdfPath, finalPdfBytes);

    return finalPdfPath;
  } catch (error) {
    console.error('imageToPdfSnippet Error:', error);
    throw error;
  } finally {
    if (tempSrcPdf && isFileValid(tempSrcPdf)) quietUnlink(tempSrcPdf);
    if (svgPathFile) quietUnlink(svgPathFile);
  }
};