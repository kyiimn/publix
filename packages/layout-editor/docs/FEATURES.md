# @publix/layout-editor — 피처 구성 (Feature Configuration)

패키지는 신문편집(`layout-ui`)과 추후 DTP 앱이 공유한다. 멀티 페이지·걸침프레임(cross-page span)·재단 여백(bleed)·마스터 페이지·눈금자/가이드·정렬/분배·인앱 스타일/색상·직선 도구·목록·찾기/바꾸기·데이터 병합 등 DTP성 기능을 호스트가 `features` prop으로 on/off 한다. **미전달 시 `DEFAULT_FEATURES`로 현행 동작을 유지한다** — 프로파일 적용은 각 호스트의 명시적 결정이다.

---

## 1. 인터페이스 — `src/components/features/features.ts`

```ts
/** 호스트 앱이 on/off 하는 편집기 피처 그룹. 미지정 필드는 기본값과 병합된다. */
export type LayoutEditorFeatures = {
  /** 멀티 페이지 문서: 'page' 사이드바 패널, 면 추가/제거/순서변경/면번호 UI. */
  pages?: boolean;
  /** 걸침 프레임(cross-page span): 관련 UI + 엔진 crossPageSpan 플래그. */
  crossPageSpan?: boolean;
  /** 재단 여백(bleed) 편집 UI — 면설정/면추가 다이얼로그 bleed 섹션·미리보기 밴드. */
  bleed?: boolean;
  /** 마스터 페이지(Parent Page) 및 동적 텍스트 변수 토큰 UI. */
  masterPages?: boolean;
  /** 드로잉 기본 position. `true`면 그냥 그리면 절대(mm)·Ctrl+그리면 정적, `false`면 그냥 정적(컬럼)·Ctrl+그리면 절대. 저장된 메타데이터가 없을 때의 호스트 기본값. */
  absoluteInsertDefault?: boolean;
  /** 눈금자·사용자 가이드선·스마트 가이드 UI 및 스냅 기능. */
  rulersAndGuides?: boolean;
  /** 객체 다중 정렬·균등 분배 UI (리본·컨텍스트 메뉴). */
  alignAndDistribute?: boolean;
  /** 인앱 명명 스타일(문단/문자) 및 CMYK 색상 스와치 편집·Clear Overrides·Redefine Style UI ([`STYLE_AND_COLOR_EDITING.md`](./STYLE_AND_COLOR_EDITING.md)). */
  styleAndColorEditing?: boolean;
  /** 독립 직선(Line) 도구 (단축키 L, 선/화살표 속성 UI). */
  lineTool?: boolean;
  /** 글머리 기호·번호 매기기(다단계 계층형 목록) 문단 UI 및 목록 정의 관리. */
  lists?: boolean;
  /** 문서 전체 찾기/바꾸기(Ctrl/Cmd+F) 다이얼로그·리본 진입점·단축키. */
  findReplace?: boolean;
  /** 표 행 높이 자동 확장(At Least) 및 다중 페이지 표 분할 UI. `true`면 새 표 생성 시 모든 행이 `heightMode: 'at-least'`(자동 확장) 기본. */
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
};

/** 신문편집 프로파일 — DTP성 기능(페이지·걸침·bleed·마스터·가이드·정렬·스타일/색상·직선·목록·찾기/바꾸기) OFF, 드로잉은 정적 기본. */
export const NEWSPAPER_PROFILE: LayoutEditorFeatures = { pages: false, crossPageSpan: false, bleed: false, masterPages: false, absoluteInsertDefault: false, rulersAndGuides: false, alignAndDistribute: false, styleAndColorEditing: false, lineTool: false, lists: false, findReplace: false, tableAutoGrowAndSplit: false, toc: false, footnotes: false, index: false, crossReferences: false, dataMerge: false };

/** DTP 프로파일 — 전체 기능 ON, 드로잉은 절대 기본. */
export const DTP_PROFILE: LayoutEditorFeatures = { pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: true, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: true };

/** 기본값 — 현행 동작 유지(데이터 병합 OFF, 드로잉 정적 기본). 호스트가 프로파일을 명시 전달할 때까지의 하위호환 기본값. */
export const DEFAULT_FEATURES: LayoutEditorFeatures = { pages: true, crossPageSpan: true, bleed: true, masterPages: true, absoluteInsertDefault: false, rulersAndGuides: true, alignAndDistribute: true, styleAndColorEditing: true, lineTool: true, lists: true, findReplace: true, tableAutoGrowAndSplit: true, toc: true, footnotes: true, index: true, crossReferences: true, dataMerge: false };

/** 수신 features를 기본값과 병합해 확정 피처 집합을 만든다 — 유일한 병합 지점. */
export const resolveFeatures = (features?: LayoutEditorFeatures): Required<LayoutEditorFeatures> => ({
  ...DEFAULT_FEATURES,
  ...features,
});
```

