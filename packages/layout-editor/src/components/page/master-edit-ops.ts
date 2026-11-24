import {
  buildRowTable,
  genUUID,
  pickMasterSlotPage,
  resolveMasterChain,
  type DocumentData,
  type FrameData,
  type MasterPageData,
  type PageData,
  type ParagraphStyle,
  type TextStyle,
} from 'layout-element/react';
import { stripIdsDeep } from '../../lib/pattern-data';

export type MasterGeometrySpec = Pick<
  PageData,
  | 'width'
  | 'height'
  | 'paddingTop'
  | 'paddingRight'
  | 'paddingBottom'
  | 'paddingLeft'
  | 'bleedTop'
  | 'bleedRight'
  | 'bleedBottom'
  | 'bleedLeft'
  | 'columns'
  | 'gap'
>;

export type CreateMasterPageSpec = {
  prefix: string;
  name: string;
  basedOnMasterId?: string;
  pageCount: 1 | 2;
  textStyle?: TextStyle;
  paragraphStyle?: ParagraphStyle;
} & MasterGeometrySpec;

export type UpdateMasterPagePatch = {
  prefix?: string;
  name?: string;
  basedOnMasterId?: string | null;
  pageCount?: 1 | 2;
  geometry?: Partial<MasterGeometrySpec>;
  textStyle?: TextStyle;
  paragraphStyle?: ParagraphStyle;
  syncConnectedPages?: boolean;
};

const createEmptySlotPage = (
  doc: DocumentData,
  spec: MasterGeometrySpec & { textStyle?: TextStyle; paragraphStyle?: ParagraphStyle },
): PageData => ({
  id: genUUID(),
  width: spec.width,
  height: spec.height,
  ...(spec.paddingTop !== undefined && { paddingTop: spec.paddingTop }),
  ...(spec.paddingRight !== undefined && { paddingRight: spec.paddingRight }),
  ...(spec.paddingBottom !== undefined && { paddingBottom: spec.paddingBottom }),
  ...(spec.paddingLeft !== undefined && { paddingLeft: spec.paddingLeft }),
  ...(spec.bleedTop !== undefined && spec.bleedTop > 0 && { bleedTop: spec.bleedTop }),
  ...(spec.bleedRight !== undefined && spec.bleedRight > 0 && { bleedRight: spec.bleedRight }),
  ...(spec.bleedBottom !== undefined && spec.bleedBottom > 0 && { bleedBottom: spec.bleedBottom }),
  ...(spec.bleedLeft !== undefined && spec.bleedLeft > 0 && { bleedLeft: spec.bleedLeft }),
  columns: spec.columns,
  gap: spec.gap,
  paragraphStyle: spec.paragraphStyle ?? doc.paragraphStyle ?? {},
  textStyle: spec.textStyle ?? doc.textStyle ?? {},
  children: [],
});

const reIdFrameDeep = (
  frame: FrameData,
  idMap?: Map<string, string>,
  lockupIdMap?: Map<string, string>,
): FrameData => {
  const newId = genUUID();
  if (idMap && frame.id) {
    idMap.set(frame.id, newId);
  }
  const nextLockupId = frame.lockupId && lockupIdMap ? (lockupIdMap.get(frame.lockupId) ?? frame.lockupId) : frame.lockupId;
  const cloned: FrameData = {
    ...frame,
    id: newId,
    ...(nextLockupId !== undefined && { lockupId: nextLockupId }),
  };
  if (Array.isArray(frame.children)) {
    cloned.children = frame.children.map((child) => reIdFrameDeep(child, idMap, lockupIdMap));
  } else if (frame.children && typeof frame.children === 'object') {
    const childObj = { ...frame.children };
    if ('id' in childObj && typeof childObj.id === 'string') {
      childObj.id = genUUID();
    }
    cloned.children = childObj;
  }
  return cloned;
};

const wouldCreateMasterCycle = (
  masters: ReadonlyArray<MasterPageData>,
  targetId: string,
  candidateParentId: string,
): boolean => {
  if (targetId === candidateParentId) return true;
  const byId = new Map(masters.map((m) => [m.id, m]));
  const visited = new Set<string>([targetId]);
  let curr: string | undefined = candidateParentId;
  while (curr !== undefined) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    curr = byId.get(curr)?.basedOnMasterId;
  }
  return false;
};

