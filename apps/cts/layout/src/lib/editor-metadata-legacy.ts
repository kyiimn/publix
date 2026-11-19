import type { EditorMetadata } from '@publix/layout-editor';

/** 구 버전 저장 데이터의 desk 필터 필드 (레거시 raw JSON에서만 읽는 한정적 타입 확장). */
type LegacyEditorMetadata = {
  articleFilters?: unknown;
  imageFilters?: unknown;
  adFilters?: unknown;
  panelStates?: Record<string, unknown>;
};

/**
 * 구 저장 데이터의 desk 필터(`articleFilters`/`imageFilters`/`adFilters`)를
 * `panelStates.{article,image,ad}`로 매핑한다. 기존 `panelStates`가 있으면 우선한다.
 *
 * D-1 패널 레지스트리 이전에 저장된 DB 메타데이터의 복원 호환을 위한 어댑터다.
 * 신규 저장 데이터(구 필드 없음)는 panelStates를 그대로 유지하는 no-op이 된다.
 *
 * @param metadata - raw `_editorMetadata` 값 (unknown — 구 필드 포함 가능)
 * @returns legacy desk 필터가 panelStates로 정규화된 EditorMetadata, 미객체면 undefined
 * @throws 없음
 */
export const migrateLegacyEditorMetadata = (metadata: unknown): EditorMetadata | undefined => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    return undefined;
  }
  const meta = metadata as Record<string, unknown> & LegacyEditorMetadata;
  const panelStates: Record<string, unknown> =
    meta.panelStates !== undefined && typeof meta.panelStates === 'object'
      ? { ...meta.panelStates }
      : {};
  if (panelStates.article === undefined && meta.articleFilters !== undefined) {
    panelStates.article = meta.articleFilters;
  }
  if (panelStates.image === undefined && meta.imageFilters !== undefined) {
    panelStates.image = meta.imageFilters;
  }
  if (panelStates.ad === undefined && meta.adFilters !== undefined) {
    panelStates.ad = meta.adFilters;
  }
  return { ...meta, panelStates } as EditorMetadata;
};
