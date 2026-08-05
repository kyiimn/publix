# TextBlock 기반 리치 텍스트 편집 구현 가능성 분석

> **작성일:** 2026-08-05 (개정: 2026-08-05)
> **대상:** `packages/layout-element/` — TextBlockData 타입과 텍스트 편집 파이프라인
> **목적:** TextBlockData를 이용한 리치 텍스트 편집 구현 가능성, 난이도, 성능 이슈, 구현 방식 상세 분석
> **참고:** `packages/layout-element/` 변경은 AGENTS.md에 따라 명시적 승인 필요

> **개정 사유 (2026-08-05):** 초안에서 "렌더링 파이프라인은 이미 리치 텍스트를 완전 지원"이라고 판단했으나, 실제로는 **라인 높이(`lineHeight`)가 문단 폰트 크기 기반 고정값**이며 이 값이 레이아웃 엔진 전체에 깊이 의존하고 있어, 블록별 폰트 크기가 다른 리치 텍스트에서 레이아웃이 깨짐이 확인됨. 이에 난이도 평가와 구현 범위를 수정함.

---

## 1. 요약 결론

### 1.1 구현 가능 여부

**조건부 가능.** 지원 가능한 리치 텍스트 범위가 라인 높이 고정 가정에 의해 제한됩니다.

- **라인 높이에 영향 없는 스타일** (`fontWeight`, `color`, `fontFamily`, `textAlign`): **구현 가능** — 기존 렌더링 파이프라인이 정상 동작.
- **라인 높이에 영향 있는 스타일** (`fontSize`): **부분 동작** — `genLineStyle()`에 보정 로직이 있으나 정확하지 않음 (lineHeight 정수배로만 올림). 같은 줄에 서로 다른 크기의 텍스트가 섞이면 줄 높이 어긋남.
- **라인 높이 가변화 필요 스타일** (정확한 `fontSize` 혼합, `fontStyle: italic` 메트릭 반영): **엔진 전면 재설계 필요** — `lineHeight` 단일 값이 엔진 전체(30+ 곳)에 의존.

### 1.2 난이도

**구현 범위에 따라 두 단계:**

| 범위                                       | 난이도         | 비고                                                                       |
| ------------------------------------------ | -------------- | -------------------------------------------------------------------------- |
| 제한적 리치 텍스트 (fontWeight/color/fontFamily/textAlign만) | **중상 (Medium-High)** | 렌더링 엔진 변경 최소, 편집 컨트롤러 재작성이 주요 작업                         |
| 완전 리치 텍스트 (라인별/블록별 fontSize 혼합) | **상 (High)**  | 라인 높이 가변화 → 레이아웃 엔진 전면 재설계 (GridCalculator, 스냅, 박스 높이 등 30+ 곳) |

### 1.3 성능 이슈

- **제한적 리치 텍스트**: 일상 편집에서 이슈 없음. 기존 렌더링과 동일.
- **라인 높이 가변화**: 각 라인의 높이를 개별 계산해야 하므로 레이아웃 성능 저하 가능. 특히 `GridCalculator`의 `editableHeight` 계산(정수배 가정)이 깨져 재설계 필요.

### 1.4 권장 구현 방식

**2단계 접근 권장:**

1. **1단계 (제한적 리치 텍스트):** `fontWeight`, `color`, `fontFamily`, `textAlign`만 지원. 라인 높이 고정 유지. Approach A(`contents[]` 단일 진실 원천) 적용.
2. **2단계 (완전 리치 텍스트, 별도 검토):** `fontSize` 블록별 혼합 지원. 라인 높이 가변화 + 엔진 재설계. 별도 아키텍처 설계 문서 필요.

---

## 2. 현재 상태 분석

### 2.1 TextBlockData 타입 정의

**파일:** `packages/layout-element/src/types/layout/text/text-block.type.ts`

```typescript
export type TextBlockData = {
  /** 텍스트 내용 */
  content: string;
  /** 이 블록에만 적용되는 스타일 */
  textBlockStyle?: TextBlockStyle;
}
```

**특징:**
- `content`는 문자열 (한 블록 분량)
- `textBlockStyle`은 선택적 스타일 오버라이드
- `ParagraphData.content`에서 `string | (string | TextBlockData)[]` 형태로 사용
- 일반 문자열은 `{ content: string }`으로 래핑되어 스타일 없는 블록이 됨

### 2.2 TextBlockStyle 타입 정의

**파일:** `packages/layout-element/src/types/style/text-block-style.type.ts`

```typescript
export type TextBlockStyle = {
  fontFamily?: string;    // FontLoader 등록 폰트 family
  fontSize?: number;     // mm 단위
  fontWeight?: number;   // 400, 700 등
  color?: string;        // ColorRegistry CMYK 색상 이름
  textAlign?: TextAlign; // 블록 단위 정렬 오버라이드
}
```

**TextStyle과의 차이 (TextBlockStyle은 TextStyle의 부분집합 + textAlign):**

| 필드            | TextStyle | TextBlockStyle | 비고                                   |
| --------------- | --------- | -------------- | -------------------------------------- |
| `color`         | ✓         | ✓              | ColorRegistry CMYK 이름                |
| `fontFamily`    | ✓         | ✓              | FontLoader 등록 family                 |
| `fontWeight`    | ✓         | ✓              | 400, 700 등                           |
| `fontSize`      | ✓         | ✓              | mm 단위                                |
| `textAlign`     | ✗ (ParagraphStyle) | ✓     | 블록 단위 정렬 오버라이드              |
| `fontStyle`     | ✓         | ✗              | italic — **블록 단위 미지원**             |
| `letterSpacing` | ✓         | ✗              | 자간 — **블록 단위 미지원**               |
| `widthRatio`    | ✓         | ✗              | 장평 — **블록 단위 미지원**               |
| `spaceRatio`    | ✓         | ✗              | 공백 너비 비율 — **블록 단위 미지원**    |

> **주의:** `fontStyle`(italic), `letterSpacing`, `widthRatio`, `spaceRatio`는 블록 단위가 아닌 문단 전체 수준에서만 제어됩니다. 리치 텍스트에서 italic이나 자간 변경이 필요하면 `TextBlockStyle`에 필드를 추가해야 합니다.

### 2.3 ParagraphData.content 지원 형태

**파일:** `packages/layout-element/src/types/layout/paragraph.type.ts`

```typescript
export type ParagraphData = {
  type: 'paragraph';
  id?: string;
  column?: number | number[];
  gap?: number | number[];
  /**
   * 텍스트 콘텐츠.
   * - `string`: 전체에 동일 스타일 적용
   * - `(string | TextBlockData)[]`: 블록별 개별 스타일 가능
   */
  content: string | (string | TextBlockData)[];
  paragraphStyle?: ParagraphStyle;
  textStyle?: TextStyle;
  zIndex?: number;
}
```

세 가지 형태를 지원합니다:
1. `"단순 문자열"` → 전체에 동일 스타일
2. `["문자열", ...]` → 각 문자열이 하나의 블록
3. `["문자열", TextBlockData, ...]` → 블록별 개별 스타일 가능

### 2.4 렌더링 파이프라인 — 부분 지원 (★ 핵심 제약: 라인 높이 고정)

#### 2.4.1 라인 높이 고정 가정 (★ 중요)

**파일:** `packages/layout-element/src/core/text-layout-engine.ts` (line 107-116)

```typescript
private _initLayoutMetrics() {
  const fontSize = this.textStyle?.fontSize || this.inheritStyle?.fontSize || DEFAULT_FONT_SIZE;
  const lineGap = this.paragraphStyle?.lineGap || this.inheritStyle?.lineGap || DEFAULT_LINE_GAP;
  this._lineHeight = fontSize * lineGap;  // ★ 문단 폰트 기준 고정
}
```

