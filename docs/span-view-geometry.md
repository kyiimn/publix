# 걸침 프레임 뷰·물리 좌표 정합 설계 — pages 모드 bleed 간격하에서 스팬 편집 정합성 복원

> 문서 지위: **구현 직전 설계서(implementation-ready)**. 본 문서만 읽고 구현에 착수할 수
> 있도록 좌표 모델·정확한 변경 지점·코드 사양·테스트 계획을 모두 포함한다.
>
> 대상 패키지: `packages/layout-element` (서브모듈 — 별도 리포지토리에서 커밋 후 메인
> 리포지토리의 서브모듈 포인터를 갱신한다). 관련 문서:
> [`bleed-and-spread-output.md`](./bleed-and-spread-output.md),
> `packages/layout-element/docs/ENGINE.md` §14(걸침)·§18(bleed),
> `packages/layout-element/docs/FRAME_HISTORY.md` §14.

---

## 0. 요약

커밋 `3fcb6e5`(layout-element) / `5ea71d5e`(메인)이 pages 출력 모드의 편집 화면에
인접 면 간격(bleed 합)을 추가하면서, 걸침(스팬) 프레임 드래그·리사이즈·전환 편집
전체가 오동작한다. 원인은 **화면(DOM) 배치 좌표와 걸침 기하(순수 mm) 좌표가 갈라졌는데,
편집 컨트롤러의 px↔mm 변환 브리지가 이 둘을 동일하다고 가정**하기 때문이다.

본 설계는 좌표계를 둘로 정의하고(**물리 = 무갭, 뷰 = pages 모드 간격 포함**), 편집 브리지·DOM 걸침 계산(`resolveCrossPage`·`DocumentEngine._buildForeignOverlays` 등)·커서 히트테스트를 뷰 인식(view-aware)으로 통일한다. **저장 데이터 모델·인코더(`buildRowTable`·`encodeSpan*`)·인쇄 스니펫(`crossPagePrintSnippets`)·`pdf-gen` 출력은 무갭 물리로 유지**한다(`DocumentEngine.viewGutterEnabled` 기본 `false`, DOM 호스트만 `true`). 변경은 소스 9개 파일(+ `engine/index.ts` barrel export)과 테스트·검증 파일로 완결된다.

---

## 1. 배경

### 1.1 결함 증상

재현 조건: `outputMode === 'pages'`(기본값) **&&** 면 bleed > 0. bleed가 0이거나
`'spreads'` 모드면 발생하지 않는다.

| #   | 증상                                                                     |
| --- | ------------------------------------------------------------------------ |
| ①   | 일반 프레임을 드래그해 걸침 프레임으로 전환하면 **크기가 변함**              |
| ②   | 걸침 프레임을 소유 면 쪽으로 드래그해 일반 프레임로 되돌리는 **전환이 안 됨** |
| ③   | 걸침 프레임의 이동/리사이즈가 **드랍 시 원래대로 되돌아감**                  |
| ④   | 걸침 전환 시 프레임이 **의도한 Y 좌표와 다른 위치에 착지**                    |
| ⑤   | 걸침 전환 시 걸침 면의 **단(단란 경계)에 정렬되지 않음**                      |

이 증상군은 걸침 구현 직후 발생했던 결함(FRAME_HISTORY B-16·B-19~B-25·B-31~B-37)과
동일하다 — 당시 수정들의 전제였던 "DOM 실측 == 기하"가 다시 깨졌기 때문이다(§2.5).

### 1.2 근본 원인

bleed 간격 커밋은 `_layoutPageOrder`(DOM 배치)에만 인접 면 간격을 추가하고 기하
(`buildRowTable`)는 무갭을 유지했다. 커밋 메시지의 "표시용 — 걸침 프레임 기하 무변경"
가정이 거짓이다. 편집 컨트롤러는 **DOM 실측 px에서 행-로컬 mm를 유도**하며, 그 변환식이
`뷰 거리 = 물리 행-로컬 mm`라고 단정하기 때문에, "표시용" 간격이 모든 걸침 판정에
그대로 유입된다. 오염량은 `Δ = Σ(포인터/프레임 왼쪽에 있는 거터)`, 즉 거터마다
`bleedRight(좌면) + bleedLeft(우면)`씩 누적된다.

**증거 체인(현재 HEAD 기준 줄번호 — 함수명이 안정 식별자):**

| 파일 | 위치 | 내용 |
| --- | --- | --- |
| `src/components/layout/document.element.ts` | `_layoutPageOrder` (≈842~875) | pages 모드 인접 면 간격을 colStarts에 반영 → DOM `style.left`(≈898) |
| `src/engine/cross-page-geometry.ts` | `buildRowTable` (151~161) | 면 간격 **0** 가정 colStarts → `RowPageEntry.leftMm`. 주석 계약 "leftMm = `_layoutPageOrder`의 colStarts[pos]"(61) 단방향 훼손 |
| `src/edit/span-edit-context.ts` | `buildSpanRowContext` (137~141) | `originLeft`(DOM px) ↔ `originLeftMm`(기하 mm) 원점 페어링 |
| `src/edit/layout-edit-controller.ts` | 3685·3926·4822 | `rowMm = originLeftMm + screenPxToMm(domX − originLeft)` — 뷰 거리를 물리 mm로 직독 |
| `src/edit/insert-controller.ts` | 591~594(순방향)·617~618(역방향 프리뷰) | 동일 패턴 |
| `src/engine/document-engine.ts` | 320~446·693·1004 | 스팬 렌더(`resolveCrossPage`)와 `foreignOverlays`가 무갭 `leftMm`만 소비 → DOM 뷰에서 걸침면 단보다 `gap`만큼 짧고 회피 영역이 어긋남 (`crossPagePrintSnippets`는 무갭이 정상) |
| `src/edit/edit-manager.ts` | `resolvePageAtPoint` (421~439) | DOM 면 rect만 검사해 뷰 거터 구간에서 `null` 반환 → 일반 reparent/축소 폴백 시 타 면 미인식 |
| `src/engine/cross-page-geometry.ts` | `lineIndexAt` (232~235) | `Math.floor` 사용 — 일반 이동(`_computeNewPosition`)·reparent(`snapMmToGrid`)의 `Math.round`와 1라인 불일치 |
| `apps/pdf-gen/src/document-pdf/extract-post-data.ts` | 30~33(pages)·249~252(spreads) | PDF는 이미 모드별 bleed 위상 정합(정상 — 반드시 무갭 유지) |
| `src/engine/bleed.ts` | 8 (T2 주석) | "bleed는 레이아웃 좌표를 바꾸지 않는다" — 데이터·인쇄 물리 좌표는 유지, 뷰에만 거터 존재 |

---

## 2. 좌표 모델 (규범)

### 2.1 물리 좌표계 P — 데이터·인코더·인쇄의 단일 기준 (무갭)

물리적으로 인쇄물의 면은 **인접**하며, bleed는 이웃 면의 trim 영역을 덮는 방식으로
존재한다. pages 모드에서 각 면의 PDF는 trim+bleed 박스에서 잘리고, 좌면의 우측
bleed 우단과 우면의 좌측 bleed 좌단이 정확히 맞물린다(bleed-and-spread-output §1,
T5). 따라서 무갭은 데이터 모델·인코더·PDF 인쇄의 올바른 기준이다.

**P 소비자(무갭 유지):** 프레임 선언 데이터(면-로컬), `buildRowTable`·
`RowPageEntry.leftMm`, 인코더 일체(`encodeSpan*`), 클램프(`clampSpanMoveToRow`),
**인쇄 스니펫(`DocumentEngine.crossPagePrintSnippets`, `pdf-gen`)**,
z-order(`buildZOrderDocument`·`normalizeSpanZ`).

### 2.2 뷰 좌표계 V — pages 모드 편집 화면 배치 및 편집기 스팬 렌더

`_layoutPageOrder`는 pages 모드에서 인접 **점유** 칼럼 쌍 사이에
`bleedRight(좌면) + bleedLeft(우면)` 만큼의 간격(거터)을 띄운다. spreads 모드는
간격이 없다(접힘).

걸침 프레임은 DOM상 `ownerPage`의 자식으로 배치되므로, **편집 화면(뷰)에서 스팬 우단이
걸친 면의 단 경계에 정렬되고 타 면 오버랩 회피가 DOM상 실제 위치와 일치하려면**,
편집기 스팬 렌더(`resolveCrossPage`에 뷰 거터 전달)와 `foreignOverlays`의 면 간 `dx`도
뷰 좌표계 V를 따라야 한다:

