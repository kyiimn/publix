# 2026122803 — 별색(Spot Color) 지원 Phase 2: `layout-element` 엔진 우선 확장

> **상태 (2026-12-28):** ✅ **구현 완료** — WU-SC02-01 ~ WU-SC02-05 전 항목 구현 및 G2 검증 완료(상세 작업 내역은 §6). 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](./2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **승인 필수:** `AGENTS.md` 규정에 따라 `packages/layout-element/` 서브모듈의 코드·타입·문서 수정 및 `dist/` 빌드는 **사용자 명시 승인 후** 착수한다. **선행 조건:** Phase 1 완료 + 서브모듈 수정 승인 ①. **대상 패키지:** `packages/layout-element` (서브모듈). **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** 엔진을 우회해 DOM에서 색을 계산하거나, Tint를 CSS `opacity`/`#RRGGBBAA`로 근사 구현하거나, 캐시 무효화를 건너뛰는 행위를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · **엔진 우선 원칙**(`packages/layout-element/docs/ENGINE.md`) · 단일소스.

---

## 1. 배경 — 현재 상태 및 엔진 아키텍처 제약

- `packages/layout-element`는 \*\*Node.js 호환 순수 엔진 계층(`src/engine/`)\*\*과 \*\*브라우저 Custom Element 계층(`src/components/`)\*\*으로 엄격 분리되어 있다(`docs/ENGINE.md` §1, `scripts/verify-engine-dom-free.mjs`).
- 현재 색상 레지스트리는 두 구현체가 공존한다:
  - Node 엔진: `src/engine/color-registry-engine.ts` (`ColorRegistryEngineImpl`)
  - 브라우저 싱글턴: `src/resource/color-registry.ts` (`ColorRegistry`)
- 두 레지스트리는 `src/engine/color-conversion.ts`를 공유하지만, 현재 `CMYKColor`만 다룬다.
- 스타일 해석은 `src/engine/style-resolver.ts`의 7층 상속 모델(`inheritStyle → frame styleName → frame textStyle → block styleName → block textStyle → run characterStyleName → run inlineStyle`)을 따른다.
- 인쇄 출력 데이터는 `src/types/print/post-data.type.ts`의 `PrintPostData`로 추출되며 `extract-post-data.ts`(`@publix/pdf-renderer`)가 소비한다.

---

## 2. 목표 및 완료 조건 (게이트 G2)

1. 단일 순수 모듈 `src/engine/color-resolver.ts`가 Process/Spot, CMYK/Lab, Tint Swatch, Mixed Ink Swatch, 시스템 스와치 4종(`[None]`, `[Paper]`, `[Black]`, `[Registration]`)을 해석하고, 브라우저 `ColorRegistry`와 Node `ColorRegistryEngineImpl`이 100% 동일 결과를 반환한다.
2. 문서 내 모든 색상 적용 대상(텍스트·밑줄·취소선·외곽선·프레임 배경/테두리·직선·표 테두리/셀 배경/대각선·단 구분선·각주 구분선·**그레이스케일/1비트 이미지 별색 착색**)이 `tint`(0–100%)와 `overprint`(boolean)을 지원하고 `PrintPostData`에 `PrintColorSpec`을 정확히 방출한다.
3. `[Black]` 100% 자동 오버프린트(`DocumentData.inkManager?.overprintBlack100`)가 엔진에서 결정된다.
4. `renameColorInDocumentData`, `replaceColorInDocumentData`, `mergeColorsInDocumentData`, `findUnusedSwatches`, `book-sync.ts`가 모든 스와치 참조(15개 경로)와 DAG를 원자적으로 유지한다.
5. 기존 CMYK 전용 `DocumentData` JSON 직렬화가 \*\*바이트 단위로 동일(I1)\*\*하며, `verify-engine-dom-free.mjs` 및 `verify-canvas-parity.mjs`를 모두 통과한다.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC02-01: 스타일 · 레이아웃 · 이미지 · 문서 · PrintPostData 타입 확장

- **수정 파일**:
  - `packages/layout-element/src/types/style/color.type.ts` — Phase 0 §5.1·§5.3 스와치·`PlacedSpotInkInfo`·`InkManagerConfig` 타입 전체 정의/동기화(서브모듈이 `@publix/core`에 직접 의존하지 않는 독립 패키지 구조이므로 `color.type.ts`에 동일 타입을 정의하고 Phase 5/CI에서 `satisfies` 교차 타입 동등성 테스트로 drift 0% 보장).
  - `packages/layout-element/src/types/style/text-style.type.ts`:
    - `colorTint?: number`, `colorOverprint?: boolean`
    - `underlineColorTint?: number`, `underlineColorOverprint?: boolean`
    - `breaklineColorTint?: number`, `breaklineColorOverprint?: boolean`
    - `outlineColorTint?: number`, `outlineColorOverprint?: boolean`
  - `packages/layout-element/src/types/style/text-inline-style.type.ts`: 위 8개 필드 동일 추가.
  - `packages/layout-element/src/types/layout/frame.type.ts`:
    - `FrameLineStyle`: `strokeTint?: number`, `strokeOverprint?: boolean`
    - `FrameData`: `backgroundTint?: number`, `backgroundOverprint?: boolean`, `borderTint?: number`, `borderOverprint?: boolean`
  - `packages/layout-element/src/types/layout/image.type.ts`:
    - `colorizeColor?: string` (그레이스케일/1비트 비트맵 이미지 별색 착색용 스와치 키, `omit-when-undefined`)
    - `colorizeTint?: number` (0–100, 기본 100, `omit-when-default`)
    - `colorizeOverprint?: boolean` (기본 false, `omit-when-default`)
    - `placedSpotInks?: PlacedSpotInkInfo[]` (DTP 배치 PDF/EPS/AI/PSD/TIFF에서 감지된 내장 별색 목록, `omit-when-empty`)
  - `packages/layout-element/src/types/layout/table.type.ts`:
    - `TableBorderFace`: `readonly tint?: number`, `readonly overprint?: boolean`
    - `TableCellData`: `backgroundTint?: number`, `backgroundOverprint?: boolean`, `diagonalTint?: number`, `diagonalOverprint?: boolean`
  - `packages/layout-element/src/types/layout/text-frame.type.ts` (단 구분선): `tint?: number`, `overprint?: boolean`.
  - `packages/layout-element/src/types/layout/note.type.ts` (각주/미주 구분선): `tint?: number`, `overprint?: boolean`.
  - `packages/layout-element/src/types/layout/document.type.ts`:
    - `colors?: CMYKColorSet`
    - `mixedInkGroups?: MixedInkGroupDef[]` (`omit-when-empty`)
    - `inkManager?: InkManagerConfig` (`omit-when-undefined`)
  - `packages/layout-element/src/types/print/post-data.type.ts`:
    - `PrintColorSpec` 추가.
    - `PrintPostDataChar`: `colorSpec?: PrintColorSpec`, `outlineColorSpec?: PrintColorSpec`.
    - `PrintPostDecoration`: `colorSpec?: PrintColorSpec`.
    - `PrintPostColumnRule`: `colorSpec?: PrintColorSpec`.
    - `PrintPostData`: `colorSpec?: PrintColorSpec`, `backgroundColorSpec?: PrintColorSpec`, 테이블 테두리/대각선 엔트리에 `colorSpec?: PrintColorSpec`, 이미지 엔트리에 `colorizeColorSpec?: PrintColorSpec` 및 `placedSpotInks?: PlacedSpotInkInfo[]`.
    - 기존 `color: CMYKColor` 필드는 하위 호환 폴백 CMYK로 유지한다.
  - **Phase 7(그라디언트 옵션) 확장점 보존(SC-D14)**: `PrintColorSpec`은 변경 없이 그라디언트 스톱 값으로 재사용되므로 스톱 친화적 불변 구조를 유지한다.

### WU-SC02-02: 단일 색상 해석 엔진 (`color-resolver.ts`) 및 Lab/Tint/MixedInk 화면 변환

- **신규 파일**:
  - `packages/layout-element/src/engine/color-resolver.ts` (DOM 무의존 순수 엔진)
  - `packages/layout-element/src/engine/color-resolver.test.ts`
- **수정 파일**:
  - `packages/layout-element/src/engine/color-conversion.ts` (D50→Bradford→sRGB, `applyTintToRgb`, `blendSubtractiveInksToRgb` — Phase 1 수학 스펙과 완전 동일)
  - `packages/layout-element/src/engine/types.ts` (`ColorRegistryEngine` 확장)
  - `packages/layout-element/src/engine/color-registry-engine.ts`
  - `packages/layout-element/src/resource/color-registry.ts`
- **정확한 메서드 계약 (`ColorRegistryEngine`)**:
  - `init(colorSet: CMYKColorSet): void`
  - `get(name: string): CMYKColor` (기존 호환 — 레거시·Base·Tint·MixedInk 모두 유효 CMYK 0–255 반환)
  - `getCSSColor(name: string, tint?: number): string`
    - `[None]` → `'transparent'`
    - `[Paper]` → `'#FFFFFF'`
    - `[Registration]` → `'#000000'` (tint < 100이면 백지 보간 회색)
    - `BaseColorSwatch` (`colorModel === 'lab'`): D50→sRGB 변환 후 `applyTintToRgb(..., tint ?? 100)` → `#RRGGBB`.
    - `BaseColorSwatch` (`colorModel === 'cmyk'`): `cmykToRgb` 후 `applyTintToRgb(..., tint ?? 100)` → `#RRGGBB`.
    - `TintColorSwatch`: 부모의 `#RRGGBB`에 `effectiveTint = (swatch.tint * (tint ?? 100)) / 100` 적용.
    - `MixedInkColorSwatch`: 각 성분의 대표 RGB와 `comp.tint * ((tint ?? 100) / 100)`을 `blendSubtractiveInksToRgb`로 합성 → `#RRGGBB`.
  - `getPrintColorSpec(name: string, options?: { tint?: number; overprint?: boolean; isTextOrLine?: boolean; inkManager?: InkManagerConfig }): PrintColorSpec`:
    - `[None]` → `{ kind: 'none' }`, `[Paper]` → `{ kind: 'paper' }`, `[Registration]` → `{ kind: 'registration', tint, overprint }`.
    - `BaseColorSwatch`:
      - `process`: CMYK 각 채널에 `tint / 100` 스케일링. `[Black]` 자동 오버프린트 판정: `overprint === undefined && inkManager?.overprintBlack100 !== false && isTextOrLine === true && isPureK100(cmyk) && effectiveTint === 100` → `overprint: true, overprintMode: inkManager?.defaultOverprintMode ?? 1`.
      - `spot`: `{ kind: 'spot', spotName: swatch.spotName ?? name, tint: effectiveTint, alternate, inkType, solidity, overprint }`.
    - `TintColorSwatch`: 부모 해소 후 `effectiveTint = (swatch.tint * (localTint ?? 100)) / 100`.
    - `MixedInkColorSwatch`: 각 성분별 `tint = (comp.tint * (localTint ?? 100)) / 100`으로 `kind: 'devicen'` 생성(단, `localTint === 0`이면 0% 채널 유지).
  - `isSpot(name: string): boolean`
  - `getSwatch(name: string): BaseColorSwatch | TintColorSwatch | MixedInkColorSwatch | undefined`
  - `getOpacityHex(opacity: number): string` (기존 유지)
- **필수 테스트 (`color-resolver.test.ts`)**:
  - `ColorRegistry` vs `ColorRegistryEngineImpl` 전 케이스(레거시, Spot CMYK, Spot Lab, Tint×LocalTint, MixedInk×LocalTint, `[None]`/`[Paper]`/`[Black]`/`[Registration]`) 100% 결과 동등성 검증.
  - `[Black]` 100% 텍스트에서 `overprintBlack100: true` → `overprint: true`, `overprint: false` 명시 오버라이드 → `overprint: false`, `tint: 90` → 자동 오버프린트 미적용 검증.

### WU-SC02-03: 7층 스타일 해석기 · 텍스트/프레임/이미지/표 엔진 · 캐시 무효화

- **수정 파일**:
  - `packages/layout-element/src/engine/style-resolver.ts` — `colorTint`, `colorOverprint`, 장식선별 tint/overprint를 7층 상속 규칙에 추가(`inheritStyleFieldsEqual`에도 포함해 캐시 누락 차단).
  - `packages/layout-element/src/engine/document-engine.ts` & `page-engine.ts` — `inkManager`를 리소스 컨텍스트로 하위 엔진에 전달.
  - `packages/layout-element/src/engine/text-frame-engine.ts` — `_computeDecorations()`, 라인/런 스타일 해석, `refreshStyleResources()` 시 tint/overprint/Lab 변경에 따른 증분 캐시 무효화.
  - `packages/layout-element/src/engine/paragraph-canvas.ts` — Canvas 렌더링 시 `colorRegistry.getCSSColor(colorName, colorTint)` 적용 (`[None]`이면 fill/stroke 생략).
  - `packages/layout-element/src/engine/paragraph-print.ts` — `PrintPostDataChar`에 `colorSpec`, `outlineColorSpec` 정확히 채우기.
  - `packages/layout-element/src/engine/frame-engine.ts` — `backgroundColorSpec`, `colorSpec`(테두리/직선) 방출.
  - `packages/layout-element/src/engine/image-engine.ts` — `colorizeColor` 존재 시 `colorizeColorSpec` 방출, `placedSpotInks` 보존, 화면용 그레이스케일 착색 Canvas 합성(`pixelOut = lerp(white, spotRgb, (1 - gray) * tint/100)`).
  - `packages/layout-element/src/engine/table-engine.ts` — 셀 배경/테두리/대각선의 `colorSpec` 방출.
- **필수 테스트**:
  - `packages/layout-element/src/engine/__tests__/spot-color-engine.test.ts` 신규 작성:
    - 문단 스타일의 `colorTint: 60` + 인라인 런의 `colorOverprint: true` 7층 상속 검증.
    - 동일 스와치 이름의 Lab 값만 바꾼 뒤 `refreshStyleResources()` 호출 시 캐시가 무효화되어 새 hex/PrintColorSpec이 나오는지 검증.
    - 프레임/표/직선/텍스트/각주 구분선/이미지 별색 착색 모두 `printPostData`에 정확한 `colorSpec`이 방출되는지 검증.

### WU-SC02-04: 브라우저 Custom Element 렌더링 연동

- **수정 파일**:
  - `packages/layout-element/src/components/layout/document.element.ts` (`updateStyleResources(styles, colors, options?: { mixedInkGroups?, inkManager? })`, `omit-when-empty` 직렬화)
  - `packages/layout-element/src/components/layout/text-frame.element.ts`
  - `packages/layout-element/src/components/layout/frame.element.ts`
  - `packages/layout-element/src/components/layout/image.element.ts` (`colorizeColor` 착색 캔버스 결과 반영)
  - `packages/layout-element/src/components/layout/table.element.ts`
  - `packages/layout-element/src/components/layout/column.element.ts`
- **상세 스펙**:
  - DOM 요소는 오직 `colorRegistry.getCSSColor(name, tint)`만 호출한다(직접 계산 금지).
  - `backgroundColor === '[None]'`일 때 `backgroundColor` 스타일을 설정하지 않는다.
  - `overprint === true`인 요소에는 `data-overprint="true"` 속성 부여.

### WU-SC02-05: 문서 전역 스와치 참조 재기록기 · `EditManager` · `book-sync`

- **신규 파일**:
  - `packages/layout-element/src/engine/color-references.ts`
  - `packages/layout-element/src/engine/color-references.test.ts`
- **수정 파일**:
  - `packages/layout-element/src/engine/book-sync.ts` (`planColors`가 확장 스와치 구조 깊은 비교, `mixedInkGroups`·`inkManager` 동기화 지원)
  - `packages/layout-element/src/edit/edit-manager.ts` (`clearParagraphStyleOverrides`, `clearCharacterStyleOverrides`, `extractStyleOverrideForRedefine`에 `tint`/`overprint` 필드 포함)
  - `packages/layout-element/src/engine/document-normalize.ts` (`tint === 100`, `overprint === false` 기본값 생략 정규화)
- **정확한 구현 계약 (`color-references.ts`)**:
  - 문서 내 **모든 색상 참조 경로 15곳**을 단일 순회기로 방문:
    1.  `DocumentData.textStyle` (4개 색 필드)
    2.  `PageData.textStyle` (4개)
    3.  `MasterPage.textStyle` 및 마스터 프레임
    4.  `NamedStyleDefinition.textStyle` (4개)
    5.  `Story.paragraphs[].textStyle` 및 `Story.content[].textInlineStyle`
    6.  `FrameData.backgroundColor` / `borderColor` / `lineStyle.strokeColor`
    7.  `ImageData.colorizeColor` (그레이스케일/1비트 이미지 별색 착색)
    8.  `TextFrameData.textStyle` / `paragraphs[]` / `content[]` / `columnRule.color`
    9.  `TableData.borders.h[][]` / `borders.v[][]`
    10. `TableCellData.backgroundColor` / `diagonalColor` 및 셀 내부 프레임 재귀
    11. `FootnoteOptions.rule.color` / `EndnoteOptions.rule.color`
    12. `DocumentData.colors`의 `TintColorSwatch.parentName`
    13. `DocumentData.colors`의 `MixedInkColorSwatch.components[].name`
    14. `DocumentData.mixedInkGroups[].inks[].name`
    15. `DocumentData.inkManager.inks` 키 및 `aliasTo`
  - 제공 함수:
    - `renameColorInDocumentData(doc, from, to): DocumentData`
    - `replaceColorInDocumentData(doc, from, to): DocumentData` (삭제 시 치환 — `from` 키 제거, `from`을 참조하던 모든 곳을 `to`로 교체; `to`가 Process이고 `from`을 참조하던 MixedInk가 있으면 중복 채널 병합 또는 유효성 정리)
    - `mergeColorsInDocumentData(doc, sourceNames, targetName): DocumentData`
    - `findUnusedSwatches(doc): string[]` (시스템 예약 스와치 4종 및 `linkedExternal === true`이며 배치된 이미지의 `placedSpotInks`에 존재하는 스와치 제외, Tint/MixedInk가 참조하는 부모는 사용 중으로 간주)
    - `countSwatchReferences(doc, name): number` (삭제 확인 다이얼로그 표시용)
- **필수 테스트 (`color-references.test.ts`)**:
  - 위 15개 참조 위치 전부에서 `rename`, `replace`, `merge`, `findUnusedSwatches`, `countSwatchReferences` 동작 검증.
  - 연쇄 이름 변경 `A → B → C` 검증.

---

## 4. 검증 게이트 (G2)

```bash
cd packages/layout-element
pnpm tsc --noEmit
pnpm vitest run src/engine/color-resolver.test.ts src/engine/color-references.test.ts src/engine/__tests__/spot-color-engine.test.ts src/engine/book-sync.test.ts src/engine/long-doc-byte-identity.test.ts
node scripts/verify-engine-dom-free.mjs
node scripts/verify-canvas-parity.mjs
```

---

## 5. 금지 사항 (DO NOT)

1. 사용자 승인 없이 `packages/layout-element/`를 수정하거나 `dist/`를 빌드하지 않는다.
2. `getCSSColor(name, tint)`를 `#RRGGBB + opacityHex`로 구현하지 않는다(Tint는 불투명 망점).
3. `src/engine/` 내부에서 `window`, `document`, DOM API를 참조하지 않는다.
4. 기존 CMYK 문서의 직렬화 결과에 `kind: 'base'`, `tint: 100`, `overprint: false` 같은 기본값 키를 추가해 byte-identity를 깨뜨리지 않는다.

---

## 6. 작업 내역 (2026-12-28 구현 완료 기록)

> **기준 커밋:** `0113df44` (`main`, `packages/layout-element` 서브모듈 HEAD `a055d31`). 구현 완료 후 사용자 요청으로 `git commit`을 수행했으며, `dist/` 빌드는 수행하지 않았다(`AGENTS.md`의 build 승인 규정 준수). **변경 범위:** `packages/layout-element`만 수정(계획 문서 포함). **신규 파일 5개**(`color-resolver.ts`·`color-references.ts` + 필수 테스트 3개), **수정 파일 47개**(계획 대상 파일 + 엔진 일관성을 위한 타입/유틸/구성요소/스크립트). **검증:** `tsc --noEmit` 오류 0, 전체 Vitest **120 files / 1,312 tests PASS**, G2 지정 5개 테스트 파일 **45 tests PASS**, `verify-engine-dom-free.mjs` PASS, `verify-canvas-parity.mjs` **31 checks ALL PASS**, 루트 `pnpm -r --if-present typecheck` PASS.

### 6.1 WU별 구현 내역

| WU         | 상태    | 구현 내용                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-SC02-01 | ✅ 완료 | `types/style/color.type.ts`에 Phase 0 §5.1·§5.3 스와치·`PlacedSpotInkInfo`·`SpotInkOverride`·`InkManagerConfig`·`PrintColorSpec`·`PrintColorSpecOptions`·예약 상수까지 단일 정의. `TextStyle`/`TextInlineStyle` 8필드(`colorTint`/`colorOverprint`/underline·breakline·outline 각 tint·overprint), `FrameLineStyle` `strokeTint`/`strokeOverprint`, `FrameData` `backgroundTint`/`backgroundOverprint`/`borderTint`/`borderOverprint`, `ImageData` `colorizeColor`/`colorizeTint`/`colorizeOverprint`/`placedSpotInks`, `BorderFace`/`TableCellData`, `TextFrameColumnRule`, `NoteRuleOptions`, `DocumentData.colors`/`mixedInkGroups`/`inkManager` 확장. `PrintPostData` 계열에 `colorSpec`/`outlineColorSpec`/`backgroundColorSpec`/`colorizeColorSpec`/`placedSpotInks` 및 테이블 border/diagonal `colorSpec` 추가(기존 CMYK 필드는 폴백으로 보존).                                                                                                                                                                                                                                                                                                                                                                |
| WU-SC02-02 | ✅ 완료 | `engine/color-conversion.ts`에 Phase 1과 동일한 D50→Bradford D65→sRGB, `applyTintToRgb`(백지 선형 보간), `blendSubtractiveInksToRgb`(감산 반사율 곱), `hexToRgb` 구현. `engine/color-resolver.ts` 신규: Process/Spot·CMYK/Lab·Tint×LocalTint·MixedInk×LocalTint·`[None]`/`[Paper]`/`[Black]`/`[Registration]`·`[Black]` 100% 자동 오버프린트(`overprintBlack100`·`defaultOverprintMode`)·`isSpot`·`getSwatch`·`getPrintColorSpec`·`get`(레거시/Base/Tint/MixedInk 유효 CMYK)·스와치 정규화/직렬화 축약을 단일 구현. `ColorRegistryEngineImpl`과 브라우저 `ColorRegistry` 및 `ColorRegistrySingletonAdapter`가 전부 이 리졸버에 위임해 100% 동일 결과.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| WU-SC02-03 | ✅ 완료 | `TEXT_INLINE_STYLE_FIELDS` 및 `inlineStyleEqual`/`styleShallowEqual`(엔진·edit·run-map·canvas)에 8필드 반영. `text-frame-engine.ts`: `_computeDecorations()`/`getCompositionMarkerRects()`의 tint·overprint 그룹핑·CSS 해석, `getEffectiveStyleAt` 7층 필드 전파, outline 캐시 키에 outline tint 포함, `refreshStyleResources()`가 증분 캐시·스타일 캐시를 무효화하고 장식선을 재해석. `paragraph-canvas`/`canvas.element`가 paint 시점 `getCSSColor(name, tint)`·`[None]` 생략·overprint 명령 전달. `paragraph-print`·`frame-engine`·`table-engine`·`image-engine`·`footnote-layout`이 `PrintColorSpec`을 정확히 방출(텍스트·밑줄/취소선·외곽선·단 구분선·각주 구분선·프레임 배경/테두리·직선·표 테두리/셀 배경/대각선·이미지 별색 착색·`placedSpotInks`). `DocumentEngine`/`PageEngine` `EngineResources.inkManager` 전달(`docDefaults`·`resources`·표/셀 체인 포함). `image-engine.ts`에 순수 `colorizeGrayscalePixels`(`lerp(white, spotRgb, (1-gray)*tint/100)`) 추가. `table-engine` 셀 배경은 `backgroundColorSpec`, 테두리·대각선은 `colorSpec`으로 방출.                                                                                                                                                     |
| WU-SC02-04 | ✅ 완료 | `document.element.ts`: `updateStyleResources(styles, colors, options?: { mixedInkGroups?, inkManager? })`, `mixedInkGroups`/`inkManager` omit-when-empty/undefined 직렬화 및 엔진 주입, 컬러 리소스 변경 시 text-frame refresh + frame/table/td/image 재렌더. `text-frame.element`·`column.element`·`frame.element`·`table.element`·`td.element`·`image.element`·`canvas.element`·`note-band-dom`: DOM은 `getCSSColor(name, tint)`만 소비(직접 계산 금지), `backgroundColor === '[None]'`은 스타일 미설정, `overprint === true`에 `data-overprint="true"`, `image.element`는 캔버스 착색 합성 결과 반영. `note-text-controller`/`text-edit-controller` 낙관적 렌더도 tint·overprint 반영. `utils/css-color.ts` tint 전달.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| WU-SC02-05 | ✅ 완료 | `engine/color-references.ts` 신규: 15개 참조 경로(문서/페이지/마스터 페이지·프레임·명명 스타일·스토리 문단/런·프레임 색/테두리/직선·이미지 colorizeColor·텍스트프레임/파라그래프/런/단 구분선·표 수평/수직 보더·셀 배경/대각선/내부 프레임 재귀·각주/미주 구분선·Tint parentName·MixedInk components·mixedInkGroups·inkManager key/aliasTo)를 단일 순회기로 처리하는 `renameColorInDocumentData`/`replaceColorInDocumentData`/`mergeColorsInDocumentData`/`findUnusedSwatches`/`countSwatchReferences` 구현. `replace`/`merge`에서 Process 대상 Mixed Ink 중복 채널 병합·0 spot Mixed Ink 유효성 정리 포함. `book-sync.ts`: 확장 스와치 깊은 비교 유지 + `mixedInkGroups`/`inkManager`(`colors` 동기화 옵션) 동기화. `edit-manager.ts`의 `clearParagraphStyleOverrides`/`clearCharacterStyleOverrides`/`extractStyleOverrideForRedefine` 경로는 `TEXT_INLINE_STYLE_FIELDS`·런맵 일반 복사 경로 단일 소스를 통해 tint/overprint를 자동 포함한다(중복 하드코딩 없음). `document-normalize.ts`: Tint 100·Overprint false 기본값 정리(frame/lineStyle/table border/cell/image/columnRule/note rule/스타일/문단/런 전수), `colors` 레거시 축약 정규화, `mixedInkGroups` omit-when-empty, `inkManager` omit-when-undefined. |

### 6.2 구현 중 정직하게 확정·발견한 사항

- **브라우저/Node 100% 동등성:** 두 레지스트리 모두 동일 `ColorResolver` 인스턴스 로직에 위임하므로 Lab 변환·Tint·MixedInk·시스템 스와치·PrintColorSpec 결과가 구조적으로 어긋날 수 없다. `color-resolver.test.ts`에서 전 케이스(`get`/`getCSSColor`(tint 5종)/`getPrintColorSpec`(6 옵션)/`isSpot`/`getSwatch`)를 교차 비교했다.
- **기존 `ColorRegistryEngine` 소비자 호환:** `paragraph-print`/`ImageEngine.buildPrintPostData`처럼 테스트가 최소 색상 스텁을 넘기는 경로는 `getPrintColorSpec`/`ready`를 선택적으로 소비해 미지원 스텁에서도 기존 동작을 보존하며, 실제 엔진(`ColorRegistryEngineImpl`/`ColorRegistry`)에서는 항상 `colorSpec`을 방출한다. `run-map-tokens.test.ts`의 미초기화 레지스트리 케이스는 `ready === false`일 때 spec 방출만 생략해 회귀를 막았다.
- **Process CMYK Tint 스케일:** `PrintColorSpec`의 Process CMYK 채널은 정확한 `channel * tint / 100`(부동소수 유지)으로 방출하고, 레거시 호환 `get()`는 0–255 정수 바이트로 반올림한다. DOM/CSS Tint는 알파가 아닌 불투명 백지 보간(`applyTintToRgb`)이며 `backgroundOpacity`는 기존 직교 `/ca`·alpha 경로를 그대로 유지한다.
- **`[Black]` 자동 오버프린트:** `isPureK100(cmyk)`(C=M=Y=0, K=255) + `effectiveTint === 100` + `isTextOrLine === true` + `overprintBlack100 !== false` + `overprint === undefined`에서 `overprint: true`와 `overprintMode: defaultOverprintMode ?? 1`을 도출한다. 명시 `overprint: false`와 `tint: 90`은 자동 오버프린트를 적용하지 않는다.
- **이미지 착색:** `colorizeGrayscalePixels`는 알파 0 픽셀을 투명 보존하고 `lerp(white, spotRgb, (1-gray) * tint/100)` 공식을 순수 엔진 함수로 소유한다. DOM `image.element`는 `getCSSColor(name, 100)` RGB와 `colorizeTint`를 사용해 캔버스 `ImageData`에 적용한다(`getImageData`/`putImageData` 미지원 환경은 원본 표시 유지).
- **`verify-engine-dom-free.mjs` 기존 오탐 수정:** 기존 `book-sync-drift.test.ts`의 옵셔널 체이닝 `?.items`가 DOM `.items` 정규식에 오탐(7건)으로 잡혀 G2 정적 감시가 실패하던 것을, DOM 토큰 정규식을 `(?<![.?])\.items\b`로 보정해 데이터 프로퍼티 `?.items`를 제외했다(신규 엔진 파일은 DOM 참조 0건).
- **`dist/` 빌드 미수행:** `AGENTS.md` 및 계획서 §5.1에 따라 `dist/` 빌드는 사용자 명시 승인 대상이므로 수행하지 않았다. G2는 소스 경로 Vite/Vitest 게이트로 검증했다. 루트 워크스페이스 전체 `typecheck`는 통과했다.

### 6.3 검증 결과 (G2)

| 항목                       | 명령/범위                                                                                                                                                                                                     | 결과                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 타입체크                   | `cd packages/layout-element && pnpm tsc --noEmit`                                                                                                                                                             | ✅ 통과 (오류 0)                                                   |
| G2 지정 Vitest             | `pnpm vitest run src/engine/color-resolver.test.ts src/engine/color-references.test.ts src/engine/__tests__/spot-color-engine.test.ts src/engine/book-sync.test.ts src/engine/long-doc-byte-identity.test.ts` | ✅ **5 files / 45 tests PASS** (신규 12 + 7 + 7 = 26, 기존 16 + 3) |
| 전체 Vitest                | `pnpm vitest run`                                                                                                                                                                                             | ✅ **120 files / 1,312 tests PASS**                                |
| 엔진 DOM-free 정적 감시    | `node scripts/verify-engine-dom-free.mjs`                                                                                                                                                                     | ✅ 통과                                                            |
| Canvas 패리티              | `node scripts/verify-canvas-parity.mjs`                                                                                                                                                                       | ✅ **ALL PASS (31 checks)**                                        |
| 루트 워크스페이스 타입체크 | `pnpm -r --if-present typecheck`                                                                                                                                                                              | ✅ 전 패키지/앱 통과                                               |
| Node 엔진 호환             | `npx tsx scripts/verify-engine-node.mjs`                                                                                                                                                                      | ✅ **36 passed, 0 failed**                                         |

---

### 6.4 패치 작업 로그 — 2026122810 (WU-SC02-P01 ~ P07)

> **기준 커밋:** 메인 `74eca485` / 서브모듈 `e04b59a`. 위 §6.1·§6.3의 초기 구현 기록 중 정규화 기본값(`overprint: false` 제거)과 검증 수치는 본 패치 로그가 갱신한다. **`dist/` 빌드는 수행하지 않았다.**

| WU          | 수정 파일                                                                                                                                                                                              | 수정 요약                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 추가·갱신 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-SC02-P01 | `src/engine/color-resolver.ts`, `color-resolver.test.ts`                                                                                                                                               | Mixed Ink `_resolveMixedInkPrintSpec`의 spot 성분 이름을 `base.spotName ?? comp.name`으로 해석해 `/DeviceN` 판 이름이 `/Separation`과 일치하도록 수정. `spotName` 누락 시 키 이름으로 폴백.                                                                                                                                                                                                                                                                                                                                                                              | `color-resolver.test.ts` +1 (`13 tests`): BrandRed(spotName 지정)+K, CustomGold(spotName 생략)+K, Browser/Engine 패리티 검증. 기존 `mixedInk` 기대값도 `PANTONE 185 C`로 갱신.                                                                                                                                                                                                                                                                                        |
| WU-SC02-P02 | `src/engine/document-normalize.ts`, `frame-engine.ts`, `line-geometry.ts`, `text-frame-engine.ts`, `components/layout/frame.element.ts`, `td.element.ts`, `engine/__tests__/spot-color-engine.test.ts` | `cleanStyleColorDefaults`에 `stripDefaultTint` 옵션 도입 — 루트 `DocumentData.textStyle`에만 적용하고 7층 하위 스타일의 `tint: 100`·`overprint: false` 오버라이드 보존. 텍스트/라인 계열(`columnRule`, BorderFace, diagonalOverprint, borderOverprint, strokeOverprint, 각주 rule)의 명시적 `overprint: false` 녹아웃 보존, 채우기(`backgroundOverprint`/`colorizeOverprint`)는 기존 omit 유지. `FrameEngine` 정규화·`normalizeLineStyle`·`normalizeColumnRule`·DOM setter/직렬화 3곳(`_layoutStructure`/`_syncEngineFrameData`/`_rawData`) 및 td 직렬화 동일 규칙 적용. | `spot-color-engine.test.ts` +2 (`9 tests`): 기존 정규화 테스트 갱신, `[Black]` 100% 명시적 녹아웃 7개 대상(text/border/line/table border/diagonal/columnRule/footnote rule) `normalizeDocumentData`→`DocumentEngine.printPostData` 라운드트립, 문단 스타일 아래 인라인 `colorTint: 100`/`colorOverprint: false` 복원 오버라이드 보존. 레거시 CMYK byte-identity(I1) 유지. DOM 테스트에 frame `borderOverprint: false`/td `diagonalOverprint: false` 직렬화 검증 포함. |
| WU-SC02-P03 | `src/engine/color-references.ts`, `color-references.test.ts`                                                                                                                                           | `visitDocumentColorSlots`의 `mixedInkGroups.inks`·`colors` Mixed Ink 성분에서 `type: "spot"`만 이름 매핑하도록 가드 추가(Process 원색 `Cyan`/`Magenta`/`Yellow`/`Black` 보호). `cleanupMixedInksAfterReplacement`는 치환으로 `targetName`이 된 spot 성분만 분해하고, 0-잉크 Process(`{0,0,0,0}`) 분해 결과가 0채널이면 무효 `{name,type:'process'}`를 남기지 않고 제거. `collectAffectedMixedInkKeys`도 spot 성분만 영향 대상으로 판정.                                                                                                                                  | `color-references.test.ts` +2 (`9 tests`): 사용자 `"Yellow"` 스와치와 Mixed Ink/mixedInkGroups의 Process `"Yellow"` 공존 시 rename/replace/count/findUnused 보호 검증, 0-잉크 `ProcessWhite` 치환 시 무효 Process 성분 미잔류 및 단일 spot Mixed Ink 제거·참조 `ProcessWhite` 정리 검증.                                                                                                                                                                              |
| WU-SC02-P04 | `src/components/layout/frame.element.ts`, `td.element.ts`, `src/components/layout/dom-test-shims.ts`, `src/components/layout/spot-color-dom.test.ts`                                                   | `removeProperty('backgroundColor')` camelCase no-op를 CSSOM 규격 kebab-case `removeProperty('background-color')`로 수정(frame/td). DOM 테스트 셰임의 `CSSStyleDeclaration.removeProperty`를 kebab-case만 유효/ camelCase no-op으로 보강해 회귀를 실제로 탐지.                                                                                                                                                                                                                                                                                                            | 신규 `spot-color-dom.test.ts` 중 2 tests: frame/td `SpotA`→`[None]` 전환 후 `style.backgroundColor === ''` 및 `getPropertyValue('background-color') === ''`.                                                                                                                                                                                                                                                                                                          |
| WU-SC02-P05 | `src/components/layout/canvas.element.ts`, `src/components/layout/canvas.element.test.ts`                                                                                                              | `_paintCharGlyph`/`_paintChar`에서 `hasFill`과 `hasOutline`을 분리해 둘 다 없을 때만 조기 반환. `color: "[None]"` + `outline > 0` + 유효 `outlineColor`면 fill/fillText·synthetic bold 생략하고 stroke/strokeText만 실행. fill 있음 + `outlineColor: "[None]"`이면 외곽선 생략.                                                                                                                                                                                                                                                                                          | 신규 `canvas.element.test.ts` 6 tests: fillText/glyph 각각 속빈 글자 외곽선만, 외곽선 없음/`[None]` 둘 다 없음, fill만 있고 outline `[None]` 케이스.                                                                                                                                                                                                                                                                                                                  |
| WU-SC02-P06 | `src/components/layout/image.element.ts`, `src/components/layout/spot-color-dom.test.ts`                                                                                                               | `set data`의 `colorizeTint` 정규화(`100→undefined`)와 `colorizeOverprint` 정규화(`false/비boolean→undefined`)를 개별 setter와 일치시켜 getter 표현 일관성 확보.                                                                                                                                                                                                                                                                                                                                                                                                          | 신규 `spot-color-dom.test.ts` 중 1 test: `set data`로 `colorizeTint:100`/`colorizeOverprint:false`→getter `undefined`, `40`/`true`→보존 검증.                                                                                                                                                                                                                                                                                                                         |
| WU-SC02-P07 | 전체 검증 + `docs/plan/2026122803_SPOT_COLOR_02_LAYOUT_ELEMENT_ENGINE_PLAN.md`                                                                                                                         | 전체 G2 게이트 및 루트 타입체크 실행, 본 §6.4 로그 기록.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **추가 테스트 14개 / 신규 테스트 파일 2개** (`spot-color-dom.test.ts` 3, `canvas.element.test.ts` 6, 기존 3개 파일 +5): G2 지정 5개 파일 **50 tests** (기존 45), 전체 **122 files / 1,326 tests** (기존 120 / 1,312).                                                                                                                                                                                                                                                 |

#### 6.4.1 최종 검증 결과 (2026122810)

| 항목                       | 명령/범위                                                                                                                                                                                                     | 결과                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 타입체크                   | `cd packages/layout-element && pnpm tsc --noEmit`                                                                                                                                                             | ✅ 통과 (오류 0)                                                                                    |
| G2 지정 Vitest             | `pnpm vitest run src/engine/color-resolver.test.ts src/engine/color-references.test.ts src/engine/__tests__/spot-color-engine.test.ts src/engine/book-sync.test.ts src/engine/long-doc-byte-identity.test.ts` | ✅ **5 files / 50 tests PASS** (resolver 13, references 9, spot-engine 9, book-sync 16, long-doc 3) |
| 전체 Vitest                | `pnpm vitest run`                                                                                                                                                                                             | ✅ **122 files / 1,326 tests PASS**                                                                 |
| 엔진 DOM-free 정적 감시    | `node scripts/verify-engine-dom-free.mjs`                                                                                                                                                                     | ✅ 통과                                                                                             |
| Canvas 패리티              | `node scripts/verify-canvas-parity.mjs`                                                                                                                                                                       | ✅ **ALL PASS (31 checks)**                                                                         |
| 루트 워크스페이스 타입체크 | `pnpm -r --if-present typecheck`                                                                                                                                                                              | ✅ 전 패키지/앱 통과                                                                                |
| Node 엔진 호환             | `npx tsx scripts/verify-engine-node.mjs`                                                                                                                                                                      | ✅ **36 passed, 0 failed**                                                                          |
| `dist/` 빌드               | 사용자 명시 승인 전까지 미수행                                                                                                                                                                                | ⏸ 미수행 (계획 §5.1·`AGENTS.md` 준수)                                                               |

---

### 6.5 교차 감사 보강 패치 로그 — 2026122813 (WU-XP-01 ~ WU-XP-05, WU-XP-10 정합)

> **기준 커밋:** 메인 `8f254e7` / 서브모듈 `7b0aaf6`. Track A 구현 커밋 `6e0b84b` (`fix(spot-color): preserve knockout overprint, guard protected swatches, and harden book-sync/isSpot`) 후, 계획 최종 게이트의 `pnpm typecheck` 명령을 지원하기 위해 `749dfb4` (`chore(layout-element): add typecheck script`)를 추가했다. `dist/`는 빌드·커밋하지 않았다.

| WU                | 상태    | 구현 내역                                                                                                                                                                                                                                                                     | 테스트                                                                                                                             |
| ----------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| WU-XP-01          | ✅ 완료 | `document-normalize.ts`·`frame-engine.ts`에서 `backgroundOverprint`/`borderOverprint`/`colorizeOverprint`/`diagonalOverprint`의 명시적 `false`를 보존하고 `undefined`·비불리언만 제거. `image-engine`·DOM(`frame.element.ts`/`image.element.ts`/`td.element.ts`)도 동일 규칙. | `spot-color-engine.test.ts`에 비불리언 제거·false 보존·DOM 직렬화 검증 추가, 기존 기대값 갱신.                                     |
| WU-XP-02          | ✅ 완료 | `color-references.ts`에 보호 스와치(`SYSTEM_SWATCH_NAMES`+PDF 프로세스 원색) 가드, `renameColorSetKey` 충돌 throw, `hasOwnProperty` 사용, 중복 `structuredClone` 제거.                                                                                                        | `color-references.test.ts`에 보호 스와치 거부·이름 충돌·`replaceColorInDocumentData(..., "[Black]")` 허용·프로토타입 키 검증 추가. |
| WU-XP-03          | ✅ 완료 | `color-resolver.ts` `_isSpotInternal` 재귀 틴트/믹스드잉크 체인 + 사이클 가드, `isSpot` 위임.                                                                                                                                                                                 | `color-resolver.test.ts`에 2단계 틴트·사이클·`[Registration]` 틴트 false 검증 추가.                                                |
| WU-XP-04          | ✅ 완료 | `book-sync.ts` `planInkManager`를 전역 옵션 + `inks` 잉크 키 단위 병합으로 변경, `planColors`에 `assertNoColorSwatchCycle` 적용.                                                                                                                                              | `book-sync.test.ts`에 타깃 전용 잉크 보존/소스 잉크 갱신·상호 틴트 사이클 throw 검증 추가.                                         |
| WU-XP-05          | ✅ 완료 | 텍스트 장식 타입 JSDoc에 `overline` 미지원 명문화, Track A 검증 후 커밋.                                                                                                                                                                                                      | 타입체크·DOM-free·전체 Vitest 통과.                                                                                                |
| WU-XP-10 (layout) | ✅ 완료 | `table-engine.ts` 대각선 산출을 회전 프레임에서 `T(시작점) + 로컬 델타` 규약으로 정합(이중 회전 방지).                                                                                                                                                                        | `spot-color-engine`/전체 Vitest 통과.                                                                                              |

#### 6.5.1 검증 결과 (2026122813 Layout)

| 항목              | 명령/범위                                       | 결과                                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 타입체크          | `cd packages/layout-element && pnpm typecheck`  | ✅ exit 0 (`tsc --noEmit`, 새 `typecheck` 스크립트)                                                                                                                                                           |
| 엔진 DOM-free     | `node scripts/verify-engine-dom-free.mjs`       | ✅ 통과                                                                                                                                                                                                       |
| 전체 Vitest       | `pnpm test` (`pnpm vitest run`)                 | ✅ **122 files / 1,333 tests PASS**                                                                                                                                                                           |
| `dist/` 상태      | 클린 체크아웃 기준 `test ! -d dist`             | ✅ 부재 확인 완료 — `git archive HEAD` 클린 추출에서 `packages/layout-element/dist/` 부재(추적 파일 0건). 로컬 작업 트리의 ignored `dist/`는 이전 단계 잔존 산출물이며 본 패치에서 빌드·수정·커밋하지 않았다. |
| 서브모듈 워킹트리 | `git -C packages/layout-element status --short` | ✅ clean (`6e0b84b` + `749dfb4`)                                                                                                                                                                              |

### 6.6 교차 감사 2차 보강(최종 마감) 패치 로그 — 2026122814 (WU-XP2-01, WU-XP2-07)

> **기준 커밋:** 메인 `587f97e` / 서브모듈 `749dfb4`. 잔여 결함 D-01·D-07을 해소했다. 서브모듈 선커밋 후 메인 저장소를 커밋한다.

| WU        | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-XP2-01 | ✅ 완료 | `color-references.ts` `mergeColorsInDocumentData`에서 `sourceNames.filter(name => name !== targetName)`로 `sourceSet`을 먼저 구성한 뒤 `sourceSet`에 대해서만 `isProtectedSwatchName` 가드를 실행하도록 순서 정정. `color-references.test.ts`에 ① `merge(doc, ["[Black]"], "[Black]")` no-op 클론 반환, ② `["[Black]", "SpotA"] → "[Black]"` 시 `SpotA`만 병합되고 `[Black]` 보존, ③ `["[Black]"] → "SpotA"`는 여전히 보호 스와치 소스 오류 throw 테스트 추가. 서브모듈 커밋 `e832b47`. |
| WU-XP2-07 | ✅ 완료 | 계획 문서의 `dist/` 잔존 경고를 실제 클린 체크아웃 상태에 맞게 정정: `git -C packages/layout-element archive HEAD` 클린 추출에서 `test ! -d dist` 통과(추적 파일 0건) 확인. 로컬 작업 트리의 ignored `dist/`는 저장소 추적 대상이 아니며 본 패치에서 빌드·수정·커밋하지 않음을 명시.                                                                                                                                                                                                    |

#### 6.6.1 검증 결과 (2026122814 Layout)

| 항목              | 명령/범위                                                                                                   | 결과                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 엔진 DOM-free     | `node scripts/verify-engine-dom-free.mjs`                                                                   | ✅ 통과                                                        |
| 타입체크          | `cd packages/layout-element && pnpm typecheck`                                                              | ✅ exit 0                                                      |
| 전체 Vitest       | `cd packages/layout-element && pnpm test`                                                                   | ✅ **122 files / 1,336 tests PASS** (신규 mergeColors 3 tests) |
| `dist/` 추적 상태 | `git ls-files packages/layout-element/dist` / 클린 추출 `test ! -d dist`                                    | ✅ 0건 / 클린 체크아웃 부재 확인                               |
| 서브모듈 커밋     | `e832b47` (`fix(spot-color): filter targetName before protected swatch guard in mergeColorsInDocumentData`) | ✅ 완료                                                        |

### 6.7 교차 감사 3차 보강 패치 로그 — 2026122815 (WU-XP3-01 ~ WU-XP3-04, Layout)

> **기준 커밋:** 메인 `68b9f3ac` / 서브모듈 `e832b47`. Track A 선행 커밋 `8575ac7` (`fix(spot-color): harden inkManager merge precedence, linkedExternal rename, and td overprint setter`). CTS·`dist/` 무변경.

| WU        | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                   |
| --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-XP3-01 | ✅ 완료 | `color-references.ts` `visitDocumentColorSlots`의 `inkManager.inks` 이름 매핑을 2-pass로 변경해 생존 키가 remap 소스보다 우선하고 self-alias(`aliasTo === nextKey`)를 제거했으며 매핑 엔트리를 1회만 계산해 중복 호출을 방지. `color-references.test.ts`에 생존 키 우선(치환/병합)·self-alias 제거 테스트 추가 및 레거시 기대값 갱신. |
| WU-XP3-02 | ✅ 완료 | `book-sync.ts` `planInkManager`가 명시적 `undefined` 소스 잉크를 무시하고 `validColorNames`로 유효하지 않은 `aliasTo`를 제거(댕글링 alias 방지); `planDocumentSyncEvents`가 `planColors` 결과와 `buildValidColorNames`를 전달. `book-sync.test.ts`에 undefined 소스 잉크 보존·댕글링 aliasTo 정리 테스트 추가.                        |
| WU-XP3-03 | ✅ 완료 | `color-references.ts` `renameColorInDocumentData`가 `linkedExternal: true`이고 `spotName`이 없는 엔트리에 원본 `spotName = from`을 보존해 findUnusedSwatches 중복 오탐을 방지. linkedExternal rename/findUnusedSwatches 회귀 테스트 추가.                                                                                             |
| WU-XP3-04 | ✅ 완료 | `components/layout/td.element.ts` `backgroundOverprint`/`diagonalOverprint` setter가 불리언이 아닌 값을 무시하도록 가드.                                                                                                                                                                                                              |

#### 6.7.1 검증 결과 (2026122815 Layout)

| 항목              | 명령/범위                                                                                                         | 결과                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 엔진 DOM-free     | `node scripts/verify-engine-dom-free.mjs`                                                                         | ✅ 통과                                                                                  |
| 타입체크          | `cd packages/layout-element && pnpm typecheck`                                                                    | ✅ exit 0                                                                                |
| 전체 Vitest       | `cd packages/layout-element && pnpm test`                                                                         | ✅ **122 files / 1,341 tests PASS**                                                      |
| `dist/` 추적 상태 | `git ls-files packages/layout-element/dist`                                                                       | ✅ 0건 (로컬 ignored `dist/`는 이전 단계 잔존물이며 본 패치에서 빌드·수정·커밋하지 않음) |
| 서브모듈 커밋     | `8575ac7` (`fix(spot-color): harden inkManager merge precedence, linkedExternal rename, and td overprint setter`) | ✅ 완료, 워킹트리 clean                                                                  |

### 6.8 교차 감사 Patch 4 패치 로그 — 2026122901 (WU-XP4-01 ~ WU-XP4-07, Layout)

> **기준 커밋:** 메인 `3a002e99` / 서브모듈 `8575ac7`. 적대적 재검증 22건 중 Layout 담당 A-1~A-8을 근본 해소했다. CTS·`dist/` 무변경; Track A 선행 서브모듈 커밋 `efb54db` (`fix(spot-color): harden book-sync inkManager cleanup and DOM color normalization`).

| WU        | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WU-XP4-01 | ✅ 완료 | `book-sync.ts` `buildValidColorNames`가 값이 `undefined`인 색상 키를 제외하고, `planInkManager`의 `target === undefined` 추가 경로를 조기 반환 대신 공통 병합·필터 경로로 통합(명시적 `undefined` 잉크 제외, `validColorNames` dangling `aliasTo` 정리, 원본 스칼라 옵셔널 체이닝, `added`/`unchanged`/`updated` 판정). `book-sync.test.ts`에 신규 inkManager 정규화·멱등성·`DeletedSwatch: undefined` alias 정리 테스트 추가. |
| WU-XP4-02 | ✅ 완료 | 공용 DOM-free 헬퍼 `src/engine/ink-alias.ts` `breakInkAliasCycles`를 추가하고 `planInkManager`에서 dangling 정리 직후 항상 호출해 자기 참조·2노드·3노드 `aliasTo` 순환의 결정적 역간선을 제거. self-alias·문서 간 2노드 순환·3노드 순환 테스트 추가.                                                                                                                                                                           |
| WU-XP4-03 | ✅ 완료 | `color-references.ts` Pass 2 리매핑 후 동일 `breakInkAliasCycles(mappedInks)`를 호출해 `SpotA→SpotB→SpotC→SpotA`가 replace/merge 후 2노드 순환으로 남지 않도록 수정. replace/merge 3노드 순환 회귀 테스트 추가.                                                                                                                                                                                                                |
| WU-XP4-04 | ✅ 완료 | `color-references.ts`에 `NON_SPOT_INK_KEYS`와 `isNonSpotInkTarget`을 추가하고 Pass 2에서 시스템/PDF 프로세스 이름 및 `doc.colors[nextKey]`의 명시적 프로세스 Base 스와치로의 잉크 키 이식을 차단. `[None]`·`[Paper]`·`Cyan`·`ProcessRed` 차단 및 `rename`의 `SpotB` 이관 유지 테스트 추가; 기존 ProcessRed 참조 테스트 기대값을 계약에 맞게 갱신.                                                                              |
| WU-XP4-05 | ✅ 완료 | `frame.element.ts` `set data`의 `backgroundTint`/`borderTint`를 공용 `utils/normalize-tint.ts` `normalizeTint`로 정규화하고 `backgroundOverprint`/`borderOverprint`를 불리언 타입 가드로 통일; tint setter 2곳도 동일 헬퍼 사용. 비정상 overprint·150→100→undefined·-10→0·NaN 테스트 추가.                                                                                                                                     |
| WU-XP4-06 | ✅ 완료 | `td.element.ts` `set data`의 `backgroundTint`/`diagonalTint`와 setter 2곳에 동일 `normalizeTint` 적용. `_rawData`와 getter의 100/150/NaN/-5/60 정규화 테스트 추가.                                                                                                                                                                                                                                                             |
| WU-XP4-07 | ✅ 완료 | `column.element.ts` `_applyInlineOverrides`에서 fill/outline 오버프린트 활성 여부를 각각 추적해 최종적으로 하나라도 활성이면 `data-overprint="true"`, 둘 다 비활성이면 `removeAttribute('data-overprint')` 수행(재사용 span·outline 0·fill overprint 유지·`inlineStyle` 부재 시 effective fill overprint 처리 포함). 재사용 span 잔존 제거 회귀 테스트 추가.                                                                   |

#### 6.8.1 검증 결과 (2026122901 Layout)

| 항목          | 명령/범위                                                                                      | 결과                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                                      | ✅ 통과 (신규 테스트 로컬 변수명도 DOM 패턴 회피)                                                                 |
| 타입체크      | `cd packages/layout-element && pnpm typecheck`                                                 | ✅ exit 0                                                                                                         |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                                      | ✅ **122 files / 1,348 tests PASS**                                                                               |
| `dist/` 상태  | `git ls-files packages/layout-element/dist` / 클린 체크아웃 기준                               | ✅ 추적 0건, 클린 트리 부재 확인; 로컬 ignored `dist/`는 이전 단계 잔존물이며 본 패치에서 빌드·수정·커밋하지 않음 |
| 서브모듈 커밋 | `efb54db` (`fix(spot-color): harden book-sync inkManager cleanup and DOM color normalization`) | ✅ 완료, 서브모듈 워킹트리 clean                                                                                  |

### 6.9 교차 감사 Patch 5 패치 로그 — 2026122902 (WU-XP5-01 ~ WU-XP5-05, Layout)

> **기준 커밋:** 메인 `333dbe04` / 서브모듈 `efb54db` → Track A 선행 커밋 `35dd491` (`fix(spot-color): close Patch 5 layout audit defects (A-1..A-6)`). Patch 5 검증보고의 Layout 담당 A-1~A-6을 근본 해소했다. CTS·`dist/` 무변경(로컬 ignored `dist/`는 이전 단계 잔존 산출물).

| WU              | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-XP5-01 (A-1) | ✅ 완료 | `components/layout/column.element.ts`에 `resolveOutlineOverprintActive(effective, inlineStyle)` 헬퍼를 도입해 유효 외곽선 두께 > 0일 때의 `outlineColorOverprint`→`colorOverprint` 폴백을 `!inlineStyle` 분기와 인라인 본문에서 통합 평가. `hasOutlineOverride` 블록은 `webkitTextStroke` 갱신만 담당. `spot-color-dom.test.ts`에 effective outline overprint-only·`{fontWeight:700}`·`{outline:0}`·`{outlineColorOverprint:false}` 4케이스 추가. |
| WU-XP5-02 (A-2) | ✅ 완료 | `engine/book-sync.ts` `planInkManager`가 target/source `inks`를 `omitUndefinedFields`(undefined 필드 제거)로 정규화해 필드별 병합(`{ ...previous, ...cleaned }`)하고 빈 정제 엔트리는 생성하지 않음. `book-sync.test.ts`에 부분 오버라이드 시 기존 `aliasTo` 보존 및 `aliasTo: undefined` 소스 필드 무시 테스트 추가.                                                                                                                             |
| WU-XP5-02 (A-6) | ✅ 완료 | `normalizeEmptyInks` 헬퍼로 빈 `inks: {}`를 키 부재 형태로 정규화해 `areStructuredValuesEqual` 비교. `detectBookSyncDrift`·`synchronizeBookDocument`가 `{ inks: {} }` 대 `{ inks: {} }`를 `unchanged`(드리프트 0)로 보고함을 테스트로 검증.                                                                                                                                                                                                       |
| WU-XP5-03 (A-3) | ✅ 완료 | `engine/ink-alias.ts`에 `INVALID_ALIAS_TARGETS`(`[None]`·`[Paper]`·`[Registration]`) 공용 상수 추가. `color-references.ts` `remapValue`가 리매핑 결과가 해당 집합이면 `aliasTo` 삭제, `book-sync.ts` `buildValidColorNames`는 시스템 스와치 중 해당 3종 제외. replace/merge 차단·`[Black]` 유지·book-sync 정리 테스트 추가.                                                                                                                       |
| WU-XP5-04 (A-4) | ✅ 완료 | `color-references.ts` `isNonSpotInkTarget`을 `normalized.kind !== "base"                                                                                                                                                                                                                                                                                                                                                                          |     | normalized.colorType === "process"`로 강화해 `tint`·`mixed-ink`스와치로의 잉크 키 이전 차단.`color-references.test.ts`에 TintB/MixB 차단 테스트 추가. |
| WU-XP5-05 (A-5) | ✅ 완료 | `components/layout/td.element.ts`에 `_syncHostOverprintAttribute()` 헬퍼를 추출해 `layout()`과 `set diagonalOverprint`가 공유, setter에서 호스트 `<x-layout-td>` `data-overprint` 즉시 동기화. `spot-color-dom.test.ts`에 `true`→`true` / `false`→부재 토글 테스트 추가.                                                                                                                                                                          |

#### 6.9.1 검증 결과 (2026122902 Layout)

| 항목          | 명령/범위                                                                                   | 결과                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                                   | ✅ 통과                                                                                                                |
| 타입체크      | `cd packages/layout-element && npx tsc --noEmit`                                            | ✅ exit 0                                                                                                              |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                                   | ✅ **122 files / 1,356 tests PASS** (신규 8 tests: book-sync 22→26, color-references 20→22, spot-color-dom 6→8)        |
| `dist/` 상태  | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`(2026-12-28 07:20 잔존)는 본 패치에서 생성·수정·커밋하지 않음 |
| 서브모듈 커밋 | `35dd491` (`fix(spot-color): close Patch 5 layout audit defects (A-1..A-6)`)                | ✅ 완료·push, 서브모듈 워킹트리 clean                                                                                  |

### 6.10 교차 감사 Patch 6 패치 로그 — 2026122903 (WU-XP6-01 ~ WU-XP6-02, Layout)

> **기준 커밋:** 메인 `0c9dc980` (보고서 기준 `da8f3cc6` + 후속 Indexed 수정) / 서브모듈 `35dd491` → Track A 커밋 `a8f186c` (`fix(spot-color): close Patch 6 layout audit defects (A-1, A-2)`). Patch 6 검증보고의 Layout 담당 A-1·A-2를 근본 해소했다. CTS·`dist/` 무변경(로컬 ignored `dist/`는 이전 단계 잔존 산출물).

| WU              | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-XP6-01 (A-1) | ✅ 완료 | `engine/book-sync.ts`에 `pruneEmptyInkEntries`를 추가하고 `planInkManager`의 dangling `aliasTo` 정리 + 빈 `{}` 엔트리 제거를 fixpoint 루프로 통합(`changed` 기반, `validColorNames` 존재 시), `breakInkAliasCycles` 뒤에도 빈 엔트리 정리. `book-sync.test.ts`에 단일 dangling→`{}`(inks 미포함)·연쇄 dangling(SpotA→Missing, SpotB→SpotA)→`{}`·`solidity` 잔존 시 `{solidity:0.7}` 보존 3건 추가(수정 전 실패 3건 확인 후 통과).                                                                                                                                                                                                                                      |
| WU-XP6-02 (A-2) | ✅ 완료 | `engine/color-references.ts`에 `isInvalidAliasTarget(doc, name)`을 추가해 `INVALID_ALIAS_TARGETS` 또는 `doc.colors[name]`의 `normalizeSwatchEntry(...).kind !== "base"`(`tint`·`mixed-ink`)를 `remapValue`에서 `aliasTo` 삭제 대상으로 처리. `engine/book-sync.ts` `buildValidColorNames`는 `colors` 엔트리 중 `normalizeSwatchEntry(value).kind === "base"`인 키만 포함(단, `[Black]`·base process·PDF 원색 `Cyan` 등은 유지). `color-references.test.ts`에 replace→TintB·merge→MixB 시 `aliasTo` 삭제 및 base process `ProcessBlue`·`Cyan` 보존 테스트, `book-sync.test.ts`에 TintB/MixB alias 정리·base process/`Cyan` 보존 테스트 추가(수정 전 실패 확인 후 통과). |

#### 6.10.1 검증 결과 (2026122903 Layout)

| 항목          | 명령/범위                                                                                   | 결과                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                                   | ✅ 통과                                                                                                                |
| 타입체크      | `cd packages/layout-element && npx tsc --noEmit`                                            | ✅ exit 0                                                                                                              |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                                   | ✅ **122 files / 1,362 tests PASS** (신규 6 tests: book-sync 26→31, color-references 22→23)                            |
| `dist/` 상태  | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`(2026-12-28 07:20 잔존)는 본 패치에서 생성·수정·커밋하지 않음 |
| 서브모듈 커밋 | `a8f186c` (`fix(spot-color): close Patch 6 layout audit defects (A-1, A-2)`)                | ✅ 완료·push, 서브모듈 워킹트리 clean                                                                                  |

### 6.11 교차 감사 Patch 7 패치 로그 — 2026122903 (WU-P7-01 ~ WU-P7-03, Layout)

> **기준 커밋:** 메인 `e17cf987` / 서브모듈 `a8f186c` → Track A 커밋 `66c8f5b` (`fix(spot-color): close Patch 7 layout audit defects (A-1..A-3)`). Patch 7 작업계획서의 Layout 담당 D-01~D-03을 근본 해소했다. CTS·`dist/` 무변경.

| WU              | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P7-01 (D-01) | ✅ 완료 | `engine/ink-alias.ts` `INVALID_ALIAS_TARGETS`에 `SYSTEM_SWATCH_BLACK` 및 `PDF_RESERVED_SPOT_NAMES`(`All`·`None`)를 추가해 `@publix/core` `FORBIDDEN_ALIAS_TARGETS`와 6종 1:1 일치. `book-sync.ts` `buildValidColorNames`·`color-references.ts` `isInvalidAliasTarget`가 자동 반영. 신규 `engine/ink-alias.test.ts`(6종 집합 검증), `book-sync.test.ts` 6종 정리, `color-references.test.ts` 6종 replace/merge 차단 및 기존 `[Black]` 유지 기대값을 새 계약(제거)으로 갱신. |
| WU-P7-02 (D-02) | ✅ 완료 | `engine/color-references.ts` `visitDocumentColorSlots`가 `breakInkAliasCycles` 후 빈 `SpotInkOverride` 엔트리를 삭제하고 `mappedInks`가 비면 `doc.inkManager.inks` 키를 삭제(다른 InkManager 필드 보존). `color-references.test.ts`에 빈 엔트리→`inks` 삭제·`solidity` 잔존 보존·순환 해소 시 빈 엔트리 제거 회귀 테스트 추가.                                                                                                                                             |
| WU-P7-03 (D-03) | ✅ 완료 | `components/layout/image.element.ts` `set data`의 인라인 `colorizeTint` 계산을 공유 `normalizeTint`로 교체. `spot-color-dom.test.ts`에 150/Infinity→undefined, -5→0, 45→45 경계 테스트 추가.                                                                                                                                                                                                                                                                               |

#### 6.11.1 검증 결과 (2026122903 Layout)

| 항목          | 명령/범위                                                                                   | 결과                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                                   | ✅ 통과                                                                                                                         |
| 타입체크      | `cd packages/layout-element && npx tsc --noEmit`                                            | ✅ exit 0                                                                                                                       |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                                   | ✅ **123 files / 1,365 tests PASS** (신규 3: `ink-alias.test.ts` 1, `color-references.test.ts` +1, `spot-color-dom.test.ts` +1) |
| `dist/` 상태  | `git ls-files packages/layout-element/dist` / `git archive HEAD` 클린 추출 `test ! -d dist` | ✅ 추적 0건·클린 체크아웃 부재 확인; 로컬 ignored `dist/`(2026-12-28 07:20 잔존)는 본 패치에서 생성·수정·커밋하지 않음          |
| 서브모듈 커밋 | `66c8f5b` (`fix(spot-color): close Patch 7 layout audit defects (A-1..A-3)`)                | ✅ 완료·push, 서브모듈 워킹트리 clean                                                                                           |

### 6.11.2 Patch 7 후속 하드닝 로그 — 2026122904 (WU-P7-03 후속, image setter)

> **기준 커밋:** 메인 `44eb922b` / 서브모듈 `66c8f5b` → 후속 커밋 `11cc85a` (`fix(spot-color): normalize image colorizeTint setter via shared helper`).

| 항목                                      | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                             |
| ----------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P7-03 후속 (`image.element.ts` setter) | ✅ 완료 | `packages/layout-element/src/components/layout/image.element.ts` `set colorizeTint`에 남아 있던 인라인 클램핑을 제거하고 `set data`와 동일하게 공유 `normalizeTint`를 사용하도록 통합. `spot-color-dom.test.ts`의 tint 경계 테스트에 setter 경로(150→undefined, -5→0, 100→undefined) 검증 추가. |

#### 6.11.2.1 검증 결과 (2026122904 Layout)

| 항목          | 명령/범위                                                                            | 결과                                                                   |
| ------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                            | ✅ 통과                                                                |
| 타입체크      | `cd packages/layout-element && npx tsc --noEmit`                                     | ✅ exit 0                                                              |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                            | ✅ **123 files / 1,365 tests PASS** (`spot-color-dom.test.ts` 9 tests) |
| 서브모듈 커밋 | `11cc85a` (`fix(spot-color): normalize image colorizeTint setter via shared helper`) | ✅ 완료·push, 서브모듈 워킹트리 clean                                  |

### 6.11.3 Patch 8 2차 교차 검증 결함 해소 로그 — 2026122905 (WU-P8-01~10)

> **기준 커밋:** Patch 8 시작 메인 `14bca906` / 서브모듈 `11cc85a` → 서브모듈 `a8ac520` (`fix(spot-color): resolve Patch 8 layout color and text edge cases`).

| WU       | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P8-01 | ✅ 완료 | `color-references.ts` 3개 스와치 순회 함수에서 `undefined` 엔트리 skip; `color-references.test.ts` replace/merge/내부 참조/정규화 무예외 테스트 추가.                                                                                                                                                                                                                                                            |
| WU-P8-02 | ✅ 완료 | `color-resolver.ts` `_resolveCmyk`·`_resolveRgb` 재귀 Tint 체인/순환 종료/혼합색 Tint 해석; `color-resolver.test.ts`에 25% CMYK·HEX, Tint of Mixed, CycleA/B 테스트 추가.                                                                                                                                                                                                                                        |
| WU-P8-03 | ✅ 완료 | `NON_SPOT_INK_KEYS`·`isProtectedSwatchName`에 `PDF_RESERVED_SPOT_NAMES` 포함; 예약명 치환/병합/이름변경·삭제 차단 테스트 추가.                                                                                                                                                                                                                                                                                   |
| WU-P8-04 | ✅ 완료 | `cleanupMixedInkGroupsAfterReplacement`로 프로세스 치환 후 Mixed Ink Group의 spot 잉크 재분류·제거·중복 병합 및 빈 그룹 삭제; 회귀 테스트 추가.                                                                                                                                                                                                                                                                  |
| WU-P8-05 | ✅ 완료 | `_resolveEntry` 명시적 `undefined` 항목을 시스템 스와치 폴백으로 통과; `color-resolver.test.ts` 테스트 추가.                                                                                                                                                                                                                                                                                                     |
| WU-P8-06 | ✅ 완료 | `_resolveSpotBaseAndTint`로 Mixed Ink 내 Tint 체인 spot 성분의 `spotName`/`alternate`/`solidity`/누적 tint 보존; 테스트 추가.                                                                                                                                                                                                                                                                                    |
| WU-P8-07 | ✅ 완료 | `document-normalize.ts` `normalizeInkManager` alias 자기참조/금지 대상/순환 정리·빈 override 제거, `overprint`/`strokeOverprint` 비불리언 정리 통일; `document-normalize-ink.test.ts` 추가.                                                                                                                                                                                                                      |
| WU-P8-08 | ✅ 완료 | `paragraph-print.ts`·`text-frame-engine.ts`의 명시적 outline/underline/breakline 색상 tint·overprint 폴백 차단 및 `effectiveTextStyle.outlineColor` 복구; 화면/편집 소비자(`canvas.element.ts`·`column.element.ts`·`text-edit-controller.ts`·`note-text-controller.ts`)도 동일 규칙 적용. `paragraph-text-utils.ts`에 `firstFinite`/`firstDefinedBoolean` 공유 헬퍼 통합. `spot-color-engine.test.ts` 회귀 추가. |
| WU-P8-09 | ✅ 완료 | `image-engine.ts` 빈 `colorizeColor` 가드, `types/style/color.type.ts` spot `PrintColorSpec.overprintMode` 추가, `color-resolver.ts` overprintMode 방출; core 타입 및 pdf-renderer resolve-ink-plan과 동기화. 테스트 추가.                                                                                                                                                                                       |
| WU-P8-10 | ✅ 완료 | `book-sync.ts` `buildValidColorNames` 예약명 제외 및 `planInkManager` `INVALID_ALIAS_TARGETS` 무조건 제거; `book-sync.test.ts` 회귀 2건 추가.                                                                                                                                                                                                                                                                    |

#### 6.11.3.1 검증 결과 (Layout)

| 항목          | 명령/범위                                                                       | 결과                                                                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node scripts/verify-engine-dom-free.mjs`                                       | ✅ 통과                                                                                                                                                                                  |
| 타입체크      | `cd packages/layout-element && npx tsc --noEmit`                                | ✅ exit 0                                                                                                                                                                                |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                       | ✅ **124 files / 1,379 tests PASS** (신규 `document-normalize-ink.test.ts` 3 tests 포함; 최초 실행에서 `line-edit.test.ts` teardown 타이머 unhandled error 1회 발생 후 재실행 전체 PASS) |
| 서브모듈 커밋 | `a8ac520` (`fix(spot-color): resolve Patch 8 layout color and text edge cases`) | ✅ 커밋 완료, 워킹트리 clean                                                                                                                                                             |
| CTS 무변경    | `git diff --name-only -- apps/cts packages/cts`                                 | ✅ 0줄                                                                                                                                                                                   |
| `dist/`       | `git ls-files packages/layout-element/dist`                                     | ✅ 추적 0건; 로컬 ignored `dist/`는 기존(2026-12-28) 잔존물이며 본 패치에서 생성·수정·커밋하지 않음                                                                                      |

### 6.11.4 Patch 8.1 교차 검증 결함 해소 로그 — 2026122905 (WU-P8.1-10~13)

> **기준 커밋:** Patch 8.1 시작 메인 `1a712e73` / 서브모듈 `a8ac520` → 서브모듈 `a50b0ff` (`fix(spot-color): resolve Patch 8.1 layout resolver and cleanup defects`).

| WU                  | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P8.1-10 (MEDIUM) | ✅ 완료 | `color-resolver.ts` `_resolveRgb`의 `mixed-ink` spot 성분이 `_resolveSpotBaseAndTint`로 Tint 체인을 재귀 해석해 `_resolveBaseRgb(baseName, base)`와 누적 `tintFactor`를 적용하도록 정합. 중복 `_componentRgb` 및 미사용 `_resolveBase` 제거. `color-resolver.test.ts`에 `spotRed→tint50→tint25→mixedFromTint` 정확 RGB 비교(CMYK 20% spot + 20% Cyan 감산 혼합) 및 순환 Tint 폴백 테스트 추가. |
| WU-P8.1-11 (LOW)    | ✅ 완료 | `canvas.element.ts` `resolveRunPaintColor`에서 `explicitOutlineTint`를 `outlineColor` 유무와 무관하게 계산해 `outlineColor` 생략 시에도 명시적 `outlineColorTint`를 보존하고, 미지정 시에만 `colorTint`로 폴백. `canvas.element.test.ts`에 `outlineColor` 생략 + `outlineColorTint:70` 시 stroke 색상 검증 추가.                                                                               |
| WU-P8.1-12 (LOW)    | ✅ 완료 | `color-references.ts` `cleanupMixedInksAfterReplacement`가 `doc.colors === undefined`이고 대상이 PDF 프로세스 원색(`Cyan`/`Magenta`/`Yellow`/`Black`)인 경우에도 `cleanupMixedInkGroupsAfterReplacement`를 실행하도록 수정. `color-references.test.ts`에 colors 부재 문서에서 `SpotA→Cyan` 재분류 후 `SpotB→Black`에서 그룹 삭제 검증 추가.                                                    |
| WU-P8.1-13 (LOW)    | ✅ 완료 | `_resolveSpotBaseAndTint`가 `entry.kind === "base"`일 때 `entry.colorType !== "spot"`이면 undefined를 반환하고 `baseName`을 함께 반환. `color-resolver.test.ts`에 process Base 및 Tint의 잘못된 spot 성분 참조 시 `alternate`/`solidity` 없이 성분 이름·tint만 보존됨을 검증 추가.                                                                                                             |

#### 6.11.4.1 검증 결과 (Layout)

| 항목          | 명령/범위                                                                            | 결과                                                                                            |
| ------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node packages/layout-element/scripts/verify-engine-dom-free.mjs`                    | ✅ 통과                                                                                         |
| 타입체크      | `cd packages/layout-element && pnpm typecheck`                                       | ✅ exit 0                                                                                       |
| 전체 Vitest   | `cd packages/layout-element && pnpm test`                                            | ✅ **124 files / 1,384 tests PASS** (신규 5 tests: WU-P8.1-10/13 3, WU-P8.1-11 1, WU-P8.1-12 1) |
| 서브모듈 커밋 | `a50b0ff` (`fix(spot-color): resolve Patch 8.1 layout resolver and cleanup defects`) | ✅ 커밋 완료                                                                                    |
| CTS 무변경    | `git diff --name-only -- apps/cts packages/cts`                                      | ✅ 0줄                                                                                          |

### 6.11.5 Patch 8.2 교차 검증 결함 해소 로그 — 2026122906 (WU-P8.2-01~03)

> **기준 커밋:** Patch 8.2 시작 메인 `04d06f29` / 서브모듈 `a50b0ff` → 서브모듈 `c1f4b4a` (`fix(spot-color): resolve Patch 8.2 mixed-ink and registration defects`).

| WU                  | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P8.2-01 (LOW)    | ✅ 완료 | `color-resolver.ts` `_resolveSpotBaseAndTint`의 Base 허용 조건에 `entry.systemRole === "registration"` 거부 가드를 추가해 `[Registration]` 및 `systemRole:"registration"` 스와치가 별색 Base로 해석되지 않도록 수정. `color-resolver.test.ts`에 `[Registration]`/커스텀 registration spot을 mixed-ink 성분으로 참조 시 `alternate`/`solidity`가 주입되지 않고 colorant 이름이 `All`로 치환되지 않는 회귀 테스트 추가.                                                                                                                                                            |
| WU-P8.2-02 (MEDIUM) | ✅ 완료 | `_resolveCmyk`·`_resolveRgb`의 mixed-ink spot 성분 해석을 `_resolveSpotBaseAndTint` 단일 헬퍼로 통일. `[None]`/`[Paper]` spot 성분은 세 경로(`_resolveCmyk`, `_resolveRgb`, `_resolveMixedInkPrintSpec`)에서 모두 skip; 미등록·process Base/Tint·registration·중첩 mixed-ink·순환 tint로 헬퍼가 `undefined`를 반환하면 CMYK/RGB 모두 `this._defaultColor`(K100)에 `compTint`를 적용한 동일 폴백을 사용한다. `_resolveMixedInkPrintSpec`는 `[None]`/`[Paper]` colorant를 제외하고, 모든 성분이 제외되어 빈 `colorants`가 되는 경우 계약상 안전하게 `{ kind: "none" }`을 반환한다. |
| WU-P8.2-03 (LOW)    | ✅ 완료 | `color-resolver.test.ts`의 WU-P8.1-10 테스트에 K100 폴백 혼합 결과(`fallbackHex`)와의 비동일성 단언 및 CMYK `{51,51,51,0}` 정확값 추가. process Base/Tint·중첩 mixed-ink 대상의 CMYK/RGB 동일 폴백·PrintColorSpec 비주입 검증, `[Registration]` 거부 검증, `[Paper]`/`[None]` mixed-ink의 CMYK 0·RGB `#FFFFFF`·colorant 제외 및 process 혼합 검증 테스트 추가.                                                                                                                                                                                                                   |

#### 6.11.5.1 검증 결과 (Layout)

| 항목          | 명령/범위                                                                                                                           | 결과                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 엔진 DOM-free | `node packages/layout-element/scripts/verify-engine-dom-free.mjs`                                                                   | ✅ 통과 (exit 0)                                                                                                                                         |
| 타입체크      | `pnpm --dir packages/layout-element typecheck`                                                                                      | ✅ exit 0                                                                                                                                                |
| 전체 Vitest   | `pnpm --dir packages/layout-element test`                                                                                           | ✅ **124 files / 1,386 tests PASS** (신규 mixed-ink/registration/paper-none 회귀 케이스 포함)                                                            |
| 서브모듈 커밋 | `c1f4b4a` (`fix(spot-color): resolve Patch 8.2 mixed-ink and registration defects`)                                                 | ✅ 커밋 완료, 워킹트리 clean                                                                                                                             |
| CTS 무변경    | `git diff --name-only 8f254e7..HEAD -- apps/cts packages/cts`                                                                       | ✅ 0줄                                                                                                                                                   |
| `dist/` 상태  | `test ! -d packages/layout-element/dist` / `git ls-files packages/layout-element/dist` / `git archive HEAD packages/layout-element` | ⚠️ 로컬 `test ! -d`는 기존(2026-12-28) 잔존 ignored `dist/` 때문에 실패(본 패치에서 생성·수정·커밋하지 않음). 추적 0건·클린 아카이브에 `dist/` 부재 확인 |

### 6.11.6 별색 교차 검증 Patch 9 로그 — 2026-12-29

| 작업     | 결함 | 구현 및 회귀 확인                                                                                                                                                                                                                                 |
| -------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P9-01 | H-11 | `_resolveEntry`가 문서 스와치보다 시스템 스와치를 우선한다. 네 예약 스와치의 출력 사양, CMYK, 화면 색상이 변조된 문서에서도 정규값이다.                                                                                                           |
| WU-P9-02 | H-12 | 해석된 별색만 대체색과 누적 틴트를 포함해 방출한다. 잘못된 별색과 허용되지 않은 프로세스 이름을 제외하고, 남은 성분이 없으면 `none`을 반환한다. 엔진과 `resolveInkPlan`을 연결한 테스트에서 잘못된 참조 배제와 유효 DeviceN 성분 보존을 확인했다. |
| WU-P9-03 | M-14 | 캔버스, 열 요소, 텍스트 엔진과 인쇄 경로가 DOM 독립 함수로 런 색상·틴트·외곽선 오버프린트를 해석한다. 인라인·문단·상속 우선순위, 명시 외곽선의 격리, 외곽선 두께 0의 비활성 상태를 확인했다.                                                      |
| WU-P9-04 | L-4  | 읽기 전용 참조 순회에서 문서 복제를 제거했다. 미사용 스와치 조회는 참조와 배치 별색을 한 번에 수집한다. 깊게 동결한 문서에서 정확한 개수와 미사용 목록을 확인했다.                                                                                |

엔진 전체 125개 파일 1,391건, `tsc --noEmit`, DOM 무참조 검사가 통과했다. `layout-element`가 실제 워크스페이스 패키지 이름이므로 서브모듈 디렉터리에서 명령을 실행했다. 시작 전에 존재했던 `dist`는 사용자 승인으로 `/tmp/publix-patch9-layout-element.30bNmv/dist`에 보관했다. PDF 렌더러의 Vitest는 현재 엔진 소스를 사용한다. 워크스페이스 타입체크의 배포 선언 검증과 서브모듈 커밋·푸시는 최종 게이트가 열릴 때까지 보류했다.

#### 6.11.6.1 Lab 별색 출력 연계 검증 — 2026-12-29

Imaging에서 Lab↔CMYK ICC 채널의 중립점과 부호 처리를 바로잡았다. 엔진이 전달하는 Lab 별색의 출력 변환을 포함해 Imaging 520건과 PDF 렌더러 972건이 통과했다. 원인, 실측값, 재현 명령은 Core·ACB 설계 §7.17.1에 기록했다. [Core·ACB 설계](./2026122802_SPOT_COLOR_01_CORE_AND_ACB_PLAN.md)

### 6.11.7 별색 교차 검증 Patch 9.1 로그 — 2026-12-29 (WU-P9.1-09~10)

> **기준 커밋:** 메인 `0b2fece6` / 서브모듈 `09bcdcd` → 서브모듈 `1fb9183` (`fix(spot-color): block reserved spot names and tidy engine imports`).

| WU                     | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P9.1-09 (LOW, L9-8) | ✅ 완료 | `color-resolver.ts` `_resolveSpotBaseAndTint` Base 가드에 `PDF_RESERVED_SPOT_NAMES.has(entry.spotName)` 조건을 추가해 `spotName: "All"`/`"None"`인 비정상 Base를 거부(단일 소스 상수 사용). `color-resolver.test.ts`에 커스텀 키 `FakeAll`/`FakeNone`을 mixed-ink가 참조할 때 `PrintColorSpec`이 성분을 제외하고 `{ kind: "none" }`을 반환하는 테스트 추가. |
| WU-P9.1-10 (LOW, L9-9) | ✅ 완료 | `paragraph-print.ts`의 `resolveTextRunPaintColor`/`resolveTextOutlineOverprint` import를 최상단에서 JSDoc 헤더 아래 기존 import 블록으로 이동. `text-frame-engine.ts`의 `resolveTextRunPaintColor` import도 최상단에서 JSDoc 아래 로컬 `./*` import 블록으로 이동해 헤더·import 순서를 정돈.                                                                |

#### 6.11.7.1 검증 결과 (Layout)

| 항목               | 명령/범위                                                                        | 결과                                                                         |
| ------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 엔진 DOM-free      | `node packages/layout-element/scripts/verify-engine-dom-free.mjs`                | ✅ 통과 (exit 0)                                                             |
| 타입체크           | `pnpm --dir packages/layout-element typecheck`                                   | ✅ exit 0                                                                    |
| 전체 Vitest        | `pnpm --filter layout-element test`                                              | ✅ **125 files / 1,392 tests PASS** (`color-resolver.test.ts` 26 tests PASS) |
| 서브모듈 커밋/푸시 | `1fb9183` (`fix(spot-color): block reserved spot names and tidy engine imports`) | ✅ 커밋·push 완료                                                            |
| `dist/` 상태       | `test ! -d packages/layout-element/dist`                                         | ✅ 부재 확인 (본 패치에서 생성·커밋하지 않음)                                |
| CTS 무변경         | `git diff --name-only 0b2fece..HEAD -- apps/cts packages/cts` (커밋 후)          | ✅ 0줄                                                                       |

### 6.11.8 별색 교차 검증 Patch 9.2 로그 — 2026-12-29 (WU-P9.2-04~05)

> **기준 커밋:** 메인 `e3e3506c` / 서브모듈 `1fb9183` → 서브모듈 `b71eb4f` (`fix(spot-color): block PDF-reserved swatch keys in direct and mixed-ink specs`).

| WU                          | 상태    | 구현 내역 및 테스트                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-P9.2-04 (LOW, L9-8 완결) | ✅ 완료 | `color-resolver.ts`의 `_resolveSpotBaseAndTint`·`_resolveBasePrintSpec` 모두 유효 별색명 `const effectiveSpotName = swatch.spotName ?? name`(또는 `entry.spotName ?? name`) 기준으로 예약/프로세스 이름을 차단. `PDF_RESERVED_SPOT_NAMES`(`All`/`None`) 뿐 아니라 `PDF_PROCESS_COLORANT_NAMES`(`Cyan`/`Magenta`/`Yellow`/`Black`)도 `isReservedSpotColorantName` 단일 헬퍼로 검사해 계획의 결함 요약(“All, None, Cyan, Magenta, Yellow, Black”)을 빠짐없이 반영. `_resolveSpotBaseAndTint`는 `undefined` 반환, `_resolveBasePrintSpec`는 `_resolveProcessSpec(swatch.cmyk, effectiveTint, options)` 폴백; `[Registration]` 시스템 스와치는 상위 registration 분기에서 계속 정상 처리. |
| WU-P9.2-05 (LOW, L9-9 완결) | ✅ 완료 | `color-resolver.test.ts`에 `spotName` 생략 스와치 키 `All`/`None`/`Cyan`/`Magenta`/`Yellow`/`Black` 및 `TintOfAll`·mixed-ink 참조 회귀 테스트 추가. 직접 참조는 process 폴백, mixed-ink 참조는 `{ kind: "none" }` 반환 확인.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

#### 6.11.8.1 설계 메모

- 계획서 테스트의 `TintOfAll` 기대값은 `{ m: 128, y: 128 }`으로 기재되어 있으나, 현행 `_resolveProcessSpec`의 `scaleCmyk` 계약은 0.5바이트 정밀도를 유지하며 기존 `legacyRed` 50% 테스트도 `{ m: 127.5, y: 127.5 }`를 기대한다. 근본 일관성을 위해 특례 반올림을 넣지 않고 실제 계약값 `{ c: 0, m: 127.5, y: 127.5, k: 0 }`을 회귀 테스트로 고정했다.

#### 6.11.8.2 검증 결과 (Layout)

| 항목          | 명령/범위                                                                                                     | 결과                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 대상 Vitest   | `vitest run color-resolver.test.ts color-references.test.ts text-color-inheritance.test.ts ink-alias.test.ts` | ✅ **4 files / 59 tests PASS** (`color-resolver.test.ts` 27 tests) |
| 전체 Vitest   | `pnpm --filter layout-element test`                                                                           | ✅ **125 files / 1,393 tests PASS**                                |
| 타입체크      | `pnpm --filter layout-element typecheck`                                                                      | ✅ exit 0                                                          |
| 엔진 DOM-free | `node packages/layout-element/scripts/verify-engine-dom-free.mjs`                                             | ✅ 통과                                                            |
| 서브모듈 커밋 | `b71eb4f` — `fix(spot-color): block PDF-reserved swatch keys in direct and mixed-ink specs`                   | ✅ 커밋 완료                                                       |
| `dist/` 상태  | `test ! -d packages/layout-element/dist`                                                                      | ✅ 부재 확인                                                       |
| CTS 무변경    | `git diff --name-only 0b2fece..HEAD -- apps/cts packages/cts` (커밋 후)                                       | ✅ 0줄                                                             |

### 6.11.9 별색 교차 검증 Patch 9.3 로그 — 2026-12-29 (Layout-element 변경 없음)

> **기준 커밋:** 메인 `b16390ff` / 서브모듈 `b71eb4f`. Patch 9.3은 `@publix/imaging`과 `@publix/pdf-renderer`만 변경했고 `packages/layout-element` 서브모듈은 변경하지 않았다.

| 항목          | 명령/범위                                                                                                | 결과                                |
| ------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 엔진 DOM-free | `node packages/layout-element/scripts/verify-engine-dom-free.mjs`                                        | ✅ 통과 (exit 0)                    |
| 타입체크      | `pnpm --filter layout-element exec tsc --noEmit`                                                         | ✅ exit 0                           |
| 대상 Vitest   | `color-resolver.test.ts`·`color-references.test.ts`·`text-color-inheritance.test.ts`·`ink-alias.test.ts` | ✅ **4 files / 59 tests PASS**      |
| 전체 Vitest   | `pnpm --filter layout-element exec vitest run`                                                           | ✅ **125 files / 1,393 tests PASS** |
| `dist/` 상태  | `test ! -d packages/layout-element/dist`                                                                 | ✅ 부재 확인                        |
| CTS 무변경    | `git diff --stat apps/cts packages/cts`                                                                  | ✅ 0줄                              |

### 6.11.10 별색 교차 검증 Patch 10 로그 — 2026-12-29 (Phase A/B layout-element)

> **기준선:** 메인 `3e4f7823` / 서브모듈 `b71eb4f`. 서브모듈 커밋 `497d125` (`inherit footnote outline/decoration paint and unify tint clamping`), `a6bfc33` (`clamp unit tint inputs to 0..1`).

| 항목                 | 결과 | 상세                                                                                                                                                                                                                                                                                      |
| -------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-10-01/02          | ✅   | 각주 4단계 외곽선 상속(`resolveTextRunPaintColor`/`resolveTextOutlineOverprint` 확장) 및 각주/본문 장식선·규칙 빈 colorName 폴백 단일화; `paragraph-print.spot.test.ts` 3건 추가.                                                                                                         |
| WU-10-03/04/05       | ✅   | `isSpot` systemRole·예약 프로세스 이름 정합; 공유 `engine/tint.ts` 클램핑 계약(omit→100/1, 명시 비유한→0); `color-registry.ts` `hexToRgb` 재사용; `color-references.ts` 중복 `NON_SPOT_INK_KEYS` 제거; `document-normalize.ts` `master.textStyle` 정리 추가; `DEFAULT_COLOR_CMYK` 재사용. |
| DOM-free             | ✅   | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                                                                                                                                                  |
| 타입체크/전체 테스트 | ✅   | `tsc --noEmit` exit 0; **126 files / 1,398 tests PASS**                                                                                                                                                                                                                                   |
| `dist/`              | ℹ️   | GATE-05 renderer typecheck를 위해 빌드한 `packages/layout-element/dist`는 ignored/untracked 빌드 산출물이며 git에 추적되지 않음.                                                                                                                                                          |
| CTS 불가침           | ✅   | `git diff --stat apps/cts packages/cts` 0줄                                                                                                                                                                                                                                               |

### 6.11.11 별색 패치 10.1 핫픽스 로그 — 2026-12-29 (Phase A + SSOT 드리프트 수정)

> **기준선:** 서브모듈 `a6bfc33` → 최종 `be083fb` (`4998c64`, `be083fb`).

| 항목                       | 결과 | 상세                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-10.1-01 (`DEF-10.1-L3`) | ✅   | `paragraph-print.ts` `columnRules`: `explicitRuleColor === undefined`일 때만 본문 `effTextTint`/`effTextOverprint` 상속; 명시 color가 본문과 같은 이름이어도 `tint`/`overprint` 미지정이면 100/undefined. `paragraph-print.spot.test.ts`에 2개 케이스 추가(총 5 tests).                                     |
| WU-10.1-02 드리프트 수정   | ✅   | 교차 SSOT 파리티 테스트가 `systemRole: "black"` 스와치가 `colorType:'spot'`일 때 `ColorResolver.isSpot`은 false지만 `getPrintColorSpec`은 spot을 반환하는 드리프트를 발견; `_resolveBasePrintSpec`에 black systemRole 프로세스 처리 추가, `_resolveSpotBaseAndTint`는 모든 `systemRole !== undefined` 제외. |
| 검증                       | ✅   | G-01 DOM-free exit 0, layout tsc 0, **126 files / 1,400 tests PASS**.                                                                                                                                                                                                                                       |
| Git                        | ✅   | 서브모듈 커밋 `4998c64` (`fix(spot-color): preserve explicit columnRule paint defaults`), `be083fb` (`fix(spot-color): treat black systemRole as non-spot paint`); 메인 포인터 갱신.                                                                                                                        |

### 6.11.12 별색 패치 10.2 최종 핫픽스 로그 — 2026-12-29

> **기준선:** 서브모듈 `be083fb` 유지 — **본 패치 10.2에서는 `packages/layout-element` 변경 없음.**

| 항목            | 결과 | 상세                                                                                   |
| --------------- | ---- | -------------------------------------------------------------------------------------- |
| DOM-Free 불변식 | ✅   | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0               |
| 서브모듈 상태   | ✅   | 변경/커밋 없음 (`be083fb` clean)                                                       |
| 비고            | ℹ️   | WU-10.2-01~04는 모두 `pdf-renderer`·`pdf-flatten` 영역이며 layout-element 수정은 없음. |

### 6.11.13 별색 패치 11 로그 — 2026-12-29 (WU-11-01~06, Phase A 서브모듈)

> **기준선:** 서브모듈 `be083fb` → 최종 `c1c67db` (`Patch 11: fix spot color tint preview, master sync, footnote SSOT, and non-finite tint normalization`).

| WU/항목   | 결과 | 상세                                                                                                                                                                  |
| --------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-11-01  | ✅   | `image-engine.ts` `colorizeGrayscalePixels`가 `clampTintPercent/100` 사용; 50% 테스트 `(255,128,128,255)` 포함 3 test(6 case).                                        |
| WU-11-02  | ✅   | `master-ops.ts` 5개 필드 동기화 + `lineStyle` clone/delete; `master-ops.test.ts` 2 tests.                                                                             |
| WU-11-03  | ✅   | 각주 채움 SSOT 및 외곽선 `effectiveOlColorName`; `paragraph-print.spot.test.ts` 7 tests.                                                                              |
| WU-11-04  | ✅   | 순환 tint overprint 보존, `isValidMixedInkSpotComponent` 공유 계약(중첩 mixed-ink 거부); `color-resolver.test.ts` 31 tests.                                           |
| WU-11-05  | ✅   | `normalizeOptionalTint` + `normalizeTint`/frame/image/document-normalize SSOT; 신규 `tint.test.ts`, `image-engine.test.ts`, nonfinite document/frame/DOM 테스트.      |
| WU-11-06  | ✅   | `firstTint` 공유 승격 및 text-frame 8곳 교체; `collectAffectedMixedInkKeys` 전이 폐쇄 및 `isValidMixedInkSpotComponent` cleanup; `color-references.test.ts` 30 tests. |
| DOM-Free  | ✅   | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                              |
| 전체 검증 | ✅   | layout tsc 0, **129 files / 1,416 tests PASS**                                                                                                                        |
| Git       | ✅   | 서브모듈 단독 커밋 `c1c67db`; 메인 저장소는 서브모듈 포인터를 별도 후속 커밋으로 갱신.                                                                                |

### 6.11.14 별색 패치 11.1 로그 — 2026-12-29 (WU-11.1-01/02)

> **기준선:** 서브모듈 `c1c67db` → 최종 `762605c` (`Patch 11.1: unify column rule tint SSOT and preserve inherited tint overrides`).

| 항목                    | 결과 | 상세                                                                                                                                                                        |
| ----------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-11.1-01 (`P11.1-01`) | ✅   | `text-frame-engine.ts` `normalizeColumnRule` tint를 `normalizeOptionalTint` SSOT로 통일. `text-frame-column-rule.test.ts`에 NaN/Infinity→0, 100/undefined→omit 테스트 추가. |
| WU-11.1-02 (`P11.1-02`) | ✅   | `document-normalize.ts` 상속 style 레이어에서 finite `>=100` tint override를 100으로 보존. `document-normalize-ink.test.ts`에 colorTint 150 보존 테스트 추가.               |
| 검증                    | ✅   | DOM-free exit 0, layout tsc 0, **130 files / 1,418 tests PASS**.                                                                                                            |
| Git                     | ✅   | 서브모듈 커밋 `762605c`; 메인 저장소 후속 커밋에 포인터 갱신.                                                                                                               |

### 6.11.15 별색 패치 12 로그 — 2026-12-29 (WU-12-13 / WU-12-15 / WU-12-16)

> **기준선:** 서브모듈 `762605c` → 최종 `18b4b3a` (`Patch 12: unify mixed-ink missing components, harden ink normalization, and type master textStyle`).

| WU/항목                        | 결과 | 상세                                                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-12-13 (`P12-13`)            | ✅   | `color-resolver.ts` `_resolveCmyk`/`_resolveRgb`가 `_resolveMixedInkPrintSpec`과 동일하게 누락·무효 spot 성분을 `continue`로 skip(유령 K100 제거). 유효 성분 0개 시 CMYK `{0,0,0,0}`·RGB `#FFFFFF`·Print `none` 일관. 누락 spot + 유효 process/spot 성분 3자 일치 테스트 추가, 기존 fallback 기대값 계약 갱신.          |
| WU-12-14 (`P12-14`, core 연계) | ✅   | core `validateMixedInkSwatch`와 `isValidMixedInkSpotComponent`/layout `ColorResolver` 계약 일치 확인; core 테스트 추가.                                                                                                                                                                                                 |
| WU-12-15 (`P12-15`)            | ✅   | `document-normalize.ts` `normalizeInkManager` 필드별 타입·범위·enum 엄격 정규화(boolean flags, `defaultOverprintMode 0                                                                                                                                                                                                  | 1`, `convertToProcess`, 양의 정수 `printingOrder`, `inkType`허용 리터럴, finite`solidity` [0,1] clamp; NaN/Infinity/string drop). 비정상 입력 테스트 추가. |
| WU-12-16 (`P12-16`)            | ✅   | `color-conversion.ts` `cmykToRgb` `Number.isFinite` guard. `color-references.ts` inkManager remap Pass 2 source key 사전순 정렬(생존 키 우선 → remapped 키 알파벳 첫 항목 승리) 및 JSDoc·테스트. `MasterPageData.textStyle?: Partial<TextStyle>`정식 선언, `as unknown as` 캐스트 제거, `normalizeMasters` 보존·정규화. |
| DOM-Free                       | ✅   | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                                                                                                                                                                                |
| 전체 검증                      | ✅   | layout tsc 0, **130 files / 1,423 tests PASS**; core tsc 0, **14 files / 104 tests PASS**                                                                                                                                                                                                                               |
| Git                            | ✅   | 서브모듈 단독 커밋 `18b4b3a`; 메인 저장소는 서브모듈 포인터를 후속 커밋으로 갱신.                                                                                                                                                                                                                                       |

### 6.11.16 별색 패치 12.1 핫픽스 로그 — 2026-12-29 (WU-12.1-06 / 통합 게이트, layout-element)

> **기준선:** 서브모듈 `18b4b3a` → 최종 `2fe4977` (`Patch 12.1: block prototype-polluting ink keys in normalizeInkManager`). Core/ACB(`2026122802`) 변경 없음.

| WU/항목            | 결과 | 상세                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-12.1-06 (`LOW`) | ✅   | `document-normalize.ts`에 `FORBIDDEN_INK_KEYS`(`__proto__`, `constructor`, `prototype`)를 도입해 `normalizeInkManager`의 `inks` 키 순회에서 프로토타입 오염 키를 건너뛰고 `aliasTo` 대상에서도 차단. `document-normalize-ink.test.ts`에 `JSON.parse`로 own `__proto__`/`constructor`/`prototype` 키 주입 + `aliasTo` 차단 + `Object.getPrototypeOf(normalized.inkManager?.inks) === Object.prototype` 및 `Pantone 485C` 보존 테스트 추가. |
| DOM-Free           | ✅   | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                                                                                                                                                                                                                                                                                                  |
| 전체 검증          | ✅   | layout tsc 0 / **130 files / 1,424 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**                                                                                                                                                                                                                                                                                                                                               |
| Git                | ✅   | 서브모듈 단독 커밋 `2fe4977`; 메인 저장소 후속 커밋에 서브모듈 포인터와 Patch 12.1 로그·기타 수정 반영.                                                                                                                                                                                                                                                                                                                                   |

### 6.11.17 별색 교차 검증 Patch 13 핫픽스 로그 — 2026-12-29 (WU-13-07~09 / 통합 게이트, layout-element)

> **기준선:** 서브모듈 `2fe4977` → 최종 `4841923` (`Patch 13: unify text paint inheritance, preserve master ink state, and harden ink key handling`). Core/ACB(`2026122802`) 변경 없음. 메인 후속 커밋에 서브모듈 포인터 갱신.

| WU/항목                                 | 결과    | 상세                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-13-07 (색상 레이어 결합 페인트 SSOT) | ✅ 완료 | `text-color-inheritance.ts`에 `TextColorLayer`/`ResolvedTextPaint`/`resolveTextRunPaint`를 도입해 색상 이름을 결정한 레이어에서 tint·overprint 바인딩을 확정하고 하위 레이어 tint/overprint 누출을 차단(기존 `resolveTextRunPaintColor`/`resolveTextOutlineOverprint`는 위임). `paragraph-print.ts` 본문·마커·장식선 기본·각주 기본/글리프 채움·외곽선 경로를 결합 해석으로 전환하고 `TextFrameEngine.declaredTextStyle` 원본 레이어를 사용(유효 병합 스타일 누출 제거). `text-frame-engine.ts` 암묵 underline/breakline 경로도 결합 해석. 단위·통합 회귀 테스트 추가/갱신. |
| WU-13-08 (마스터 캔버스 잉크 모델 보존) | ✅ 완료 | `master-ops.ts` `mergeMasterCanvasData`가 `inkManager`·`mixedInkGroups`를 이전 문서에서 제거한 뒤 편집된 master canvas 값이 있으면 반영하고, 삭제된 경우 제거하도록 수정(페이지·스토리 보존). `master-ops.test.ts` 2건 추가.                                                                                                                                                                                                                                                                                                                                                |
| WU-13-09 (프로토타입 오염 키 방어)      | ✅ 완료 | `document-normalize.ts` `FORBIDDEN_INK_KEYS`를 공유 export; `color-resolver.ts` `PROCESS_COLORANT_CMYK`/`PROCESS_COLORANT_RGB` own-property 조회(+알 수 없는 프로세스 성분의 검정 폴백 차단); `color-references.ts` `isNonSpotInkTarget`/`isInvalidAliasTarget` own 조회 및 mappedInks 금지 키 스킵; `book-sync.ts` `planInkManager` 금지 키 스킵 및 own-property 병합. 전용 테스트 추가.                                                                                                                                                                                   |
| DOM-Free                                | ✅      | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 전체 검증                               | ✅      | layout tsc 0 / **130 files / 1,433 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Git                                     | ✅      | 서브모듈 단독 커밋 `4841923`; 메인 저장소 후속 커밋에 서브모듈 포인터와 Patch 13 로그 반영.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### 6.11.18 별색 패치 13.1 로그 — 2026-12-29 (WU-13.1-06~08, layout-element)

> **기준선:** 서브모듈 `4841923` → 최종 `b941ef4` (`Patch 13.1: unify decoration and preview paint resolution and block forbidden color keys`). Core/ACB(`2026122802`) 변경 없음. 메인 후속 커밋에 서브모듈 포인터와 Patch 13.1 로그 반영.

| WU/항목                         | 결과    | 상세                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-13.1-06 (`P13-H1`, `P13-M2`) | ✅ 완료 | `text-color-inheritance.ts`에 `TextDecorationKind`/`resolveTextDecorationPaint` SSOT를 추가해 명시적 장식색 승리 레이어에서 tint/overprint를 확정하고 하위 레이어 누출을 차단, 암묵 장식색은 본문 색상 결정 레이어 경계를 공유. `text-frame-engine.ts`의 `_computeDecorations`와 `getCompositionMarkerRects` 중복 폴백을 제거하고 공용 헬퍼로 통일(각주 장식선도 `decorationRects` 경유 SSOT 상속). 장식 명시 색상·암묵 바인딩·각주 explicit deco 누출 테스트 추가. |
| WU-13.1-07 (`P13-M1`, `P13-M2`) | ✅ 완료 | `column.element.ts` `_applyInlineOverrides`가 `declaredTextStyle`/`inheritStyle`과 `resolveTextRunPaint`를 사용해 화면 채움·외곽선·`data-overprint`를 SSOT로 계산(명시 색상 오버라이드 시 하위 tint/overprint 누출 차단). `text-frame-engine.ts`의 `_charStyleKey`·`genCharStyle`·`genCharStyleFlat` 외곽선 색상 해석을 `effectiveTextStyle`에서 `declaredTextStyle`+`inheritStyle`로 전환. `resolveTextOutlineOverprintActive`가 선택적 `inherit` 레이어를 수용.   |
| WU-13.1-08 (`P13-M3`)           | ✅ 완료 | `color-references.ts` `renameColorSetKey`가 금지 대상 키(`__proto__`/`constructor`/`prototype`)를 거부하고 금지 소스 키를 건너뛰며, `book-sync.ts` `planColors`가 source/target 양쪽의 금지 키를 필터링하고 own-property 조회로 충돌을 방지, `document-normalize.ts` `normalizeColorSet`이 금지 키를 소거. 전용 테스트 3건 추가.                                                                                                                                    |
| DOM-Free                        | ✅      | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0                                                                                                                                                                                                                                                                                                                                                                                            |
| 전체 검증                       | ✅      | layout tsc 0 / **130 files / 1,441 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**                                                                                                                                                                                                                                                                                                                                                                         |
| Git                             | ✅      | 서브모듈 단독 커밋 `b941ef4`; 메인 저장소 후속 커밋에 서브모듈 포인터와 Patch 13.1 로그 반영.                                                                                                                                                                                                                                                                                                                                                                       |

### 6.11.19 별색 패치 13.2 로그 — 2026-12-29 (WU-13.2-01~05, layout-element)

> **기준선:** 서브모듈 `b941ef4` → 최종 `ccb50f9` (`Patch 13.2: unify optimistic edit preview paint resolution and outline thickness hierarchy`). Core/ACB(`2026122802`)·PDF/flatten/imaging(`2026122804`) 변경 없음. 메인 후속 커밋에 서브모듈 포인터와 Patch 13.2 로그 반영.

| WU/항목               | 결과    | 상세                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-13.2-01 (`MEDIUM`) | ✅ 완료 | `text-edit-controller.ts` `_applyOptimisticInlineOverrides`가 `declaredTextStyle`/`inheritStyle`과 `resolveTextRunPaint`를 사용해 채움·외곽선 `overprint` 활성 상태를 계산하고 `inlineStyle` 부재 시에도 `data-overprint`를 정합적으로 관리. 상위 색상 교체 시 하위 `colorTint`/`colorOverprint` 누수 차단, `outline=0`/`outlineColorOverprint=false` 시 stale 속성 제거.                                                                    |
| WU-13.2-02 (`MEDIUM`) | ✅ 완료 | `_applyOptimisticDecorations`가 `resolveTextDecorationPaint`를 사용해 underline/breakline 색·tint·overprint 레이어 경계를 엔진 `_computeDecorations`와 일치시키고 `forceUnderline` IME 피드백 계약을 유지. 미사용 `firstNonEmpty` 임포트 제거 및 `_renderCompositionOverlay`의 `rect.colorOverprint === true` 시 `data-overprint="true"` 대칭 반영. 테스트가 드러낸 latent `& > div[...]` 유효하지 않은 셀렉터를 `:scope > div[...]`로 수정. |
| WU-13.2-03 (`LOW`)    | ✅ 완료 | `text-frame-engine.ts`에 `_resolveOutlineEm(inlineStyle)` 헬퍼(`inlineStyle?.outline ?? declaredTextStyle.outline ?? inheritStyle?.outline ?? 0`)를 추가하고 `_charStyleKey`·`genCharStyle`·`genCharStyleFlat`의 외곽선 두께 `ol`을 SSOT 계층 해석으로 통일(`effectiveTextStyle.outline!` 의존 제거).                                                                                                                                        |
| WU-13.2-04 (`TEST`)   | ✅ 완료 | `spot-color-dom.test.ts`에 optimistic inline overprint 4케이스(`inlineStyle=undefined`, 하위 tint/overprint 누수 차단, `outline=0`/`outlineColorOverprint=false`)·optimistic decoration 4케이스(명시 underline/breakline, 암묵 underline, `forceUnderline`)·composition overlay `data-overprint` 테스트 추가; `__tests__/spot-color-engine.test.ts`에 inherit-layer outline thickness 및 `outline:0` 캐시 격리 테스트 추가.                  |
| WU-13.2-05 (`GATE`)   | ✅ 완료 | DOM-free exit 0; layout tsc 0 / **130 files / 1,445 tests PASS**; core tsc 0 / **14 files / 104 tests PASS**; CTS 기준·작업 트리 diff 0줄; `effectiveTextStyle`/`eff` 색상·외곽선 평탄화 참조 grep 결과 boolean underline/breakline ON/OFF 판정만 잔존(색상·tint·overprint 참조 0건); `git diff --check` PASS.                                                                                                                               |
| Git                   | ✅      | 서브모듈 선커밋·푸시 `ccb50f9`; 메인 저장소 후속 커밋에 서브모듈 포인터와 Patch 13.2 로그 반영.                                                                                                                                                                                                                                                                                                                                              |
| 정직 비고             | ℹ️      | ① 계획서의 `text-edit-controller.ts` `& > div[data-deco-key=...]` 셀렉터는 jsdom에서 SyntaxError를 발생시켜 `:scope > div[data-deco-key=...]`로 교정했다(동작 의도 동일, 실제 브라우저/테스트 모두 유효 selector). ② `layout-element/dist`는 기존 ignored 빌드 산출물이며 본 패치에서 생성·커밋하지 않았다.                                                                                                                                  |

### 6.11.20 별색 패치 14 로그 — 2026-12-29 (WU-14-18~23 / 통합 게이트, layout-element)

> **기준선:** 서브모듈 `ccb50f9` → 최종 서브모듈 `5529ba0` (`Patch 14: fix table footnote print leak, canvas layer boundaries, and ink key hardening`). Core/ACB(`2026122802`)에는 공용 헬퍼·타입 변경을 별도 기록하고, PDF/flatten/imaging/renderer(`2026122804`) 변경은 해당 로그에 기록한다. 메인 후속 커밋에 서브모듈 포인터와 본 로그를 반영한다.

| WU/항목                                | 결과    | 상세                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-14-18 (`W2A-03`, HIGH)              | ✅ 완료 | `table-engine.ts` `printPostData`의 표 각주 스트림 `fallbackTextStyle`을 `metricsEngine.textStyle`(유효 병합) 대신 `metricsEngine.declaredTextStyle`으로 전달해 상위 `inheritStyle`의 `colorTint`/`colorOverprint` 누수를 차단.                                                                                                                                                                                                                                           |
| WU-14-19 (`W2A-01`, `W2A-02`, MEDIUM)  | ✅ 완료 | `paragraph-canvas.ts` 본문·목록 마커 `textStyle`을 `engine.declaredTextStyle`로 전환하고, `DrawRunStyleRef.textFrame`에 선택적 `fallbackTextStyle`을 추가. 각주 `fnParagraphStyleRef`에 `fallbackTextStyle: engine.declaredTextStyle`을 보존하고 `canvas.element.ts`의 `_paintChar`/`_paintCharGlyph`가 inline→유효 각주 스타일→선언 스타일→frame inherit 4단 체인으로 색상·tint·overprint·폰트·외곽선을 해석하도록 통일. `_fontsReadyFor`도 fallback 폰트 패밀리를 수집. |
| WU-14-20 (`A-02`, MEDIUM)              | ✅ 완료 | `color-resolver.ts` `_resolveMixedInkPrintSpec`이 동일 최종 `(type, name)` 색판명 성분을 감산 공식 `100 * (1 - (1 - t1/100)(1 - t2/100))`으로 병합하고 순서를 보존. `color-resolver.test.ts` 중복 최종 `spotName` 50%+50%→75% 테스트 추가.                                                                                                                                                                                                                                |
| WU-14-21 (`A-03`, MEDIUM)              | ✅ 완료 | `color-references.ts` `mergeColorsInDocumentData`에서 금지 `targetName`을 거부하고 금지 source/key를 필터링, `normalizeColorSetEntries`에서 `FORBIDDEN_INK_KEYS` 키를 스킵. `color-references.test.ts`에 `__proto__`/`constructor`/`prototype` 무오염 및 누락 테스트 추가.                                                                                                                                                                                                |
| WU-14-22 (`A-05`, MEDIUM)              | ✅ 완료 | `note-text-controller.ts` IME 조합 `insertionColor`를 `resolveTextDecorationPaint(style, undefined, {}, "underline")` + `resolveCssColorName(paint.name, paint.tint)`로 교체해 공백 `underlineColor`와 고아 tint 처리 drift를 제거. `note-text-controller.test.ts`에 공백 underlineColor 회귀 테스트 추가(기존 helper 계약상 암묵 장식 tint 레이어는 유지).                                                                                                               |
| WU-14-23 (`A-06`, `A-01`, `A-07`, LOW) | ✅ 완료 | `document-normalize.ts` `normalizeColorSet`·`normalizeInkManager`, `book-sync.ts` `planInkManager`가 빈/공백 전용 ink 키를 스킵; `master-ops.ts` `mergeMasterCanvasData`가 레거시 master `textStyle`을 보존. `document-normalize-ink.test.ts`·`master-ops.test.ts` 회귀 테스트 추가.                                                                                                                                                                                      |
| WU-14-24 (TEST)                        | ✅ 완료 | `spot-color-engine.test.ts`에 각주 canvas `fallbackTextStyle`/본문 declared `textStyle` 단언 추가; `color-resolver.test.ts`·`color-references.test.ts`·`document-normalize-ink.test.ts`·`master-ops.test.ts` 회귀 테스트 추가.                                                                                                                                                                                                                                            |
| DOM-Free / 타입체크 / 전체 테스트      | ✅      | `node packages/layout-element/scripts/verify-engine-dom-free.mjs` exit 0; `tsc --noEmit` exit 0; **130 files / 1,450 tests PASS**.                                                                                                                                                                                                                                                                                                                                        |
| Git                                    | ✅      | 서브모듈 선커밋·푸시 `5529ba0`; 루트 `publix` 후속 커밋에 포인터와 본 로그 반영.                                                                                                                                                                                                                                                                                                                                                                                          |
| 정직 비고                              | ℹ️      | WU-14-22 테스트는 공백 `underlineColor` 폴백과 `resolveTextDecorationPaint` SSOT 위임을 검증하며, 기존 `resolveTextDecorationPaint` 공개 계약(암묵 장식 tint가 색상 결정 레이어 경계에 바인딩)은 변경하지 않았다. 표 각주 `fallbackTextStyle`은 `table-engine.ts`에서 `declaredTextStyle`로 전달되고 `paragraph-print` 공용 경로가 이를 소비한다.                                                                                                                         |

### 별색 패치 14.1 로그 — 2026-12-29 (WU-14.1-01 ~ WU-14.1-04)

> **기준선:** 서브모듈 `5529ba0`(layout-element).

| WU/항목                                    | 결과 | 상세                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WU-14.1-01 (MEDIUM, 감산 합성 통일)        | ✅   | `color-resolver.ts`에서 `combineSubtractiveTintPercent(existingTint, addedTint)`(`clampTintPercent` 재사용, `100 * (1 - (1 - a) * (1 - b))`)를 export 하고 `_resolveMixedInkPrintSpec`·`color-references.ts` `mergeMixedComponents`가 공용 헬퍼를 재사용하도록 통합. `color-references.test.ts`에 60%+60%→84%, 0%+50%→50%, 100%+30%→100% 회귀 테스트 추가 및 기존 가산 기대값(`70`)을 감산(`60`)으로 갱신.       |
| WU-14.1-02 (MEDIUM+LOW, 금지 키 가드 보강) | ✅   | `color-references.ts`의 `removeColorSetKeys`·`collectAffectedMixedInkKeys`에 `FORBIDDEN_INK_KEYS.has(key)` 스킵을 추가하고, `mergeColorsInDocumentData`가 `sourceSet.size === 0`으로 조기 반환할 때도 기존 금지 키(`__proto__`, `constructor`, `prototype`)를 제거하도록 보강. `Object.defineProperty` 기반 회귀 테스트 추가.                                                                                    |
| WU-14.1-03 (LOW, 별색 판명 정규화)         | ✅   | `color-resolver.ts` `addColorant`에 `normalizeColorantKey`(spot은 `trim().toLowerCase()`)를 적용하고 신규 spot 등록 시 `name.trim()` 저장. `color-resolver.test.ts`에 `"PANTONE 485 C"`(50%) + `" pantone 485 c "`(50%) → 1개 판명(`tint: 75`) 회귀 테스트 추가. 기존 `WU-12-13` 계약 테스트가 미해석 spot 성분 일관 스킵(CMYK/RGB/Print)을 명시 검증하므로 `if (resolved === undefined) continue;` 계약은 유지. |
| WU-14.1-04 (LOW, `resolvePaint` 중복 제거) | ✅   | `canvas.element.ts` 모듈 상단에 `resolveCanvasRunPaint` 순수 헬퍼를 추출하고 두 페인트 경로(`_paintChar`/`_paintCharGlyph`)의 중복 클로저를 교체.                                                                                                                                                                                                                                                                |
| 검증                                       | ✅   | `verify-engine-dom-free.mjs` exit 0; `tsc --noEmit` exit 0; `color-resolver.test.ts`·`color-references.test.ts` **2 files / 72 tests PASS**.                                                                                                                                                                                                                                                                     |
| Git                                        | ℹ️   | 사용자 명시 지시가 없어 자동 커밋·푸시는 수행하지 않음(미커밋 작업 트리 유지).                                                                                                                                                                                                                                                                                                                                   |

---

## Patch 15 검증/패치 로그 (2026-12-29)

* **대상**: `packages/layout-element` 서브모듈 (`HEAD: 965655f`, 미커밋 — 사용자 명시 지시 시 커밋)
* `WU-P15-01` (`P1-L1`, `P1-L2`): `src/engine/color-resolver.ts` — `isLegacyCmykColor` `Number.isFinite` 검증, `sanitizeSwatchForSerialization` 전 분기 참조 분리(클론)·`cmyk: null` 방어·`ALLOWED_BASE_SWATCH_KEYS` 화이트리스트 정규화.
* `WU-P15-02` (`P1-H1`, `P1-L6`): `src/engine/document-normalize.ts` — `normalizeMixedInkGroups` `id`/`name` 공백·`initialPct`/`incrementPct` 0..100 유한성·`repeat` 0..100 정수·`FORBIDDEN_INK_KEYS`·프로세스 잉크명 검증 강화.
* `WU-P15-03` (`P1-H2`, `P1-M2`, `P1-L5`): `src/engine/color-resolver.ts` — `normalizeSpotColorantName` 공통 헬퍼 도입으로 단일 별색/혼합잉크 공백 트림·예약어 판정 통일, `isValidMixedInkSpotComponent` 직접 `BaseColorSwatch(colorType === 'spot')` 전용 정책(P1-L5) 확정.
* `WU-P15-04` (`P1-M7`): `src/engine/color-conversion.ts` — `labD50ToSrgb` 비유한 입력 `RangeError`.
* `WU-P15-05` (`P1-L7`): `src/engine/__tests__/swatch-core-parity.test.ts` 신설 및 `src/engine/color-resolver.test.ts` P1-L5 확정 정책 갱신.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest` (`swatch-core-parity`, `spot-color-engine`, `color-resolver`): **55/55 PASS**
* `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: PASS

---

## Patch 16 검증/패치 로그 (2026-12-30)

* **대상**: `packages/layout-element` 서브모듈 (`HEAD: aeb325c`, 미커밋 — 사용자 명시 지시 시 커밋)
* `WU-P16-01` (`T1-H1`): `src/engine/color-resolver.ts` — `hasValidCmyk` 가드 추가로 Lab 별색 `cmyk` 누락 시 `ColorResolver.get()` `TypeError` 크래시 및 `fallbackCmyk: {}` 오염 근절.
* `WU-P16-02` (`T1-H2`, `T1-M3`): `normalizeSpotColorantName`에서 앞뒤 공백·제어문자(`\x00`–`\x1F`, `\x7F`)·PDF 구분자(`/`, `#`) 거부 및 `_isSpotInternal` 단일 함수 통일.
* `WU-P16-03` (`T1-H3`): `src/engine/document-normalize.ts` — `normalizeMixedInkGroups`에 `MAX_DEVICEN_CHANNELS(16)`, 중복 잉크 제거, 최소 1개 별색 필수, 시스템명/예약어 `spot` 거부 적용.
* `WU-P16-04` (`T1-M1`): `[Registration]` `PrintColorSpec`에 `overprintMode` 전파.
* `WU-P16-05` (`T1-M2`): `_collectMergedMixedInkComponents` 헬퍼로 `_resolveCmyk`/`_resolveRgb`와 `_resolveMixedInkPrintSpec` 간 동일 `spotName` 병합 수치 일치.
* `WU-P16-06` (`T1-M4`): `sanitizeSwatchForSerialization` 전 타입 화이트리스팅(`ColorBookRef` 키: `bookId`, `bookName`, `code`, `acbVersion`)·배열 차단·비유한 CMYK `RangeError` fail-closed.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest` (`swatch-core-parity`, `color-resolver`, `spot-color-engine`): **59/59 PASS**
* `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: PASS

---

## Patch 17 검증/패치 로그 (2026-12-30)

* **대상**: `packages/layout-element` 서브모듈 (`HEAD: 7482750`, 미커밋 — 사용자 명시 지시 시 커밋)
* `WU-P17-01` (`W2-H1`): `src/engine/document-normalize.ts` — `normalizeColorSet`에서 `sanitizeSwatchForSerialization`의 `RangeError`를 `try/catch`로 격리해 손상된 스와치 엔트리만 소거.
* `WU-P17-02` (`W2-M1`): `normalizeMixedInkGroups(raw, colors)`에 필터 전 `MAX_DEVICEN_CHANNELS(16)` 검사, `isValidMixedInkSpotComponent` 기반 `spot` 참조 검증 및 해석된 `spotName` 중복 제거 추가; `color-resolver.ts` `isValidMixedInkSpotComponent`에 금지키·앞뒤 공백 가드 추가.
* `WU-P17-03` (`W2-M2`, `W2-L3`): `color-resolver.ts` — `_resolveBaseRgb` 비유한 `lab` 가드(`@throws 없음` 준수), `_collectMergedMixedInkComponents` 선언 순서 보존(단일 `ordered` 리스트), `_resolveSpotBaseAndTint` 도달 불가 재귀 `tint` 데드코드 제거, 미사용 `visited` 파라미터 정리.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest` (`swatch-core-parity`, `color-resolver`, `spot-color-engine`): **62/62 PASS**
* `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: PASS

---

## Patch 18 검증/패치 로그 (2026-12-30)

* **대상**: `packages/layout-element` 서브모듈 (`3586502..b8ec283`, `origin/main` 커밋·푸시 완료)
* `WU-P18-01` (`W3-H1`): `src/engine/color-resolver.ts` — `_collectMergedMixedInkComponents`, `_resolveMixedInkPrintSpec`, `_isSpotInternal` 3곳에 `Array.isArray(entry.components)` 및 원소 `object && !== null` 방어 가드 추가.
* `WU-P18-02` (`W3-L1`, `W3-L2`, `W3-L3`): `_resolveBasePrintSpec`에 `safeCmyk = hasValidCmyk(swatch.cmyk) ? swatch.cmyk : this._defaultColor` 적용, `isValidMixedInkSpotComponent`에 `'default'` 차단, `sanitizeSwatchForSerialization` `kind: 'base'`의 유효하지 않거나(Lab 제외) 누락된 `cmyk`에 `RangeError` 적용.
* `WU-P18-03` (`W3-M3`): `src/engine/document-normalize.ts` — `normalizeMixedInkGroups(raw, colors = {})` 기본값 고정 및 `colors !== undefined` 가드 제거로 빈/미제공 `colors`에서도 `isValidMixedInkSpotComponent` 항상 실행.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest` (`color-resolver`, `swatch-core-parity`, `spot-color-engine`): **65/65 PASS**
* `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: PASS

---

## Patch 19 검증/패치 로그 (2026-12-30)

* **대상**: `packages/layout-element` 서브모듈 (`b8ec283..60841e4`, `origin/main` 커밋·푸시 완료)
* `WU-P19-01` (`W4-H1`): `src/engine/color-resolver.ts` — `normalizeSpotColorantName`에서 `FORBIDDEN_SWATCH_KEYS`, `'default'`, `SYSTEM_SWATCH_NAMES` 차단으로 `@publix/core` `isValidSpotPlateName`과 1:1 정합.
* `WU-P19-02` (`W4-M1`, `W4-M2`): `ColorResolver` `_resolveBaseRgb`·`_resolveCmyk`·`getCSSColor` 간 `systemRole` (`none`/`paper`) 및 `process`+`lab` 정합, 다단계 틴트 재귀 탐색 런타임 방어 전용 JSDoc 명시.
* `WU-P19-03` (`W4-M3`): `sanitizeSwatchForSerialization` `tint`·`mixed-ink` 비유한 `tint` `RangeError` 차단.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest` (`color-resolver`, `swatch-core-parity`, `spot-color-engine`): **67/67 PASS**
* `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: PASS

---

## Patch 21 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `packages/layout-element` `60841e4a` (커밋/서브모듈 포인터 갱신은 `AGENTS.md` 규칙에 따라 미수행)
* `P21-T01` (`N-1a`): `src/engine/color-resolver.ts` — `MAX_PDF_NAME_ENCODED_BYTES = 127` 및 `getEncodedPdfNameByteLength` 추가, `normalizeSpotColorantName`에 ISO 32000-1 Annex C.2 127바이트 제한 동기화.
* `P21-T02` (`N-1b`): `src/engine/color-resolver.ts` — `ColorResolver.isSpot` Tint 분기 비재귀화(직접 `base` 부모만 허용), `_isSpotInternal` 제거, `color-resolver.test.ts` `Tint2`/`TintOfMix` 기대값 `false`로 정정.
* `P21-T03` (`N-1c`, `N-5`): `src/engine/color-resolver.ts` — `sanitizeSwatchForSerialization`에 `null`/비객체/배열·미지 `kind`·`tint` `0–100` 범위·`lab` 누락/유한성/범위·`solidity` 유한성/범위(`0–1`) `RangeError` 검증 동기화, `src/engine/__tests__/swatch-core-parity.test.ts` 배열 `lab` 테스트 기대값 정합.

### 검증 결과
* `packages/layout-element`: `tsc --noEmit` PASS
* `vitest`: **131/131 files (1473/1473 tests) PASS**
* `@publix/core` `cross-package-ssot-parity.test.ts`: **6/6 PASS**

---

## Patch 22 검증/패치 로그 (2026-12-30)

* **대상 범위 확인**: Patch 22(`P22-T01` ~ `P22-T08`)는 `publix` 메인 저장소 `packages/imaging` 및 `docs/plan`에만 한정됨.
* **`packages/layout-element` 서브모듈**: 변경 없음 (`1db686bb` 유지, Patch 21 `bf6cee1a`에 반영 완료).

---

## Patch 23 검증/패치 로그 (2026-12-30)

* **기준 커밋**: `packages/layout-element` `1db686bb` (커밋/서브모듈 포인터 갱신은 사용자 명시 지시 시 수행)
* `P23-T02` (`L-1`, `L-2`): `src/engine/color-resolver.ts` — `isLegacyCmykColor`에 `!Array.isArray(entry)` 추가, `hasValidCmyk`에 `isValidCmykByte` (`0–255`) 및 `!Array.isArray` 추가, `sanitizeSwatchForSerialization` 레거시/Base CMYK `0–255` 범위 위반 시 `RangeError` 차단.
* `src/engine/color-resolver.test.ts`: 배열형 레거시 CMYK 및 범위 밖 CMYK(`-1`, `256`, `300`) 회귀 테스트 추가.
* 검증 결과: `tsc --noEmit` PASS, **131/131 files (1474/1474 tests) PASS**.

---

## Patch 24 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 24는 `publix` 메인 저장소(`@publix/core`, `@publix/imaging`, `@publix/pdf-renderer`) 및 `docs/plan` 대상이며, `packages/layout-element` 서브모듈(`40debcb`)은 미수정.
* **후속 동기화 필요(블로커 보고)**: `@publix/core`의 `P24-T06`(`BaseColorSwatch` `colorModel` 판별 유니온) 변경으로 인해 `packages/layout-element/src/types/style/color.type.ts` 동기화 및 `dist/` 리빌드가 선행되어야 `@publix/pdf-renderer`(5건)·`@publix/layout-editor`(21건) 타입 불일치가 해소됨. (빌드 승인 전 미수행.)

---

## Patch 24.1 검증/패치 로그 (2026-12-30)

* `P24.1-T07`:
  * `src/types/style/color.type.ts`: `BaseColorSwatch`를 `@publix/core`와 동일한 `colorModel` 판별 유니온으로 동기화.
  * `src/engine/color-references.ts` (`decomposeProcessSwatch`): `if (swatch.cmyk === undefined) return [];` 가드 추가.
  * `src/engine/color-resolver.ts` (`sanitizeSwatchForSerialization`): `if (validCmyk && entry.cmyk !== undefined)` 가드 추가.
* 검증 결과: `tsc --noEmit` **PASS**, `build` (`dist stamp` 갱신) **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 25 검증/패치 로그 (2026-12-30)

* `P25-T12`:
  * `src/engine/color-resolver.ts` (`sanitizeSwatchForSerialization`): `bookRef.bookId`/`bookName`/`code` 빈·공백 문자열 거부 및 `acbVersion` 정수 `>=1` 검증 동기화.
  * `src/engine/color-resolver.ts` (`ColorResolver.isSpot`): 앞뒤 공백/금지키 차단 및 `tint.parentName` 공백/`default`/금지키 차단 동기화(`_assertReadyName`의 `name === 'default'` 예외 계약 유지).
* 검증 결과: `tsc --noEmit` **PASS**, `build` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**.

---

## Patch 25.1 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 25.1(`P25.1-T01` ~ `P25.1-T05`)은 JSDoc 정렬 및 `spot-color-space.ts` 방어 엣지 마감으로 런타임 동작 변화가 없어 `packages/layout-element` (`7310b87`) 수정·리빌드 불필요.

---

## Patch 26 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 26(`WU-P26-01` ~ `WU-P26-12`)은 `publix` 메인 저장소의 `@publix/core`, `@publix/imaging`, `docs/plan`에만 한정되므로 `packages/layout-element` (`7310b87`) 수정·리빌드 불필요.
* 교차 패키지 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **9/9 PASS**.

---

## Patch 26.2 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 26.2(`WU-P26.2-01` ~ `WU-P26.2-06`)는 `publix` 메인 저장소의 `@publix/core`, `@publix/imaging`, `docs/plan`에만 한정되므로 `packages/layout-element` (`7310b87`) 수정·리빌드 불필요.
* 교차 패키지 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **9/9 PASS**.

---

## Patch 26.3 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 26.3(`WU-P26.3-01` ~ `WU-P26.3-03`)은 `@publix/imaging` 및 `docs/plan`에만 한정되므로 `packages/layout-element` (`7310b87`) 수정·리빌드 불필요.
* 교차 패키지 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **9/9 PASS**.

---

## Patch 27 검증/패치 로그 — SSOT 패리티 동기화 (F-01, F-02, F-07, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `normalizeSpotColorantName`을 내부 UTF-8 127바이트 한도 + 단독 UTF-16 서로게이트 거부로 동기화; `sanitizeSwatchForSerialization`의 `tint.parentName`/`mixed-ink.groupId`/`base.spotName`에 `isValidIdentifierString` 검증 추가.
  * `src/engine/color-resolver.test.ts`: 한글 15/42/43자 및 단독/정상 서로게이트 경계값 테스트 갱신.
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티 **9/9 PASS**.

---

## Patch 28 검증/패치 로그 — SSOT 패리티 동기화 (F-01, F-02, F-04, F-06, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `isPlainObjectRecord`(`Object.prototype || null`) 도입 및 `isLegacyCmykColor`/`sanitizeSwatchForSerialization`/`pickAllowedPlainObject`/`hasValidCmyk`/`mixed-ink` `comp` 적용; `mixed-ink` `components` 1–16 및 `comp.name` `isValidIdentifierString` 검증 동기화.
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티(`P28-T13` 포함) **9/9 PASS**.

---

## Patch 29 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 29(`WU-P29-01` ~ `WU-P29-11`)는 `publix` 메인 저장소(`@publix/core`, `@publix/imaging`, `@publix/pdf-renderer`)에만 한정되므로 `packages/layout-element` (`9ff187e`) 수정·리빌드 불필요.
* 교차 패키지 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **9/9 PASS**.

---

## Patch 30 검증/패치 로그 — SSOT 패리티 동기화 (WU-P30-05, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `hasOnlyAllowedLegacyKeys`, `isValidBookRefText`, `base.spotName` 검증(`[Registration]` `'All'` 예외 허용), `sanitizeSwatchForSerialization` 단일 패스 스냅샷(getter TOCTOU 방지), `-0` → `+0` 정규화 동기화 및 미사용 `ALLOWED_TINT_SWATCH_KEYS`/`ALLOWED_MIXED_INK_SWATCH_KEYS`/`ALLOWED_MIXED_INK_COMPONENT_KEYS` 제거.
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티(`P30-T14`~`P30-T15` 포함) **10/10 PASS**.

---

## Patch 31 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 31(`WU-P31-01` ~ `WU-P31-16`)은 `publix` 메인 저장소(`@publix/core`, `@publix/imaging`, `@publix/pdf-renderer`)에만 한정되므로 `packages/layout-element` (`5e327da`) 수정·리빌드 불필요.
* `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **10/10 PASS**.

---

## Patch 32 검증/패치 로그 (2026-12-30)

* **서브모듈 상태**: Patch 32(`WU-P32-01` ~ `WU-P32-11`)는 `publix` 메인 저장소(`@publix/core`, `@publix/imaging`)에만 한정되므로 `packages/layout-element` (`5e327da`) 수정·리빌드 불필요.
* `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`packages/core/src/lib/cross-package-ssot-parity.test.ts`) **10/10 PASS**.