프로파일 3종 요약: `NEWSPAPER_PROFILE`(DTP성 기능 OFF·정적 기본) / `DTP_PROFILE`(전체 ON·절대 기본) / `DEFAULT_FEATURES`(데이터 병합 OFF·정적 기본 — 미전달 시 하위호환 기본). `dataMerge`는 신문과 기본값에서 `false`, DTP에서 `true`다.

- `LayoutEditorProps.features?: LayoutEditorFeatures` — `LayoutEditor`가 `resolveFeatures(features)`를 **1회만 호출**해 결과를 `FeaturesProvider`로 하부 트리에 공급한다.
- 하부 컴포넌트는 `useEditorFeatures(): Required<LayoutEditorFeatures>`(`features-context.tsx`)로 읽는다. Provider 밖 소비 시 throw하지 않고 기본값을 반환한다.
- 부분 지정은 **지정된 필드만 오버라이드**한다: `resolveFeatures({ pages: false })` → `pages: false`만 바뀌고 나머지 필드는 `DEFAULT_FEATURES` 값을 따른다.

## 2. 엔진 플래그 연결

`layout-element` 엔진은 `crossPageSpan` 피처 플래그를 지원한다(기본 OFF). `LayoutEditor`가 문서 적용 시 `el.crossPageSpan = features.crossPageSpan === true`로 연결하며, 걸침 UI 중 엔진 플래그를 이미 읽는 부분(`showCrossPage`류)은 자동으로 따라온다. **엔진 플래그 연결은 `crossPageSpan`뿐**이다 — 나머지 게이팅은 진입점 비노출로 국소화한다.

## 3. 게이팅 포인트