```
view_x = physical_x + cumGutters(점이 속한 면의 왼쪽 누적 거터)
spanWidthMm(view) = (terminal.leftMm + cum[terminal] - (owner.leftMm + cum[owner])) + endLocalMm - startLocalMm
```

> **주의 (인쇄와의 분리):** `DocumentEngine`은 기본적으로 `viewGutterEnabled = false`(P: 무갭)이며,
> `LayoutDocumentElement`만 `viewGutterEnabled = true`를 켠다. Node 기반 `pdf-gen`(`extract-post-data.ts`)은
> `viewGutterEnabled = false`를 그대로 유지하므로 `pages` 모드 PDF 출력과 기존 회귀 테스트는
> byte-identical하다. (단, `pages` + `bleed > 0` 문서에서 편집 화면 스팬은 거터를 가로지르며 양 끝이 단에 정렬되므로,
> 거터 폭만큼 무갭 인쇄(`pages` PDF)와 스팬 내부 줄바꿈 폭이 차이날 수 있다 — 이는 §3.1 대안 비교 참조.)

**불변식 I-1 (핵심): 면-로컬 좌표는 V ≡ P.** 뷰 변환은 면 *사이* 오프셋만 바꾸고
면 내부 좌표계를 건드리지 않는다. 프레임 선언 좌표·그리드·면 내부 배치는 두 좌표계에서
동일하다.

### 2.3 불변식 요약

| ID  | 불변식                                                                              |
| --- | ----------------------------------------------------------------------------------- |
| I-1 | 면-로컬 좌표: 뷰 ≡ 물리 (뷰는 면 사이만 밀어낸다)                                       |
| I-2 | 면 위 점: `viewX = physX + cum[i]` (`i` = 점이 속한 면, `cum[i]` = 그 면 왼쪽 누적 거터)  |
| I-3 | 거터 뷰 구간 `(viewRight_i + EPS, nextViewLeft + EPS)`은 단조 폴딩되어 물리상 **면 `i+1` 좌단(`leftMm[i+1] + EPS`)**에 귀속된다. 경계 `viewRight_i` 이하는 면 `i`, `nextViewLeft` 이상은 면 `i+1` 소속으로 `pageAtRowX`와 역전 없이 일치한다 |
| I-4 | Y축: 뷰 간격은 수평만 존재한다(`originTop`/`originTopMm` 무변경). 단, 정적 Y 스냅(`lineIndexAt`)은 일반 이동/reparent와 동일하게 **`Math.round`**를 사용해 전환 시 1라인 점프를 제거한다 |
| I-5 | 프리뷰 ≡ 커밋(C-5 유지): 인코더 입력은 **물리**, DOM inline/오버라이드 출력(소유 면 전환 `offsetMm`·`spanWidthMm` 포함)은 **뷰** 기준으로 일치한다 |

### 2.4 bleed 위상 (모드별 — 요구사항)

- **면 사이(거터) 변**: pages → 유지(각 면이 별도 PDF라 자기 bleed 보유) /
  spreads → 0(접힘 — `resolveEffectiveBleed`의 `spreadsMode + innerEdges` 클램프).
- **가장 바깥 좌우 변·상하 변**: **항상 유지**(어떤 모드에서도 클램프 없음).
- 거터 값은 상수 `2×bleed`가 아니라 **쌍(pair)별 합**이다(비대칭 bleed 허용).
- 단일 소스: `engine/bleed.ts`의 `resolveEffectiveBleed` — 본 설계가 추가하는
  거터 산출 함수도 이것을 소비한다(§4.1).

### 2.5 기존 계약과의 관계

| 계약 | 조치 |
| --- | --- |
| C-1 "`leftMm` = `_layoutPageOrder` colStarts" | **재정의**: `colStarts(뷰) = leftMm(물리) + cum[i]`. `RowPageEntry.leftMm` 주석 정정(§10) |
| C-5 "프리뷰 ≡ 커밋" | 유지 — 브리지가 물리를 공급하면 자동 회복 |
| T2 "bleed는 레이아웃 좌표를 바꾸지 않는다" (`bleed.ts:8`) | 유지 — 데이터·기하는 계속 무갭. 간격은 뷰 전용임을 문서에 명시 |
| §4.5 "간격은 순수 표시용…기하 무변경" | **정정** — 편집 파이프라인이 DOM을 소유하므로 순수 표시용이 아니다(§10) |

---

## 3. 수정 개요

### 3.1 설계 선택지 비교 — 왜 브리지 + 뷰 거터(V) 분리인가

| 대안 | 장점 | 한계 / 판단 |
| --- | --- | --- |
| **안1: `buildRowTable`에 직접 간격 포함** | 한 테이블만 관리 | ① `pageAtRowX` 면 범위에 '구멍'(거터 구간)이 생겨 인코더 전체 수정 필요 ② `pdf-gen`(`extract-post-data.ts`·`crossPagePrintSnippets`) 인쇄 계약(S4~S6) 오염 |
| **안2: 편집 화면 면 간격 `0` 복원 (InDesign Spread View)** | V ≡ P로 모든 좌표/줄바꿈 일치 | `bleed-and-spread-output.md` §4.5가 의도한 "`pages` 모드 면 간격(`2×bleed`) 시각 분리"를 포기해야 함 (별도 제품 결정 시 채택 가능) |
| **채택안(본 설계): 물리 테이블 P 유지 + 뷰 거터(`RowGutters`)를 브리지·뷰 렌더(`viewGutterEnabled`)에만 주입** | `pdf-gen`·인코더·데이터 무손상, 편집 화면에서 `pages` 간격과 단 경계 정렬·오버랩 정합 동시 달성 | 편집기 `DocumentEngine`만 `viewGutterEnabled = true` 사용 (인쇄용 `DocumentEngine`은 `false` 유지) |

### 3.2 변경 범위

| 파일 | 변경 | §  |
| --- | --- | --- |
| `src/engine/bleed.ts` | `resolveEffectiveBleed` 파라미터 widening + **`pairGutterMm` 신규** | 4.1 |
| `src/engine/cross-page-geometry.ts` | **`RowGutters`·`buildRowGutters`·`viewXToPhysicalX`·`physicalXToViewX`·`pageViewLeftMm` 신규**, `lineIndexAt` `Math.round` 통일 (+ `engine/index.ts` export) | 4.2 |
| `src/engine/cross-page-span.ts` | `resolveCrossPage`에 선택적 `gutters?: RowGutters` 파라미터 추가 (`spanWidthMm`·`offsets` 뷰 거터 반영) | 4.2b |
| `src/engine/document-engine.ts` | `viewGutterEnabled` 플래그(기본 `false`) 추가 — `_resolveCrossPage`·`refreshForeignOverlayPreview`·`_buildForeignOverlays`에 행별 `RowGutters` 반영 (`crossPagePrintSnippets` 무변경) | 4.2c |
| `src/edit/span-edit-context.ts` | `SpanDocEngine.data`·`SpanRowCtx` 확장, `buildSpanRowContext`에서 거터·변환·`pageViewLeftMm` 조립 | 4.3 |
| `src/edit/layout-edit-controller.ts` | 브리지 교체(`_spanResizePreview`·`_applySpanResize`·`_spanDropRect` 양단 변환) + `resolveCrossPage` `gutters` 전달 + 소유 면 전환 `offsetMm` 뷰 거터 반영 | 4.4 |
| `src/edit/insert-controller.ts` | `_spanPreviewPx` 순방향(`x1`·`x2`) + `resolveCrossPage` `gutters` 전달 + 역방향 `pageViewLeftMm` | 4.5 |
| `src/edit/edit-manager.ts` | `resolvePageAtPoint`에서 `pages` 모드 인접 면 사이 bleed 거터 구간을 `I-3`에 맞춰 우측 면으로 해석(일반 reparent 폴백 일관화) | 4.5b |
| `src/components/layout/document.element.ts` | `_layoutPageOrder` 거터 산출을 `pairGutterMm` 단일 소스로 교체 + 엔진 생성 시 `viewGutterEnabled = true` 설정 | 4.6 |

**무변경 경로(근거 → §4.7):** `_tryReparent`·`_snapCrossPageStaticPreview`·`_aabbCenterToOriginMm`(면-로컬), `_spanDragBounds`(뷰 DOM), `buildRowTable`·인코더(`encodeSpan*`, `lineIndexAt` 제외)·클램프(`clampSpanMoveToRow`, `clampRectToRow`)(물리), `pdf-gen` 전체, `crossPagePrintSnippets`, z-order.

