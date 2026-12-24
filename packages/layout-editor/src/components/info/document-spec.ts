import {
  resolveMasterSpecTargetContext,
  resolvePageSpecTargetContext,
  type DocumentData,
  type PageSpecTargetContext,
} from 'layout-element/react';
import { toPageListItems } from '../page/page-focus';
import { formatMasterSlotSuffix } from '../../lib/master-slot-label';

/** 정보 패널의 규격 표시 대상. */
export type InfoSpecTarget = {
  /** 현재 면 id (마스터 편집 중이면 슬롯 id). */
  activePageId: string | null;
  /** 편집 중인 마스터 id. 문서 편집이면 `null`. */
  editingMasterId: string | null;
};

/** 정보 패널에 표시할 규격 — 면설정 다이얼로그와 같은 엔진 해석 결과. */
export type InfoDocumentSpec = Pick<PageSpecTargetContext, 'edgeMode' | 'initialGeometry'> & {
  label: string | null;
  /** 해석된 면(또는 마스터 슬롯) id — 면 설정을 열 대상. */
  pageId: string | null;
};

const formatMasterLabel = (
  master: { prefix: string; name: string; pages: readonly unknown[] },
  slotIndex: number,
): string => `${master.prefix}-${master.name}${formatMasterSlotSuffix(master.pages.length, slotIndex)}`;

/**
 * 면(또는 마스터 슬롯)의 표시 이름을 반환한다.
 *
 * @returns `3면`·`A-본문 (왼면)` 형태. 면이 하나뿐인 문서이거나 찾지 못하면 `null`.
 */
export const resolveInfoPageLabel = (
  doc: DocumentData,
  pageId: string | null,
  editingMasterId: string | null,
): string | null => {
  if (editingMasterId !== null) {
    const master = (doc.masters ?? []).find((m) => m.id === editingMasterId);
    if (!master) return null;
    const slotIndex = master.pages.findIndex((slot) => slot.id === pageId);
    return formatMasterLabel(master, slotIndex);
  }
  const pages = doc.pages ?? [];
  if (pages.length <= 1) return null;
  const item = toPageListItems(pages).find((page) => page.id === pageId);
  return item ? `${item.pageNumber}면` : null;
};

/**
 * 현재 면의 유효 규격(크기·여백·도련)을 해석한다.
 *
 * 면마다 규격이 다를 수 있으므로 현재 면을 기준으로 하고, 현재 면이 없으면 첫 면을 쓴다.
 *
 * @returns 규격. 면이 없으면 `null`.
 */
export const resolveInfoDocumentSpec = (
  doc: DocumentData,
  { activePageId, editingMasterId }: InfoSpecTarget,
): InfoDocumentSpec | null => {
  if (editingMasterId !== null) {
    const slotIndex = (doc.masters ?? [])
      .find((m) => m.id === editingMasterId)
      ?.pages.findIndex((slot) => slot.id === activePageId) ?? -1;
    const context = resolveMasterSpecTargetContext(doc, editingMasterId, Math.max(0, slotIndex));
    return context && {
      edgeMode: context.edgeMode,
      initialGeometry: context.initialGeometry,
      label: formatMasterLabel(context.master, context.resolvedSlotIndex),
      pageId: context.targetPage.id ?? null,
    };
  }
  const firstPageId = doc.pages?.[0]?.id ?? null;
  const primaryId = activePageId ?? firstPageId;
  let resolvedId = primaryId;
  let context = primaryId !== null ? resolvePageSpecTargetContext(doc, [primaryId]) : null;
  if (!context && firstPageId !== null && firstPageId !== primaryId) {
    resolvedId = firstPageId;
    context = resolvePageSpecTargetContext(doc, [firstPageId]);
  }
  return context && {
    edgeMode: context.edgeMode,
    initialGeometry: context.initialGeometry,
    label: resolveInfoPageLabel(doc, resolvedId, null),
    pageId: context.targetPage.id ?? null,
  };
};
