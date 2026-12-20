/**
 * 호스트 앱이 on/off 하는 편집기 피처 그룹.
 * 미지정 필드는 false로 간주하지 않고, 병합 결과에 따라 기본 프로파일을 따른다.
 */
export type LayoutEditorFeatures = {
  /** 멀티 페이지 문서: 'page' 사이드바 패널, 면 추가/제거/순서변경/면번호 UI. */
  pages?: boolean;
  /** 걸침 프레임(cross-page span): 관련 UI + 엔진 crossPageSpan 플래그. */
  crossPageSpan?: boolean;
  /** 재단 여백(bleed) 편집 UI — 면설정/면추가 다이얼로그 bleed 섹션·미리보기 밴드. */
  bleed?: boolean;
  /** 마스터 페이지(Parent Page) 및 동적 텍스트 변수 토큰 UI */
  masterPages?: boolean;
  /**
   * 드로잉 기본 position. `true`면 그냥 그리면 절대(mm)·Ctrl+그리면 정적,
   * `false`면 그냥 정적(컬럼)·Ctrl+그리면 절대. 저장된 메타데이터가 없을 때의 호스트 기본값.
   */
  absoluteInsertDefault?: boolean;
  /** 눈금자, 사용자 가이드선, 스마트 가이드 UI 및 스냅 기능 */
  rulersAndGuides?: boolean;
  /** 객체 다중 정렬·균등 분배 UI (리본·컨텍스트 메뉴) */
  alignAndDistribute?: boolean;
  /** 인앱 명명 스타일(문단/문자) 및 CMYK 색상 스와치 편집·Clear Overrides·Redefine Style UI */
  styleAndColorEditing?: boolean;
  /** 독립 직선(Line) 도구 (단축키 L, 선/화살표 속성 UI) */
  lineTool?: boolean;
  /** 글머리 기호 및 번호 매기기(다단계 계층형 목록) UI */
  lists?: boolean;
  /** 문서 전체 찾기/바꾸기(Ctrl/Cmd+F) 다이얼로그·리본 진입점·단축키. */
  findReplace?: boolean;
  /** 표 행 높이 자동 확장(At Least) 및 다중 페이지 표 분할 UI. */
  tableAutoGrowAndSplit?: boolean;
  /** 자동 목차(TOC) 생성·스타일 편집 UI */
  toc?: boolean;
  /** 각주·미주(Footnotes/Endnotes) 삽입·옵션·상호 변환 UI */
  footnotes?: boolean;
  /** 색인(Index) 패널·마커 삽입·색인 생성 UI */
  index?: boolean;
  /** 상호 참조(Cross-Reference) 패널·삽입·갱신·형식 편집 UI */
  crossReferences?: boolean;
  /** 인쇄용 데이터 병합(Data Merge) 기능. */
  dataMerge?: boolean;
  /** 북(Book) 패널 UI — DTP 프로파일 전용. */
  book?: boolean;
};

/** 신문편집 프로파일 — DTP용 페이지·걸침·bleed·마스터 기능 OFF, 드로잉은 정적 기본. */
export const NEWSPAPER_PROFILE: LayoutEditorFeatures = { pages: false, crossPageSpan: false, bleed: false, masterPages: false, absoluteInsertDefault: false, rulersAndGuides: false, alignAndDistribute: false, styleAndColorEditing: false, lineTool: false, lists: false, findReplace: false, tableAutoGrowAndSplit: false, toc: false, footnotes: false, index: false, crossReferences: false, dataMerge: false, book: false };

/** DTP 프로파일 — 전체 기능 ON, 드로잉은 절대 기본. */
export const DTP_PROFILE: LayoutEditorFeatures = { pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: true, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: true, book: true };

/** 기본값 — 현행 동작 유지(데이터 병합 OFF, 드로잉 정적 기본). 호스트가 프로파일을 명시 전달할 때까지의 하위호환 기본값이다. */
export const DEFAULT_FEATURES: LayoutEditorFeatures = { pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false, book: false };

/**
 * 수신 features를 기본값과 병합해 확정 피처 집합을 만든다 — 유일한 병합 지점.
 *
 * @param features - 호스트가 전달한 피처 지정. `undefined`면 전부 기본값.
 * @returns 모든 피처가 확정된 값 (부분 지정은 지정된 필드만 오버라이드)
 * @throws 없음
 *
 * @example
 * resolveFeatures();                      // { pages: true, crossPageSpan: true }
 * resolveFeatures({ pages: false });       // { pages: false, crossPageSpan: true }
 * resolveFeatures(NEWSPAPER_PROFILE);     // { pages: false, crossPageSpan: false }
 */
export const resolveFeatures = (features?: LayoutEditorFeatures): Required<LayoutEditorFeatures> => ({
  ...DEFAULT_FEATURES,
  ...features,
} as Required<LayoutEditorFeatures>);