const collectDescendantMasterIds = (
  masters: ReadonlyArray<MasterPageData>,
  rootMasterId: string,
): Set<string> => {
  const result = new Set<string>([rootMasterId]);
  let added = true;
  while (added) {
    added = false;
    for (const m of masters) {
      if (m.basedOnMasterId && result.has(m.basedOnMasterId) && !result.has(m.id)) {
        result.add(m.id);
        added = true;
      }
    }
  }
  return result;
};

const applyGeometryToPage = (
  page: PageData,
  geom: Partial<MasterGeometrySpec>,
): PageData => {
  const next: PageData = { ...page };
  if (geom.width !== undefined) next.width = geom.width;
  if (geom.height !== undefined) next.height = geom.height;
  if (geom.columns !== undefined) next.columns = geom.columns;
  if (geom.gap !== undefined) next.gap = geom.gap;
  if (geom.paddingTop !== undefined) next.paddingTop = geom.paddingTop;
  if (geom.paddingRight !== undefined) next.paddingRight = geom.paddingRight;
  if (geom.paddingBottom !== undefined) next.paddingBottom = geom.paddingBottom;
  if (geom.paddingLeft !== undefined) next.paddingLeft = geom.paddingLeft;
  if (geom.bleedTop !== undefined) {
    if (geom.bleedTop > 0) next.bleedTop = geom.bleedTop;
    else delete next.bleedTop;
  }
  if (geom.bleedRight !== undefined) {
    if (geom.bleedRight > 0) next.bleedRight = geom.bleedRight;
    else delete next.bleedRight;
  }
  if (geom.bleedBottom !== undefined) {
    if (geom.bleedBottom > 0) next.bleedBottom = geom.bleedBottom;
    else delete next.bleedBottom;
  }
  if (geom.bleedLeft !== undefined) {
    if (geom.bleedLeft > 0) next.bleedLeft = geom.bleedLeft;
    else delete next.bleedLeft;
  }
  return next;
};

/**
 * 사용 중인 `prefix` 집합을 확인해 다음 기본 접두사(`'A'`~`'Z'`, 이후 `'A1'`, `'A2'`...)를 제안한다.
 */
export const suggestNextMasterPrefix = (
  masters: ReadonlyArray<MasterPageData>,
): string => {
  const used = new Set(masters.map((m) => m.prefix.trim().toUpperCase()));
  for (let code = 65; code <= 90; code++) {
    const ch = String.fromCharCode(code);
    if (!used.has(ch)) return ch;
  }
  let idx = 1;
  while (used.has(`A${idx}`)) idx++;
  return `A${idx}`;
};

/**
 * 새 마스터 페이지를 생성해 `doc.masters` 끝에 추가한다.
 */
export const createMasterPage = (
  doc: DocumentData,
  spec: CreateMasterPageSpec,
): { doc: DocumentData; createdMasterId: string } => {
  const createdMasterId = genUUID();
  const existingMasters = doc.masters ?? [];
  const validBasedOn =
    spec.basedOnMasterId && existingMasters.some((m) => m.id === spec.basedOnMasterId)
      ? spec.basedOnMasterId
      : undefined;

  const pages: PageData[] = Array.from({ length: spec.pageCount }, () =>
    createEmptySlotPage(doc, spec),
  );

  const newMaster: MasterPageData = {
    id: createdMasterId,
    prefix: spec.prefix.trim(),
    name: spec.name.trim(),
    ...(validBasedOn !== undefined && { basedOnMasterId: validBasedOn }),
    pages,
  };

  return {
    doc: {
      ...doc,
      masters: [...existingMasters, newMaster],
    },
    createdMasterId,
  };
};

/**
 * 기존 마스터 페이지의 메타·슬롯 기하를 갱신하고, `syncConnectedPages !== false`이면
 * 연결된 일반 페이지들의 기하 설정도 함께 동기화한다.
 */