`_lineHeight`는 **문단 수준 폰트 크기 × lineGap**으로 한 번 고정되며, 이 단일 값이 엔진 전체에 깔려 있습니다.

#### 2.4.2 `genLineStyle()`의 부분 보정과 한계

**파일:** `text-layout-engine.ts` (line 905-927)

```typescript
public genLineStyle(textBlockStyle?: TextBlockStyle): Partial<CSSStyleDeclaration> {
  const lineGap = this.paragraphStyle?.lineGap || this.inheritStyle?.lineGap || DEFAULT_LINE_GAP;

  const blockStyle: Partial<CSSStyleDeclaration> = {};
  if (textBlockStyle) {
    const fontSize = textBlockStyle.fontSize;
    if (fontSize && this.lineHeight < (fontSize * lineGap)) {
      // ★ 블록 폰트가 더 클 때만 보정 — 그러나 lineHeight의 "정수배"로만 올림
      blockStyle.alignItems = 'center';
      blockStyle.height = `${Math.ceil((fontSize * lineGap) / this.lineHeight) * this.lineHeight}mm`;
    }
  }

  return {
    display: 'flex',
    flexDirection: 'row',
    flexWrap: 'nowrap',
    flexShrink: '0',
    height: `${this._lineHeight}mm`,  // ★ 기본 라인 높이 = 문단 폰트 기준 고정값
    maxWidth: '100%',
    width: '100%',
    ...blockStyle,  // ★ 보정이 있으면 덮어쓰기
  };
}
```

**보정 로직의 한계:**
- 블록 폰트 크기가 문단 폰트보다 클 때만 동작 (작을 때는 보정 없음)
- `Math.ceil((fontSize * lineGap) / this.lineHeight) * this.lineHeight` — `lineHeight`의 정수배로만 올림
- 예: 문단 폰트 4mm, lineGap 1.2 → `lineHeight = 4.8mm`. 블록 폰트 6mm → `6 × 1.2 = 7.2mm`, `Math.ceil(7.2 / 4.8) × 4.8 = 9.6mm` (2배). 실제 필요 높이 7.2mm이나 9.6mm로 설정 → **2.4mm 여백 발생**.
- 같은 줄에 서로 다른 크기의 블록이 섞이면 줄 높이가 어긋남 (한 줄은 하나의 `height`만 가짐).

#### 2.4.3 `lineHeight` 의존성 범위 (★ 엔진 전체에 깊이 묶임)

`lineHeight` 단일 값이 다음 위치에서 사용됩니다:

| 위치                          | 사용 방식                                                                    | 라인 높이 가변화 시 영향                            |
| ----------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------- |
| `GridCalculator._calcColumnGridCoords()` | `editableHeight = floor((height - padding) / lineHeight) * lineHeight` (line 150) | 정수배 가정 깨짐 → 컨테이너 라인 수 계산 오류        |
| `GridCalculator.editableTextHeight` | `editableHeight + (lineHeight - fontSize)` (line 224)                    | fontSize와 lineHeight가 라인별로 다르면 의미 없음   |
| `box.element.ts absHeight`    | `calcHeight = lineHeight * height - (lineHeight - fontSize)` (line 1030)     | static 박스 높이 계산이 깨짐                         |
| `box.element.ts` (위치 계산)  | `top = columnCoords[left].y1 + lineHeight * top` (line 991, 1333)           | 박스 Y 좌표 계산이 깨짐                              |
| `layout-edit-controller.ts`   | `nearestLine = round((topMm - editAreaTop) / lineHeight)` (12곳)            | 스냅 라인 계산이 깨짐                                |
| `insert-controller.ts`        | 동일한 스냅 계산 (6곳)                                                       | 삽입 스냅이 깨짐                                     |
| `place-gun-controller.ts`     | 동일한 스냅 계산 (4곳)                                                       | 배치 스냅이 깨짐                                     |
| `static-grid-containment.ts`  | `containerLineCount = floor(editableHeight / lineHeight) + 1`              | 포함 검증이 깨짐                                     |
| `paragraph.element.ts`        | `accumulatedHeightMm += lineHeightMm` (오버플로우 검사)                      | 라인별 높이 누적이 부정확                            |
| `column.element.ts`           | `_getLineHeightMm()` + 오버플로우 검사                                       | 동일                                                |
| `v-column.element.ts`         | `contentHeightMm = lineCount * model.lineHeight`                             | 가상 컬럼 높이 계산이 깨짐                          |
| `document.element.ts`         | `colEl.lineHeight = this._model.lineHeight`                                  | 가이드 컬럼에 단일 lineHeight 전파                   |

**총 30+ 곳에서 단일 `lineHeight` 값에 의존.** 라인 높이를 가변화하려면 이 모든 위치를 라인별/블록별 가변 높이에 맞게 재설계해야 합니다.

#### 2.4.4 `paragraph.element.ts` 오버플로우 계산의 부분 대응

**파일:** `paragraph.element.ts` (line 345-380)

```typescript
const defaultLineHeight = model.lineHeight;
// ...
for (const line of lines) {
  const fontSize = line.textBlockStyle?.fontSize;
  let lineHeightMm = defaultLineHeight;
  if (fontSize !== undefined && fontSize > 0 && defaultLineHeight < fontSize * lineGap) {
    // ★ 블록 폰트가 클 때만 라인 높이 보정 (genLineStyle과 동일 로직)
    lineHeightMm = Math.ceil((fontSize * lineGap) / defaultLineHeight) * defaultLineHeight;
  }
  const isOverflowLine = parentHeight > 0 && accumulatedHeightMm + lineHeightMm > parentHeight + 1e-6;
  // ...
  accumulatedHeightMm += lineHeightMm;
}
```

- 오버플로우 검사는 블록별 폰트 크기를 부분 반영 (정수배 올림 방식)
- 그러나 정확한 라인 높이가 아닌 근사치
- 같은 줄에 서로 다른 크기가 섞이면 가장 큰 폰트 기준으로 올림되어 여백 발생

### 2.5 렌더링 파이프라인 — 지원 가능한 스타일 분류

라인 높이 고정 가정하에 각 스타일의 지원 가능성:

| 스타일         | 라인 높이 영향 | 렌더링 지원 | 비고                                                                       |
| -------------- | -------------- | ----------- | -------------------------------------------------------------------------- |
| `fontWeight`   | 없음           | ✅ 완전 지원 | 파트 div CSS 상속으로 적용. 줄 높이 무관.                                  |
| `color`        | 없음           | ✅ 완전 지원 | 파트 div CSS 상속. 줄 높이 무관.                                            |
| `fontFamily`   | 미미 (폰트 메트릭 차이) | ✅ 지원 | 폭 계산은 `_charWidthMm(char, textBlockStyle)`에서 이미 블록 폰트 사용. 줄 높이는 동일 (fontSize 기준이므로). |
| `textAlign`    | 없음           | ✅ 완전 지원 | 파트 div `justify-content` 오버라이드. 줄 높이 무관.                      |
| `fontSize`     | **있음**       | ⚠️ 부분 지원 | `genLineStyle()` 보정 (lineHeight 정수배 올림). 같은 줄 섞임 시 어긋남. 정확한 높이 아님. |
| `fontStyle`    | 없음 (높이) / 있음 (폭) | ❌ 미지원 | `TextBlockStyle`에 필드 없음. 폭 계산에 italic 메트릭 미반영.              |
| `letterSpacing`| 없음 (높이)    | ❌ 미지원   | `TextBlockStyle`에 필드 없음. 폭 계산에 반영 필요.                          |
| `widthRatio`   | 없음 (높이)    | ❌ 미지원   | `TextBlockStyle`에 필드 없음. `genCharStyle`에 반영 필요.                   |

