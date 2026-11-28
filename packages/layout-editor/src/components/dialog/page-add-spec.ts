/**
 * 페이지 추가 사양 다이얼로그의 순수 로직.
 *
 * 폼 초기값·총 사용 폭·검증·미리보기 문서·제출 사양 조립을 UI와 분리해
 * `page-add-dialog.tsx`의 크기를 250 LOC 이하로 유지한다.
 */
import { normalizeDocumentData } from 'layout-element/react';
import type { DocumentData, EdgeMode, ParagraphStyle, TextStyle } from 'layout-element/react';
import { computeEditableWidth, padColumnWidths } from '../frame/column-setting';
import type { PageAddSpec, PageAddDefaults } from './page-add-dialog';
import type { PageAddFormValues } from './page-add-form';

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다.';
export const TEXT_PREVIEW_PAGE_WIDTH = 60;
export const TEXT_PREVIEW_PAGE_HEIGHT = 120;
const TEXT_STYLE_PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다. 굳세게 부패뿐이다, 미인을 같은 역사를 속에 있는 듣는다.\n가치를 인간은 풀이 이상 하여도 없으면. 스며들어 이상 인간의 되는 크고 그것은 관현악이며, 피에 때까지 위하여서. 따뜻한 생생하며, 가진 끝까지 품고 만천하의 천지는 생생하며. 구하지 같은 노년에게서 열락의 이상의 있으며, 인간이 것이다. 품고 꽃이 수 싹이 이상이 쓸쓸하랴? 가치를 가치를 황금시대를 꾸며 작고 웅대한 것이다.';

