/**
 * 페이지 추가의 공유 코어(순수 함수 — DOM·React 무참조).
 *
 * 고급 다이얼로그·퀵 추가·page.add op 3개 경로가 모두 이 모듈을 소비한다(D-08).
 * 엔진우선: 슬롯 픽·facing 여백은 전부 layout-element export에 위임한다(D-14).
 */
import {
  pickMasterSlotPage,
  resolveDefaultSlotMargins,
  resolveInsertedPageSlotPos,
  resolveMasterSlotMarginsForTarget,
  type DocumentData,
  type FacingSide,
  type MasterPageData,
  type PageInsertPosition,
} from 'layout-element/react';
import { computeEditableWidth, computeEqualColumnWidths } from '../frame/column-setting';
import type { PageAddDefaults } from '../dialog/page-add-spec';
import type { PageData } from './page-edit-ops';

/**
 * 현재 문서 사양에서 페이지 추가 기본값을 만든다.
 *
 * 현재 문서의 규격·여백·단·스타일을 그대로 기본값으로 삼는다(문서 기준값은
 * "새 페이지 추가 시 기본값"으로 정의된 생성 시 복사 원본이다).
 *
 * @param doc - 기준 문서 데이터
 * @returns 페이지 추가 기본값(문서 사양)
 * @throws 없음
 */
export const buildPageAddDefaults = (doc: DocumentData): PageAddDefaults => {
  const columns = doc.columns;
  const numericGap = Array.isArray(doc.gap) ? (doc.gap[0] ?? 0) : doc.gap;
  const contentWidth = doc.width - (doc.paddingLeft ?? 0) - (doc.paddingRight ?? 0);
  return {
    width: doc.width,
    height: doc.height,
    paddingTop: doc.paddingTop ?? 0,
    paddingRight: doc.paddingRight ?? 0,
    paddingBottom: doc.paddingBottom ?? 0,
    paddingLeft: doc.paddingLeft ?? 0,
    bleedTop: doc.bleedTop ?? 0,
    bleedRight: doc.bleedRight ?? 0,
    bleedBottom: doc.bleedBottom ?? 0,
    bleedLeft: doc.bleedLeft ?? 0,
    columns: Array.isArray(columns) ? [...columns] : computeEqualColumnWidths(contentWidth, columns, numericGap),
    gap: numericGap,
    paragraphStyle: doc.paragraphStyle,
    textStyle: doc.textStyle,
    ...(doc.styleName !== undefined && { styleName: doc.styleName }),
  };
};

/**
 * 새 면에 상속할 마스터 id를 문맥 우선순위로 해석한다(D-07).
 *
 * 순서: 활성(또는 클릭) 면 마스터 → 문서 `defaultMasterId` → `masters[0]` → null.
 * 후보가 `masters`에 실재하지 않으면(삭제됨 등) 다음 후보로 넘어간다.
 *
 * @param masters - 문서 마스터 목록(빈 배열 허용)
 * @param activePageMasterId - 활성(또는 클릭) 면의 masterId(없으면 undefined)
 * @param defaultMasterId - 문서 defaultMasterId(없으면 undefined)
 * @returns 상속할 마스터 id 또는 null(마스터 없음)
 * @throws 없음
 *
 * @example
 * // 활성 면이 마스터 B를 쓰면 문서 기본(A)보다 우선한다
 * resolveInheritedMasterId(masters, 'master-b', 'master-a'); // → 'master-b'
 */
export const resolveInheritedMasterId = (
  masters: ReadonlyArray<MasterPageData>,
  activePageMasterId: string | undefined,
  defaultMasterId: string | undefined,
): string | null => {
  if (masters.length === 0) return null;
  if (
    activePageMasterId !== undefined &&
    masters.some((master) => master.id === activePageMasterId)
  ) {
    return activePageMasterId;
  }
  if (defaultMasterId !== undefined && masters.some((master) => master.id === defaultMasterId)) {
    return defaultMasterId;
  }
  return masters[0]?.id ?? null;
};

/**
 * 마스터 슬롯에서 새 면 사양을 유도한다(다이얼로그 마스터 기하 적용의 순수부).
 *
 * 슬롯 기하는 `pickMasterSlotPage`·`resolveMasterSlotMarginsForTarget`가 결정하며,
 * 슬롯에 없는 여백·간격 값은 `fallback`으로 보완한다. `columns`가 숫자면
 * `computeEqualColumnWidths`로 균등 분배한 명시 너비 배열로 변환한다.
 * 스타일은 슬롯 원값(styleName·textStyle·paragraphStyle)을 그대로 반환한다 —
 * DEFAULT 스타일 병합은 소비처(styleDraft)가 담당한다.
 *
 * @param master - 적용할 마스터
 * @param slotPos - 착지 슬롯 위치
 * @param spreadPages - 문서 펼침 수(마스터 슬롯 여백 미러링 대상)
 * @param fallback - 슬롯에 없는 값의 폴백 사양(문서 기본값 또는 현재 폼 값)
 * @returns 마스터 슬롯 기반 새 면 사양(마스터 슬롯이 없으면 `fallback`)
 * @throws 없음
 */
