import type {
  AbsRect,
  CMYKColorSet,
  CrossPageResolution,
  DocumentData,
  DocumentEngine,
  FrameData,
  FrameEngine,
  NamedStyleDefinition,
  PageData,
  PageEngine,
  RowGutters,
  RowPageEntry,
  StoryData,
  TableCellEngine,
  TableEngine,
} from 'layout-element/react';

/** 프리플라이트 심각도 */
export type PreflightSeverity = 'error' | 'warning' | 'info';

/** 프리플라이트 프로파일 식별자 */
export type PreflightProfileId = 'newspaper' | 'dtp' | 'web';

/** 프리플라이트 규칙 카테고리 */
export type PreflightRuleCategory =
  | 'text'
  | 'image'
  | 'color'
  | 'page-layout'
  | 'document-reference';

/** 기본 제공 35개 규칙 식별자 + 확장 가능한 커스텀 규칙 문자열 */
export type BuiltinPreflightRuleId =
  // A. Text & Typography (8)
  | 'text-overset'
  | 'text-clipped-pages-mode'
  | 'text-clipped-spreads-mode'
  | 'text-missing-font'
  | 'text-faux-bold-italic'
  | 'text-small-font-size'
  | 'text-unresolved-variable'
  | 'text-empty-frame'
  // B. Images & Objects (7)
  | 'image-missing-source'
  | 'image-low-effective-dpi'
  | 'image-aspect-ratio-distortion'
  | 'image-extreme-upscaling'
  | 'frame-empty-container'
  | 'table-cell-issue'
  | 'table-overset'
  // C. Color & Ink (5)
  | 'color-missing-swatch'
  | 'color-high-tac'
  | 'color-rich-black-small-text'
  | 'color-hairline-stroke'
  | 'color-rgb-direct-value'
  // D. Page, Bleed & Layout (5)
  | 'layout-insufficient-bleed'
  | 'layout-safe-margin-violation'
  | 'layout-pasteboard-object'
  | 'layout-hidden-or-locked-unfinished'
  | 'layout-newspaper-column-grid-mismatch'
  // E. Document & References (4)
  | 'ref-dangling-style'
  | 'ref-dangling-master'
  | 'doc-mixed-page-sizes'
  | 'doc-page-number-anomaly'
  | 'cross-ref-unresolved'
  | 'cross-ref-out-of-date'
  | 'toc-out-of-date'
  | 'toc-style-missing'
  | 'index-out-of-date'
  | 'footnote-overset';

export type PreflightRuleId = BuiltinPreflightRuleId | (string & {});

/** 프로파일별 수치 임계값 설정 */
export type PreflightThresholds = {
  /** 경고 기준 최소 유효 이미지 해상도 (DPI) — 신문 150, DTP 300, 웹 72 */
  minEffectiveDpi: number;
  /** 오류(Error)로 격상할 치명적 최소 유효 이미지 해상도 (DPI) — 신문 72, DTP 100, 웹 36 */
  criticalEffectiveDpi: number;
  /** 이미지 가로/세로 배율 불일치 허용 한계 (%) — 기본 5% */
  maxAspectDistortionPct: number;
  /** 이미지 최대 확대 배율 경고 한계 (%) — 기본 200% */
  maxImageScalePct: number;
  /** 총 잉크량(TAC, C+M+Y+K %) 경고 한계 — 신문 240%, DTP 300% */
  maxTacPct: number;
  /** 4도 검정(Rich Black) 경고 대상 최대 글자 크기 (mm) — 기본 12pt ≈ 4.233mm */
  richBlackMaxFontSizeMm: number;
  /** 최소 글자 크기 경고 기준 (mm) — 신문 6pt(2.117mm), DTP 5pt(1.764mm), 웹 4pt(1.411mm) */
  minFontSizeMm: number;
  /** 최소 선 두께(Hairline) 경고 기준 (mm) — 신문 0.1mm, DTP 0.088mm(0.25pt) */
  minStrokeWidthMm: number;
  /** 페이지 재단선(TrimBox) 안쪽 최소 안전 여백 (mm) — 기본 3mm */
  minSafeMarginMm: number;
  /** 재단선에 근접한 객체가 도련(Bleed) 의도를 가진 것으로 판정하는 근접 허용 폭 (mm) — 기본 1.5mm */
  bleedEdgeProximityMm: number;
  /** 재단선(TrimBox) 클리핑 판정 부동소수점 허용 오차 (mm) — 기본 0.05mm */
  trimClipEpsilonMm: number;
  /** 신문 단 경계 정렬 허용 오차 (mm) — 기본 0.5mm */
  columnGridSnapToleranceMm: number;
};