/**
 * 텍스트 스타일 탭 전용 미리보기 문서를 생성한다.
 *
 * @param textStyle - 글자 스타일
 * @param paragraphStyle - 문단 스타일
 * @param idPrefix - 페이지·프레임·텍스트프레임 고정 ID 접두사
 * @returns 60×120mm 단일 단 텍스트 미리보기 문서
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const buildTextStylePreviewData = (
  textStyle: TextStyle,
  paragraphStyle: ParagraphStyle,
  idPrefix = 'text-preview',
): DocumentData => normalizeDocumentData({
  width: TEXT_PREVIEW_PAGE_WIDTH,
  height: TEXT_PREVIEW_PAGE_HEIGHT,
  columns: 1,
  gap: 0,
  paragraphStyle,
  textStyle,
  pages: [{
    id: `${idPrefix}-page`,
    width: TEXT_PREVIEW_PAGE_WIDTH,
    height: TEXT_PREVIEW_PAGE_HEIGHT,
    paddingTop: 2,
    paddingBottom: 2,
    paddingLeft: 2,
    paddingRight: 2,
    columns: 1,
    gap: 0,
    paragraphStyle,
    textStyle,
    children: [{
      id: `${idPrefix}-frame`,
      type: 'frame',
      left: 0,
      top: 0,
      width: 1,
      height: 100,
      children: {
        id: `${idPrefix}-tf`,
        type: 'text-frame',
        content: TEXT_STYLE_PREVIEW_TEXT,
        paragraphStyle,
        textStyle,
      },
    }],
  }],
});

/**
 * 현재 문서 기본값으로 편집 상태를 초기화한다(배열 복제 포함).
 *
 * @param defaults - 다이얼로그를 열 때 사용하는 문서 사양
 * @returns 폼 초기 상태
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const createInitialValues = (defaults: PageAddDefaults): PageAddFormValues => {
  const editableWidth = computeEditableWidth(defaults.width, defaults.paddingLeft, defaults.paddingRight);
  const columns = defaults.columns.length > 0 ? [...defaults.columns] : [editableWidth];
  return {
    pageNumber: '',
    sectionName: '',
    width: defaults.width,
    height: defaults.height,
    paddingTop: defaults.paddingTop,
    paddingRight: defaults.paddingRight,
    paddingBottom: defaults.paddingBottom,
    paddingLeft: defaults.paddingLeft,
    bleedTop: defaults.bleedTop,
    bleedRight: defaults.bleedRight,
    bleedBottom: defaults.bleedBottom,
    bleedLeft: defaults.bleedLeft,
    gap: defaults.gap,
    columnCount: columns.length,
    columnWidths: padColumnWidths(columns, columns.length, editableWidth, defaults.gap),
  };
};

/**
 * 활성 단의 너비 합과 간격 합을 더한 총 사용 폭을 계산한다.
 *
 * @param form - 현재 폼 상태
 * @returns 총 사용 폭(mm)
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const computeTotalUsedWidth = (form: PageAddFormValues): number => {
  const totalGaps = form.columnCount > 1 ? form.gap * (form.columnCount - 1) : 0;
  let sum = 0;
  for (let i = 0; i < form.columnCount; i++) sum += form.columnWidths[i] ?? 0;
  return sum + totalGaps;
};

/**
 * 면번호 입력을 검증한다.
 *
 * @param form - 현재 폼 상태
 * @returns 오류 메시지 또는 null(빈 값 = auto 허용)
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const getPageNumberError = (form: PageAddFormValues): string | null => {
  const raw = form.pageNumber.trim();
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? null : '면번호는 양의 정수여야 합니다.';
};

/**
 * 제출을 막는 검증 사유를 반환한다.
 *
 * @param form - 현재 폼 상태
 * @param editableWidth - 좌우 여백을 제외한 편집 가능 폭(mm)
 * @param totalUsedWidth - 단 너비 + 간격 총 사용 폭(mm)
 * @returns 첫 번째 검증 사유 또는 null
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const getPageAddValidationError = (
  form: PageAddFormValues,
  editableWidth: number,
  totalUsedWidth: number,
  edgeMode: EdgeMode = 'physical',
): string | null => {
  const pageNumberError = getPageNumberError(form);
  if (pageNumberError !== null) return pageNumberError;
  if (form.width <= 0 || form.height <= 0) return '폭과 높이는 0보다 커야 합니다.';
  if (form.paddingTop < 0 || form.paddingRight < 0 || form.paddingBottom < 0 || form.paddingLeft < 0) {
    return '여백은 0 이상이어야 합니다.';
  }
  if (editableWidth <= 0) {
    return edgeMode === 'facing'
      ? '안쪽/바깥쪽 여백의 합이 지면 폭보다 큽니다.'
      : '좌우 여백의 합이 지면 폭보다 큽니다.';
  }
  if (form.columnCount < 1) return '단은 1개 이상이어야 합니다.';
  if (totalUsedWidth > editableWidth + 0.001) {
    return `단과 간격의 총 사용 폭(${totalUsedWidth.toFixed(1)}mm)이 편집 가능 폭(${editableWidth.toFixed(1)}mm)을 초과합니다.`;
  }
  return null;
};

/**
 * 현재 사양으로 읽기 전용 미리보기 문서를 만든다.
 *
 * @param form - 현재 폼 상태
 * @param textStyle - 글자 스타일
 * @param paragraphStyle - 문단 스타일
 * @returns 미리보기 문서 또는 기하가 유효하지 않으면 null
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const buildPageAddPreviewData = (
  form: PageAddFormValues,
  textStyle: TextStyle,
  paragraphStyle: ParagraphStyle,
): DocumentData | null => {
  if (form.width <= 0 || form.height <= 0 || form.columnCount < 1) return null;
  return normalizeDocumentData({
    width: form.width,
    height: form.height,
    columns: form.columnWidths.slice(0, form.columnCount),
    gap: form.gap,
    paragraphStyle,
    textStyle,
    // pages 형식으로 만들어 bleed를 면(pages[0])에 기록해 미리보기 밴드가
    // §4.3 가이드로 실시간 반영되게 한다 (레거시 children 루트는 bleed를
    // pages[0]으로 복사하지 않는다 — §3.2 규칙 3).
    pages: [{
      id: 'preview-page',
      width: form.width,
      height: form.height,
      paddingTop: form.paddingTop,
      paddingRight: form.paddingRight,
      paddingBottom: form.paddingBottom,
      paddingLeft: form.paddingLeft,
      ...(form.bleedTop > 0 && { bleedTop: form.bleedTop }),
      ...(form.bleedRight > 0 && { bleedRight: form.bleedRight }),
      ...(form.bleedBottom > 0 && { bleedBottom: form.bleedBottom }),
      ...(form.bleedLeft > 0 && { bleedLeft: form.bleedLeft }),
      columns: form.columnWidths.slice(0, form.columnCount),
      gap: form.gap,
      paragraphStyle,
      textStyle,
      children: [{
        id: 'preview-frame',
        type: 'frame',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: { id: 'preview-text-frame', type: 'text-frame', content: PREVIEW_TEXT, paragraphStyle, textStyle },
      }],
    }],
  });
};

/**
 * 폼 상태를 제출용 `PageAddSpec`으로 조립한다.
 *
 * 면번호가 비어 있으면 `pageNumber` 키를 만들지 않는다(auto).
 *
 * @param form - 현재 폼 상태
 * @param textStyle - 글자 스타일
 * @param paragraphStyle - 문단 스타일
 * @returns 새 페이지 사양
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const buildPageAddSpec = (
  form: PageAddFormValues,
  textStyle: TextStyle,
  paragraphStyle: ParagraphStyle,
): PageAddSpec => {
  const raw = form.pageNumber.trim();
  const trimmedSection = form.sectionName.trim();
  return {
    ...(raw !== '' ? { pageNumber: Number(raw) } : {}),
    ...(trimmedSection !== '' ? { sectionName: trimmedSection } : {}),
    width: form.width,
    height: form.height,
    paddingTop: form.paddingTop,
    paddingRight: form.paddingRight,
    paddingBottom: form.paddingBottom,
    paddingLeft: form.paddingLeft,
    bleedTop: form.bleedTop,
    bleedRight: form.bleedRight,
    bleedBottom: form.bleedBottom,
    bleedLeft: form.bleedLeft,
    columns: form.columnWidths.slice(0, form.columnCount),
    gap: form.gap,
    paragraphStyle,
    textStyle,
  };
};