export const resolveMasterSlotSpec = (
  master: MasterPageData,
  slotPos: number,
  spreadPages: number,
  fallback: PageAddDefaults,
): PageAddDefaults => {
  const slot = pickMasterSlotPage(master, slotPos);
  if (slot === undefined) return fallback;
  const marginSlot = resolveMasterSlotMarginsForTarget(master, slotPos, spreadPages) ?? slot;
  const padLeft = marginSlot.paddingLeft ?? 0;
  const padRight = marginSlot.paddingRight ?? 0;
  const slotGap = Array.isArray(slot.gap) ? (slot.gap[0] ?? fallback.gap) : slot.gap;
  const columnWidths = Array.isArray(slot.columns)
    ? [...slot.columns]
    : computeEqualColumnWidths(
      computeEditableWidth(slot.width, padLeft, padRight),
      Math.max(1, slot.columns),
      slotGap,
    );
  return {
    width: slot.width,
    height: slot.height,
    paddingTop: marginSlot.paddingTop ?? fallback.paddingTop,
    paddingRight: marginSlot.paddingRight ?? fallback.paddingRight,
    paddingBottom: marginSlot.paddingBottom ?? fallback.paddingBottom,
    paddingLeft: marginSlot.paddingLeft ?? fallback.paddingLeft,
    bleedTop: marginSlot.bleedTop ?? 0,
    bleedRight: marginSlot.bleedRight ?? 0,
    bleedBottom: marginSlot.bleedBottom ?? 0,
    bleedLeft: marginSlot.bleedLeft ?? 0,
    gap: slotGap,
    columns: columnWidths,
    paragraphStyle: slot.paragraphStyle ?? {},
    textStyle: slot.textStyle ?? {},
    ...(slot.styleName !== undefined && { styleName: slot.styleName }),
  };
};

/**
 * 문서 기본값에 착지 면 방향(`facingSide`)의 여백·도련 대칭을 적용한 사양을 반환한다.
 *
 * 여백·도련 변환은 엔진 `resolveDefaultSlotMargins`에 위임한다(재구현 금지).
 *
 * @param docDefaults - 문서 기준 기본값
 * @param facingSide - 새 면이 착지할 면 방향('single' | 'left' | 'right')
 * @returns 여백·도련이 대칭 적용된 사본(입력은 mutate하지 않음)
 * @throws 없음
 */
export const resolveFacingDefaultSpec = (
  docDefaults: PageAddDefaults,
  facingSide: FacingSide,
): PageAddDefaults => {
  const phys = resolveDefaultSlotMargins(docDefaults, facingSide);
  return {
    ...docDefaults,
    paddingTop: phys.paddingTop,
    paddingRight: phys.paddingRight,
    paddingBottom: phys.paddingBottom,
    paddingLeft: phys.paddingLeft,
    bleedTop: phys.bleedTop,
    bleedRight: phys.bleedRight,
    bleedBottom: phys.bleedBottom,
    bleedLeft: phys.bleedLeft,
  };
};

/** {@link resolveNewPageContext}의 옵션. */
export type NewPageContextOptions = {
  /** 삽입 기준 면 id(null이면 활성 면 없음). */
  anchorPageId: string | null;
  /** 마스터 상속 허용 여부(`features.masterPages` 게이트, 기본 true). */
  masterPagesEnabled?: boolean;
  /** 명시 지정할 마스터 id(지정 시 활성 면 마스터보다 우선). */
  requestedMasterId?: string;
  /** 명시 지정할 첫 면 번호(착지 슬롯 예측용). */
  requestedPageNumber?: number;
  /** 삽입 위치(기본 `'after-active'`). explicit 면번호 지정 시 엔진이 무시한다(D-05). */
  position?: PageInsertPosition;
};

/**
 * 문서 상태와 앵커/옵션으로부터 새 면의 상속 마스터와 기하·스타일 사양을 계산한다.
 *
 * 퀵 추가(`handleQuickAddPage`)와 `page.add` op(`editor-commands.ts`)가 동일한
 * 마스터 상속 체인·착지 슬롯 예측·마스터/facing 사양 유도 로직을 공유하기 위한 단일 소스다(D-08).
 *
 * @param doc - 현재 문서 데이터
 * @param options - 앵커·마스터 게이트·명시 마스터/면번호 옵션
 * @returns 상속될 마스터 id(없으면 null)와 유도된 새 면 사양
 * @throws 없음
 */
