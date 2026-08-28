# Handoff — 폰트 weight/style 단일파일 구조 정리 + PDF 합성 렌더링

> 작성: 2026-08-28 · 세션: 폰트 구조 조사 (분석 전용, 코드 변경 없음)
> 목적: 다른 세션에서 이어서 작업하기 위한 전체 분석 결과 기록

---

## 0. 사용자 요청 원문 (verbatim)

1. "폰트파일을 관리할때 style과 weight 정보를 관리하지 않습니다. 단일파일로된 폰트만 사용합니다.하지만 pdf-gen이나 layout-element 등 광범위하게 마치 이게 구분되는것처럼 코드가 짜여져있습니다. 수정할 부분을 파악해주세요"
2. "아닙니다. 기울기/굵기 등의 스타일을 사용하지 않는다는게 아니라, 기울기/굵기에 따라 폰트파일을 별도로 관리하지 않는다는겁니다."
3. "기울기/굵기 스타일은 지정할수 있고, 실제로 쓰이고 있으며, display, 렌더링, PDF 모두 적용됩니다. 맞습니까?"
4. "단일폰트로써 모든 속성이 다 있는 폰트를 사용합니다. 그런데도 화면/PDF 불일치입니까?"
5. "그렇다면 PDF쪽 합성 구현이 가능합니까?"
6. "다른 세션으로 옮겨서 작업하려합니다. 여기서 분석된 모든 내용을 상세히 파일로 기록해주세요."

---

## 1. 핵심 전제 (사용자 확정 사실)

- 폰트 파일은 **패밀리당 단일 TTF**만 사용한다. weight/style별 파일 변형을 만들지 않는다.
- **TextStyle.fontWeight / fontStyle 스타일 지정 자체는 유지된다** (사용 중).
- 폰트 파일 레지스트리 계층에서 weight/style로 파일 변형을 구분하는 코드가 광범위하게 존재 → 이것만 제거 대상.
- PDF 렌더링에 **합성(faux) bold/italic을 구현하기로 방향 확정** (사용자가 가능 여부 확인 후 진행 의사).

---

## 2. 현재 동작 (조사로 확정한 사실)

| 표면 | 현재 상태 |
|---|---|
| 지정/저장/전달 | UI 편집기 → TextStyle.fontWeight/fontStyle 저장 → paragraph-engine 해석 → PrintPostDataChar.fontWeight 전달까지 정상 |
| Display (브라우저) | FontFace가 전부 weight:400/style:normal로 등록되어 있어 700/italic 요청 시 **브라우저 자동 합성(faux bold/oblique)** 으로 표시됨 |
| PDF | fontWeight는 postData까지 전달되지만 pdf-lib drawText는 **합성 기능이 없어 원본 글리프 그대로 렌더링** → 화면과 불일치 |

**불일치의 근본 원인**: 폰트 파일이 아니라 렌더러 차이. 브라우저는 합성을 자동 생성, pdf-lib는 전혀 생성하지 않음.

**추가 사각지대**: `PrintPostDataChar`에 `fontWeight`는 있으나 **`fontStyle` 필드 자체가 없음** (post-data.type.ts:29-60). italic 여부가 postData에 도달하지 않음.

---

## 3. 수정 대상 목록 (확정)

### 3.1 layout-element (⚠️ 사용자 승인 필요 — AGENTS.md 제약: 공유 패키지)

폰트 레지스트리 계층의 weight/style 구분 제거:

- `packages/layout-element/src/types/style/font.type.ts:26-30` — `Font.weight`, `Font.style` 필드 제거. JSDoc을 "패밀리당 단일 파일" 명세로 갱신
- `packages/layout-element/src/resource/font-loader.ts:135-139` — `new FontFace(family, source, { style, weight })` → descriptors 제거, `new FontFace(family, source)`
- `packages/layout-element/src/resource/font-loader.ts:225` — `_computeFontsSignature`에서 `weight`/`style` 항목 제외
- `packages/layout-element/src/engine/font-loader-engine.ts:62-66` — 로직 무변경(family/base64만 사용). JSDoc 예시에서 weight/style만 제거
- `packages/layout-element/examples/fonts.json` — 각 엔트리의 `weight`, `style` 키 제거 (현재 4개 엔트리 모두 weight:400/style:normal 하드코딩)
- `packages/layout-element/docs/RESOURCE.md` §2.2, §2.7 — Font 타입 문서 + signature 설명 갱신

postData에 fontStyle 전달 추가 (PDF italic 합성용):

- `packages/layout-element/src/types/print/post-data.type.ts:29-60` — `PrintPostDataChar`에 `fontStyle: 'normal' | 'italic'` 필드 **추가**
- `packages/layout-element/src/engine/paragraph-engine.ts` — `charFontStyle` 해석 체인 추가 (`textBlockStyle?.fontStyle ?? textStyle?.fontStyle ?? inheritStyle?.fontStyle ?? 'normal'`), `:2252-2267` chars.push에 fontStyle 주입. fontWeight 패턴과 동일

### 3.2 pdf-gen

