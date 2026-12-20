import {
  Z_INDEX_MASTER_OVERLAY_BASE,
  buildRowTable,
  projectMasterFramesForPage,
  resolvePageEffectiveNumbers,
} from 'layout-element/react';
import type {
  CrossPageInboundEntry,
  DocumentData,
  FrameData,
  FrameRole,
  LockupData,
  PageData,
} from 'layout-element/react';
import { PROTECTED_ROLES, type LayoutEditorRole } from '../frame/frame-role';
import {
  CONTENT_TYPE_LABEL,
  FRAME_TREE_INBOUND_DOM_INDEX_BASE,
  FRAME_TREE_LOCKUP_LABEL,
  FRAME_TREE_TEXT_PREVIEW_MAX,
  computeRenderZ,
  frameRoleLabel,
} from './frame-tree-constants';

/**
 * 프레임 트리 모델 — 사이드바 "프레임" 탭의 파생 상태.
 *
 * 모든 함수는 순수 함수이며 DOM 에 접근하지 않는다. 구조·순서·lockup·걸침의
 * 모든 변경은 `pageData` prop 갱신 하나로 수렴하고, 이 모델이 그로부터
 * 재파생된다(선택 하이라이트만 별도 이벤트 구독).
 *
 * @file src/components/pane/frame-tree-model.ts
 */

/** 트리 행 종류. */
export type FrameRowKind = 'frame' | 'lockup' | 'span-inbound' | 'master-inherited';

/** 아이콘 판별용 콘텐츠 타입 (R3). */
export type FrameTreeContentType = 'text-frame' | 'image' | 'table' | 'container' | 'empty' | 'line';

/** 트리 노드 — {@link buildFrameTreeModel}이 생성하고 컴포넌트는 소비만 한다. */
export type FrameTreeNode = {
  kind: FrameRowKind;
  /** lockup 노드는 lockup uid, 나머지는 프레임 id (span-inbound는 소유면 프레임 id) */
  frameId: string;
  /** 부모 컨테이너 id. 루트 유닛은 페이지 id. span-inbound는 페이지 id */
  parentId: string;
  /** span-inbound는 undefined (엔진 엔트리에서 조립) */
  frameData?: FrameData;
  contentType: FrameTreeContentType | null;
  label: string;
  role: FrameData['role'];
  /** renderZ 내림차순 정렬 키. span-inbound는 entry.zIndex */
  renderZ: number;
  /** 부모 children 배열 내 인덱스 (동률 z 정렬용). lockup은 첫 멤버 인덱스 */
  domIndex: number;
  /** 유효 잠금 상태 — 자신의 `lock` 또는 조상 프레임 lock 상속 */
  lock: boolean;
  /**
   * 잠금 해제 불가 여부 — `true`면 잠금 컬럼 토글이 비활성된다.
   *
   * (1) 페이지 직속 보호 역할(`ad`/`header` in layout·template)이거나 viewer
   * (전 깊이), (2) 조상 프레임이 역할 강제, (3) 조상 프레임 lock을 상속한 경우
   * `true`. `applyRoleToDocumentData`와 같은 강제 범위를 미러한다 — 비보호 부모
   * 아래 중첩 `ad`/`header`는 역할 강제가 아니다. lockup은 멤버 중 하나라도
   * 강제/상속이면 `true`.
   */
  lockForced: boolean;
  /** 표시 여부 — lockup은 전 멤버 AND, span-inbound는 소유면 프레임 상태 */
  visible: boolean;
  rotation: number;
  lockupUid?: string;
  /** lockup 노드 전용 — 멤버 프레임 id 목록 (memberIds 순) */
  memberFrameIds?: string[];
  /** 소유면 측 걸침 배지 (면 직속만) */
  crossPageOwner: boolean;
  /** 걸친 면 수 (descriptor.destCount) */
  destCount?: number;
  /** span-inbound 전용 — 소유 면 번호 */
  ownerPageNumber?: number;
  /** master-inherited 전용 — 원본 마스터 프레임 id */
  masterOriginId?: string;
  /** master-inherited 또는 overridden 프레임의 마스터 접두사 */
  masterPrefix?: string;
  /** master-inherited 전용 — Override 허용 여부 */
  allowMasterOverride?: boolean;
  /** 기본 텍스트/이미지 프레임 지정 */
  primaryFlow?: 'text' | 'image';
  /** 일반 frame 중 마스터에서 Override 실체화된 프레임 여부 */
  isMasterOverridden?: boolean;
  /** DnD 드래그/앵커 가능 유닛 여부 */
  draggable: boolean;
  children: FrameTreeNode[];
  /** 서브트리 서명 — 플래시 검출용 (세션 내 비교 전용) */
  subtreeSig: string;
};

