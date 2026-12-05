# 이미지 상하/좌우 반전 및 개별 회전 구현 설계서

> **목적:** `docs/DTP_INDESIGN_GAP_ANALYSIS.md` §4.1에 정의된 **이미지 좌우/상하 반전(`flipX`/`flipY`) 및 프레임과 독립된 이미지 콘텐츠 개별 회전(`rotation`)**을 `layout-element` 엔진/DOM, 오버랩 엔진, `apps/pdf-gen`, `layout-editor` 리본 UI 및 다이얼로그/에디터 커맨드 전 계층에 걸쳐 **근사·중복·임시방편 없이** 근본적으로 구현하기 위한 상세 설계 및 작업 분할(Work Unit) 명세.
>
> **선행 조건:** `packages/layout-element/` 수정이 포함되므로, 구현 착수 전 `AGENTS.md` 규정에 따라 패키지 변경 승인을 확인해야 한다.

---

## 1. 핵심 설계 원칙 및 계약

1. **단일 진실 소스(Single Source of Truth) — 엔진 우선 & DOM-Node 패리티**
   - 이미지 콘텐츠 아핀 변환 행렬(`buildImageContentTransform`)은 `packages/layout-element/src/engine/affine-transform.ts`에 단일 소스로 정의한다.
   - 브라우저 `<canvas>`(`LayoutImageElement._drawImage`), 오버랩 판정(`overlap-engine.ts` / `paragraph-overlap.ts`), PDF 출력(`apps/pdf-gen/src/lib/image-to-pdf-snippet.ts`)은 모두 동일한 수학적 정의를 소비한다.
2. **직렬화 Byte-Identity (`omit-when-*` 규약)**
   - `flipX`: `false` 또는 `undefined`이면 직렬화(`extractData`)·해시(`overlayHashKey`)·PDF 연산자에서 **완전 생략**한다 (`omit-when-false`).
   - `flipY`: `false` 또는 `undefined`이면 완전 생략한다 (`omit-when-false`).
   - `rotation`: `0`, `undefined`, 비유한수이면 완전 생략하며, 유효 값은 기존 `normalizeRotationDeg`로 `[-180, 180)` 범위에 정규화한다 (`omit-when-zero`).
   - 기존 반전/회전 미사용 문서의 직렬화 JSON, 오버랩 결과, PDF 바이트는 1바이트도 변하지 않아야 한다.
3. **근사 구현 및 중복 구현 금지**
   - `rgbaData` 픽셀 버퍼를 반전/회전으로 재샘플링(변이)하지 않는다. `rgbaData`는 항상 원본 이미지의 무변환 픽셀을 유지하고, 모든 기하·오버랩·렌더는 아핀 변환 행렬 $T_{\text{img}}$ 로 정직하게 사상한다.
   - `paragraph-overlap.ts`의 기존 `rotatedPixelTextWrap`에 있던 `textWrapOffset` 수평 근사(라인 590)를 제거하고, 4방향(`top`/`right`/`bottom`/`left`) 타원 패딩을 변환 공간에서 정직하게 계산하도록 통합 리팩터링한다.
   - `ImageData.rotation`과 `FrameData.rotation`은 완전히 독립적이다. 프레임 회전은 `FrameEngine.absTransformS`가, 이미지 개별 회전은 `ImageEngine` 콘텐츠 변환이 각각 담당하며, 합성 순서가 명확히 분리된다.

---

## 2. 수학적 모델: 이미지 콘텐츠 아핀 변환 ($T_{\text{img}}$)

### 2.1 좌표 공간 및 중심점

- `ImageEngine.displayRect`는 소유 프레임의 스켈레톤 지면 절대 공간($S$)에서 반전·회전 **적용 전**의 기준 사각형 $(dx, dy, dw, dh)$ 를 나타낸다.
- 이미지의 반전(`flipX`, `flipY`)과 개별 회전(`rotation` = $\theta_{\text{img}}$)은 항상 **`displayRect`의 기하학적 중심** $(cx, cy)$ 를 기준으로 수행한다:
  $$cx = \text{displayRect.absLeft} + \frac{\text{displayRect.absWidth}}{2}, \qquad cy = \text{displayRect.absTop} + \frac{\text{displayRect.absHeight}}{2}$$

### 2.2 변환 행렬 및 합성 순서

- 화면(y-down) 규약에서 양의 각도 $\theta$ 는 시계 방향 회전이다(`affine-transform.ts`와 동일).
- $s_x = \text{flipX} ? -1 : 1$, $s_y = \text{flipY} ? -1 : 1$ 로 정의할 때, 이미지 로컬 반전을 먼저 적용하고 그 위에 이미지 개별 회전을 적용한다:
  $$T_{\text{img}} = \text{Translate}(cx, cy) \circ R(\theta_{\text{img}}) \circ \text{Scale}(s_x, s_y) \circ \text{Translate}(-cx, -cy)$$
