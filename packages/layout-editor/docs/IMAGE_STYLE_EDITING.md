# @publix/layout-editor — 이미지 스타일 편집 (Image Style Editing)

**상태:** 구현 완료 (2026-12-06)
**관련:** `layout-element` [`ENGINE.md`](../../layout-element/docs/ENGINE.md) §25 (이미지 콘텐츠 반전·개별 회전 — 엔진 계약) · [`EDITING_IMAGE.md`](../../layout-element/docs/EDITING_IMAGE.md) (이미지 편집 모드) · [`FRAME_PROPERTIES.md`](./FRAME_PROPERTIES.md) (프레임 속성 편집)

이미지 프레임의 **맞춤(`objectFit`)·위치·크기·오버랩 패딩·오버랩 모드·좌우/상하 반전(`flipX`/`flipY`)·개별 회전(`rotation`)** 을 리본(`ImageStyleRibbonGroup`)과 우클릭 다이얼로그(`ImageStyleDialog`)로 편집한다.

> 구 `docs/IMAGE_TRANSFORM_DESIGN.md`(이미지 좌우/상하 반전 `flipX`/`flipY` 및 프레임 독립 개별 회전 `rotation` 설계·작업 분할)는 구현·검증 완료 후 **본 문서(UI 계약)와 `layout-element` `ENGINE.md` §25(엔진 계약)로 흡수·제거**되었다. pdf-gen 출력 패리티는 `ENGINE.md` §25.6, 에이전트 DTO는 §5(본 문서)에 기록한다.

---

## 1. 타입 (`image-style-dialog.tsx`)

```ts
export type TextWrapOffset = { top: number; right: number; bottom: number; left: number };

export type ImageStyle = {
  objectFit: ImageObjectFit;
  x?: number; y?: number; width?: number; height?: number;
  textWrapMode: TextWrapMode;
  textWrapOffset: TextWrapOffset;
  flipX: boolean;
  flipY: boolean;
  rotation: number;
};

export type PartialImageStyle = { [K in keyof ImageStyle]?: ImageStyle[K] };
```

`flipX`/`flipY`/`rotation`은 `ImageData`의 `flipX`/`flipY`/`rotation`(omit-when-false / omit-when-zero)에 대응한다. `PartialImageStyle`은 mapped type이므로 3필드가 자동 반영된다. 반전·개별 회전은 프레임 회전(`FrameData.rotation`)과 무관한 **이미지 콘텐츠 전용 변환**이다.

## 2. 선택 스타일 추출·적용 (`layout-editor-utils.ts`)

- **`computeSelectionImageStyle`**: 첫 이미지에서 `flipX: first.flipX`, `flipY: first.flipY`, `rotation: first.rotation`으로 초기화한다. 다중 선택 루프에서 `next.flipX !== el.flipX`이면 `delete next.flipX`, `flipY`/`rotation`도 동일(혼합 상태 → `undefined`).
- **`applyPopoverImageStyle`**: `case 'flipX': el.flipX = value as boolean; break;` / `case 'flipY': el.flipY = value as boolean; break;` / `case 'rotation': el.rotation = value as number; break;`. 회전 각도 정규화(`[-180, 180)`)는 엔진 setter가 수행한다.

## 3. 리본 (`ImageStyleRibbonGroup`, `image-style-ribbon-group.tsx`)

`배치`(objectFit·X/Y/W/H) · `변형`(반전·회전) · `오버랩`(모드·4방향 패딩) 3개 `RibbonGroup`으로 구성된다.

