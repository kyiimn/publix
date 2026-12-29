import { readFile } from 'node:fs/promises';
import type { PrintPostDataRect } from 'layout-element/engine';
import { PDFDocument, PDFPage, pushGraphicsState, popGraphicsState, translate, rotateDegrees, clip, endPath } from 'pdf-lib';
import { createLogger, type PrintColorSpec } from '@publix/core';
import { buildRoundedRectPdfPathOps, buildEllipsePdfPathOps, cornerRadiiMmToPt, buildOpacityGraphicsStateOperator, buildOverprintGraphicsStateOperator, type PdfCornerRadiiPt, type CornerRadiiMm, type Pdfx4ArtworkOptions } from '@publix/imaging';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';
import type { ResolvedInkPlan } from './ink-plan/index.js';
import { MM_TO_PT } from './print-marks.js';
import { ROTATION_EPSILON_DEG, quietUnlinkAsync } from './utils.js';

const logger = createLogger('OverlayImage');

type ImageDisplay = {
  x: number;
  y: number;
  width: number;
  height: number;
  flipX?: boolean;
  flipY?: boolean;
  rotation?: number;
};

type OverlayConfig = {
  mainPdfDoc: PDFDocument;
  /** 오버레이 대상 페이지 — 호출부가 addPage로 만든 페이지 객체를 직접 전달한다.
   *  인덱스 조회 대신 페이지 객체를 받는 이유: 청크 렌더링에서 mainPdfDoc는
   *  청크 로컬 문서라 전역 인덱스로 조회하면 엉뚱한 페이지/undefined를 얻는다. */
  targetPage: PDFPage;
  imagePath: string;
  rect: PrintPostDataRect;
  image: ImageDisplay;
  /** 유효 누적 회전 각도 (도, `[-180, 180)`). `undefined` = 회전 없음. */
  rotation?: number;
  skipPathExtraction?: boolean;
  /**
   * 이미지에 적용할 둥근 모서리 클리핑 반경 (mm).
   * 소유 프레임의 콘텐츠 내측 반경(`contentCornerRadii`)을 전달받는다.
   * 생략되거나 4모서리가 모두 `0`이면 기존(클리핑 없음) 경로를 사용한다.
   */
  clipBorderRadius?: CornerRadiiMm;
  /**
   * 소유 프레임의 shape. `'ellipse'`면 콘텐츠 사각형에 내접하는 타원 클리핑을
   * 사용하고 `clipBorderRadius`는 무시한다 (shape 우선, 상호 배타).
   */
  clipShape?: 'ellipse';
  /** 객체 불투명도 (0~1). 생략 또는 1이면 불투명 */
  opacity?: number;
  /** PDF/X-4 artwork conversion and lint options. */
  artwork?: { pdfx4: Pdfx4ArtworkOptions };
  /** Document-wide ink plan forwarded to {@link imageToPdfSnippet} (DTP artwork spot rewrite). */
  inkPlan?: ResolvedInkPlan;
  /** DTP spot colourization of grayscale/1-bit bitmap sources (DTP image colourise). */
  colorizeColorSpec?: PrintColorSpec;
  /** Target PDF spot-colour profile (`'pdfx1a'` omits PDF 1.6 `/NChannel`·`/Process`·`/MixingHints`). */
  profile?: 'pdfx4' | 'pdfx1a';
  /** Defer PDF/X-1a colourized alpha `/SMask` flattening to downstream flattenPdf. */
  allowDeferredX1aFlatten?: boolean;
};

/**
 * Generates an image snippet PDF and draws it onto a target page with optional
 * rotation, shape/rounded-rect clipping, and opacity.
 *
 * Always cleans up the temporary snippet PDF even if embedding or drawing fails.
 *
 * @param config - Target document/page, image placement, clipping, opacity, and artwork options.
 * @returns Resolves once the snippet has been drawn onto `config.targetPage`.
 * @throws {Error} When snippet generation, PDF loading, or page embedding fails.
 */