- 행렬 성분(`AbsTransform`: $x' = a x + c y + e$, $y' = b x + d y + f$):
  - $M = R(\theta_{\text{img}}) \cdot \text{diag}(s_x, s_y)$:
    $$a = s_x \cos\theta_{\text{img}}, \quad b = s_x \sin\theta_{\text{img}}, \quad c = -s_y \sin\theta_{\text{img}}, \quad d = s_y \cos\theta_{\text{img}}$$
  - 병진 성분:
    $$e = cx - (a \cdot cx + c \cdot cy), \quad f = cy - (b \cdot cx + d \cdot cy)$$
- **직교성(Orthogonality) 보존:** $s_x, s_y \in \{-1, +1\}$ 이므로 $M^T M = I$ 가 항상 성립한다($\det(M) = s_x s_y = \pm 1$). 따라서 기존 `inverseTransform(t)`(`M⁻¹ = Mᵀ`)가 반전이 포함된 $T_{\text{img}}$ 및 합성 변환 $T_{\text{total}} = T_{\text{frameRel}} \circ T_{\text{img}}$ 에 대해서도 **나눗셈 없이 100% 정확한 역변환**을 제공한다.
- **주의 (`isTranslationOnly` 판정):**
  - 기존 `affine-transform.ts`의 `isTranslationOnly(t)`는 `t.a > 0 && |b| <= ε && |c| <= ε`만 검사하므로, `flipX=false, flipY=true, θ=0`일 때 `a=1, d=-1`을 병진 전용으로 오판할 위험이 있다.
  - 따라서 `t.d > 0` 조건을 추가하여 `a > 0 && d > 0 && |b| <= ε && |c| <= ε`로 강화한다(회전 전용 행렬에서는 `a === d`이므로 기존 회전 동작과 100% 동일하며, `flipY` 단독 반전을 안전하게 구분한다).

### 2.3 DOM Canvas / PDF CTM 대응

| 계층 | 원점 기준 | 변환 순서 | 비고 |
| --- | --- | --- | --- |
| **Engine (`S` 공간)** | `(cx, cy)` (mm) | `Translate(cx, cy) ∘ R(θ) ∘ Scale(sx, sy) ∘ Translate(-cx, -cy)` | `buildImageContentTransform` |
| **DOM Canvas** | `(cxPx, cyPx)` (`contentAbsRect` 기준 px) | `ctx.translate(cxPx, cyPx)` → `ctx.rotate(θ_rad)` → `ctx.scale(sx, sy)` → `drawImage(..., -dw/2, -dh/2, dw, dh)` | `LayoutImageElement._drawImage` |
| **PDF Snippet** | `(cxPt, cyPt)` (snippet y-up pt) | `translate(cxPt, cyPt)` → `rotateDegrees(-θ)` → `scale(sx, sy)` → `translate(-cxPt, -cyPt)` | `imageToPdfSnippet` (클립 패스 `dValue` + `drawPage` 모두에 적용) |

> **PDF 핵심 포인트:** `imageToPdfSnippet`은 페이지 크기가 곧 소유 프레임의 `contentAbsRect` 클립 영역이므로, 스니펫 내부에서 `pushGraphicsState()` 직후에 위 CTM을 적용하면 **벡터 클리핑 패스(`dValue`)와 이미지 Form XObject(`drawPage`)가 동시에 정확히 반전·회전**되고, 프레임 경계 클리핑(`pageWidthPt × pageHeightPt`), `clipBorderRadius`, `clipShape: 'ellipse'`, 프레임 `rotation`은 바깥(`overlayImageOnPdf`)에서 그대로 유지된다.

---

## 3. 계층별 현재 소스 분석 및 변경 설계

### 3.1 `packages/layout-element` 타입 및 정규화

1. **`src/types/layout/image.type.ts` (`ImageData`)**
   - 추가 필드:
     - `flipX?: boolean;` — 좌우 반전 (`omit-when-false`, 기본값 `false`)
     - `flipY?: boolean;` — 상하 반전 (`omit-when-false`, 기본값 `false`)
     - `rotation?: number;` — 이미지 콘텐츠 개별 회전 각도(도, `[-180, 180)`, `omit-when-zero`, 기본값 `0`)
2. **`src/engine/types.ts` (`ImageEngineData`, `ImageEngineRef`)**
   - `ImageEngineData`에 `flipX?: boolean`, `flipY?: boolean`, `rotation?: number` 추가.
   - `ImageEngineRef`에 `readonly flipX?: boolean`, `readonly flipY?: boolean`, `readonly rotation?: number` 추가 (`overlayHashKey` 및 `paragraph-overlap` 소비용).