---

## 4. 구현 사양

> 아래 코드의 JSDoc은 규칙(RULES.md — `@param`·`@returns`·`@throws` 예외 없이, 분기가
> 많으면 `@example`)을 그대로 반영한다. 구현체는 JSDoc을 포함해 그대로 옮긴다.
> 줄번호는 현재 HEAD 기준 참고치이고, **함수명이 안정 식별자**다.

### 4.1 `src/engine/bleed.ts` — 거터 값 단일 소스

**(a) `resolveEffectiveBleed` 파라미터 widening** — `pairGutterMm`이 PageData 일부만
받아도 소비할 수 있게 입력 타입을 넓힌다(기존 호출부 — pdf-gen 2곳 — 은 `PageData`를
그대로 전달하므로 비파괴).

```ts
/** bleed 필드만 읽는 소스 — `PageData` 전체 없이 유효 bleed를 해석할 수 있는 최소 형. */
export type BleedSource = Pick<PageData, 'bleedTop' | 'bleedRight' | 'bleedBottom' | 'bleedLeft'>;

// resolveEffectiveBleed 시그니처: (page: PageData, ...) → (page: BleedSource, ...)
// 본체는 무변경 (4개 bleed 필드만 읽는다).
```

**(b) `pairGutterMm` 신규** — 인접 두 면 사이의 **뷰 거터**(mm). `_layoutPageOrder`(뷰
배치)와 `buildRowGutters`(기하 ↔ 뷰 변환)가 같은 값을 소유하게 하는 단일 소스다.

```ts
/**
 * pages 출력 모드에서 인접 두 면 사이의 뷰 거터(mm)를 산출한다.
 *
 * 각 면이 trim+bleed 박스를 가진 별도 PDF 페이지가 되는 pages 모드에서는 편집 화면의
 * 면 간 간격이 좌면의 우측 bleed + 우면의 좌측 bleed(비대칭 허용)다. spreads 모드는
 * 접힘이므로 간격이 없다(0). 바깥 좌우 변·상하 bleed는 이 계산에 등장하지 않는다 —
 * 면 원점을 밀지 않고 바깥으로 넘치므로 뷰 거터에 관여하지 않는다.
 *
 * 이 함수가 `_layoutPageOrder`(DOM 배치)와 `buildRowGutters`(§4.2) 양쪽의 유일한
 * 거터 산출 경로다 — 두 경로의 값 발산을 구조적으로 봉쇄한다.
 *
 * @param left - 좌측 면의 bleed 데이터 (유효 bleed는 `resolveEffectiveBleed`가 해석)
 * @param right - 우측 면의 bleed 데이터
 * @param outputMode - 문서 출력 모드. undefined면 'pages' (DocumentData.outputMode 계약)
 * @returns 뷰 거터(mm). spreads 모드 또는 bleed 0이면 0. 항상 0 이상
 * @throws 없음 — 음수·비숫자는 `resolveEffectiveBleed`가 0으로 클램프한다
 *
 * @example
 * ```ts
 * // pages 모드 — 좌면 bleedRight 3mm + 우면 bleedLeft 2mm (비대칭)
 * pairGutterMm({ bleedRight: 3 }, { bleedLeft: 2 }, 'pages');  // → 5
 * // spreads 모드 — 접힘: 간격 없음
 * pairGutterMm({ bleedRight: 3 }, { bleedLeft: 2 }, 'spreads'); // → 0
 * ```
 */
export const pairGutterMm = (
  left: BleedSource,
  right: BleedSource,
  outputMode: 'pages' | 'spreads' | undefined,
): number => {
  if ((outputMode ?? 'pages') !== 'pages') return 0;
  const gap = resolveEffectiveBleed(left).right + resolveEffectiveBleed(right).left;
  return gap > 0 ? gap : 0;
};
```

### 4.2 `src/engine/cross-page-geometry.ts` — 행 거터 테이블·좌표 변환·`lineIndexAt`

모두 순수 함수(mm, DOM-free — Node 검증 가능). `engine/index.ts` barrel에 신규
5심볼(`RowGutters`·`buildRowGutters`·`viewXToPhysicalX`·`physicalXToViewX`·`pageViewLeftMm`)을
추가 export 한다.

```ts
/**
 * 스프레드 행의 뷰 거터 테이블 — 뷰↔물리 x 변환의 단일 소스 (§2.2 뷰 모델).
 *
 * `rowPages`는 pos 오름차순(`rowPagesOf` 산출물)을 전제한다.
 */
export interface RowGutters {
  /** pair[i] = rowPages[i]와 rowPages[i+1] 사이 뷰 거터(mm). 슬롯이 비인접(pos 차이 > 1)이면 0 */
  readonly pair: readonly number[];
  /** cum[i] = rowPages[i] 왼쪽 누적 거터(mm). cum[0] = 0, cum[i+1] = cum[i] + pair[i] */
  readonly cum: readonly number[];
}

/**
 * 행의 면 엔트리에서 뷰 거터 테이블을 구축한다.
 *
 * 거터는 점유 칼럼이 **인접**(pos 차이 1)한 쌍에만 존재한다 — `_layoutPageOrder`의
 * 간격 반영 조건과 동일하다(빈 슬롯에는 거터가 없다). 값 산출은 `pairGutterMm`
 * 단일 소스(§4.1)를 소비한다.
 *
 * @param rowPages - pos 오름차순 행 면 엔트리
 * @param outputMode - 문서 출력 모드 (undefined → 'pages')
 * @returns 거터 테이블. rowPages 길이 1이면 pair 빈 배열·cum [0]
 * @throws 없음
 */
export const buildRowGutters = (
  rowPages: ReadonlyArray<RowPageEntry>,
  outputMode: 'pages' | 'spreads' | undefined,
): RowGutters => {
  const pair: number[] = [];
  const cum: number[] = [0];
  for (let i = 0; i + 1 < rowPages.length; i++) {
    const adjacent = rowPages[i + 1].pos === rowPages[i].pos + 1;
    const g = adjacent
      ? pairGutterMm(rowPages[i].pageData, rowPages[i + 1].pageData, outputMode)
      : 0;
    pair.push(g);
    cum.push(cum[i] + g);
  }
  return { pair, cum };
};

/**
 * 뷰 행-로컬 x(mm)를 물리 행-로컬 x(mm)로 단조 변환한다 (뷰 → 물리).
 *
 * 각 인접 면 쌍 `(i, i+1)`에 `gap > 0`인 거터가 있을 때:
 * - 면 `i` 우단 허용오차 이하(`viewXMm <= viewRight_i + EPS`): `cum[i]`만 차감해 면 `i`에 남긴다.
 * - 거터 내부 `(viewRight_i + EPS, nextViewLeft + EPS]` 구간(면 `i+1` 뷰 좌단 경계밴드 포함):
 *   단순 `viewXMm - cum[i+1]`은 `[leftMm[i+1] - EPS, leftMm[i+1]]`을 만들어 `pageAtRowX`가
 *   좌측 면 `i`로 역전 판정하고 값도 뒤로 뛴다. 이를 막기 위해 물리 `rowPages[i+1].leftMm + EPS + 1e-3`
 *   으로 단조 폴딩(I-3)한다 — 항상 `pageAtRowX`가 면 `i+1`을 반환하고 비감소 단조성이 보장된다.
 * - `gap <= 0`인 쌍은 거터가 없으므로 건너뛴다(`bleed = 0` / `'spreads'`에서 입력 그대로 반환).
 *
 * @param rowPages - pos 오름차순 행 면 엔트리
 * @param gutters - `buildRowGutters` 산출물
 * @param viewXMm - 뷰 행-로컬 x (mm)
 * @returns 물리 행-로컬 x (mm). rowPages가 비면 입력을 그대로 반환
 * @throws 없음
 *
 * @example
 * ```ts
 * // 2면(각 190mm, 물리 인접), pages 모드, 거터 5mm: 뷰 면0=[0,190], 거터=(190,195), 뷰 면1=[195,385]
 * // 뷰 100(면0 내부) → 물리 100
 * // 뷰 190(면0 우단) → 물리 190 (`pageAtRowX` → 면0)
 * // 뷰 192(거터 내부) → 물리 190.021 (`rowPages[1].leftMm + EPS + 1e-3`, `pageAtRowX` → 면1, 단조 폴딩)
 * // 뷰 195(면1 좌단) → 물리 190.021 (`pageAtRowX` → 면1, 경계 역전 없음)
 * // 뷰 196(면1 내부) → 물리 191
 * ```
 */
export const viewXToPhysicalX = (
  rowPages: ReadonlyArray<RowPageEntry>,
  gutters: RowGutters,
  viewXMm: number,
): number => {
  if (rowPages.length === 0) return viewXMm;
  for (let i = 0; i + 1 < rowPages.length; i++) {
    const gap = gutters.pair[i] ?? 0;
    if (gap <= 0) continue;
    const viewRight_i = rowPages[i].leftMm + gutters.cum[i] + rowPages[i].widthMm;
    if (viewXMm <= viewRight_i + EPS) {
      return viewXMm - gutters.cum[i];
    }
    const nextPhysFold = rowPages[i + 1].leftMm + EPS + 1e-3;
    const shiftedNext = viewXMm - gutters.cum[i + 1];
    if (shiftedNext <= nextPhysFold) {
      return nextPhysFold;
    }
  }
  return viewXMm - (gutters.cum[rowPages.length - 1] ?? 0);
};

/**
 * 물리 행-로컬 x(mm)를 뷰 행-로컬 x(mm)로 변환한다 (물리 → 뷰).
 *
 * 물리 지점이 속한(또는 좌측 최근) 면의 누적 거터를 더한다. 물리 공간에 거터 구멍이
 * 없으므로 이 변환은 단사(monotone step)다. 특정 `pageIndex`의 정확한 뷰 좌단은
 * `EPS` 모호성이 없는 `pageViewLeftMm`을 우선 사용한다.
 *
 * @param rowPages - pos 오름차순 행 면 엔트리
 * @param gutters - `buildRowGutters` 산출물
 * @param physicalXMm - 물리 행-로컬 x (mm)
 * @returns 뷰 행-로컬 x (mm). rowPages가 비면 입력을 그대로 반환
 * @throws 없음
 */
export const physicalXToViewX = (
  rowPages: ReadonlyArray<RowPageEntry>,
  gutters: RowGutters,
  physicalXMm: number,
): number => {
  if (rowPages.length === 0) return physicalXMm;
  let k = 0;
  for (let i = 0; i < rowPages.length; i++) {
    if (physicalXMm >= rowPages[i].leftMm - EPS) k = i;
    else break;
  }
  return physicalXMm + gutters.cum[k];
};

/**
 * 특정 `pageIndex` 면의 뷰 행-로컬 좌단 x(mm)를 반환한다 (`leftMm + cum[k]`).
 *
 * `physicalXToViewX`와 달리 경계 허용오차(`EPS`) 없이 면 인덱스로 직접 조회하므로,
 * 프리뷰 `offsetMm` 및 삽입 원점 계산에서 오인식이 없다.
 *
 * @param rowPages - pos 오름차순 행 면 엔트리
 * @param gutters - `buildRowGutters` 산출물
 * @param pageIndex - 조회할 0-based 페이지 인덱스
 * @returns 뷰 행-로컬 좌단 x(mm). 행에 없으면 0
 * @throws 없음
 */
export const pageViewLeftMm = (
  rowPages: ReadonlyArray<RowPageEntry>,
  gutters: RowGutters,
  pageIndex: number,
): number => {
  const k = rowPages.findIndex(e => e.pageIndex === pageIndex);
  if (k < 0) return 0;
  return rowPages[k].leftMm + (gutters.cum[k] ?? 0);
};
```

