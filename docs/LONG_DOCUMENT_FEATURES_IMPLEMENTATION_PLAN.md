# 긴 문서 출판 기능 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-07  
> **대상 기능:** 자동 목차(TOC)  
> **대상 패키지:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/imaging`, `packages/ui`, `apps/pdf-gen`  
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §5.1 · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md)  
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측하거나 축약하지 말고 반드시 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙
1. **근사 구현(Approximation) 절대 금지**:
   - 정규식 문자열 치환으로 목차를 대충 조립하거나, 프레임 첫 페이지 번호로 스레드 내부 제목의 페이지 번호를 대체하는 등 **실제 조판 수학·동적 계산을 생략한 근사 구현을 금지**한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그, 예외 분기, 하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 번호 변환(로마/알파벳): `packages/layout-element/src/engine/list-numbering.ts`의 `ROMAN_PAIRS`, `toBijectiveAlpha` 로직을 재사용한다.
   - 인라인 런 조작: `packages/layout-element/src/edit/run-map.ts`의 `inlineToPlain`, `plainToInline`, `runMapFromContent`, `mergeAdjacentSameStyle`을 그대로 사용한다.
   - 스타일 해석: `packages/layout-element/src/engine/style-resolver.ts`를 사용한다.
   - 오버랩 판정: `packages/layout-element/src/engine/paragraph-overlap.ts`의 `computeFreeRegions`를 사용한다.
   - 페이지 번호/섹션 해석: `resolvePageEffectiveNumbers()`, `resolvePageEffectiveSections()` (`page-engine.ts` / `master-resolver.ts`)를 사용한다.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`나 `edit-manager.ts`에 거대한 로직을 직접 추가하지 않는다. 순수 계산/레이아웃 로직은 반드시 독립 모듈(`toc-engine.ts`)로 분리하고 클래스는 위임만 수행한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**:
   - 브라우저 DOM/Canvas 측정에 의존하는 로직을 금지한다. 모든 좌표·줄바꿈·마커 해석은 `packages/layout-element/src/engine/`(DOM-free)에서 계산하고 `apps/pdf-gen`이 동일 `PrintPostData`를 소비한다.