3. **`src/types/edit/layout.type.ts` (`ImagePropertyName`)**
   - `'x' | 'y' | 'width' | 'height' | 'objectFit' | 'flipX' | 'flipY' | 'rotation'`으로 확장.
4. **`src/react/components/layout-image.tsx` (`LayoutImageProps`)**
   - `flipX?: boolean`, `flipY?: boolean`, `rotation?: number` prop 전달 추가.
5. **`src/utils/clone-layout-data.ts`**
   - `cloneLeafDataWithNewIds`의 `'image'` 케이스는 `{ ...data, id: genUUID() }`이므로 `flipX`/`flipY`/`rotation`이 자동 보존됨(확인 완료).

### 3.2 `packages/layout-element/src/engine/affine-transform.ts`

- `isTranslationOnly(t, epsilon = 1e-9)`: `t.a > 0 && t.d > 0 && Math.abs(t.b) <= epsilon && Math.abs(t.c) <= epsilon`으로 보완(180° 및 `flipY` 단독 반전 방어).
- 신규 순수 함수 `buildImageContentTransform(displayRect: AbsRect, flipX?: boolean, flipY?: boolean, rotationDeg?: number): AbsTransform`:
  - `!flipX && !flipY && (!rotationDeg || Math.abs(rotationDeg) <= 1e-9)`이면 `identityTransform()` 반환.
  - 그렇지 않으면 §2.2 공식을 적용한 `AbsTransform` 반환.
- 신규 순수 함수 `clipConvexPolygonToRect(poly: readonly AbsTransformPoint[], rect: AbsRect): AbsTransformPoint[]`:
  - Sutherland-Hodgman 알고리즘으로 임의의 볼록 사각형(회전된 `displayRect` 쿼드)을 축 정렬 사각형(`contentAbsRect`)으로 클리핑한다.
  - `'bounding-box'` 모드에서 `image.rotation !== 0`일 때 **근사 AABB가 아닌 실제 보이는 클리핑 다각형**을 계산하기 위해 사용한다.

### 3.3 `packages/layout-element/src/engine/image-engine.ts` & `frame-engine.ts`

1. **`ImageEngine`**
   - 정규화 헬퍼(모듈 내부):
     - `normalizeImageFlip(v?: boolean): boolean | undefined` → `v === true ? true : undefined` (`omit-when-false`)
     - `normalizeImageRotation(v?: number): number | undefined` → 비유한수/0이면 `undefined`, 그 외 `normalizeRotationDeg(v)` (`[-180, 180)`, `-0` 방지 및 `0`이면 `undefined`, `omit-when-zero`).
   - 생성자/`set data`: `_data` 저장 시 위 정규화 적용.
   - Getter/Setter:
     - `get flipX(): boolean` (`this._data.flipX === true`), `set flipX(v: boolean | undefined)`
     - `get flipY(): boolean` (`this._data.flipY === true`), `set flipY(v: boolean | undefined)`
     - `get rotation(): number` (`this._data.rotation ?? 0`), `set rotation(v: number | undefined)`
     - 변경 시 `_dirty = true` 설정(기존 `objectFit`/`x`/`y` setter 계약과 동일). 참고: `displayRect`는 변환 전 기준 rect이므로 `_displayRectDirty`는 건드리지 않아도 되나, `contentTransform` 캐시를 둔다면 해당 캐시만 무효화한다.
   - `get contentTransform(): AbsTransform`: `buildImageContentTransform(this.displayRect, this._data.flipX, this._data.flipY, this._data.rotation)`.
   - `get extractData(): ImageData`:
     - `...(this._data.flipX ? { flipX: true } : {})`
     - `...(this._data.flipY ? { flipY: true } : {})`
     - `...(this._data.rotation !== undefined && this._data.rotation !== 0 ? { rotation: this._data.rotation } : {})`
     - 기본값(`false`, `false`, `0`)일 때는 키 자체를 방출하지 않아 기존 문서와 **100% byte-identical**.
   - `flipLayout(axis: 'horizontal' | 'vertical' | 'both', containerWidth: number, containerHeight: number): void`:
     - `horizontal` / `both`: `flipX` 토글, `objectFit === 'none'`이면 `x` 대칭 이동(`containerWidth - (x ?? 0) - (width ?? originalWidth ?? 0)`).
     - `vertical` / `both`: `flipY` 토글, `objectFit === 'none'`이면 `y` 대칭 이동(`containerHeight - (y ?? 0) - (height ?? originalHeight ?? 0)`).
     - 한 축만 반전(`horizontal` 또는 `vertical`)된 경우 `rotation = normalizeImageRotation(-(this.rotation))` (거울 반전 시 회전 각도 부호 반전).
   - `buildPrintPostData`: `this.extractData`를 소비하므로 `data.flipX`, `data.flipY`, `data.rotation`이 자동 포함된다(기본값 시 생략).