---

## Patch 33 검증/패치 로그 — 서브모듈 SSOT 패리티 동기화 (H-02, M-01(sub), M-04, L-05, L-06, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `isValidBookRefText`/`isValidIdentifierString` lone surrogate·`'default'` 차단, `hasOnlyAllowedLegacyKeys` 스냅샷 인자 및 non-enumerable `kind` 처리, `sanitizeSwatchForSerialization` base `{ kind: rawKind }` 시드, `normalizeSwatchEntry` 검증·`-0` 정규화 패리티 동기화.
  * `src/types/style/color.type.ts`: `PDF_PROCESS_COLORANT_ORDER`, `PDF_NAME_DELIMITER_BYTES`, `FORBIDDEN_ALIAS_TARGETS` 추가 export.
  * `src/engine/color-conversion.ts`: `labD50ToSrgb`/`applyTintToRgb`/`blendSubtractiveInksToRgb` `null`/비배열 `RangeError` 가드 동기화.
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티(`P33-T10`~`P33-T11` 포함) **11/11 PASS**.

---

## Patch 34 검증/패치 로그 — 단일 스냅샷 `normalizeSwatchEntry` · JSDoc 정정 (WU-P34-03, WU-P34-04, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `normalizeSwatchEntry` 단일 스냅샷(`kind` 및 `c/m/y/k` 1회 읽기)으로 `@publix/core`와 SSOT 동기화.
  * `src/engine/color-conversion.ts`: `applyTintToRgb`, `blendSubtractiveInksToRgb`의 `@throws` JSDoc을 `RangeError` 계약에 맞게 정정(런타임 무변경).
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티(`P34-T04`~`P34-T05` 포함) **13/13 PASS**.