export const updateMasterPage = (
  doc: DocumentData,
  masterId: string,
  patch: UpdateMasterPagePatch,
): DocumentData => {
  const masters = doc.masters ?? [];
  const targetIdx = masters.findIndex((m) => m.id === masterId);
  if (targetIdx < 0) return doc;

  const target = masters[targetIdx]!;
  let nextBasedOn = target.basedOnMasterId;
  if (patch.basedOnMasterId === null) {
    nextBasedOn = undefined;
  } else if (
    patch.basedOnMasterId !== undefined &&
    !wouldCreateMasterCycle(masters, masterId, patch.basedOnMasterId) &&
    masters.some((m) => m.id === patch.basedOnMasterId)
  ) {
    nextBasedOn = patch.basedOnMasterId;
  }

  let nextPages = target.pages.map((slot) => {
    const withGeom = patch.geometry ? applyGeometryToPage(slot, patch.geometry) : slot;
    if (patch.textStyle === undefined && patch.paragraphStyle === undefined) return withGeom;
    return {
      ...withGeom,
      ...(patch.textStyle !== undefined && { textStyle: patch.textStyle }),
      ...(patch.paragraphStyle !== undefined && { paragraphStyle: patch.paragraphStyle }),
    };
  });
  if (patch.pageCount === 1 && nextPages.length > 1) {
    nextPages = [nextPages[0]!];
  } else if (patch.pageCount === 2 && nextPages.length === 1) {
    const baseSlot = nextPages[0]!;
    nextPages = [
      baseSlot,
      createEmptySlotPage(doc, {
        width: baseSlot.width,
        height: baseSlot.height,
        columns: baseSlot.columns,
        gap: baseSlot.gap,
        paddingTop: baseSlot.paddingTop,
        paddingRight: baseSlot.paddingRight,
        paddingBottom: baseSlot.paddingBottom,
        paddingLeft: baseSlot.paddingLeft,
        bleedTop: baseSlot.bleedTop,
        bleedRight: baseSlot.bleedRight,
        bleedBottom: baseSlot.bleedBottom,
        bleedLeft: baseSlot.bleedLeft,
        textStyle: baseSlot.textStyle,
        paragraphStyle: baseSlot.paragraphStyle,
      }),
    ];
  }

  const updatedMaster: MasterPageData = {
    id: target.id,
    prefix: patch.prefix !== undefined ? patch.prefix.trim() : target.prefix,
    name: patch.name !== undefined ? patch.name.trim() : target.name,
    ...(nextBasedOn !== undefined && { basedOnMasterId: nextBasedOn }),
    pages: nextPages,
    ...(target.lockups && target.lockups.length > 0 && { lockups: target.lockups }),
  };

  const nextMasters = masters.map((m, idx) => (idx === targetIdx ? updatedMaster : m));

  let nextDocPages = doc.pages;
  if (patch.geometry !== undefined && patch.syncConnectedPages !== false && doc.pages) {
    const affectedMasterIds = collectDescendantMasterIds(nextMasters, masterId);
    nextDocPages = doc.pages.map((page) => {
      if (!page.masterId || !affectedMasterIds.has(page.masterId)) return page;
      return applyGeometryToPage(page, patch.geometry!);
    });
  }

  return {
    ...doc,
    masters: nextMasters,
    ...(nextDocPages !== undefined && { pages: nextDocPages }),
  };
};

/**
 * 마스터 페이지를 복제하여 새 ID와 다음 접두사로 `doc.masters`에 추가한다.
 */