### 0.2 `RULES.md` / `AGENTS.md` 코드 규약
- **TypeScript**: `strict: true`, **`any` 전면 금지** (`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- **`exactOptionalPropertyTypes`**: 옵셔널 필드에 `undefined`를 직접 대입하지 않고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- **선언 스타일**: `type-first` (`interface`는 확장 시에만), `arrow-first` (호이스팅이 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- **배럴(`index.ts`) 규약**: 디렉터리 내 모듈은 `index.ts`로만 집계한다. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'` 형태로 패스스루 재수출하지 않는다 (`RULES.md#barrels`).
- **직렬화 Byte-Identity (`omit-when-*`)**: 신규 필드가 비어 있거나 기본값이면 직렬화 키를 생략(`omit-when-empty` / `omit-when-undefined`)해 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 **단 1바이트도 변하지 않게** 유지한다.
- **UI 소유권 (`RULES.md#ui`, `#select`)**: 모든 shadcn/ui 프리미티브는 `packages/ui` (`@publix/ui`)에만 추가하고, `SelectValue`는 반드시 `items` prop 또는 children 함수로 라벨을 표시한다.
- **단위·z-index (`RULES.md#units`, `#z-index`)**: Q/H(`× 0.25 mm`), Em(`× fontSize`), U(`× fontSize / 32`), pt↔Q(`1.411`). z-index는 `0 ~ Z_INDEX_MAX_LAYOUT(90000)`.
- **패키지 변경 승인 및 검증**: `packages/layout-element/` 수정은 사용자 승인 후 착수하며, 각 Phase 완료 시 대상 패키지 및 소비 패키지에서 `pnpm tsc --noEmit` + 관련 `pnpm vitest run`을 실행해 0 에러를 확인한다. (`git commit`은 사용자 명시 요청 시에만 실행)

### 0.3 Undo / Redo · 오버랩 · PDF-Gen 불변식
1. **Undo / Redo 단일 스냅샷 배선**:
   - `packages/layout-editor/src/hooks/use-editor-history.ts`의 `EditorSnapshot`은 `pageData: DocumentData` 전체를 저장하고 `pageDataEqual()`로 변경을 감지한다.
   - 따라서 모든 영속 데이터(목차 스타일·인스턴스)는 React 로컬 `useState`가 아니라 **`DocumentData` 내부**에 저장해야 한다.
   - 복합 작업(예: 목차 생성·갱신)은 **반드시 1회의 `EditManager` 커밋 = 1회의 Undo 스냅샷**으로 원자적 실행한다.
2. **오버랩(텍스트 회피) 정합성**:
   - 목차 프레임은 표준 `TextFrameData`/`StoryData`를 사용하므로 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.

---

## 1. 자동 목차 (TOC — Table of Contents)

### WU-TOC-1: 데이터 모델 및 정규화
- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/toc.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/document.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/thread.type.ts` (`StoryData.role?: 'body' | 'toc'`)
- **정확한 타입 정의:**
  ```typescript
  export type TocPageNumberPosition = 'after' | 'before' | 'none';

  export type TocEntryMapping = {
    /** 수집 대상 문단 스타일 이름 */
    sourceStyleName: string;
    /** 목차 계층 레벨 (1..9) */
    level: number;
    /** 생성된 목차 항목에 적용할 문단 스타일 이름 */
    entryStyleName?: string;
    /** 페이지 번호 위치. 기본 'after' */
    pageNumberPosition?: TocPageNumberPosition;
    /** 페이지 번호 문자 스타일 이름 */
    pageNumberStyleName?: string;
    /** 항목과 번호 사이 구분 문자열. 기본 '\t' */
    betweenEntryAndNumber?: string;
    /** 구분 문자열에 적용할 문자 스타일 이름 */
    betweenStyleName?: string;
    /** 동일 레벨 내 가나다/알파벳 정렬 여부 */
    sortAlphabetically?: boolean;
  };

  export type TocStyleDefinition = {
    id: string;
    name: string;
    title: string;
    titleStyleName?: string;
    entries: TocEntryMapping[];
    replaceExisting?: boolean;
    includeHidden?: boolean;
    includeListNumbering?: boolean;
    createPdfBookmarks?: boolean;
  };

  export type TocInstanceData = {
    id: string;
    tocStyleId: string;
    storyId: string;
    sourceHash: string;
  };
  ```

### WU-TOC-2: 순수 목차 수집·생성·갱신 엔진 (`toc-engine.ts`)
- **파일:**
  - [NEW] `packages/layout-element/src/engine/toc-engine.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts`
- **구현 상세:**
  1. `collectTocEntries(doc, tocStyle, documentEngine?)`:
     - `doc.pages`를 페이지 인덱스 순으로 순회. 각 페이지 내 프레임은 읽기 순서(y/x 또는 `children` 순서; 스레드 스토리는 head 프레임 방문 시 스토리 전체를 1회만 순회하고, 각 문단 블록이 실제 배치된 페이지 인덱스를 `TextFrameEngine` 라인 위치에서 추출).
     - `frame.visible === false`는 `tocStyle.includeHidden === true`일 때만 포함.
     - 문단 블록의 유효 `styleName` (`ParagraphBlockStyle.styleName ?? TextFrameData.styleName ?? PageData.styleName ?? DocumentData.styleName`)이 `tocStyle.entries`에 매핑되어 있으면 엔트리 수집.
     - `includeListNumbering !== false`면 `list-numbering.ts`로 산출된 목록 번호를 항목 텍스트 앞에 결합.
     - 동일 레벨에서 `sortAlphabetically === true`인 연속 블록은 `Intl.Collator('ko-KR')`로 정렬.
  2. `buildTocStoryPayload(doc, tocStyle, documentEngine?)`:
     - `title` 문단(`titleStyleName`) + 각 엔트리의 `(string | TextInlineData)[]` 및 `ParagraphBlockStyle[]` 생성.
      - `sourceHash` 계산(엔트리 텍스트 + 페이지 번호 + 스타일 매핑 기반 결정론적 해시).
  3. `generateOrUpdateToc(doc, tocStyleId, targetStoryOrFrameId?, documentEngine?)`:
     - `replaceExisting === true`이고 `doc.tocInstances`에 동일 `tocStyleId` 인스턴스가 있으면 해당 `StoryData.content`/`paragraphs`를 제자리 교체.
     - 없으면 새 `StoryData` (`role: 'toc'`)를 반환해 Place Gun 또는 지정 프레임에 배치.
- **검증:** `packages/layout-element/src/engine/toc-engine.test.ts` (스레드 중간 페이지 제목 페이지 번호 정확도, `before`/`after`/`none`, `betweenEntryAndNumber: '\t'`, 가나다 정렬, `isTocOutOfDate`).

### WU-TOC-3: 목차 UI · Preflight · PDF 북마크 · Agent Ops
- **파일:**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`generateToc`, `updateToc`, `upsertTocStyle`, `deleteTocStyle`)
  - [NEW] `packages/layout-editor/src/components/dialog/toc-dialog.tsx`
  - [NEW] `packages/layout-editor/src/components/dialog/toc-style-dialog.tsx`
  - [NEW] `packages/layout-editor/src/lib/preflight/rules/toc-out-of-date.rule.ts`
  - [MODIFY] `packages/dto/src/agent/layout-op.schema.ts` + `tool-catalog.ts` (`toc.generate`, `toc.update`, `toc.setStyle`)
  - [MODIFY] `apps/pdf-gen/src/document-pdf/render-pdf.ts` (`tocInstances` + `createPdfBookmarks` 활성 시 `pdf-lib` PDF Outlines/Bookmarks 계층 트리 기록).
- **Undo/Redo 검증:** 목차 생성·제자리 갱신 모두 1 Undo 스냅샷으로 원자 복원.

---

## 2. 단계별 완료 검증 체크리스트

각 Phase 종료 시 그린필드 에이전트는 아래 명령을 **직접 실행**하고 모든 항목이 0 에러로 통과함을 확인한 뒤 다음 Phase로 넘어간다.

1. **엔진 순수성 검증**: `packages/layout-element/src/engine/` 내 신규 파일에 `window`, `document`, `HTMLElement` 참조가 0건인지 확인.
2. **타입 체크**:
   - `packages/layout-element`: `pnpm tsc --noEmit`
   - `packages/dto`: `pnpm tsc --noEmit`
   - `packages/layout-editor`: `pnpm tsc --noEmit`
   - `apps/pdf-gen`: `pnpm tsc --noEmit`
   - `apps/cts/layout`: `pnpm tsc --noEmit`
3. **단위·통합 테스트**:
   - 각 WU에 명시된 신규 테스트 파일 전부 존재 및 `pnpm vitest run {path}` PASS
   - 기존 전체 테스트 `pnpm vitest run` 회귀 0건 확인.
4. **Byte-Identity 검증**: 목차 기능을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))` 및 `extractPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.