/** 접힘 가능 여부는 `children.length > 0`으로 판정한다 (별도 필드 없음). */
export type FrameTreeModel = {
  focusedPageId: string | null;
  roots: FrameTreeNode[];
};

/** {@link flattenVisibleRows} 반환 — 렌더·DnD 히트·키보드 순회의 단일 소스. */
export type VisibleTreeRow = {
  node: FrameTreeNode;
  depth: number;
  /** 같은 부모 유닛 목록 내 표시 순서 (0 = 최상단) */
  siblingIndex: number;
};

/** {@link buildFrameTreeModel} 입력. */
export type BuildFrameTreeModelInput = {
  pageData: DocumentData | undefined;
  focusedPageId: string | null;
  /** 포커스 면 PageEngine의 crossPageInbound (판독 시점 스냅샷) */
  inbound: readonly CrossPageInboundEntry[];
  /** 편집 모드 — 강제 잠금 판정 정책. 없으면 강제 잠금 없음 */
  editorRole?: LayoutEditorRole;
  /** 마스터 편집 모드 여부 (true이면 마스터 상속 노드를 중복 파생하지 않음) */
  isMasterEditing?: boolean;
};

/** 강제 잠금 정책 — 편집 모드에서 파생한 순수 판정기. */
type LockPolicy = {
  /** 모든 프레임 강제 잠금 (viewer) */
  all: boolean;
  /** 이 역할이면 서브트리 전체 강제 잠금 (layout/template) */
  roles: ReadonlySet<FrameRole> | null;
};

/**
 * 편집 모드 → 강제 잠금 정책.
 *
 * `applyRoleToDocumentData`(`apps/cts/layout/src/components/util/layout-editor-utils.ts`)와
 * 같은 규칙이다 — 문서 로드 시 부여되는 잠금과 사이드바 토글 금지가 일치해야 한다.
 *
 * @param editorRole - 편집기 역할 (없으면 강제 잠금 없음)
 * @returns 강제 잠금 정책
 * @throws 없음
 *
 * @example
 * ```ts
 * buildLockPolicy('layout').roles; // PROTECTED_ROLES (ad, header)
 * buildLockPolicy('viewer').all;   // true
 * ```
 */
const buildLockPolicy = (editorRole: LayoutEditorRole | undefined): LockPolicy => {
  if (editorRole === 'viewer') return { all: true, roles: null };
  if (editorRole === 'layout' || editorRole === 'template') {
    return { all: false, roles: PROTECTED_ROLES };
  }
  return { all: false, roles: null };
};

/**
 * 역할이 강제 잠금 대상인지 판정한다.
 *
 * @param policy - 강제 잠금 정책
 * @param role - 프레임 역할 (미지정 허용)
 * @returns 강제 잠금 대상이면 true
 * @throws 없음
 */
const isForcedLockRole = (policy: LockPolicy, role: FrameRole | undefined): boolean =>
  policy.all || (policy.roles !== null && role !== undefined && policy.roles.has(role));

/** 정렬 전 유닛 — lockup은 멤버 묶음, frame은 단일 프레임. */
type FrameUnit = {
  kind: 'frame' | 'lockup';
  anchor: FrameData;
  members: FrameData[];
  lockup?: LockupData;
  renderZ: number;
  domIndex: number;
};

const EMPTY_MODEL = (focusedPageId: string | null): FrameTreeModel => ({
  focusedPageId,
  roots: [],
});

/**
 * 프레임의 콘텐츠 종류를 판별한다 (R3 아이콘 판별).
 *
 * @param frame - 프레임 데이터
 * @returns 콘텐츠 종류
 * @throws 없음
 *
 * @example
 * ```ts
 * deriveContentType({ type: 'frame', children: { type: 'image' } as ImageData }); // 'image'
 * deriveContentType({ type: 'frame', children: [] }); // 'container'
 * ```
 */
