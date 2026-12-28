# 2026122806 — 별색(Spot Color) 지원 Phase 5: `layout-editor` UI · 프리플라이트 · CTS 격리

> **상태 (2026-12-28):** 계획. 구현 전. 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](https://www.google.com/search?q=.%2F2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **선행 조건:** Phase 2(`layout-element` 엔진 API 및 `color-references.ts`), Phase 4(DTP 컬러북/색상/외부 이미지 메타 API). **대상 패키지:** `@publix/ui` (`packages/ui`), `@publix/layout-editor` (`packages/layout-editor`), `@publix/dto` (`packages/dto/src/agent/`). **CTS 완전 격리:** `LayoutEditorFeatures.spotColorEditing` (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`). CTS(`apps/cts/layout`)에서는 별색/Tint/Overprint/Mixed Ink/Ink Manager/컬러북/외부 이미지 별색 UI 진입점이 **전면 비노출**되어야 한다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** \~40개 색상 소비처 중 일부만 수정하거나, Mixed Ink Group/Ink Manager/삭제 치환 다이얼로그/외부 배치 이미지 별색 연동을 생략하거나, CTS 게이팅 회귀 테스트를 빠뜨리는 행위를 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 소비처 목록

- `packages/layout-editor/docs/STYLE_AND_COLOR_EDITING.md`의 8개 불변식(`Seed-On-Open Only`, `No Auto-Reload During Editing`, `Explicit Admin Sync`, `DocumentResourcesContext` 단일 소스, `document-wins`, 2단계 스테이징→확정, 단일 Undo 스냅샷)을 100% 유지·확장한다.
- 현재 `packages/layout-editor/src/` 내 색상 소비처는 **약 40개 파일**이다:
  - 다이얼로그: `cmyk-swatch-dialog.tsx`, `column-setting-dialog.tsx`, `document-spec-dialog.tsx`, `frame-style-dialog.tsx`, `master-page-dialog.tsx`, `named-style-dialog.tsx`, `page-add-dialog.tsx`, `page-add-form.tsx`, `page-setting-dialog.tsx`, `td-style-dialog.tsx`, `text-style-dialog.tsx`, `use-page-style-options.ts`
  - 프레임: `frame-style-category-editor.tsx`, `frame-style.ts`, `frame-border-section.tsx`, `frame-fill-opacity-section.tsx`, `frame-line-section.tsx`, `frame-style-inspector-pane.tsx`
  - 텍스트: `character-basic-section.tsx`, `character-decoration-section.tsx`, `paragraph-list-section.tsx`, `section-shared.tsx`, `text-style-category-editor.tsx`, `text-style.ts`, `text-style-inspector-pane.tsx`
  - 리본/툴바: `frame-ribbon-group.tsx`, `line-ribbon-controls.tsx`, `ribbon-color-menu-items.tsx`, `shared.ts`, `table-ribbon-group.tsx`, `text-style-ribbon-group.tsx`, `editor-ribbon.tsx`
  - 코어/컨텍스트/프리플라이트: `layout-editor.tsx`, `layout-editor-utils.ts`, `document-resources-context.tsx`, `editor-resources.ts`, `preflight-context.ts`, `color-rules.ts`

---

## 2. 목표 및 완료 조건 (게이트 G5)

1. `@publix/ui`에 InDesign 표준 스와치 시각 프리미티브(`SwatchBadge`, `LabColorInputs`, `TintSlider`)가 추가되고 `DESIGNS.md` 토큰(`rounded-none`, `bg-popover`, `border-border`)을 100% 준수한다.
2. `layout-editor`에서 **InDesign 수준의 스와치/잉크 관리 워크플로 전체**가 동작한다:
   - Process/Spot 생성·전환, CMYK/Lab 편집
   - Tint Swatch 생성, Mixed Ink Swatch 생성, **Mixed Ink Group** 일괄 생성
   - **DTP 외부 배치 이미지/아트워크(PDF/EPS/AI/PSD/TIFF) 내장 별색 자동 수집**(링크 잠금 배지 표시, 링크 유지 중 삭제 방지, Ink Manager 별칭·개별 원색 변환 지원) 및 **그레이스케일/1비트 이미지 별색 착색 UI**
   - 업체 ACB 컬러북 브라우저에서 문서 스와치로 가져오기 & 문서 별색 `.acb` 내보내기
   - 스와치 삭제 시 **치환(Replace)**, **병합(Merge)**, **미사용 스와치 선택/정리**
   - **Ink Manager 다이얼로그**(개별/전체 Process 변환, Ink Aliasing, Standard Lab Values, Printing Order, Ink Type, Solidity, `[Black]` 100% 자동 오버프린트)
3. \~40개 색상 소비처가 단일 공용 컨트롤을 통해 Spot 배지, **Tint(0–100%)**, **Overprint 체크박스**를 일관되게 제공한다.
4. `packages/layout-editor/src/lib/preflight/rules/color-rules.ts`에 별색 프리플라이트 규칙 8종(외부 배치 이미지 별색 충돌·미매핑 포함)이 추가·보강된다.
5. `NEWSPAPER_PROFILE`(`spotColorEditing: false`) 회귀 테스트에서 CTS UI에 별색 요소가 0건 노출된다.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC05-01: 공용 스와치 UI 프리미티브 (`@publix/ui`)

- **신규 파일**:
  - `packages/ui/src/components/ui/swatch-badge.tsx` — Process(4분할 사각), Spot(사각 안 원), Lab(삼각/L 아이콘), Tint(`%` 라벨), Mixed Ink(다중 잉크 겹침 아이콘), Linked External Spot(링크 잠금 아이콘), `[Registration]`(십자 타겟), `[Paper]`, `[None]`(빨간 사선) 아이콘.
  - `packages/ui/src/components/ui/lab-color-inputs.tsx` — `L`(0–100), `a`(-128–127), `b`(-128–127) `UnitInput` + D50→sRGB 미리보기 + `outOfGamut` 경고 아이콘.
  - `packages/ui/src/components/ui/tint-slider.tsx` — 0–100% 슬라이더 + `UnitInput`, 백지 기준 불투명 농도 그라디언트 트랙.
- **수정 파일**:
  - `packages/ui/src/index.ts` (export 추가)

### WU-SC05-02: 피처 플래그 · `DocumentResourcesContext` · 호스트 어댑터 포트

- **수정 파일**:
  - `packages/layout-editor/src/components/features/features.ts`:
    - `spotColorEditing?: boolean` 추가 (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: false`).
  - `packages/layout-editor/src/contexts/document-resources-context.tsx`:
    - `ColorOption` 타입 확장: `kind`, `colorType`, `colorModel`, `spotName`, `systemRole`, `isSpot`, `linkedExternal`, `parentName`, `tint`, `bookRef`, `previewHex`.
    - `mixedInkGroups`, `inkManager`, `openInkManagerDialog`, `openColorBookDialog` 제공.
  - `packages/layout-editor/src/lib/editor-resources.ts`:
    - 선택적 호스트 포트 추가: `loadColorBooks?()`, `searchColorBookEntries?(bookUid, query)`, `exportSwatchesAsAcb?(payload)`, `inspectPlacedArtworkSpots?(imageUrl)`.
  - `packages/layout-editor/src/components/util/layout-editor-utils.ts`:
    - `colorSwatchSetToOptions`, `seedStyleResourcesIfMissing`, `mergePlacedSpotInksIntoDocument` 확장(기존 `document-wins` 불변식 보존).

### WU-SC05-03: 통합 스와치 관리 다이얼로그 전면 개편 (`cmyk-swatch-dialog.tsx`)

- **수정 파일**:
  - `packages/layout-editor/src/components/dialog/cmyk-swatch-dialog.tsx`
  - `packages/layout-editor/src/components/layout-editor.tsx` (`commitStyleResourcesChange`가 `colors`, `mixedInkGroups`, `inkManager`, `renamedColors[]`, `replacedColors[]`, `mergedColors[]`를 단일 Undo 스냅샷으로 원자 커밋; DTP 이미지 배치 시 `placedSpotInks` 자동 수집해 `linkedExternal: true` 스와치 등록)
- **신규 파일**:
  - `packages/layout-editor/src/components/dialog/swatch-delete-replace-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/mixed-ink-swatch-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/mixed-ink-group-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/ink-manager-dialog.tsx`
  - `packages/layout-editor/src/components/dialog/editor-color-book-dialog.tsx`
- **상세 동작 계약**:
  1. **시스템 예약 스와치 4종**(`[None]`, `[Paper]`, `[Black]`, `[Registration]`): 목록 최상단 고정, 편집/삭제/이름변경 비활성.
  2. **외부 배치 링크 별색 (`linkedExternal === true`)**: 배치된 PDF/EPS/AI/PSD/TIFF에서 자동 수집된 별색은 링크 배지를 표시하며, 해당 이미지가 문서에 배치되어 있는 동안 삭제 버튼을 비활성화(툴팁: "배치된 외부 이미지에서 사용 중인 별색입니다. Ink Manager에서 별칭 매핑 또는 원색 변환을 설정할 수 있습니다"). 해당 이미지가 모두 삭제되면 잠금이 해제되어 일반 스와치로 정리 가능.
  3. **2단계 스테이징→확정 모델 유지**: `적용`은 로컬 스테이징 반영, `저장`이 문서에 단일 Undo 스냅샷으로 확정.
  4. **삭제 시 치환(`SwatchDeleteReplaceDialog`)**: `countSwatchReferences(doc, name)` 호출 → 참조 ≥ 1이면 반드시 대체 스와치 선택 후 `replaceColorInDocumentData` 실행(고아 참조 생성 금지).
  5. **병합(`Merge Swatches`)**: 2개 이상 선택 → 첫 번째 스와치를 대상으로 `mergeColorsInDocumentData` 실행.
  6. **미사용 스와치 선택**: `findUnusedSwatches(doc)` 결과 자동 하이라이트 및 일괄 삭제 지원.
  7. **Mixed Ink Swatch / Mixed Ink Group**:
     - Mixed Ink Group: 최소 1개 별색 + 추가 Process/Spot 선택, 각 잉크별 `Initial %`, `Repeat`, `Increment %` 입력 → 생성될 조합 수 실시간 계산(최대 256개 상한 가드) → 미리보기 테이블 확인 후 일괄 등록.
  8. **Ink Manager 다이얼로그**:
     - 현재 문서 네이티브 오브젝트 + 배치된 외부 이미지에 존재하는 **모든 별색** 목록 표시(외부 링크 출처 배지 포함).
     - `모든 별색을 원색으로 변환(All Spots to Process)` 체크박스.
     - `별색에 표준 Lab 값 사용(Use Standard Lab Values for Spots)` 체크박스.
     - `[Black] 100% 자동 오버프린트` 체크박스.
     - 잉크별: `원색 변환` 토글, `잉크 별칭(Alias To)` 드롭다운(순환 방지), `인쇄 순서(Printing Order)` 위/아래 이동, `잉크 타입(Ink Type)`, `불투명도(Solidity)`.
  9. **컬러북 가져오기 / `.acb` 내보내기**: `editor-color-book-dialog.tsx`에서 호스트 API로 업체 컬러북 검색·선택 → 문서 `colors`에 편입.

### WU-SC05-04: \~40개 색상 소비처 단일 공용 컨트롤 연동 및 이미지 별색 착색 UI

- **공용 컨트롤 수정**:
  - `packages/layout-editor/src/components/ribbon/ribbon-color-menu-items.tsx`:
    - `SwatchBadge` 표시, `[None]`/`[Paper]`/`[Black]`/`[Registration]` 상단 고정, Spot/MixedInk 구분선, `features.spotColorEditing === true`일 때 하단 **`TintSlider`(0–100%)** 및 **`Overprint` 체크박스** 통합 제공.
- **소비처 전수 연동 (누락 0건)**:
  - **텍스트**: `character-basic-section.tsx`, `character-decoration-section.tsx`, `text-style-ribbon-group.tsx`, `text-style-inspector-pane.tsx`, `text-style-dialog.tsx`, `named-style-dialog.tsx`, `text-style.ts` (`colorTint`/`colorOverprint` 및 밑줄/취소선/외곽선별 tint/overprint).
  - **프레임·선**: `frame-fill-opacity-section.tsx`, `frame-border-section.tsx`, `frame-line-section.tsx`, `frame-ribbon-group.tsx`, `line-ribbon-controls.tsx`, `frame-style-inspector-pane.tsx`, `frame-style-dialog.tsx`, `frame-style.ts`.
  - **이미지 프레임 (그레이스케일/1비트 별색 착색)**: 이미지 인스펙터/리본에 `isGrayscaleOrBitmap === true && features.spotColorEditing === true`일 때 **`이미지 별색 착색(Colorize)`** 스와치 선택기 + `TintSlider` + `Overprint` 체크박스 제공(`ImageData.colorizeColor`/`colorizeTint`/`colorizeOverprint`). 배치된 이미지에 `placedSpotInks`가 있으면 내장 별색 칩 목록을 읽기 전용으로 표시.
  - **표**: `table-ribbon-group.tsx`, `td-style-dialog.tsx`.
  - **페이지·마스터·규격·단 구분선**: `column-setting-dialog.tsx`, `document-spec-dialog.tsx`, `master-page-dialog.tsx`, `page-add-dialog.tsx`, `page-setting-dialog.tsx`.
  - **에이전트 DTO**: `packages/dto/src/agent/tool-catalog.ts`에 `tint`, `overprint`, `colorizeColor`, `colors` 확장 스키마 설명 추가.

### WU-SC05-05: 프리플라이트 별색 규칙 확장 (`color-rules.ts`)

- **수정 파일**:
  - `packages/layout-editor/src/lib/preflight/rules/color-rules.ts`
  - `packages/layout-editor/src/lib/preflight/rules/color-rules.test.ts`
  - `packages/layout-editor/src/lib/preflight/preflight-profiles.ts` (`dtp` 프로필에 `maxSpotInks` 임계값 추가)
- **신규/보강 규칙 8종**:
  1. `color-spot-ink-limit` (`warning`, `dtp`): 유효 별색판 수(네이티브 + 외부 배치 이미지 포함, Aliasing·Process 변환 반영 후)가 한계 초과 시 검출.
  2. `color-spot-name-conflict` (`error`, `dtp`): 서로 다른 스와치가 동일 `spotName`에 다른 CMYK/Lab 정의를 가질 때 검출.
  3. `color-external-spot-conflict` (`warning`, `dtp`): DTP 배치 PDF/EPS/PSD/TIFF의 내장 별색 대체 색값이 문서의 동명 별색 스와치와 ΔE 또는 CMYK 임계치 이상 다를 때 검출(출력 시 문서 정의로 통일됨을 안내).
  4. `color-external-spot-unmapped` (`info`, `dtp`): DTP 배치 외부 아트워크에 문서 스와치에 없는 별색 잉크가 포함되어 출력 판 수가 늘어남을 안내.
  5. `color-spot-with-transparency` (`warning`, `dtp`): 별색 객체에 `opacity < 1` 또는 `backgroundOpacity < 1` 적용 시 평탄화 주의 경고.
  6. `color-high-tac` 보강: 순수 별색은 Process CMYK 4채널 TAC 오탐에서 제외.
  7. `color-registration-usage` (`warning`, `dtp`): 본문/일반 프레임에 `[Registration]` 사용 시 잉크 400% 사고 경고.
  8. `color-black-overprint-mismatch` (`info`, `dtp`): K100 소형 텍스트에 `overprint: false`가 강제 지정된 경우 안내.

### WU-SC05-06: CTS 격리 및 종단 간 회귀 테스트

- **신규/수정 테스트**:
  - `packages/layout-editor/src/components/dialog/spot-color-editing.test.tsx` (신규)
  - `packages/layout-editor/src/components/dialog/style-and-color-editing.test.tsx` (기존 유지 + 회귀 확장)
- **필수 검증 시나리오**:
  1. `NEWSPAPER_PROFILE` (`spotColorEditing: false`): 별색/Tint/Overprint/Mixed Ink/Ink Manager/컬러북/이미지 착색 UI 요소 0건.
  2. `DTP_PROFILE` (`spotColorEditing: true`): 컬러북 가져오기 → 프레임 40% Tint + 텍스트 Overprint → 저장 → Undo/Redo 복원.
  3. DTP 외부 별색 PDF/PSD 배치 → `linkedExternal` 스와치 자동 등록 & 삭제 잠금 → Ink Manager에서 문서 별색으로 Aliasing → 이미지 삭제 후 잠금 해제 확인.
  4. Mixed Ink Group 2×2 생성 → 부모 별색 이름 변경 → 자식 Mixed Ink 참조 자동 갱신.
  5. 사용 중인 별색 삭제 → 치환 다이얼로그 → 치환 완료 후 프리플라이트 `color-missing-swatch` 0건.
  6. Ink Manager Aliasing 및 `All Spots to Process` 저장·재오픈 보존.

---

## 4. 검증 게이트 (G5)

```bash
cd packages/ui && pnpm tsc --noEmit
cd packages/dto && pnpm tsc --noEmit && pnpm vitest run
cd packages/layout-editor && pnpm tsc --noEmit && pnpm vitest run src/components/dialog/spot-color-editing.test.tsx src/components/dialog/style-and-color-editing.test.tsx src/lib/preflight/rules/color-rules.test.ts
cd apps/dtp/layout && pnpm tsc --noEmit
cd apps/cts/layout && pnpm tsc --noEmit
```

---

## 5. 금지 사항 (DO NOT)

1. `NEWSPAPER_PROFILE`에서 별색 관련 버튼·체크박스·입력창이 단 1개라도 노출되게 하지 않는다.
2. `STYLE_AND_COLOR_EDITING.md`의 `document-wins` / `No Auto-Reload During Editing` 불변식을 깨뜨리지 않는다.
3. 사용 중인 스와치(외부 배치 링크 별색 포함)를 치환 절차 없이 강제 삭제해 고아 참조를 만들지 않는다.
4. `SelectValue`에 라벨 없이 value만 렌더링하지 않는다(`RULES.md#select`).