| 피처 | 게이팅 포인트 | 동작 |
| --- | --- | --- |
| `pages` | 사이드바 `'page'` 등록 탭·패널 | `features.pages === false`면 렌더에서 제외. 복원된 `sidebarTab === 'page'`가 없으면 기본 탭 폴백 ([`PANEL_REGISTRY.md`](./PANEL_REGISTRY.md) §3) |
| `pages` | 면 추가·제거·순서변경·면번호 진입 UI(리본/컨텍스트 메뉴 버튼) | 해당 상태를 여는 **버튼/메뉴 아이템**만 비노출(다이얼로그 컴포넌트는 잔류) |
| `crossPageSpan` | 걸침 생성/편집 진입 UI(컨텍스트 메뉴·리본) | 엔진 플래그를 안 읽는 진입 UI만 개별 게이팅 |
| `bleed` | 면설정/면추가 다이얼로그 bleed 섹션 | `features.bleed === false`면 섹션 비노출. **데이터는 게이트하지 않는다** — 이미 기록된 bleed의 렌더·가이드·인쇄는 그대로 동작 |
| `masterPages` | 마스터 리본 탭·마스터 페이지/동적 변수 진입 UI | `features.masterPages === false`면 진입점 비노출. 이미 정의된 마스터·변수 데이터의 렌더·인쇄는 유지 |
| `absoluteInsertDefault` | 드로잉 기본 position 결정 | 진입점 비노출이 아니라 **기본값** — 저장된 메타데이터가 없을 때 `true`면 절대(mm)·`false`면 정적(컬럼) 기본. 저장된 값이 있으면 그 값이 우선 |
| `rulersAndGuides` | 눈금자·사용자 가이드선·스마트 가이드 UI 및 스냅 | `features.rulersAndGuides === false`면 눈금자/가이드/스냅 진입점 비노출. 이미 기록된 가이드 데이터의 렌더는 유지 |
| `alignAndDistribute` | 리본/컨텍스트 메뉴 정렬·분배 진입점 | `features.alignAndDistribute === false`면 진입점 비노출. 엔진 정렬/분배 API·기존 배치 데이터는 유지 ([`ENGINE.md`](../../layout-element/docs/ENGINE.md) §21) |
| `styleAndColorEditing` | 리본 문단/문자 스타일 관리·Clear Overrides·Redefine Style·색상 관리 진입점 및 인앱 다이얼로그 | `features.styleAndColorEditing === false`면 진입점 전부 비노출(운영 CTS 리본 UI 동일 유지). 호스트는 개발 모드(`import.meta.env.DEV`)에서만 활성화 |
| `lists` | 문단 영역 목록 컨트롤(글머리/번호 토글·목록 유형·계층·시작 번호·레벨 증감·마커 정렬/간격·`listName`) 및 목록 정의 관리 진입점 | `features.lists === false`면 목록 관련 UI 비노출(신문 CTS 격리). 이미 기록된 `listStyle` 데이터의 렌더·인쇄는 유지 |
| `lineTool` | 좌측 도구바 `선 그리기(L)` 버튼 및 `L` 단축키 | `features.lineTool === false`면 도구바 버튼과 `L` 단축키 비노출(기존 `NEWSPAPER_PROFILE` CTS UI 격리). 이미 존재하는 `shape: 'line'` 프레임의 선택·리본·다이얼로그 편집과 인쇄는 유지 |
| `toc` | 목차 다이얼로그(`TocDialog`)·TOC 스타일 관리(`TocStyleManagerDialog`)·Place Gun 배치·`toc.generate`/`toc.update`/`toc.setStyle`/`toc.deleteStyle` op | `features.toc === false`이면 다이얼로그·리본 진입점 비노출 |
| `footnotes` | 각주·미주 삽입/옵션 다이얼로그·변환·`footnote.*`/`endnote.*` op | `features.footnotes === false`이면 다이얼로그·리본 진입점 비노출 |
| `index` | 색인 패널(`IndexPane`)·마커/생성 다이얼로그·`index.*` op | `features.index === false`이면 사이드바 '색인' 패널·다이얼로그 비노출 |
| `crossReferences` | 상호 참조 패널(`CrossReferencesPane`)·삽입/형식 다이얼로그·`xref.*` op | `features.crossReferences === false`이면 사이드바 '상호 참조' 패널·다이얼로그 비노출 |
| `dataMerge` | '데이터' 리본 탭(`DataMergeRibbonGroup`)·`DataMergePanel`(필드 삽입·미리보기·병합) ·`MergeDialog`·`DataMergeOptionsDialog`·`OversetReportDialog` | `features.dataMerge === false`이면 '데이터' 리본 탭·리본 그룹·다이얼로그·패널 전부 비노출. 기본 OFF, DTP 프로파일 ON |
| `findReplace` | `Ctrl/Cmd+F` 단축키·홈 리본 '찾기/바꾸기' 버튼·다이얼로그 | `features.findReplace === false`(또는 뷰어 모드)이면 단축키·리본 진입점·다이얼로그 전부 비노출. 게이팅은 `findReplaceEnabled = resolveFeatures().findReplace && !isViewer` 단일 조건으로 묶여 단축키(`onOpenFindReplace`)·리본(`onFindReplace`)·다이얼로그 렌더가 함께 꺼진다 |
| `tableAutoGrowAndSplit` | 표 리본의 자동 확장(`At Least`)·최소/최대 높이·반복 머리글/바닥글·유지/분할시작·표 자동 분할 버튼 + 새 표 생성 기본값(`resolveEditState` → `insertMode.tableHeightMode`) | `features.tableAutoGrowAndSplit === false`이면 표 리본의 DTP 자동 확장·분할 컨트롤만 비노출(생성 기본값도 고정 유지). `true`면 새 표 생성 시 모든 행이 `heightMode: 'at-least'` 기본(인디자인 "최소/At Least" 기본값과 동일). 행 삽입(에이전트 세션 `row.insert` 포함)은 삽입 지점 인접 템플릿 행의 `heightMode`·`maxHeight`를 상속해 표가 균일하게 유지된다 — 엔진 UI 경로(`TableStructureEditor._cloneRow`)와 동일하며 상속은 플래그와 무관. 엔진(`heightMode`, `tableStories`) 데이터 해석은 항상 유지되므로 기록된 `at-least` 행은 플래그와 무관하게 확장한다 |