export const resolveNewPageContext = (
  doc: DocumentData,
  options: NewPageContextOptions,
): { masterId: string | null; spec: PageAddDefaults } => {
  const pages = doc.pages ?? [];
  const masters = doc.masters ?? [];
  const spreadPages = doc.spreadPages ?? 1;
  const masterPagesEnabled = options.masterPagesEnabled ?? true;
  const anchorPage = options.anchorPageId !== null
    ? pages.find((page) => page.id === options.anchorPageId)
    : undefined;
  const masterId = masterPagesEnabled && masters.length > 0
    ? resolveInheritedMasterId(
      masters,
      options.requestedMasterId ?? anchorPage?.masterId,
      doc.defaultMasterId,
    )
    : null;
  const slotInfo = resolveInsertedPageSlotPos({
    pages,
    spreadPages,
    activePageId: options.anchorPageId,
    ...(options.requestedPageNumber !== undefined && {
      requestedPageNumber: options.requestedPageNumber,
    }),
    ...(options.position !== undefined && { position: options.position }),
  });
  const docDefaults = buildPageAddDefaults(doc);
  const inheritedMaster = masterId !== null
    ? masters.find((master) => master.id === masterId)
    : undefined;
  const spec = inheritedMaster !== undefined
    ? resolveMasterSlotSpec(inheritedMaster, slotInfo.slotPos, spreadPages, docDefaults)
    : resolveFacingDefaultSpec(docDefaults, slotInfo.facingSide);
  return { masterId, spec };
};

/** {@link buildNewPage}의 새 면 메타 옵션. */
export type NewPageMeta = {
  /** 새 면 id (호출자가 genUUID로 발급 완료). */
  id: string;
  /** explicit 면번호(생략 시 auto — `pageNumber` 키를 만들지 않는다). */
  pageNumber?: number;
  /** 첫 면의 섹션명(생략 시 엔진 전방 상속). */
  sectionName?: string;
  /** 기본 명명 문단 스타일 이름. `spec.styleName`보다 우선한다. */
  styleName?: string;
  /** 적용할 마스터 id. `spec.masterId`보다 우선한다(D-07). */
  masterId?: string;
};

/**
 * 지정된 사양으로 새 `PageData`를 조립한다(omit-when-zero/undefined 규칙의 단일 소스).
 *
 * 기존 `handleAddPage`의 PageData 조립 로직을 그대로 추출한 것이다 — `bleed*`는
 * 양수일 때만, `pageNumber`·`sectionName`·`styleName`·`masterId`는 값이 있을 때만
 * 키를 만든다(조건부 스프레드). `sectionName`은 빈 문자열이면 생략한다.
 *
 * @param spec - 새 면 사양(기하·스타일)
 * @param options - 새 면 메타(id 필수, 나머지 선택)
 * @returns 새 페이지 데이터(`children: []`)
 * @throws 없음
 *
 * @example
 * // explicit 3면, 마스터 B 적용
 * buildNewPage(spec, { id: 'p9', pageNumber: 3, masterId: 'master-b' });
 */
export const buildNewPage = (spec: PageAddDefaults, options: NewPageMeta): PageData => {
  const masterId = options.masterId ?? spec.masterId;
  const styleName = options.styleName ?? spec.styleName;
  return {
    id: options.id,
    ...(options.pageNumber !== undefined && { pageNumber: options.pageNumber }),
    ...(options.sectionName !== undefined &&
      options.sectionName.length > 0 && { sectionName: options.sectionName }),
    width: spec.width,
    height: spec.height,
    paddingTop: spec.paddingTop,
    paddingRight: spec.paddingRight,
    paddingBottom: spec.paddingBottom,
    paddingLeft: spec.paddingLeft,
    ...(spec.bleedTop > 0 && { bleedTop: spec.bleedTop }),
    ...(spec.bleedRight > 0 && { bleedRight: spec.bleedRight }),
    ...(spec.bleedBottom > 0 && { bleedBottom: spec.bleedBottom }),
    ...(spec.bleedLeft > 0 && { bleedLeft: spec.bleedLeft }),
    columns: [...spec.columns],
    gap: spec.gap,
    ...(styleName !== undefined && { styleName }),
    paragraphStyle: { ...spec.paragraphStyle },
    textStyle: { ...spec.textStyle },
    ...(masterId !== undefined && { masterId }),
    children: [],
  };
};