2. **`FrameEngine` (`frame-engine.ts`)**
   - `_buildImageEngine`: `imgData.flipX`, `imgData.flipY`, `imgData.rotation`을 `imgEngine.data` / `ImageEngine.create`에 전달.
   - `flipLayout`: 자식 순회 루프(라인 2625)에 `else if (child instanceof ImageEngine) { child.flipLayout(axis, childContainer.innerWidth, childContainer.innerHeight); }` 추가.

### 3.4 `packages/layout-element/src/components/layout/image.element.ts`

- Private 필드: `_flipX?: boolean`, `_flipY?: boolean`, `_rotation?: number`.
- `data` setter: `_flipX = data.flipX`, `_flipY = data.flipY`, `_rotation = data.rotation`.
- Property getters/setters:
  - `get flipX(): boolean` (`return this._flipX === true`), `set flipX(value: boolean | undefined)`
  - `get flipY(): boolean` (`return this._flipY === true`), `set flipY(value: boolean | undefined)`
  - `get rotation(): number` (`return this._rotation ?? 0`), `set rotation(value: number | undefined)`
  - 각 setter 변경 시 `_updateEngine()`, `render()`, `this.parentElement?.requestRerenderAffectedTextFrames()` 호출.
- `_updateEngine()`: `engineData`에 `flipX: this._flipX`, `flipY: this._flipY`, `rotation: this._rotation` 전달.
- `_drawImage(ctx, img)`:
  - `const flipX = engine ? engine.flipX : this._flipX === true;`
  - `const flipY = engine ? engine.flipY : this._flipY === true;`
  - `const rotation = engine ? engine.rotation : (this._rotation ?? 0);`
  - 변환이 전혀 없으면(`!flipX && !flipY && Math.abs(rotation) <= 1e-9`) 기존 `ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, dx, dy, dw, dh)` 그대로 실행.
  - 변환이 있으면:
    ```ts
    ctx.save();
    ctx.translate(dx + dw / 2, dy + dh / 2);
    if (Math.abs(rotation) > 1e-9) {
      ctx.rotate((rotation * Math.PI) / 180);
    }
    if (flipX || flipY) {
      ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    }
    ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    ```
- `_rawData()`: `...(this._flipX ? { flipX: true } : {})`, `...(this._flipY ? { flipY: true } : {})`, `...(this._rotation ? { rotation: this._rotation } : {})`.

---

## 4. 오버랩 처리 정밀 설계 (`overlap-engine.ts` & `paragraph-overlap.ts`)

### 4.1 현재 구조의 한계 및 리팩터링 방향

현재 오버랩 판정은 두 경로로 나뉘어 있다:
1. **비회전 fast-path** (`paragraph-overlap.ts` 라인 272 → `ImageEngine.computeTextWrap` → `overlap-engine.ts`):
   - `displayRect`가 축 정렬·무반전·무회전임을 가정하고 `rgba.data` / `opaqueRowBitmap`을 직접 인덱싱한다.
2. **상대 회전 경로** (`paragraph-overlap.ts` 라인 260~267 → `rotatedPixelTextWrap` / `rotatedQuadTextWrap`):
   - `el.absTransformS`(프레임 회전)만 고려하며, 이미지 개별 회전(`img.rotation`) 및 반전(`img.flipX`/`img.flipY`)을 모른다.
   - `rotatedPixelTextWrap`의 `textWrapOffset` 처리가 **수평 좌우 근사**(라인 590)로 되어 있어 `top`/`bottom` 패딩 및 타원 거리 판정이 부정확하다.

**리팩터링 및 정직한 구현 원칙:**
- 이미지 픽셀/기하 오버랩의 변환 관문을 `T_img = buildImageContentTransform(displayRect, img.flipX, img.flipY, img.rotation)`와 `T_frameRel = relativeTransform(paraTransform, el.absTransformS)`의 합성 **`T_total = composeTransform(T_frameRel, T_img)`** 로 통합한다.

### 4.2 경우별 정확한 판정 분기

1. **Fast-path 1 — 무회전·무반전 (`isTranslationOnly(T_frameRel)` AND `!flipX && !flipY && |imgRotation| <= 1e-9`)**
   - 기존 `img.computeTextWrap(lineRectMm)` 경로 100% 그대로 실행 → **기존 문서 byte-identical**.