export const deriveContentType = (frame: FrameData): FrameTreeContentType => {
  if (frame.shape === 'line') return 'line';
  const children = frame.children;
  if (Array.isArray(children)) return 'container';
  if (children === undefined) return 'empty';
  if (children.type === 'text-frame' || children.type === 'text') return 'text-frame';
  if (children.type === 'image') return 'image';
  if (children.type === 'table') return 'table';
  return 'empty';
};

/**
 * 텍스트 프레임(또는 단순 텍스트)의 콘텐츠 미리보기를 만든다.
 *
 * InDesign Layers 패널처럼 라벨에 텍스트 일부를 노출하기 위한 파생값이다.
 * 공백·개행을 단일 공백으로 정규화하고 앞 `maxChars`자만 남기며, 비어 있으면
 * null을 반환해 호출부가 역할 라벨로 폴백하게 한다.
 *
 * @param frame - 대상 프레임
 * @param maxChars - 미리보기 최대 글자 수 (기본 {@link FRAME_TREE_TEXT_PREVIEW_MAX})
 * @returns 정규화된 접두 텍스트 또는 null
 * @throws 없음
 *
 * @example
 * ```ts
 * extractTextPreview({ type: 'frame', children: { type: 'text-frame', content: '첫 문단\n둘째' } });
 * // → '첫 문단 둘째'
 * ```
 */
