import type { PDFOperator, PDFPage } from 'pdf-lib';
import { setGraphicsState } from 'pdf-lib';

/** Tolerance below 1.0 used to treat nearly opaque alpha values as fully opaque. */
const ALPHA_EPSILON = 1e-9;

/**
 * 채움/선 투명도(`alpha < 1`)를 위한 PDF `ExtGState`(`gs`) 오퍼레이터를 생성한다.
 *
 * `fillAlpha >= 1 && strokeAlpha >= 1`이면 `null`을 반환해
 * 불투명 문서의 PDF 스트림을 1바이트도 변경하지 않는다.
 *
 * @param page - 대상 PDF 페이지
 * @param fillAlpha - 채움 불투명도 (0~1)
 * @param strokeAlpha - 선 불투명도 (0~1, 기본값 = `fillAlpha`)
 * @returns `gs` 오퍼레이터 또는 `null`
 * @throws This function does not throw.
 */
export const buildOpacityGraphicsStateOperator = (
  page: PDFPage,
  fillAlpha: number | undefined,
  strokeAlpha: number | undefined = fillAlpha,
): PDFOperator | null => {
  const ca = fillAlpha !== undefined && Number.isFinite(fillAlpha) ? Math.max(0, Math.min(1, fillAlpha)) : 1;
  const CA = strokeAlpha !== undefined && Number.isFinite(strokeAlpha) ? Math.max(0, Math.min(1, strokeAlpha)) : 1;
  if (ca >= 1 - ALPHA_EPSILON && CA >= 1 - ALPHA_EPSILON) return null;

  const dict: { Type: 'ExtGState'; ca?: number; CA?: number } = { Type: 'ExtGState' };
  if (ca < 1 - ALPHA_EPSILON) dict.ca = ca;
  if (CA < 1 - ALPHA_EPSILON) dict.CA = CA;

  const graphicsState = page.doc.context.obj(dict);
  const key = page.node.newExtGState('GS', graphicsState);
  return setGraphicsState(key);
};
