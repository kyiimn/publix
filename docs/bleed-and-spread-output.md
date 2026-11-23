# 재단 여백(bleed) · 스프레드 출력 모드 — 설계서

> **상태**: 설계 확정 (2026-11-22, 같은 날 개정 — 출력 모드 소유권·현행유지 범위 확정) · 구현 미착수
> **구현 범위**: `packages/layout-element` · `packages/layout-editor`(가이드 배선 + 페이지 패널 UI) · `apps/pdf-gen` · `apps/cts/api`(필드 전파 보증 테스트)
> **현행유지(변경 금지)**: `PrintControl` 파이프라인 · TIFF · DB 스키마 — 출력 모드의 단일 소스는 **문서 파일**이며, 매체별·출력 작업별 모드 설정은 존재하지 않는다 (§1.3).
> **작성 목적**: 컨텍스트 없는 에이전트(greenfield)가 이 문서만으로 구현을 시작할 수 있게 한다. 검증 에이전트는 §1(개념·목표 정의)과 §10(수용 기준)을 기준으로, 기계적 체크가 아니라 **§1.4의 목표 명제가 실제로 성립하는지**를 검증한다.
> **규범 언어**: "반드시" / "금지" = 계약. 위반 시 구현이 아니라 설계 오류로 취급한다.
> **주의**: `packages/layout-element/` 수정은 AGENTS.md상 사용자 사전 승인 대상이다. 이 설계서의 승인 자체가 구현 승인은 아니며, 구현 시작 시 별도 확인을 받아야 한다.

---

## 0. 이 문서를 읽는 법

| 독자 | 읽을 순서 |
|---|---|
| 구현 에이전트 | §1.1~1.3(인쇄 물리 개념 — 반드시 먼저) → §2(기존 아키텍처 사실) → §3~§9(모델·계약·파일·단계) → §11(DO NOT) |
| 검증 에이전트 | §1(개념·목표 T1~T10) → §10(수용 기준 S1~S15) → §8(단계별 완료 기준) |

이 문서의 타입·코드 블록은 규범적(normative)이다. 의사코드는 계약을 기술한다(구현 언어 관례에 맞게 조정 가능하되 계약은 변경 불가).

---

## 1. 개념과 궁극적 목표 (검증의 기준)

### 1.1 인쇄 물리 개념 — 반드시 이해하고 시작할 것

인쇄물은 **인쇄 → 가공(재단·접음·제본)** 순서로 만들어진다. 이 설계의 모든 결정은 아래 물리 개념에서 유도된다.

| 개념 | 정의 | 이 시스템 대응 |
|---|---|---|
| **trim (재단선)** | 인쇄 후 잘라낸 최종 지면 크기 | `PageData.width` / `height` |
| **bleed (도련·재단 여백)** | 재단선 **밖으로 뻗쳐 인쇄하는 희생 잉크 영역**. 재단 오차(0.5~1mm)로 흰 테두리가 생기는 것을 막는다. **잉크는 인쇄되고, 최종물에서는 잘려나간다.** | 신규 `PageData.bleedTop/Right/Bottom/Left` |
| **margin / live area (안전 여백)** | 재단선 **안쪽**으로 텍스트를 띄우는 보호 영역. bleed와 방향이 반대이며 목적도 반대(내용 보호)다. | 기존 `PageData.padding*` — **bleed와 무관한 독립 개념** |
| **cut (자르는 경계)** | 길로틀 등으로 잘리는 가장자리. **bleed 필요.** | 스프레드 바깥·상·하 |
| **fold (접는 경계)** | 스프레드 내부(책등). 자르지 않으므로 **bleed 불필요 — 값 0.** | 스프레드 내부 경계 |
| **slug** | bleed 바깥, 마크·작업 정보용 영역 | **범위 밖** |
| **마크(재단선·등록 표시)** | bleed 바깥에 그리는 십자/눈금 | **범위 밖(Phase 2)** |

**PDF 박스 모델** (규격 — pdf-gen이 반드시 설정해야 하는 것):

```
MediaBox  = trim + bleed            ← 1차 구현에서 BleedBox와 동일 (마크 도입 시 확장)
BleedBox  = trim + bleed            ← 잉크가 최소 여기까지
TrimBox   = trim                    ← 최종 지면
CropBox   = (설정 안 함 — Viewer 기본)
```

### 1.2 경계 타입 — 제본/가공 방식에 따른 행렬

같은 "스프레드 내부 경계"라도 **가공 방식**에 따라 물리적 성격이 달라지고, 그것이 출력 단위를 결정한다.

| 스프레드 내부 경계의 가공 | 물리 동작 | 올바른 출력 | 내부 bleed |
|---|---|---|---|
| **접힘** (중철·게이트폴드 — 한 인쇄면) | 접는다. 자르지 않음 | **스프레드 단위(통짜)** | **0** |
| **재단** (스프레드를 인쇄 후 반으로 자름) | 자른다 | 페이지 단위 | 필요 시 |
| **무선·양장 제본** (밀링+접착) | 책등을 갈아내고 접착제로 덮음 | 페이지 단위 | **>0** — 거터에 잉크를 깔아 밀링 후 흰 틈 방지. 두 면의 인쇄가 거터에서 **겹친다**(제본이 은폐). 정밀 아트는 절대 이 방식을 쓰지 않는다(물리 한계) |

**파생 규칙 (구현 계약)**:

- **`pages` 모드**에서는 페이지별 4면 bleed를 **있는 그대로** 존중한다. 내부 bleed > 0이면 두 면 PDF가 거터에서 겹치는데, 이것은 무선 제본에서 **정상 동작**이다.
- **`spreads` 모드**에서 내부(스프레드 인접) 경계는 접힘이므로 **bleed를 0으로 강제 클램프**하고, 0이 아닌 값이 설정돼 있으면 `console.warn` 한다 (모순 설정).
- 스프레드 **바깥** 경계는 두 모드 모두에서 항상 cut → bleed 적용.

### 1.3 출력 모드 — 문서 속성(단일 소스), 편집은 페이지 패널

- **모드는 문서 데이터의 속성이다** (`DocumentData.outputMode`). 스프레드별·매체별·출력 작업별 설정은 **존재하지 않는다.** 매체마다 모드가 달라지는 일은 없다.
- **편집 소유는 LayoutEditor의 페이지 패널**이다 (§4.6) — 페이지 탭에서 문서의 출력 모드를 수정한다.
- **호스트별 기본값은 문서 생성 시점에 기록되는 값**이다: CTS(신문편집) 호스트는 `'pages'`, 추후 DTP 호스트는 `'spreads'`로 문서를 만든다. 런타임 판단·DB 정책이 아니다.
- **pdf-gen은 문서 파일의 모드만 읽는다** — 호출부 인자·운영 정책 없음 (§5.1). 산출 구조는 현행 그대로 **하나의 layout 파일 = 하나의 PDF**이며, 모드가 결정하는 것은 그 PDF 안의 **페이지 조성**뿐이다:
  - `pages` → PDF 페이지 1개 = 면 1개 (현행과 동일)
  - `spreads` → PDF 페이지 1개 = 스프레드 행 1개
- **PrintControl은 현행유지다.** "하나의 layout 파일에 여러 면이 있으면 PDF 하나에 여러 면"이 만들어지는 현재 구조는 DTP 겸용 모듈로 가는 과도기 상태이며 그대로 둔다 — 면 단위 레코드·상태·`%P` 파일명은 무변경. 스프레드 행은 `pages` 순서 + `spreadPages` + `pageStart`로 파생되는 계산 값이라 스프레드별 설정의 저장 단위로도 부적합하다(페이지 재배치 시 귀속이 흔들림).

### 1.4 목표 상태 선언 (T1~T10)