**전수 원칙**: 기능 OFF는 "진입점 비노출"로 충분하다(내부 함수·다이얼로그 코드는 잔류).
단 `bleed`는 **엔진 플래그가 아니라 문서 데이터**다(`crossPageSpan`과 다름) — OFF는 편집
진입점 비노출만 담당하고, 데이터·렌더·인쇄를 숨기거나 소거하지 않는다.

## 4. 게이팅 구현 규칙

1. 게이팅은 **조건부 렌더링**로만 구현한다 — CSS 숨김(`hidden`·`display:none`·클래스 토글)·`aria-hidden` 처리 금지.
2. 판정값은 `useEditorFeatures()` **컨텍스트에서만** 읽는다 — 컴포넌트가 자기 기본값을 재정의하거나 별도 prop으로 흘리지 않는다(단일 소스).
3. 게이팅 분기는 진입 UI의 렌더 지점에 둔다 — 기존 컴포넌트의 props·상태 구조를 바꾸지 않는다.

## 5. 확장 절차

새 피처 그룹이 필요하면:

1. `LayoutEditorFeatures`에 필드를 추가하고 `DEFAULT_FEATURES`·프로파일(`NEWSPAPER_PROFILE`/`DTP_PROFILE`)을 갱신한다.
2. 위 게이팅 포인트 표에 진입 UI를 추가한다.
3. `resolveFeatures` 병합은 자동 — 게이팅은 진입점 렌더에 조건부 분기로만.

확장은 이 인터페이스를 통해서만 한다 (엔진 플래그 연결이 필요한 경우 §2 규칙 준수).

## 6. 적용 현황

- 패키지 기본값: **데이터 병합 OFF** — 기존 피처의 기본값은 그대로 유지.
- `apps/cts/layout` 지면 편집기는 `dataMerge: true`를 명시적으로 켠다(호스트 계약 — [`HOST_INTEGRATION.md`](./HOST_INTEGRATION.md) §12).
- **`layout-ui`에 `NEWSPAPER_PROFILE`을 실제 전달하는 것은 제품 동작 변경**이므로 별도 사용자 승인 후 적용한다 (적용 시 신문 화면에서 면 관리·걸침 진입점 비노출 수동 확인 필요).
- 추후 DTP 앱은 `features={DTP_PROFILE}`(또는 부분 지정)을 전달한다.

## 7. 품질 게이트 테스트

| 파일 | 케이스 |
| --- | --- |
| `src/components/features/features.test.ts` | `resolveFeatures()` 기본값 · 부분 지정 오버라이드 · 프로파일 2종 |
| `src/components/features/features-context.test.tsx` | Provider 공급 값 전달 · Provider 밖 소비 시 `DEFAULT_FEATURES` 반환 |
| `src/components/ribbon/data-merge-ribbon-group.test.tsx` | `dataMerge` OFF 시 리본 그룹 미렌더 · 필드 삽입 게이트(`isTextEditing`·`noteFocused`) · `@` 이미지 필드·빈 필드명 제외 · 로컬 CSV 로드·수동 구분자·읽기 실패 · 레코드 내비게이션·번호 클램프 · 호스트 `onSelectDataSource` |
| `src/components/data-merge/data-merge-context.test.tsx` | 미리보기 주입·해제 · 인덱스 클램프(NaN 포함) · `EditManager` 교체 시 재주입 |
| `src/components/data-merge/data-merge-dialogs.test.tsx` | 병합 범위(전체/단일/범위, 뒤집힌 범위 교환) · 병합 실패 메시지 표시 · 배치 옵션 확정(빈 입력·`tileColumns` 자동) · 오버셋 리포트 표시 |
| `src/components/data-merge-editor-integration.test.tsx` | 실제 `LayoutEditor`: CSV 로드 → 미리보기 치환·복원 → 병합 제출 → 호스트 `onMergeOutput`·`onReportOverset` 전달, 템플릿 보존 |