---

## Patch 35 검증/패치 로그 — `spotName: null` · NFC 병합 · 비던짐 래퍼 · `opacityToHex` (WU-P35-01~04, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `resolveEffectiveSpotName`(7개 지점 `spotName: null` 폴백 제거), `normalizeSpotPlateKey`(NFC 병합 키 2곳), `tryNormalizeSwatchEntry`(`isValidMixedInkSpotComponent`·`_resolveEntry` `RangeError` 비던짐 복원).
  * `src/engine/color-conversion.ts`: `opacityToHex` 비유한 입력 `'00'` 가드.
* **검증 결과**: `tsc --noEmit` **PASS**, `vitest run` **131/131 files (1474/1474 tests) PASS**, `@publix/core` 교차 패리티(`P35-T01`~`P35-T04` 포함) **14/14 PASS**.

---

## Patch 36 검증/패치 로그 — MixedInk 타입/plain 가드 · `hasValidLab` · `[None]` tint 체인 · JSDoc 동기화 (WU-P36-04~08, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`:
    * `WU-P36-04` (`H-02`): `_collectMergedMixedInkComponents`에 `comp.type !== "spot" || typeof comp.name !== "string"` 가드 추가.
    * `WU-P36-05` (`H-03`): `hasValidLab` 도입(`l ∈ [0,100], a/b ∈ [-128,127]`, 유한수) 및 `buildAlternateSpec`·`_resolveBaseRgb`의 명시 키 복사 정규화.
    * `WU-P36-06` (`M-02`): `_resolvesToNone` 헬퍼 추가로 `getCSSColor`에서 `[None]` 참조 tint 체인 `'transparent'` 반환(순환 방어 포함, JSDoc 유지).
    * `WU-P36-07` (`M-03`): mixed-ink 컴포넌트 검사 3개 지점을 `isPlainObjectRecord(comp)`로 통일.
  * `src/engine/color-conversion.ts`:
    * `WU-P36-08` (`L-02`): `labD50ToSrgb` `@throws {RangeError}` JSDoc 동기화.
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`P36-T04`~`P36-T07` 포함) **15/15 PASS**.