**결론:** `fontWeight`, `color`, `fontFamily`, `textAlign`은 라인 높이에 영향 없이 **완전 지원 가능**. `fontSize`는 부분 지원 (정수배 올림 근사치). 그 외는 `TextBlockStyle` 확장 필요.

### 2.6 편집 컨트롤러 — 평문만 다루는 것이 핵심 문제

**파일:** `packages/layout-element/src/edit/text-edit-controller.ts`

#### `_onInput()` — 평문 가드가 핵심 장벽

```typescript
private _onInput(event: InputEvent): void {
  // ...
  // ★ 핵심 가드: textContent가 문자열이 아니면 early return
  if (typeof model.textContent !== "string") return;  // line ~1401
  // ...
  model.textContent = after;  // 항상 평문 문자열로 저장
  // ...
}
```

- `model.textContent`가 배열이면 input 처리를 건너뜀
- 평문일 때만 처리하며, 결과를 항상 평문 문자열로 덮어씀
- **이 가드가 리치 텍스트 편집의 유일한 진입 차단점**

#### 모든 변형 연산이 평문 문자열 조작

| 연산                          | 구현 방식                                            | contents[] 영향 여부 |
| ----------------------------- | ---------------------------------------------------- | -------------------- |
| `_onInput()`                  | `model.textContent = after` (평문)                  | ✗ (파싱 시 스타일 상실) |
| `_replaceSelection(text)`     | `content.slice(0, start) + text + content.slice(end)` | ✗                    |
| `_deleteSelection()`          | `content.slice(0, start) + content.slice(end)`       | ✗                    |
| Backspace                     | `content.slice(0, offset-1) + content.slice(offset)` | ✗                    |
| Delete                        | `content.slice(0, offset) + content.slice(offset+1)` | ✗                    |
| Enter                         | `content.slice(0, offset) + "\n" + content.slice(offset)` | ✗ (블록 분할이 아닌 단순 \n 삽입) |
| `_onPaste()`                  | `text/plain`만 추출, 평문 splice                     | ✗                    |
| Composition (IME)             | `model.textContent = after`                          | ✗                    |

**모든 편집 연산이 `model.textContent`를 평문으로 다루며, `contents[]`를 직접 조작하지 않습니다.** 편집 후 `layoutText()`가 호출되면 `_parseContents()`가 평문을 `\n`으로 분할하여 `textBlockStyle: undefined`인 블록들을 생성합니다. 즉, **한 글자 입력만으로도 기존 블록 스타일 구조가 전부 파괴**됩니다.

#### `currentStyle` — 유일하게 `contents[]`를 읽는 곳

```typescript
private _findTextBlockStyleAtOffset(offset: number): TextBlockStyle | undefined {
  let accumulated = 0;
  for (const block of this._model.contents) {
    const blockLength = block.content.length + 1; // +1 for \n
    if (offset >= accumulated && offset < accumulated + blockLength) {
      return block.textBlockStyle;
    }
    accumulated += blockLength;
  }
  return undefined;
}
```

- `model.contents`를 순회하며 커서 오프셋이 속한 블록의 `textBlockStyle` 반환
- `currentStyle` getter가 이를 호출하여 문단 수준 스타일 + 상속 스타일과 병합
- **읽기는 동작하지만, 편집 시 평문 덮어쓰기로 인해 항상 `undefined` 반환**

#### CursorPosition — blockIndex 필드 부재

```typescript
// packages/layout-element/src/types/edit/cursor.type.ts
export type CursorPosition = {
  /** 소스 텍스트 내 0-based 오프셋 (\n 포함) */
  textOffset: number;
  // 주석: "V1: 평문만 지원. 향후 (string | TextBlockData)[] 지원 시 blockIndex 필드가 추가될 수 있다"
};
```

- 현재는 `textOffset` 평면 오프셋만 존재
- 블록 인덱스 필드는 주석으로 "향후 추가 예정"으로 명시되어 있음
- 코드 작성자가 리치 텍스트 지원을 염두에 두고 설계했음을 시사

#### TextEditCoordinateMapper — `\n` 경계 이미 처리

```typescript
// text-edit-coordinate-mapper.ts _rebuildMappings()
if (line.endOfBlock) {
  sourceOffset++; // \n 위치는 렌더링되지 않으므로 건너뜀
}
```

- 블록 경계(`\n`)의 오프셋 매핑을 이미 처리
- 리치 텍스트 도입 시 매핑 로직 자체는 큰 변경 불필요

### 2.7 소스 콘텐츠 vs 모델 콘텐츠

**파일:** `packages/layout-element/src/components/layout/paragraph.element.ts`

```typescript
// data setter
set data(value: ParagraphData) {
  this._sourceContent = value.content;
  if (this._model) {
    this._model.textContent = typeof value === 'string' ? value : value.content;
  }
}

// _layoutStructure()
const content = this._model?.textContent ?? this._sourceContent;
```

- `_sourceContent`는 `data.content` 원본 보관
- `model.textContent`는 편집 중인 실시간 값
- 편집 중 `model.textContent`가 평문이 되면, 다음 렌더링 시 평문이 우선
- **리치 텍스트 편집 시 `_sourceContent`와 `model.textContent` 모두 배열을 유지해야 함**

### 2.8 "사실상 사용할 수 없는 상태"의 정확한 원인

| 측면                | 상태             | 설명                                                                                |
| ------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| **렌더링**          | 부분 동작        | `fontWeight`/`color`/`fontFamily`/`textAlign`은 정상. `fontSize`는 부분 (정수배 올림 근사치). |
| **스타일 조회**     | 동작             | `_findTextBlockStyleAtOffset()`가 블록 스타일을 정확히 읽음                        |
| **편집**            | **동작 안 함**    | `_onInput()`의 `typeof !== "string"` 가드가 배열 콘텐츠를 차단                     |
| **커서 모델**       | **불완전**        | `blockIndex` 필드 부재 — 블록 식별 불가                                              |
| **라운드 트립**     | **손실**          | 첫 편집 시 `(string\|TextBlockData)[]` → `string`로 평탄화, 블록 스타일 영구 상실  |
| **생성**            | 데이터 전용       | `ParagraphData`에 `content: [string, TextBlockData, string]` 설정 시 렌더링은 되지만, 편집 불가 |

**결론:** 렌더링 인프라는 제한적 리치 텍스트(fontWeight/color/fontFamily/textAlign)를 지원하지만, 편집 인프라가 평문 기반이라 **첫 편집 후에 블록 구조가 전부 사라지는 것**이 "사실상 사용할 수 없는 상태"의 정확한 원인입니다. `fontSize` 혼합은 라인 높이 고정 가정으로 인해 정확한 렌더링이 어렵습니다.

---

## 3. 리치 텍스트 편집 구현 방안

### 3.1 두 가지 구현 범위

#### 범위 1: 제한적 리치 텍스트 (1단계, 권장)

**지원 스타일:** `fontWeight`, `color`, `fontFamily`, `textAlign`

**라인 높이:** 문단 폰트 기준 고정 유지 (기존 동작)

**특징:**
- 라인 높이에 영향 없는 스타일만 지원
- 기존 렌더링 파이프라인 변경 불필요 (이미 정상 동작)
- 편집 컨트롤러만 `contents[]` 기반으로 재작성
- 신문 조판에서 가장 빈번하게 사용되는 스타일 (굵은 제목, 색상 강조, 정렬 변경)

**한계:**
- `fontSize` 블록별 변경 불가 (문단 전체만 가능)
- italic 미지원 (`TextBlockStyle`에 필드 없음)
- 같은 줄에 서로 다른 폰트 크기 혼합 불가

#### 범위 2: 완전 리치 텍스트 (2단계, 별도 검토)

