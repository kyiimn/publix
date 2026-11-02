import * as fs from 'node:fs';
import type { PrintPostDataRect } from 'layout-element/engine';
import { PDFDocument, pushGraphicsState, popGraphicsState, translate, rotateDegrees } from 'pdf-lib';
import { createLogger } from '@publix/core';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';

const logger = createLogger('OverlayImage');

const MM_TO_PT = 72 / 25.4;

type ImageDisplay = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type OverlayConfig = {
  mainPdfDoc: PDFDocument;
  imagePath: string;
  rect: PrintPostDataRect;
  image: ImageDisplay;
  /** 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음. */
  rotation?: number;
  skipPathExtraction?: boolean;
  /** 오버레이 대상 페이지 인덱스 (기본 0). 다중 페이지 PDF에서 사용. */
  pageIndex?: number;
};

export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.mainPdfDoc.getPages()[config.pageIndex ?? 0];
    if (page === undefined) {
      throw new Error('PDF document has no pages');
    }
    const { height: pdfHeightPt } = page.getSize();

    const rectXPt = config.rect.x * MM_TO_PT;
    const rectYPt = config.rect.y * MM_TO_PT;
    const rectWPt = config.rect.width * MM_TO_PT;
    const rectHPt = config.rect.height * MM_TO_PT;
    const overlayYpt = pdfHeightPt - rectYPt - rectHPt;

    logger.debug('Overlay coords', {
      rectMm: { x: config.rect.x, y: config.rect.y, w: config.rect.width, h: config.rect.height },
      pdfHeightPt,
      rectPt: { x: rectXPt, y: overlayYpt, w: rectWPt, h: rectHPt },
      imageMm: config.image,
    });

    const pageWidthMm = config.rect.width;
    const pageHeightMm = config.rect.height;

    snippetPath = await imageToPdfSnippet(config.imagePath, {
      pageWidthMm,
      pageHeightMm,
      imageX: config.image.x,
      imageY: config.image.y,
      imageWidth: config.image.width,
      imageHeight: config.image.height,
    }, { skipPathExtraction: config.skipPathExtraction ?? false });

    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) {
      throw new Error('Failed to embed PDF page');
    }

    // 계약 (docs/FRAME_ROTATION.md §3.1): 회전 존재 시 rect.x/y는 변환 적용
    // 원점(T·로컬 (0,0))이고 w/h는 로컬 크기 — 쿼드
    // `P, P+R(θ)(w,0), P+R(θ)(w,h), P+R(θ)(0,h)`로 재구성한다.
    // θ는 화면(y-down) 반시계 + 부호이므로 PDF(y-up)에서는 −θ.
    // 스니펫은 이미지가 정방향으로 그려진 PDF 콘텐츠(y-up 규약)이므로 도형과
    // 달리 y-반전 프레임을 쓰지 않는다 — scale(1, −1)을 깔면 상하 미러링된다.
    // 스니펫은 임베디드 페이지 로컬 (0,0)~(w,h)(좌하단 원점)를 차지하므로,
    // 화면 로컬 영역 (0,0)~(w,h)(y-down, 좌상단 원점)은 PDF 로컬 (0,−h)~(w,0)에
    // 해당한다 → rotate(−θ) 프레임에서 drawPage(0, −h).
    // translate 앵커는 rect 하단이 아니라 로컬 (0,0)의 P 좌표(H − y)다.
    // 회전 없으면 기존 drawPage 경로 (byte-identical).
    const rotationDeg = config.rotation;
    const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= 1e-9;
    if (rotated) {
      page.pushOperators(
        pushGraphicsState(),
        translate(rectXPt, pdfHeightPt - rectYPt),
        rotateDegrees(-rotationDeg),
      );
      page.drawPage(embeddedPage, {
        x: 0,
        y: -rectHPt,
        width: rectWPt,
        height: rectHPt,
      });
      page.pushOperators(popGraphicsState());
    } else {
      page.drawPage(embeddedPage, {
        x: rectXPt,
        y: overlayYpt,
        width: rectWPt,
        height: rectHPt,
      });
    }
  } catch (error) {
    throw error;
  } finally {
    if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
};