---

## Patch 37 검증/패치 로그 — `document-normalize` SSOT 통합 · 빈 `mixed-ink` 투명도 · 공개 경계 가드 (WU-P37-02~07, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `isPlainObjectRecord`·`normalizeSpotPlateKey` export, `_resolvesToNone`에 빈/무효 `mixed-ink` 판정 추가(`P37-T05`), `isSpot` 비문자열 가드(`P37-T06`).
  * `src/engine/document-normalize.ts`: `normalizeSpotPlateKey`(NFC)·`isPlainObjectRecord` 재사용(`P37-T02`), `MIXED_INK_RAMP_EPSILON = 1e-9`·`MAX_MIXED_INK_GROUP_COMBINATIONS = 4096`·헤더 공백/금지키 차단(`P37-T03`), `normalizeInkManager` 키/`aliasTo` 위생 강화(프로세스 잉크 `aliasTo` 허용 유지, `P37-T04`).
  * `src/engine/color-conversion.ts`: `hexToRgb` 비문자열 가드(`P37-T06`), `rgbToHex` 클램프·반올림·`-0`/`NaN`/`Infinity`·비객체 방어(`P37-T07`).
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`P37-T02`~`P37-T07` 포함) **16/16 PASS**.

---

## Patch 38 검증/패치 로그 — SSOT 헬퍼 노출 · `document-normalize` 가드 · `color-references` 비예외화/정리 (WU-P38-02~06, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/color-resolver.ts`: `isValidIdentifierString`, `isReservedSpotColorantName`, `tryNormalizeSwatchEntry` export.
  * `src/engine/document-normalize.ts`: `normalizeInkManager` `isPlainObjectRecord` 가드(`inks: null` 크래시 방지, `P38-T01`), `ink.name` 잘못된 `normalizeSpotColorantName` 체크 제거(`P38-T04`), `id`/`name`/`ink.name` `isValidIdentifierString` 통일(`P38-T07`).
  * `src/engine/color-references.ts`: `isProtectedSwatchName` 대소문자 무시 `isReservedSpotColorantName` 적용(`P38-T06`), `normalizeSwatchEntry` 7곳을 `tryNormalizeSwatchEntry`로 전환(`P38-T02`), `mergeMixedComponents` `(type, NFC plate)` 키 분리 및 무효 spot 성분 필터링(`P38-T05`), `cleanupMixedInkGroupsAfterReplacement` 무조건 실행 및 중복/무효 spot 제거(`P38-T03`).
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`P38-T01`~`P38-T07` 포함) **17/17 PASS**.