**(b) `lineIndexAt` Y 스냅 정규화 (232~235):**

```ts
// before:
function lineIndexAt(gc: GridCalculatorEngine, localY: number): number {
  if (gc.lineHeight <= 0) return 0;
  return Math.max(0, Math.floor((localY - (gc.columnCoords[0]?.y1 ?? 0)) / gc.lineHeight + EPS));
}

// after — 일반 이동(`_computeNewPosition`)·reparent(`snapMmToGrid`)와 동일한 `Math.round` 규약(I-4):
function lineIndexAt(gc: GridCalculatorEngine, localY: number): number {
  if (gc.lineHeight <= 0) return 0;
  return Math.max(0, Math.round((localY - (gc.columnCoords[0]?.y1 ?? 0)) / gc.lineHeight));
}
```

### 4.2b `src/engine/cross-page-span.ts` — `resolveCrossPage` 뷰 거터 반영

`resolveCrossPage`에 선택적 `gutters?: RowGutters` 파라미터를 추가한다(기본 `undefined` → 무갭 물리 P,
기존 호출부·Node/PDF 호환 유지). `gutters`가 전달되면 소유 면과 종착 면 사이 누적 거터 차이를
`spanWidthMm`과 `offsets`에 반영한다:

```ts
export function resolveCrossPage(
  docMeta: RowTableDocMeta,
  pages: ReadonlyArray<PageData>,
  ownerPageIndex: number,
  frameData: FrameData,
  isTopLevelOnPage: boolean = true,
  gutters?: RowGutters,
): CrossPageResolution | null {
  // ...기존 owner/terminal/startLocalMm/endLocalMm 산출 무변경...
  const ownerGutter = gutters?.cum[ownerIndexInRow] ?? 0;
  const terminalGutter = gutters?.cum[ownerIndexInRow + destCount] ?? 0;
  const spanWidthMm =
    (terminal.leftMm + terminalGutter - (owner.leftMm + ownerGutter))
    + endLocalMm - startLocalMm;
  if (!(spanWidthMm > 0)) return null;

  // ...totalColumns 계산 무변경...
  const pageNumbers: number[] = [];
  const pageIndices: number[] = [];
  const offsets: number[] = [];
  for (let k = ownerIndexInRow; k <= ownerIndexInRow + destCount; k++) {
    const entry = row[k];
    pageNumbers.push(entry.pageNumber);
    pageIndices.push(entry.pageIndex);
    offsets.push((entry.leftMm + (gutters?.cum[k] ?? 0)) - (owner.leftMm + ownerGutter));
  }
  // ...return 무변경...
}
```

- `gutters` 생략 시(`pdf-gen` 등): `ownerGutter = 0`, `terminalGutter = 0`으로 기존과 byte-identical.
- `gutters` 전달 시(DOM 편집기): `spanWidthMm`이 뷰 거터만큼 늘어나 우단이 걸침 면의 정확한
  단 경계에 정렬되고, `offsets[k]`도 뷰 거리 기준이라 `localRectOf`·inbound 레지스트리 회피 영역이
  DOM 배치와 정확히 일치한다.

### 4.2c `src/engine/document-engine.ts` — `viewGutterEnabled` 분리·오버레이 정합

Node/PDF 인쇄 경로(`extract-post-data.ts`·`crossPagePrintSnippets`)는 무갭 물리 P를 유지하고,
DOM 호스트(`LayoutDocumentElement`)만 뷰 거터 V를 사용하도록 `DocumentEngine`에 opt-in 플래그를 둔다.

**(a) 플래그 추가:**

```ts
private _viewGutterEnabled = false;

get viewGutterEnabled(): boolean {
  return this._viewGutterEnabled;
}

set viewGutterEnabled(value: boolean) {
  if (this._viewGutterEnabled === value) return;
  this._viewGutterEnabled = value;
  this._foreignTopologyKey = '';
}
```

**(b) 행 거터 맵 helper (`_buildViewGutterMaps`):**

`this._viewGutterEnabled === true`일 때만 `table`을 `entry.row`별(`pos` 오름차순)로 묶어
`buildRowGutters(row, this._data.outputMode)`를 계산하고 다음 2개 맵을 만든다(`false`면 `null`):
- `guttersByRow: Map<number, RowGutters>` — `_resolveOneFrame`이 `resolveCrossPage`에 전달.
- `cumByPageNumber: Map<number, number>` — `_enumerateForeignPairs`·`_buildForeignOverlays`가 소비.

**(c) 소비 지점 4곳 (인쇄 경로 `crossPagePrintSnippets` 1004는 절대 무변경):**

1. **`_resolveCrossPage` (336~398):** `const viewMaps = this._buildViewGutterMaps(table);` 후
   `_resolveOneFrame`에 `viewMaps?.guttersByRow` 전달, `_buildForeignOverlays(table, viewMaps?.cumByPageNumber)` 호출.
2. **`_resolveOneFrame` (758~772):** 소유 면의 `entry.row`로 `guttersByRow?.get(row)`를 조회해
   `resolveCrossPage(docMeta, pages, pageIndex, data, true, gutters)` 호출.