검증 에이전트는 아래 명제가 §10 시나리오로 **실제 성립하는지** 검증한다.

- **T1 (데이터)**: bleed는 면의 4면 선택 속성이다. `width/height`는 trim으로 불변이고, `padding`과 독립이다. 미설정(0) 문서는 직렬화에서 키를 방출하지 않는다.
- **T2 (좌표 불변)**: bleed는 **레이아웃 좌표를 바꾸지 않는다.** 편집 화면의 페이지 위치·프레임 좌표·스팬 렌더·히트·선택은 bleed 도입 전후에 동일하다.
- **T3 (편집 표시)**: bleed > 0인 면의 콘텐츠는 **항상** 밴드까지 보인다(클립 없음). "안내선 표시" 토글 **on일 때만** 가이드 라인(trim·bleed 경계선)이 추가로 보이고, off면 라인만 숨는다(콘텐츠는 계속 보인다).
- **T4 (pages PDF 규격)**: 각 면의 PDF 페이지 박스 = trim + 4면 bleed, 콘텐츠는 `(bleedLeft, bleedTop)` 오프셋으로 1회 이동, `MediaBox`/`BleedBox`/`TrimBox`가 규격대로 설정된다.
- **T5 (스팬 자동 정합)**: 걸침 프레임의 기하·스니펫 추출은 무변형. 스니펫 클립은 페이지 박스를 그대로 따르므로 박스 확장만으로 밴드까지 출력된다. 내부 bleed가 0이면 두 면의 PDF가 trim 경계에서 정확히 만난다(연속).
- **T6 (spreads 모드)**: 스프레드 행당 **1개 PDF 페이지**. 내부 경계는 **자르지 않는다**(연속). 바깥에만 bleed. 스팬 스니펫은 **1회만** 배치된다. z 순서는 기존 `renderZIndex` 규칙을 그대로 재사용한다.
- **T7 (제본)**: 내부 bleed > 0 + `pages` 모드에서 두 면의 인쇄 합집합이 거터를 완전히 덮는다(빈틈 없음, 겹침 허용 — 제본이 은폐).
- **T8 (무손상)**: bleed·모드 미사용 문서는 화면·직렬화·PDF 전부 **byte-identical**. 기본 모드는 `pages`.
- **T9 (TIFF)**: TIFF 분판은 press PDF를 래스터화하므로 박스가 자동 상속된다. **pdf-gen에 TIFF 변경을 하지 않는다.**
- **T10 (설정 단위)**: 출력 모드의 단일 소스는 **문서 데이터**다 (`DocumentData.outputMode`). 스프레드별·매체별·출력 작업별 설정은 존재하지 않는다. 호스트별 기본값(CTS `'pages'` / DTP `'spreads'`)은 문서 생성 시 기록되며, 페이지 패널에서 편집한다. PrintControl·TIFF 파이프라인은 무변경이다.

### 1.5 범위 밖 (하지 않는 것)

| 항목 | 이유 |
|---|---|
| 재단선·등록 마크, slug | Phase 2. 마크 도입 시 `MediaBox > BleedBox`로 확장하도록 박스 매핑만 미리 상정 |
| 별색·오버프린트 프리뷰 | 색 모델 문제 (오버프린트는 TIFF 단계에 이미 존재) |
| 스프레드별/구간별 모드 오버라이드 | 모드는 문서 속성 단일 소스(§1.3). 혼합 제본 필요 시 문서 분리 |
| 편집기에서 bleed 밴드 미달 경고(프리플라이트) | Phase 2 |
| 마크 자동 그리기 | Phase 2 |

---

## 2. 기존 아키텍처 사실 (구현 에이전트 필독 — 전부 코드 확인 완료)

1. **엔진 좌표계는 trim 기준**: 페이지 루트는 `width/height` = trim mm (`page.element.ts:590-593`, `inline-block`, `position: relative`). 모든 프레임·스팬·printPostData 좌표는 trim 로컬이다. **bleed는 이 좌표계를 절대 바꾸지 않는다 (T2).**
2. **페이지 페인트 클립(containment)**: `page.element.ts:262-265`
   ```ts
   this._root.style.contain = active ? 'style' : 'layout paint style';
   ```
   `paint` containment는 **trim 박스에서 페인트를 자른다.** 걸침 관여 면은 `style`로 완화되어 소유 면이 면 경계를 넘어 그려진다(ENGINE.md §14.6). **bleed도 같은 완화가 필요하다.** 참고: `:259-260` 주석은 "layout containment는 유지한다"고 하나 코드는 `'style'`만 준다 — **기존 드리프트**. 1차 구현은 검증된 스팬 경로의 값(`'style'`)을 그대로 따르고, 완화 값을 단일 소스로 정리한다(§4.4).
3. **스프레드 행**: `buildRowTable(docMeta, pages)` (`src/engine/cross-page-geometry.ts:114`, DOM-free 순수 함수, engine에서 export)가 `Map<pageNumber, RowPageEntry>`(`row`, `slot`, `rowLocalLeftMm`, 상단 오프셋 0)를 산출한다. **spreads 출력의 그룹화에 이 함수를 재사용한다.** 편집 화면 배치는 `document.element.ts`가 행 단위로 절대 배치하고 행 간 `SPREAD_ROW_GAP_MM = 30mm` (`constants/defaults.ts:256`) — 상하 bleed(3mm×2=6mm)보다 훨씬 커서 밴드가 행 간에 충돌하지 않는다.
4. **인쇄 계약 (ENGINE.md §14.9)**: 걸침 프레임은 소유 면 printPostData에서 제외되고 `DocumentEngine.crossPagePrintSnippets`(아이템 + 관여 면별 `{pageNumber, zIndex, deltaXMm, deltaYMm, …}`)로 **1회** 추출. pdf-gen은 **관여 면마다 복사본**을 받아 그 면 로컬로 평행이동하고 **물리 페이지 박스로 클립**해 그린다. "면 경계 클립 = 유일한 면 분리 지점."
5. **render-pdf 구조** (`apps/pdf-gen/src/document-pdf/render-pdf.ts`):
   - 페이지 스트림 `for await (const pageData of pages)` — 레코드 `{widthMm, heightMm, postData, crossPageSnippets?}` (`extract-post-data.ts:118-119` 참조).
   - `:522` `pdfDoc.addPage([widthMm * MM_TO_PT, heightMm * MM_TO_PT])` — **현재 trim 크기가 곧 페이지 박스. 박스 메타 없음.**
   - `drawPageContent`(`:427`): `buildDrawUnits`(메인 아이템 + 스니펫을 z 오름차순 안정 병합, `:400-414`) → 3패스(배경→이미지→테두리/텍스트) 순으로 그린다. 메인 아이템 좌표는 **박스 높이 기준 y-flip**(`:119-125` `yPt = pdfHeightPt - yTopPt - ascent`).
   - **스니펫 클립은 고정 mm가 아니라 페이지 박스 그 자체**(`:443-449`, `moveTo(0,0) → page.getWidth()/getHeight()` + B-45: **clip을 장치 공간에서 먼저, translate는 그 후**). 따라서 **페이지 박스를 trim+bleed로 키우면 스니펫 클립은 자동으로 확장된다.**
