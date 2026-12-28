import type { PDFOperator, PDFPage } from 'pdf-lib';
import { buildOverprintGraphicsStateOperator } from './overprint-gs.js';

/**
 * 채움/선 투명도(`alpha < 1`)를 위한 PDF `ExtGState`(`gs`) 오퍼레이터를 생성한다.
 *
 * `fillAlpha >= 1 && strokeAlpha >= 1`이면 `null`을 반환해
 * 불투명 문서의 PDF 스트림을 1바이트도 변경하지 않는다.
 *
 * 내부적으로 {@link buildOverprintGraphicsStateOperator}에 위임해 overprint
 * 경로와 단일 `/ExtGState` 캐시를 공유한다(중복 `gs` 생성 방지).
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
): PDFOperator | null =>
  buildOverprintGraphicsStateOperator(page, {
    fillOpacity: fillAlpha,
    strokeOpacity: strokeAlpha,
  });