2. **Fast-path 2 — 프레임 무회전·이미지 무회전·반전만 있음 (`isTranslationOnly(T_frameRel)` AND `(flipX || flipY)` AND `|imgRotation| <= 1e-9`)**
   - `displayRect`와 `contentAbsRect`의 기하학적 AABB는 변하지 않는다(`bounding-box` 모드는 기존과 동일).
   - `contour` 모드에서는 `overlap-engine.ts`의 `computeSimplePixelTextWrap` / `computeEllipseTextWrap`에 `flipX`, `flipY`를 전달하여 픽셀 인덱스만 대칭 매핑한다:
     - `srcPx = flipX ? (rgba.width - 1 - px) : px`
     - `srcPy = flipY ? (rgba.height - 1 - py) : py`
     - `opaqueRowBitmap`도 `bitmap[srcPy]`와 `srcPx` 비트로 동일하게 O(1) 조회 가능!
     - `computeEllipseTextWrap`의 4방향 타원 패딩(`top`/`right`/`bottom`/`left`), `cornerRadii`, `clipShape: 'ellipse'` 필터가 **추가 근사 없이 100% 정확히** 동작한다.
3. **일반 변환 경로 — 이미지 개별 회전(`|imgRotation| > 1e-9`) 또는 프레임 상대 회전(`!isTranslationOnly(T_frameRel)`)**
   - **`textWrapMode === 'bounding-box'` (`transformedBoundingBoxTextWrap`):**
     - 이미지 사각형 `displayRect` 4모서리에 `T_img`를 적용해 `S` 공간 쿼드를 얻고, `contentAbsRect`가 있으면 `clipConvexPolygonToRect(quad, contentAbsRect)`로 프레임 내부에 보이는 실제 다각형 `P_S`를 구한다.
     - `P_S`의 각 꼭짓점에 `T_frameRel` (및 `-paraOrigin`)을 적용해 문단 로컬 다각형 `P_para`를 구한다.
     - 패딩(`textWrapOffset`)은 문단 로컬 좌표계에서 라인 밴드 교차 전에 확장하거나(`pad` 적용), 다각형 스캔라인(`polygonScanlineBand(P_para, localBand.top - padBottom, localBand.bottom + padTop)`) + `padLeft`/`padRight`로 정직하게 x-구간을 산출한다.
     - (`P_para`에 `clipShape === 'ellipse'` 또는 `contentCornerRadii`가 있으면 각 스캔 구간을 소유 프레임의 클리핑 경계와 교차 검증한다.)
   - **`textWrapMode === 'contour'` (`transformedPixelTextWrap` — 기존 `rotatedPixelTextWrap` 리팩터링):**
     - `rgbaData`가 없으면 위 `transformedBoundingBoxTextWrap`으로 폴백한다.
     - `T_total = composeTransform(T_frameRel, T_img)`, `invTotal = inverseTransform(T_total)`.
     - **패딩 정직화:** `localBand`를 `pad`만큼 확장한 사각형 `[localBand.left - padRight, localBand.right + padLeft] × [localBand.top - padBottom, localBand.bottom + padTop]`의 4모서리를 `invTotal`로 원본 이미지 픽셀 좌표 `(px, py)`에 역변환하여 스캔 범위 `[yStart, yEnd)` × `[xStart, xEnd)`를 결정한다.
     - 스캔 루프 내 각 불투명 픽셀 `(px, py)`에 대해:
       1. 원본 `S` 좌표: `u = (displayRect.absLeft + (px + 0.5) / scaleX, displayRect.absTop + (py + 0.5) / scaleY)`
       2. 이미지 변환 후 프레임 `S` 좌표: `s = applyTransform(T_img, u.x, u.y)`
       3. **소유 프레임 클리핑 검증 (`S` 공간):**
          - `contentAbsRect`가 있으면 `s`가 `contentAbsRect` 내부인지 검사 (`s.x < absLeft || s.x > absRight || s.y < absTop || s.y > absBottom`이면 스킵!).
          - `clipShape === 'ellipse'`이면 `isPointInsideEllipseMm(s.x, s.y, contentAbsRect)` 검사.
          - `hasCornerClip`이면 `isPointInsideRoundedRectMm(s.x, s.y, contentAbsRect, contentCornerRadii)` 검사.
          *(기존 `rotatedPixelTextWrap`은 `displayRect` 공간에서 클램프해 이미지 자체 회전 시 프레임 경계 클리핑이 어긋나는 문제가 있었으나, `s`를 `T_img` 적용 후 `S` 공간에서 검사함으로써 100% 해결된다!)*
       4. **문단 로컬 좌표 및 타원 패딩 검증:**
          - `p = applyTransform(T_frameRel, s.x, s.y)` → `lx = p.x - ox`, `ly = p.y - oy`.
          - 패딩 없음: `ly >= localBand.top && ly <= localBand.bottom`이면 `lx`를 수집한다.
          - 패딩 있음(`pad`): `dy = ly < localBand.top ? localBand.top - ly : ly > localBand.bottom ? ly - localBand.bottom : 0`, `dx = lx < localBand.left ? localBand.left - lx : lx > localBand.right ? lx - localBand.right : 0`, `vertPad = ly < localBand.top ? padBottom : padTop`, `horizPad = lx < localBand.left ? padRight : padLeft`. `(dx / horizPad)^2 + (dy / vertPad)^2 <= 1`을 만족할 때만 x-구간 `[lx - padLeft, lx + padRight]`를 수집한다(수직 범위 밖 픽셀은 스킵).
     - **y-밴드 스킵 (라인 229):** `relativeRotated || imageRotated`일 때는 `relQuadFromRect(T_total, displayRect, textFrameOrigin)`의 y-범위(패딩 포함)로 조기 스킵한다.

