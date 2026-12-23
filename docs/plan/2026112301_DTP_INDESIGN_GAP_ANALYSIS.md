# `layout-element` DTP 확장 갭 분석 — Adobe InDesign 기준 웹서비스 MVP 요건

> **작성일:** 2026-11-23 · **최종 갱신:** 2026-12-20
> **대상 범위:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `apps/pdf-gen`  
> **목적:** CTS(신문 제작) 기반 레이아웃 엔진을 범용 **DTP 웹서비스**로 오픈하기 위해, Adobe InDesign을 기준으로 현재 확보된 역량과 아직 부족한 MVP·후속 기능을 항목별로 정밀 비교·정리한다.

---

## 목차

1. [요약 및 잔여 갭 매트릭스](#1-요약-및-잔여-갭-매트릭스)
2. [현재 `layout-element` 및 편집 생태계가 확보한 DTP 기반](#2-현재-layout-element-및-편집-생태계가-확보한-dtp-기반)
3. [MVP 오픈 필수 추가 기능 (P0)](#3-mvp-오픈-필수-추가-기능-p0)
   - [3.1 폰트 패밀리 다중 웨이트/스타일 파일 매핑 (합성 Bold/Italic 탈피)](#31-폰트-패밀리-다중-웨이트스타일-파일-매핑-합성-bolditalic-탈피) — 미착수 (weight 우선 · italic 후순위)
   - [3.2 웹 RGB PDF·PNG/JPG 내보내기 · 인앱 PDF 프리뷰](#32-웹-rgb-pdfpngjpg-내보내기--인앱-pdf-프리뷰) — P2
4. [오픈 직후 / 완성도 확보를 위한 준필수 기능 (P1)](#4-오픈-직후--완성도-확보를-위한-준필수-기능-p1)
   - [4.1 표(Table) 행 높이 자동 확장 및 다중 페이지 표 분할](#41-표table-행-높이-자동-확장-및-다중-페이지-표-분할)
   - [4.2 일반 페이지 복제 및 문서 템플릿 체계](#42-일반-페이지-복제-및-문서-템플릿-체계)
5. [중장기 고도화 영역 (P2 — MVP 이후)](#5-중장기-고도화-영역-p2--mvp-이후)
6. [CTS → DTP 전환 시 아키텍처·계약 주의사항](#6-cts--dtp-전환-시-아키텍처계약-주의사항)

---

## 1. 요약 및 잔여 갭 매트릭스

`layout-element`는 신문 조판(CTS)에서 출발했으나, **브라우저와 Node.js 양쪽에서 동일한 mm 좌표를 산출하는 순수 조판 엔진**([ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md)) 위에 **마스터(Parent) 페이지·동적 텍스트 변수·인디자인 표준 안쪽/바깥쪽 여백·도련 대칭 동기화**([MASTER_PAGE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/MASTER_PAGE.md)), **문단(`\n` 블록)별 스타일·문자 스타일**, **픽셀 윤곽 텍스트 회피**, **다중 페이지 텍스트 스레딩**, **스프레드/도련/걸침 프레임**, **모서리 둥글기(`borderRadius`)·다중 객체 정렬/분배·눈금자/가이드선/스마트 스냅**, **CMYK PDF 출력 및 재단선/도련선**([render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts))까지 폭넓은 DTP 기반을 갖추고 있다. 또한 `@publix/layout-editor`는 [FEATURES.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/FEATURES.md)의 `NEWSPAPER_PROFILE`과 `DTP_PROFILE` 분기 구조 아래 규격/마스터/페이지 편집 UI, 인앱 명명 스타일·CMYK 스와치 편집, 29규칙 Preflight 검수 패널을 제공한다.

반면 **CTS 특유의 전제**(패밀리당 단일 폰트 파일, 사각형 프레임 위주, 어드민 중심 자산 관리 등)에서 비롯된 일부 공백은 아직 남아 있다. 아래 표는 Adobe InDesign 대비 **현재 진행 현황 및 잔여 보완 기능**을 우선순위별로 요약한다(이미 확보된 영역의 상세는 [§2](#2-현재-layout-element-및-편집-생태계가-확보한-dtp-기반) 참조).

| 영역 | Adobe InDesign 표준 | 현재 `layout-element` / 생태계 | 잔여 보완 | 우선순위 |
| :--- | :--- | :--- | :--- | :---: |
| **문자/폰트** | 패밀리 내 실체 TTF/OTF(Regular/Bold/Italic) 매핑 | 문자 스타일·인라인 스타일은 지원, 폰트는 패밀리당 단일 TTF + 합성(faux) | `(family, weight)`별 실체 폰트 매핑 (weight 우선, italic 후순위) | **P0** |
| **도형/프레임** | 사각형·타원·다각형·선·둥근 모서리·패스 | **사각형 프레임 + 모서리 둥글기(`borderRadius`)·원/타원(`ellipse`)·독립 직선(`line`) DOM/PDF 완료** | 다각형(Polygon) | **P0 완료** |
| **배치/정렬** | 눈금자, 가이드선, 스마트 스냅, 다중 정렬/분배 | **다중 객체 정렬/분배, 눈금자·사용자 가이드선·스마트 가이드 스냅 완료** | — | **P0 완료** |
| **색상/스타일** | 문서 내 스타일 생성/재정의/초기화, 자유 스와치(CMYK/RGB) | **인앱 명명 스타일 CRUD·Clear/Redefine 및 CMYK 스와치 관리(`document-wins`) 완료** | 없음 — 명명 스와치 모델 유지 (스와치 생성 시 RGB/HEX 입력은 P1 선택) | **P0 완료** |
| **출력/검수** | 재단선 PDF, 웹 PDF/PNG, 실시간 미리보기, Preflight | **인쇄 재단선/도련선(`MediaBox`/`BleedBox`/`TrimBox`) PDF, 29규칙 Preflight 패널, 미리보기 모드(`W` 토글) 완료** | 웹 RGB PDF·PNG/JPG 내보내기·인앱 PDF 프리뷰(P2) | **P0 (부분 완료)** |
| **시각 효과** | 객체 불투명도, 이미지 반전/개별 회전, 드롭 섀도우 | **객체 전체 `opacity`(DOM/PDF) + 이미지 좌우·상하 반전·개별 회전 완료** | — | **P1 완료** |
| **생산성** | 찾기/바꾸기, 글머리 기호/번호, 다단 구분선, 템플릿 | **찾기/바꾸기, 목록(Bullets/Numbering·정의 목록·다음 스타일), 다단 구분선(Column Rule) 완료** + Place Gun, Lockup, Frame Tree, 마스터 복제 | 일반 페이지 복제·템플릿 | **P1 (부분 완료)** |
| **표(Table)** | 자동 행 높이 확장, 페이지 넘어가는 다중 면 표 | **행 높이 자동 확장(`heightMode: 'at-least'`), 다중 페이지 표 분할(`TableStoryEngine`, `headerRowCount`/`footerRowCount` 반복, `keepWithNext`) 엔진·DOM·PDF·Preflight 완료** | — | **P1 완료** |
| **고급 출판** | 각주, 목차/색인, 베지어 펜, 패스 위 텍스트, GREP, 별색 | **각주·미주(Footnote/Endnote) + 자동 목차(TOC)·색인(Index)·상호 참조(Cross-reference) + 북 스코프(Include Book Documents)·각주/미주 북 연속 확장 완료**(2026-12-20) | 베지어 펜, 패스 위 텍스트, GREP, 별색 | **P2 (일부 완료)** |

---

## 2. 현재 `layout-element` 및 편집 생태계가 확보한 DTP 기반

InDesign 관점에서 보았을 때, 일반적인 웹 디자인 툴(SVG/HTML 캔버스 기반)이 가장 어려워하는 출판 코어 영역 대부분은 이미 엔진과 편집기에 구현되어 있다. 아래 **1~5**는 핵심 조판 엔진·편집 생태계 기반이며, **6~15**는 본 갭 분석에서 도출되어 이후 **구현 완료**된 기능들이다.

1. **문서·스프레드·페이지·여백·도련 기하 모델** ([document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts), [page.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/page.type.ts), [spread-facing.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/engine/spread-facing.ts))
   - `DocumentData.pages` 다중 페이지, `spreadPages` 및 페이지 번호 홀짝(홀수=우/recto, 짝수=좌/verso) 단일 소스 기반 펼침면(Spread) 레이아웃 — `pageStart` 필드는 폐기(deprecated, 미판독·round-trip 보존), 마스터 투영은 `slotMode: 'positional'`(`docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md`)
   - `PageData.pageNumber`의 `auto`(미저장, `resolvePageEffectiveNumbers()`로 산출) / `explicit`(고정 번호 및 gap 생성) 공존 모델 ([PAGE_MANAGEMENT.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/PAGE_MANAGEMENT.md))
   - 면 단위 재단 여백(`bleedTop/Right/Bottom/Left`)과 출력 모드(`outputMode: 'pages' | 'spreads'`, 면 간 bleed 거터·접힘 변 클램프·미리보기 포함)
   - **인디자인 표준 `안쪽/바깥쪽` 여백·도련 및 대칭 동기화**: `spreadPages === 1`은 좌/우, `spreadPages >= 2`는 안쪽/바깥쪽으로 자동 전환(1:1 무손실 매핑)되며, 페이지 삽입·삭제·재정렬·면번호 변경·`spreadPages`/`slotMode` 전환 시 `syncDocumentSpreadMargins()`가 왼면/오른면 대칭과 `marginOverridden` 로컬 보호를 자동 유지
   - 편집 영역 여백 점선 가이드(`MARGIN_GUIDE_BORDER`) 및 페이지별 도련 trim/bleed 가이드(`visibleGuide` 연동, `@media print` 비출력)
   - 대용량 문서 대응용 스프레드 단위 가상화 마운트(`parked` 페이지) 및 이미지 픽셀 해제(`PageEngine.releaseImagePixels()`)

2. **마스터(Parent) 페이지 및 동적 텍스트 변수 체계** ([MASTER_PAGE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/MASTER_PAGE.md), [master-ops.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/engine/master-ops.ts))
   - `DocumentData.masters[]` 기반 단면·2면·3면·4면 이상 다면 마스터, `basedOnMasterId` 다단계 마스터 상속, `defaultMasterId`, `underlay`/`overlay` 스태킹 레이어, 런타임 `_masterProjected` 투영(오버랩 단방향 회피 및 `printPostData` 3그룹 정렬 패리티 보장)
   - `PageData.sectionName` 전방 상속(`resolvePageEffectiveSections`) 및 동적 텍스트 변수 토큰(`pageNumber`, `pageCount`, `sectionName`)의 엔진 치환·원자적 커서/삭제(`run-map.ts`, `EditManager.insertTextVariable`)
   - 마스터 프레임 3단계 생명주기(Projected → Overridden → Detached): `allowMasterOverride` 개별 잠금 보호, 일괄 잠금 해제(`overrideAllMasterFramesOnPage`), 영구 분리(`detachMasterFrameOnPage`), 내용·스레드 유지 레이아웃 재적용(`reapplyMasterPreservingContent`)
   - 슬롯별 Primary Text/Image Flow(`primaryFlow`) 지정, 빈 페이지/투영 프레임 Place Gun 클릭 시 자동 Override 및 스레드 체인 연결(`connectPrimaryTextFlow`)

3. **프레임 계층·회전·걸침·묶음** ([frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/frame.type.ts), [ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md))
   - `static`(컬럼·라인 그리드 기반)과 `absolute`(mm 절대 좌표) 이중 배치 모드
   - 프레임 회전(`rotation`, 중심 기준 아핀 변환 `absTransform`/`absTransformS` 및 중첩 공전)
   - 다중 면 걸침 프레임(`CrossPageDescriptor`: 회전 프레임 포함 스프레드 내 여러 면에 걸친 프레임 배치·회피·인쇄 및 크로스페이지 드래그 오버랩)
   - 프레임 묶음(`LockupData`: 동일 부모·동일 배치 모드 직계 프레임의 z-슬래브 및 크로스페이지 포함 일괄 이동/정렬)
   - 편집 잠금(`lock`) 및 비파괴 표시/숨김(`visible: false` — 트리 유지 + 인쇄/오버랩/스레딩 소비 게이트)

4. **고정밀 한글·영문 조판 및 문단·문자 스타일 모델** ([TEXT_ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/TEXT_ENGINE.md), [paragraph-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/paragraph-style.type.ts), [text-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/text-style.type.ts), [text-frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/text-frame.type.ts))
   - `opentype.js` 글리프 `advanceWidth` 기반 mm 줄바꿈 (DOM `scrollWidth` 의존 없음 → 브라우저/Node PDF 100% 패리티)
   - **문단(`\n` 블록)별 스타일 분리(`ParagraphBlockStyle`, `paragraphs[]`)**: 단일 프레임·스토리 안에서 문단 블록마다 별도 명명 스타일(`styleName`)과 문단/글자 속성 오버라이드를 적용하고, 스레딩 경계에서도 손실 없이 feed-forward
   - **문단 기하 확장**: `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`(들여쓰기·내어쓰기 mm 단위) 지원
   - **문자 스타일(`type: 'character'`, `TextInlineData.characterStyleName`)**: 인라인 런 단위 명명 문자 스타일 참조 및 상속 해석
   - 다단 텍스트 프레임(`TextFrameData.column`, `gap`), 수평/수직 정렬(`textAlign`, `verticalAlign`), 스레딩(`StoryData`, `StoryEngine`, `ThreadLinkController`, 자동 체인 분할), 이미지 알파 윤곽 텍스트 회피(`textWrapMode: 'contour' | 'bounding-box' | 'none'`)
   - 조판 규칙: 한글 행두/행말 금칙문자, 걸침표(`hangingPunctuation` — 표준/강제/행두), 영문·숫자 어절 줄바꿈(`wordWrap`), 행간 모드(`lineGapMode`: `'ratio' | 'fixed' | 'fixed-min'`), 좌우 밀기 탭(`\t`), 명명 스타일 상속(`NamedStyleDefinition.basedOn` + `styleName`, [NAMED_STYLE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/NAMED_STYLE.md))

5. **이미지·표·편집기 UI·에이전트·인쇄 파이프라인** ([image.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/image.type.ts), [table.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/table.type.ts), [layout-op.schema.ts](file:///home/kyiimn/Projects/publix/packages/dto/src/agent/layout-op.schema.ts), [render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts))
   - 이미지 `objectFit`(`cover`/`contain`/`fill`/`none`) + 프레임 내 직접 팬/크롭(`ImageEditController`) + DPI 메타데이터
   - 테이블 엣지 공유 보더(`TableBorders.h/v`), `colspan`/`rowspan`, 셀 배경·투명도·대각선(`diagonals`), 셀 내부 재귀 프레임
   - `@publix/layout-editor`의 전용 마스터 리본 탭, 문서/페이지/마스터 규격 다이얼로그 분리, `PagePane` 3단 구조, 선언형 도구 카탈로그 기반 MCP/WebMCP 에이전트 명령(`applyLayoutOps`)
   - Node.js `PageEngine`/`DocumentEngine` 기반 CMYK `printPostData` 추출 및 `pdf-lib` 벡터·CMYK PDF 생성(재단선·도련선 마크 및 `MediaBox`/`BleedBox`/`TrimBox` 표준 박스 분리 포함)

6. **기본 도형: 원/타원(`shape: 'ellipse'`) · 독립 직선(`shape: 'line'`)** (2026-12-01)
   - **원/타원**: 프레임 배경·테두리·이미지 클리핑·내부 텍스트 인셋·외부 오버랩 회피가 모두 타원 경계를 따름 (`border-radius: 50%` / PDF 4-arc cubic Bézier 타원 패스)
   - **독립 직선**: 시작점/끝점(프레임 폭 + 회전각), 선 두께(mm), 선 색상(CMYK), 선 스타일(`solid`/`dotted`/`dashed`), 화살표/선 끝 처리, 삽입 모드(`InsertController`)에 `line`·`ellipse` 추가
   - 상세 계약: [`ENGINE.md`](../../packages/layout-element/docs/ENGINE.md) §22(타원)·§23(직선). 다각형(Polygon)만 후속 스코프.

7. **모서리 둥글기 (`FrameData.borderRadius`)** (2026-11-27)
   - `borderRadius?: FrameBorderRadius` (`number | { tl?/tr?/br?/bl? }`, mm 단위, 네 모서리가 모두 `0`/`undefined`이면 직렬화 시 키 생략)
   - DOM `border-radius`(자식 이미지/배경 클리핑) 및 `packages/imaging`([rounded-rect-path.ts](file:///home/kyiimn/Projects/publix/packages/imaging/src/pdf/rounded-rect-path.ts), `draw-background.ts`, `draw-border.ts`)·`apps/pdf-gen`([render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts), `overlay-image.ts`) 패리티
   - 프레임 스타일 다이얼로그(`frame-style-dialog.tsx`)·리본(`frame-ribbon-group.tsx`) 4모서리 일괄·개별 반경 입력 및 `@publix/dto`(`layout-op.schema.ts`) 에이전트 명령 연동

8. **객체 정렬·균등 분배** (2026-11-29)
   - 엔진 `alignFrames`/`distributeFrames` + 에이전트 ops(`frame.align`/`frame.distribute`): 단일 선택 시 페이지/여백 기준, 다중 선택 시 바운딩 박스 기준(좌/수평가운데/우/상/수직가운데/하) 정렬 및 균등 분배(중심/간격), 회전 프레임 AABB 처리, lockup 단위 이동
   - 리본(`align-ribbon-group.tsx`, 10종 아이콘)·컨텍스트 메뉴(`use-editor-context-menu.ts`), `LayoutEditorFeatures.alignAndDistribute` 피처 게이팅

9. **스마트 가이드 · 사용자 가이드선 · 눈금자** (2026-11-26)
   - 통합 스냅 엔진(`snap-engine.ts`/`snap-context.ts`): 절대 모드 이동·8방향 리사이즈(회전 프레임 포함)·절대 그리기·가이드선 드래그 시 사용자 가이드선·비숨김 형제 프레임·페이지/여백 중앙선 스냅 및 Shadow DOM SVG 스마트 가이드 오버레이
   - `PageData.guides?: PageGuide[]`(`id`, `axis`, `offsetMm`, `locked?`, omit-when-empty), 캔버스 mm 눈금자(`canvas-ruler.tsx`), 눈금자 드래그 생성·이동·잠금·삭제(`use-guide-interaction.ts`), `LayoutEditorFeatures.rulersAndGuides` 피처 게이팅 — 스펙: [RULER_GUIDES_SMART_SNAP.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/RULER_GUIDES_SMART_SNAP.md)

10. **인앱 명명 스타일 · CMYK 색상 편집** (2026-11-30)
    - **명명 스타일 관리(`NamedStyleDialog`)**: `document-wins` 조건부 시드(문서 내 정의 우선), 3단 `TextStylePanel`, 문단/문자 스타일 생성·복제·수정·삭제, **Clear Overrides**·**Redefine Style**, `LayoutEditorFeatures.styleAndColorEditing` 게이팅
    - **CMYK 색상 관리(`CmykSwatchDialog`)**: 스테이징(적용 → 저장) 흐름, CMYK `0~100%` ↔ `0~255` 변환, `CmykColorPicker` 채널 슬라이더, 다중 이름 변경 시 문서 내 색상 참조(`renamedColors[]`) 일괄 치환 — 스펙: [STYLE_AND_COLOR_EDITING.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/STYLE_AND_COLOR_EDITING.md)
    - **범위 제외(2026-12-01)**: 자유 인라인 RGB/HEX 입력·로컬 자산 업로드는 제외(명명 스와치 모델 유지, 자산은 DAM/CMS 소유). 스와치 생성 시 RGB/HEX 입력은 P1 선택.

11. **인쇄 재단선/도련선 · Preflight · 미리보기 모드** (2026-11-29 / 12-02)
    - **재단선/도련선**: `OutputInfo.enableCropMarks`/`enableBleedMarks`(DB/DTO/API/UI), Registration Color(`CMYK 1 1 1 1 K`) 드로잉, `MediaBox`/`BleedBox`/`TrimBox` 분리, `BleedBox` 클리핑, `pages`/`spreads`(내부 접힘 경계 포함) 마크
    - **Preflight**: 플러그형 29규칙 엔진(`src/lib/preflight/`) + 3대 프로파일(`newspaper`/`dtp`/`web`), `PreflightPane` 자동 실행(3s 디바운스)·수동 재실행·심각도/카테고리 필터·프레임 정밀 내비게이션 — 스펙: [PREFLIGHT.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/PREFLIGHT.md)
    - **미리보기 모드(`W` 단축키)**: `showPlaceholderBorders`/`showRulers`/`showThreadConnectors`를 단일 "미리보기" 상태로 묶고 토글 + 이전 표시 상태 복원([preview-mode.test.tsx](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/components/toolbar/preview-mode.test.tsx), [use-editor-keyboard.ts](file:///home/kyiimn/Projects/publix/packages/layout-editor/src/hooks/use-editor-keyboard.ts))

12. **객체 전체 투명도 · 이미지 반전/개별 회전** (2026-12-02 / 12-06)
    - **객체 전체 투명도(`FrameData.opacity?: number`, `0~1`, omit-when-one)**: 프레임 배경·테두리·내부 텍스트·이미지·표·자식 프레임 전체에 곱연산, DOM `opacity` + `apps/pdf-gen` ExtGState `/ca`/`/CA`([opacity-gs.ts](file:///home/kyiimn/Projects/publix/packages/imaging/src/pdf/opacity-gs.ts)) 패리티
    - **이미지 반전·개별 회전(`ImageData.flipX`/`flipY`·`rotation`)**: 프레임 `FrameData.rotation`과 독립된 이미지 콘텐츠 회전, 리본(`image-style-ribbon-group.tsx`)·이미지 스타일 다이얼로그(`image-style-dialog.tsx`)·`apps/pdf-gen`([image-to-pdf-snippet.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/lib/image-to-pdf-snippet.ts), [overlay-image.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/lib/overlay-image.ts))·오버랩 엔진까지 반영

13. **글머리 기호 · 번호 매기기 (목록)** (2026-12-03)
    - **목록 스타일(`ParagraphStyle.listStyle`)**: `bullet`/`decimal` 타입·계층(`level`)·시작값(`startAt`)·마커 정렬/색상/굵기·들여쓰기/간격, `Ctrl/Cmd+[`·`]` 들여쓰기 조절, `features.lists` 게이팅(NEWSPAPER_PROFILE 비노출), pdf-gen `listStyle` PDF 패리티 테스트
    - **명명 목록 정의(`DefineLists`) + 다음 스타일(`nextStyle`)**: 목록 정의 관리 다이얼로그(`define-lists-dialog.tsx`), 문단 스타일 `nextStyle` 연쇄 적용(`다음 스타일과 함께 적용`), Preflight dangling `nextStyle` 참조 규칙

14. **다단 구분선 · 수직 균등 배치** (2026-12-02)
    - **다단 구분선(`TextFrameData.columnRule`)**: 단 사이 세로 구분선 두께/색상/스타일, `packages/imaging`([draw-column-rules.ts](file:///home/kyiimn/Projects/publix/packages/imaging/src/pdf/draw-column-rules.ts)) PDF 패리티, 단 설정 다이얼로그(`column-setting-dialog.tsx`) on/off·좌우 배치
    - **수직 균등 배치(`VerticalAlign: 'justify'`)**: 문단 블록을 프레임 높이에 균등 분배(기존 `'top' | 'center' | 'bottom'` 유지)

15. **찾기/바꾸기 (Find & Replace)** (2026-12-06)
    - **엔진 프리미티브(`src/edit/find-replace.ts`, 순수·DOM-free)**: `findTextMatchesInContent`(content 단위 매치 — 변수 런 교차·`wholeWord` CJK 경계 제외), `replaceTextInRange`(delete→insert + `spliceParagraphBlocks` 순수 치환), `collectDocumentTextMatches`(페이지→프레임→오프셋 결정적 순회, 스레드 스토리는 1회 검색 후 `threadtextFrameCoverageFromEngine` 커버리지 귀속), `buildTextHighlightItems`(`getSelectionRects` 기반 하이라이트 rect). 오프셋 공간은 `TextFrameEngine.textContent` 평문(변수 해석·스레드=스토리 절대)으로 선택·커버리지와 동일
    - **휘발성 하이라이트 오버레이**: `LayoutPageElement.textHighlights` setter가 페이지-로컬 SVG(`[data-text-highlights]`, `Z_INDEX_TEXT_HIGHLIGHT=99985`, `pointer-events:none`)로 렌더하며 `extractData`·직렬화에 진입하지 않음. 회전 rect는 `transformMmRectCorners`로 S→P 코너 변환, `kind:'spell'`은 철자교정 확장 슬롯
    - **편집기(`@publix/layout-editor`)**: `find-replace-session.ts`(콘텐츠 타깃 그룹핑 — 스레드=storyId·단일=frameId, 역방향 순수 합성, 그룹당 1 커밋·1 Undo, 커밋 후 재검색), `use-find-replace.ts`(250ms 라이브 검색·다음/이전·진행 앵커 치환·모두 바꾸기), `FindReplaceDialog`(`Ctrl/Cmd+F`), `findReplace` 피처 플래그. 검색 옵션: 대소문자 구분·전체 단어
    - 계약·검증: `EDITING_TEXT.md` §16, `API.md` "찾기/바꾸기 API", `FEATURES.md`. 검증 `find-replace.test.ts`·`find-replace-document.test.ts`·`mm-rect-transform.test.ts`·`find-replace-session.test.ts`·`use-find-replace.test.ts`

16. **데이터 병합 (Data Merge — 엔진 코어)** (2026-12-15)
    - **토큰 · 라이브 미리보기 (`master-resolver.ts`, `document-engine.ts`)**: `TextVariableKind`에 `'dataField'` 추가, `TextInlineData.dataFieldName` 보존(`AtomicInlineTokenFields`·`RunEntry`·`TextFrameEngine`·`endnote-sync.ts` 통합), `PageVariableContext.dataRecord` 및 `DocumentEngine.dataRecordContext`를 통한 라이브 미리보기 치환(마스터 편집 뷰 제외, 미지정 시 `«필드명»` 유지)
    - **일괄 병합 (`src/engine/data-merge.ts`, 순수·DOM-free)**: `resolveRecordContent`·`removeBlankLines`(원본 필드 블록 기준 빈 줄 제거 및 `TextFrameData.paragraphs`·`StoryData.paragraphs` 인덱스 재정렬), `mergeDocumentData` (`recordsPerPage: 'single'` 다중 페이지 템플릿 복제, `recordsPerPage: number` + `tileColumns`/`tileSpacing` 라벨 타일링, 마스터 슬롯 `underlay`/`overlay` 베이킹 및 `overriddenMasterFrameIds`/`detachedMasterFrameIds` 억제, `cloneFrameDataWithNewIds` ID 리매핑 기반 `StoryData` 복제·스레드 연결 유지)
    - **오버셋 리포트 (`src/engine/overset-report.ts`)**: `detectOversetText(doc, fontLoader, colorRegistry, ppm?)`로 병합 후 실제 조판 기준 넘침 프레임 및 라인 수 집계
    - **편집기 UI (`@publix/layout-editor` 리본 진입)**: '데이터' 리본 탭(`DataMergeRibbonGroup` — 로컬 CSV/서버 소스 선택, 텍스트 필드 삽입, 미리보기·레코드 내비게이션, 병합·배치·오버셋 다이얼로그, `features.dataMerge` 기본 OFF). 편집 레이어 브리지는 `EditManager.insertDataField`·`setDataRecordContext`를 쓰고, 병합 출력은 호스트 `onMergeOutput`으로 전달한다. 계약은 `packages/layout-editor/docs/HOST_INTEGRATION.md` §12, `@Photo` 이미지 필드와 Export To PDF 연동은 여전히 범위 외다.
    - 계약·검증: `MASTER_PAGE.md` §3.4 · `HOST_INTEGRATION.md` §12 · `FEATURES.md`. 검증 `data-merge.type.test.ts`·`master-resolver.test.ts`·`document-engine.test.ts`·`data-merge.test.ts`·`data-field-edit.test.ts`(엔진), `parse-csv.test.ts`·`data-merge-*.test.tsx`·`data-merge-editor-integration.test.tsx`(편집기)

---

## 3. MVP 오픈 필수 추가 기능 (P0)

범용 DTP 웹서비스 오픈을 위해 도출된 P0 영역 중 **도형(§2.6)·모서리 둥글기(§2.7)·정렬/분배(§2.8)·가이드/눈금자(§2.9)·스타일/색상 편집(§2.10)·인쇄/검수/미리보기 핵심(§2.11)**은 구현 완료되어 [§2](#2-현재-layout-element-및-편집-생태계가-확보한-dtp-기반)로 이동했다. 남은 P0는 **§3.1 폰트 웨이트 매칭**(미착수)과 **§3.2 웹 내보내기/PDF 프리뷰**(P2 잔여)뿐이다.

### 3.1 폰트 패밀리 다중 웨이트/스타일 파일 매핑 (합성 Bold/Italic 탈피)

> **우선순위 결정 (2026-12-01)**: CJK 중심 DTP에서 실제 이탤릭 사용이 드물고 합성 italic의 품질 저하가 상대적으로 경미하므로, **weight(굵기) 매칭을 P0**로 우선하고 **italic 매칭은 P1 이후**로 미룬다. 단, 글자 폭 측정(`_charWidthMm`)이 Regular 메트릭 기준인 구조상 실체 weight 폰트 로드 시 해당 weight의 메트릭도 함께 반영해야 줄바꿈·PDF 패리티가 성립한다(실체 파일만 로드하고 메트릭을 누락하면 화면/줄바꿈/출력이 어긋난다).

* **InDesign 기준 동작**
  - `Noto Sans KR` 폰트를 선택하고 굵기 `700(Bold)`이나 `300(Light)`, `Italic`을 선택하면 해당 굵기/기울임 전용의 **실제 TTF/OTF 파일**을 로드해 렌더링·줄바꿈·PDF 임베드한다.
* **현재 `layout-element` 및 `pdf-gen` 상태**
  - [font.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/font.type.ts#L4-L7) 주석에 명시되어 있듯 **패밀리당 단일 TTF 파일만 등록**하며, `fontWeight`/`fontStyle`은 렌더러가 **합성(faux) bold/italic**으로 처리한다.
  - [render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts#L63-L77)에서도 PDF 출력 시 `fontWeight > 400`은 stroke 두께(`SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT`)로, `italic`은 14도 전단 행렬(`SYNTHETIC_ITALIC_SKEW_DEGREES`)로 흉내 낸다.
* **DTP 웹서비스에서의 한계**
  - `TextFrameEngine`의 글자 폭 측정(`_charWidthMm`)이 단일 Regular 폰트 메트릭 기준으로 계산되므로 실제 Bold/Thin 서체의 글자 폭 차이를 반영하지 못하며, 인쇄 품질의 출판물(특히 영문 Italic이나 명조/고딕 다중 웨이트)에서 합성 Bold/Italic은 인쇄 사고 또는 심각한 심미성 저하로 이어진다.
* **MVP 최소 요구 스펙** (1차 = weight, 2차 = italic)
  1. `Font` 타입 확장: `(family, weight?, style?)` 복합 키 지원 (미지정 시 기존 단일 파일로 폴백하여 하위 호환 100% 유지) — 1차로 `weight` 키만, 2차로 `style` 키 확장
  2. `FontLoader` / `FontLoaderEngineImpl` / `TextFrameEngine`: 문단·런의 `(fontFamily, fontWeight, fontStyle)`에 가장 가까운 등록 폰트 메트릭을 조회하고, 매칭 파일이 존재할 때만 실체 폰트로 렌더링(없으면 기존 faux 폴백)
  3. `apps/pdf-gen`: `FontCache` 키를 `family` 단일 키에서 `family:weight:style`로 확장해 실체 폰트 존재 시 합성 stroke/skew 생략

---

### 3.2 웹 RGB PDF·PNG/JPG 내보내기 · 인앱 PDF 프리뷰

> **상태:** **미착수 (P2)** — 인쇄 재단선/도련선·Preflight·미리보기 모드는 [§2.11](#2-현재-layout-element-및-편집-생태계가-확보한-dtp-기반)로 이동 완료.

* **InDesign 기준 동작**
  - 인쇄소 접수용 **고해상도 CMYK PDF**뿐만 아니라, 클라이언트 검수·웹 공유용 **경량 RGB PDF**, **PNG/JPG 이미지**로도 내보낸다.
* **잔여 상태 및 한계 (2026-12-06 재평가)**
  - **웹 RGB PDF / PNG·JPG 내보내기는 아키텍처 제약으로 P2**: `apps/pdf-gen`은 CLI 폴링 루프([src/app.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/app.ts)의 `press|pdf|tiff|proof` 브랜치)이지 HTTP 서버가 아니고, `generateDocumentPdf({ companyUid, pageData })`가 `loadFonts()`/`loadColors()`로 리소스를 **DB에서** 로드한다. 내보내기 엔드포인트 신설 + 리소스 로딩 탈결합(인라인 주입)이 선행되어야 한다.
  - **인앱 PDF 프리뷰는 현재 구성에서 불가(P2+)**: `layout-editor`는 순수 UI 패키지(HOST_INTEGRATION 계약)로 백엔드를 직접 호출하지 않는다. 프리뷰 엔드포인트·리소스 인라인 주입·호스트 브리지 3가지를 새로 설계해야 하므로 MVP 범위에서 배제한다.
* **잔여 요구 스펙 (우선순위 재조정)**
  1. **웹 RGB PDF / PNG·JPG 내보내기(P2)**: 내보내기 엔드포인트 + `generateDocumentPdf` 리소스 인라인 주입 탈결합 후 지원
  2. **인앱 PDF 프리뷰 모달(P2+)**: 프리뷰 엔드포인트 신설 (검수 워크플로 확정 후)

---

## 4. 오픈 직후 / 완성도 확보를 위한 준필수 기능 (P1)

MVP 오픈 시점에는 워크어라운드로 넘길 수 있으나, 실제 디자이너·편집자가 1주일 이상 실무를 돌리면 즉시 요구하게 되는 기능들이다. 6개 영역 중 **객체 투명도/이미지 반전(§2.12)·목록(§2.13)·다단 구분선/수직 균등(§2.14)·찾기/바꾸기(§2.15)** 4개는 구현 완료되어 [§2](#2-현재-layout-element-및-편집-생태계가-확보한-dtp-기반)로 이동했고, 아래 **§4.2** 1개만 잔여로 남아 있다.

### 4.1 표(Table) 행 높이 자동 확장 및 다중 페이지 표 분할 (완료)
* **구현 완료 (2026-12-07)**: `TableRowData`(`heightMode: 'at-least' | 'exact'`, `maxHeight`, `keepWithNext`, `breakBefore`), `TableData`(`rowSizing`, `headerRowCount`, `footerRowCount`), `DocumentData.tableStories`(`TableStoryEngine`, `TableBorderStore.sliceByRowIndices`), `TextFrameEngine.measureContentHeightMm()`, `table-overset` Preflight 규칙 및 `row.setOptions`/`table.setOptions`/`table.thread`/`table.split` 에이전트 ops 구현 완료. 상세 계획: [`TABLE_AUTO_GROW_AND_SPLIT_IMPLEMENTATION_PLAN.md`](./TABLE_AUTO_GROW_AND_SPLIT_IMPLEMENTATION_PLAN.md).

### 4.2 일반 페이지 복제 및 문서 템플릿 체계
* **현재 상태**: 마스터 복제(`duplicateMasterPage`)는 지원하나, 여러 프레임이 놓인 일반 페이지를 그대로 복제하는 기능이나 DTP 용도별 시작 템플릿(A4 카탈로그, B5 책자, 3단 리플렛, 명함, 포스터)을 고르는 흐름은 호스트 앱 구현 영역으로 남아 있다.
* **필요 스펙**: 일반 페이지 복제(`duplicatePage` — 내부 프레임 ID 재발급, 마스터 override/detach 상태 정리 및 스레드 분리 규칙 포함) 및 템플릿 갤러리 데이터 계약.

---

## 5. 중장기 고도화 영역 (P2 — MVP 이후)

InDesign의 전문 출판·인쇄 엔터프라이즈 기능으로, 초기 웹서비스 오픈 이후 고객군(단행본 출판사, 고급 그래픽 디자이너, 대형 인쇄소)에 따라 순차 도입한다.

1. **긴 문서 출판 기능 — ✅ 구현 완료(2026-12-20):** 자동 목차(TOC) 생성, 각주/미주(Footnotes/Endnotes), 색인(Index), 상호 참조(Cross-reference) — 단일 문서 + 북 스코프(`Include Book Documents`)·각주/미주 북 연속(`continueAcrossBook`, 제품 확장)·북 전역 번호(`resolveBookNumbering`) 포함. 상세는 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §7.
2. **벡터·타이포그래피 고급 기능**: 베지어 펜 툴(자유 패스), 패스 위 텍스트(Type on a Path), 다국어 하이프네이션(Hyphenation), 광학 커닝(Optical Kerning), 합자(Ligatures)/OpenType 기능, 앵커드 오브젝트(글줄 안에 끼워 넣는 인라인 이미지/프레임), Drop Cap(첫 글자 장식)
3. **고급 컬러·이펙트·인쇄**: 별색(Spot Color / Pantone), 녹아웃/오버프린트(Overprint), 그라데이션 채우기, 블렌드 모드(Multiply 등), 드롭 섀도우/페더(Feather), **패키지 내보내기 — ✅ 구현 완료(2026-12-20, DTP `BOOK_PACKAGE` zip: `.pubxbook` 매니페스트 + 챕터 + 폰트/에셋 중복 제거 + `Instructions.txt`, 선택 서브셋 지원)**, GREP 정규식 스타일

---

## 6. CTS → DTP 전환 시 아키텍처·계약 주의사항

`layout-element`는 기존 신문 호스트(`apps/cts/layout`)와 동일 코어를 공유하므로, 위 잔여 기능을 추가할 때 다음 기존 계약을 깨뜨리지 않도록 설계해야 한다.

1. **직렬화 Byte-Identity 및 `omit-when-*` 규약 준수**
   - [ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md), [MASTER_PAGE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/MASTER_PAGE.md), [document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts)의 선례(`rotation: 0` 생략, `visible: true` 생략, `lock: false` 생략, `bleed: 0` 생략, `styles: []` 생략, `masters: []` 생략, `marginOverridden` false 생략)를 그대로 따라, 도입된 필드(`borderRadius`, `opacity`, `guides`, `columnRule`, `listStyle` 등)를 쓰지 않은 기존 CTS 문서는 직렬화·렌더·인쇄 결과가 한 바이트도 변하지 않게 유지해야 한다.
2. **엔진-우선 & DOM-Node 패리티 유지**
   - 브라우저 DOM/Canvas 계산에만 의존하는 기능(예: CSS `border-radius`만 넣고 `printPostData`를 누락)을 금지한다. 모든 신규 좌표·변수 치환·클리핑·도형 기하는 `packages/layout-element/src/engine/` 순수 계층을 단일 소스로 삼아 `apps/pdf-gen` 출력과 100% 일치시켜야 한다.
3. **호스트 피처 게이팅 확장 (`@publix/layout-editor`)**
   - [FEATURES.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/FEATURES.md)의 `LayoutEditorFeatures`에 DTP 전용 기능(스와치/스타일 편집기, 도형 삽입, Preflight 등)을 프로파일 플래그로 추가하고 `NEWSPAPER_PROFILE`에서는 비노출하여 기존 CTS 사용자 UX에 영향을 주지 않도록 격리한다.
4. **패키지 수정 승인 절차 준수**
   - `packages/layout-element/`는 다수 앱이 공유하는 핵심 엔진이므로 실제 구현 착수 전 항목별 스펙 확정 및 패키지 변경 승인이 필요하다.
