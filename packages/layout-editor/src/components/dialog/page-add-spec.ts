/**
 * 페이지 추가 사양 다이얼로그의 순수 로직.
 *
 * 폼 초기값·총 사용 폭·검증·미리보기 문서·제출 사양 조립을 UI와 분리해
 * 순수 함수로 관리한다.
 */
import { normalizeDocumentData } from 'layout-element/react';
import type { DocumentData, EdgeMode, ParagraphStyle, TextStyle } from 'layout-element/react';
import { PAGE_ADD_MAX_COUNT, type PageAddPosition } from '@publix/dto';
import { computeEditableWidth, padColumnWidths } from '../frame/column-setting';
import type { PageAddFormValues } from './page-add-form';

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다.';

/**
 * 페이지 추가 사양.
 *
 * `pageNumber`를 생략하면 auto(미지정)이며, 지정하면 양의 정수여야 한다.
 * `width`/`height`/여백/단/스타일은 새 `PageData`에 그대로 반영된다.
 *
 * @example
 * // explicit 3면
 * const explicitSpec: PageAddSpec = {
 *   pageNumber: 3,
 *   width: 210, height: 297,
 *   paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
 *   columns: [185], gap: 5,
 *   paragraphStyle: { textAlign: 'justify' },
 *   textStyle: { fontSize: 4 },
 * };
 * // auto 페이지: pageNumber 키를 만들지 않는다.
 * const autoSpec: PageAddSpec = {
 *   width: 210, height: 297,
 *   paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10,
 *   columns: [185], gap: 5,
 *   paragraphStyle: { textAlign: 'justify' },
 *   textStyle: { fontSize: 4 },
 * };
 */
export type PageAddSpec = {
  /** 면번호. `undefined`(키 생략)이면 auto. */
  pageNumber?: number;
  /** 섹션명. `undefined`(키 생략)이면 미지정. */
  sectionName?: string;
  width: number;
  height: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  bleedTop: number;
  bleedRight: number;
  bleedBottom: number;
  bleedLeft: number;
  columns: number[];
  gap: number;
  paragraphStyle: ParagraphStyle;
  textStyle: TextStyle;
  styleName?: string;
  masterId?: string;
};

/** 페이지 추가 다이얼로그의 초기값(현재 문서 사양). */
export type PageAddDefaults = {
  width: number;
  height: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  bleedTop: number;
  bleedRight: number;
  bleedBottom: number;
  bleedLeft: number;
  columns: number[];
  gap: number;
  paragraphStyle: ParagraphStyle;
  textStyle: TextStyle;
  styleName?: string;
  masterId?: string;
};

/** 고급 페이지 추가 요청 — 면 수·삽입 위치 + 첫 면 사양(D-04/D-05/D-06). */
export type PageAddRequest = {
  /** 추가할 면 수(1..PAGE_ADD_MAX_COUNT). */
  count: number;
  /** 삽입 위치. `page.pageNumber`가 explicit이면 무시된다(D-05). */
  position: PageAddPosition;
  /** 첫 면 사양. count > 1이면 2번째 면부터 auto다(D-06). */
  page: PageAddSpec;
};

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
    count: 1,
    insertPosition: 'after-active',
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
 * 면 수 입력을 검증한다.
 *
 * @param raw - 면 수 입력값(숫자 또는 문자열)
 * @returns 오류 메시지 또는 null(정수 1 이상 PAGE_ADD_MAX_COUNT 이하)
 * @throws 없음
 *
 * @example
 * getPageAddCountError(3);   // null
 * getPageAddCountError(0);   // '면 수는 1 이상의 정수여야 합니다.'
 * getPageAddCountError(101); // '면 수는 100 이하여야 합니다.'
 */
export const getPageAddCountError = (raw: number | string): string | null => {
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (text === '') return '면 수는 1 이상의 정수여야 합니다.';
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) return '면 수는 1 이상의 정수여야 합니다.';
  if (value > PAGE_ADD_MAX_COUNT) return `면 수는 ${PAGE_ADD_MAX_COUNT} 이하여야 합니다.`;
  return null;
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
 * 미리보기용 글자 스타일을 폰트 가용성에 맞게 정리한다.
 *
 * 등록된 폰트가 하나도 없으면 `fontFamily` 필드를 제거해 미리보기가
 * `FontLoader.getFontFamily()`를 호출하지 않도록 한다. 등록 폰트가 있으면 원본을 유지한다.
 *
 * @param textStyle - 다이얼로그의 글자 스타일 초안
 * @param fontOptions - 호출 가능한 폰트 옵션 목록
 * @returns 미리보기 렌더링에 사용할 글자 스타일
 * @throws 이 함수는 예외를 발생시키지 않는다.
 */
export const resolvePagePreviewTextStyle = (
  textStyle: TextStyle,
  fontOptions: readonly { name: string }[],
): TextStyle => {
  if (fontOptions.length > 0 || textStyle.fontFamily === undefined) return textStyle;
  const { fontFamily: _removed, ...rest } = textStyle;
  return rest;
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