3. **`refreshForeignOverlayPreview` (446~447):** `const viewMaps = this._buildViewGutterMaps(table);` 후
   `this._buildForeignOverlays(table, viewMaps?.cumByPageNumber)` 호출.
4. **`_enumerateForeignPairs` (579·585) 및 `_buildForeignOverlays` (675·693):**
   - `_enumerateForeignPairs`: `sx1 = sourceEntry.leftMm + (cumByPage?.get(sourceEntry.pageNumber) ?? 0) + sa.absLeft`,
     `tx1 = targetEntry.leftMm + (cumByPage?.get(targetEntry.pageNumber) ?? 0) + ta.absLeft`로 뷰 수평 구간 교차 판정.
   - `_buildForeignOverlays`: `dx = (sourceGeometry.leftMm + sourceCum) - (targetGeometry.leftMm + targetCum)`.
     토폴로지 키(`topologyKey`)에는 `viewGutter` 활성 여부·`outputMode`·행 거터 시그니처를 포함해 `bleed`/`outputMode` 동적 전환 시 `_foreignPairs`가 stale하지 않게 한다.

### 4.3 `src/edit/span-edit-context.ts` — 문맥 확장

**(a)** `SpanDocEngine.data` 타입에 출력 모드 추가(런타임 값은 이미
`DocumentData.outputMode`로 존재 — b67a1fe):

```ts
export type SpanDocEngine = {
  data: {
    width: number;
    height: number;
    spreadPages?: number;
    pageStart?: 'left' | 'right';
    paragraphStyle?: ParagraphStyle;
    textStyle?: TextStyle;
    /** 출력 모드 — 뷰 거터 산출에만 소비 (undefined → 'pages') */
    outputMode?: 'pages' | 'spreads';
  };
  pageEngines: Array<{ data: PageData }>;
};
```

**(b)** `SpanRowCtx` 확장 — 기존 필드는 무변경, 5개 추가:

```ts
export type SpanRowCtx = {
  // ...기존 필드 전부 무변경 (doc, engine, pageEls, rowPages, ownerEntry,
  //    ownerPageEl, originLeft, originTop, originLeftMm, originTopMm)...
  /** 문서 출력 모드 (undefined → 'pages' 정규화) */
  outputMode: 'pages' | 'spreads';
  /** 행 뷰 거터 테이블 — resolveCrossPage 호출 시 전달 */
  gutters: RowGutters;
  /** 뷰 행-로컬 x → 물리 행-로컬 x (드래그 입력 브리지가 소비) */
  viewToPhysicalX: (viewXMm: number) => number;
  /** 물리 행-로컬 x → 뷰 행-로컬 x */
  physicalToViewX: (physicalXMm: number) => number;
  /** pageIndex 기준 뷰 행-로컬 좌단 x(mm) — 프리뷰 offsetMm·삽입 원점이 소비 */
  pageViewLeftMm: (pageIndex: number) => number;
};
```

**(c)** `buildSpanRowContext` 반환부에 조립(엔트리 해석·`rowEls` 구축은 무변경):

```ts
  const outputMode = engine.data.outputMode ?? 'pages';
  const gutters = buildRowGutters(rowPages, outputMode);
  return {
    doc,
    engine,
    pageEls,
    rowPages,
    ownerEntry,
    ownerPageEl,
    originLeft: Math.min(...rowEls.map(el => el.getBoundingClientRect().left)),
    originTop: Math.min(...rowEls.map(el => el.getBoundingClientRect().top)),
    originLeftMm: Math.min(...rowPages.map(e => e.leftMm)),
    originTopMm: 0,
    outputMode,
    gutters,
    viewToPhysicalX: (viewXMm) => viewXToPhysicalX(rowPages, gutters, viewXMm),
    physicalToViewX: (physicalXMm) => physicalXToViewX(rowPages, gutters, physicalXMm),
    pageViewLeftMm: (pageIndex) => pageViewLeftMm(rowPages, gutters, pageIndex),
  };
```

**좌표 명명 규약(주석에도 반영):** `originLeftMm + screenPxToMm(domX − originLeft)`
의 산출물은 **뷰 행-로컬 mm**다. 이제 그 직후에 반드시 `ctx.viewToPhysicalX(...)`를
거쳐 물리로 바꾼 뒤에만 인코더·`pageAtRowX`·클램프에 전달한다(§4.4·4.5).

### 4.4 `src/edit/layout-edit-controller.ts` — 브리지·뷰 프리뷰 정합

**(1) `_spanResizePreview` (3671·3685·3703·3704):**

- 수직-only 분기 (`3671`)와 수평 분기 (`3704`)의 `resolveCrossPage` 호출에 6번째 인자 `ctx.gutters` 전달.
- `edgeRowMm` (`3685`) 뷰 → 물리 변환:

```ts
const edgeViewMm = ctx.originLeftMm + manager.screenPxToMm(state.lastClientX - ctx.originLeft);
const edgeRowMm = ctx.viewToPhysicalX(edgeViewMm); // 뷰 px 실측 → 물리 행-로컬 mm
```

- `offsetMm` (`3703`)을 물리 `leftMm` 차 대신 **뷰 좌단 차**로 교체(소유 면 전환 프리뷰·단일 면 축소 폴백 `3723` 모두 정합):

```ts
// before:
const offsetMm = (newOwnerEntry?.leftMm ?? 0) - ctx.ownerEntry.leftMm;

// after — DOM 상 owner→newOwner 이동 거리에는 뷰 거터가 포함되므로 I-5 정합:
const offsetMm = ctx.pageViewLeftMm(placement.ownerPageIndex) - ctx.pageViewLeftMm(ctx.ownerEntry.pageIndex);
```

**(2) `_applySpanResize` (3926) — `edgeRowMm` 뷰 → 물리 변환:**

```ts
const edgeViewMm = ctx.originLeftMm + manager.screenPxToMm(event.clientX - ctx.originLeft);
const edgeRowMm = ctx.viewToPhysicalX(edgeViewMm);
```

이후 `pageAtRowX` 게이트·`encodeSpanResizeLeft/Right` 호출은 물리 입력을 받게 되어 **무변경**으로 정합된다.

**(3) `_spanDropRect` (4820~4835) — 좌·우 양단 뷰 → 물리 변환:**

`viewWidth`(`engine.absWidth` — 기존 스팬이면 뷰 거터 포함 폭, 일반 프레임이면 DOM 폭)의 **좌단과 우단을
모두** `viewToPhysicalX`로 변환해야, (a) 기존 스팬의 세로/소폭 이동 시 `destWidthMm`가 거터 폭만큼 불어나지 않고,
(b) 일반 프레임이 거터를 가로질러 전환할 때도 드롭한 DOM 우단 위치에 정확히 착지하며,
(c) `clampSpanMoveToRow`가 물리 폭 기준으로 정확히 클램프한다:

```ts
const engine = frame.engine;
const viewWidth = engine && engine.absWidth > 0 ? engine.absWidth : Math.max(1, manager.screenPxToMm(start.width));
const height = engine ? engine.absHeight : manager.screenPxToMm(start.height);
const leftViewMm = ctx.originLeftMm + manager.screenPxToMm(start.left - ctx.originLeft) + manager.screenPxToMm(dxPx);
let left = ctx.viewToPhysicalX(leftViewMm);
const right = ctx.viewToPhysicalX(leftViewMm + viewWidth);
const width = Math.max(1, right - left);
let top = ctx.originTopMm + manager.screenPxToMm(start.top - ctx.originTop) + manager.screenPxToMm(dyPx);
// 이후 pageAtRowX·clampSpanMoveToRow(ctx.rowPages, { left, top, width, height }) 무변경
```

**(4) `_spanDragPreviewRect` (4870·4877·4903) — `gutters` 전달 + 뷰 `offsetMm`:**

- 스팬 유지/전환 분기 (`4870`): `resolveCrossPage(spanRowDocMeta(ctx.engine), spanRowPagesData(ctx.engine), placement.ownerPageIndex, placement.frameData, true, ctx.gutters)`.
- 스팬 분기 `offsetMm` (`4877`):

```ts
// before:
const offsetMm = ownerLeftMm(ctx.rowPages, placement.ownerPageIndex) - ctx.ownerEntry.leftMm;
// after:
const offsetMm = ctx.pageViewLeftMm(placement.ownerPageIndex) - ctx.pageViewLeftMm(ctx.ownerEntry.pageIndex);
```