- **반전 토글 (2개)**: `RibbonToggleButton` — `좌우 반전`(`FlipHorizontal2`, `active={imageStyleProp?.flipX === true}`), `상하 반전`(`FlipVertical2`, `active={imageStyleProp?.flipY === true}`). 클릭 시 `handleChange('flipX'/'flipY', !(imageStyleProp?.flipX/flipY === true))`. 혼합 상태(`undefined`)에서 클릭하면 `true`로 설정된다.
- **개별 회전 제어**:
  - `RibbonUnitInput`: `value={typingState.rotation}`, `unit="°"`, `min={-360}`, `max={360}`, `step={1}`, `maxDecimalDigits={1}`, `aria-label="이미지 개별 회전 각도"`, `onValueChange` 시 `handleChange('rotation', normalizeRotationDeg(v))`.
  - 빠른 90° 회전 버튼: `반시계 90°`(`RotateCcw`, `handleRotateBy(-90)`), `시계 90°`(`RotateCw`, `handleRotateBy(90)`) — `handleRotateBy(delta)`는 `normalizeRotationDeg((imageStyleProp?.rotation ?? 0) + delta)`.
  - `회전 0°` 초기화 버튼: `disabled={disabled || (imageStyleProp?.rotation ?? 0) === 0}`, `handleChange('rotation', 0)`.
- 모든 버튼·입력에 `onMouseDown={preventFocus}`를 적용해 편집기 선택 포커스를 빼앗지 않는다(`preventFocus`는 `preventDefault` + `stopPropagation` — 포커스 이동 시 `EditManager`가 textEditMode를 비활성화하는 것 방지).

## 4. 다이얼로그 (`ImageStyleDialog`, `image-style-dialog.tsx`)

우클릭 "이미지 속성" 다이얼로그. 리본과 **동일한** `flipX`/`flipY`/`rotation`을 편집해 리본/다이얼로그 간 기능 불일치를 제거한다.

- `objectFit === 'none'`일 때만 X/Y/너비/높이 필드를 노출한다(다른 objectFit은 엔진이 자동 계산).
- 변형 섹션: `좌우`/`상하` 반전 버튼(`flipX`/`flipY` 토글, `variant`로 활성 표시) + `반시계 90°`/`시계 90°` 회전 버튼 + 각도 `UnitInput`(`unit="°"`, `step={1}`, `min={-360}`, `max={360}`).
- `handleConfirm`에서 변경된 필드만 `PartialImageStyle`로 방출한다(`flipX`/`flipY`는 `localImageStyle`의 정의된 값, `rotation`은 `normalizeRotationDeg(typingState.rotation)`).

## 5. 에디터 커맨드 & 에이전트 DTO

- **`editor-commands.ts`**: 이미지 업데이트 실행 시 `prior` 스냅샷에 `flipX`/`flipY`/`rotation`을 기록해 Undo/Redo 복원을 지원하고, 적용 시 `image.flipX`/`image.flipY`/`image.rotation`을 설정한다.
- **`@publix/dto` `layout-op.schema.ts`** (`update_image` op): `flipX: z.boolean().optional()`, `flipY: z.boolean().optional()`, `rotation: z.number().min(-360).max(360).optional()`.

## 6. DO NOT

1. `packages/layout-element/`의 이미지 타입·엔진을 수정하지 않는다(승인 영역 — 엔진 계약은 `ENGINE.md` §25).
2. 반전·개별 회전을 프레임 회전(`FrameData.rotation`) 경로로 흘리지 않는다 — `ImageData.flipX`/`flipY`/`rotation`만 사용한다.
3. 혼합 선택에서 `flipX`/`flipY`/`rotation`을 임의 기본값(`false`/`0`)으로 폴백해 `undefined` 혼합 상태를 지우지 않는다.
4. 리본과 다이얼로그 간 반전·회전 동작을 불일치시키지 않는다(동일 필드·동일 정규화).
5. 이미지 개별 회전 각도 입력에 `normalizeRotationDeg`를 우회해 엔진 정규화 범위 밖 값을 고착시키지 않는다.

## 7. 검증

`pnpm vitest run` (패키지) — `src/components/ribbon/image-style-ribbon-group.test.tsx`(버튼 토글·각도 입력·90° 회전·혼합 선택 상태).