---

## Patch 39 검증/패치 로그 — `ink-alias` SSOT 통합 · `book-sync`/`color-references` 방어 · `'default'` 격리 (WU-P39-03~08, 2026-12-30)

* **수정 파일** (서브모듈 `packages/layout-element`, `dist/` 미빌드):
  * `src/engine/ink-alias.ts`: `FORBIDDEN_INK_KEYS`, `isSameInkPlate`, `isValidInkManagerKey`, `isValidInkAliasTargetName` SSOT 정의 및 `breakInkAliasCycles` NFC/대소문자 정규화(`P39-T03`).
  * `src/engine/document-normalize.ts`: `normalizeInkManager`가 `ink-alias.ts` SSOT를 직접 사용(프로세스 원색 키 허용 유지, `FORBIDDEN_INK_KEYS` re-export, 미사용 `normalizeSpotColorantName` import 제거, `P39-T04`).
  * `src/engine/book-sync.ts`: `omitUndefinedFields`·`buildValidColorNames`·`assertNoColorSwatchCycle`·`planInkManager`에 `isPlainObjectRecord`·`tryNormalizeSwatchEntry`·`ink-alias.ts` SSOT 전면 적용(`P39-T05`).
  * `src/engine/color-references.ts`: `isInvalidAliasTarget` SSOT 강화, `inkManager.inks`/`mixedInkGroups`/`mixed-ink.components` 오염 값 방어, `rename`/`replace`/`merge` 대상명 `'default'`·`FORBIDDEN_INK_KEYS` 차단(`P39-T06`).
  * `src/engine/color-resolver.ts`: `has()`/`keys()`에서 `'default'` 및 `FORBIDDEN_SWATCH_KEYS` 격리(`P39-T07`).
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`P39-T03`~`P39-T07` 포함) **18/18 PASS**.

---

## Patch 40 검증/패치 로그 — 각주 외곽선 페인트 상속 및 `mixedInkGroups`/`aliasTo`/예약 키 SSOT 마감 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `0f41bc3`
* **수정 내용**:
  * `WU-P40-08` (`LAYOUT-01`, Medium): `packages/layout-element/src/engine/paragraph-print.ts` — `buildFootnotePrintParts`에서 `outlineColor` 생략 시 채움 `chTint`(명시적 `outlineColorTint`가 없을 때) 및 `chOverprint`(`chOlOverprint === undefined`일 때)를 상속하도록 `inheritsFillForOutline` 로직 추가.
  * `WU-P40-09` (`CORE-01`, Low): `packages/layout-element/src/engine/document-normalize.ts` — `normalizeMixedInkGroups`의 `seenInkKeys`를 `${ink.type}:${ink.name}`에서 `ink.name`으로 통일해 process/spot 간 중복 잉크명 제거 (`P40-T09`).
  * `WU-P40-10` (`CORE-02`, Low): `packages/layout-element/src/engine/book-sync.ts` (`buildValidColorNames`), `color-references.ts` (`isInvalidAliasTarget`) — `PDF_PROCESS_COLORANT_NAMES`(`Cyan`, `Magenta`, `Yellow`, `Black`)는 허용하되 사용자 정의 `colorType: 'process'` 스와치를 `aliasTo` 대상에서 거부 (`P40-T10`).
  * `WU-P40-11` (`CORE-03`, Low): `packages/layout-element/src/engine/book-sync.ts` — `planMixedInkGroups`의 비배열/`null`/비객체 항목 방어 가드 추가 (`P40-T11`).
  * `WU-P40-12` (`CORE-04`, `CORE-05`, Low): `document-normalize.ts` (`normalizeColorSet`), `color-references.ts` (`visitDocumentColorSlots`, `findUnusedSwatches`), `color-resolver.ts` (`ColorResolver.rawEntry`) — `'default'`, 금지 키, 비유효 식별자 차단 통일 (`P40-T12`).
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`P40-T09`~`P40-T12` 포함) **19/19 PASS**.