### 4.3 `overlayHashKey` 캐시 무효화 (`paragraph-overlap.ts`)

- `el.contentType === "image"` 블록에서:
  - `const flipKey = (img.flipX ? ",fx:1" : "") + (img.flipY ? ",fy:1" : "");`
  - `const imgRot = img.rotation ?? 0;`
  - `const imgRotKey = Math.abs(imgRot) > 1e-9 ? ",ir:" + imgRot.toFixed(6) : "";`
  - 반환 해시 문자열 말미에 `flipKey + imgRotKey`를 추가한다.
- 기본값(`flipX: false, flipY: false, rotation: 0`)일 때 빈 문자열이므로 기존 해시와 **100% byte-identical**.

---

## 5. `apps/pdf-gen` 출력 설계

1. **`apps/pdf-gen/src/document-pdf/render-pdf.ts` (`drawImageItems`)**
   - `overlayImageOnPdf` 호출 시 `image` 인자에 다음을 전달:
     ```ts
     image: {
       x: data.x ?? 0,
       y: data.y ?? 0,
       width: data.width ?? 0,
       height: data.height ?? 0,
       ...(data.flipX && { flipX: true }),
       ...(data.flipY && { flipY: true }),
       ...(data.rotation !== undefined && data.rotation !== 0 && { rotation: data.rotation }),
     }
     ```
2. **`apps/pdf-gen/src/lib/overlay-image.ts` (`OverlayConfig` & `overlayImageOnPdf`)**
   - `ImageDisplay` 타입에 `flipX?: boolean; flipY?: boolean; rotation?: number;` 추가.
   - `imageToPdfSnippet` 호출 인자에 `...(config.image.flipX && { flipX: true })`, `...(config.image.flipY && { flipY: true })`, `...(config.image.rotation !== undefined && config.image.rotation !== 0 && { rotation: config.image.rotation })` 전달.
3. **`apps/pdf-gen/src/lib/image-to-pdf-snippet.ts` (`SnippetInput` & `imageToPdfSnippet`)**
   - `pdf-lib` import에 `translate, rotateDegrees, scale` 추가.
   - `SnippetInput`에 `flipX?: boolean; flipY?: boolean; rotation?: number;` 추가.
   - `page.pushOperators(pushGraphicsState())` 직후, `if (dValue)` 및 `page.drawPage(embeddedLayout, ...)` **이전**에 다음 CTM 연산자 삽입:
     ```ts
     const hasFlipX = input.flipX === true;
     const hasFlipY = input.flipY === true;
     const rotDeg = input.rotation ?? 0;
     const hasRot = Math.abs(rotDeg) > 1e-9;
     if (hasFlipX || hasFlipY || hasRot) {
       const cxPt = imageXPt + imageWidthPt / 2;
       const cyPt = pageHeightPt - (imageYPt + imageHeightPt / 2);
       page.pushOperators(
         translate(cxPt, cyPt),
         ...(hasRot ? [rotateDegrees(-rotDeg)] : []),
         ...(hasFlipX || hasFlipY ? [scale(hasFlipX ? -1 : 1, hasFlipY ? -1 : 1)] : []),
         translate(-cxPt, -cyPt),
       );
     }
     ```
   - `hasFlipX === false && hasFlipY === false && !hasRot`이면 연산자가 추가되지 않아 기존 PDF 스니펫과 **100% byte-identical**.

---

## 6. `packages/dto` & `packages/layout-editor` 설계

### 6.1 DTO & 에디터 커맨드 (`packages/dto`, `editor-commands.ts`)

1. **`packages/dto/src/agent/layout-op.schema.ts`**:
   - 이미지 업데이트 스키마(`update_image` op)에 `flipX: z.boolean().optional()`, `flipY: z.boolean().optional()`, `rotation: z.number().min(-360).max(360).optional()` 추가.