**지원 스타일:** 범위 1 + `fontSize` (블록별), `fontStyle` (italic), `letterSpacing`, `widthRatio`

**라인 높이:** 라인별/블록별 가변

**특징:**
- 라인 높이를 가변화해야 함 → 엔진 전면 재설계
- `lineHeight` 단일 값에 의존하는 30+ 곳 모두 수정
- `GridCalculator`, 스냅 계산, 박스 높이 변환, 오버플로우 검사 등 전체 재설계
- 별도 아키텍처 설계 문서 필요

**주의:** 범위 2는 1단계 완료 후 별도 검토 권장. 본 문서에서는 범위 1 구현 방안만 상세 기술.

### 3.2 Approach A: `contents[]` 단일 진실 원천 (범위 1)

`model.contents: TextBlockData[]`를 편집의 단일 진실 원천으로 삼고, `model.textContent`는 파생값으로 만듭니다.

**장점:**
- `currentStyle`이 이미 `contents[]`를 읽고 있어 자연스러움
- `_parseContents()`가 `TextBlockData[]`를 이미 처리하므로 렌더링 변경 최소
- `CursorPosition`에 `blockIndex` 추가 시 깔끔한 블록 식별
- 코드 작성자가 `cursor.type.ts` 주석에서 이미 이 방향을 예상

**단점:**
- 모든 편집 연산(input, delete, paste, composition, enter, backspace)을 재작성
- 블록 분할/병합 로직 필요
- IME 조합 중 블록 구조 유지 복잡

### 3.3 Approach A 상세 구현 계획 (범위 1)

#### 3.3.1 모델 계층 변경

##### `TextLayoutEngine` — `textContent` 파생화

**파일:** `packages/layout-element/src/core/text-layout-engine.ts`

**현재:**
```typescript
private _textContent: string | (string | TextBlockData)[] = "";
public set textContent(value: string | (string | TextBlockData)[]) {
  this._textContent = value;
}
public get textContent() {
  return this._textContent;
}
```

**변경 후:**
```typescript
private _contents: TextBlockData[] = [];
private _textContentCache: string | null = null; // 파생 캐시

public set textContent(value: string | (string | TextBlockData)[]) {
  if (typeof value === 'string') {
    this._contents = value.split('\n').map(line => ({ content: line }));
  } else {
    this._contents = [];
    value.forEach(c => {
      const block = (typeof c === 'string') ? { content: c } : c;
      const lines = block.content.split('\n');
      this._contents.push(...lines.map(l => ({ ...block, content: l })));
    });
  }
  this._textContentCache = null;
}

public get textContent(): string {
  if (this._textContentCache === null) {
    this._textContentCache = this._contents.map(b => b.content).join('\n');
  }
  return this._textContentCache;
}

public get contents(): TextBlockData[] {
  return this._contents;
}

// 신규: contents[] 직접 조작 API
public setContents(blocks: TextBlockData[]): void {
  this._contents = blocks;
  this._textContentCache = null;
}
```

**영향:**
- `textContent` getter가 이제 `contents[]`에서 파생
- `textContent` setter는 평문과 배열 모두 처리 (기존 호환성 유지)
- `_parseContents()`는 더 이상 필요 없음 — `_layoutTextIntoColumns()`에서 호출 제거
- `_lineHeight` 계산 로직은 변경 없음 (문단 수준 폰트 기준 유지 — 범위 1)

> **주의:** `_lineHeight`는 `this.textStyle?.fontSize` (문단 수준) 기준으로 유지. 블록 `fontSize`는 `genLineStyle()`에서 부분 보정하므로 1단계에서는 기존 동작 유지.

##### `CursorPosition` 확장

**파일:** `packages/layout-element/src/types/edit/cursor.type.ts`

```typescript
export type CursorPosition = {
  /** 소스 텍스트 내 0-based 오프셋 (\n 포함) */
  textOffset: number;
  /** 커서가 속한 블록 인덱스 (선택, 리치 텍스트 모드에서만) */
  blockIndex?: number;
};
```

- `blockIndex`는 선택 필드 — 기존 평문 모드 호환성 유지
- 리치 텍스트 모드에서 `blockIndex`로 빠른 블록 식별

#### 3.3.2 블록 조작 프리미티브 구현

`TextEditController`에 블록 조작 프리미티브를 추가합니다.

**파일:** `packages/layout-element/src/edit/text-edit-controller.ts` (또는 신규 `block-operations.ts`)

##### `findBlockAtOffset(offset)` — 오프셋으로 블록 찾기

```typescript
/**
 * 주어진 평면 오프셋이 속한 블록 인덱스와 블록 내 오프셋을 반환.
 * O(n) 순회. 이진 탐색으로 최적화 가능 (3.5절 참조).
 *
 * @param offset - 평면 소스 오프셋 (\n 포함)
 * @returns 블록 인덱스와 블록 내 오프셋, 또는 null
 */
private findBlockAtOffset(offset: number): { blockIndex: number; offsetInBlock: number } | null {
  const contents = this._model.contents;
  let accumulated = 0;
  for (let i = 0; i < contents.length; i++) {
    const blockLength = contents[i].content.length;
    if (offset >= accumulated && offset <= accumulated + blockLength) {
      return { blockIndex: i, offsetInBlock: offset - accumulated };
    }
    accumulated += blockLength + 1; // +1 for \n
  }
  return null;
}
```

##### `splitBlockAtOffset(offset)` — 블록 분할

```typescript
/**
 * 주어진 오프셋에서 블록을 두 개로 분할.
 * 분할된 두 블록은 원본의 textBlockStyle을 상속.
 *
 * @example
 * // "Hello|World" (offset=5) → ["Hello", "World"]
 * splitBlockAtOffset(5);
 *
 * @param offset - 분할할 평면 오프셋
 */
private splitBlockAtOffset(offset: number): void {
  const location = this.findBlockAtOffset(offset);
  if (!location) return;
  const { blockIndex, offsetInBlock } = location;
  const contents = [...this._model.contents];
  const block = contents[blockIndex];
  const leftPart = block.content.slice(0, offsetInBlock);
  const rightPart = block.content.slice(offsetInBlock);
  contents.splice(blockIndex, 1,
    { content: leftPart, textBlockStyle: block.textBlockStyle },
    { content: rightPart, textBlockStyle: block.textBlockStyle }
  );
  this._model.setContents(contents);
}
```

##### `mergeBlocks(index)` — 인접 블록 병합

```typescript
/**
 * 인덱스와 인덱스+1 블록을 병합.
 * 스타일이 동일한 경우에만 병합 (또는 강제 병합 옵션).
 *
 * @param index - 병합할 첫 번째 블록 인덱스
 * @param force - 스타일이 달라도 강제 병합 (기본: false)
 */
private mergeBlocks(index: number, force: boolean = false): void {
  const contents = [...this._model.contents];
  if (index < 0 || index >= contents.length - 1) return;
  const left = contents[index];
  const right = contents[index + 1];
  if (!force && !this._isSameStyle(left.textBlockStyle, right.textBlockStyle)) return;
  contents.splice(index, 2, {
    content: left.content + right.content,
    textBlockStyle: left.textBlockStyle,
  });
  this._model.setContents(contents);
}

private _isSameStyle(a?: TextBlockStyle, b?: TextBlockStyle): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.fontFamily === b.fontFamily &&
         a.fontSize === b.fontSize &&
         a.fontWeight === b.fontWeight &&
         a.color === b.color &&
         a.textAlign === b.textAlign;
}
```

##### `applyStyleToRange(startOffset, endOffset, style)` — 범위 스타일 적용