폰트 레지스트리 weight/style 제거:

- `apps/pdf-gen/src/document-pdf/types.ts:15-20` — `FontEntry.weight`, `FontEntry.style` 제거
- `apps/pdf-gen/src/document-pdf/load-fonts.ts:50-51` — 하드코딩 `weight: 400, style: 'normal'` 제거
- `apps/pdf-gen/src/document-pdf/extract-post-data.ts:46-51` — fontInputs 매핑에서 weight/style 제거 (family + base64Data만)

PDF 합성 렌더링 구현 (핵심 신규 작업):

- `apps/pdf-gen/src/document-pdf/render-pdf.ts`
  - `:35-62` — `buildFontKey(family)` 단일 키로 단순화. `normalizeWeight` 삭제. `resolveFont(cache, fontFamily)`로 시그니처 축소 (weight 폴백 분기는 동일 파일이므로 무의미)
  - `:71` — `drawParagraphChars` 호출부에서 `c.fontWeight` 인자 정리
  - **합성 로직 추가**:
    - bold: `fontWeight >= 600` → `page.pushOperators(setLineWidth(fontSizePt/30), setStrokingCmykColor(동일 CMYK), setTextRenderingMode(TextRenderingMode.FillAndStroke))` 후 drawText, 종료 후 상태 복원
    - italic: `page.drawText(..., { xSkew: degrees(14) })` — 브라우저 oblique 근사
    - 기존 widthRatio scale 블록(`:80-93`, pushGraphicsState/popGraphicsState 패턴)과 결합 가능
  - 글자별 rect 고정 좌표 렌더링 구조라 stroke 팽창이 advance width를 바꾸지 않아 조판 유지됨 (유리한 점)

### 3.3 layout-ui

- `apps/layout-ui/src/lib/layout-loader.ts:31-46` — `toFonts()`에서 `weight: 400, style: 'normal'` 하드코딩 제거

### 3.4 dto

- 확인 결과 수정 불필요 (page-struct.schema.ts의 fontWeight/fontStyle은 **TextStyle 스타일 계층**이므로 유지)

---

## 4. 유지 (변경 금지 — 정정된 해석 기준)

- **TextStyle.fontWeight / fontStyle, TextBlockStyle.fontWeight** — 스타일 계층, 실제 사용 중
- **paragraph-engine의 fontWeight 해석** (`:65-66` DEFAULT_FONT_WEIGHT/STYLE, `:1220` blockStyle.fontWeight 직렬화, `:2252-2267` charFontWeight 해석) — 유지
- **PrintPostDataChar.fontWeight** — 유지 (합성에 사용)
- **paragraph.element.ts:250-251, 291-292 CSS font-weight/font-style 적용** — 브라우저 합성 경로, 유지
- **text-edit-controller:209-210, 230** — 유지
- **layout-ui 편집 UI 전체** (text-style-popover, document-setting-dialog, page-struct-dialog, layout-editor-utils, style-pattern-dialog, text-style.ts, FONT_WEIGHT_OPTIONS) — 전부 유지
- **packages/db** — FontInfo 모델에 weight/style 컬럼 자체가 없음 (schema.prisma:344-363 확인)
- **apps/api** font-info 모듈 — DTO에 weight/style 없음
- **apps/system-ui** — 폰트 관련 코드 없음 (grep 확인)
- **pdf-gen TIFF 모듈** — 폰트 미사용

---

## 5. pdf-lib 합성 가능성 검증 (설치본에서 직접 확인 완료)

pdf-lib 1.17.1 (apps/pdf-gen/package.json:24). `node_modules/pdf-lib/cjs/api/operators.d.ts`에서 확인:

| 필요한 것 | 지원 | API |
|---|---|---|
| 합성 bold (Tr 모드 2) | ✅ | `setTextRenderingMode` (TextRenderingMode.FillAndStroke) |
| stroke 두께 | ✅ | `setLineWidth` |
| stroke 색 (CMYK) | ✅ | `setStrokingCmykColor` |
| 합성 italic | ✅ | `PDFPageDrawTextOptions.xSkew` (drawText 옵션에 기본 내장) |
| 상태 격리 | ✅ | `pushGraphicsState`/`popGraphicsState` — render-pdf.ts:81-93에서 이미 동일 패턴 사용 중 |

**새 의존성 불필요.**

### 한계 (사실관계)

- 브라우저 합성과 stroke 합성은 픽셀 단위 동일하지 않고 근사. stroke 두께 계수(fontSize/24~1/30)는 튜닝 포인트.
- 극단적으로 얇은 서체에 강한 stroke면 획 뭉개짐 가능 → 값 상수화 + 검증 필요.
- "단일 파일로 weight/style 변형 파일 없이 스타일 재현"의 표준적 해법이며, 인쇄물에서 굵기/기울임 의도는 재현됨.

---

## 6. 구현 시 주의사항 / 함정