2. **`packages/layout-editor/src/lib/editor-commands.ts`**:
   - 이미지 업데이트 실행 시 `prior` 스냅샷에 `flipX`, `flipY`, `rotation` 기록(Undo/Redo 복원 지원), 적용 시 `image.flipX`, `image.flipY`, `image.rotation` 설정.

### 6.2 스타일 추출·적용 유틸 (`layout-editor-utils.ts`) & 타입 (`image-style-dialog.tsx`)

1. **`ImageStyle` / `PartialImageStyle` (`packages/layout-editor/src/components/dialog/image-style-dialog.tsx`)**:
   - `flipX: boolean; flipY: boolean; rotation: number;` 추가 (`PartialImageStyle`은 mapped type이므로 자동 반영).
2. **`computeSelectionImageStyle` (`layout-editor-utils.ts`)**:
   - 첫 번째 이미지에서 `flipX: first.flipX`, `flipY: first.flipY`, `rotation: first.rotation` 초기화.
   - 다중 선택 루프에서 `next.flipX !== el.flipX`이면 `delete next.flipX`, `next.flipY !== el.flipY`이면 `delete next.flipY`, `next.rotation !== el.rotation`이면 `delete next.rotation` (혼합 상태 → `undefined`).
3. **`applyPopoverImageStyle` (`layout-editor-utils.ts`)**:
   - `case 'flipX': el.flipX = value as boolean; break;`
   - `case 'flipY': el.flipY = value as boolean; break;`
   - `case 'rotation': el.rotation = normalizeRotationDeg(value as number); break;` (`layout-element/react`에서 `normalizeRotationDeg` 재사용, 또는 엔진 setter가 정규화 수행).

### 6.3 리본 UI (`ImageStyleRibbonGroup` in `image-style-ribbon-group.tsx`) & 다이얼로그

1. **`ImageStyleRibbonGroup`에 `<RibbonGroup label="변형">` 추가** (기존 `배치`, `오버랩` 그룹 옆):
   - **반전 토글 버튼 (2개):** `@publix/ui`의 `RibbonToggleButton` 사용 (기존 `RibbonButton` 문서 주석 규격 준수).
     - `좌우 반전`: `pressed={imageStyleProp?.flipX === true}`, 아이콘 `FlipHorizontal2` (`lucide-react`), 클릭 시 `handleChange('flipX', !(imageStyleProp?.flipX === true))`.
     - `상하 반전`: `pressed={imageStyleProp?.flipY === true}`, 아이콘 `FlipVertical2` (`lucide-react`), 클릭 시 `handleChange('flipY', !(imageStyleProp?.flipY === true))`.
     - 혼합 상태(`flipX === undefined`)에서 클릭 시 `true`로 설정한다.
   - **개별 회전 제어:**
     - `RibbonUnitInput`: `value={typingState.rotation}`, `unit="°"`, `min={-360}`, `max={360}`, `step={1}`, `maxDecimalDigits={1}`, `aria-label="이미지 회전 각도"`, `onValueChange={(v) => { if (v !== null) handleChange('rotation', v); }}`.
     - 빠른 90° 회전 버튼 (`RibbonButton`):
       - `반시계 90° 회전` (`RotateCcw` 아이콘): `handleRotateBy(-90)` → `normalizeRotationDeg((imageStyleProp?.rotation ?? 0) - 90)`
       - `시계 90° 회전` (`RotateCw` 아이콘): `handleRotateBy(90)` → `normalizeRotationDeg((imageStyleProp?.rotation ?? 0) + 90)`
       - `회전 초기화 (0°)` (`RotateCcw` 또는 `0°` 버튼, `disabled={disabled || (imageStyleProp?.rotation ?? 0) === 0}`): `handleChange('rotation', 0)`.
   - 모든 버튼·입력에 `onMouseDown={preventFocus}` 또는 `@publix/ui` 내장 포커스 유지 규격을 적용해 편집기 선택 포커스를 빼앗지 않도록 한다.
2. **`ImageStyleDialog` (`image-style-dialog.tsx`)**:
   - 우클릭 "이미지 속성" 다이얼로그에서도 동일한 `flipX`, `flipY`, `rotation`을 편집할 수 있도록 동기화하여 리본과 다이얼로그 간 기능 불일치를 제거한다.

---

## 7. 작업 단위 분할 (Work Units)

그린필드 구현 에이전트가 한 번에 한 단위씩 안전하게 구현·검증할 수 있도록 8개 작업 단위로 분할한다.