```typescript
/**
 * 선택 영역에 스타일을 적용.
 * 영역 경계에서 블록을 분할하고, 중간 블록들에 스타일을 적용.
 *
 * @example
 * // "Hello [World] End"에서 [World]에 굵게 적용
 * applyStyleToRange(6, 11, { fontWeight: 700 });
 * // 결과: ["Hello ", { content: "World", textBlockStyle: { fontWeight: 700 } }, " End"]
 *
 * @param startOffset - 시작 평면 오프셋
 * @param endOffset - 끝 평면 오프셋 (exclusive)
 * @param style - 적용할 스타일 (부분 객체, undefined 필드는 무시)
 */
public applyStyleToRange(startOffset: number, endOffset: number, style: Partial<TextBlockStyle>): void {
  // 1. 시작/끝 경계에서 블록 분할
  this.splitBlockAtOffset(startOffset);
  this.splitBlockAtOffset(endOffset);

  // 2. 분할 후 인덱스 재계산
  const startLoc = this.findBlockAtOffset(startOffset);
  const endLoc = this.findBlockAtOffset(endOffset);
  if (!startLoc || !endLoc) return;
  const startBlockIndex = startLoc.blockIndex;
  const endBlockIndex = endLoc.blockIndex;

  // 3. 시작~끝 블록들에 스타일 적용
  const contents = [...this._model.contents];
  for (let i = startBlockIndex; i <= endBlockIndex; i++) {
    const block = contents[i];
    contents[i] = {
      content: block.content,
      textBlockStyle: { ...block.textBlockStyle, ...style },
    };
  }
  this._model.setContents(contents);

  // 4. 인접 동일 스타일 블록 병합 (선택)
  this._mergeAdjacentSameStyle(startBlockIndex - 1);
  this._mergeAdjacentSameStyle(endBlockIndex);

  // 5. 렌더링 트리거
  this._debouncedRender();
}
```

> **주의 (범위 1):** `style`에 `fontSize`가 포함되면 라인 높이 보정이 부정확해질 수 있음. 1단계에서는 `fontWeight`, `color`, `fontFamily`, `textAlign`만 허용하고 `fontSize`는 거부하거나 경고하는 것이 안전.

##### `replaceRangeInContents(startOffset, endOffset, replacement)` — 범위 텍스트 교체

```typescript
/**
 * 선택 영역의 텍스트를 교체.
 * 블록 경계를 고려하여 contents[]를 조작.
 *
 * @param startOffset - 시작 평면 오프셋
 * @param endOffset - 끝 평면 오프셋 (exclusive)
 * @param replacement - 삽입할 텍스트 (평문)
 */
private replaceRangeInContents(startOffset: number, endOffset: number, replacement: string): void {
  this.splitBlockAtOffset(startOffset);
  this.splitBlockAtOffset(endOffset);

  const startLoc = this.findBlockAtOffset(startOffset);
  const endLoc = this.findBlockAtOffset(endOffset);
  if (!startLoc || !endLoc) return;

  const contents = [...this._model.contents];
  const replacementBlocks = replacement.split('\n').map(line => ({
    content: line,
    textBlockStyle: contents[startLoc.blockIndex]?.textBlockStyle,
  }));

  contents.splice(startLoc.blockIndex, endLoc.blockIndex - startLoc.blockIndex + 1, ...replacementBlocks);
  this._model.setContents(contents);
}
```

#### 3.3.3 편집 핸들러 재작성

##### `_onInput()` — 배열 콘텐츠 지원

```typescript
private _onInput(event: InputEvent): void {
  // 기존 가드 제거: if (typeof model.textContent !== "string") return;

  const model = this._model;
  const before = model.textContent; // 이제 contents[]에서 파생된 평문
  const after = this._textarea.value;

  if (before === after) return;

  const diff = this._computeDiff(before, after);

  // ★ 변경: model.textContent 평문 설정 대신 contents[] 조작
  if (diff.type === 'replace') {
    this.replaceRangeInContents(diff.start, diff.end, diff.text);
  } else if (diff.type === 'insert') {
    this.replaceRangeInContents(diff.start, diff.start, diff.text);
  } else if (diff.type === 'delete') {
    this.replaceRangeInContents(diff.start, diff.end, '');
  }

  this._textarea.value = model.textContent;
  this._debouncedRender();
}
```

##### Backspace/Delete — 블록 병합 처리

```typescript
private _onBackspace(): void {
  const offset = this._cursorModel.offset;
  if (this._cursorModel.selection) {
    const { start, end } = this._cursorModel.selection.normalized();
    this.replaceRangeInContents(start.textOffset, end.textOffset, '');
    this._cursorModel.offset = start.textOffset;
  } else if (offset > 0) {
    const beforeChar = this._model.textContent[offset - 1];
    if (beforeChar === '\n') {
      // 블록 병합
      const loc = this.findBlockAtOffset(offset);
      if (loc && loc.offsetInBlock === 0 && loc.blockIndex > 0) {
        this.mergeBlocks(loc.blockIndex - 1, true);
        this._cursorModel.offset = offset - 1;
      }
    } else {
      this.replaceRangeInContents(offset - 1, offset, '');
      this._cursorModel.offset = offset - 1;
    }
  }
  this._syncTextareaSelection();
  this._debouncedRender();
}
```

##### Enter — 블록 분할

```typescript
private _onEnter(): void {
  const offset = this._cursorModel.offset;
  const selection = this._cursorModel.selection;
  if (selection) {
    const { start, end } = selection.normalized();
    this.replaceRangeInContents(start.textOffset, end.textOffset, '');
    this._cursorModel.offset = start.textOffset;
  }
  this.splitBlockAtOffset(offset);
  this._cursorModel.offset = offset + 1;
  this._syncTextareaSelection();
  this._debouncedRender();
}
```

##### `_onPaste()` — 구조화된 붙여넣기

```typescript
private _onPaste(event: ClipboardEvent): void {
  event.preventDefault();
  const selection = this._cursorModel.selection;
  const offset = this._cursorModel.offset;
  const startOffset = selection ? selection.normalized().start.textOffset : offset;
  const endOffset = selection ? selection.normalized().end.textOffset : offset;

  const plainText = event.clipboardData?.getData("text/plain") ?? "";
  const htmlText = event.clipboardData?.getData("text/html") ?? "";
  let pastedBlocks: TextBlockData[];
  if (htmlText) {
    pastedBlocks = this._parseHtmlToBlocks(htmlText);
  } else {
    pastedBlocks = plainText.split('\n').map(line => ({ content: line }));
  }

  this.replaceRangeInContents(startOffset, endOffset, '');
  const insertLoc = this.findBlockAtOffset(startOffset);
  if (insertLoc) {
    const contents = [...this._model.contents];
    contents.splice(insertLoc.blockIndex, 0, ...pastedBlocks);
    this._model.setContents(contents);
  }

  this._cursorModel.offset = startOffset + plainText.length;
  this._syncTextareaSelection();
  this._debouncedRender();
}
```

##### Composition (IME) — 블록 구조 유지

```typescript
private _onCompositionEnd(event: CompositionEvent): void {
  const composedText = event.data;
  const offset = this._compositionStartOffset ?? this._cursorModel.offset;
  this.replaceRangeInContents(offset, offset + this._compositionLength, composedText);
  this._cursorModel.offset = offset + composedText.length;
  this._resetCompositionState();
  this._debouncedRender();
}
```

#### 3.3.4 스타일 적용 API 및 단축키

##### `applyStyleToSelection(style)` — 선택 영역 스타일 적용