export const duplicateMasterPage = (
  doc: DocumentData,
  sourceMasterId: string,
): { doc: DocumentData; duplicatedMasterId: string } | null => {
  const masters = doc.masters ?? [];
  const source = masters.find((m) => m.id === sourceMasterId);
  if (!source) return null;

  const duplicatedMasterId = genUUID();
  const nextPrefix = suggestNextMasterPrefix(masters);
  const idMap = new Map<string, string>();
  const lockupIdMap = new Map<string, string>();
  for (const l of source.lockups ?? []) {
    lockupIdMap.set(l.uid, genUUID());
  }
  const clonedPages: PageData[] = source.pages.map((slot) => {
    const newSlotId = genUUID();
    if (slot.id) idMap.set(slot.id, newSlotId);
    return {
      ...slot,
      id: newSlotId,
      children: (slot.children ?? []).map((f) => reIdFrameDeep(f, idMap, lockupIdMap)),
    };
  });

  const clonedLockups = source.lockups
    ?.map((l) => {
      const nextParentId = idMap.get(l.parentId) ?? l.parentId;
      const nextMemberIds = l.memberIds.map((mId) => idMap.get(mId) ?? mId);
      return {
        ...l,
        uid: lockupIdMap.get(l.uid) ?? genUUID(),
        parentId: nextParentId,
        memberIds: nextMemberIds,
      };
    });

  const duplicated: MasterPageData = {
    id: duplicatedMasterId,
    prefix: nextPrefix,
    name: `${source.name} 사본`,
    ...(source.basedOnMasterId !== undefined && { basedOnMasterId: source.basedOnMasterId }),
    pages: clonedPages,
    ...(clonedLockups && clonedLockups.length > 0 && { lockups: clonedLockups }),
  };

  return {
    doc: {
      ...doc,
      masters: [...masters, duplicated],
    },
    duplicatedMasterId,
  };
};

/**
 * 마스터 페이지를 삭제하고, 자식 마스터의 `basedOnMasterId` 및 일반 페이지의 `masterId`를 정리한다.
 */
export const deleteMasterPage = (
  doc: DocumentData,
  masterId: string,
  fallbackMasterId?: string | null,
): DocumentData => {
  const masters = doc.masters ?? [];
  const target = masters.find((m) => m.id === masterId);
  if (!target) return doc;

  const remainingMasters = masters
    .filter((m) => m.id !== masterId)
    .map((m) => {
      if (m.basedOnMasterId !== masterId) return m;
      const next = { ...m };
      if (target.basedOnMasterId && target.basedOnMasterId !== m.id) {
        next.basedOnMasterId = target.basedOnMasterId;
      } else {
        delete next.basedOnMasterId;
      }
      return next;
    });

  const validFallback =
    fallbackMasterId && remainingMasters.some((m) => m.id === fallbackMasterId)
      ? fallbackMasterId
      : undefined;

  const nextPages = doc.pages?.map((page) => {
    if (page.masterId !== masterId) return page;
    const next: PageData = { ...page };
    if (validFallback !== undefined) {
      next.masterId = validFallback;
    } else {
      delete next.masterId;
      delete next.overriddenMasterFrameIds;
    }
    return next;
  });

  const nextDoc: DocumentData = {
    ...doc,
    ...(nextPages !== undefined && { pages: nextPages }),
  };

  if (remainingMasters.length > 0) {
    nextDoc.masters = remainingMasters;
  } else {
    delete nextDoc.masters;
  }

  if (nextDoc.defaultMasterId === masterId) {
    if (validFallback !== undefined) nextDoc.defaultMasterId = validFallback;
    else delete nextDoc.defaultMasterId;
  }

  return nextDoc;
};

/**
 * 지정된 일반 페이지들에 마스터를 적용하거나 해제(`masterId: null`)한다.
 */