| WU | 범위 | 대상 파일 | 완료 조건 (검증) |
| --- | --- | --- | --- |
| **WU-1** | 데이터 타입·엔진 인터페이스·React 래퍼 확장 | `packages/layout-element/src/types/layout/image.type.ts`<br>`packages/layout-element/src/engine/types.ts`<br>`packages/layout-element/src/types/edit/layout.type.ts`<br>`packages/layout-element/src/react/components/layout-image.tsx` | `pnpm tsc --noEmit` (`packages/layout-element`) 통과 |
| **WU-2** | 아핀 변환·클리핑 수학 단일 소스 추가 | `packages/layout-element/src/engine/affine-transform.ts`<br>`packages/layout-element/src/engine/affine-transform.test.ts` (신규 또는 기존 확장) | `buildImageContentTransform`, `clipConvexPolygonToRect`, `isTranslationOnly`(`d > 0` 포함) 단위 테스트 통과 (직교 역변환, 180°, flipY 단독, 다각형 클립 수치 검증) |
| **WU-3** | `ImageEngine`·`FrameEngine`·`LayoutImageElement` 구현 | `packages/layout-element/src/engine/image-engine.ts`<br>`packages/layout-element/src/engine/frame-engine.ts`<br>`packages/layout-element/src/components/layout/image.element.ts` | `omit-when-false`/`omit-when-zero` 직렬화 byte-identity 테스트 + `flipLayout` + DOM `<canvas>` 변환 호출 검증 (`pnpm vitest run`) |
| **WU-4** | 오버랩 엔진 리팩터링 및 정직한 구현 | `packages/layout-element/src/engine/overlap-engine.ts`<br>`packages/layout-element/src/engine/paragraph-overlap.ts`<br>`packages/layout-element/src/engine/image-transform-overlap.test.ts` (신규) | 비대칭 이미지로 `flipX`, `flipY`, `rotation=45°/90°`, `textWrapMode='contour'/'bounding-box'/'none'`, `textWrapOffset` 4방향, 프레임 회전 조합, `overlayHashKey` 무효화, 미변환 문서 byte-identity 전체 통과 |
| **WU-5** | `apps/pdf-gen` PDF 출력 패리티 | `apps/pdf-gen/src/document-pdf/render-pdf.ts`<br>`apps/pdf-gen/src/lib/overlay-image.ts`<br>`apps/pdf-gen/src/lib/image-to-pdf-snippet.ts`<br>`apps/pdf-gen/src/document-pdf/image-transform-print.test.ts` (신규) | `pnpm tsc --noEmit` (`apps/pdf-gen`) + PDF 콘텐츠 스트림 내 `cm` 회전/반전 연산자 존재 검증 및 미변환 이미지 byte-identity 검증 |
| **WU-6** | DTO 및 에디터 커맨드(Undo/Redo) 확장 | `packages/dto/src/agent/layout-op.schema.ts`<br>`packages/layout-editor/src/lib/editor-commands.ts` | `pnpm tsc --noEmit` (`packages/dto`, `packages/layout-editor`) + 커맨드 적용/Undo 단위 테스트 통과 |
| **WU-7** | 선택 스타일 추출/적용 유틸 및 `ImageStyle` 타입 확장 | `packages/layout-editor/src/components/dialog/image-style-dialog.tsx`<br>`packages/layout-editor/src/components/util/layout-editor-utils.ts` | 단일/다중 선택(혼합 상태 `undefined` 제거) 및 적용 단위 테스트 통과 |
| **WU-8** | 리본 UI (`ImageStyleRibbonGroup`) & 속성 다이얼로그 UI | `packages/layout-editor/src/components/ribbon/image-style-ribbon-group.tsx`<br>`packages/layout-editor/src/components/dialog/image-style-dialog.tsx`<br>`packages/layout-editor/src/components/ribbon/image-style-ribbon-group.test.tsx` (신규) | `pnpm tsc --noEmit` + 버튼 토글, 각도 입력, 90° 회전, 혼합 선택 상태 UI 테스트 통과 |

### 실행 순서 및 의존성

```
WU-1 ─▶ WU-2 ─▶ WU-3 ─┬─▶ WU-4 (오버랩)
                      ├─▶ WU-5 (pdf-gen)
                      └─▶ WU-6 (DTO/커맨드) & WU-7 (유틸) ─▶ WU-8 (리본/다이얼로그 UI)
```

- **WU-1 → WU-2 → WU-3**은 순차 실행이 필수다(`packages/layout-element` 내부 의존).
- **WU-4**, **WU-5**, **WU-6/WU-7**은 WU-3 완료 후 병렬 실행 가능하다.
- **WU-8**은 WU-7 완료 후 실행한다.
- **패키지 빌드 주의 (`AGENTS.md` Topology Preflight):** `apps/pdf-gen`이 `layout-element/engine`을 소스 또는 `dist/` 중 어느 경로로 소비하는지 확인하고, `dist/` 소비 시 WU-3/WU-4 완료 후 `layout-element` 빌드(`pnpm build` 승인 후)가 선행되어야 WU-5 검증이 유효하다.