- 수렴(collapse) 분기 (`4903`):

```ts
// before:
const collapseRect = declaredRenderRectOf(collapse.frameData, newOwnerEntry, newOwnerEntry.leftMm - ctx.ownerEntry.leftMm);
// after:
const collapseOffsetMm = ctx.pageViewLeftMm(newOwnerEntry.pageIndex) - ctx.pageViewLeftMm(ctx.ownerEntry.pageIndex);
const collapseRect = declaredRenderRectOf(collapse.frameData, newOwnerEntry, collapseOffsetMm);
```

### 4.5 `src/edit/insert-controller.ts` — 브리지·뷰 프리뷰 교체

**(1) `_spanPreviewPx` 순방향 (591~594) + `resolveCrossPage` `gutters` (602):**

**두 점을 각각 변환**한다(박스가 뷰 거터를 가로지르면 물리 폭 < 시각 폭이 되는데, `encodeSpanInsert`는 물리 사각형을 받아야 하므로 의도된 동작).
`resolveCrossPage`에는 `true, ctx.gutters`를 전달해 프리뷰 박스가 거터를 가로질러 걸침 면 단 경계에 닿도록 한다:

```ts
const x1 = ctx.viewToPhysicalX(ctx.originLeftMm + manager.screenPxToMm(dragRect.left - ctx.originLeft));
const y1 = ctx.originTopMm + manager.screenPxToMm(dragRect.top - ctx.originTop);
const x2 = ctx.viewToPhysicalX(ctx.originLeftMm + manager.screenPxToMm(dragRect.left + dragRect.width - ctx.originLeft));
const y2 = ctx.originTopMm + manager.screenPxToMm(dragRect.top + dragRect.height - ctx.originTop);
// ...
const resolution = resolveCrossPage(
  spanRowDocMeta(ctx.engine),
  spanRowPagesData(ctx.engine),
  placement.ownerPageIndex,
  placement.frameData,
  true,
  ctx.gutters,
);
```

`this._lastSpanRowRect = rowRect`(물리) — 커밋 `_trySpanInsert`는 이 값을 그대로
소비하므로 **무변경**으로 정합된다. 다만 `_lastSpanRowRect` 주석에
"물리 행-로컬 mm(뷰 변환 후)"라고 명기한다.

**(2) `_spanPreviewPx` 역방향 프리뷰 원점 매핑 (613~621):**

```ts
// before:
const renderLeftMm = ownerLeftMm(ctx.rowPages, placement.ownerPageIndex) + resolution.renderRect.left;

// after — `pageViewLeftMm`으로 소유 면 뷰 좌단을 직독해 EPS 모호성 제거:
const renderLeftMm = ctx.pageViewLeftMm(placement.ownerPageIndex) + resolution.renderRect.left;
const renderTopMm = resolution.renderRect.top;
const screenPpm = manager.pageEl.ppm * manager.scale;
return {
  left: ctx.originLeft + (renderLeftMm - ctx.originLeftMm) * screenPpm,
  top: ctx.originTop + (renderTopMm - ctx.originTopMm) * screenPpm,
  width: resolution.renderRect.width * screenPpm,
  height: resolution.renderRect.height * screenPpm,
};
```

### 4.5b `src/edit/edit-manager.ts` — `resolvePageAtPoint` 거터 폴백

`resolvePageAtPoint(clientX, clientY)`(421~439)는 일반 reparent·단일 면 축소·삽입 경로에서
`_boxLeftPageOf`·`_isCursorOverOtherPage`·`_snapCrossPageStaticPreview` 등이 공통 호출한다.
`pages` 모드에서 인접 두 면 사이 bleed 거터에 커서가 위치할 때 DOM `rect` 포함 검사만으로는 `null`이 반환되는데,
기하 변환 불변식 `I-3`("거터는 우측 면 `i+1` 소속")과 일치시키기 위해 rect 폴백 직후 다음 단계를 추가한다:

1. 호스트가 `LayoutPageElement`이 아니고 `outputMode !== 'spreads'`일 때만 실행.
2. `clientY`가 Y 범위(`[rect.top, rect.bottom]`)에 걸치는 페이지 목록을 `rect.left` 오름차순으로 정렬.
3. 인접 쌍 `(leftPair, rightPair)`에 대해 `leftPair.rect.right < clientX < rightPair.rect.left`이고,
   `gapPx = rightPair.rect.left - leftPair.rect.right`가 해당 쌍의 유효 bleed 간격
   (`pairGutterMm(leftData, rightData, 'pages') * ppm * scale`, 허용오차 `±2px`)과 일치할 때만
   `rightPair.page`를 반환한다(빈 슬롯 간격·면 행 바깥에서는 계속 `null` 반환).

### 4.6 `src/components/layout/document.element.ts` — 단일 소스화 + 뷰 거터 활성화

**(a) `_layoutPageOrder` 거터 산출 단일 소스화 (≈863~868):**

before:

```ts
if (isPagesMode && c < spread - 1) {
  const leftEl = pageInCol(c)?.en.element;
  const rightEl = pageInCol(c + 1)?.en.element;
  if (leftEl && rightEl) {
    const gap = (leftEl.bleedRight ?? 0) + (rightEl.bleedLeft ?? 0);
    if (gap > 0) acc += gap;
  }
}
```

after (`LayoutPageElement.get data()`는 전체 트리 추출이라 루프에 부적합하므로 `element.engine.data` 소비):

```ts
if (isPagesMode && c < spread - 1) {
  const leftEl = pageInCol(c)?.en.element;
  const rightEl = pageInCol(c + 1)?.en.element;
  // 거터 단일 소스 — `pairGutterMm`(engine/bleed.ts). 엔진 데이터(PageData)를
  // 경유해 기하(buildRowGutters)와 동일한 값을 보장한다. 엔진 미준비면 간격 없음.
  const leftData = leftEl?.engine?.data;
  const rightData = rightEl?.engine?.data;
  if (leftData && rightData) {
    const gap = pairGutterMm(leftData, rightData, this._outputMode);
    if (gap > 0) acc += gap;
  }
}
```

**(b) `DocumentEngine` 생성 시 뷰 거터 플래그 활성화 (`_layoutStructure` ≈310, `set data` ≈1553):**

```ts
this._engine.crossPageSpan = this._crossPageSpan;
this._engine.viewGutterEnabled = true;
```

두 생성 지점 모두에 추가해 DOM 편집 호스트의 `DocumentEngine`만 뷰 거터 V를 사용하게 한다.

### 4.7 변경 금지 경로 — 영향 없음 증명 (구현 후 검증 항목으로 소비)

| 경로 | 무변경 근거 |
| --- | --- |
| `_tryReparent`·`_snapCrossPageStaticPreview`·`_aabbCenterToOriginMm` | 새 컨테이너/타깃 면 rect 기준 **면-로컬** 변환(I-1). 거터 위 커서는 `resolvePageAtPoint` 폴백(§4.5b)이 타깃 면을 공급 |
| `_applySpanInline`·`_applySpanPlacement` | 호출자(`_spanDragPreviewRect` 등)가 넘긴 **뷰** `offsetMm`·`renderRect`를 그대로 적용(I-5) |
| `_spanDragBounds`(insert) | 행 면 DOM rect 합집합 — **뷰 목적**의 뷰 경계(px 클램프용)라 정합 |
| `buildRowTable`·인코더(`encodeSpan*`, `lineIndexAt` 제외)·`clampSpanMoveToRow`·`pageAtRowX`·`clampRectToRow` | 물리 소비자 — 브리지가 양단 물리 입력을 공급하면 무손상 |
| `DocumentEngine.crossPagePrintSnippets`·`pdf-gen`(`extract-post-data.ts`·`render-pdf.ts`) | `viewGutterEnabled = false`(기본값) — 물리 무갭 + 모드별 `resolveEffectiveBleed`(인쇄 정합 유지) |
| z-order(`buildZOrderDocument`·`normalizeSpanZ`)·`applyCrossPageSpan`·`buildCrossPageTransitionDocument` | 물리(속성 전환) — DOM 좌표 무관 |
| Y축 `originTop`·`originTopMm`·`topMm` | 뷰 간격은 수평만(I-4) |

---

## 5. 경계 케이스 정책