---

## Patch 41 검증/패치 로그 — `isValidCustomSpotAliasSwatch` SSOT · 외부 별색 폴백 · `isValidInkManagerKey` · `normalizeColorSet` · `paragraph-print` 정리 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `48f607a`
* **수정 내용**:
  * `WU-P41-06` (`BOOK-A1`, `REF-A1`, Medium/Low): `src/engine/ink-alias.ts` `isValidCustomSpotAliasSwatch` 공용 SSOT 추가(`systemRole === undefined` 및 `normalizeSpotColorantName` 포함). `src/engine/book-sync.ts` `planInkManager`에 `definedColors` 전달해 문서 `colors`에 명시된 process/tint/mixed-ink/손상 키는 외부 별색 폴백에서 제외하고, `src/engine/color-references.ts` `isInvalidAliasTarget`도 동일 헬퍼로 통합.
  * `WU-P41-07` (`INK-A1`, Low): `src/engine/ink-alias.ts` `isValidInkManagerKey`에 제어문자(`\x00-\x1f\x7f`), `#`, UTF-8 127B 상한 가드 추가(`P38-T04` 슬래시 키 `"Brand/Red"` 유지).
  * `WU-P41-08` (`NORM-A1`, Low): `src/engine/document-normalize.ts` `normalizeColorSet`을 `isPlainObjectRecord(raw)` 및 `isPlainObjectRecord(entry)`로 강화.
  * `WU-P41-09` (`LAYOUT-A1`, Low): `src/engine/paragraph-print.ts` — 도달 불가 `inheritsFillForOutline` 분기 제거. (**정정**: 패치 40 `LAYOUT-01`에서 추가한 분기는 `resolveTextRunPaint(..., "outline", ...)`가 이미 fill color/tint/overprint를 상속 반환하므로 dead code였음을 정직하게 기록.)
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`BOOK-A1`, `REF-A1`, `INK-A1`, `NORM-A1` 포함) **20/20 PASS**.

---

## Patch 42 검증/패치 로그 — 드리프트·Alias 키·`color-references`·`normalizeInkManager` 및 DOM 색상/투명 정합성 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `dbc360c`
* **수정 내용**:
  * `WU-P42-01` (`LAYOUT-B1`, High): `src/engine/book-sync.ts` `planDocumentSyncEvents`에 `colorsOutcome.next` 5번째 인자 전달(`detectBookSyncDrift`와 `synchronizeBookDocument` 대칭).
  * `WU-P42-02` (`LAYOUT-B2`, Medium): `src/engine/ink-alias.ts` `isValidCustomSpotAliasSwatch` 초입에 `if (!isValidInkManagerKey(name)) return false;` 추가(`P38-T04` 슬래시 키 유지).
  * `WU-P42-03` (`LAYOUT-B3`, `LAYOUT-B5`, Medium/Low): `src/engine/color-references.ts` `isNonSpotInkTarget`에 `isPlainObjectRecord(doc.colors)` 및 `normalized.systemRole !== undefined` 검사 추가, `doc.colors` 순회부에 `isPlainObjectRecord(entry)` 가드 통일.
  * `WU-P42-04` (`LAYOUT-B4`, Medium): `src/engine/document-normalize.ts` `normalizeInkManager`에 `normalizedColors` 전달해 문서 `colors` 명시 비별색 타깃 `aliasTo` 제거(외부 배치 별색 보존).
  * `WU-P42-05` (`LAYOUT-B6`, Medium): `src/components/layout/text-frame.element.ts` — 상위 `textStyle.color` 지정 시 하위 `foldedInherit` `colorTint`/`colorOverprint` 상속 차단.
  * `WU-P42-06` (`LAYOUT-B7`, Low): `src/components/layout/frame.element.ts` `data` setter — 색상·틴트·오버프린트 조건부 갱신 계약 일치.
  * `WU-P42-07` (`LAYOUT-B8`, Low): `src/components/layout/frame.element.ts`, `src/components/layout/td.element.ts` — `'transparent'` 반환 시 opacity hex 결합 방지 및 타원 배경 판정 통일.
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`LAYOUT-B1`~`B5` 포함) **21/21 PASS**.

---

## Patch 43 검증/패치 로그 — `isValidIdentifierString` 제어문자 가드 SSOT 동기화 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `badceb3`
* **수정 내용**:
  * `WU-P43-03` (`CORE-01` SSOT 미러, Low): `src/engine/color-resolver.ts` — `hasControlChar` 선언을 `isValidIdentifierString` 위로 이동(TDZ 방지)하고 `!hasControlChar(value)`를 추가해 `@publix/core`와 1:1 동기화.
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`cross-package-ssot-parity.test.ts`) **21/21 PASS**.

---

## Patch 44 검증/패치 로그 — `ColorResolver` 채널 상한·캐시 격리·`init` 가드·Lab 폴백 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `11b40e1`
* **수정 내용**:
  * `WU-P44-04` (`CORE-LE-01`, Medium): `src/engine/color-resolver.ts` — `_collectMergedMixedInkComponents`/`_resolveMixedInkPrintSpec` 병합 후 `MAX_DEVICEN_CHANNELS(16)` 상한 적용.
  * `WU-P44-05` (`CORE-LE-02`, Medium): `src/engine/color-resolver.ts` — `getSwatch()` 반환 깊은 복제로 `_normalizedCache` 오염 차단.
  * `WU-P44-06` (`CORE-LE-03`, `CORE-LE-04`, Low): `init(colorSet)` 비-plain 객체 `{}` 폴백 및 `_resolveBaseRgb` 무효 Lab 별색 K100/`cmyk` 폴백 통일.
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`cross-package-ssot-parity.test.ts`) **22/22 PASS**.

---

## Patch 45 검증/패치 로그 — `ColorResolver` 금지/비문자열 키 가드, 안전 클론, 16채널 `isSpot`, O(N) 병합, 레거시 CMYK 범위 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `a456861`
* **수정 내용**:
  * `WU-P45-01` (`CORE-LE-01`, `CORE-LE-04`): `src/engine/color-resolver.ts` `_resolveEntry`·`has`·`rawEntry`에 `typeof name !== "string"` 및 `FORBIDDEN_SWATCH_KEYS` 가드 일원화.
  * `WU-P45-02` (`CORE-LE-02`): `_snapshotNormalizedSwatch` 안전 클론 도입(`getSwatch` 오염·크래시 차단).
  * `WU-P45-03` (`CORE-LE-03`): `isSpot`에서 `_collectMergedMixedInkComponents` 재사용으로 16채널 상한 정합.
  * `WU-P45-04` (`CORE-LE-05`): `_resolveMixedInkPrintSpec` O(N) `Map` 전환 및 `_resolveEntry` 단일 스냅샷 캐싱.
  * `WU-P45-05` (`CORE-01`): `isLegacyCmykColor`에 `isValidCmykByte`(`0..255`) 적용.
* **검증 결과**: `packages/layout-element` `tsc --noEmit` **PASS**, `@publix/core` 교차 패리티(`cross-package-ssot-parity.test.ts`) **23/23 PASS**.

---

## Patch 49 검증/패치 로그 — Phase 2 (`layout-element`) 30건 결함 근본 해소 및 `SPOT_COLOR_02` 동결(Freeze) 준비 (2026-12-30)

* **기준**: 서브모듈 `packages/layout-element` `5afb4b9` (`dist/` 미빌드 — 사용자 명시 승인 전 수행 금지)
* **작업 단위 (`WU-P49-01` ~ `WU-P49-15`)**:
  * **축 1 (색상·스펙 SSOT)**:
    * `WU-P49-01` (`L-02`): `src/types/style/color.type.ts` `PDF_PROCESS_COLORANT_ORDER` `as const` 튜플화 및 `MAX_PDF_NAME_BYTES`, `FORBIDDEN_SWATCH_KEYS` export 단일화; `color-resolver.ts`, `ink-alias.ts` 재사용(`FORBIDDEN_INK_KEYS` 별칭 유지).
    * `WU-P49-02` (`H-01`, `H-02`): `color-resolver.ts` `sanitizeSwatchForSerialization`에 `mixed-ink` 5종(단일 `componentCount`, `hasOwnProperty` 희소 검사, 중복 성분명, 표준 process명, 시스템 스와치 spot 차단, spot 최소 1개) 및 `base` `systemRole` 2종(`registration`→`spot`+`'All'`, `none/paper/black`→`process`) 불변식 1:1 동기화.
    * `WU-P49-03` (`M-02`, `L-01`, `L-03`): `_snapshotNormalizedSwatch` `tint.description` 보존, `hasOnlyAllowedLegacyKeys` 비열거형 own key/`extra` 차단, `ColorResolver.get()` / `types.ts` JSDoc에 SC-D4(간이 Lab→CMYK 폴백 금지) 계약 명문화 및 테스트 고정.
  * **축 2 (7층 스타일 결합 병합 & DOM/Canvas/Print 패리티)**:
    * `WU-P49-04` (`H-06`): `src/engine/text-color-inheritance.ts` `mergeCoupledTextColorLayer` 공용 헬퍼 도입(`delete` 기반 제거) 및 `style-resolver.ts`(6곳)·`edit/core/paragraph-style.ts` 통합.
    * `WU-P49-05` (`H-07`, `M-06`): `resolveFootnoteEffectiveStylesFromBase`를 `resolveNamedStyle(..., "paragraph")` + `mergeCoupledTextColorLayer`로 통일; `text-frame-engine.ts` `getEffectiveStyleAt` 결합 병합 통일.
    * `WU-P49-06` (`H-08`, `M-07`): `src/utils/note-band-dom.ts` 각주 글리프 페인트 해석(`resolveTextRunPaint`) 및 외곽선(`webkitTextStroke` + `data-overprint`) 렌더링 추가.
    * `WU-P49-07` (`M-08`, `L-12`): `column.element.ts` 본문 외곽선 색 상속 시 인라인 `color`/`colorTint`/`colorOverprint` 갱신 반영, `text-frame-engine.ts`·`column.element.ts` 빈/`[None]` `outlineColorName` CSS 가드.
    * `WU-P49-08` (`L-09`, `L-10`, `L-13`, `L-14`): `note-band-dom.ts` 빈 구분선/장식선 색 상속, `note-text-controller.ts` 캐럿 `colorTint` 반영, `ResolvedLineStyle` / `resolveLineStyle`에 `strokeTint`/`strokeOverprint` 추가. *(보정: `paragraph-canvas.ts`/`canvas.element.ts` 빈 `colorName` 상속 및 `#000000` 하드코딩 제거는 Patch 50 `WU-P50-08`에서 완료)*
  * **축 3 (`color-references.ts` DAG SSOT)**:
    * `WU-P49-09` (`M-01`): `assertValidMutationTargetName` 도입 및 `rename`/`replace`/`merge` 통합.
    * `WU-P49-10` (`H-03`, `H-04`, `H-05`): `assertReplacementTargetSafe` 사전 자기 의존/종속 MixedInk 차단, `cleanupTintsAfterReplacement` 사후 Tint 평탄화/제거, `mergeColorsInDocumentData` 결정론적 Base 우선 선정.
    * `WU-P49-11` (`L-04`, `L-05`, `L-06`, `L-07`): `placedSpotInks` NFC 매칭, `countSwatchReferences` 외부 배치 별색 포함, `findUnusedSwatches` `includeInkManager=false`, `remappedEntries` 코드유닛 오름차순 정렬.
  * **축 4 (`book-sync.ts`)**:
    * `WU-P49-12` (`M-03`, `M-04`, `M-05`): `planInkManager` 신규 빈 객체 팬텀 드리프트 차단, `planColors` spot→process 강등 시 종속 `mixed-ink` 분해·정리 및 `planMixedInkGroups` `isPlainObjectRecord` 안전 필터링, `synchronizeBookDocument`/`detectBookSyncDrift` JSDoc `@throws {Error}` 정정, `synchronizeBook` 내 로컬 `document` → `nextDoc` 이름 정리.
  * **축 5 (방어·정적 감시·계약 행렬)**:
    * `WU-P49-13` (`L-08`, `L-11`): `image-engine.ts` `colorRegistry.ready !== false && typeof getPrintColorSpec === "function"` 가드; `scripts/verify-engine-dom-free.mjs` bare `window`/`document` 탐지 보강(`window?:` 타입 속성 제외).
    * `WU-P49-14`: `color-resolver.test.ts`, `text-color-inheritance.test.ts`, `color-references.test.ts`, `book-sync.test.ts`에 Patch 49 계약 행렬 테스트 추가; `packages/core/src/lib/cross-package-ssot-parity.test.ts`의 `RegFake` 픽스처에 `spotName: 'All'` 정합 반영.
* **검증 결과 (정직한 기록)**:
  * `packages/layout-element` `tsc --noEmit`: **PASS (0 errors)**
  * `node scripts/verify-engine-dom-free.mjs`: **PASS (오탐 0건)**
  * `@publix/core` `cross-package-ssot-parity.test.ts`: **PASS (23/23 tests)**
  * Patch 49 신규 계약 행렬 테스트(`-t "P49|WU-P49"`): **PASS (4/4 files, 4/4 tests)**
  * `text-color-inheritance.test.ts`, `long-doc-byte-identity.test.ts`, `canvas.element.test.ts`, `spot-color-engine.test.ts`, `spot-color-dom.test.ts`, `book-sync-drift.test.ts`: **PASS**
  * **기존(pre-existing) 구 기대값 불일치 (Patch 49 미변경 영역)**:
    * `color-resolver.test.ts` 5건: Patch 37 이후 빈 `mixed-ink`가 `'transparent'`를 반환하나 Patch 8 테스트가 `'#FFFFFF'`를 기대함.
    * `book-sync.test.ts` 4건 / `color-references.test.ts` 1건: Patch 40/42 이후 비별색(`SpotB` legacy / `ProcessBlue` / 예약어 `All`)이 `aliasTo`에서 제거되나 구 테스트가 보존을 기대함.
  * `scripts/verify-canvas-parity.mjs`: 샌드박스 환경에서 Chromium `chrome_crashpad_handler` 실행 불가로 **미검증(환경 제약)**.

### 위협 모델(Threat Model) 및 비대상(Non-Goals)

* **검증 대상 (In-Scope)**: 외부 문서 JSON 역직렬화·스와치/DAG 변이·7층 스타일 결합 병합·DOM/Canvas/Print 페인트 패리티·북 동기화 드리프트/사이클 방어.
* **비대상 (Non-Goals)**: 신뢰된 동일 프로세스 내 `Array.prototype`/`Object.prototype` 글로벌 오염, 의도적 악성 `Proxy` 트랩, 멀티스레드 `SharedArrayBuffer` 동시 변조에 대한 추가 방어.

---

## Patch 50 검증/패치 로그 — 재검증 결함·신규 회귀 `R-01` 근본 해소 및 계약 행렬 A–E 완결 (2026-12-31)

* **기준**: 메인 `e954f8a5` / 서브모듈 `packages/layout-element` `156c65f` (`dist/` 미빌드)
* **작업 단위 (`WU-P50-01` ~ `WU-P50-12`)**:
  * **축 1 (`color-references.ts`)**:
    * `WU-P50-01` (`M-01`, `R-02`): `assertValidMutationSourceName` 추가(`rename`/`replace`/`merge` 비문자열·비배열 `Error` 차단, 레거시 공백 포함 이름 마이그레이션 보존), `countSwatchReferences` 비문자열/금지 키 `0` 반환.
    * `WU-P50-02` (`R-01`, `H-03`, `H-04`): 전이적(DFS, cycle-safe) 조상 검사 `dependsTransitivelyOnAny` 도입 및 `assertReplacementTargetSafe`·`mergeColorsInDocumentData` `pickPriority` 통합 → 2-hop(`SpotA ← TintA ← TintB`) 자기 순환 회귀 근본 차단.
    * `WU-P50-03` (`R-03`, `R-04`): `cleanupTintsAfterReplacement` 평탄화 `composedTint` `clampTintPercent` 클램핑 및 `tintKey === targetName` 가드, `mergeColorsInDocumentData` 키 기반(`key === selectedSourceName`) 삽입.
  * **축 2 (`book-sync.ts`)**:
    * `WU-P50-04` (`M-04`): `planMixedInkGroups` 조기 반환 제거(`source.mixedInkGroups` 부재 시에도 `target` 정리, 무변경 시 `target` 참조 보존 및 이벤트 0건).
    * `WU-P50-05` (`M-03`): `planInkManager`에서 `target !== undefined`이고 정제 후 빈 `{}`인 경우 `next: undefined` 수렴.
    * `WU-P50-06` (`M-05`): `synchronizeBook` JSDoc `@throws {Error}` 정정.
  * **축 3 (상속/DOM/Canvas/정적 감시)**:
    * `WU-P50-07` (`H-06` 엣지): `text-color-inheritance.ts` `mergeCoupledTextColorLayer` — `override.color` 변경 시 `base`/`override` 모두에 명시 `*Color`가 없는 보조 채널(`outline`/`underline`/`breakline`)의 하위 tint/overprint 함께 초기화(명시 `*Color` 존재 시 보존).
    * `WU-P50-08` (`L-10`): `paragraph-canvas.ts`에서 빈 `colorName` 장식선·각주 구분선을 `resolveTextRunPaint`로 사전 해석, `canvas.element.ts` `#000000` 하드코딩을 `colorRegistry.getCSSColor(SYSTEM_SWATCH_BLACK, ...)`로 교체.
    * `WU-P50-09` (`H-08`, `M-07`, `L-09`, `M-08`): `text-frame.element.ts`/`table.element.ts` `fallbackInheritStyle` 전달, `note-band-dom.ts` 빈 `rule`/`deco` `overprint` 및 `fallbackInheritStyle?.outline` 상속, `column.element.ts` `outlineColor?.trim()` 공백 가드.
    * `WU-P50-10` (`L-08`): `scripts/verify-engine-dom-free.mjs` 정규식 `/(?<![.\w$])(?:window|document)(?!\s*\?:|\s*:|\w|\$)/` 보강(5/5 단위 검증 통과: `window?:`·`{ document: }` 허용, `window ?`·`window?.`·bare `document` 차단).
  * **축 4 (계약 행렬 A–E & 검증 게이트)**:
    * `WU-P50-11`: `color-resolver.test.ts`(A-01/A-09), `cross-package-ssot-parity.test.ts`(A-10), `color-references.test.ts`(B-01/B-05/B-09/B-10), `text-color-inheritance.test.ts`(C-03), `book-sync.test.ts`(D-01~D-04), `image-engine.test.ts`(E-01), `note-band-dom.test.ts`(E-02), `line-geometry.test.ts`(E-05) 전수 추가.
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (오탐 0건, 미탐 0건)**
  * `packages/layout-element` `tsc --noEmit`: **PASS (0 errors)**
  * `packages/layout-element` `vitest run -t "P50 matrix|P49|WU-P49"`: **PASS (17/17 tests)**
  * `packages/layout-element` 영향 테스트 8개 파일(`image-engine`, `line-geometry`, `long-doc-byte-identity`, `book-sync-drift`, `text-color-inheritance`, `note-band-dom`, `canvas.element`, `spot-color-dom`): **PASS (8/8 files, 59/59 tests)**
  * `@publix/core` `cross-package-ssot-parity.test.ts`: **PASS (24/24 tests)**
  * **기존(pre-existing) 구 기대값 불일치 (Patch 50 미변경 영역)**: `color-resolver.test.ts` 5건(`'#FFFFFF'` vs Patch 37 `'transparent'`), `book-sync.test.ts` 4건 및 `color-references.test.ts` 1건(Patch 40/42 비별색/예약어 `aliasTo` 제거).
  * `packages/layout-element/dist/`: **미변경(미빌드 확인)**.

---

## Patch 50 후속 검증/패치 로그 — Low 엣지 케이스 4건 근본 해소 및 계약 행렬 테스트 보강 (2026-12-31)

* **기준**: 메인 `83b29cf8` / 서브모듈 `packages/layout-element` `7cf0f65` (`dist/` 미빌드, 미커밋 작업트리)
* **프로덕션 수정 (4건)**:
  * `src/engine/color-references.ts`: `cleanupTintsAfterReplacement`를 고정점(`do { ... } while (passDegenerateKeys.size > 0)`) 루프로 전환해 다중 홉 Case C 체인(`SpotA ← TintA ← TintX`)이 `replace("SpotA", "[Paper]")` 후에도 잔여 댕글링/퇴화 없이 수렴하도록 근본 수정.
  * `src/engine/book-sync.ts`: `planMixedInkGroups`에 `eventByKey` `Map` + `recordEvent`를 도입해 무효 `source` 그룹이 1차 병합·2차 정리 루프를 모두 거칠 때 `mixedInkGroup:${id}` 이벤트가 중복 기록되지 않도록 수정(`unchanged` → `updated`, `added` 유지).
  * `src/utils/note-band-dom.ts`: `colorName === "[None]"`일 때 `data-overprint="true"` 속성이 부여되지 않도록 각주 룰/장식/본문 채움·외곽선 분기에 가드 추가.
  * `src/engine/paragraph-canvas.ts`: 빈 `deco.colorName`이 단락 기본 페인트를 상속할 때 불필요한 기본값 `colorTint: 100` 방출을 생략(`defaultMainPaint.tint !== 100`일 때만 명시).
* **테스트 행렬 보강 및 수정**:
  * **행렬 A**: `color-resolver.test.ts` (`A-01`, `A-09` 단언 보강)
  * **행렬 B**: `color-references.test.ts` (`B-01` non-`TypeError` 단언, `B-09` 2-hop 병합 및 다중 홉 Case C 고정점 검증, `B-10` `NaN` tint 및 3-키 픽스처 검증)
  * **행렬 C**: `text-color-inheritance.test.ts` (`C-02` 4채널 독립 초기화, `C-05` `resolveBlockTextStylePatch`/`resolveRunCharacterStyle`/`extractStyleOverridePayload` 추가 및 `offset`/`selection` 시그니처 정합) — *`C-04`(`TextFrameEngine.getEffectiveStyleAt` 인라인 색상 덮어쓰기)는 이번 변경 미포함*
  * **행렬 D**: `book-sync.test.ts` (`D-05` 무효 `source` 그룹 중복 이벤트 방지 검증)
  * **행렬 E**: `canvas.element.test.ts` (`E-03`), `spot-color-dom.test.ts` (`E-04`), `note-band-dom.test.ts` (`[None]` overprint 가드)
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `pnpm --dir packages/layout-element exec vitest run` (영향 8개 파일: `line-geometry`, `image-engine`, `text-color-inheritance`, `book-sync-drift`, `long-doc-byte-identity`, `canvas.element`, `note-band-dom`, `spot-color-dom`): **PASS (8/8 files, 62/62 tests)**
  * `pnpm --dir packages/layout-element exec vitest run color-resolver.test.ts color-references.test.ts book-sync.test.ts -t "P50 matrix|P49"`: **PASS (3/3 files, 13/13 tests)**
  * `packages/layout-element/dist/`: **미변경(미빌드 확인)**.
  * 수정 파일: 총 11개 (`423 insertions(+), 87 deletions(-)`), 커밋/푸시 미수행.

---

## Patch 51 검증/패치 로그 — 3단계 전수조사 확정 32건 근본 해소 + 공개 함수 공통 계약 테스트 행렬 (2026-12-31)