6. **z 단일 소스**: `renderZIndex = role('ad'→91000 / 'header'→91001) ?? (zIndex ?? 0) + 1` (`frame-engine.ts:419-424`) — **페이지 독립 값.** `buildDrawUnits`는 안정 정렬이므로 페이지 아이템을 페이지 순서로 이어 붙이면 동률은 "페이지 순 → 프레임 순"(DOM 순서와 동일)이 된다. **spreads 모드에서도 새 z 규칙을 만들지 않는다.**
7. **가이드 표시 선례**: `<x-layout-guide-column>`(`guide-column.element.ts`) — `visible` 플래그, shadow DOM, `pointerEvents: 'none'`, 속성 setter에서 재렌더. 편집기의 "안내선 표시" 토글은 `layout-editor` `editor-mode-toolbar.tsx:318`(상태 소스는 `EditManager.showPlaceholderBorders` 계열)에 있다.
8. **TIFF**: press PDF를 Ghostscript로 래스터화(`tiff.ts:313, :347`) — **PDF 박스가 커지면 분판도 자동으로 커진다.**
9. **pdf-lib ^1.17.1** (`apps/pdf-gen/package.json:24`): `page.setTrimBox/setBleedBox/setMediaBox(x, y, w, h)` 지원(1.17.0+).
10. **검증 문화**: `packages/layout-element/scripts/verify-*.mjs` + pdf-gen vitest(`render-pdf.test.ts`, `extract-post-data.test.ts`, `cross-page-span-print.test.ts` — `buildDrawUnits` 단위 테스트 이미 존재). 모든 행동 변경은 게이트와 함께.

---

## 3. 데이터 모델 (layout-element)

### 3.1 `PageData` — bleed 4면 (신규)

`src/types/layout/page.type.ts`:

```ts
export type PageData = {
  // ... 기존 필드 ...

  /**
   * 재단 여백(bleed) — 상단. trim 밖으로 뻗쳐 인쇄하는 잉크 영역 (mm).
   *
   * - 0/생략 = bleed 없음. 직렬화에서 **omit-when-zero** (T1, T8).
   * - `width`/`height`(trim)·`padding`(안전 여백)과 **독립**이다.
   * - 레이아웃 좌표에 영향을 주지 않는다 (T2) — 오직 편집 표시와
   *   PDF 박스·오프셋 계산만 소비한다.
   * - 레지스트리 단위가 아니라 **면 단위** 값이다. 스프레드 내부(접힘)
   *   경계에는 0을 두는 것이 기본이고, 무선 제본(밀링+접착)용으로만
   *   내부 bleed > 0을 사용한다 (§1.2).
   */
  bleedTop?: number;
  /** 재단 여백 — 우측 (mm). @see bleedTop */
  bleedRight?: number;
  /** 재단 여백 — 하단 (mm). @see bleedTop */
  bleedBottom?: number;
  /** 재단 여백 — 좌측 (mm). @see bleedTop */
  bleedLeft?: number;
};
```

### 3.2 `DocumentData` — 새 페이지 기본값 + 출력 모드

`src/types/layout/document.type.ts`:

```ts
export type DocumentData = {
  // ... 기존 필드 ...

  /**
   * 문서 기준 재단 여백 4면 (mm) — **새 페이지 추가 시 기본값.**
   * 기존 `paddingTop/…`와 완전히 동일한 패턴(문서 기본값은 상속 폴백이
   * 아니라 생성 시 복사 원본). 엔진·pdf-gen은 **페이지 필드만** 읽는다.
   */
  bleedTop?: number;
  bleedRight?: number;
  bleedBottom?: number;
  bleedLeft?: number;

  /**
   * 출력 모드 — 'pages'(기본) | 'spreads'. **단일 소스는 이 필드다** (T10).
   *
   * omit-when-undefined (T8). pdf-gen은 이 값을 그대로 읽어 PDF 페이지
   * 조성을 결정한다 (§1.3) — 호출부 인자·운영 정책은 없다. 편집 UI는
   * LayoutEditor 페이지 패널이 소유하고(§4.6), 호스트는 문서 생성 시점에
   * 기본값을 기록한다 (CTS 'pages' / DTP 'spreads').
   */
  outputMode?: 'pages' | 'spreads';
};
```

**정규화 규칙** (`normalizeDocumentData` 및 페이지 주입 경로에 적용):

1. 음수 → `0` 클램프. 비숫자 → `0`.
2. 직렬화/extractData에서 값이 `0`(또는 undefined)이면 **키 방출하지 않음** (기존 omit-when-* 선례 — 걸침/lockup/visible와 동일).
3. 레거시 입력(페이지 개념 없는 단일 캔버스) 래핑 시 문서의 bleed 4면은 `pages[0]`으로 **복사되지 않는다** — 문서 기본값은 생성 시점 개념이므로 레거시 래핑에서는 페이지 필드가 없는 그대로 둔다(= bleed 0). `outputMode`는 문서 최상위 그대로 통과.
4. `outputMode`는 `'pages' | 'spreads'` 외 값 → 소거 + warn (기본 `'pages'`).

### 3.3 유효(Effective) bleed 해석 — 단일 함수

```ts
/**
 * 한 면의 유효 bleed 4면을 반환한다 (mm).
 * 편집 표시·PDF 양쪽이 반드시 같은 함수를 소비한다 (단일 소스).
 *
 * @param page - 페이지 데이터
 * @param options.spreadsMode - spreads 출력 모드면 true.
 *   이 문서의 "스프레드 인접 경계"는 접힘이므로, 해당 쪽 bleed를 0으로
 *   강제 클램프한다. 인접 여부 판정은 호출부(행 테이블)가 넘긴다.
 * @param options.innerEdges - spreadsMode에서만 사용. 인접 경계 방향
 *   ('left' | 'right' | 둘 다) — 행 내 슬롯 위치로 결정.
 * @returns 4면 유효 bleed (항상 0 이상, 0이면 해당 변 bleed 없음)
 */
export const resolveEffectiveBleed = (
  page: PageData,
  options?: { spreadsMode?: boolean; innerEdges?: ('left' | 'right')[] },
): { top: number; right: number; bottom: number; left: number };
```

- 기본: `{ top: page.bleedTop ?? 0, … }`.
- `spreadsMode`에서 `innerEdges`에 포함된 변은 값과 무관하게 **0 클램프 + 원래 값이 0이 아니면 warn 1회** (§1.2 모순 설정 계약).

### 3.4 byte-identity 계약 (구체적)

- bleed·`outputMode` 필드가 하나도 없는 기존 문서: 직렬화 byte 불변.
- 모든 값 0인 문서(명시적 0 포함): 키 방출 없음 → 직렬화 byte 불변.
- `outputMode: 'pages'` 명시는 **유지**한다(방출함 — 기본값과 달라도 데이터는 사용자 설정값이므로 round-trip 보존). 단 신규 문서가 아니면 이 필드는 존재하지 않는다.

---

## 4. 편집 화면 (layout-element)

### 4.1 불변 원칙 — 페이지 요소는 trim 크기·위치 그대로

**페이지 루트를 trim+bleed로 리사이즈하거나 이동하지 않는다.** 스프레드 내부 무갭·걸침 연속 렌더·모든 좌표 계약이 trim 박스에 의존한다 (§2.1). bleed는 오직:

1. **페인트 완화**(밴드 콘텐츠·가이드가 trim 밖에 보이게),
2. **가이드 라인 오버레이**(안내선 on일 때),

로만 화면에 나타난다.

### 4.2 페인트 완화 게이트 — 스팬 경로 재사용

`page.element.ts`의 containment 단일 소스 라인(`:605`)을 확장한다:

```ts
// 단일 소스: 스팬 관여 면 또는 유효 bleed > 0 면은 페인트 클립을 해제한다.
// 값은 기존 스팬 경로가 검증한 'style'을 그대로 따른다 (드리프트 정리: 이 줄이
// 유일한 containment 결정 지점이다 — setSpanActive와 bleed 갱신 모두 여기를 거친다).
private _refreshContainment(): void {
  const relaxed = this._spanActive || this._bleedActive;
  if (this._root) this._root.style.contain = relaxed ? 'style' : 'layout paint style';
}
```