export const applyMasterToPages = (
  doc: DocumentData,
  pageIds: ReadonlyArray<string>,
  masterId: string | null,
  options?: { syncGeometry?: boolean; clearOverrides?: boolean },
): DocumentData => {
  const pages = doc.pages;
  if (!pages || pageIds.length === 0) return doc;
  const masters = doc.masters ?? [];
  const targetMaster = masterId ? masters.find((m) => m.id === masterId) : undefined;
  if (masterId !== null && !targetMaster) return doc;

  const targetIdSet = new Set(pageIds);
  const syncGeometry = options?.syncGeometry !== false;
  const clearOverrides = options?.clearOverrides !== false;

  const table = buildRowTable(
    {
      width: doc.width,
      height: doc.height,
      spread: doc.spreadPages ?? 1,
      pageStart: doc.pageStart ?? 'right',
    },
    pages,
  );

  const nextPages = pages.map((page, index) => {
    if (!page.id || !targetIdSet.has(page.id)) return page;
    let next: PageData = { ...page };

    if (masterId === null) {
      delete next.masterId;
    } else {
      next.masterId = masterId;
    }

    if (clearOverrides) {
      delete next.overriddenMasterFrameIds;
      if (next.children) {
        next.children = next.children.filter((f) => f.masterOriginId === undefined);
      }
    }

    if (syncGeometry && targetMaster) {
      let slotPos = 0;
      for (const entry of table.values()) {
        if (entry.pageIndex === index) {
          slotPos = entry.pos;
          break;
        }
      }
      const slotPage = pickMasterSlotPage(targetMaster, slotPos);
      if (slotPage) {
        next = applyGeometryToPage(next, {
          width: slotPage.width,
          height: slotPage.height,
          columns: slotPage.columns,
          gap: slotPage.gap,
          ...(slotPage.paddingTop !== undefined && { paddingTop: slotPage.paddingTop }),
          ...(slotPage.paddingRight !== undefined && { paddingRight: slotPage.paddingRight }),
          ...(slotPage.paddingBottom !== undefined && { paddingBottom: slotPage.paddingBottom }),
          ...(slotPage.paddingLeft !== undefined && { paddingLeft: slotPage.paddingLeft }),
          ...(slotPage.bleedTop !== undefined && { bleedTop: slotPage.bleedTop }),
          ...(slotPage.bleedRight !== undefined && { bleedRight: slotPage.bleedRight }),
          ...(slotPage.bleedBottom !== undefined && { bleedBottom: slotPage.bleedBottom }),
          ...(slotPage.bleedLeft !== undefined && { bleedLeft: slotPage.bleedLeft }),
        });
      }
    }

    return next;
  });

  return {
    ...doc,
    pages: nextPages,
  };
};

const stripLockupIdDeep = (frame: FrameData): FrameData => {
  const { lockupId: _lid, ...rest } = frame;
  if (Array.isArray(rest.children)) {
    return { ...rest, children: rest.children.map(stripLockupIdDeep) };
  }
  return rest;
};

/**
 * 특정 일반 페이지에서 마스터 투영 항목을 잠금 해제(Override)하여
 * 해당 페이지의 로컬 편집 가능 프레임으로 실체화한다.
 */
export const overrideMasterFrameOnPage = (
  doc: DocumentData,
  pageId: string,
  masterOriginId: string,
  slotPos: number,
): { doc: DocumentData; createdFrameId: string } | null => {
  const pages = doc.pages;
  const masters = doc.masters ?? [];
  if (!pages || masters.length === 0) return null;

  const pageIdx = pages.findIndex((p) => p.id === pageId);
  if (pageIdx < 0) return null;
  const page = pages[pageIdx]!;
  if (!page.masterId) return null;

  const chain = resolveMasterChain(masters, page.masterId);
  let originFrame: FrameData | undefined;
  for (const master of chain) {
    const slotPage = pickMasterSlotPage(master, slotPos);
    if (!slotPage) continue;
    const found = (slotPage.children ?? []).find((f) => f.id === masterOriginId);
    if (found) originFrame = found;
  }
  if (!originFrame) return null;

  const createdFrameId = genUUID();
  const cloned = stripLockupIdDeep(stripIdsDeep(originFrame));
  cloned.id = createdFrameId;
  cloned.masterOriginId = masterOriginId;
  delete cloned.lock;
  delete cloned._masterProjected;
  delete cloned.masterLayer;
  const existingOverrides = page.overriddenMasterFrameIds ?? [];
  const nextOverrides = existingOverrides.includes(masterOriginId)
    ? existingOverrides
    : [...existingOverrides, masterOriginId];

  const nextPage: PageData = {
    ...page,
    overriddenMasterFrameIds: nextOverrides,
    children: [...(page.children ?? []), cloned],
  };

  const nextPages = pages.map((p, idx) => (idx === pageIdx ? nextPage : p));
  return {
    doc: { ...doc, pages: nextPages },
    createdFrameId,
  };
};