```typescript
/**
 * 현재 선택 영역에 스타일 적용.
 * 선택이 없으면 커서 위치의 블록에 적용.
 *
 * @example
 * // Ctrl+B → 굵게 토글
 * applyStyleToSelection({ fontWeight: 700 });
 */
public applyStyleToSelection(style: Partial<TextBlockStyle>): void {
  // ★ 범위 1: fontSize 거부 (라인 높이 고정 가정)
  if (style.fontSize !== undefined) {
    console.warn('fontSize 블록별 변경은 2단계에서 지원됩니다.');
    delete style.fontSize;
  }

  const selection = this._cursorModel.selection;
  if (selection) {
    const { start, end } = selection.normalized();
    this.applyStyleToRange(start.textOffset, end.textOffset, style);
  } else {
    const loc = this.findBlockAtOffset(this._cursorModel.offset);
    if (loc) {
      const contents = [...this._model.contents];
      contents[loc.blockIndex] = {
        content: contents[loc.blockIndex].content,
        textBlockStyle: { ...contents[loc.blockIndex].textBlockStyle, ...style },
      };
      this._model.setContents(contents);
      this._debouncedRender();
    }
  }
}
```

##### 단축키 바인딩

```typescript
private _onKeydown(event: KeyboardEvent): void {
  // 기존 단축키 유지...

  if (event.ctrlKey || event.metaKey) {
    switch (event.key.toLowerCase()) {
      case 'b':
        event.preventDefault();
        const currentWeight = this.currentStyle?.textStyle?.fontWeight;
        this.applyStyleToSelection({ fontWeight: currentWeight === 700 ? 400 : 700 });
        return;
      // case 'i': italic — 2단계에서 TextBlockStyle 확장 후
    }
  }
}
```

#### 3.3.5 `_findTextBlockStyleAtOffset` 최적화

```typescript
private _blockStartsCache: number[] | null = null;

private _findTextBlockStyleAtOffset(offset: number): TextBlockStyle | undefined {
  const contents = this._model.contents;
  if (contents.length === 0) return undefined;

  if (!this._blockStartsCache || this._blockStartsCache.length !== contents.length) {
    this._blockStartsCache = new Array(contents.length);
    let acc = 0;
    for (let i = 0; i < contents.length; i++) {
      this._blockStartsCache[i] = acc;
      acc += contents[i].content.length + 1;
    }
  }

  // 이진 탐색 O(log n)
  let left = 0;
  let right = contents.length - 1;
  while (left < right) {
    const mid = Math.floor((left + right + 1) / 2);
    if (this._blockStartsCache[mid] <= offset) {
      left = mid;
    } else {
      right = mid - 1;
    }
  }
  return contents[left]?.textBlockStyle;
}
```

#### 3.3.6 렌더링 엔진 변경 (최소화)

**범위 1에서는 렌더링 엔진 변경이 거의 불필요합니다.**

- `_parseContents()` 제거 (이미 `setContents()`가 정규화)
- `_layoutTextIntoColumns()`의 `_parseContents()` 호출 제거
- `genLineStyle()`, `genPartStyle()`, `_charWidthMm()` — **변경 없음** (이미 `textBlockStyle` 처리)
- `_lineHeight` 계산 — **변경 없음** (문단 폰트 기준 유지)

**`paragraph.element.ts` 동기화:**

```typescript
set data(value: ParagraphData) {
  this._sourceContent = value.content;
  if (this._model) {
    this._model.textContent = value.content; // setter가 string과 TextBlockData[] 모두 처리
  }
}
```

### 3.4 범위 2: 라인 높이 가변화 (별도 검토)

> **주의:** 본 절은 구현 방향성만 제시. 상세 설계는 별도 문서 필요.

#### 3.4.1 라인 높이 가변화가 필요한 이유

`fontSize`가 블록별로 다르면:
- 각 라인의 실제 높이 = `max(블록 fontSize) × lineGap` (가장 큰 폰트 기준)
- 현재 `genLineStyle()`의 정수배 올림은 근사치 — 정확한 높이 아님
- 같은 줄에 서로 다른 크기가 섞이면 줄 높이가 어긋남

#### 3.4.2 영향 범위 (30+ 곳)

| 컴포넌트                          | 변경 내용                                                                  |
| --------------------------------- | -------------------------------------------------------------------------- |
| `TextLayoutEngine._initLayoutMetrics()` | `_lineHeight`을 단일 값이 아닌 라인별/블록별 계산으로 변경                  |
| `genLineStyle()`                  | 각 라인의 실제 높이 = `max(블록 fontSize × lineGap)` 적용                   |
| `GridCalculator._calcColumnGridCoords()` | `editableHeight` 계산 시 라인별 높이 합산 (정수배 가정 제거)              |
| `GridCalculator.editableTextHeight` | 라인별 fontSize 차이 반영                                                  |
| `box.element.ts absHeight`        | `lineHeight * height` 대신 라인별 높이 합산                                |
| `box.element.ts` (위치 계산)       | `lineHeight * top` 대신 라인별 누적 높이                                   |
| `layout-edit-controller.ts` (12곳) | 스냅 계산을 라인별 높이 기반으로 변경                                       |
| `insert-controller.ts` (6곳)      | 동일                                                                       |
| `place-gun-controller.ts` (4곳)   | 동일                                                                       |
| `static-grid-containment.ts`      | 포함 검증을 라인별 높이 기반으로 변경                                       |
| `paragraph.element.ts`            | 오버플로우 검사 — 이미 부분 대응되어 있으나 정확화 필요                     |
| `column.element.ts`               | `_getLineHeightMm()` 정확화                                                |
| `v-column.element.ts`             | 가상 컬럼 높이 계산 변경                                                   |
| `document.element.ts`             | 가이드 컬럼에 라인별 높이 전파                                              |

#### 3.4.3 성능 영향

- 각 라인의 높이를 개별 계산 → 레이아웃 시간 증가
- `GridCalculator`의 `editableHeight`가 라인 구성에 의존 → 레이아웃 순서 문제 (컨테이너 높이를 알아야 라인을 배치할 수 있으나, 라인 높이가 텍스트 내용에 의존)
- **순환 의존성 위험**: 컨테이너 높이 → 라인 수 → 텍스트 배치 → 라인 높이 → 컨테이너 높이

#### 3.4.4 대안

1. **2패스 레이아웃**: 1패스에서 라인 높이 계산, 2패스에서 배치. 성능 저하.
2. **라인 높이 캐싱**: 이전 렌더링 결과 캐싱. 첫 렌더링은 부정확, 이후 정확.
3. **fontSize 제한**: 블록별 fontSize를 문단 폰트의 정수배로 제한 (현재 `genLineStyle` 접근 방식). 정확하지 않으나 기존 아키텍처 유지.

> 범위 2는 성능과 아키텍처 복잡도로 인해 별도 검토 권장.

### 3.5 성능 분석 (범위 1)

#### 3.5.1 일상 편집 (이슈 없음)

| 연산                              | 시간 복잡도        | 비고                                |
| --------------------------------- | ------------------ | ----------------------------------- |
| 단일 문자 입력                | O(n) (diff + 교체) | n = 블록 수, 일반적으로 < 100       |
| 단일 문자 삭제                | O(n)               | 동일                                |
| Enter (블록 분할)             | O(n) (splitBlock)  | 배열 splice                          |
| Backspace (블록 병합)         | O(n) (mergeBlocks) | 배열 splice                          |
| 범위 스타일 적용              | O(n) (분할 + 적용) | 분할 2회 + 중간 블록 순회            |
| `_findTextBlockStyleAtOffset` | O(log n) (이진 탐색) | 최적화 시                            |
| 렌더링 (`layoutText`)         | O(m) (문자 수)     | 기존과 동일 — 블록 스타일 추가 오버헤드 미미 |

- 일반적인 신문 기사(수백~수천 자, < 100 블록)에서는 **모든 연산이 1ms 이내**
- `requestAnimationFrame`으로 디바운스되므로 사용자 인지 지연 없음

#### 3.5.2 대량 콘텐츠 (주의 필요)

