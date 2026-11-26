# `layout-element` DTP 확장 갭 분석 — Adobe InDesign 기준 웹서비스 MVP 요건

> **작성일:** 2026-11-23  
> **대상 범위:** `packages/layout-element`, `packages/layout-editor`, `apps/pdf-gen`  
> **목적:** CTS(신문 제작) 기반 레이아웃 엔진을 범용 **DTP 웹서비스**로 오픈하기 위해, Adobe InDesign을 기준으로 현재 역량과 부족한 기능을 항목별로 정밀 비교·정리한다.

---

## 목차

1. [요약 및 전체 비교 매트릭스](#1-요약-및-전체-비교-매트릭스)
2. [현재 `layout-element`가 이미 확보한 DTP 기반](#2-현재-layout-element가-이미-확보한-dtp-기반)
3. [MVP 오픈 필수 추가 기능 (P0)](#3-mvp-오픈-필수-추가-기능-p0)
   - [3.1 마스터 페이지(Parent Page) 및 동적 페이지 번호 토큰](#31-마스터-페이지parent-page-및-동적-페이지-번호-토큰)
   - [3.2 문단(`\n` 블록) 단위 스타일 분리 및 문단 간격/내어쓰기](#32-문단n-블록-단위-스타일-분리-및-문단-간격내어쓰기)
   - [3.3 기본 도형(직선·원/타원) 및 모서리 둥글기(Corner Radius)](#33-기본-도형직선원타원-및-모서리-둥글기corner-radius)
   - [3.4 객체 정렬·균등 분배, 스마트 가이드 및 사용자 가이드선/눈금자](#34-객체-정렬균등-분배-스마트-가이드-및-사용자-가이드선눈금자)
   - [3.5 인앱 스타일·색상 편집 및 자유로운 CMYK/RGB·자산 업로드](#35-인앱-스타일색상-편집-및-자유로운-cmykrgb자산-업로드)
   - [3.6 폰트 패밀리 다중 웨이트/스타일 파일 매핑 (합성 Bold/Italic 탈피)](#36-폰트-패밀리-다중-웨이트스타일-파일-매핑-합성-bolditalic-탈피)
   - [3.7 인쇄 재단선(Crop Marks)·웹용 내보내기·실시간 미리보기·Preflight](#37-인쇄-재단선crop-marks웹용-내보내기실시간-미리보기preflight)
4. [오픈 직후 / 완성도 확보를 위한 준필수 기능 (P1)](#4-오픈-직후--완성도-확보를-위한-준필수-기능-p1)
   - [4.1 객체 전체 투명도(Opacity) 및 이미지 반전/개별 회전](#41-객체-전체-투명도opacity-및-이미지-반전개별-회전)
   - [4.2 찾기/바꾸기(Find & Replace)](#42-찾기바꾸기find--replace)
   - [4.3 글머리 기호 및 번호 매기기(Bullets & Numbering)](#43-글머리-기호-및-번호-매기기bullets--numbering)
   - [4.4 다단 구분선(Column Rule) 및 프레임 내 텍스트 인셋/수직 균등 배치](#44-다단-구분선column-rule-및-프레임-내-텍스트-인셋수직-균등-배치)
   - [4.5 표(Table) 행 높이 자동 확장 및 다중 페이지 표 분할](#45-표table-행-높이-자동-확장-및-다중-페이지-표-분할)
   - [4.6 페이지/스프레드 간 프레임 복제·이동 및 문서 템플릿 체계](#46-페이지스프레드-간-프레임-복제이동-및-문서-템플릿-체계)
5. [중장기 고도화 영역 (P2 — MVP 이후)](#5-중장기-고도화-영역-p2--mvp-이후)
6. [CTS → DTP 전환 시 아키텍처·계약 주의사항](#6-cts--dtp-전환-시-아키텍처계약-주의사항)

---

## 1. 요약 및 전체 비교 매트릭스

`layout-element`는 신문 조판(CTS)을 위해 개발되었으나, 이미 **브라우저와 Node.js 양쪽에서 동일한 mm 좌표를 산출하는 순수 조판 엔진**([ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md)), **픽셀 윤곽 텍스트 회피**, **다중 페이지 텍스트 스레딩**, **스프레드/도련/걸침 프레임**, **CMYK PDF 출력**([render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts))까지 보유하고 있다. 또한 `@publix/layout-editor`는 [FEATURES.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/FEATURES.md)를 통해 `NEWSPAPER_PROFILE`과 `DTP_PROFILE` 분기 구조까지 준비해 두었다.

반면 **CTS 특유의 전제**(단일 면 위주, 중앙 DB/어드민이 스타일·색상·폰트 소유, 그리드 스냅 중심, 프레임당 단일 문단 스타일)에서 비롯된 공백이 존재한다. 아래 표는 Adobe InDesign 대비 현재 상태와 MVP 오픈 시 보완이 필요한 핵심 지점을 요약한다.

| 영역 | Adobe InDesign 표준 | 현재 `layout-element` / 생태계 | MVP 필수 보완 | 우선순위 |
| :--- | :--- | :--- | :--- | :---: |
| **페이지 구조** | 마스터(Parent) 페이지, 자동 쪽번호 변수, 섹션 번호 | `DocumentData.masters[]`(다단계 상속·좌/우 슬롯) + `PageData.masterId`/`sectionName` + 동적 변수(`pageNumber`/`pageCount`/`sectionName`) + 인디자인 표준 안쪽/바깥쪽 여백·도련 대칭 동기화 **구현 완료** ([MASTER_PAGE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/MASTER_PAGE.md)) | — | **완료** |
| **문단 모델** | 1 프레임 내 문단별 스타일, 앞/뒤 간격, 내어쓰기 | `TextFrameData.paragraphs[]`(`\n` 블록별 `styleName`/`paragraphStyle`) + `spaceBefore/After` + `left/right/firstLineIndent` **구현 완료** | — | **완료** |
| **문자/폰트** | 패밀리 내 실체 TTF/OTF(Regular/Bold/Italic), 문자 스타일 | 문자 스타일(`type: 'character'`, `TextInlineData.characterStyleName`) **구현 완료**, 폰트는 패밀리당 단일 TTF + 합성(faux) | `(family, weight, style)`별 실체 폰트 매핑 | **P0** |
| **도형/프레임** | 사각형·타원·다각형·선·둥근 모서리·패스 | 사각형 프레임(회전 가능)만 지원 | 모서리 둥글기(`borderRadius`), 직선(`line`), 원/타원(`ellipse`) | **P0** |
| **배치/정렬** | 눈금자, 가이드선, 스마트 스냅, 다중 정렬/분배 | 부모 컬럼/라인 그리드 스냅만 지원 | 다중 객체 정렬/분배, 형제·중심선 스마트 스냅, 가이드선/눈금자 | **P0** |
| **색상/스타일** | 문서 내 스타일 생성/재정의/초기화, 자유 스와치(CMYK/RGB) | DB 어드민 편집 전제, `ColorRegistry` 등록 키만 허용 | 인앱 스타일 CRUD·Clear/Redefine, 직접 CMYK/HEX 피커, 자산 업로드 | **P0** |
| **출력/검수** | 재단선 PDF, 웹 PDF/PNG, 실시간 미리보기, Preflight | CMYK PDF(도련/스프레드), 실시간 미리보기 미착수 | 재단선(Crop Marks), 웹용 PDF/PNG, 미리보기, Preflight 경고 | **P0** |
| **시각 효과** | 객체 불투명도, 이미지 반전/개별 회전, 드롭 섀도우 | `backgroundOpacity`(배경 전용), `objectFit`·팬/크롭 | 객체 전체 `opacity`, 이미지 개별 회전/좌우·상하 반전 | **P1** |
| **생산성** | 찾기/바꾸기, 글머리 기호/번호, 다단 구분선, 템플릿 | Place Gun, Lockup, Frame Tree | 찾기/바꾸기, 목록(Bullets/Numbering), 다단 구분선, 템플릿 | **P1** |
| **표(Table)** | 자동 행 높이 확장, 페이지 넘어가는 다중 면 표 | 고정 행 높이(`TableRowData.height`), 면 공유 보더·병합·대각선 | 내용 기반 행 높이 자동 확장, 다중 페이지 표 분할 | **P1** |
| **고급 출판** | 각주, 목차/색인, 베지어 펜, 패스 위 텍스트, GREP, 별색 | 미지원 | MVP 이후 단계적 확장 | **P2** |

---

## 2. 현재 `layout-element`가 이미 확보한 DTP 기반

InDesign 관점에서 보았을 때, 일반적인 웹 디자인 툴(SVG/HTML 캔버스 기반)이 가장 어려워하는 아래 영역들은 이미 엔진에 완성도 높게 구현되어 있다.

1. **문서·스프레드·페이지 기하 모델** ([document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts), [page.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/page.type.ts))
   - `DocumentData.pages` 다중 페이지, `spreadPages` 및 `pageStart: 'left' | 'right'`(recto/verso 시작) 기반 펼침면(Spread) 레이아웃
   - `PageData.pageNumber`의 `auto`(미저장, `resolvePageEffectiveNumbers()`로 산출) / `explicit`(고정 번호 및 gap 생성) 공존 모델 ([PAGE_MANAGEMENT.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/PAGE_MANAGEMENT.md))
   - 면 단위 재단 여백(`bleedTop/Right/Bottom/Left`)과 출력 모드(`outputMode: 'pages' | 'spreads'`)
   - 대용량 문서 대응용 스프레드 단위 가상화 마운트(`parked` 페이지) 및 이미지 픽셀 해제(`PageEngine.releaseImagePixels()`)
2. **프레임 계층·회전·걸침·묶음** ([frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/frame.type.ts), [ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md))
   - `static`(컬럼·라인 그리드 기반)과 `absolute`(mm 절대 좌표) 이중 배치 모드
   - 프레임 회전(`rotation`, 중심 기준 아핀 변환 `absTransform`/`absTransformS` 및 중첩 공전)
   - 다중 면 걸침 프레임(`CrossPageDescriptor`: 스프레드 내 여러 면에 걸친 프레임 배치·회피·인쇄)
   - 프레임 묶음(`LockupData`: 동일 부모·동일 배치 모드 직계 프레임의 z-슬래브 및 일괄 이동/정렬)
   - 편집 잠금(`lock`) 및 비파괴 표시/숨김(`visible: false` — 트리 유지 + 인쇄/오버랩/스레딩 소비 게이트)
3. **고정밀 한글·영문 조판 엔진** ([TEXT_ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/TEXT_ENGINE.md), [paragraph-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/paragraph-style.type.ts), [text-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/text-style.type.ts))
   - `opentype.js` 글리프 `advanceWidth` 기반 mm 줄바꿈 (DOM `scrollWidth` 의존 없음 → 브라우저/Node PDF 100% 패리티)
   - 다단 텍스트 프레임(`TextFrameData.column`, `gap`), 수평/수직 정렬(`textAlign`, `verticalAlign`)
   - 텍스트 스레딩(`DocumentData.stories`, `StoryData`, `StoryEngine`, `ThreadLinkController`): 페이지 경계를 넘는 연속 텍스트 흐름
   - 오버랩 텍스트 회피(`textWrapMode: 'contour' | 'bounding-box' | 'none'`, `textWrapOffset`): 이미지 알파 픽셀 윤곽 추종 포함
   - 조판 규칙: 한글 행두/행말 금칙문자(`line-break.ts`), 걸침표(`hangingPunctuation` — 표준/강제/행두), 영문·숫자 어절 줄바꿈(`wordWrap`), 행간 모드(`lineGapMode`: `'ratio' | 'fixed' | 'fixed-min'`), 좌우 밀기 탭(`\t`)
   - 인라인 런(`TextInlineStyle`): 글꼴/크기/굵기/기울임/색상/자간(`letterSpacing`)/장평(`widthRatio`)/어간(`spaceRatio`)/밑줄/취소선/외곽선
   - 명명 스타일 상속(`NamedStyleDefinition.basedOn` + 프레임 `styleName` 참조 + 로컬 오버라이드, [NAMED_STYLE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/NAMED_STYLE.md))
4. **이미지·표·인쇄 파이프라인** ([image.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/image.type.ts), [table.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/table.type.ts), [render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts))
   - 이미지 `objectFit`(`cover`/`contain`/`fill`/`none`) + 프레임 내 직접 팬/크롭(`ImageEditController`) + DPI 메타데이터
   - 테이블 엣지 공유 보더(`TableBorders.h/v`), `colspan`/`rowspan`, 셀 배경·투명도·대각선(`diagonals`), 셀 내부 재귀 프레임
   - Node.js `PageEngine`/`DocumentEngine` 기반 CMYK `printPostData` 추출 및 `pdf-lib` 벡터·CMYK PDF 생성

---

## 3. MVP 오픈 필수 추가 기능 (P0)

### 3.1 마스터 페이지(Parent Page) 및 동적 페이지 번호 토큰

> **구현 상태 (2026-11-24 ~ 2026-11-26):** **구현 완료** — `packages/layout-element` · `packages/layout-editor` · `packages/dto` · `apps/pdf-gen` 전반 (Wave 1/2 마스터 페이지 + 인디자인 표준 안쪽/바깥쪽 여백·도련 대칭 동기화) 반영 완료. 최종 통합 스펙은 [MASTER_PAGE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/MASTER_PAGE.md) 참고.

* **InDesign 기준 동작**
  - 문서당 하나 이상의 마스터(Parent) 페이지(`A-마스터`, `B-마스터` 등)를 정의하고, 마주보는 펼침면(좌/우 마스터) 기준으로 머리글·바닥글·페이지 번호 프레임·공통 배경 장식·컬럼/여백 가이드를 배치한다.
  - 일반 페이지는 특정 마스터를 상속하며, 마스터를 수정하면 연결된 모든 페이지에 즉시 전파된다. 필요 시 특정 페이지에서 마스터 항목을 잠금 해제(Override)하거나 마스터 없음(`[없음]`)으로 지정한다.
  - 텍스트 프레임 내 `Current Page Number` 특수 문자를 삽입하면 해당 페이지의 실제 페이지 번호로 자동 치환된다.
* **현재 `layout-element` 상태**
  - `DocumentData.pages`는 평면 배열(`PageData[]`)이며, 마스터 정의나 페이지 간 상속 메커니즘이 없다([document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts)).
  - `resolvePageEffectiveNumbers(pages)`가 논리 페이지 번호를 계산하지만, 이는 페이지 패널·스트립 UI 표시용일 뿐 텍스트 프레임 콘텐츠에 삽입·치환하는 동적 토큰 기능이 없다.
* **DTP 웹서비스에서의 한계**
  - 16페이지 이상 소책자·카탈로그·매거진 제작 시 매 페이지마다 쪽번호, 섹션 헤더, 바닥글 선을 수동 복사해야 하며, 중간에 페이지 1장을 추가/삭제하면 뒤쪽 모든 페이지의 쪽번호 텍스트를 사람이 일일이 고쳐야 한다.
* **MVP 최소 요구 스펙**
  1. **데이터 모델**:
     - `DocumentData.masters?: MasterPageData[]` (`id`, `name`, `spreadPages?` 좌/우 슬롯 또는 단일 면, `children`, `padding*`, `columns`, `gap`, `basedOn?`)
     - `PageData.masterId?: string` 및 `overriddenMasterItemIds?: string[]` (또는 detach된 복제 정책)
  2. **동적 변수 토큰**:
     - `TextFrameData` 콘텐츠 또는 인라인 토큰에 페이지 번호 변수(예: `{ type: 'var', kind: 'pageNumber' | 'pageCount' }`) 지원
     - `TextFrameEngine` 레이아웃/오버레이/스레딩 계산 전 또는 파싱 단계에서 현재 페이지의 `effectivePageNumber` 문자열로 치환해 글리프 폭과 정렬(`left`/`right`/`center`)이 정확히 맞도록 처리 (`printPostData` 자동 패리티 보장)
  3. **UI**: 페이지 패널 상단에 마스터 페이지 영역 분리, 페이지 우클릭 메뉴에 "마스터 적용", 텍스트 편집 툴바에 "페이지 번호 삽입" 버튼 제공

---

### 3.2 문단(`\n` 블록) 단위 스타일 분리 및 문단 간격/내어쓰기

* **InDesign 기준 동작**
  - 하나의 텍스트 프레임(또는 스레딩된 Story) 안에서 엔터(`\n`)로 구분된 각 문단마다 서로 다른 **문단 스타일(정렬, 들여쓰기/내어쓰기, 문단 앞/뒤 간격 `Space Before`/`Space After`, 명명된 단락 스타일)**을 적용한다.
  - 예를 들어 하나의 본문 프레임 안에 `소제목(가운데 정렬, 위 6mm, 아래 2mm)` → `본문(양쪽 정렬, 첫 줄 들여쓰기 4mm)` → `인용구(좌측 들여쓰기 8mm, 이탤릭)`가 연속해서 흐르고, 앞 문단이 수정되면 뒤 문단들이 자연스럽게 밀려 내려간다.
  - 글자 일부에 적용하는 **문자 스타일(Character Style)**도 명명 스타일로 재사용한다.
* **현재 `layout-element` 상태**
  - [text-frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/text-frame.type.ts) 기준 `paragraphStyle?: ParagraphStyle`과 `styleName?: string`이 **`TextFrameData` 전체에 1개씩만 존재**한다.
  - [TEXT_ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/TEXT_ENGINE.md#L56-L61)에서 `\n`은 라인 경계만 만들며, 모든 문단이 동일한 `ParagraphStyle`을 공유한다.
  - [NAMED_STYLE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/NAMED_STYLE.md#L48)에서 런 단위 `characterStyleName`은 현재 범위 밖으로 명시되어 있다.
  - [paragraph-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/paragraph-style.type.ts)에는 **`spaceBefore` / `spaceAfter`가 없고**, `indent`도 `0.0 ~ 1.0` 비율의 첫 줄 들여쓰기만 지원해 **문단 전체 좌/우 들여쓰기(`leftIndent` / `rightIndent`)** 및 **내어쓰기(hanging indent)**가 불가능하다.
* **DTP 웹서비스에서의 한계**
  - 긴 원고를 스레딩 프레임에 흘려 넣는 책·매거진 편집에서 소제목·본문·리스트마다 별도 프레임을 쪼개 배치해야 하며, 본문 분량이 1줄 늘어나도 다음 소제목 프레임이 자동으로 밀리지 않는다.
  - 문단 사이 여백을 주려면 빈 엔터(`\n\n`)를 넣어야 하므로 행간 균형이 깨지고, 목록이나 참고문헌의 내어쓰기를 표현할 수 없다.
* **MVP 최소 요구 스펙**
  1. **`ParagraphStyle` 속성 확장** ([paragraph-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/paragraph-style.type.ts)):
     - `spaceBefore?: number` (mm, 문단 앞 간격 — 컬럼/프레임 최상단 첫 줄에서는 무시 옵션)
     - `spaceAfter?: number` (mm, 문단 뒤 간격)
     - `leftIndent?: number` / `rightIndent?: number` (mm)
     - `firstLineIndent?: number` (mm, 양수=들여쓰기, 음수=내어쓰기 — 기존 `indent` 비율 필드와 하위 호환 유지)
  2. **문단 블록 단위 스타일 모델**:
     - `TextFrameData` 내 문단 인덱스 또는 블록 구조(`paragraphs` 메타 또는 `\n` 단위 스타일 맵)에서 문단별 `styleName` 및 `ParagraphStyle` 부분 오버라이드 지원
     - `TextFrameEngine`의 `_layoutTextIntoColumns()`가 각 문단 블록 시작 시 해당 문단의 유효 `ParagraphStyle`(`spaceBefore`, `leftIndent`, `rightIndent`, `textAlign`, `lineGap` 등)을 적용해 Y 오프셋 및 파트 가용 폭을 계산
     - 스레딩(`StoryEngine`) 시 문단 블록 경계·스타일이 다음 프레임으로 손실 없이 feed-forward 되도록 보장
  3. **문자 스타일(Character Style) 참조**:
     - `TextInlineData`에 `characterStyleName?: string` 추가 (`DocumentData.characterStyles` 또는 `styles` 내 구분) 및 `resolveNamedStyle` 연결

---

### 3.3 기본 도형(직선·원/타원) 및 모서리 둥글기(Corner Radius)

* **InDesign 기준 동작**
  - 사각형 프레임 외에도 **선 도구(Line Tool)**로 수평·수직·대각선 구분선(실선/점선/파선, 화살표/선 끝 처리)을 그리고, **원/타원 도구(Ellipse Tool)**로 원형 배지나 원형 이미지 마스크 프레임을 만든다.
  - 사각형 프레임의 4개 모서리에 **모서리 둥글기(Corner Radius)**를 개별 또는 일괄 지정해 카드형 박스, 둥근 버튼형 라벨, 라운드 사진을 제작한다.
* **현재 `layout-element` 상태**
  - [frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/frame.type.ts)는 직사각형 컨테이너만 정의하며 `borderRadius` 필드가 없다.
  - 독립 선(Line) 요소나 타원(Ellipse)/다각형(Polygon) 요소 타입이 없다.
  - 구분선을 그리려면 `height: 0.3mm`의 빈 프레임에 `borderTopWidth`를 주거나 배경색을 채우는 편법을 써야 하며, 원형 사진이나 둥근 모서리 박스는 외부에서 미리 PNG 누끼로 잘라와야 한다.
* **DTP 웹서비스에서의 한계**
  - 브로셔·리플렛·명함·포스터·매거진 등 거의 모든 상업 DTP 작업물에서 가장 빈번히 쓰는 **둥근 박스, 원형 프로필/제품 사진, 구분선**을 에디터 내에서 만들 수 없다.
* **MVP 최소 요구 스펙**
  1. **모서리 둥글기 (`borderRadius`)**:
     - `FrameData`에 `borderRadius?: number | { tl?: number; tr?: number; br?: number; bl?: number }` (mm, omit-when-zero 규약 준수)
     - DOM 렌더(`border-radius` + 자식 이미지/배경 클리핑) 및 `apps/pdf-gen`(`pdf-lib` rounded rect path + `clip()` / stroke) 동시 지원
  2. **원/타원 프레임 (`shape: 'ellipse'`)**:
     - 프레임 내부 배경·테두리·이미지 클리핑을 타원으로 처리 (`border-radius: 50%` / PDF 4-arc cubic Bézier 타원 패스)
     - 선택적으로 텍스트 회피(`textWrapMode`) 시 타원 경계 기반 회피 지원
  3. **독립 직선 요소 (`line`)**:
     - 시작점/끝점(또는 프레임 폭 + 회전각), 선 두께(mm), 선 색상(CMYK), 선 스타일(`solid`/`dotted`/`dashed`) 지원
     - 삽입 모드(`InsertController`)에 `line`, `ellipse` 추가

---

### 3.4 객체 정렬·균등 분배, 스마트 가이드 및 사용자 가이드선/눈금자

* **InDesign 기준 동작**
  - 2개 이상의 프레임을 선택하면 **정렬 패널(Align)**로 선택 영역 기준 또는 페이지/여백 기준으로 좌/수평가운데/우, 상/수직가운데/하 정렬 및 수평·수직 균등 분배(Distribute)를 원클릭 실행한다.
  - 캔버스 상단/좌측 **눈금자(Ruler, mm 단위)**에서 드래그해 임의 위치에 **사용자 가이드선(Guides)**을 끌어다 놓고, 자석(Snap)으로 맞춘다.
  - 객체를 드래그할 때 주변 형제 프레임의 엣지·중앙선·페이지 중앙선과 일치하면 보라색/녹색 **스마트 가이드(Smart Guides)**와 동일 간격 표시가 뜨며 자석처럼 붙는다.
* **현재 `layout-element` 상태**
  - [layout-edit-controller.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/edit/layout-edit-controller.ts#L2748-L2900)의 자석 스냅은 **`EditManager.snapEnabled` 기준 부모 그리드(컬럼·라인 경계) 스냅**(`_snapAbsolutePosition`, `_snapAbsoluteResize`)만 구현되어 있다.
  - 형제 객체 간 엣지/센터 스냅(Smart Guides), 눈금자, 사용자 가이드선, 다중 선택 객체 정렬/분배 커맨드는 구현되어 있지 않다.
* **DTP 웹서비스에서의 한계**
  - 신문(CTS)은 정해진 단(Column)과 행(Line) 그리드에 끼워 맞추므로 컬럼 스냅만으로 충분했으나, DTP는 `absolute` 자유 좌표 배치가 주류이다. 카드 3장을 일정 간격으로 나란히 맞추거나 로고를 페이지 정중앙에 맞추려면 사용자가 매번 X/Y 좌표를 계산기로 입력해야 한다.
* **MVP 최소 요구 스펙**
  1. **다중 객체 정렬/분배 API & 리본 UI**:
     - `EditManager` 또는 편집기 커맨드(`alignFrames`, `distributeFrames`): 대상 프레임이 1개면 **페이지/여백 기준**, 2개 이상이면 **선택 바운딩 박스 또는 키 오브젝트 기준**으로 정렬(좌/중/우/상/중/하) 및 균등 분배(중심/간격) — 회전 프레임은 AABB 기준 처리, lockup 멤버는 단위 이동
  2. **스마트 가이드(Smart Guides)**:
     - 드래그/리사이즈 중 같은 페이지 내 비숨김(`visible !== false`) 형제 프레임들의 좌/중앙/우, 상/중앙/하 및 페이지 정중앙 좌표를 스냅 후보로 추가하고, 매칭된 정렬선을 캔버스 오버레이로 렌더링
  3. **눈금자(Ruler) & 사용자 가이드선**:
     - `PageData.guides?: Array<{ axis: 'x' | 'y'; offsetMm: number }>`(및 문서/마스터 가이드) 모델 추가
     - 캔버스 외곽 mm 눈금자 및 가이드선 표시 토글 + 스냅 후보 편입

---

### 3.5 인앱 스타일·색상 편집 및 자유로운 CMYK/RGB·자산 업로드

* **InDesign 기준 동작**
  - 사용자는 외부 DB 관리자 페이지로 나가지 않고 편집 화면 우측의 **단락 스타일 패널 / 스와치(색상) 패널**에서 직접 새 스타일과 색상을 만들고 수정한다.
  - 스타일을 바꾼 뒤 프레임에 로컬 오버라이드가 남아 있으면 `+` 표시를 보고 **오버라이드 지우기(Clear Overrides)**를 누르거나, 현재 수정한 서식으로 **스타일 재정의(Redefine Style)**를 실행한다.
  - 색상 스와치 등록 외에도 컬러 피커(CMYK 슬라이더 / HEX / RGB)로 즉시 색을 지정할 수 있으며, 내 컴퓨터의 이미지·폰트를 업로드해 바로 배치한다.
* **현재 `layout-element` 및 `layout-editor` 상태**
  - [NAMED_STYLE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/NAMED_STYLE.md#L39-L51)에 **"문서 안에서 스타일 정의 편집 / Clear Overrides / Redefine Style UI는 범위 밖(어드민 DB 소유)"**으로 명시되어 있다.
  - [color.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/color.type.ts#L35-L40)와 [text-style.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/text-style.type.ts#L4-L10)에 따라 모든 색상 필드는 **`ColorRegistry`에 사전 등록된 CMYK 키 문자열만 허용**하며, `#RRGGBB` 같은 직접 색상 값은 기본 색으로 폴백된다.
  - [ARCHITECTURE.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/ARCHITECTURE.md#L27-L60)에 따라 기사·이미지·광고·패턴 패널과 리소스 로더는 호스트 앱이 주입한다.
* **DTP 웹서비스에서의 한계**
  - 신문사(CTS)에서는 매체 표준 색상과 기사 스타일을 관리자가 고정하지만, 범용 DTP 웹서비스에서는 **유저마다 브랜드 컬러·폰트·스타일이 다르다**. 사용자가 편집기 안에서 색이나 스타일을 만들지 못하면 서비스 자립이 불가능하다.
* **MVP 최소 요구 스펙**
  1. **인앱 명명 스타일 관리 패널**:
     - `DocumentData.styles` 생성/복제/수정/삭제 + `updateStyleResources` 연동
     - **Clear Overrides**(프레임의 로컬 `textStyle`/`paragraphStyle` 오버라이드 키 소거) 및 **Redefine Style**(현재 프레임의 오버라이드 값을 `DocumentData.styles[name]`에 병합 후 프레임 오버라이드 소거) 구현
  2. **자유 스와치 & 인라인 색상 지원**:
     - 편집기 내 **스와치(색상) 관리 다이얼로그/패널**: CMYK 0~100%(내부 0~255 변환) 및 HEX/RGB 입력 → `DocumentData.colors`에 즉시 추가/수정 + `ColorRegistry` 갱신
     - (선택적 확장) `ColorRegistry` 조회 실패 시 `#RRGGBB` 또는 `cmyk(c,m,y,k)` 직렬 문자열도 파싱 허용하면 외부 데이터 import 호환성 크게 향상
  3. **DTP 호스트 자산 패널(Asset Panel)**:
     - 로컬 이미지 업로드(PNG/JPEG/WebP, 자동 DPI·`originalWidth`/`originalHeight` 계산) 및 스톡/개인 라이브러리 → `PlaceGunItem` 연동

---

### 3.6 폰트 패밀리 다중 웨이트/스타일 파일 매핑 (합성 Bold/Italic 탈피)

* **InDesign 기준 동작**
  - `Noto Sans KR` 폰트를 선택하고 굵기 `700(Bold)`이나 `300(Light)`, `Italic`을 선택하면 해당 굵기/기울임 전용의 **실제 TTF/OTF 파일**을 로드해 렌더링·줄바꿈·PDF 임베드한다.
* **현재 `layout-element` 및 `pdf-gen` 상태**
  - [font.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/style/font.type.ts#L4-L7) 주석에 명시되어 있듯 **패밀리당 단일 TTF 파일만 등록**하며, `fontWeight`/`fontStyle`은 렌더러가 **합성(faux) bold/italic**으로 처리한다.
  - [render-pdf.ts](file:///home/kyiimn/Projects/publix/apps/pdf-gen/src/document-pdf/render-pdf.ts#L63-L77)에서도 PDF 출력 시 `fontWeight > 400`은 stroke 두께(`SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT`)로, `italic`은 14도 전단 행렬(`SYNTHETIC_ITALIC_SKEW_DEGREES`)로 흉내 낸다.
* **DTP 웹서비스에서의 한계**
  - `TextFrameEngine`의 글자 폭 측정(`_charWidthMm`)이 단일 Regular 폰트 메트릭 기준으로 계산되므로 실제 Bold/Thin 서체의 글자 폭 차이를 반영하지 못하며, 인쇄 품질의 출판물(특히 영문 Italic이나 명조/고딕 다중 웨이트)에서 합성 Bold/Italic은 인쇄 사고 또는 심각한 심미성 저하로 이어진다.
* **MVP 최소 요구 스펙**
  1. `Font` 타입 확장: `(family, weight?, style?)` 복합 키 지원 (미지정 시 기존 단일 파일로 폴백하여 하위 호환 100% 유지)
  2. `FontLoader` / `FontLoaderEngineImpl` / `TextFrameEngine`: 문단·런의 `(fontFamily, fontWeight, fontStyle)`에 가장 가까운 등록 폰트 메트릭을 조회하고, 매칭 파일이 존재할 때만 실체 폰트로 렌더링(없으면 기존 faux 폴백)
  3. `apps/pdf-gen`: `FontCache` 키를 `family` 단일 키에서 `family:weight:style`로 확장해 실체 폰트 존재 시 합성 stroke/skew 생략

---

### 3.7 인쇄 재단선(Crop Marks)·웹용 내보내기·실시간 미리보기·Preflight

* **InDesign 기준 동작**
  - PDF 내보내기 시 **재단선(Crop Marks) / 도련 표시(Bleed Marks)** 포함 여부를 선택한다.
  - 인쇄소 접수용 **고해상도 CMYK PDF**뿐만 아니라, 클라이언트 검수·웹 공유용 **경량 RGB PDF**, **PNG/JPG 이미지**로도 내보낸다.
  - 출력 전 **Preflight 패널**이 넘친 텍스트(Overset Text), 저해상도 이미지(예: 실출력 DPI < 150~300), 누락 폰트, 깨진 스타일 참조를 자동 경고한다.
  - 작업 중 `W` 키(미리보기 모드)로 모든 프레임 가이드·스레드 선·여백선을 숨기고 실제 출력 결과에 가까운 화면을 본다.
* **현재 `layout-element` 및 `pdf-gen` 상태**
  - `apps/pdf-gen`은 `bleedMm` 확장과 `outputMode`(`'pages'`/`'spreads'`)를 지원하지만, **재단선(Crop Marks) 벡터 드로잉**은 구현되어 있지 않다.
  - [FRAME_HISTORY.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/FRAME_HISTORY.md#L214-L216) §4에 **"실앱 인쇄 미리보기 부재"**가 잔여 과제로 기록되어 있다.
  - 웹 공유용 PNG/JPG 또는 경량 RGB PDF 내보내기, 자동 Preflight 진단 패널이 없다.
* **MVP 최소 요구 스펙**
  1. **재단선(Crop/Trim Marks) & 인쇄 마크 옵션**: `render-pdf.ts`에서 `bleedMm > 0`이거나 옵션 활성화 시 TrimBox 바깥 여백에 표준 재단선/센터마크 렌더링 (`MediaBox`/`TrimBox`/`BleedBox` PDF 박스 메타데이터 정합 포함)
  2. **다중 내보내기 포맷**: 인쇄용 CMYK PDF(단면/펼침면) + 웹용 RGB PDF + 페이지별 PNG/JPG 내보내기
  3. **실시간 미리보기 모드(`W` 토글) + 인쇄 PDF 프리뷰**: 편집기에서 가이드/프레임 외곽선/스레드 커넥터를 일괄 숨기는 Preview 뷰 모드 및 서버 생성 PDF 미리보기 모달
  4. **Preflight 검증 모듈**: 문서 데이터를 순회해 ① 텍스트 오버플로우(`overflow > 0`) 프레임/스레드 목록, ② 유효 출력 DPI 미달 이미지(`원본 px / 출력 inch < 임계값`), ③ 미등록 폰트/dangling `styleName` 목록을 추출해 클릭 시 해당 프레임으로 점프

---

## 4. 오픈 직후 / 완성도 확보를 위한 준필수 기능 (P1)

MVP 오픈 시점에는 워크어라운드로 넘길 수 있으나, 실제 디자이너·편집자가 1주일 이상 실무를 돌리면 즉시 요구하게 되는 기능들이다.

### 4.1 객체 전체 투명도(Opacity) 및 이미지 반전/개별 회전
* **현재 상태**: `FrameData.backgroundOpacity`와 `TableCellData.backgroundOpacity`는 **배경색의 알파**만 조절한다([frame.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/frame.type.ts#L135-L144)). 이미지나 텍스트 프레임 자체를 반투명하게 겹치는 `opacity`가 없으며, 이미지의 좌우/상하 반전(Flip)이나 프레임과 독립된 이미지 콘텐츠 회전도 없다.
* **필요 스펙**: `FrameData.opacity?: number` (`0~1`, DOM `opacity` + `pdf-lib` ExtGState `/ca` `/CA` 적용) 및 `ImageData`의 `flipX`/`flipY`·콘텐츠 회전.

### 4.2 찾기/바꾸기(Find & Replace)
* **현재 상태**: `StoryData.content`와 비스레드 `TextFrameData.content`로 텍스트가 분산되어 있으며, 문서/페이지 전체를 대상으로 문자열·서식을 검색하거나 일괄 치환하는 기능이 없다.
* **필요 스펙**: 문서 내 모든 스레드 및 단일 `TextFrameData`를 순회하는 순수 검색/치환 엔진 유틸 + 편집기 단축키(`Ctrl/Cmd+F`) 다이얼로그(이전/다음 찾기 시 해당 페이지 마운트·포커스 이동 연동).

### 4.3 글머리 기호 및 번호 매기기(Bullets & Numbering)
* **현재 상태**: 목록을 만들려면 사용자가 `• `, `1. ` 문자를 직접 타이핑해야 하며, 자동 내어쓰기나 번호 자동 증가가 없다.
* **필요 스펙**: `ParagraphStyle.listStyle?: { type: 'bullet' | 'decimal' | ...; indentMm?: number; gapMm?: number }` — 3.2절의 문단 블록 스타일·내어쓰기 기반 위에 구현 가능.

### 4.4 다단 구분선(Column Rule) 및 프레임 내 텍스트 인셋/수직 균등 배치
* **현재 상태**: `TextFrameData`는 `column` / `gap`을 지원하지만 단 사이 세로 구분선(Column Rule) 옵션이 없고, `VerticalAlign`은 `'top' | 'center' | 'bottom'`만 지원한다(`'justify'` 수직 균등 분배 없음).
* **필요 스펙**: `TextFrameData`에 `columnRule?: { width: number; color: string; style: FrameBorderStyle }` 추가.

### 4.5 표(Table) 행 높이 자동 확장 및 다중 페이지 표 분할
* **현재 상태**: [table.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/table.type.ts)에서 `TableRowData.height`가 고정 mm 값이다. 셀 내 텍스트가 넘치면 자동 확장되지 않으며, 2페이지 이상 길어지는 카탈로그 스펙 표를 다음 페이지로 자동 분할(Overset Table 스레딩)하는 기능이 없다.
* **필요 스펙**: 행 최소 높이(`minHeight`) 기반 내용 자동 확장 옵션 및 후속 프레임으로 헤더 행 반복 포함 분할.

### 4.6 페이지/스프레드 간 프레임 복제·이동 및 문서 템플릿 체계
* **현재 상태**: 페이지 관리(`page-pane.tsx`)는 페이지 추가·삭제·순서변경·번호 수정을 지원하지만, 여러 프레임이 놓인 마스터/페이지 레이아웃을 복제하거나 DTP 용도별 시작 템플릿(A4 카탈로그, B5 책자, 3단 리플렛, 명함, 포스터)을 고르는 흐름은 호스트 앱 구현 영역으로 남아 있다.
* **필요 스펙**: 페이지 복제(Duplicate Page — 내부 프레임 ID 재발급 및 스레드 분리 규칙 포함) 및 템플릿 갤러리 데이터 계약.

---

## 5. 중장기 고도화 영역 (P2 — MVP 이후)

InDesign의 전문 출판·인쇄 엔터프라이즈 기능으로, 초기 웹서비스 오픈 이후 고객군(단행본 출판사, 고급 그래픽 디자이너, 대형 인쇄소)에 따라 순차 도입한다.

1. **긴 문서 출판 기능**: 자동 목차(TOC) 생성, 각주/미주(Footnotes), 색인(Index), 상호 참조(Cross-reference)
2. **벡터·타이포그래피 고급 기능**: 베지어 펜 툴(자유 패스), 패스 위 텍스트(Type on a Path), 다국어 하이프네이션(Hyphenation), 광학 커닝(Optical Kerning), 합자(Ligatures)/OpenType 기능, 앵커드 오브젝트(글줄 안에 끼워 넣는 인라인 이미지/프레임), Drop Cap(첫 글자 장식)
3. **고급 컬러·이펙트·인쇄**: 별색(Spot Color / Pantone), 녹아웃/오버프린트(Overprint), 그라데이션 채우기, 블렌드 모드(Multiply 등), 드롭 섀도우/페더(Feather), 패키지 내보내기(문서 JSON + 사용 폰트 + 원본 이미지 ZIP 아카이브), GREP 정규식 스타일

---

## 6. CTS → DTP 전환 시 아키텍처·계약 주의사항

`layout-element`는 기존 신문 호스트(`apps/cts/layout`)와 동일 코어를 공유하므로, 위 기능을 추가할 때 다음 기존 계약을 깨뜨리지 않도록 설계해야 한다.

1. **직렬화 Byte-Identity 및 `omit-when-*` 규약 준수**
   - [ENGINE.md](file:///home/kyiimn/Projects/publix/packages/layout-element/docs/ENGINE.md) 및 [document.type.ts](file:///home/kyiimn/Projects/publix/packages/layout-element/src/types/layout/document.type.ts)의 선례(`rotation: 0` 생략, `visible: true` 생략, `lock: false` 생략, `bleed: 0` 생략, `styles: []` 생략)를 그대로 따라, 신규 필드(`masters`, `borderRadius`, `opacity`, `guides`, 문단별 스타일 등)를 쓰지 않은 기존 CTS 문서는 직렬화·렌더·인쇄 결과가 한 바이트도 변하지 않게 유지해야 한다.
2. **엔진-우선 & DOM-Node 패리티 유지**
   - 브라우저 DOM/Canvas 계산에만 의존하는 기능(예: CSS `border-radius`만 넣고 `printPostData`를 누락, CSS만으로 문단 여백 계산)을 금지한다. 모든 신규 좌표·변수 치환·클리핑·도형 기하는 `packages/layout-element/src/engine/` 순수 계층을 단일 소스로 삼아 `apps/pdf-gen` 출력과 100% 일치시켜야 한다.
3. **호스트 피처 게이팅 확장 (`@publix/layout-editor`)**
   - [FEATURES.md](file:///home/kyiimn/Projects/publix/packages/layout-editor/docs/FEATURES.md)의 `LayoutEditorFeatures`에 DTP 전용 기능(마스터 페이지, 스와치/스타일 편집기, 도형 삽입, Preflight 등)을 프로파일 플래그로 추가하고 `NEWSPAPER_PROFILE`에서는 비노출하여 기존 CTS 사용자 UX에 영향을 주지 않도록 격리한다.
4. **패키지 수정 승인 절차 준수**
   - `packages/layout-element/`는 다수 앱이 공유하는 핵심 엔진이므로 실제 구현 착수 전 항목별 스펙 확정 및 패키지 변경 승인이 필요하다.