export const extractTextPreview = (
  frame: FrameData,
  maxChars: number = FRAME_TREE_TEXT_PREVIEW_MAX,
): string | null => {
  const children = frame.children;
  if (children === undefined || Array.isArray(children)) return null;
  if (children.type !== 'text-frame' && children.type !== 'text') return null;
  const raw = children.content;
  const text = typeof raw === 'string'
    ? raw
    : Array.isArray(raw)
      ? raw.map((run) => (typeof run === 'string' ? run : run.content)).join('')
      : '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) return null;
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars)}…` : normalized;
};

/**
 * 결정적 문자열 해시 (djb2 → base36).
 *
 * 모델 내부 서명 비교에만 쓰인다 (영속화·외부 노출 금지).
 *
 * @param input - 해시할 문자열
 * @returns 0 이상의 base36 문자열
 * @throws 없음
 */
const hashSignature = (input: string): string => {
  let hash = 5381;
  for (let index = 0; index < input.length; index += 1) {
    hash = ((hash << 5) + hash + input.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
};

/**
 * 서브트리 서명을 계산한다 (전위 순회, 형제 순서 반영).
 *
 * @param node - 서명 대상 노드
 * @returns `kind:frameId`를 `>`로 이은 문자열의 결정적 해시
 * @throws 없음
 *
 * @example
 * ```ts
 * const sig = computeSubtreeSig(model.roots[0]!);
 * const changed = sig !== previousSig; // 접힌 노드 하위 변경 검출
 * ```
 */
export const computeSubtreeSig = (node: FrameTreeNode): string => {
  const parts: string[] = [];
  const visit = (current: FrameTreeNode): void => {
    parts.push(`${current.kind}:${current.frameId}`);
    for (const child of current.children) visit(child);
  };
  visit(node);
  return hashSignature(parts.join('>'));
};

/**
 * 노드가 펼쳐진 상태인지 판정한다.
 *
 * 기본 정책은 **lockup = 펼침, 그 외 = 접힘**이며, 사용자가 토글한 값이 있으면
 * 그것이 우선한다. lockup도 접을 수 있다(그룹 항목 접기/펼치기).
 *
 * @param node - 판정 대상 노드
 * @param expandedMap - 사용자가 토글한 펼침 상태 (frameId 키)
 * @returns 자식이 표시되어야 하면 true
 * @throws 없음
 */
export const isTreeNodeExpanded = (
  node: FrameTreeNode,
  expandedMap: Readonly<Record<string, boolean>>,
): boolean => expandedMap[node.frameId] ?? (node.kind === 'lockup');

/**
 * 부모 children 배열에서 유효한 lockup 멤버십을 해석한다.
 *
 * 레지스트리에 없거나 부모가 다른 `lockupId`는 일반 프레임으로 취급한다
 * (로드 치유와 동일 결과).
 *
 * @param frame - 판정 대상 프레임
 * @param lockupByUid - lockup uid → 레지스트리 엔트리
 * @param parentId - 프레임의 직계 부모 id
 * @returns 유효한 lockup 엔트리 또는 undefined
 * @throws 없음
 */
const resolveLockup = (
  frame: FrameData,
  lockupByUid: ReadonlyMap<string, LockupData>,
  parentId: string,
): LockupData | undefined => {
  const uid = frame.lockupId;
  if (uid === undefined) return undefined;
  const lockup = lockupByUid.get(uid);
  if (!lockup) return undefined;
  if (lockup.parentId !== parentId) return undefined;
  const frameId = frame.id;
  if (frameId === undefined || !lockup.memberIds.includes(frameId)) return undefined;
  return lockup;
};

/**
 * 유닛 정렬 비교자 — renderZ 내림차순, 동률 시 domIndex 내림차순.
 *
 * 동률 z에서 나중 DOM이 위에 페인트되는 엔진 순서의 미러다. span-inbound가
 * 섞이면 같은 z에서 소유면 자식을 먼저 둔다.
 *
 * @param a - 비교 좌측 노드
 * @param b - 비교 우측 노드
 * @returns 정렬 비교 값
 * @throws 없음
 */
const compareNodes = (a: FrameTreeNode, b: FrameTreeNode): number => {
  if (a.renderZ !== b.renderZ) return b.renderZ - a.renderZ;
  const aInbound = a.kind === 'span-inbound';
  const bInbound = b.kind === 'span-inbound';
  if (aInbound !== bInbound) return aInbound ? 1 : -1;
  if (a.domIndex !== b.domIndex) return b.domIndex - a.domIndex;
  return a.frameId.localeCompare(b.frameId);
};

/**
 * 프레임을 트리 노드로 조립한다 (중첩 자식 재귀 포함).
 *
 * @param frame - 대상 프레임
 * @param parentId - 직계 부모 id (lockup 멤버도 실제 컨테이너 id)
 * @param pageId - 포커스 면 id (걸침 소유면 판정 기준)
 * @param lockupByUid - lockup 레지스트리 인덱스
 * @param policy - 강제 잠금 정책
 * @param ancestorForced - 조상 중 강제 잠금 프레임 존재 여부
 * @param ancestorLocked - 조상 프레임 중 lock 상태가 있는지 (편집 predicate 미러)
 * @param lockupUid - lockup 멤버 행이면 해당 uid
 * @returns 트리 노드
 * @throws 없음
 */
const buildFrameNode = (
  frame: FrameData,
  parentId: string,
  pageId: string,
  lockupByUid: ReadonlyMap<string, LockupData>,
  policy: LockPolicy,
  ancestorForced: boolean,
  ancestorLocked: boolean,
  lockupUid?: string,
  masterPrefix?: string,
): FrameTreeNode => {
  const role = frame.role;
  const contentType = deriveContentType(frame);
  const locked = frame.lock === true || ancestorLocked;
  // 역할 강제 잠금은 `applyRoleToDocumentData`와 같은 범위다 — 페이지 직속
  // 보호 role만 강제하고, 비보호 부모 아래 중첩 ad/header는 사용자 잠금이다.
  // viewer(policy.all)는 전 깊이 강제한다.
  const roleForced = policy.all || (parentId === pageId && isForcedLockRole(policy, role));
  const lockForced = ancestorForced || roleForced || ancestorLocked;
  const children = Array.isArray(frame.children)
    ? deriveUnits(frame.children, frame.id ?? parentId, pageId, lockupByUid, policy, lockForced, locked, masterPrefix)
    : [];
  const draggable = lockupUid === undefined
    && !locked
    && frame.visible !== false
    && role !== 'ad'
    && role !== 'header';
  const node: FrameTreeNode = {
    kind: 'frame',
    frameId: frame.id ?? '',
    parentId,
    frameData: frame,
    contentType,
    label: extractTextPreview(frame) ?? frameRoleLabel(role),
    role,
    renderZ: computeRenderZ(frame),
    domIndex: 0,
    lock: locked,
    lockForced,
    visible: frame.visible !== false,
    rotation: frame.rotation ?? 0,
    crossPageOwner: frame.crossPage !== undefined && parentId === pageId,
    draggable,
    children,
    subtreeSig: '',
    ...(frame.lockupId !== undefined ? { lockupUid: frame.lockupId } : {}),
    ...(frame.crossPage !== undefined ? { destCount: frame.crossPage.destCount } : {}),
    ...(frame.masterOriginId !== undefined ? { masterOriginId: frame.masterOriginId, isMasterOverridden: true } : {}),
    ...(frame.masterOriginId !== undefined && masterPrefix !== undefined ? { masterPrefix } : {}),
    ...(frame.primaryFlow !== undefined ? { primaryFlow: frame.primaryFlow } : {}),
  };
  node.subtreeSig = computeSubtreeSig(node);
  return node;
};

/**
 * lockup 유닛을 계층 노드로 조립한다.
 *
 * 멤버는 `memberIds` 순서로 표시되며 개별 드래그가 금지된다(R3/§15.3).
 *
 * @param unit - lockup 유닛
 * @param parentId - lockup의 직계 부모 id
 * @param pageId - 포커스 면 id
 * @param lockupByUid - lockup 레지스트리 인덱스
 * @param policy - 강제 잠금 정책
 * @param ancestorForced - 조상 중 강제 잠금 프레임 존재 여부
 * @param ancestorLocked - 조상 프레임 중 lock 상태가 있는지
 * @returns lockup 계층 노드
 * @throws 없음
 */
const buildLockupNode = (
  unit: FrameUnit,
  parentId: string,
  pageId: string,
  lockupByUid: ReadonlyMap<string, LockupData>,
  policy: LockPolicy,
  ancestorForced: boolean,
  ancestorLocked: boolean,
): FrameTreeNode => {
  const uid = unit.lockup?.uid ?? '';
  // 유닛 강제 잠금은 멤버 전원에 전파한다 — role-forced 멤버가 하나라도 있으면
  // 유닛은 단일 단위이므로 다른 멤버 행에서도 해제 토글을 막아야 한다.
  const unitForced = ancestorForced
    || unit.members.some((member) => isForcedLockRole(policy, member.role));
  const members = unit.members.map((member) =>
    buildFrameNode(member, parentId, pageId, lockupByUid, policy, unitForced, ancestorLocked, uid));
  const first = unit.members[0];
  const locked = members.some((member) => member.lock);
  const lockForced = members.some((member) => member.lockForced);
  const reserved = unit.members.some((member) => member.role === 'ad' || member.role === 'header');
  const node: FrameTreeNode = {
    kind: 'lockup',
    frameId: uid,
    parentId,
    contentType: null,
    label: FRAME_TREE_LOCKUP_LABEL,
    role: first?.role,
    renderZ: unit.renderZ,
    domIndex: unit.domIndex,
    lock: locked,
    lockForced,
    visible: unit.members.every((member) => member.visible !== false),
    rotation: first?.rotation ?? 0,
    crossPageOwner: false,
    draggable: !locked && !reserved,
    children: members,
    subtreeSig: '',
    lockupUid: uid,
    memberFrameIds: unit.members.reduce<string[]>((ids, member) => {
      if (member.id !== undefined) ids.push(member.id);
      return ids;
    }, []),
  };
  node.subtreeSig = computeSubtreeSig(node);
  return node;
};

/**
 * 한 부모의 children을 표시 유닛(lockup 묶음/단일 프레임)으로 구성·정렬한다.
 *
 * @param children - 부모의 직계 프레임 배열
 * @param parentId - 부모 id (페이지 또는 프레임)
 * @param pageId - 포커스 면 id
 * @param lockupByUid - lockup 레지스트리 인덱스
 * @param policy - 강제 잠금 정책
 * @param ancestorForced - 조상 중 강제 잠금 프레임 존재 여부
 * @param ancestorLocked - 조상 프레임 중 lock 상태가 있는지
 * @returns 정렬된 트리 노드 배열
 * @throws 없음
 */
const deriveUnits = (
  children: readonly FrameData[],
  parentId: string,
  pageId: string,
  lockupByUid: ReadonlyMap<string, LockupData>,
  policy: LockPolicy,
  ancestorForced: boolean,
  ancestorLocked: boolean,
  masterPrefix?: string,
): FrameTreeNode[] => {
  const indexById = new Map<string, number>();
  children.forEach((child, index) => {
    const id = child.id;
    if (id !== undefined && !indexById.has(id)) indexById.set(id, index);
  });

  const units: FrameUnit[] = [];
  const emittedLockups = new Set<string>();

  children.forEach((child, index) => {
    const lockup = resolveLockup(child, lockupByUid, parentId);
    if (lockup === undefined) {
      units.push({
        kind: 'frame',
        anchor: child,
        members: [child],
        renderZ: computeRenderZ(child),
        domIndex: index,
      });
      return;
    }
    if (emittedLockups.has(lockup.uid)) return;
    emittedLockups.add(lockup.uid);
    const members = lockup.memberIds.reduce<FrameData[]>((list, memberId) => {
      const member = children.find((candidate) => candidate.id === memberId);
      if (member !== undefined && member.lockupId === lockup.uid) list.push(member);
      return list;
    }, []);
    const anchorMember = members[0] ?? child;
    const firstMemberIndex = indexById.get(lockup.memberIds[0] ?? '') ?? index;
    units.push({
      kind: 'lockup',
      anchor: anchorMember,
      members,
      lockup,
      renderZ: computeRenderZ(anchorMember),
      domIndex: firstMemberIndex,
    });
  });

  const nodes = units.map((unit) => {
    if (unit.kind === 'lockup') {
      return buildLockupNode(unit, parentId, pageId, lockupByUid, policy, ancestorForced, ancestorLocked);
    }
    const node = buildFrameNode(unit.anchor, parentId, pageId, lockupByUid, policy, ancestorForced, ancestorLocked, undefined, masterPrefix);
    node.domIndex = unit.domIndex;
    return node;
  });

  return nodes.sort(compareNodes);
};

/** 걸침 유입 행이 참조하는 소유면 프레임 상태 스냅샷. */
type FrameStateSnapshot = {
  visible: boolean;
  locked: boolean;
  lockForced: boolean;
};

/**
 * 문서 전체의 프레임 id → 상태 스냅샷 맵을 만든다.
 *
 * 걸침 유입 행(`span-inbound`)은 소유면에 있는 프레임의 표시·잠금 상태를
 * 표시해야 하므로 페이지 경계를 넘는 조회가 필요하다. 강제 잠금 여부는
 * 조상 역할을 따라 내려가며 누적한다.
 *
 * @param pageData - 문서 데이터
 * @param policy - 강제 잠금 정책
 * @returns 프레임 id → 상태 스냅샷
 * @throws 없음
 *
 * @example
 * ```ts
 * const map = collectDocumentFrameState(pageData, buildLockPolicy('layout'));
 * map.get('frame-a')?.visible; // false = 숨김
 * ```
 */
const collectDocumentFrameState = (
  pageData: DocumentData | undefined,
  policy: LockPolicy,
): Map<string, FrameStateSnapshot> => {
  const state = new Map<string, FrameStateSnapshot>();
  const visit = (
    frames: readonly FrameData[],
    ancestorForced: boolean,
    ancestorLocked: boolean,
    isPageChild: boolean,
  ): void => {
    for (const frame of frames) {
      const roleForced = policy.all || (isPageChild && isForcedLockRole(policy, frame.role));
      const locked = frame.lock === true || ancestorLocked;
      const lockForced = ancestorForced || roleForced || ancestorLocked;
      if (frame.id !== undefined && !state.has(frame.id)) {
        state.set(frame.id, {
          visible: frame.visible !== false,
          locked,
          lockForced,
        });
      }
      if (Array.isArray(frame.children)) visit(frame.children, lockForced, locked, false);
    }
  };
  for (const page of pageData?.pages ?? []) visit(page.children ?? [], false, false, true);
  return state;
};

/**
 * 걸침 유입 엔트리를 `span-inbound` 루트 행으로 조립한다.
 *
 * @param entry - 엔진 유입 레지스트리 엔트리
 * @param pageId - 포커스 면 id
 * @param order - 유입 배열 내 순서 (동률 z tie-break)
 * @param state - 소유면 프레임 상태 스냅샷
 * @returns span-inbound 노드
 * @throws 없음
 */
const buildInboundNode = (
  entry: CrossPageInboundEntry,
  pageId: string,
  order: number,
  state: FrameStateSnapshot,
): FrameTreeNode => {
  const contentType: FrameTreeContentType = entry.contentType ?? 'empty';
  const node: FrameTreeNode = {
    kind: 'span-inbound',
    frameId: entry.frameId,
    parentId: pageId,
    contentType,
    label: CONTENT_TYPE_LABEL[contentType],
    role: 'none',
    renderZ: entry.zIndex,
    domIndex: FRAME_TREE_INBOUND_DOM_INDEX_BASE + order,
    lock: state.locked,
    lockForced: state.lockForced,
    visible: state.visible,
    rotation: entry.rotationDeg ?? 0,
    crossPageOwner: false,
    ownerPageNumber: entry.ownerPageNumber,
    draggable: false,
    children: [],
    subtreeSig: '',
  };
  node.subtreeSig = computeSubtreeSig(node);
  return node;
};

/**
 * 포커스 면의 프레임 트리 모델을 파생한다.
 *
 * 표시 범위는 포커스 면 1개이며, 형제는 renderZ 내림차순(화면 앞순서가 위)으로
 * 정렬된다. 걸침 프레임은 소유면(배지)과 상대면(`span-inbound` 행)에 각각
 * 표시된다.
 *
 * @param input - 페이지 데이터·포커스 면 id·걸침 유입 스냅샷·편집 모드
 * @returns 프레임 트리 모델 (페이지 미발견 시 빈 모델)
 * @throws 없음
 *
 * @example
 * ```ts
 * const model = buildFrameTreeModel({ pageData, focusedPageId, inbound });
 * model.roots.forEach((node) => logger.log(node.label, node.renderZ));
 * ```
 */
export const buildFrameTreeModel = (input: BuildFrameTreeModelInput): FrameTreeModel => {
  const { pageData, focusedPageId, inbound } = input;
  const page: PageData | undefined = pageData?.pages?.find((candidate) => candidate.id === focusedPageId);
  if (!page) return EMPTY_MODEL(focusedPageId);

  const lockupByUid = new Map<string, LockupData>();
  for (const lockup of pageData?.lockups ?? []) {
    if (typeof lockup.uid === 'string' && lockup.uid.length > 0) lockupByUid.set(lockup.uid, lockup);
  }

  const pageId = page.id ?? focusedPageId ?? '';
  const pageChildren = page.children ?? [];
  const policy = buildLockPolicy(input.editorRole);
  const resolvedMasterPrefix = page.masterId
    ? pageData?.masters?.find((m) => m.id === page.masterId)?.prefix
    : undefined;
  const roots = deriveUnits(pageChildren, pageId, pageId, lockupByUid, policy, false, false, resolvedMasterPrefix);

  // 포커스 면의 유효 번호 — `inbound.ownerPageNumber`(엔진 유효 번호)와 매칭해야 한다.
  const pages = pageData?.pages ?? [];
  const effectivePageNumbers = resolvePageEffectiveNumbers(
    pages.map((candidate) => ({ id: candidate.id ?? '', ...(candidate.pageNumber !== undefined && { pageNumber: candidate.pageNumber }) })),
  );
  const focusedIndex = pages.findIndex((candidate) => candidate.id === focusedPageId);
  const pageNumber = focusedIndex >= 0 ? (effectivePageNumbers[focusedIndex] ?? -1) : -1;
  const frameState = collectDocumentFrameState(pageData, policy);
  const inboundNodes = inbound
    .filter((entry) => entry.ownerPageNumber !== pageNumber)
    .map((entry, order) => buildInboundNode(
      entry,
      pageId,
      order,
      frameState.get(entry.frameId) ?? { visible: true, locked: false, lockForced: false },
    ));

  const masterNodes: FrameTreeNode[] = [];
  if (!input.isMasterEditing && page.masterId && pageData?.masters && pageData.masters.length > 0) {
    const table = buildRowTable(
      {
        width: pageData.width,
        height: pageData.height,
        spread: pageData.spreadPages ?? 1,
        ...(pageData.slotMode !== undefined && { slotMode: pageData.slotMode }),
      },
      pages,
    );
    const slotPos = table.get(pageNumber)?.pos ?? 0;
    const projected = projectMasterFramesForPage({
      pageId,
      masterId: page.masterId,
      overriddenMasterFrameIds: page.overriddenMasterFrameIds,
      detachedMasterFrameIds: page.detachedMasterFrameIds,
      slotPos,
      masters: pageData.masters,
    });
    const masterPrefix = resolvedMasterPrefix ?? 'M';
    projected.forEach((pf, idx) => {
      const children = pf.children;
      let contentType: FrameTreeContentType = 'empty';
      if (Array.isArray(children) && children.length > 0) contentType = 'container';
      else if (children && !Array.isArray(children)) {
        if (children.type === 'text-frame' || children.type === 'text') contentType = 'text-frame';
        else if (children.type === 'image') contentType = 'image';
        else if (children.type === 'table') contentType = 'table';
      }
      const node: FrameTreeNode = {
        kind: 'master-inherited',
        frameId: pf.id ?? `master-${idx}`,
        parentId: pageId,
        frameData: pf,
        contentType,
        label: CONTENT_TYPE_LABEL[contentType],
        role: pf.role ?? 'none',
        renderZ: pf.masterLayer === 'overlay' ? Z_INDEX_MASTER_OVERLAY_BASE + (pf.zIndex ?? 0) : (pf.zIndex ?? 0),
        domIndex: -1000 + idx,
        lock: true,
        lockForced: true,
        visible: pf.visible !== false,
        rotation: pf.rotation ?? 0,
        crossPageOwner: false,
        ...(pf.masterOriginId !== undefined && { masterOriginId: pf.masterOriginId }),
        ...(pf.allowMasterOverride === false && { allowMasterOverride: false }),
        ...(pf.primaryFlow !== undefined && { primaryFlow: pf.primaryFlow }),
        masterPrefix,
        draggable: false,
        children: [],
        subtreeSig: '',
      };
      node.subtreeSig = computeSubtreeSig(node);
      masterNodes.push(node);
    });
  }

  return {
    focusedPageId: page.id ?? focusedPageId,
    roots: [...roots, ...inboundNodes, ...masterNodes].sort(compareNodes),
  };
};

/**
 * 이전/다음 모델을 비교해 "접힌 채 변경된" 컨테이너 노드 id를 찾는다.
 *
 * 최초 마운트(`prevModel === null`)와 페이지 전환은 플래시하지 않는다.
 *
 * @param prevModel - 직전 모델 (없으면 null)
 * @param nextModel - 현재 모델
 * @param expandedMap - 사용자가 펼친 frameId 집합
 * @returns 플래시할 frameId 목록
 * @throws 없음
 *
 * @example
 * ```ts
 * const flashIds = diffFlashTargets(prevModelRef.current, model, expandedMap);
 * ```
 */
export const diffFlashTargets = (
  prevModel: FrameTreeModel | null,
  nextModel: FrameTreeModel,
  expandedMap: Readonly<Record<string, boolean>>,
): string[] => {
  if (prevModel === null) return [];
  if (prevModel.focusedPageId !== nextModel.focusedPageId) return [];

  const prevSigs = new Map<string, string>();
  const collect = (nodes: readonly FrameTreeNode[]): void => {
    for (const node of nodes) {
      prevSigs.set(node.frameId, node.subtreeSig);
      collect(node.children);
    }
  };
  collect(prevModel.roots);

  const targets: string[] = [];
  const visit = (nodes: readonly FrameTreeNode[]): void => {
    for (const node of nodes) {
      const prevSig = prevSigs.get(node.frameId);
      const changed = prevSig !== undefined && prevSig !== node.subtreeSig;
      if (changed && node.children.length > 0 && !isTreeNodeExpanded(node, expandedMap)) {
        targets.push(node.frameId);
      }
      visit(node.children);
    }
  };
  visit(nextModel.roots);
  return targets;
};

/**
 * 표시 중인 행을 전위 순회 순서로 평탄화한다.
 *
 * 렌더 목록·키보드 로빙·DnD 히트 테스트가 모두 이 배열을 단일 소스로 쓴다.
 *
 * @param model - 트리 모델
 * @param expandedMap - 사용자가 펼친 frameId 집합 (lockup은 항상 펼침)
 * @returns 표시 순서의 행 목록 (depth·siblingIndex 포함)
 * @throws 없음
 *
 * @example
 * ```ts
 * const rows = flattenVisibleRows(model, expandedMap);
 * const next = rows[currentIndex + 1];
 * ```
 */
export const flattenVisibleRows = (
  model: FrameTreeModel,
  expandedMap: Readonly<Record<string, boolean>>,
): VisibleTreeRow[] => {
  const rows: VisibleTreeRow[] = [];
  const visit = (nodes: readonly FrameTreeNode[], depth: number): void => {
    nodes.forEach((node, siblingIndex) => {
      rows.push({ node, depth, siblingIndex });
      if (node.children.length > 0 && isTreeNodeExpanded(node, expandedMap)) {
        visit(node.children, depth + 1);
      }
    });
  };
  visit(model.roots, 0);
  return rows;
};