| 시나리오                          | 잠재 이슈                          | 완화 방안                              |
| --------------------------------- | --------------------------------- | -------------------------------------- |
| 수백 개 이상 블록                 | `_findTextBlockStyleAtOffset` O(n) | 이진 탐색 + 누적 오프셋 캐싱 (O(log n)) |
| 범위 스타일 적용 시 다수 블록 분할 | `splitBlockAtOffset` O(n) splice    | 배열 대신 링크드 리스트 검토 (불필요할 가능성 높음) |
| 매 입력 시 `contents[]` 재구성   | `setContents` O(n) 복사            | 불변성 필요 시에만 복사, 그 외에는 in-place 수정 |
| `textContent` 파생 (조인)         | O(n) 매 입력 시                   | 캐싱 + 무결화 (변경 시에만 재계산)      |

**신문 조판 환경에서의 실제 영향:**
- 신문 기사 한 편 = 보통 1000~5000자, 10~50개 블록
- 이 수준에서는 O(n) 연산도 1ms 이내
- 성능 이슈는 사실상 발생하지 않음

#### 3.5.3 메모리 영향

- `TextBlockData` 객체당 약 50~100바이트 (content 문자열 + textBlockStyle 객체)
- 1000 블록 = 약 100KB — 미미
- `_blockStartsCache` = `number[]` 1000개 = 8KB — 미미
- `textContent` 캐시 = 문자열 길이만큼 — 기존과 동일

#### 3.5.4 렌더링 성능 영향 (범위 1)

- `_parseContents()` 제거로 오히려 약간 개선 (매 렌더링마다 재파싱하지 않음)
- `_layoutTextIntoColumns()`의 블록 순회는 기존과 동일
- `genPartStyle(textBlockStyle)` 호출은 기존과 동일 (이미 구현됨)
- **렌더링 성능 저하 없음** (범위 1)

### 3.6 구현 난이도 상세 평가 (범위 1)

| 항목                                       | 난이도 | 변경 범위                                    | 비고                                    |
| ------------------------------------------ | ------ | --------------------------------------------- | --------------------------------------- |
| `TextLayoutEngine.textContent` 파생화       | 중     | `text-layout-engine.ts` 1개 파일               | setter/getter 재작성, `_parseContents` 제거 |
| `CursorPosition.blockIndex` 추가            | 하     | `cursor.type.ts` 1개 파일                     | 선택 필드 — 호환성 유지                  |
| 블록 조작 프리미티브 (split/merge/find)      | 중상   | 신규 로직 ~200줄                              | 핵심 로직 — 경계 처리 주의               |
| `applyStyleToRange`                         | 중     | 신규 로직 ~100줄                              | 분할 + 적용 + 병합 조합                  |
| `_onInput` 재작성                          | 중     | `text-edit-controller.ts` 1개                 | diff → contents[] 조작                   |
| Backspace/Delete 재작성                     | 중     | `text-edit-controller.ts` 1개                 | 블록 경계 병합 처리                      |
| Enter 재작성                                | 하중   | `text-edit-controller.ts` 1개                 | 블록 분할                               |
| Paste 재작성                                | 중상   | `text-edit-controller.ts` 1개                 | HTML 파싱 + 블록 삽입                    |
| Composition (IME) 재작성                    | 중상   | `text-edit-controller.ts` 1개                 | 조합 중 블록 구조 유지                   |
| `_findTextBlockStyleAtOffset` 이진 탐색 최적화 | 하     | `text-edit-controller.ts` 1개                 | 성능 최적화 — 선택적                     |
| `paragraph.element.ts` 동기화               | 하     | `paragraph.element.ts` 1개                    | `_sourceContent` 배열 유지               |
| 단축키 바인딩 (Ctrl+B)                      | 하     | `text-edit-controller.ts` 1개                 | `applyStyleToSelection` 호출             |
| 문서 업데이트                               | 중     | `EDITING_TEXT.md`, `TEXT_ENGINE.md`           | 리치 텍스트 모드 섹션 추가               |
| 테스트                                      | 상     | 신규 테스트 파일                              | 블록 조작, 스타일 적용, IME, Paste       |

**범위 1 전체 난이도: 중상 (Medium-High)**

- 렌더링/레이아웃 엔진: 변경 최소 (이미 지원)
- 편집 컨트롤러: 중상 (모든 변형 핸들러 재작성)
- 타입 시스템: 하 (선택 필드 추가)
- 성능: 이슈 없음 (이진 탐색 최적화 선택)
- 테스트: 상 (블록 조작 엣지 케이스 다수)

### 3.7 범위 2 난이도 (참고용)

| 항목                                       | 난이도 | 비고                                    |
| ------------------------------------------ | ------ | --------------------------------------- |
| 범위 1 전체                                 | 중상   | 선행 필요                               |
| `lineHeight` 가변화 (엔진 전면 재설계)      | **상** | 30+ 곳 수정, 순환 의존성 해결           |
| `GridCalculator` 재설계                     | **상** | `editableHeight` 정수배 가정 제거       |
| 스냅 계산 재설계 (12+곳)                    | **상** | 라인별 높이 기반 스냅                   |
| 박스 높이/위치 계산 재설계                   | **상** | `lineHeight * height` 수식 전면 수정    |
| `TextBlockStyle` 필드 확장 (italic 등)      | 중     | 타입 + 렌더링                           |
| 성능 최적화                                | **상** | 라인별 높이 계산, 2패스 레이아웃        |

**범위 2 전체 난이도: 상 (High)** — 별도 아키텍처 설계 문서 필요

### 3.8 구현 로드맵

#### 1단계: 제한적 리치 텍스트 (범위 1, 권장)

**지원:** `fontWeight`, `color`, `fontFamily`, `textAlign`

1. **기반 작업 (P0)**
   - `TextLayoutEngine.textContent` 파생화
   - `CursorPosition.blockIndex` 추가 (선택 필드)
   - 블록 조작 프리미티브 구현 (find, split, merge, replaceRange)
   - `_findTextBlockStyleAtOffset` 이진 탐색 최적화
   - `paragraph.element.ts` 동기화 수정

2. **편집 핸들러 재작성 (P0)**
   - `_onInput` 재작성 (diff → contents[] 조작)
   - Backspace/Delete 재작성 (블록 경계 병합)
   - Enter 재작성 (블록 분할)
   - Composition (IME) 재작성 (블록 구조 유지)
   - `_onPaste` 재작성 (평문 + 구조화된 붙여넣기)

3. **스타일 적용 (P1)**
   - `applyStyleToRange` / `applyStyleToSelection` 구현
   - 단축키 바인딩 (Ctrl+B 굵게)
   - `styleChange` 이벤트에 블록 스타일 변경 반영

4. **고도화 (P2)**
   - HTML 파싱 붙여넣기 (다른 편집기에서 복사한 리치 텍스트)
   - 스타일 브러시 (스타일 복사/적용 도구)
   - 실행취소/재실행 스택에 블록 조작 이력 반영
   - 문서 업데이트 (`EDITING_TEXT.md`, `TEXT_ENGINE.md`)

#### 2단계: 완전 리치 텍스트 (범위 2, 별도 검토)

**지원:** 범위 1 + `fontSize` 블록별, `fontStyle` italic, `letterSpacing`, `widthRatio`

- 라인 높이 가변화 아키텍처 설계 (별도 문서)
- `GridCalculator` 재설계
- 스냅/박스 높이/오버플로우 계산 재설계
- 성능 최적화 (2패스 레이아웃 또는 캐싱)
- **1단계 완료 후 충분한 사용 사례 검토 후 진행 권장**

---

## 4. 기존 동작 호환성

### 4.1 평문 모드 유지