/** 프리플라이트 프로파일 정의 */
export type PreflightProfileConfig = {
  id: PreflightProfileId;
  label: string;
  description: string;
  thresholds: PreflightThresholds;
  /** 이 프로파일에서 기본 활성화되는 규칙 ID 집합 (미지정 시 rule.profiles에 id가 포함된 모든 규칙) */
  enabledRuleIds?: ReadonlySet<PreflightRuleId>;
};

/** 검출된 개별 프리플라이트 이슈 */
export type PreflightIssue = {
  /** 이슈 고유 식별자 */
  id: string;
  /** 발생 규칙 ID */
  ruleId: PreflightRuleId;
  /** 규칙 카테고리 */
  category: PreflightRuleCategory;
  /** 심각도 */
  severity: PreflightSeverity;
  /** 사용자 표시용 요약 제목 */
  title: string;
  /** 상세 설명 및 해결 가이드 */
  message: string;
  /** 소속 페이지 ID (문서 전역 이슈면 null) */
  pageId: string | null;
  /** 유효 페이지 번호 (1-based, 문서 전역 이슈면 null) */
  pageNumber: number | null;
  /** 문제 발생 프레임 또는 셀 내부 프레임 ID (페이지/문서 이슈면 null) */
  frameId: string | null;
  /** 캔버스에서 `editManager.selectLayoutExclusive`로 즉시 선택 가능한 상위 프레임 ID */
  selectableFrameId: string | null;
  /** 리프 콘텐츠(text-frame / image / table) ID */
  contentId?: string;
  /** 프레임/객체 표시 라벨 */
  targetLabel?: string;
  /** 규칙별 구조화 메타데이터 */
  details?: Record<string, string | number | boolean>;
};

/** 페이지 내 재귀 순회된 프레임 엔트리 (중첩 그룹 프레임·표 셀 내부 프레임 포함) */
export type PreflightFrameEntry = {
  /** 소속 페이지 인덱스 (0-based) */
  pageIndex: number;
  /** 소속 페이지 ID */
  pageId: string;
  /** 유효 페이지 번호 (1-based) */
  pageNumber: number;
  /** 소속 페이지 데이터 */
  pageData: PageData;
  /** 소속 페이지 엔진 */
  pageEngine: PageEngine;
  /** 대상 프레임 데이터 */
  frameData: FrameData;
  /** 대상 프레임 엔진 */
  frameEngine: FrameEngine;
  /** 페이지 직속 최상위 프레임 여부 */
  isTopLevelOnPage: boolean;
  /** 캔버스에서 직접 선택 가능한 최상위(또는 직계 선택 가능) 프레임 ID */
  selectableFrameId: string;
  /** 표 셀 내부 프레임인 경우 소유 테이블 프레임 엔진 및 셀 라벨 */
  tableContext?: {
    tableFrameId: string;
    tableEngine: TableEngine;
    cellEngine: TableCellEngine;
    cellLabel: string;
  };
  /** 부모 프레임이 하나라도 `visible: false`이면 false */
  effectivelyVisible: boolean;
  /** 마스터 페이지에서 런타임 투영된 프레임 여부 (`isMasterProjected`) */
  isMasterProjected: boolean;
  /** 걸침 프레임(`crossPage`)인 경우 해석 결과 */
  crossPageResolution: CrossPageResolution | null;
};

/** 페이지별 기하·행 컨텍스트 */
export type PreflightPageEntry = {
  pageIndex: number;
  pageId: string;
  pageNumber: number;
  sectionName: string;
  pageData: PageData;
  pageEngine: PageEngine;
  /** 스프레드 행 엔트리 */
  rowEntry: RowPageEntry | null;
  /** 같은 스프레드 행의 모든 페이지 엔트리 (pos 오름차순) */
  rowPeers: readonly RowPageEntry[];
  /** 뷰 거터 활성 시 행의 거터 정보 */
  rowGutters: RowGutters | null;
  /** 스프레드 내 접힘(내부) 변 방향 ('left' | 'right') */
  innerEdges: readonly ('left' | 'right')[];
  /** 유효 도련 4면 (mm) */
  effectiveBleed: { top: number; right: number; bottom: number; left: number };
};