1. **layout-element는 공유 엔진** — 수정 전 사용자 승인 필수 (AGENTS.md). IIFE/React ESM 재빌드 + docs 갱신 따라와야 함.
2. **Font 타입은 18개 호출지점 존재** (codegraph 확인) — 주요: font-loader.ts, font-loader-engine.ts, engine/types.ts, layout-loader.ts, extract-post-data.ts. weight/style 제거 시 전부 컴파일 에러로 잡힘.
3. **FontLoaderEngineImpl 인터페이스** (`packages/layout-element/src/engine/types.ts`의 `FontLoaderEngine`) — weight/style를 인터페이스 수준에서 요구하지 않으므로 무변경 예상. 단, 구현 시 확인.
4. **FontLoaderSingletonAdapter** (document.element.ts:22-44) — FontLoader를 FontLoaderEngine으로 래핑. Font 타입 변경 시 함께 컴파일 확인.
5. **Zod 미인식 키 strip**: 기존 저장 레이아웃 JSON에 fontWeight 박혀 있어도 dto 파싱은 무해. 레이아웃 JSON의 TextStyle은 dto 스키마 밖이므로 마이그레이션 불필요로 판단했음.
6. **verify-engine-node.mjs** (`packages/layout-element/scripts/`) — FontLoaderEngineImpl 호출 스크립트. Font 타입 변경 시 예시 데이터 수정 필요할 수 있음.
7. **검증 경로**: layout-element는 `npm run build` + `npm run dev` (테스트 인프라 없음), pdf-gen/layout-ui는 `pnpm tsc --noEmit` + `pnpm vitest run`.
8. **RULES.md 필독** — 작업 시작 시 root RULES.md + packages/layout-element/RULES.md §3 (Engine-First) 로드.

---

## 7. 권장 작업 순서

1. layout-element: Font.weight/style 제거 + FontFace descriptors 제거 + signature 정리 + fontStyle postData 필드 추가 + paragraph-engine 해석 체인 (승인 필요)
2. layout-element: examples/fonts.json, docs/RESOURCE.md 갱신 → `npm run build`
3. pdf-gen: FontEntry 정리, load-fonts/extract-post-data 정리 → tsc 확인
4. pdf-gen: render-pdf.ts에 합성 bold(Tr 모드) + italic(xSkew) 구현 → tsc + vitest
5. layout-ui: toFonts() 하드코딩 제거 → tsc
6. 전체 검증: 루트 `pnpm vitest run`, 필요 시 실제 PDF 생성 샘플로 화면/PDF 비교 확인

---

## 8. KEY FILES (작업 대상 요약)

- packages/layout-element/src/types/style/font.type.ts — Font 타입 (weight/style 제거)
- packages/layout-element/src/resource/font-loader.ts — 브라우저 FontFace 등록 (descriptors 제거)
- packages/layout-element/src/engine/paragraph-engine.ts — postData chars 조립 (fontStyle 해석 추가)
- packages/layout-element/src/types/print/post-data.type.ts — PrintPostDataChar (fontStyle 필드 추가)
- apps/pdf-gen/src/document-pdf/render-pdf.ts — PDF 렌더 (합성 bold/italic 구현, 키 단순화)
- apps/pdf-gen/src/document-pdf/types.ts — FontEntry (weight/style 제거)
- apps/pdf-gen/src/document-pdf/load-fonts.ts — DB 폰트 로드 (하드코딩 제거)
- apps/pdf-gen/src/document-pdf/extract-post-data.ts — 엔진 구동 (fontInputs 정리)
- apps/layout-ui/src/lib/layout-loader.ts — toFonts() (하드코딩 제거)
- packages/layout-element/examples/fonts.json — 예제 폰트 (weight/style 키 제거)

## 9. EXPLICIT CONSTRAINTS

- layout-element 수정은 사용자 명시적 승인 필요 (packages/layout-element AGENTS.md: "Any modification to the layout-element package ... requires explicit user approval")
- git commit은 사용자가 명시적으로 요청할 때만
- build/deploy는 명시적 요청 시에만
- RULES.md: strict TS, no any, arrow-first, type-first, process.env 사용

---

## 10. CONTEXT FOR CONTINUATION

- 이 세션은 **분석 전용**이었다. 코드 변경은 하나도 없음 (git status 클린).
- 사용자의 정정 히스토리가 중요: (1) 처음에 "weight/style 관리 안 함"이라고 했으나 → (2) "스타일 지정 자체는 쓴다, 폰트 파일 변형 구분만 없애라"로 정정 → (3) display/PDF 적용 현황 질문 → (4) PDF 합성 구현 가능 확인 → (5) 다른 세션에서 작업 진행 결정.
- 첫 시도에서 TextStyle/UI 계층까지 제거 대상으로 잘못 분류했다가 정정됨. **TextStyle 계층은 건드리지 않을 것.**
- 합성 구현의 정확한 근거는 본 문서 §5. pdf-lib operators.d.ts에서 직접 확인했으므로 재조사 불필요.
- codegraph 인덱스 사용 가능 (`.codegraph/` 존재). font-loader 관련 조사 시 `codegraph_explore` 한 호출로 대부분 해결됨.