- `_spanActive`: 기존 그대로 (document.element의 스팬 해석이 전달).
- `_bleedActive`: 페이지 데이터 주입/변경 시 `resolveEffectiveBleed(page)`의 4면 중 하나라도 > 0이면 true. **가이드 표시 토글과 무관** — 밴드의 콘텐츠는 항상 보여야 한다 (T3).
- 성능 주의: bleed는 대부분의 인쇄 면에 설정되므로 사실상 전 면이 `paint` containment를 잃는다. 이는 인쇄 지면 편집기에서 불가피한 트레이드오프다. 완화 값 후보 `'layout style'`(layout 유지 + paint 해제)는 스팬 경로와 값이 어긋나므로 **1차에서 시도하지 않는다** — 필요 시 별도 검증 후 단일 소스에서 교체한다. 기존 성능 게이트(`benchmark-browser` 등)로 회귀 측정할 것.

### 4.3 bleed 가이드 표시 요소

`guide-column.element.ts`의 선례(속성 setter → 재렌더, `pointerEvents: 'none'`)를 따라 **페이지 요소 내부**에 가이드 레이어를 둔다.

- **요소**: `page.element.ts`에 `_bleedGuideEl: HTMLDivElement` (shadow가 아니면 `_root` 자식, `position: absolute`, `pointerEvents: 'none'`, z는 **페이지 배경 레벨**(콘텐츠보다 아래 — RULES.md#z-index 등록 규칙 준수, 신규 z 상수는 `constants/defaults.ts`에 추가하고 z 표에 기록)).
- **표시용 유효 bleed (`_displayBleed`) — InDesign 스프레드 뷰와 동일**: 내부(거터) 변 bleed는 **표시에서 0으로 클램프**한다(문서 요소가 `setInnerBleedEdges`로 주입한 `_innerBleedEdges` 기준). 편집 중에는 내부 bleed가 보이지 않고, 단일 페이지 PDF 내보내기(pages)에서만 반대쪽 면 콘텐츠로 채워진다. **PDF 출력 경로(pdf-gen)는 이 클램프를 쓰지 않는다** — 내부 bleed를 보존한다(§5·§6, T7).
- **기하**: 표시용 유효 bleed 기준으로 페이지 루트 음수 오프셋 배치 — `left: -bleedLeft', top: -bleedTop'`, 크기 `(width + bleedLeft' + bleedRight') × (height + bleedTop' + bleedBottom')` (프라임 = 표시용 유효값).
- **그리는 것 (라인만 — 채움 금지)**:
  1. **bleed 바깥 경계선** — 점선, 표시용 유효 bleed > 0인 **바깥 변에만**.
  2. **trim 경계선** — 표시용 유효 bleed가 있는 **바깥 변에만** 얇은 실선.
  - 내부(거터) 변은 표시용 유효 bleed가 0이므로 선을 그리지 않는다.
- **가시성**: `bleedGuideVisible` 부울 프로퍼티(기본 `false`). **표시용 유효 bleed > 0 면에서만** 렌더링하고, `bleedGuideVisible === false`면 요소 전체를 숨긴다(콘텐츠는 계속 보임 — 완화 게이트와 별개).
- **선 스타일 상수**: `constants/defaults.ts`의 `BLEED_GUIDE_CUT_BORDER`(점선)·`BLEED_GUIDE_TRIM_BORDER`(실선)가 단일 소스다. 임의 색·스타일 하드코딩 금지.

### 4.4 안내선 토글 배선 (layout-editor — 소규모)

- `editor-mode-toolbar.tsx`의 기존 "안내선 표시" 토글 상태를 페이지 요소의 `bleedGuideVisible`로 전달한다 (기존 가이드 상태가 흐르는 경로와 동일한 전파 방식).
- 토글 off → 가이드 라인만 숨김. 콘텐츠 표시(완화)는 유지 (T3).
- **인쇄 모드에서는 항상 숨김** (guide-column 선례와 동일 — 가이드는 `printPostData`에 영향을 주지 않는 순수 표시 요소다).

### 4.5 편집 표시의 의미론 (내부 bleed 간격·가이드)

- **pages 모드 면 간격 (2×bleed)**: 출력이 `pages`(면 단위)이면 각 면이 **trim + bleed** 박스를 가진 별도 PDF 페이지가 된다. 따라서 편집 화면에서 **인접 두 면 사이에 bleed 영역 간격을 띄운다** — 간격 = 좌면의 inner 우측 bleed + 우면의 inner 좌측 bleed(동일 bleed면 2×bleed). 이는 걸침 프레임이 실제 PDF에서 각 면의 bleed 경계에서 잘려나가는 것을 화면에서도 볼 수 있게 하기 위함이다. `spreads`(통짜) 모드는 접힘이므로 간격이 없다(인접). 걸침 프레임은 간격을 가로질러 연속 표시한다.
  - **정정(span-view-geometry.md)**: 이 간격은 **순수 표시용이 아니다** — 편집 파이프라인이 DOM px 실측에서 mm를 유도하므로, 간격을 "표시용"으로 두고 기하를 무갭으로 유지하면 걸침 드래그·리사이즈·전환이 오동작한다. 따라서 **뷰/물리 좌표 분리**를 도입했다: 데이터·인코더(`buildRowTable`·`encodeSpan*`)·`crossPagePrintSnippets`·`pdf-gen`은 **무갭 물리**를 유지하고, 편집 화면 배치(`_layoutPageOrder`)와 편집기 스팬 렌더·foreign overlay(`DocumentEngine.viewGutterEnabled`, DOM 호스트만 `true`)·편집 브리지(px↔mm)만 **뷰 거터**(`pairGutterMm`)를 소비한다. 거터는 면 사이(inner) bleed만, 상하·바깥 좌우 bleed는 무관.
- **bleed 가이드는 바깥 변에만**: 붙은 면 사이(거터)의 bleed 가이드는 그리지 않고 내부 bleed를 표시에서 0으로 클램프한다(표시용 유효 bleed, §4.3). 프레임 콘텐츠가 내부 bleed로 걸치면 인접 면 흰 배경 위에 그대로 보인다(가이드는 미표시).
- **행 간 밴드**: `SPREAD_ROW_GAP_MM`(30mm) > 상하 bleed 합(≤ 12mm 권장)이므로 행 간 겹침이 없다. bleed 상하값이 15mm를 넘으면 warn한다.

### 4.6 문서·면 설정 편집 (layout-editor) — 출력 모드·bleed·피처 게이트

#### 4.6.1 출력 모드 — 페이지 패널

페이지 탭(`PAGE_MANAGEMENT.md` 계약 — `page-pane.tsx`·`commitPages` 수렴 구조)이 소유한다.

- **표면**: 페이지 패널의 문서 설정 영역(컨텍스트 메뉴 또는 패널 헤더)에 `pages ↔ spreads` 선택을 둔다. 노출 게이트는 기존 `features.pages`를 따른다.
- **적용 경로**: 기존 구조 연산과 동일한 수렴 — `readElementDataSafe` → `{ ...current, outputMode }` 구성 → `applyProgressiveRendering` + `element.data` 재주입 → 재읽기 → `pushSnapshot`(**1연산 = 1스냅샷**). `pages` 배열을 건드리지 않는 문서 필드 갱신이지만 같은 트랜잭션 규율을 따른다. `outputMode`는 렌더에 영향을 주지 않는 인쇄 전용 필드다 — 재주입 후 `layout()` 재실행은 무해하며(기존 경로), **별도 렌더 분기를 만들지 않는다**.

#### 4.6.2 bleed — 면설정·면추가 다이얼로그 (편집 소유)

bleed 4면 편집은 **면설정(`page-setting-dialog.tsx`)·면추가(`page-add-dialog.tsx`) 다이얼로그**가 소유한다.

- **면설정 다이얼로그**: 기존 Tabs 구조(단·스타일)에 **재단 여백(bleed) 섹션**을 추가 — 4면 개별 입력(mm, 0 이상). 기존 계약 그대로 타깃 면(`targetPageNumbers`) 일괄 수정에 반영한다. 컬럼 프리뷰(기존 정적 프리뷰)에 **bleed 밴드를 표시**해 입력값을 시각 확인한다.
- **면추가 다이얼로그**: `page-add-form`/`page-add-spec`(면번호·용지 규격·여백·단·스타일) 옆에 **재단 여백 섹션**을 추가한다. 새 페이지 데이터에 bleed 4면을 기록하며, 초기값은 문서 기본 bleed(§3.2 — padding 패턴)를 따른다.
- **미리보기 (필수)**: `page-add-preview.tsx`는 중첩 `LayoutEditor role="viewer"`로 실제 렌더를 보여준다 — `previewPageData`에 bleed를 포함시키고 **중첩 viewer에 `bleedGuideVisible`을 전달**해 §4.3 가이드(bleed 바깥선·재단선)가 값 입력마다 실시간 반영되게 한다. 미리보기 컨테이너(고정 `w-125 h-130`)가 밴드를 클립하지 않도록 overflow/여유를 확인한다. **별도의 밴드 드로잉 경로를 만들지 않는다 — 화면 가이드(§4.3)를 그대로 재사용한다.**
- 적용 커밋은 각 다이얼로그의 기존 확인 경로를 따른다(면추가: 페이지 생성 데이터에 포함 · 면설정: 타깃 면 페이지 데이터 갱신 — 페이지 데이터 갱신도 `commitPages` 수렴 규율).

#### 4.6.3 노출 게이트 — `features.bleed` (CTS/DTP 모드)

편집 UI 노출은 **피처 구성**(`FEATURES.md` 계약)이 결정한다 — 컴포넌트가 호스트를 하드코딩으로 판별하지 않는다.

- `LayoutEditorFeatures`에 **`bleed?: boolean`** 신규 필드: "재단 여백 편집 UI — 면설정/면추가 다이얼로그 bleed 섹션·미리보기 밴드".
- 프로파일 갱신 (`FEATURES.md` §5 절차):
  - `DEFAULT_FEATURES.bleed = true` — **개발 중 CTS(프로파일 미전달 호스트)에서도 노출된다.**
  - `DTP_PROFILE.bleed = true`
  - `NEWSPAPER_PROFILE.bleed = false` — **CTS는 오프셋 인쇄 기반으로 재단선이 불필요**하므로 최종적으로 숨긴다. 단 프로파일 적용은 호스트의 명시적 결정·별도 승인(FEATURES.md §6)이므로, CTS가 `NEWSPAPER_PROFILE`을 채택하는 시점에 자동으로 숨겨진다.
- 게이팅 규칙 (`FEATURES.md` §4 준수): **조건부 렌더링만**(CSS 숨김 금지), 판정값은 `useEditorFeatures()` **컨텍스트 단일 소스**, 분기는 다이얼로그 섹션의 렌더 지점에 둔다. **엔진 플래그 연결은 없다** — bleed는 엔진 플래그가 아니라 문서 데이터다(`crossPageSpan`과 다름).
- **데이터는 게이트하지 않는다**: `features.bleed === false`여도 이미 기록된 bleed 데이터의 열람·렌더(§4.2 완화·§4.3 가이드는 데이터 기반)·인쇄(§5·§6)는 그대로 동작한다. 게이트는 **편집 진입점 비노출**만 담당한다 (FEATURES.md 전수 원칙).
- **문서 갱신**: `FEATURES.md`(필드·게이팅 포인트 표)·`PAGE_MANAGEMENT.md`(§4.6 계약) 갱신 (Phase 5).

---

## 5. PDF — pages 모드 (기본)

### 5.1 레코드 확장 (extract-post-data)

**모드 판정**: `const mode = documentData.outputMode ?? 'pages'` — pdf-gen은 **오직 문서 필드를 읽는다**. 호출부 인자·운영 정책은 없다 (§1.3·T10).

페이지 스트림 레코드(`extract-post-data.ts:31-46` 계열)에 유효 bleed를 추가한다. `widthMm/heightMm`는 **trim 그대로**:

```ts
export type ExtractedPageRecord = {
  widthMm: number;    // trim (불변)
  heightMm: number;  // trim (불변)
  /** 유효 bleed 4면 (mm) — resolveEffectiveBleed(pagesMode) 결과. 4면 전부 0이면 {0,0,0,0} */
  bleedMm: { left: number; top: number; right: number; bottom: number };
  postData: PrintPostData[];
  crossPageSnippets?: PageCrossPageSnippet[];
};
```

### 5.2 페이지 박스·오프셋·박스 메타 (render-pdf)

`renderPdf`의 페이지 생성(`:522`)과 그리기를 다음과 같이 바꾼다. **bleed 4면이 전부 0이면 지금과 완전히 동일한 경로·결과여야 한다 (T8).**

```
boxW = (widthMm + bL + bR) * MM_TO_PT
boxH = (heightMm + bT + bB) * MM_TO_PT
page = pdfDoc.addPage([boxW, boxH])
page.setTrimBox(bL * MM_TO_PT, bB * MM_TO_PT, widthMm * MM_TO_PT, heightMm * MM_TO_PT)
     // (x, y)는 PDF 좌하단 원점 — trim의 좌하단 = (bL, bB)
page.setBleedBox(0, 0, boxW, boxH)   // MediaBox = addPage 크기와 동일 (마크 도입 시에만 분리)
```

**콘텐츠 오프셋 — mm 공간에서 1회, 단일 소스** (`DrawPageContentOptions`에 `{ oxMm: bL, oyMm: bT }` 추가):

- 3패스 그리기 좌표: `xPt = (x + ox) * MM_TO_PT`, `yPt = pdfHeightPt - (yTop + oy) * MM_TO_PT - …` (기존 y-flip이 박스 높이를 이미 쓰므로 `pdfHeightPt`는 새 박스 높이가 자동 반영된다). 배경·이미지·테두리/텍스트 3개 드로우 함수가 각각 좌표를 만들므로 **세 곳 모두에 동일한 오프셋을 적용**한다(유틸 하나로).
- 스니펫: `translate((deltaXMm + ox) * MM_TO_PT, -(deltaYMm + oy) * MM_TO_PT)`. **클립은 수정하지 않는다** — 클립이 이미 `page.getWidth()/getHeight()`(= 박스)를 쓰고 있어(§2.5, B-45 계약 유지) **박스 확장만으로 자동으로 bleed 박스까지 잘리는 위치가 된다** (T5).

### 5.3 스팬 정합 (무변경 확인)

- 스니펫 추출(`crossPagePrintSnippets`)·아이템 좌표는 전부 trim 로컬 — **변경 금지**.
- 내부 bleed 0 → 두 면의 박스가 trim에서 정확히 맞닿음 → 합집합 = 완전 스프레드, 중복 0.
- 내부 bleed > 0(제본) → 각 면 박스가 거터로 확장, 두 면이 2×b만큼 겹침 — **의도된 동작** (T7).
- 회전 스팬의 `rotationDeg` 배치·선언 폭 스니펫 규칙(§14.9)도 오프셋 합성만으로 유지된다.

---

## 6. PDF — spreads 모드

### 6.1 그룹화 (extract-post-data)

출력 모드가 `spreads`면 스트림은 **행당 1레코드**를 yield 한다. 그룹화는 `buildRowTable`(`layout-element/engine` export)을 재사용한다.

```
const table = buildRowTable({ width, height, spread: spreadPages, pageStart }, pages)
// pageNumber → { row, slot, rowLocalLeftMm } — 행·슬롯이 이미 계산되어 있다
```

**행 레코드**:

```ts
export type ExtractedSpreadRecord = {
  kind: 'spread';
  /** 행 trim 박스: 좌상단 정렬 기준 (행 내 상단 오프셋 = 0 — 기존 계약) */
  widthMm: number;   // 행 내 페이지 trim 폭의 합
  heightMm: number;  // 행 내 최대 trim 높이
  /** 행 박스의 바깥 bleed: 좌 = 첫 페이지 bleedLeft, 우 = 끝 페이지 bleedRight,
      상/하 = 행 내 페이지들의 상/하 bleed (1차: 행 내 값이 동일하지 않으면 warn + max) */
  bleedMm: { left: number; top: number; right: number; bottom: number };
  /** 행 순서로 이어 붙인 드로잉 유닛 원본 (§6.2) */
  pages: Array<{
    originXMm: number;              // 행 로컬 X (rowLocalLeftMm)
    bleedMm: { left; top; right; bottom }; // 클램프 후 유효 bleed (내부 = 0)
    postData: PrintPostData[];
  }>;
  /** 스팬 스니펫 — 소유 면 복사본 1개 (전체 복사본 N개에서 1개만) */
  crossPageSnippets: PageCrossPageSnippet[]; // (§6.3)
  /** (Phase 2 선택 메타) 행에 속한 논리 페이지 번호 배열 */
  pageNumbers: number[];
};
```

**행 불변식**: `widthMm === Σ 페이지 trim 폭`. **행 내 trim 높이가 서로 다르면 warn**(1차는 상단 정렬 + 최대 높이로 처리 — 표준 간행물은 동일 크기 전제).

### 6.2 z 병합 — 기존 규칙 재사용 (새 규칙 금지)

- **페이지별로 `buildDrawUnits`를 호출한 뒤 결과 `DrawUnit[]`을 행 순서로 이어 붙인다.** 원본 `postData`를 미리 concat하면 `lastType` 캐리(테이블 z 부여, `render-pdf.ts:400-410`)가 페이지 경계를 넘어 오염된다 — **반드시 유닛 단위 병합**.
- 이어 붙인 유닛 배열에 스니펫 유닛을 더해 **안정 정렬**(`a.z - b.z`)하면: z는 `renderZIndex` 규칙 그대로, 동률은 "페이지 순 → 프레임 순"(= DOM 순서) — **새로 설계할 것이 없다 (T6).**
- 3패스(배경→이미지→테두리/텍스트) 구조는 그대로 — 패스 내 유닛 순서만 행 범위로 넓어진다.

### 6.3 스니펫 — 1회 배치 (N 복사 금지)

- `crossPagePrintSnippets`은 관여 면마다 복사본(`pageNumber`별 delta)을 낸다. **spreads 모드에서는 `pageNumber === 소유 면`인 복사본 1개만** 골라 쓴다(소유 면 로컬 delta).
- 배치 translate: `(deltaXMm + originXMm(소유 면) + ox) * PT`, `-(deltaYMm + oy) * PT` — originXMm은 행 로컬 좌표.
- **명시적 클립을 하지 않는다**(클립 대상이 "물리 면 경계"뿐이었는데 spreads 모드에는 그 경계가 없다). MediaBox가 자연스럽게 행 바깥을 자른다.
- **복사본 전부를 그리면 같은 내용이 N번 겹쳐 인쇄된다 — 반드시 1개.** (검증: S6)

### 6.4 박스·메타

```
boxW = (행 trim 폭 + 행 bleedMm.left + 행 bleedMm.right) * PT
boxH = (행 trim 높이 + 행 bleedMm.top + 행 bleedMm.bottom) * PT
page = pdfDoc.addPage([boxW, boxH])
page.setTrimBox(bL*PT, bB*PT, 행 trim 폭*PT, 행 trim 높이*PT)
page.setBleedBox(0, 0, boxW, boxH)
```

- 각 페이지 메인 아이템 오프셋: `ox = 행 bleedMm.left + originXMm(해당 페이지)`, `oy = 행 bleedMm.top`.
- 내부 경계 bleed는 `resolveEffectiveBleed`가 이미 0 클램프했다(§3.3) — 행 계산에서 다시 신경 쓰지 않는다.
- 페이지 번호 라벨 등 논리 페이지 메타는 **Phase 2(선택)**.

### 6.5 청크·스트림 호환

`renderPdf`의 `for await` 스트림은 **모드에 무관하게 "캔버스 1개 = 레코드 1개"**를 소비한다. spreads 모드는 `extract-post-data`가 행 단위로 yield하기만 하면 되고, `renderPdf`는 레코드의 `kind`에 따라 §5.2(단일 면) 또는 §6.4(행) 박스 계산과 §6.2 유닛 병합만 분기한다. 청크 저장·xref 결합(`merge-pdfs`)은 무변경.

---

## 7. TIFF (변경 없음 — 명시)

TIFF 분판은 press PDF 입력을 Ghostscript로 래스터화한다(`tiff.ts:313`). **페이지 박스(MediaBox)가 커지면 래스터 크기·분판이 자동으로 bleed를 포함한다.** pdf-gen의 TIFF 코드는 손대지 않는다 (T9). TIFF는 **현행유지** — 별도 검수·구현 항목이 없다.

---

## 8. 구현 단계와 완료 기준

각 단계 종료 시 **기존 게이트 전량 통과** + 신규 게이트 통과 후 다음 단계로 간다.

| Phase | 범위 | 완료 기준 |
|---|---|---|
| 0 | 타입·정규화·omit (§3) — 행동 변경 없음 | 기존 verify/vitest 전량 통과(회귀 0) · 직렬화 round-trip에 bleed 필드 보존/omit 확인 |
| 1 | 편집 표시 (§4): containment 게이트 확장 + 가이드 요소 + 토글 배선 | S1(회귀)·S2(표시)·S10(토글) · 성능 게이트 재측정 |
| 2 | pdf-gen pages 모드 (§5) | S3(박스 규격)·S4(스팬 정합)·S5(제본 겹침) — `render-pdf.test.ts`·`cross-page-span-print.test.ts` 확장 |
| 3 | pdf-gen spreads 모드 (§6) | S6(통짜·스니펫 1회)·S7(z 규칙) — `buildRowTable` 재사용 단위 테스트 포함 |
| 4 | 편집 UI(§4.6: 페이지 패널 모드 편집 + 면설정/면추가 bleed 섹션·미리보기 + `features.bleed` 게이트) + API 필드 전파 보증 테스트(§9) | S11(모드 편집 round-trip)·S12(저장→buildPreview→print JSON 필드 보존)·S13(다이얼로그 편집·미리보기)·S14(피처 게이트) |
| 5 | 문서 갱신 (§9 문서 행) | ENGINE.md 신설 §(bleed·출력 모드) + API.md(PageData/DocumentData/outputMode) + AGENTS.md 표 + `PAGE_MANAGEMENT.md`(§4.6) |

### 검증 스크립트·테스트 (신규)

- `packages/layout-element/scripts/verify-bleed-guide.mjs` — 가이드 표시·containment 완화·페이지 위치 불변(bleed 0/양성·안내선 on/off 조합).
- pdf-gen vitest: `render-pdf.test.ts`(박스·TrimBox/BleedBox 수치 — pdf-lib로 재판독), `extract-post-data.test.ts`(유효 bleed·클램프·행 레코드), `cross-page-span-print.test.ts`(스니펫 클립 자동 확장·spreads 1회 배치·z 동률 순서).

---

## 9. 파일 매핑

### packages/layout-element (⚠ 사전 승인 대상)

| 파일 | 변경 |
|---|---|
| `src/types/layout/page.type.ts` | `bleedTop/Right/Bottom/Left` (§3.1) |
| `src/types/layout/document.type.ts` | 문서 기본 bleed 4면 + `outputMode?` (§3.2) |
| `src/types/layout/index.ts` 등 barrels | export 정리 (RULES.md#barrels 준수) |
| `src/engine/bleed.ts` (신설, DOM-free) | `resolveEffectiveBleed` (§3.3) — engine export에 추가 |
| `src/components/layout/page.element.ts` | bleed 게터·세터·`_bleedActive`·`_refreshContainment` 단일 소스(§4.2)·가이드 요소(§4.3)·`bleedGuideVisible`·`setInnerBleedEdges` 프로퍼티 |
| `src/components/layout/document.element.ts` | `_layoutPageOrder` — pages 모드 면 간격(2×bleed, §4.5)·bleedGuideVisible 전파·인접 경계 주입·페이지 데이터 주입 경로 `_bleedActive` 훅 |
| `src/constants/defaults.ts` | 가이드 선 스타일(`BLEED_GUIDE_*_BORDER`)·z 상수 (RULES.md#z-index 등록) |
| `scripts/verify-bleed-guide.mjs` (신설) | §8 |
| `docs/ENGINE.md`·`docs/API.md`·`AGENTS.md` | §8 Phase 5 |

### packages/layout-editor (가이드 배선 + 페이지 패널/다이얼로그 UI)

| 파일 | 변경 |
|---|---|
| `src/components/toolbar/editor-mode-toolbar.tsx` 등 가이드 상태 경로 | "안내선 표시" 토글 → 페이지 `bleedGuideVisible` 전달 (§4.4) |
| `src/components/pane/page-pane.tsx` | 출력 모드 편집 UI — `pages ↔ spreads` (§4.6.1) |
| `src/components/features/features.ts` (+ `features.test.ts`) | `bleed` 필드·`DEFAULT_FEATURES`/프로파일 갱신 (§4.6.3) |
| `src/components/dialog/page-setting-dialog.tsx` | 재단 여백 섹션(4면) + 컬럼 프리뷰 밴드 표시 (§4.6.2) |
| `src/components/dialog/page-add-form.tsx`·`page-add-spec.ts`·`src/components/frame/paper-size.ts` | 면추가 사양에 4면 bleed 입력 (§4.6.2) — 용지 규격·여백 영역 확장 |
| `src/components/dialog/page-add-preview.tsx` | `previewPageData`에 bleed 포함 + 중첩 viewer `bleedGuideVisible` 전달·컨테이너 클립 해제 (§4.6.2) |
| `docs/FEATURES.md`·`docs/PAGE_MANAGEMENT.md` | 필드·게이팅 포인트 표·§4.6 계약 갱신 (Phase 5) |

### apps/pdf-gen

| 파일 | 변경 |
|---|---|
| `src/document-pdf/extract-post-data.ts` | 레코드 `bleedMm`·spreads 모드 행 그룹화(`buildRowTable` 재사용)·스니펫 소유 복사본 선별 (§5.1·§6.1·§6.3) |
| `src/document-pdf/render-pdf.ts` | 박스·오프셋·setTrimBox/setBleedBox(§5.2)·행 유닛 병합 분기(§6.2·§6.4) |
| `src/document-pdf/types.ts` | `ExtractedPageRecord`/`ExtractedSpreadRecord` |
| `src/document-pdf/generate-document-pdf.ts` | 모드 판정 `pageData.outputMode ?? 'pages'` — **호출부 인자 없음** (문서가 단일 소스, §1.3) |
| 테스트 3종 | §8 |

### apps/cts/api — 필드 전파 보증 (in-scope)

**확인된 사실** (설계서 작성 시점 코드 검증 — 전파는 **이미 성립한다**):

| 경로 | 근거 |
|---|---|
| 저장 스키마 | `savePageLayoutSchema`의 `pageData: z.record(z.string(), z.unknown())` (`packages/cts/dto/src/page-layout/page-layout.schema.ts:50-51`) — loose라 신규 필드가 strip되지 않는다 |
| 문서 조립 | `buildPreview`(`apps/cts/api/src/modules/editor/page-layout/initial-layout-builder.ts`) → `normalizeDocumentData`(`{ ...raw }` 스프레드) → `setDocumentChildren`(`layout-document.ts:429-435`, `{ ...doc }` 스프레드) — 최상위 신규 필드 보존 |
| 파생 타입 | `DocumentSkeleton = Omit<DocumentData, …>` (`layout-document.ts:377`) — 신규 DocumentData 필드 자동 포함 |
| MCP 도구 | `mcp/page-layout/tools/*`에 문서 JSON 엄격 스키마 없음(확인) — 자연 통과 |

과제는 구현이 아니라 **회귀 방지 고정**이다:

| 항목 | 내용 |
|---|---|
| 전파 회귀 테스트 (신규) | 저장 → `buildPreview`(광고 병합 포함) → print-control JSON에 `bleed*`·`outputMode` 존재·값 일치 (S12) — `setDocumentChildren` 스프레드·`normalizeDocumentData` 보존을 테스트로 고정 |
| MCP tool description | 문서 구조를 기술하는 설명문에 신규 필드 언급 (선택) |
| DTO | **무변경** — loose 스키마 확인 완료 |

### 현행유지 — 변경 금지

| 대상 | 근거 |
|---|---|
| **PrintControl 파이프라인** | 면 단위 레코드·상태·버전·`%P` 파일명 무변경 (§1.3) — 모드는 문서 파일이 소유 |
| **TIFF (`tiff.ts`)** | press PDF 박스 상속 (T9) |
| **DB 스키마** | 변경 없음 — 모드·bleed는 전부 문서 JSON 안에 존재 |

---

## 10. 수용 기준 (검증 에이전트용)

기계적 대체 검증("코드에 필드가 있다")은 무효다. **아래 시나리오를 실제로 수행·관찰**해서 판정한다. 실패 시 어느 목표 명제(T1~T10)가 파솄됐는지 보고한다.

| # | 시나리오 (목표) | 절차 | 기대 결과 | 측정 |
|---|---|---|---|---|
| S1 | 회귀 무손상 (T1·T8) | bleed·outputMode 없는 기존 문서 로드→렌더→직렬화→PDF | 화면 rect/DOM 스냅샷·직렬화·PDF가 구현 전과 byte 동일 | 기존 게이트 전량 + 스냅샷 대조 |
| S2 | 편집 표시 (T2·T3) | bleed 4면 3mm 문서 로드 (안내선 on) | 페이지 위치·스팬 rect 불변 · 밴드 콘텐츠 클립 없이 표시 · trim/bleed 가이드 라인 표시 | `verify-bleed-guide.mjs` + 수동 관찰 |
| S3 | pages PDF 규격 (T4) | S2 문서로 PDF 생성 | 페이지 박스 = trim+bleed, `TrimBox`=(bL,bB,W,H), `BleedBox`=`MediaBox`=(0,0,W+bL+bR,H+bT+bB), 콘텐츠가 (bL,bT) 이동 | pdf-lib 재판독 수치 검증 |
| S4 | 스팬 정합 (T5) | 걸침 프레임(내부 bleed 0) 문서 → pages PDF | 두 면 PDF에서 스팬이 trim 경계에서 정확히 분할·연속(합집합 완전·중복 0) | 스니펫 좌표·클립 범위 테스트 |
| S5 | 제본 겹침 (T7) | 내부 bleed 3mm 양측 → pages PDF | 두 면 PDF가 거터에서 겹치고 **합집합에 빈틈 없음** | 좌표 범위 계산 테스트 |
| S6 | spreads 통짜 (T6) | 걸침 포함 2면 스프레드 → spreads PDF | PDF 페이지 수 = 행 수 · 내부 경계 무클립(연속) · **스니펫 1회 배치**(중복 그리기 0) · 바깥에만 bleed | 텍스트/이미지 draw 연산 카운트·박스 검증 |
| S7 | spreads z (T6) | 이웃 면 고-z 프레임 + 걸침 → spreads PDF | 고-z 프레임이 스팬 위에 그려짐 (기존 renderZIndex 규칙) | draw 순서 테스트 (`buildDrawUnits` 행 병합) |
| S8 | TIFF 상속 (T9) | S3 산출 press PDF → TIFF 분판 | 래스터 크기 = trim+bleed (TIFF 코드 무변경) | gs 산출 크기 확인 |
| S9 | round-trip (T8) | bleed 문서 주입→저장→재로드→재저장 | 직렬화 byte 동일 · 모두 0으로 소거 시 원본과 동일 | byte 대조 |
| S10 | 토글 (T3) | S2 상태에서 안내선 off | 가이드 라인만 숨김 · 밴드 콘텐츠는 표시 유지 · 렌더 결과(가이드 외) 불변 | `verify-bleed-guide.mjs` |
| S11 | 모드 편집 round-trip (T10) | 페이지 패널에서 `pages → spreads` 전환 → 저장 → 재로드 → PDF 생성 | 문서 데이터 round-trip 보존 · PDF 페이지 수가 면 수 → 행 수로 변화 | 데이터 검사 + pdf-lib 페이지 수 |
| S12 | API 필드 전파 (T1·T4·T10) | bleed·outputMode 설정 문서 저장 → 송고(`buildPreview`) → print-control JSON 판독 | `bleed*`·`outputMode`가 print JSON에 존재·값 일치 | 통합 테스트 (apps/cts/api) |
| S13 | 다이얼로그 편집·미리보기 (T1·T3) | 기본 프로파일(개발 중 CTS 포함)에서 면추가·면설정 다이얼로그에 bleed 4면 입력 | 섹션 표시 · 미리보기(중첩 viewer)에 밴드·재단선이 값 입력마다 실시간 반영 · 확정 시 페이지 데이터에 bleed 기록(omit-when-zero) | 수동 관찰 + 데이터 검사 |
| S14 | 피처 게이트 (T1) | `features={NEWSPAPER_PROFILE}`로 동일 다이얼로그 열기 | bleed 섹션·미리보기 밴드 **비노출**(조건부 렌더링) · 이미 기록된 bleed 데이터는 열람·렌더·인쇄에 그대로 유지(데이터 비게이트) | `features.test.ts` + 수동 관찰 |
| S15 | 내부 bleed 미표시 (InDesign 정합, T3) | 2면 스프레드(양면 bleed > 0, 안내선 on) | **바깥 변에만** bleed 가이드(점선)·trim 실선. **내부(거터) 변에는 가이드 없음**(내부 bleed 표시 0 클램프) | `verify-bleed-guide.mjs` (바깥 dashed / 내부 none 검증) |

**판정 원칙**: S1~S15 전부 성립해야 목표 달성. 예: S3 실패 = "PDF가 여전히 trim 크기"(T4 파손), S6에서 중복 그리기 발견 = 스니펫 N회 배치(§6.3 위반), S12 실패 = 조립 경로에서 필드 소실(§9 API 전파 보증 위반), S14에서 데이터가 함께 숨겨짐 = 데이터 비게이트 위반(§4.6.3), S15에서 내부 변에 bleed 가이드가 그려지면 InDesign 비정합(§4.3/§4.5 위반).

---

## 11. DO NOT (금지 목록)

1. **페이지 요소 리사이즈·재배치 금지** — trim 박스가 곧 레이아웃 계약이다. bleed 때문에 키우면 스프레드 무갭·스팬 연속이 깨진다 (§4.1).
2. **엔진 좌표계에 bleed 오프셋 주입 금지** — 편집·엔진 계산은 trim 로컬 불변. 오프셋은 pdf-gen 좌표 변환 계층에서만 (T2).
3. **containment 완화 값 임의 변경 금지** — 스팬 경로가 검증한 `'style'` 단일 소스만. `'layout style'` 실험은 별도 검증 후 단일 소스에서 교체 (§4.2).
4. **spreads 모드에서 스니펫 N회 배치 금지** — 소유 면 복사본 1개만 (§6.3).
5. **원본 postData 행 concat 금지** — `lastType` 캐리 오염. 유닛(`DrawUnit`) 단위로 병합한다 (§6.2).
6. **새 z 규칙 금지** — `renderZIndex` + 안정 정렬 재사용. 동률은 페이지 순→프레임 순 (§6.2).
7. **스프레드별·매체별·출력 작업별 모드 설정 금지** — 단일 소스는 `DocumentData.outputMode` (T10). pdf-gen 호출부에 모드 인자를 추가하는 것도 금지 (§1.3).
8. **마크·슬러그·별색 구현 금지** — 범위 밖 (§1.5).
9. **bleed=0 문서의 byte 변경 금지** — omit-when-zero·기본 `pages`·기존 경로 무변경 (T8).
10. **TIFF 코드 수정 금지** — PDF 상속으로 자동 (T9).
11. **가이드에 채움(fill)·절단선 표현 금지** — 라인만, 내부(거터) 변에는 가이드를 그리지 않는다 (§4.3, InDesign 정합).
12. **PrintControl 파이프라인 수정 금지** — 모드 때문에 면 단위 레코드·상태·`%P` 파일명을 바꾸지 않는다 (§1.3·T10).
13. **호스트 스니핑 금지** — CTS/DTP 분기는 `features`(프로파일)로만 한다. 컴포넌트가 호스트 종류를 하드코딩으로 판별하지 않는다 (§4.6.3, FEATURES.md §4).
14. **피처 OFF의 데이터 게이트 금지** — `features.bleed === false`는 편집 진입점 비노출만 담당한다. 이미 기록된 bleed의 렌더·가이드·인쇄를 숨기거나 소거하지 않는다 (§4.6.3, FEATURES.md 전수 원칙).

---

## 부록 A. 결정 이력 (설계 대화에서 확정된 사항)

| 결정 | 내용 |
|---|---|
| bleed 단위 | 면(PageData) 4면 개별값 · 문서 필드는 새 페이지 기본값(padding 패턴 동일) |
| 좌표 불변 | 엔진·편집 좌표계는 trim 유지, bleed는 출력 경계 문제 — 페이지 리사이즈 금지 |
| 편집 표시 | paint 완화 게이트 통합(`span \|\| bleed`), 가이드는 "안내선 표시" 토글에 종속(표시만, 클립 아님) |
| 내부 bleed | 기본 0(접힘). 무선 제본용 >0 허용(pages 모드) — 겹침은 의도된 동작, 제본이 은폐 |
| bleed 편집 UI | 면설정/면추가 다이얼로그 소유 + 미리보기(중첩 viewer 가이드 재사용). 노출 게이트 `features.bleed` — NEWSPAPER_PROFILE 최종 false(CTS 오프셋 기반·불필요), DEFAULT true라 **개발 중 노출** (2026-11-22 추가) |
| 출력 모드 | **문서 속성 단일 소스** — 페이지 패널에서 편집(§4.6.1). 호스트별 기본값(CTS 'pages' / DTP 'spreads')은 문서 생성 시 기록. 매체별·출력 작업별 설정 없음 |
| spreads z | 새 규칙 없음 — 기존 `renderZIndex`·`buildDrawUnits` 안정 정렬 재사용 |
| 스니펫 | pages: 박스(=클립) 확장으로 자동 정합 · spreads: 소유 복사본 1회 배치 |
| TIFF | PDF 상속, 무변경(현행유지) |
| API/DTO | 전파는 기존 spread 기반 코드로 이미 성립 — 회귀 테스트로 고정 (§9, in-scope) |
| 현행유지 | PrintControl 파이프라인·TIFF·DB 스키마 — 무변경 (2026-11-22 개정: 호스트 후순위 정책 취소) |