/**
 * 대상 페이지들의 마스터 로컬 수정(Override)을 모두 초기화해 마스터 원본 상태로 복원한다.
 */
export const removeMasterLocalOverrides = (
  doc: DocumentData,
  pageIds: ReadonlyArray<string>,
): DocumentData => {
  const pages = doc.pages;
  if (!pages || pageIds.length === 0) return doc;
  const targetIdSet = new Set(pageIds);

  const nextPages = pages.map((page) => {
    if (!page.id || !targetIdSet.has(page.id)) return page;
    const next: PageData = { ...page };
    delete next.overriddenMasterFrameIds;
    if (next.children) {
      next.children = next.children.filter((f) => f.masterOriginId === undefined);
    }
    return next;
  });

  return { ...doc, pages: nextPages };
};

/**
 * 특정 페이지의 섹션 이름(`sectionName`)을 설정하거나 제거한다.
 */
export const setPageSectionName = (
  pages: ReadonlyArray<PageData>,
  pageId: string,
  sectionName: string | undefined,
): PageData[] => {
  const trimmed = sectionName?.trim() ?? '';
  return pages.map((page) => {
    if (page.id !== pageId) return page;
    const next: PageData = { ...page };
    if (trimmed.length > 0) {
      next.sectionName = trimmed;
    } else {
      delete next.sectionName;
    }
    return next;
  });
};

/**
 * 마스터 편집 뷰(`editingContext.kind === 'master'`)에서 `<LayoutDocument>`에 주입할
 * 투영 문서 데이터를 생성한다. 일반 문서의 `pages`와 `lockups`를 마스터 슬롯 및 마스터
 * 전용 `lockups`로 교체하고, 변수 토큰 미리보기용 `_masterVariableContext`를 부여한다.
 */
export const buildMasterEditViewData = (
  doc: DocumentData,
  masterId: string,
): DocumentData | null => {
  const master = doc.masters?.find((m) => m.id === masterId);
  if (!master) return null;
  const { lockups: _docLockups, _masterVariableContext: _mvc, ...docRest } = doc;
  return {
    ...docRest,
    pages: master.pages.map((slot) => ({
      ...slot,
      ...(master.basedOnMasterId !== undefined && { masterId: master.basedOnMasterId }),
    })),
    ...(master.lockups !== undefined && master.lockups.length > 0 && { lockups: master.lockups }),
    _masterVariableContext: {
      pageNumber: master.prefix,
      pageCount: master.prefix,
      sectionName: '<섹션 이름>',
    },
  };
};

/**
 * 마스터 편집 뷰 캔버스에서 읽은 `canvasData`를 원본 `fullDoc`에 병합한다.
 * `fullDoc.pages`·`fullDoc.lockups`·`fullDoc.stories`·`fullDoc.defaultMasterId`를 보존하고,
 * 대상 마스터의 `pages`와 `lockups`만 갱신한다.
 */
export const mergeMasterCanvasData = (
  fullDoc: DocumentData,
  masterId: string,
  canvasData: DocumentData,
): DocumentData => {
  const cleanedSlots = (canvasData.pages ?? []).map((slot) => {
    const { masterId: _mid, ...rest } = slot;
    return rest;
  });
  const nextMasters = (fullDoc.masters ?? []).map((m) => {
    if (m.id !== masterId) return m;
    return {
      id: m.id,
      prefix: m.prefix,
      name: m.name,
      ...(m.basedOnMasterId !== undefined && { basedOnMasterId: m.basedOnMasterId }),
      pages: cleanedSlots,
      ...(canvasData.lockups && canvasData.lockups.length > 0 && { lockups: canvasData.lockups }),
    };
  });
  return {
    ...fullDoc,
    ...(canvasData.styles !== undefined && { styles: canvasData.styles }),
    ...(canvasData.colors !== undefined && { colors: canvasData.colors }),
    ...(canvasData.spreadPages !== undefined && { spreadPages: canvasData.spreadPages }),
    ...(canvasData.outputMode !== undefined && { outputMode: canvasData.outputMode }),
    ...(canvasData.pageStart !== undefined && { pageStart: canvasData.pageStart }),
    masters: nextMasters,
  };
};