1. **거터 구간 드롭/리사이즈 엣지** — I-3: `viewXToPhysicalX`가 거터 내부 및 `i+1` 뷰 좌단 경계밴드를 `rowPages[i+1].leftMm + EPS + 1e-3`으로 단조 폴딩해 항상 `pageAtRowX`상 면 `i+1`에 귀속시킨다(역전 없음). `EditManager.resolvePageAtPoint`도 동일 규칙(`i+1`)으로 거터 커서를 해석하며, 프리뷰와 커밋이 같은 변환을 공유하므로 프리뷰 ≡ 커밋.
2. **비인접 점유 슬롯**(pos 차이 > 1) — `pair[i] = 0`(거터 없음). `_layoutPageOrder`와 동일 조건.
3. **`pageStart: 'right'` 선행 빈 슬롯** — 빈 슬롯엔 거터가 없으므로 `originLeft`(뷰 px)↔`originLeftMm`(물리) 페어링 계약 불변.
4. **비대칭 bleed** — 거터 = `bleedRight(좌) + bleedLeft(우)` per-pair 합(§4.1 `@example`). `"2×bleed"`는 대칭일 때만 성립하는 특례다.
5. **spread = 1(단일 면 행)** — `pair` 빈 배열, 변환 항등. 자연 회귀 안전.
6. **bleed = 0 또는 `spreads` 모드** — 모든 거터 `0`, `viewXToPhysicalX`·`physicalXToViewX`·`resolveCrossPage`·`_buildForeignOverlays` 전부 기존 동작과 byte-identical.
7. **outputMode·bleed 동적 전환** — `DocumentEngine.viewGutterEnabled`는 DOM 호스트에만 `true`이며, `_foreignTopologyKey`가 거터 시그니처를 포함하므로 `outputMode`/`bleed` 변경 시 `_foreignPairs`가 stale하지 않고 재열거된다. `SpanRowCtx`는 드래그·리사이즈마다 재구축된다.
8. **부분 마운트(parked) 행** — 기존 가정("행 단위 마운트", layout-editor `ensureSpreadMounted`)을 유지하며 본 설계 범위 외(§8). 단 parked 면도 `engine.data`가 있으므로 `_layoutPageOrder`의 거터 산출은 정상 동작한다.
9. **EPS 정합 및 단조성** — 변환 경계 판정은 모듈 `EPS`(0.02)를 재사용한다. 거터 구간은 `leftMm[i+1] + EPS + 1e-3`로 폴딩되어 `viewRight_i + EPS` 지점에서의 단조 비감소성과 `pageAtRowX`의 면 `i+1` 귀속이 동시에 성립한다.
10. **왕복 성질** — 면 위 점은 `physicalToView(viewToPhysical(x)) === x`. 거터 구간 점의 `leftMm[i+1] + EPS + 1e-3` 폴딩은 의도된 단조 정사영이며, 프리뷰 `offsetMm`과 삽입 원점에는 `EPS` 모호성이 없는 `pageViewLeftMm(pageIndex)`를 사용한다.
11. **기존 스팬 세로/소폭 이동 불변성** — `_spanDropRect`가 `engine.absWidth`(뷰 `spanWidthMm`)의 좌·우 양단을 `viewXToPhysicalX`로 변환하므로 세로 이동 시 물리 `width`에서 거터가 정확히 상쇄되어 `destWidthMm` 표류가 없다.
12. **정적 스팬 Y 스냅 정합(I-4)** — `lineIndexAt`이 일반 이동·reparent(`Math.round`)와 동일한 반올림을 사용하므로 걸침/축소 전환 시 Y 1라인 점프가 발생하지 않는다.
13. **줌·회전** — 변환은 mm 도메인이라 줌 무관. 회전 프레임의 시작 상자는 `_captureSpanStartRect`(AABB 중심 → 스켈레톤)가 먼저 복원하므로 변환과 직교.

---

## 6. 테스트 계획

### 6.1 vitest 단위 — 신규 `src/engine/cross-page-view-gutter.test.ts`

(layout-element의 기존 `src/**/*.test.ts`·vitest 규약 준용. 전부 순수 mm/엔진 단언.)

- `pairGutterMm`: pages → `l.right + r.left` / spreads → 0 / bleed 0 → 0 / **비대칭**(3+2=5) / 음수·NaN → 0 클램프.
- `buildRowGutters`: 인접 쌍 거터 합산 / **비인접 슬롯 → 0** / `cum` 단조·`cum[0]=0` / 단일 면 → 항등.
- `viewXToPhysicalX`: 면 위 점(면0·면1 각각) / **거터 내부 점 및 면1 뷰 좌단 경계밴드(`[nextViewLeft - EPS, nextViewLeft + EPS]`) → `leftMm[1] + EPS + 1e-3` 단조 폴딩 + `pageAtRowX`가 면1 반환(역전 없음)** / 단조성 스위프(`x1 < x2 ⇒ viewToPhys(x1) <= viewToPhys(x2)`) / bleed 0·spreads → 항등 / 3면 스프레드 누적 거터.
- `physicalXToViewX` & `pageViewLeftMm`: 면 위 점 / 단조성 / 면 위 점 왕복 항등(`physicalToView(viewToPhysical(x)) === x`) / `pageViewLeftMm(rowPages, gutters, pageIndex)` === `leftMm + cum[k]`.
- `resolveCrossPage` (`gutters` 선택 인자):
  - `gutters` 생략(물리 P): `spanWidthMm`·`offsets`가 bleed/outputMode와 **무관하게 불변**.
  - `gutters` 전달(뷰 V, pages+bleed): `spanWidthMm`이 `gap`만큼 증가하고 `offsets[1]`이 `rowPages[1].leftMm + gap`과 일치.
- `DocumentEngine.viewGutterEnabled`:
  - 기본 `false`: `crossPageSpan` 렌더 폭과 `crossPagePrintSnippets`의 `deltaXMm`·`absWidth` 모두 무갭(기존 인쇄 계약 불변).
  - `true` (`pages`+`bleed>0`): `crossPageSpan.spanWidthMm`에 뷰 거터 반영 + **타 면 `foreignOverlays` 위치가 뷰 `dx`로 정렬** + `outputMode: 'spreads'`로 전환 시 거터 0으로 복원.
- `lineIndexAt` (간접 `encodeSpanDrop` / `encodeSpanInsert` 경유): `0.51 * lineHeight` 등 경계 근처 Y가 일반 이동(`Math.round`)과 동일 라인 인덱스로 양자화됨을 단언.
- 기존 기하 회귀: `buildRowTable`의 `leftMm`이 bleed·outputMode와 **무관하게 불변**임을 단언(안1이 아니라는 구조 증명).

### 6.2 Node 검증 스크립트 — `scripts/verify-cross-page-geometry.mjs` 확장

기존 스크립트(순수 mm 인코더 단언)에 §6.1과 동등한 통합 장면 추가:
- 2면 `pages+bleed`(비대칭 포함) 행에서 `_spanDropRect` 양단 `viewXToPhysicalX` 산출물을 `encodeSpanDrop`에 먹이는 **왕복 크기 불변** 단언(일반→걸침→일반 왕복 후 `static`·`absolute` 선언 width·height 불변, 세로 이동 시 `destWidthMm` 불변).
- `viewGutterEnabled = false` 상태에서 `crossPagePrintSnippets` 출력이 `bleed = 0`과 동일함을 단언.

### 6.3 브라우저 시나리오 — 신규 `scripts/verify-span-bleed-edit-browser.mjs`

(`verify-cross-page-edit-browser.mjs`·`verify-bleed-guide.mjs` 패턴 준용 — `pages`
모드 + `bleed > 0` 문서에서 실제 DOM·이벤트로 증상 ①~⑤ 및 뷰 정합을 단언.)

| 시나리오 | 단언 |
| --- | --- |
| ① 일반→걸침 드래그 전환 (`static`·`absolute`) | 전환 전후 선언/시각 width·height 불변(±EPS), `absolute` 폭 점프 없음 |
| ② 걸침→소유 면 수렴(좌·우 양방향, `static`·`absolute`) | descriptor 소거(일반 프레임 복귀), 드랍 후 잔상·원복 없음, 소유 면 변경 시 프리뷰 `offsetMm` 점프 없음 |
| ③ 걸침 이동(세로/수평)·좌/우 리사이즈 | 거터 경계 포함 드랍 후 착지(원복 없음), 왕복 드래그로 크기 표류(`destWidthMm` 팽창) 없음 |
| ④ 착지 Y (`static`·`absolute`) | 드롭 지점과 커밋 렌더 `top`이 `Math.round` 그리드 기준 1라인 오차 없이 일치 |
| ⑤ 걸침 우단 & 삽입 프리뷰 단 경계 정렬 | 기존 스팬·신규 걸침 전환·`InsertController` 삽입 프리뷰 우단이 걸친 면(`p2`) 실제 DOM 단 경계와 일치(`±EPS`) |
| ⑥ 거터 위 커서 히트테스트 & 타 면 오버랩 | 거터 구간 커서 이동 시 `EditManager.resolvePageAtPoint`가 우측 면 반환(`null` 미반환), `foreignOverlays` 회피 위치가 DOM 스팬 위치와 일치 |
| 회귀 | `spreads` 모드·`bleed = 0`에서 기존 동작과 동일(같은 스크립트의 대조 군) |