export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.targetPage;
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
      ...(config.image.flipX && { flipX: true }),
      ...(config.image.flipY && { flipY: true }),
      ...(config.image.rotation !== undefined && config.image.rotation !== 0 && { rotation: config.image.rotation }),
    }, {
      skipPathExtraction: config.skipPathExtraction ?? false,
      ...(config.artwork !== undefined && { artwork: config.artwork }),
      ...(config.inkPlan !== undefined && { inkPlan: config.inkPlan }),
      ...(config.colorizeColorSpec !== undefined && { colorizeColorSpec: config.colorizeColorSpec }),
      ...(config.profile !== undefined && { profile: config.profile }),
      ...(config.allowDeferredX1aFlatten === true && { allowDeferredX1aFlatten: true }),
    });

    const snippetBuffer = await readFile(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer, { updateMetadata: false });
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) {
      throw new Error('Failed to embed PDF page');
    }

    // 계약 (docs/ENGINE.md § 13.3): 회전 존재 시 rect.x/y는 변환 적용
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
    const radiiPt: PdfCornerRadiiPt = cornerRadiiMmToPt(config.clipBorderRadius);
    const hasClipRadius =
      radiiPt.tl > 0 || radiiPt.tr > 0 || radiiPt.br > 0 || radiiPt.bl > 0;
    const ellipseClip = config.clipShape === 'ellipse';
    const hasClip = ellipseClip || hasClipRadius;

    const resolvedColorize = config.colorizeColorSpec !== undefined && config.inkPlan !== undefined
      ? config.inkPlan.resolveSpec(config.colorizeColorSpec)
      : undefined;
    const colorizeOverprint = resolvedColorize !== undefined
      && resolvedColorize.kind !== 'none'
      && resolvedColorize.kind !== 'paper'
      && resolvedColorize.overprint === true;
    const colorizeOverprintMode = colorizeOverprint ? resolvedColorize.overprintMode : undefined;

    const colorizeKnockout = resolvedColorize !== undefined
      && resolvedColorize.kind !== 'none'
      && resolvedColorize.kind !== 'paper'
      && resolvedColorize.overprint === false;
    const gsOp = colorizeOverprint
      ? buildOverprintGraphicsStateOperator(page, {
          ...(config.opacity !== undefined && { fillOpacity: config.opacity, strokeOpacity: config.opacity }),
          fillOverprint: true,
          overprintMode: colorizeOverprintMode ?? 1,
        })
      : colorizeKnockout
        ? buildOverprintGraphicsStateOperator(page, {
            ...(config.opacity !== undefined && { fillOpacity: config.opacity, strokeOpacity: config.opacity }),
            fillOverprint: false,
            strokeOverprint: false,
            explicitKnockout: true,
          })
        : buildOpacityGraphicsStateOperator(page, config.opacity);
    const rotationDeg = config.rotation;
    const rotated = rotationDeg !== undefined && Math.abs(rotationDeg) >= ROTATION_EPSILON_DEG;
    const needsGraphicsState = rotated || hasClip || gsOp !== null;
    const drawX = rotated ? 0 : rectXPt;
    const drawY = rotated ? -rectHPt : overlayYpt;

    const drawPlacedPage = (): void => {
      page.drawPage(embeddedPage, {
        x: drawX,
        y: drawY,
        width: rectWPt,
        height: rectHPt,
      });
    };

    if (needsGraphicsState) {
      page.pushOperators(pushGraphicsState());
      try {
        if (gsOp !== null) page.pushOperators(gsOp);
        if (rotated) {
          page.pushOperators(
            translate(rectXPt, pdfHeightPt - rectYPt),
            rotateDegrees(-rotationDeg),
          );
        }
        if (hasClip) {
          page.pushOperators(
            ...(ellipseClip
              ? buildEllipsePdfPathOps(drawX, drawY, rectWPt, rectHPt)
              : buildRoundedRectPdfPathOps(drawX, drawY, rectWPt, rectHPt, radiiPt)),
            clip(),
            endPath(),
          );
        }
        drawPlacedPage();
      } finally {
        page.pushOperators(popGraphicsState());
      }
    } else {
      drawPlacedPage();
    }
  } finally {
    if (snippetPath) await quietUnlinkAsync(snippetPath);
  }
};