/** 각 규칙의 `evaluate(ctx)`에 주입되는 단일 불변 평가 컨텍스트 */
export type PreflightEvaluationContext = {
  /** 정규화 이전의 원본 입력 문서 데이터 (정규화가 자동 소거하는 깨진 참조 검출용) */
  rawDocumentData: DocumentData;
  /** 검사 대상 문서 데이터 (정규화 완료) */
  documentData: DocumentData;
  /** 레이아웃이 완료된 문서 엔진 */
  documentEngine: DocumentEngine;
  /** 활성 프로파일 설정 */
  profile: PreflightProfileConfig;
  /** 활성 수치 임계값 (`profile.thresholds` + 호출자 오버라이드 병합본) */
  thresholds: PreflightThresholds;
  /** 등록된 폰트 패밀리명 집합 (`FontLoader` + `EditorResourceRegistry` 병합) */
  registeredFontFamilies: ReadonlySet<string>;
  /** 등록된 CMYK 색상 맵 (`documentData.colors` + 호스트 색상 병합) */
  registeredColors: CMYKColorSet;
  /** 로드 실패한 이미지 URL 집합 */
  failedImageUrls: ReadonlySet<string>;
  /** 명명 스타일 이름 → 정의 사전 인덱스 (`documentData.styles` 기준, 규칙 간 중복 조립 제거) */
  stylesByName: ReadonlyMap<string, NamedStyleDefinition>;
  /** 스레드 스토리의 각 텍스트 프레임 id → 소유 스토리 사전 인덱스 (규칙 간 중복 조립 제거) */
  storyByTextFrameId: ReadonlyMap<string, StoryData>;
  /** 문서 내 전체 페이지 컨텍스트 배열 (문서 배열 순서) */
  pages: readonly PreflightPageEntry[];
  /** 문서 내 전체 프레임 엔트리 배열 (중첩 프레임·표 셀 프레임·마스터 투영 프레임 포함) */
  frames: readonly PreflightFrameEntry[];
};

/** 플러그형 프리플라이트 규칙 정의 인터페이스 */
export type PreflightRuleDefinition = {
  /** 규칙 고유 ID */
  id: PreflightRuleId;
  /** 규칙 카테고리 */
  category: PreflightRuleCategory;
  /** 규칙 이름 (UI 표시용) */
  title: string;
  /** 규칙 설명 */
  description: string;
  /** 기본 심각도 */
  defaultSeverity: PreflightSeverity;
  /** 이 규칙이 기본 활성화되는 프로파일 목록 */
  profiles: readonly PreflightProfileId[];
  /** 규칙 평가 순수 함수 — 조건 위반 시 PreflightIssue 배열 반환 */
  evaluate: (ctx: PreflightEvaluationContext) => PreflightIssue[];
};

/** 프리플라이트 실행 옵션 */
export type RunPreflightOptions = {
  /** 사용할 프로파일 ID (기본값: `'dtp'`) */
  profileId?: PreflightProfileId;
  /** 임계값 부분 오버라이드 */
  thresholds?: Partial<PreflightThresholds>;
  /** 커스텀 규칙 목록 (미지정 시 `DEFAULT_PREFLIGHT_RULES` 28종 사용) */
  rules?: readonly PreflightRuleDefinition[];
  /** 기본 규칙에 추가로 합류시킬 규칙 목록 */
  additionalRules?: readonly PreflightRuleDefinition[];
  /** 강제 비활성화할 규칙 ID 목록 */
  disabledRuleIds?: Iterable<PreflightRuleId>;
  /** 강제 활성화할 규칙 ID 목록 (프로파일 기본값 무시) */
  enabledRuleIds?: Iterable<PreflightRuleId>;
  /** 라이브 에디터의 `LayoutDocumentElement.engine` (제공 시 재구축 비용 절감) */
  liveDocumentEngine?: DocumentEngine | null;
  /** 등록된 폰트 패밀리 목록 */
  registeredFontFamilies?: Iterable<string>;
  /** 등록된 CMYK 색상 맵 */
  registeredColors?: CMYKColorSet;
  /** 로드 실패한 이미지 URL 목록 */
  failedImageUrls?: Iterable<string>;
};

/** 프리플라이트 실행 결과 리포트 */
export type PreflightReport = {
  /** 실행된 프로파일 ID */
  profileId: PreflightProfileId;
  /** 실행 시각 (epoch ms) */
  timestamp: number;
  /** 실행된 규칙 수 */
  evaluatedRuleCount: number;
  /** 전체 검출 이슈 목록 (심각도 error → warning → info, 페이지 번호 오름차순 정렬) */
  issues: PreflightIssue[];
  /** 심각도별 집계 카운트 */
  counts: {
    error: number;
    warning: number;
    info: number;
    total: number;
  };
  /** 오류가 0건이면 true */
  passed: boolean;
};

/** 글자 쿼드 P-공간 좌표 요약 (규칙 공용 헬퍼 타입) */
export type CharacterBoxMm = {
  char: string;
  sRect: AbsRect;
  pAabb: AbsRect;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  fontSizeMm: number;
  fontWeight: number;
  fontStyle: string;
  colorName: string;
};