* **기준**: 메인 `ee10af8f` / 서브모듈 `packages/layout-element` `06f08ed` (`dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P51-01` ~ `WU-P51-20`)**:
  * **Group A (색상 엔진 · 잉크 별칭 · 레지스트리)**:
    * `WU-P51-01` (`P1A-02` High): `color-resolver.ts` `_resolveProcessSpec`에 `suppressAutoOverprint = false` 추가; 오류 폴백 K100 4경로(순환·미등록·Tint 부모 누락·무효 `spotName`)에 `true` 전달해 자동 오버프린트 오발동 차단(명시 `options.overprint` 및 정상 `[Black]` 유지).
    * `WU-P51-02` (`P1A-01` Medium, `P1A-03` Low): `_collectMergedMixedInkComponents`·`_resolveMixedInkPrintSpec` 진입부 raw `components.length > MAX_DEVICEN_CHANNELS(16)` 가드 추가(`'transparent'` / `{ kind: "none" }` 유지), `isSpot` `mixed-ink` 분기를 `@publix/core` `isSpotSwatch`와 1:1 fail-closed 정합(희소 배열·비객체·비유한 tint·중복 name/spotPlate·무효 process/spot 차단).
    * `WU-P51-03` (`P2A-01` Medium, `P1A-09` Low): `rawEntry`에 `SYSTEM_SWATCH_NAMES` 격리 가드 추가, `color-registry.ts` `colorMap`에 `raw !== null && !Array.isArray(raw)` 가드 추가.
    * `WU-P51-04` (`P1A-04` Low, `P1A-08` Low): `resolveEffectiveSpotName` export 공유(`ink-alias.ts` `spotName: null` 차단), `MAX_DEVICEN_CHANNELS`·`FORBIDDEN_ALIAS_TARGETS` `@/types` SSOT 재사용(`INVALID_ALIAS_TARGETS` 별칭 유지).
    * `WU-P51-05` (`P1A-06` Low): `sanitizeSwatchForSerialization` `mixed-ink` 루프에 `normalizeSpotPlateKey` 중복 별색판 차단 추가. *(사용자 승인 후 `packages/core/src/lib/color-swatch.ts`·`color-swatch-graph.ts` SSOT 통합 및 1:1 패리티 검증 완료 — `2026122802` 로그 참조)*
    * `WU-P51-06` (`P1A-07` Low, `P1A-10` Low): `resolveValidOverprintMode` 헬퍼로 5개 `defaultOverprintMode` 방출 지점 `0 | 1` 정규화 통일, `_resolveSpotBaseAndTint` stale JSDoc 정정.
  * **Group B (참조 DAG · Book Sync · 문서 정규화)**:
    * `WU-P51-07` (`P2A-02` High): `cleanupTintsAfterReplacement`가 `Set<string>` 삭제 키 반환, `expandTintDependents`로 Tint 경유 전이 의존 Mixed Ink까지 `affectedMixed`에 포함(`replace`/`merge` 모두 적용).
    * `WU-P51-08` (`P1C-04` Medium): `planMixedInkGroups`에서 신규 유입 후 Loop 2에서 drop되는 무효 그룹의 `eventByKey.delete(key)`로 영구 팬텀 `added` 드리프트 제거.
    * `WU-P51-09` (`P2A-05` Medium, `P2A-06` Medium): `planColors` `demotedSpotKeys`에 `spot → tint/mixed-ink` 전환 포함, 퇴화 `MixedLocal` 삭제 시 `deletedMixedKeys` 반환 및 `remapDocumentColorNamesInPlace`로 `SYSTEM_SWATCH_BLACK` 치환해 dangling reference 제거.
    * `WU-P51-10` (`P1C-05` Low, `P2A-04` Low): `normalizeDocumentData` `tableStories` 배열 검증을 `cleanDocumentColorDefaults` 이전으로 이동, `pages` `null`/비객체 필터링 및 `clean*`·`visitDocumentColorSlots` 배열/`null` 가드 추가.
    * `WU-P51-11` (`P2A-07` Low, `P2A-09` Low): `renameColorInDocumentData` 후 `mixedInkGroups[].inks` 동일 색판 중복 제거, `stripForbiddenColorKeys` 추출로 `rename`/`replace`/`merge` `from === to` 조기 반환 대칭화.
  * **Group C (렌더링 · 7계층 상속 · 편집 · 선 기하학)**:
    * `WU-P51-12` (`P1B-01` Medium, `P1B-02` Medium): `text-color-inheritance.ts` `resolveInheritedSlotPaint` SSOT 추출 및 `paragraph-canvas.ts`(3곳)·`note-band-dom.ts`(2곳) 통합(빈 `colorName` + 명시 `tint` 보존).
    * `WU-P51-13` (`P1B-03` Medium, `P1B-08` Low): `canvas.element.ts` `_paintCharGlyph`/`_paintChar` 빈 이름 `SYSTEM_SWATCH_BLACK`+`tint` 위임, `utils/css-color.ts` `resolveCssColorName("", tint)` `ColorRegistry` 경유(미초기화 시 `#000000` 폴백).
    * `WU-P51-14` (`P1B-09` Medium): `note-text-controller.ts` IME `insertionColor`에 각주 선언 스타일 및 호스트 프레임 상속 스타일 전달.
    * `WU-P51-15` (`P1C-01` Medium, `P1C-02` Medium): `edit-manager.ts` 비포커스 `extractStyleOverrideForRedefine('paragraph')` 및 `text-edit-controller.ts` `_clearParagraphStyleOverrides` 비선택 블록에 `mergeCoupledTextColorLayer` 적용.
    * `WU-P51-16` (`P2B-03` Medium): `line-geometry.ts` `resolveLineStyle`/`normalizeLineStyle`에 `tint.ts` SSOT(`clampTintPercent`/`normalizeOptionalTint`) 적용 및 `line-geometry.test.ts` `E-05` 비유한 기대값 `0` 교정.
    * `WU-P51-17` (`P1B-04`, `P1B-05`, `P1B-06`, `P1B-07`, `P1B-10`, `P2B-06` Low 6건): `css-color.ts`에 `isVisibleColorOverprint`/`isTextFillOverprintActive` 공용 가드 추가 후 7개 DOM 표면(`column`, `text-frame`, `table`, `frame`, `td`, `image`, `note-band-dom`) 횡적 적용 및 `[None]` 투명 요소/대각선/보더/구분선 생성 생략, 유효 선 SVG 프리미티브 `data-overprint` 부여.
  * **Group D (공개 함수 공통 계약 테스트 행렬 · 교차 패리티)**:
    * `WU-P51-18`: `packages/layout-element/src/engine/public-contract-matrix.test.ts` 신설(M-01~M-08 8대 축, 32 tests).
    * `WU-P51-19`: `packages/core/src/lib/cross-package-ssot-parity.test.ts` — `Mix17To16` `resolver.isSpot` 기대값 `false`(1:1 일치) 및 `Dup500` `getPrintColorSpec` 기대값 `{ kind: 'none' }`(raw >16 차단) 갱신.
    * 기존 테스트 동기화: `book-sync.test.ts` `D-05`(신규 무효 그룹 팬텀 `added` 제거 → `0`건), `color-resolver.test.ts` `NullEntry`(`isSpot` fail-closed → `false`), `note-band-dom.test.ts`(`[None]` rule/deco 생략), `spot-color-dom.test.ts`(`diagonals`/`diagonalColor` 설정 및 `[None]` 가드).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `pnpm --dir packages/layout-element exec vitest run` (8개 파일: `public-contract-matrix`, `line-geometry`, `long-doc-byte-identity`, `book-sync-drift`, `text-color-inheritance`, `note-band-dom`, `canvas.element`, `spot-color-dom`): **PASS (8/8 files, 89/89 tests)**
  * `pnpm --dir packages/core exec vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (24/24 tests)**
  * `book-sync.test.ts` (`D-05`), `color-resolver.test.ts` (`WU-P18-01`): **PASS**
  * **기존(pre-existing) 구 기대값 불일치 (Patch 51 미변경 영역)**: `color-resolver.test.ts` 5건(`'#FFFFFF'` vs Patch 37 `'transparent'`), `book-sync.test.ts` 7건 / `color-references.test.ts` 1건(Patch 40/42/50 `aliasTo` 제거 및 빈 `inkManager` 정규화).
  * `packages/layout-element/dist/`: **미변경(미빌드 확인)**. 커밋/푸시 미수행.

---

## Patch 51.1 검증/패치 로그 — 신규 회귀 1건 · 잔여 결함 7건 근본 해소 + 공개 함수 공통 계약 테스트 행렬 완성 (2026-12-31)

* **기준**: 메인 `8ecda11f` / 서브모듈 `packages/layout-element` `3426374`
* **수정 내용 (`WU-P51.1-01` ~ `WU-P51.1-09`)**:
  * `WU-P51.1-01` (`R-01`, 신규 회귀 Medium): `src/engine/color-resolver.ts` `rawEntry` — `SYSTEM_SWATCH_NAMES` 해당 시 `_snapshotNormalizedSwatch(resolved)` 클론 반환으로 `_normalizedCache` 외부 변이 오염 원천 차단.
  * `WU-P51.1-02` (`R-02`, Low): `src/engine/color-resolver.ts` — 모듈 상단 `readOwnEnumerableProp` 헬퍼 추가 및 `isSpot` `mixed-ink` 루프에 `Object.prototype.hasOwnProperty.call(entry.components, i)` + `readOwnEnumerableProp` 적용(`@publix/core` 1:1 패리티).
  * `WU-P51.1-03` (`R-03`, Medium): `src/engine/book-sync.ts` `planMixedInkGroups` — 무효 그룹 drop 처리를 `recordDroppedGroup` 단일 헬퍼로 통합(`!Array.isArray(group.inks)` 팬텀 `added` 제거) 및 구조적 무변이 반환 정합.
  * `WU-P51.1-04` (`R-04`, Medium): `src/engine/book-sync.ts` `planColors` — 고정점 `while (changed)` 루프(`invalidatedKeys`/`deletedMixedKeys`/`recordedUpdatedMixed`)로 확장하여 `MixedOuter → MixedLocal → SpotA` 다단계 전이 의존 및 `deletedMixedKeys` 참조 `tint` 일괄 삭제(`working.colors` 내 `{ name: "[Black]", type: "spot" }` 오염 차단).
  * `WU-P51.1-05` (`R-05`, Medium): `src/edit/note-text-controller.ts` `insertionColor` — `host?.model?.inheritStyle ?? host?.inheritStyle ?? {}`로 표 각주(`LayoutTableElement`) 직접 `inheritStyle` 지원.
  * `WU-P51.1-06` (`R-06`, Medium): `src/components/layout/text-frame.element.ts` — 호스트 `data-overprint` 판정에 미해석 `this._model?.textStyle?.color` 대신 해석된 `color` 전달.
  * `WU-P51.1-07` (`R-07`, Medium): `src/components/layout/canvas.element.ts` — `resolveCanvasPaintCss` 공용 헬퍼 도입으로 `_paintCharGlyph`/`_paintChar` 채움·아웃라인 모두 빈 이름 시 `SYSTEM_SWATCH_BLACK`+개별 `tint` 독립 해석(채움 `cssColor` 재사용 제거).
  * `WU-P51.1-08` (`R-08`, Low): `src/components/layout/frame.element.ts` — `hasVisibleBorder` 가드(`(this._borderStyle as string) !== 'none'` 및 4변 두께 중 1변 이상 `> 0`) 추가 후 `borderOverprint` 호스트 속성 판정.
  * `WU-P51.1-09`: 테스트 행렬 보강 — `public-contract-matrix.test.ts`(M-02 `P51.1-T01`, M-03 `P51.1-T03`, M-05 `P51.1-T02`, M-06 `P51.1-T09` 심층 동결 7종, M-08 `P51.1-T04`), `spot-color-dom.test.ts`(`P51.1-T06`/`T07`/`T08`), `note-text-controller.test.ts`(`P51.1-T05`).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `pnpm --dir packages/layout-element vitest run src/engine/public-contract-matrix.test.ts src/components/layout/spot-color-dom.test.ts src/edit/note-text-controller.test.ts src/engine/long-doc-byte-identity.test.ts`: **PASS** (`public-contract-matrix` 37/37, `spot-color-dom` 17/17, `note-text-controller` 87/87, `long-doc-byte-identity` 3/3)
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS** (14/14 files, 201/201 tests; `cross-package-ssot-parity` 25/25)
  * **기존(pre-existing) 구 기대값 불일치 (Patch 51.1 미변경 영역)**: `color-resolver.test.ts` 5건(`'#FFFFFF'` vs Patch 37 `'transparent'`), `book-sync.test.ts` 7건(Patch 40/42/50 `aliasTo` 제거 및 빈 `inkManager` 정규화).
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인). 커밋/푸시 미수행(`AGENTS.md` 정책).

---

## Patch 52 검증/패치 로그 — 확정 결함 19건 근본 해소 + 공개 함수 공통 계약 테스트 행렬(M-01..M-10) 확장 (2026-12-31)

* **기준**: 메인 `56465314` / 서브모듈 `packages/layout-element` `8ceef16`
* **수정 내용 (`WU-P52-01` ~ `WU-P52-15`)**:
  * **Phase A (Color Engine & Ink Alias)**:
    * `WU-P52-01` (`C-01`, High): `src/engine/color-resolver.ts` — `_validateMixedInkComponents` 단일 private 헬퍼 추출 후 `isSpot`·`_resolveMixedInkPrintSpec` 양쪽에 적용(키 기준 `normalizeSpotPlateKey` 중복 차단, 상이 키 동일 `spotName` 감산 병합 `WU-14-20` 계약 보존).
    * `WU-P52-02` (`C-14`, Low) **[정직한 충돌 기록 — 미적용/원복]**: 계획서 지시대로 `ink-alias.ts` `INK_KEY_FORBIDDEN_CHAR_RE`에 `/`를 추가했으나, 동결된 `packages/core/src/lib/cross-package-ssot-parity.test.ts:1219,1267`(`P38-T04 슬래시 키 허용` — `'Brand/Red'` 스와치 키 + 안전한 `spotName: 'Brand Red'`)과 직접 충돌하여 2건 실패함. `packages/core` 동결 정책 및 교차 패리티 게이트 준수를 위해 `/` 차단을 원복하고 `#`·제어문자·UTF-8 127B 차단을 유지함(향후 정책 변경 승인 시 `@publix/core`와 동시 변경 필요).
  * **Phase B (References DAG · Book-Sync · Document-Normalize SSOT)**:
    * `WU-P52-03` (`C-03`, Medium): `src/engine/color-references.ts` — `cleanupDependentsFixpoint` 추가 후 `replaceColorInDocumentData`/`mergeColorsInDocumentData`의 `cleanupTints`↔`cleanupMixedInks`를 fixpoint 수렴으로 전환.
    * `WU-P52-04` (`C-05`/`C-06`/`C-16`): `color-references.ts` — 무-`spotName` 커스텀 별색 `rename` 시 PDF 제약·판 키 충돌 거부(Process `'Red/Blue'` 허용), `rename`의 `mixedInkGroups[].inks` 중복 제거를 `resolveMixedSpotPlateKey`로 통일, `merge` 신규 타겟 생성 시 `linkedExternal: true` 원본 `spotName` 보존(원본 불변 shallow copy).
    * `WU-P52-05` (`C-15`, Low): `color-references.ts` — `visitTableCell`/`visitTable`/`visitFrame`에 `Array.isArray` 및 객체/`null` 가드 추가.
    * `WU-P52-06` (`C-04`, Medium): `src/engine/book-sync.ts` `planColors` fixpoint — 비-`base`/`[None]`/`[Paper]`로 강등된 부모를 가리키는 타겟 로컬 `tint` 삭제(`base:process` 강등 시에는 유효 process tint로 보존).
    * `WU-P52-07` (`C-07`/`C-08`, Medium): `src/engine/document-normalize.ts`에서 `sanitizeMixedInkGroupInks`/`sanitizeSpotInkOverride`/`sanitizeInkManagerScalars` 추출 export → `book-sync.ts` `planMixedInkGroups`/`planInkManager`가 직접 재사용하도록 SSOT 통합 및 외부 `placedSpotInks` `aliasTo` 대칭성 통일(미사용 `omitUndefinedFields` 제거).
    * `WU-P52-08` (`C-17`, Low): `src/engine/tint.ts` `clampTintPercent`/`clampUnitTint`에서 `-0 → +0` SSOT 정규화, `document-normalize.ts` tint 변경 비교 8곳 전수 `!Object.is(normalized, value)` 통일, `normalizeMasterFrameTree`/`cleanParagraphBlocksColorDefaults`/`cleanInlineContentColorDefaults`/`cleanTableColorDefaults.cleanFace`/`cleanFrameColorDefaults`에 `null`/비객체 가드 추가.
  * **Phase C (7계층 상속 · DOM/Canvas/Print 3-Way · Edit/IME)**:
    * `WU-P52-09` (`C-02`, High): `src/engine/text-frame-engine.ts` `effectiveTextStyle`을 `mergeCoupledTextColorLayer` 2단 병합으로 교체(`getEffectiveStyleAt`/`getCommonStyleInRange` 연동 해소).
    * `WU-P52-10` (`C-09` Medium, `C-18` Low): `column.element.ts`/`note-band-dom.ts` 빈 `outlineColorName` 시 `SYSTEM_SWATCH_BLACK` 폴백으로 Canvas/Print 3-Way 통일, `text-frame.element.ts` `hasOwnColor`에 `.trim()` 추가.
    * `WU-P52-11` (`C-10`/`C-11`, Medium): `frame.element.ts` `_hasVisibleBorderColor()` 공용 헬퍼 추가, 직선 4-div·타원·둥근 테두리 `[None]`/`'none'` 가드 적용 및 타원 `<ellipse>`·`div[border="rounded"]` `data-overprint` 동기화.
    * `WU-P52-12` (`C-12`, Medium): `text-edit-controller.ts` `_renderCompositionOverlay`/`_applyOptimisticInlineOverrides`/`_applyOptimisticDecorations` 3경로에 `isTextFillOverprintActive`/`isVisibleColorOverprint`/`transparent` 가드 적용.
    * `WU-P52-13` (`C-13`, Medium): `td.element.ts` `set diagonals`/`set diagonalColor`에 `_syncHostOverprintAttribute()` 추가.
    * `WU-P52-14` (`C-19`, Low): `table-engine.ts`/`table.element.ts` 빈 `seg.color` (`""`) 시 `SYSTEM_SWATCH_BLACK` 폴백 통일.
  * **Phase D (`WU-P52-15`)**: `public-contract-matrix.test.ts` (`M-01..M-10`, `P52-T01..T06`, `T11..T12`, `T17..T19`) 및 `spot-color-dom.test.ts` (`P52-T07..T09`, `T13..T14`, `T16`) 확장.
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `public-contract-matrix.test.ts`: **PASS (45/45)**
  * `spot-color-dom.test.ts`: **PASS (22/22)**
  * `long-doc-byte-identity.test.ts`: **PASS (3/3)**
  * `ink-alias.test.ts`: **PASS (1/1)**
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS (14/14 files, 201/201 tests; parity 25/25)** (`packages/core` 무변경)
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인). 커밋/푸시 미수행.

---

## Patch 52.1 검증/패치 로그 — 잔여 결함·회귀 4건 근본 해소 + `color-resolver.test.ts` 전수 검증 (2026-12-31)

* **기준**: 메인 `028ac968` / 서브모듈 `packages/layout-element` `7b05ea0`
* **수정 내용 (`WU-P52.1-01` ~ `WU-P52.1-05`)**:
  * `WU-P52.1-01` (`REG-02` + 잠재 회귀 4건, High): `src/engine/color-resolver.ts` — `_hasValidMixedInkStructure` 단일 구조 가드(배열·1~16채널·희소 구멍 차단·중복 정규화 스와치 키 차단) 추가 후 `_collectMergedMixedInkComponents`·`_resolveMixedInkPrintSpec` 양쪽에 적용(4-Way 일치 + `WU-14.1-03`/`WU-12-13`/`MixedProto`/`WU-P18-01` 보존). `isSpot`은 엄격 `_validateMixedInkComponents` 유지.
  * `WU-P52.1-02` (`REG-01`, Medium): `src/components/layout/table.element.ts` — `resolvedSegColor` 기반 `segOverprintActive` 단일 변수 계산 후 수평·수직 `<line>` `data-overprint` 양쪽에 적용.
  * `WU-P52.1-03` (`REG-03`, Low): `src/utils/note-band-dom.ts` — `outlineColorKey` 중복 치환 및 미사용 `SYSTEM_SWATCH_BLACK` import 제거, `resolveCssColorName(outlinePaint.name, outlinePaint.tint)` 직접 위임으로 미초기화 `"#000000"` 폴백 복원.
  * `WU-P52.1-04` (`REG-04`, Low): `src/engine/text-frame-engine.ts` — `effectiveTextStyle` 기본값 복원 루프를 `Object.entries(DEFAULT_TEXT_STYLE)` 기준으로 분리하여 `colorTint: 100` 복원(`colorOverprint` 등 `undefined` 기본값은 제거 유지). `P52-T07` 기대값 `100` 정렬.
  * `WU-P52.1-05`: `public-contract-matrix.test.ts` (`P52.1-T01`, `P52.1-T02`, `P52.1-T04`), `spot-color-dom.test.ts` (`P52.1-T03`, `P52.1-T05`, `P52.1-T06`) 추가.
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `public-contract-matrix.test.ts`: **PASS (47/47)**
  * `spot-color-dom.test.ts`: **PASS (23/23)**
  * `long-doc-byte-identity.test.ts`: **PASS (3/3)**
  * `ink-alias.test.ts`: **PASS (1/1)**
  * `color-resolver.test.ts`: **41/46 PASS** (`WU-14.1-03`, `WU-12-13`, `MixedProto`, `WU-P18-01` 전수 PASS 확인; 기존 pre-existing 5건만 `'#FFFFFF'` vs Patch 37 `'transparent'` 기대값 불일치)
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS (14/14 files, 201/201 tests; parity 25/25)** (`packages/core` 무변경)
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인). 커밋/푸시 미수행.

---

## Patch 53 검증/패치 로그 — 잔여 경계케이스 20건 근본 해소 + `color-resolver.test.ts` 46/46 녹색 달성 + 공개 함수 공통 계약 테스트 행렬 완성 (2026-12-31)

* **기준**: 메인 `e9100ff1` / 서브모듈 `packages/layout-element` `8ca4df5`
* **수정 내용 (`WU-P53-01` ~ `WU-P53-12`)**:
  * `WU-P53-01` (`E-01`, High): `src/engine/color-resolver.ts` `_snapshotNormalizedSwatch` — `base`·`mixed-ink` 양 루프에 `FORBIDDEN_SWATCH_KEYS.has(key)` 필터 추가(`"__proto__"` own key 프로토타입 변조 차단).
  * `WU-P53-02` (`E-02`, Medium): `src/engine/color-resolver.ts` `_resolveCmyk` — `entry.systemRole === "registration"` 분기 추가(4-API 정합).
  * `WU-P53-03` (`E-03` Medium, `E-04` Low): `src/engine/color-conversion.ts` — `cmykToRgb(null)` K100 폴백 가드, `labD50ToSrgb`·`blendSubtractiveInksToRgb` 단일 스냅샷 읽기(`labL`/`labA`/`labB`, `rgb`·`r`/`g`/`b`).
  * `WU-P53-04` (`E-05`/`E-06`, Low): `src/engine/tint.ts` `normalizeOptionalTint`에서 `undefined`/`null`만 `undefined`, 기타 비숫자 런타임 값은 `0` fail-safe 통일(`tint.test.ts` 동기화). `src/engine/ink-alias.ts` `breakInkAliasCycles`에 `isPlainObjectRecord` 및 `FORBIDDEN_INK_KEYS` 가드 추가.
  * `WU-P53-05` (`E-07` High, `E-08` Medium, `E-09` Low): `text-color-inheritance.ts` `COUPLED_TEXT_COLOR_CHANNELS` export 및 빈/공백 `override[colorKey]` 스킵; `note-style-query.ts` 48·78행 `mergeCoupledTextColorLayer` 교체; `edit/core/paragraph-style.ts` 문자 스타일 재정의 추출 시 고아 `tintKey`/`opKey` 제거.
  * `WU-P53-06` (`E-10`, Medium): `text-frame-engine.ts` `set textStyle`/`set inheritStyle`에 `_drawListCache = null` 무효화 추가(`_computeLayoutInputHash` 무변경); `paragraph-canvas.ts` `LineSpan.defaultMainPaintKey` 추가 및 라인 재사용 조건 비교.
  * `WU-P53-07` (`E-11` Medium, `E-12` Low): `color-references.ts` `visitParagraphStyle` 추가(문서/마스터/스타일/페이지/텍스트 프레임/문단 블록 전수 순회); `document-normalize.ts` `cleanParagraphStyleColorDefaults` 추가(`markerStyle` 참조 동일성 보존).
  * `WU-P53-08` (`E-13` Medium, `E-14` Low): `book-sync.ts` `planInkManager`에 `deletedMixedKeys` 전달 대칭화(`synchronizeBookDocument`↔`detectBookSyncDrift`); `document-normalize.ts` `droppedColorKeys` 수집 후 `normalizeInkManager`에서 탈락 손상 색상 키 `aliasTo` 거부(외부 배치 별색 보존).
  * `WU-P53-09` (`E-15`, Low): `color-references.ts`·`document-normalize.ts`·`book-normalize.ts` 비정상 JSON `null`/비배열/비객체 가드 추가(`@throws 없음` 준수).
  * `WU-P53-10` (`E-16` Medium, `E-17` Low): `utils/css-color.ts` `isVisibleColorOverprint`/`isTextFillOverprintActive`에 `.trim()` 및 선택적 3번째 인자 `resolvedCssColor` 투명 가드 추가; `column.element.ts`·`table-engine.ts` 공백 전용 색상 트림 통일.
  * `WU-P53-11` (`E-18`, Medium): DOM 렌더러 6곳(`frame.element.ts` 4-div/타원/라운드/선 `strokeTint`, `note-band-dom.ts` 0mm 구분선, `td.element.ts` 0mm 대각선, `table.element.ts` `widthPx <= 0`, `text-frame.element.ts` columnRule `""`→`[Black]`, `text-edit-controller.ts` 낙관적 span/장식) 투명·0두께 `data-overprint` 일괄 정리.
  * `WU-P53-12` (`E-19`, `E-20`): `color-resolver.test.ts` 레거시 `'#FFFFFF'` 5건 `'transparent'`로 갱신(**46/46 PASS**); `public-contract-matrix.test.ts` (`P53-T01..T16`, **61/61 PASS**) 및 `spot-color-dom.test.ts` (`P53-D01`/`D04`/`D05`) 확장.
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `color-resolver.test.ts`: **PASS (46/46)**
  * `public-contract-matrix.test.ts`: **PASS (61/61)**
  * `spot-color-dom.test.ts`: **PASS (26/26)**
  * `document-normalize-ink.test.ts`: **PASS (11/11)**
  * `book-sync-drift.test.ts`: **PASS (6/6)**
  * `book-normalize.test.ts`: **PASS (9/9)**
  * `ink-alias.test.ts`: **PASS (1/1)**
  * `tint.test.ts`: **PASS (2/2)**
  * `text-color-inheritance.test.ts`: **PASS (9/9)**
  * `long-doc-byte-identity.test.ts`: **PASS (3/3)**
  * `paragraph-canvas-marker-reuse.test.ts`, `style-override-ops.test.ts`: **PASS**
  * **기존(pre-existing) 구 기대값 불일치 (Patch 53 미변경 영역)**: `book-sync.test.ts` 11건 / `color-references.test.ts` 1건(Patch 40/42/50 `aliasTo` 제거·빈 `inkManager` 정규화).
  * `git status --short packages/core`: **출력 0줄** (`packages/core` 무변경 동결 확인)
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인)
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS (14/14 files, 201/201 tests; parity 25/25)**
  * 커밋/푸시 미수행.

---

## Patch 53.1 검증/패치 로그 — 신규 회귀 2건 · 잔여 누락 2건 근본 해소 + 공개 계약 테스트 행렬 완성 (2026-12-31)

* **기준**: 메인 `f3996b05` / 서브모듈 `packages/layout-element` `4849799`
* **수정 내용 (`WU-P53.1-01` ~ `WU-P53.1-05`)**:
  * `WU-P53.1-01` (`REG-53-01`, High): `src/engine/book-sync.ts` `planInkManager` — `source === undefined`여도 `target.inks` 키 또는 `aliasTo`에 `deletedMixedKeys`가 있으면 정리·이벤트를 방출하고(`hasDeletedMixedInTarget`), `isAllowedAlias`에 `!deletedMixedKeys?.has(aliasTo)` 조건을 추가해 삭제된 혼합 잉크의 `inks` 부활 및 `aliasTo` 잔존을 원천 차단(`source?.inks`, `source !== undefined ? sanitizeInkManagerScalars(source) : {}`).
  * `WU-P53.1-02` (`REG-53-02`, Low): `src/engine/document-normalize.ts` `cleanParagraphBlocksColorDefaults` — `if (cleanedText !== block.textStyle)` 가드로 감싸 `paragraphStyle`만 변경된 블록의 빈 `textStyle: {}` 오삭제 방지.
  * `WU-P53.1-03` (`RES-53-01`, Low): `color-references.ts` `visitStyle` 및 `document-normalize.ts` `cleanStyleColorDefaults`에 `typeof !== "object"` 가드, `cleanupMixedInkGroupsAfterReplacement`에 `Array.isArray`/`null` 가드, `text-edit-controller.ts:3510` `colorName.trim() !== ''` 트림 통일.
  * `WU-P53.1-04` (`RES-53-02` 엔진 행렬, Medium): `public-contract-matrix.test.ts` — `P53-T09`(`TextFrameEngine.drawList` 캐시 무효화/`defaultMainPaintKey`), `P53-T11` 보강(동기화 전 드리프트 + `source.inkManager === undefined` 케이스), `P53-T13`(저수준 API 7종 + `cleanupMixedInkGroups`), `P53.1-T01`, `P53.1-T02` 추가 (**65/65 PASS**).
  * `WU-P53.1-05` (`RES-53-02` DOM 행렬, Medium): `spot-color-dom.test.ts` — `P53-D02`(선 프레임 `BrokenMixed`/`SpotA`), `P53-D03`(각주 0mm 구분선/투명 텍스트), `P53-D04` 보강(투명 `BrokenMixed` 셀 배경), `P53-D06`(`_renderColumnRules`), `P53-D07`(공백 전용 색상), `P53-D08`(낙관적 편집 스팬) 추가 (**31/31 PASS**).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * Spot Color 12개 스위트 전수: **100% PASS** (`color-resolver` 46/46, `public-contract-matrix` 65/65, `spot-color-dom` 31/31, `document-normalize-ink` 11/11, `book-sync-drift` 6/6, `book-normalize` 9/9, `ink-alias` 1/1, `tint` 2/2, `text-color-inheritance` 9/9, `long-doc-byte-identity` 3/3, `paragraph-canvas-marker-reuse` 2/2, `style-override-ops` PASS)
  * `git status --short packages/core`: **출력 0줄** (`packages/core` 무변경 동결 확인)
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인)
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS (14/14 files, 201/201 tests; parity 25/25)**
  * 커밋/푸시 미수행.

---

## Patch 54 검증/패치 로그 — `C-14` Ink Manager 슬래시(`/`) 키 전면 차단 및 `INVALID_SPOT_NAME_CHAR_RE` SSOT 통합 (2026-12-31)

* **기준**: 메인 `ecde1325` / 서브모듈 `packages/layout-element` `2cd2930`
* **정책 확정 (Option A)**: `inkManager.inks` 키 및 `aliasTo` 별칭 대상에서 PDF Name 구분자 `/`를 전면 차단하여 `color-resolver.ts` `INVALID_SPOT_NAME_CHAR_RE`를 단일 진실 공급원(SSOT)으로 공유. `packages/core` 제품 코드는 무변경(동결 유지)하고, 교차 패리티 테스트 2줄만 동기화.
* **수정 내용 (`WU-P54-01` ~ `WU-P54-03`)**:
  * `WU-P54-01`: `src/engine/color-resolver.ts:81` `INVALID_SPOT_NAME_CHAR_RE` export, `src/engine/ink-alias.ts` 중복 상수 `INK_KEY_FORBIDDEN_CHAR_RE` 제거 및 `INVALID_SPOT_NAME_CHAR_RE` import 전환(`isValidInkManagerKey`, `isValidCustomSpotAliasSwatch`, `isValidInkAliasTargetName` 3종 모두 `/`·`#`·제어문자 `false` 1:1 정렬).
  * `WU-P54-02`: `src/engine/public-contract-matrix.test.ts` `P52-T01` 기대값 `false` 전환 및 `P54-T01`~`P54-T03` 추가(`doc.colors["Brand/Red"]`·`mixedInkGroups` `P38-T04` 보존 확인 포함).
  * `WU-P54-03`: `packages/core/src/lib/cross-package-ssot-parity.test.ts:1219,1267` 구 기대값 2줄만 `true` → `false` 동기화(`P38-T04` `938-948`행 및 제품 코드 무변경).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `packages/layout-element` 6개 스위트: **PASS (6/6 files, 148/148 tests)** (`public-contract-matrix` 68/68, `color-resolver` 46/46, `swatch-core-parity` 16/16, `document-normalize-ink` 11/11, `book-sync-drift` 6/6, `ink-alias` 1/1)
  * `pnpm --filter @publix/core test`: **PASS (14/14 files, 201/201 tests; parity 25/25)**
  * `git diff --stat packages/core/src/lib/*.ts ':!*test.ts'`: **출력 0줄** (`packages/core` 제품 코드 동결 유지)
  * `git -C packages/layout-element status --short dist/`: **출력 0줄** (`dist/` 미빌드 확인). 커밋/푸시 미수행.

---

## Patch 55 검증/패치 로그 — 확정 결함 27건 + `P1A-05` 총 28건 근본 해소 (2026-12-31)