- `model.textContent` setter가 평문 `string`을 받으면 기존과 동일하게 동작 (`\n` 분할 → 스타일 없는 블록)
- `CursorPosition.blockIndex`가 선택 필드이므로 기존 코드 영향 없음
- `_onInput`의 `typeof model.textContent !== "string"` 가드 제거 대신, 평문과 배열 모두 처리하는 로직으로 대체

### 4.2 점진적 도입

- 1단계만 완료해도 `ParagraphData.content`에 `(string | TextBlockData)[]`를 설정하면 렌더링은 동작 (기존과 동일)
- 1단계 2번 완료 시 편집 중에도 블록 구조 유지
- 1단계 3번 완료 시 사용자가 스타일 적용 가능 (Ctrl+B 등)
- 각 단계별 독립 테스트 가능

### 4.3 역호환성 주의점

- `model.textContent` getter가 이제 파생값이므로, 외부에서 `model.textContent = "평문"` 후 `model.contents`를 읽으면 자동 파싱된 블록 배열 반환 (기존 동작)
- 외부에서 `model.contents`를 직접 조작하는 코드가 있다면 `setContents()` 사용으로 마이그레이션 필요
- `_parseContents()` 제거 시 이 메서드를 호출하는 외부 코드 확인 필요

---

## 5. 대안 검토

### 5.1 Approach B: 스타일 오버레이 (비권장)

`textContent` 평문을 유지하고 병렬 스타일 맵 관리:

```typescript
private _styleRanges: StyleRange[] = [];
// StyleRange = { start: number, end: number, style: TextBlockStyle }
```

**문제점:**
- 텍스트 삽입/삭제 시 모든 스타일 범위의 오프셋을 이동해야 함 — O(n) 매 입력마다
- 스타일 범위와 블록 경계 불일치 시 복잡한 분할/병합
- `currentStyle`이 스타일 맵을 읽어야 하므로 기존 `_findTextBlockStyleAtOffset` 재작성
- Approach A 대비 복잡도 증가, 이점 감소

### 5.2 외부 라이브러리 도입 (비권장)

ProseMirror, Quill, TipTap 등 성숙한 리치 텍스트 편집 프레임워크를 도입:

**문제점:**
- layout-element의 커스텀 렌더링 엔진(문자 단위 측정, 컬럼 래핑, 오버랩 회피)과 충돌
- 프레임워크의 DOM 렌더링을 layout-element의 렌더링으로 대체 불가
- 신문 조판 특화 기능(장평, CMYK 색상, mm 단위) 미지원
- 번들 크기 증가

### 5.3 결론

**Approach A (`contents[]` 단일 진실 원천)가 최적.** 기존 아키텍처와 가장 자연스럽게 통합되며, 렌더링 엔진 변경을 최소화합니다. 단, 범위 1(제한적 리치 텍스트)에 한정하며, 범위 2(라인 높이 가변화)는 별도 검토가 필요합니다.

---

## 6. 총평

### 6.1 구현 가능성

**조건부 가능.**

- **범위 1 (제한적 리치 텍스트):** `fontWeight`, `color`, `fontFamily`, `textAlign`만 지원. 라인 높이 고정 유지. 렌더링 파이프라인이 이미 정상 동작하므로 편집 컨트롤러만 재작성하면 됨. **구현 가능.**
- **범위 2 (완전 리치 텍스트):** `fontSize` 블록별 혼합, italic 등. 라인 높이 가변화 필요 → 엔진 전면 재설계 (30+ 곳). **별도 아키텍처 설계 필요.**

### 6.2 핵심 장벽

**범위 1:** `TextEditController._onInput()`의 `typeof model.textContent !== "string"` 가드가 유일한 진입 차단점. 이 가드를 제거하고 모든 편집 연산을 `contents[]` 기반으로 재작성하면 됨.

**범위 2:** `lineHeight` 단일 값이 엔진 전체(30+ 곳)에 깊이 의존. 이를 라인별/블록별 가변으로 만들면 `GridCalculator`, 스냅, 박스 높이/위치, 오버플로우 검사 등 전체 재설계 필요. 순환 의존성(컨테이너 높이 ↔ 라인 높이) 해결 과제.

### 6.3 난이도

| 범위                                       | 난이도         | 비고                                                                       |
| ------------------------------------------ | -------------- | -------------------------------------------------------------------------- |
| 범위 1 (fontWeight/color/fontFamily/textAlign) | **중상 (Medium-High)** | 렌더링 엔진 변경 최소, 편집 컨트롤러 재작성이 주요 작업                         |
| 범위 2 (fontSize 혼합, italic 등)             | **상 (High)**  | 라인 높이 가변화 → 엔진 전면 재설계 (30+ 곳), 순환 의존성 해결                |

### 6.4 성능

**범위 1:** 일상 편집에서 이슈 없음. 신문 기사 한 편(수천 자, 수십 블록) 수준에서는 모든 연산이 1ms 이내. 렌더링 성능은 기존과 동일.

**범위 2:** 각 라인의 높이를 개별 계산해야 하므로 레이아웃 성능 저하 가능. 2패스 레이아웃 또는 캐싱 전략 필요.

### 6.5 권장 사항

1. **2단계 접근 채택** — 1단계(제한적 리치 텍스트) 먼저 구현, 2단계(완전 리치 텍스트)는 별도 검토
2. **1단계에서 `fontSize` 블록별 변경 거부** — `applyStyleToSelection`에서 `fontSize`를 포함하면 경고 후 제외. 라인 높이 고정 가정 유지.
3. **범위 1은 `Approach A` (`contents[]` 단일 진실 원천) 채택** — 기존 아키텍처와 자연스러운 통합
4. **범위 2는 별도 아키텍처 설계 문서 작성 후 진행** — `lineHeight` 가변화의 영향 범위(30+ 곳)와 순환 의존성 문제를 사전에 해결해야 함
5. **`TextBlockStyle` 필드 확장은 2단계에서 검토** — 1단계에서는 기존 필드(fontWeight, color, fontFamily, textAlign)만 사용
6. **문서 업데이트 필수** — `EDITING_TEXT.md`에 리치 텍스트 모드 섹션 추가, `TEXT_ENGINE.md`에 `contents[]` 파생화 반영
7. **`packages/layout-element/` 변경이므로 명시적 승인 필요** — AGENTS.md 규정 준수

### 6.6 기대 효과 (범위 1)

- 신문 기사 내 **제목 굵게**, **리드 문장 색상 변경**, **기자명 다른 폰트**, **문단 정렬 변경** 등 리치 텍스트 편집 가능
- 기존 평문 모드 100% 호환 — 점진적 도입 가능
- 라인 높이 고정 유지로 기존 레이아웃 엔진 안정성 보장
- 신문 조판에서 가장 빈번하게 사용되는 스타일(굵게, 색상, 정렬)을 커버
- 향후 범위 2(fontSize 혼합) 확장의 기반 마련

### 6.7 범위 2의 한계 (현 시점)

- 같은 줄에 서로 다른 폰트 크기 혼합 불가 (제목 + 본문이 같은 줄에 섞이는 경우)
- italic 미지원 (`TextBlockStyle`에 `fontStyle` 필드 없음)
- 자간/장평 블록별 변경 불가
- 이 기능들이 필요하면 범위 2(엔진 재설계)를 진행해야 함

> **신문 조판 환경에서의 실제 영향:** 신문 기사는 보통 한 문단 내에서 폰트 크기를 혼합하지 않음 (제목은 별도 박스, 본문은 동일 크기). 따라서 **범위 1만으로 신문 조판의 대부분의 리치 텍스트 요구를 충족**할 가능성이 높음. 범위 2는 특수 케이스(한 줄에 큰 제목 + 작은 부제 혼합 등)가 필요할 때 검토.