### 6.4 회귀

- layout-element: `pnpm vitest run` + 기존 verify 스크립트 중 브라우저계
  (`verify-bleed-guide.mjs` — "pages 간격 6mm·spreads 0" 단언은 값이 아니라
  산출 경로만 바뀌므로 그대로 통과해야 함).
- pdf-gen(메인 리포지토리): `bleed-and-spread.test.ts`(S4·S6·S10~S12)·
  `cross-page-span-print.test.ts`·`extract-post-data.test.ts` — `DocumentEngine.viewGutterEnabled`
  기본 `false` 계약으로 **무변경 통과** 필수 확인.
- layout-editor: `page-edit-ops.test.ts` 등 `pnpm vitest run`.
- 정적: 변경 패키지에서 `pnpm tsc --noEmit`.

---

## 7. 검수 기준 (acceptance)

1. §1.1 증상 ①~⑤ 및 뷰 렌더/프리뷰 정합이 §6.3 시나리오에서 전부 통과한다.
2. §6.1·6.2·6.4의 전 단언·전 회귀가 통과한다.
3. `buildRowTable`·인코더 좌표계(`lineIndexAt` 반올림 정규화 제외)·`crossPagePrintSnippets`·`pdf-gen`에 **수정이 없다**(diff 검수 — §3.2·4.7 표와 대조).
4. `bleed = 0` 및 `spreads` 문서에서 렌더·드래그·PDF 결과가 수정 전과 byte-identical하다.
5. `docs` 동기화(§10)가 완료됐다.

---

## 8. 명시적 비범위 (out of scope)

- **풀-bleed 걸침 extent**: 현재 클램프(`clampSpanMoveToRow`·리사이즈 인코더)는
  콘텐츠 영역(패딩) 경계 기준이다. pages 모드 PDF는 bleed 영역까지 인쇄하므로 "스팬이
  bleed 가장자리까지 확장" 허용 여부는 **후속 설계 결정**. 본 수정의 브리지는 이 정책과
  직교(정책 변경 시 물리 좌표 기준으로만 고치면 된다).
- **`pages` 모드 편집 뷰와 PDF 인쇄 간 스팬 줄바꿈 폭 차이**: `pages` + `bleed > 0`
  편집 화면에서 스팬이 `gap`을 가로질러 `p2` 단에 정렬되면 `spanWidthMm(view) = spanWidthMm(phys) + gap`이
  되어 무갭 PDF(`viewGutterEnabled = false`)와 텍스트 줄바꿈이 `gap`만큼 다를 수 있다.
  편집 화면에서 `gap = 0`을 강제(§3.1 안2)하거나 `pdf-gen` 인쇄 스팬 폭을 조정하는 것은 별도 제품 결정으로 남긴다.
- **행(스프레드) 사이 세로 간격**(pages 모드 뷰): 스팬은 D-4로 행 내 한정이라 기하
  무영향. 표시 일관성 논점으로 별도 처리.
- **걸침 프레임 렌더 클립 정책**: §4.5(bleed-and-spread-output)의 "프레임은 간격을
  가로질러 연속 표시" 유지. 소유 면 오버플로의 bleed 경계 클립 여부는 본 수정과 무관.
- **부분 마운트 행의 브리지**(parked 면이 행에 섞인 origin 페어링): 기존 가정 유지.

---

## 9. 구현 순서 체크리스트

1. `engine/bleed.ts`: `BleedSource` widening + `pairGutterMm` (+ `engine/index.ts` export)
2. `engine/cross-page-geometry.ts`: `RowGutters`·`buildRowGutters`·`viewXToPhysicalX`(단조 폴딩)·`physicalXToViewX`·`pageViewLeftMm` + `lineIndexAt` `Math.round` (+ `engine/index.ts` export)
3. `engine/cross-page-span.ts`: `resolveCrossPage` 선택적 `gutters?: RowGutters` 파라미터 반영
4. `engine/document-engine.ts`: `viewGutterEnabled` 플래그(기본 `false`) + `_buildViewGutterMaps` + `_resolveCrossPage`·`refreshForeignOverlayPreview`·`_enumerateForeignPairs`·`_buildForeignOverlays`·`_resolveOneFrame` 반영 (`crossPagePrintSnippets` 무변경)
5. §6.1 vitest 신규 — 이 시점에서 `pnpm vitest run`·`pnpm tsc --noEmit` 통과 확인
6. `edit/span-edit-context.ts`: `SpanDocEngine`·`SpanRowCtx`·`buildSpanRowContext` 확장 (`gutters`, `pageViewLeftMm` 포함)
7. `edit/layout-edit-controller.ts`: §4.4 (1)~(4) (`_spanResizePreview`·`_applySpanResize`·`_spanDropRect` 양단 변환·`_spanDragPreviewRect` `gutters` & 뷰 `offsetMm`)
8. `edit/insert-controller.ts`: §4.5 (1)~(2) (`_spanPreviewPx` 순방향 + `gutters` + `pageViewLeftMm`, `_lastSpanRowRect` 주석)
9. `edit/edit-manager.ts`: §4.5b `resolvePageAtPoint` bleed 거터 폴백
10. `components/layout/document.element.ts`: §4.6 `_layoutPageOrder` `pairGutterMm` 단일 소스화 + 두 엔진 생성 지점(`_layoutStructure`·`set data`)에 `viewGutterEnabled = true`
11. `pnpm tsc --noEmit` + `pnpm vitest run` (layout-element)
12. §6.2 verify 스크립트 확장 + §6.3 신규 브라우저 verify — 실행·통과
13. 메인 리포지토리 회귀: `pdf-gen`·`layout-editor` vitest(§6.4)
14. §10 문서 동기화 → layout-element 커밋 → 메인 리포지토리 서브모듈 포인터 갱신
    (커밋은 사용자 명시 시에만)

## 10. 문서 동기화 항목

- `cross-page-geometry.ts` `RowPageEntry.leftMm` 주석: "행-로컬 좌측(= `_layoutPageOrder`의
  colStarts[pos])" → "물리 행-로컬 좌측. `_layoutPageOrder`의 뷰 colStarts에서 누적
  거터(`buildRowGutters`)를 뺀 값 — §2.2".
- `bleed-and-spread-output.md` §4.5: "순수 표시용… 걸침 프레임의 기하·클립은 변경하지
  않는다" → 본 설계의 뷰/물리 모델 분리(`viewGutterEnabled`)·편집 브리지 규범을 인용해 정정.
- `ENGINE.md` §14: C-1 재정의(§2.5)·뷰↔물리 변환 함수 계약·`resolveCrossPage(gutters)`·`DocumentEngine.viewGutterEnabled` 추가.
- `FRAME_HISTORY.md`: 신규 결함 ID 등록(다음 B-번호 — 집필 시점 B-44까지 확인 →
  **B-45**: "bleed 뷰 간격의 px↔mm 브리지·뷰 스팬 렌더 미반영 → 뷰/물리 분리 및 `viewGutterEnabled`(본 설계)").
- `verify-bleed-guide.mjs`·`scripts/README.md`에 신규 스크립트 등록.

## 11. 이력

| 일자       | 내용                                                    |
| ---------- | ------------------------------------------------------- |
| 2026-11-23 | 초안 — 원인 분석(bleed 뷰 간격 ↔ 무갭 기하) 기반 설계  |
| 2026-11-23 | v2 — 리뷰 5건 반영: `resolveCrossPage`/`_buildForeignOverlays` 뷰 거터(`DocumentEngine.viewGutterEnabled`), 소유 면 전환 `offsetMm` 뷰 거리 통일, `_spanDropRect` 양단 변환, `viewXToPhysicalX` 단조 거터 폴딩 & `pageViewLeftMm`, `EditManager.resolvePageAtPoint` 거터 폴백, `lineIndexAt` `Math.round` 통일 |