* **기준**: 메인 `f2245274` / 서브모듈 `packages/layout-element` `9c3fff2`
* **수정 내용 (`WU-P55-01` ~ `WU-P55-14`)**:
  * **Track 1 (색상 엔진·스펙·InkManager 코어)**:
    * `WU-P55-01` (`P2A-02`, High): `color-resolver.ts` `sanitizeSwatchForSerialization` `mixed-ink` spot 성분에 `normalizeSpotColorantName(name) === null` `RangeError` 차단 추가.
    * `WU-P55-02` (`P2A-01`/`P2A-06`, Med): `color-resolver.ts` `_resolveMixedInkPrintSpec` — process-only `colorants` 시 `kind: "process"`로 안전 강등(`_hasValidMixedInkStructure` 무변경), `addColorant`에서 `prevTint === 0 && incoming.tint > 0`일 때 `alternate`/`solidity` 메타데이터 갱신. (`color-resolver.test.ts` 5건의 구 process-only `devicen` 기대값 `kind: "process"`로 정직하게 갱신)
    * `WU-P55-03` (`P1A-05`): `types/style/color.type.ts` `PrintColorSpecOptions.applyInkManagerOverrides?: boolean`(기본 `false` Opt-in) 추가, `color-resolver.ts` `_applyInkManagerOverridesToSpec` 구현(`allSpotsToProcess`/`convertToProcess`/`aliasTo` 체인·순환 가드·`devicen` 축소; `packages/pdf-renderer` `resolve-ink-plan.ts` 무회귀).
    * `WU-P55-04` (`P1B-07` Low, `P2C-04`/`P2A-05` Med): `utils/css-color.ts` `resolveCssColorName` 및 `engine/text-color-inheritance.ts` `resolveInheritedSlotPaint` `.trim()` SSOT 통일.
  * **Track 2 (인쇄 엔진)**:
    * `WU-P55-05` (`P1A-01` High, `P2A-07` Low): `paragraph-print.ts` `resolvePrintColorSpec`에서 최종 빈/공백 색상을 `SYSTEM_SWATCH_BLACK`으로 매핑해 `[Black]` 100% 자동 오버프린트 복원(비공백 미등록 이름은 억제 유지), `DEFAULT_COLOR_CMYK` 4곳 방어 복제(`{ ...DEFAULT_COLOR_CMYK }`).
    * `WU-P55-06` (`P1A-02`/`P2A-03` Med, `P2A-04`/`P1A-03` Low): `line-geometry.ts`·`frame-engine.ts`·`table-engine.ts`·`image-engine.ts` `.trim()` 및 `colorRegistry.ready !== false` 가드 통일.
  * **Track 3 (정규화·참조 DAG·북 동기화)**:
    * `WU-P55-07` (`P1C-01`/`P2B-04`, Med): `document-normalize.ts` `cleanTextFrameColorDefaults`에 `cleanParagraphStyleColorDefaults(tf.paragraphStyle)` 추가, `normalizeColorSet` NFC 키 우선 보존 및 NFD 중복 base spot 키 차단.
    * `WU-P55-08` (`P2B-03` Med, `P2B-05` Low): `color-references.ts` `renameColorInDocumentData`에 `isValidInkManagerKey(to)` 및 유효 `spotName` 충돌 검증 추가, `inkManager.inks` 리매핑 `isValidInkManagerKey` 이중 가드 및 빈 `doc.inkManager` 제거.
    * `WU-P55-09` (`P2B-01` High, `P1C-02`/`P2B-02`/`P2B-04` Med): `book-sync.ts` — `planColors` `demotedSpotKeys` 반환 및 `planInkManager` 전달(강등 별색 `aliasTo` 정리), `planMixedInkGroups` `colors === undefined` 시에도 `sanitizeMixedInkGroupInks` 항상 검증, `targetHadInvalidEntries` 분기로 빈 `inkManager` 드리프트↔동기화 대칭, `planColors` NFC/NFD 중복 base spot 키 차단.
  * **Track 4 (DOM/Canvas 3-Way 패리티 & 편집)**:
    * `WU-P55-10` (`P2C-02` High, `P1B-04` Med): `image.element.ts` `set colorizeColor` `_applyStyle()` 호출 및 `refreshStyleResources()` 추가(`document.element.ts` 연동), `td.element.ts` `set diagonalWidth` `_syncHostOverprintAttribute()` 추가.
    * `WU-P55-11` (`P1B-01..03`, Med): `column.element.ts`·`text-frame.element.ts`·`image.element.ts` `resolvedCssColor` 3번째 인자 전달 및 `column.element.ts:492` 투명 장식선 숨김.
    * `WU-P55-12` (`P2C-01` Med, `P1B-08` Low): `text-frame-engine.ts` `normalizeColumnRule` `.trim()`, `text-frame.element.ts` `_renderColumnRules` 유효 텍스트 페인트 상속(빈 텍스트 시 `[Black]` 폴백 유지, `P53-D06` 투명 스킵 갱신), `table.element.ts`/`text-frame.element.ts`/`image.element.ts`/`td.element.ts` `[None]` 비교 `.trim()` 통일.
    * `WU-P55-13` (`P1B-05`/`P1B-06`, Low): `text-edit-controller.ts` IME 조합 오버레이 `currentColor` 투명 부모 가드, `fillPaint.name.trim()`, 낙관적 장식선 `isTextFillOverprintActive` 통일(미사용 `isVisibleColorOverprint` import 제거).
  * **Track 5 (`WU-P55-14`)**: `public-contract-matrix.test.ts` `P55-T01..T06` 추가(**74/74 PASS**), `verify-engine-dom-free` 위반 `resNoColors.document` 구조분해 해소.
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `packages/layout-element` 13개 스위트: **PASS (13/13 files, 216/216 tests)** (`public-contract-matrix` 74/74, `color-resolver` 46/46, `spot-color-dom` 31/31, `swatch-core-parity` 16/16, `document-normalize-ink` 11/11, `book-sync-drift` 6/6, `book-normalize` 9/9, `ink-alias` 1/1, `tint` 2/2, `text-color-inheritance` 9/9, `long-doc-byte-identity` 3/3, `paragraph-canvas-marker-reuse` 2/2, `style-override-ops` 6/6)
  * `pnpm --filter @publix/core test -- src/lib/cross-package-ssot-parity.test.ts`: **PASS (14/14 files, 201/201 tests; parity 25/25)** (`packages/core` 무변경)
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)** (`P1A-05` 무회귀 확인)
  * `git status --short packages/core` / `git -C packages/layout-element status --short dist/`: **둘 다 출력 0줄** (동결·미빌드 확인). 커밋/푸시 미수행.

---

## Patch 55.1 검증/패치 로그 — 신규 회귀·잔여 결함 7건 근본 해소 + 공개 계약 행렬(Matrix A–G) 완성 (2026-12-31)

* **기준**: 메인 `6937960c` / 서브모듈 `packages/layout-element` `3d8a747`
* **수정 내용 (`WU-P55.1-01` ~ `WU-P55.1-07`)**:
  * **`WU-P55.1-01` (`R55-01`, Medium)**: `text-frame.element.ts` `_renderColumnRules`에서 본문 색상 상속 시 `seg.tint ?? effText?.colorTint`, `seg.overprint ?? effText?.colorOverprint`로 명시값 우선 보존(`paragraph-print.ts:417-424` 1:1 대칭), `resolveCssColorName` 경유 통일.
  * **`WU-P55.1-02` (`R55-02`, Medium)**: `image.element.ts`에서 순수 속성 동기화 메서드 `_syncHostOverprintAttribute()` 분리 및 `_applyStyle()` 내부 `styleEl?.sheet` 방어 가드 추가; `set colorizeColor`와 `refreshStyleResources()`가 `_applyStyle()` 대신 `_syncHostOverprintAttribute()` 호출.
  * **`WU-P55.1-03` (`R55-03`, Low–Medium)**: `book-sync.ts` `planInkManager`에 단일 술어 `isInvalidatedInkKey`(`deletedMixedKeys` ∪ `demotedSpotKeys`) 도입으로 트리거와 `target.inks`/`source.inks` 필터 본문 1:1 대칭화(강등 별색 고아 엔트리 제거).
  * **`WU-P55.1-04` (`R55-04` Low–Medium, `R55-07` Low)**: `utils/css-color.ts` `resolveCssColorName` 비문자열 가드 추가 및 `resolveOptionalCssColor` SSOT 신설. `column.element.ts`, `text-frame.element.ts`(단일 해석 + 미사용 `colorRegistry`/`ColorRegistry` import 제거), `text-edit-controller.ts`(`_renderCompositionOverlay` 부모 `BrokenMixed` 투명 가드 포함, `_applyOptimisticDecorations`) 전면 교체.
  * **`WU-P55.1-05` (`R55-05`, Low)**: `color-resolver.ts`에 `mergeDeviceNColorantEntry` 단일 SSOT 헬퍼 추출 및 `prevTint === 0 && incoming.tint > 0` 시 `incoming.solidity === undefined`이면 `delete existing.solidity`(및 `alternate`)로 stale 메타데이터 제거.
  * **`WU-P55.1-06` (`R55-06`, Low)**: `isValidInkManagerKey`를 `color-resolver.ts` SSOT로 이동하고 `ink-alias.ts`에서 re-export(단방향 의존성 유지, 순환 import 0; `isValidInkAliasTargetName`용 `PDF_PROCESS_COLORANT_NAMES`/`isValidIdentifierString` import 보존). `alternateToProcessPercents` 헬퍼 도입으로 DeviceN CMYK 프로세스 폴딩 시 부동소수점 퍼센트 감산 병합 후 단일 반올림.
  * **`WU-P55.1-07` (Matrix A–G)**: `public-contract-matrix.test.ts`에 `P55.1-M-A`~`P55.1-M-E` 추가(**79/79 PASS**), `spot-color-dom.test.ts`에 `P55.1-M-F`/`P55.1-M-G` 추가(**33/33 PASS**).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: **PASS** (0 errors)
  * `packages/layout-element` 12개 스위트: **PASS (12/12 files, 217/217 tests)** (`public-contract-matrix` 79/79, `spot-color-dom` 33/33, `color-resolver` 46/46, `swatch-core-parity` 16/16, `document-normalize-ink` 11/11, `book-sync-drift` 6/6, `book-normalize` 9/9, `ink-alias` 1/1, `tint` 2/2, `text-color-inheritance` 9/9, `long-doc-byte-identity` 3/3, `paragraph-canvas-marker-reuse` 2/2)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)** (`packages/core` 무변경)
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git status --short packages/core` / `git -C packages/layout-element status --short dist/`: **둘 다 출력 0줄** (동결·미빌드 확인). 커밋/푸시 미수행.

---

## Patch 56 검증/패치 로그 — 확정 결함 29건 근본 해소 + 공개 계약 행렬(Matrix A–J) (2026-12-31)

* **기준**: 메인 `2cfb02c4` / 서브모듈 `packages/layout-element` `873f673`
* **수정 내용 (`WU-P56-01` ~ `WU-P56-10`)**:
  * **`WU-P56-01` (`P2A-01` High, `1A-02` Med, `1A-06`/`1A-10`/`1A-11` Low)**: `color-resolver.ts` — `sanitizeSwatchForSerialization` `mixed-ink` spot 키 검증을 `SYSTEM_SWATCH_NAMES.has(name)`만 검사해 `core`와 1:1 복원(`P55-T01` 갱신), `_resolveBaseRgb` `process+lab`(CMYK 부재) Lab sRGB 표시, `init()` `Object.create(null)` + 비열거형 descriptor 보존 스냅샷(`A-01` 호환 유지하면서 외부 변이 격리), `mergeDeviceNColorantEntry` `clampTintPercent` 선행, `_hasValidMixedInkStructure`에 `WU-P18-01` 의도 차이 JSDoc 명시.
  * **`WU-P56-02` (`1A-01`/`P2A-04` High, `1A-04`/`1A-05` Med)**: `color-resolver.ts` — `inkManager.inks` 키 충돌 시 NFC 우선 결정론적 해소, `alternateToProcessPercents`에서 `alt.fallbackCmyk` 최우선 사용, `spot → "Black"` alias 시 `tint === 100` 자동 오버프린트 평가(`_resolveProcessSpec`), `convertToProcess` 전개 후 `MAX_DEVICEN_CHANNELS`(16) 초과 시 `foldAllToProcess()` 단일 SSOT 폴딩.
  * **`WU-P56-03` (`P2A-05` High, `P2A-07` Med)**: `color-references.ts` — `replaceColorInDocumentData`에서 16채널 초과 `mixed-ink` 퇴화 정리, `renameColorInDocumentData`에서 `linkedExternal: true` 무효 원본 키(`"Brand/Red"` 등)의 `spotName` 복사 차단.
  * **`WU-P56-04` (`P2A-03` High, `1B-01`/`P2A-02` Med)**: `book-sync.ts` — NFD→NFC 충돌 시 `nfcRemapMap` 반환 및 타깃 본문·종속 스와치·`inkManager`·`mixedInkGroups` 원자적 재매핑, `demotedBaseKeys` 추가로 `process` Base 강등 시 종속 `tint` 정리, `canonicalizeSyncSwatch`/`canonicalizeSyncStyle` 도입으로 `sync → normalize → detectBookSyncDrift` 드리프트 0 보장.
  * **`WU-P56-05` (`1C-11/12` High, `1B-04` Low)**: `table-structure-editor.ts` `_copyCellStyle` SSOT 추출로 행·열 삽입 시 별색 셀 7필드 보존, `table-engine.ts` `TableCellEngine` 7개 별색/대각선 getter/setter 추가.
  * **`WU-P56-06` (`1C-01..09`/`P2B-01` Med, `1A-08`/`1A-09` Low)**: `utils/css-color.ts` `[Paper]` 오버프린트 차단, `frame.element.ts`·`canvas.element.ts`(`resolveCanvasColorSafe`)·`table.element.ts`(미사용 `ColorRegistry` 제거)·`td.element.ts`·`text-edit-controller.ts`(미사용 `ColorRegistry`/`isTransparent` 제거) 비보호 `getCSSColor`·trim 불일치 SSOT 치환, `color-registry.ts` 레거시 `colorMap` JSDoc 명시. (`column.element.ts:798,826` `'default'` throw 계약 보존)
  * **`WU-P56-07` (`P2B-02`/`P2B-03` Med)**: `canvas.element.ts`·`note-band-dom.ts`·`column.element.ts` `BrokenMixed` 투명 스킵 통일, `frame.element.ts` `strokeWidth === 0` 가드, `frame-engine.ts` `hasVisibleBorder`로 비가시 테두리 `borderColorSpec` 차단, `table-engine.ts` `diagWidth > 0` 가드.
  * **`WU-P56-08` (`1C-13`/`1C-20`/`P2B-04` Med, `1C-14`/`1C-15`/`1C-18` Low)**: `text-edit-controller.ts` 낙관적 외곽선 `webkitTextStroke`, IME 오버레이 `isTextFillOverprintActive`, 낙관적 장식선 `currentColor`; `td.element.ts` `set diagonalTint` `_syncHostOverprintAttribute()`; `document.element.ts` `init().catch(() => {})` 및 `x-layout-table` `refreshStyleResources()` 호출.
  * **`WU-P56-09` (`1B-03` Low)**: `text-frame-engine.ts` `_prefixCache`에 `effTextStyleRef`/`effParagraphStyleRef`/`stylesRef`(`readonly NamedStyleDefinition[] | undefined`)/`paragraphsRef` 게이트 추가.
  * **`WU-P56-10` (Matrix A–J)**: `public-contract-matrix.test.ts` `P56-M-A`~`M-E` 추가(**84/84 PASS**), `spot-color-dom.test.ts` `P56-M-G`~`M-J` 추가(**35/35 PASS**).
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: Spot Color 변경 파일 0 errors (사전 존재 `image.element.ts:470` TS2820 제외)
  * `public-contract-matrix.test.ts`: **84/84 PASS**
  * `spot-color-dom.test.ts`: **35/35 PASS**
  * `color-resolver.test.ts`: **46/46 PASS**
  * `swatch-core-parity.test.ts`: **16/16 PASS**
  * `document-normalize-ink.test.ts`: **11/11 PASS**
  * `book-sync-drift.test.ts`: **6/6 PASS**
  * `book-normalize.test.ts`: **9/9 PASS**
  * `ink-alias.test.ts`: **1/1 PASS**
  * `tint.test.ts`: **2/2 PASS**
  * `text-color-inheritance.test.ts`: **9/9 PASS**
  * `long-doc-byte-identity.test.ts`: **3/3 PASS**
  * `canvas.element.test.ts`: **PASS**
  * `color-references.test.ts`: **39/40** (기존 실패 1건 미변경 기록 — `933`행 `replaceColorInDocumentData(baseDoc, "SpotA", "ProcessBlue").inkManager.inks.SpotX.aliasTo`: `isInvalidAliasTarget`이 `isValidCustomSpotAliasSwatch`를 통해 커스텀 `process` 스와치 `ProcessBlue`를 `aliasTo` 대상에서 의도적으로 제외하므로 `undefined` 반환)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)** (`packages/core` 무변경)
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git status --short packages/core` / `git -C packages/layout-element status --short dist/`: **둘 다 출력 0줄** (동결·미빌드 확인). 커밋/푸시 미수행.

---

## Patch 56.1 검증/패치 로그 — 신규 회귀·잔여 결함 5건 해소 및 Matrix F·H 완결 (2026-12-31)

* **기준**: 메인 `019e0b77` / 서브모듈 `packages/layout-element` `5b9a15c`
* **수정 내용 (`WU-P56.1-01` ~ `WU-P56.1-08`)**:
  * **`WU-P56.1-01` (`R56-01`, Medium)**: `color-references.ts:1231` 판 충돌 검사 가드를 `!isLinkedExternalWithoutSpotName`에서 `!canPreserveFromAsSpotName`으로 통일해 2-Phase 비대칭 해소.
  * **`WU-P56.1-02` (`R56-02`, Medium)**: `book-sync.ts`에 비변이 SSOT 헬퍼 `remapInkManagerByNfcMap`·`remapMixedInkGroupsByNfcMap` 추출(`synchronizeBookDocument` JSDoc 상단 배치) 및 `synchronizeBookDocument`·`planDocumentSyncEvents` 양쪽에 동일 적용해 `sync ↔ drift` 2-Phase 대칭화.
  * **`WU-P56.1-03` (`R56-03`, Medium)**: `frame.element.ts`·`td.element.ts` 호스트 `data-overprint` 동기화를 `resolveOptionalCssColor` + `_hasVisibleBorderColor()` 단일 경로로 통일하고 미사용 `resolveCssColorName` import 제거.
  * **`WU-P56.1-04` (`R56-04`, Low)**: `color-resolver.ts`에 `cloneSwatchSnapshot` 재귀 깊은 복사 헬퍼(`WeakMap` 순환 가드, 희소 배열, non-enum/accessor descriptor, 금지키 차단) 도입 및 `ColorResolver.init()` 단일화.
  * **`WU-P56.1-05` (`R56-05`, Low)**: `text-edit-controller.ts:2983` `_renderCompositionOverlay`에서 `isTextFillOverprintActive(rect.colorName ?? rect.color, rect.colorOverprint, rect.color)`로 `[Paper]` 차단 복구.
  * **`WU-P56.1-06` (Matrix F 신설 + B/C/D/E 보강)**: `public-contract-matrix.test.ts`에 `P56.1-M-B`~`P56.1-M-F` 추가(**89/89 PASS**).
  * **`WU-P56.1-07` (Matrix H 신설 + G/I/J 보강)**: `spot-color-dom.test.ts`에 `P56.1-M-G`/`M-H`/`M-J` 추가(**38/38 PASS**). (`resolveLineStyle`의 `MIN_LINE_STROKE_WIDTH_MM = 0.05` 클램핑 특성상 `strokeWidth: 0` 라인은 `0.05mm`로 렌더되며 SVG `<line>`과 `data-overprint`가 일치하고 `[None]`에서는 양쪽 모두 미렌더/미부여됨을 검증)
* **검증 결과 (정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
  * `pnpm --dir packages/layout-element tsc --noEmit`: Spot Color 변경 파일 0 errors (사전 존재 `image.element.ts:470` TS2820 제외)
  * `public-contract-matrix.test.ts`: **89/89 PASS**
  * `spot-color-dom.test.ts`: **38/38 PASS**
  * 기타 별색 스위트 10종(`color-resolver` 46, `book-sync-drift` 6, `book-normalize` 9, `document-normalize-ink` 11, `swatch-core-parity` 16, `ink-alias` 1, `tint` 2, `text-color-inheritance` 9, `long-doc-byte-identity` 3, `canvas.element` 등): **10/10 files PASS**
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)** (`packages/core` 무변경)
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core` / `git -C packages/layout-element status --short dist/`: **둘 다 출력 0줄** (동결·미빌드 확인). 커밋/푸시 미수행.

---

## Patch 56.2 검증/패치 로그 — `remapInkManagerByNfcMap` 금지키·null 프로토타입 가드 (`R56.1-01`) (2026-12-31)

* **기준**: 메인 `5ef37e4d` / 서브모듈 `packages/layout-element` `236675b`
* **수정 내용 (`WU-P56.2-01` ~ `WU-P56.2-03`)**:
  * **`WU-P56.2-01` (`R56.1-01`, Medium)**: `book-sync.ts` `remapInkManagerByNfcMap`에서 `remappedInks`를 `Object.create(null)`로 생성하고 `FORBIDDEN_INK_KEYS.has(k) || FORBIDDEN_INK_KEYS.has(mappedKey)` 가드 추가(`JSON.parse` 유래 `"__proto__"` own key의 프로토타입 오염 차단).
  * **`WU-P56.2-02`**: `public-contract-matrix.test.ts`에 `P56.2-M-E` 추가(`TargetOnly`는 유효 필드 `solidity: 0.7`로 검증).
  * **`WU-P56.2-03`**: Patch 56/56.1 `tsc --noEmit` 표기를 정정하고 3개 계획 문서에 Patch 56.2 로그 기록.
* **검증 결과**:
  * `pnpm --dir packages/layout-element vitest run src/engine/public-contract-matrix.test.ts src/engine/book-sync-drift.test.ts`: **PASS (2/2 files, 96/96 tests — `public-contract-matrix` 90/90, `book-sync-drift` 6/6)**
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS** (0 violations)


---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**

---

## Patch 57 검증/패치 로그 — 확정 결함 19건 근본 해소 및 계약 행렬 `P57-M-A`~`P57-M-J` (2026-12-31)

* **기준**: 메인 `9538c1ec` / 서브모듈 `packages/layout-element` `7283c90` (`packages/core`·`packages/imaging` 완전 동결, `dist/` 미빌드, 미커밋 작업트리)
* **작업 단위 (`WU-P57-01` ~ `WU-P57-18`, 확정 19건: High 4 · Medium 12 · Low 3)**:
  * **Track A (Color Engine & Overprint SSOT)**:
    * `WU-P57-01` (`P1A-01`, `P2A-07`): `color-resolver.ts` `_applyInkManagerOverridesToSpec` 단일판·`foldAllToProcess`를 `_resolveProcessSpec` SSOT로 통합(`fullPlateCmyk`+`scaleCmyk` 소수 정밀도 보존, exact 100% Black만 자동 오버프린트 발동). 기존 `P55.1-M-B` 기대값 `128` → `127.5` 정합.
    * `WU-P57-02` (`P1A-02`): `_collectMergedMixedInkComponents`에서 `existing.type === "spot" && prevTint === 0 && incomingTint > 0` 시 `base`/`baseName` 교체(`mergeDeviceNColorantEntry` 1:1 일치).
    * `WU-P57-03` (`P1A-03`, `P2A-08`): `rawEntry` 비시스템 스와치도 `cloneSwatchSnapshot` 반환; `_resolveBasePrintSpec` 별색 판정에 `name === name.trim()` 추가(`isSpot` 4-API 정렬).
    * `WU-P57-04` (`P1A-04 / P2B-01`): `utils/css-color.ts` `isNonOverprintableSwatch` SSOT 추가(`getPrintColorSpec` `none`/`paper` 차단) → `isVisibleColorOverprint`·`isTextFillOverprintActive` 통합.
  * **Track B (Book Sync & Reference Integrity)**:
    * `WU-P57-05` (`P1B-02` High): `book-sync.ts` `planColors` 강등 연쇄에 `validComponents.length > MAX_DEVICEN_CHANNELS` 추가.
    * `WU-P57-06` (`P2A-03` High): `planColors` 충돌 처리 — `incomingIsNfc || !existingIsNfc` 시 소스 키 승격+`nfcRemapMap` 등록, 타깃 NFC+소스 NFD 시 값 변경 반영(`updated` 발행)으로 `sync ↔ drift` 멱등성 보장.
    * `WU-P57-07` (`P2A-04` High): `planInkManager` 조기 반환을 `source === undefined && target === undefined`로 단순화하고 `source === undefined` 하단 가드로 정상 타깃의 불필요한 `unchanged` 이벤트 방지(신규 추가 `process` 스와치 충돌 `aliasTo` 해소).
    * `WU-P57-08` (`P1B-01`): `color-references.ts` `shouldPreserveLinkedExternalSpotName` SSOT 추출 → `renameColorInDocumentData`/`mergeColorsInDocumentData` 통합, `visitDocumentColorSlots` 내부 export 추가.
  * **Track C (Document Normalization)**:
    * `WU-P57-09` (`P2A-02`): `normalizeColorSetWithRemap`에서 `spotName` 생략 `base/spot` 키의 `normalizeSpotColorantName` 검증 추가(명시 `spotName` 슬래시 키 `"Brand/Red"` 보존).
    * `WU-P57-10` (`P2A-05`): `orderEntriesNfcFirst` SSOT 추출 → `normalizeColorSetWithRemap`·`normalizeInkManager` NFC 우선 정렬 및 `normalizeSpotPlateKey` 중복 제거.
    * `WU-P57-11` (`P2A-06`): `dedupedSpotRemap`으로 `mixedInkGroups`·`inkManager` 입력 및 `visitDocumentColorSlots` 문서 참조 슬롯 일괄 리매핑(중복 없을 시 호출 생략으로 레거시 `I1` 유지). 미사용 `normalizeColorSet` 정리.
  * **Track D (7-Layer Inheritance & Print/Canvas/DOM 3-Way Parity)**:
    * `WU-P57-12` (`P2B-02` High, `P2B-03`): `css-color.ts` `resolveTextFillCssColor` SSOT 추가(빈 이름 + 유한 `tint !== 100` → `[Black]`+`tint`, 100%/미지정은 `undefined` 상속 보존) → `column.element.ts`, `text-frame.element.ts`, `text-edit-controller.ts` 통합.
    * `WU-P57-13` (`P1C-01`): `text-frame.element.ts` `_renderColumnRules` 빈 `seg.color` + 빈 `effColor`에서도 `effText?.colorTint`/`colorOverprint` 상속.
    * `WU-P57-14` (`P1C-02`): 각주 구분선 `weightMm > 0` 가드를 `footnote-layout.ts`, `paragraph-canvas.ts`, `canvas.element.ts`(`_paintFootnoteRule`), `paragraph-print.ts` 4곳에 통일.
    * `WU-P57-15` (`P2B-04`): `text-frame-engine.ts` `_finalizeEffectiveTextStyle` SSOT 추출 → `effectiveTextStyle`·`getEffectiveStyleAt` 양쪽에서 `DEFAULT_TEXT_STYLE` 기본값(`colorTint: 100` 등) 복원.
    * `WU-P57-16` (`P1C-03`): `text-edit-controller.ts` 낙관적 장식선 `[None]`/`transparent` 시 `display: 'none'` 적용 및 빈 색상명 시 부모 `fillPaint`로 `isTextFillOverprintActive` 평가.
  * **테스트 행렬 (`WU-P57-17`)**:
    * `public-contract-matrix.test.ts`: `P57-M-A`~`P57-M-G`, `P57-M-J` 추가 (**98/98 PASS**).
    * `spot-color-dom.test.ts`: `P57-M-H`, `P57-M-I` 추가 (**40/40 PASS**).
* **검증 결과 (`WU-P57-18`, 정직한 기록)**:
  * `node packages/layout-element/scripts/verify-engine-dom-free.mjs`: **PASS (0 violations)**
  * `pnpm --dir packages/layout-element exec tsc --noEmit`: **PASS (0 errors)**
  * `layout-element` 스위트 (`public-contract-matrix` **98/98**, `spot-color-dom` **40/40**, `color-resolver` **46/46**, `book-sync-drift` **6/6**, `book-normalize` **9/9**, `document-normalize-ink` **11/11**, `text-color-inheritance` **9/9**, `long-doc-byte-identity`, `color-references` — 사전 존재 `color-references.test.ts:933` 1건 외 0 failures)
  * `pnpm --dir packages/core vitest run src/lib/cross-package-ssot-parity.test.ts`: **PASS (25/25)**
  * `pnpm --dir packages/pdf-renderer vitest run src/document-pdf/ink-plan/resolve-ink-plan.test.ts`: **PASS (52/52)**
  * `git diff --stat -- packages/core`: **0줄 (동결 유지)**
  * `git -C packages/layout-element status --short dist/`: **0줄 (미빌드 유지)**
